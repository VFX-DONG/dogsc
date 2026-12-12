use super::{subtitle_image, Result, Scene, SubtitleEntry, SubtitleImage};
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
};

type Image = Option<Arc<SubtitleImage>>;

// Bound retained decoded pixels per compositor. Empty transparent pictures
// are valid cache hits. A single oversize picture may stay until displaced.
struct Cache {
    images: HashMap<usize, (Image, u64)>,
    bytes: usize,
    limit: usize,
    tick: u64,
}
impl Cache {
    fn new(limit: usize) -> Self {
        Self {
            images: HashMap::new(),
            bytes: 0,
            limit,
            tick: 0,
        }
    }
    fn get(&mut self, id: usize) -> Option<Image> {
        let (image, used) = self.images.get_mut(&id)?;
        self.tick += 1;
        *used = self.tick;
        Some(image.clone())
    }
    fn insert(&mut self, id: usize, image: Image) {
        if self.images.contains_key(&id) {
            return;
        }
        let size = |i: &Image| i.as_ref().map_or(0, |p| p.rgba.len());
        self.bytes += size(&image);
        while self.bytes > self.limit && !self.images.is_empty() {
            let oldest = *self
                .images
                .iter()
                .min_by_key(|(_, (_, age))| *age)
                .unwrap()
                .0;
            self.bytes -= size(&self.images.remove(&oldest).unwrap().0);
        }
        self.tick += 1;
        self.images.insert(id, (image, self.tick));
    }
}

#[derive(Clone)]
pub(super) struct OverlayImages {
    cache: Arc<Mutex<Cache>>,
    warm: mpsc::SyncSender<Vec<usize>>,
}
impl OverlayImages {
    pub(super) fn prepare(
        paths: &[PathBuf],
        previous: Option<&Scene>,
        keep_slots: bool,
    ) -> Result<(Self, Vec<Option<usize>>)> {
        let mut decoded = Cache::new(128 << 20);
        let mut slots = vec![];
        // Only editor-owned, content-addressed PNG paths are immutable.
        if let Some(old) = previous.filter(|_| {
            paths.iter().all(|path| {
                path.parent()
                    .and_then(Path::file_name)
                    .is_some_and(|n| n == "subtitle-images")
            })
        }) {
            if old.subtitle_paths == paths {
                return Ok((
                    old.subtitle_images.clone(),
                    if keep_slots {
                        old.subtitle_slots.clone()
                    } else {
                        slots
                    },
                ));
            }
            let by_path: HashMap<_, _> = paths.iter().enumerate().map(|(i, p)| (p, i)).collect();
            let remap = |i: usize| by_path.get(&old.subtitle_paths[i]).copied();
            let cache = old
                .subtitle_images
                .cache
                .lock()
                .map_err(|e| e.to_string())?;
            for (&id, (image, _)) in &cache.images {
                if let Some(next) = remap(id) {
                    decoded.insert(next, image.clone());
                }
            }
            if keep_slots {
                slots = old
                    .subtitle_slots
                    .iter()
                    .map(|slot| slot.and_then(remap))
                    .collect();
            }
        }
        let cache = Arc::new(Mutex::new(decoded));
        let (warm, rx) = mpsc::sync_channel::<Vec<usize>>(1);
        if !paths.is_empty() {
            let weak = Arc::downgrade(&cache);
            let paths = paths.to_vec();
            std::thread::spawn(move || {
                while let Ok(mut batch) = rx.recv() {
                    while let Some(id) = batch.pop() {
                        if let Ok(newer) = rx.try_recv() {
                            batch = newer;
                            continue;
                        }
                        let Some(cache) = weak.upgrade() else { return };
                        if cache
                            .lock()
                            .map(|c| c.images.contains_key(&id))
                            .unwrap_or(true)
                        {
                            continue;
                        }
                        // A failed speculative read must not cache a blank frame.
                        if let Ok(image) = subtitle_image(&paths[id]) {
                            if let Ok(mut c) = cache.lock() {
                                c.insert(id, image.map(Arc::new));
                            }
                        }
                    }
                }
            });
        }
        Ok((Self { cache, warm }, slots))
    }
    pub(super) fn get(&self, id: usize, path: &Path) -> Result<Image> {
        if let Some(hit) = self.cache.lock().map_err(|e| e.to_string())?.get(id) {
            return Ok(hit);
        }
        let image = subtitle_image(path)?.map(Arc::new);
        self.cache
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id, image.clone());
        Ok(image)
    }
}

// Advance or rewind across half-open boundaries. Keep manifest order, including
// simultaneous entries, without scanning an hour of animation for each frame.
pub(super) struct VisibleEntries {
    events: Vec<(f64, usize, bool)>,
    cursor: usize,
    active: BTreeSet<usize>,
    warmed: Option<i64>,
}
impl VisibleEntries {
    pub(super) fn new(entries: &[SubtitleEntry]) -> Self {
        let mut events: Vec<_> = entries
            .iter()
            .enumerate()
            .flat_map(|(i, e)| [(e.start, i, true), (e.end, i, false)])
            .collect();
        events.sort_by(|a, b| a.0.total_cmp(&b.0));
        Self {
            events,
            cursor: 0,
            active: BTreeSet::new(),
            warmed: None,
        }
    }
    fn seek(&mut self, t: f64) {
        let next = self.events.partition_point(|e| e.0 <= t);
        while self.cursor != next {
            let forward = self.cursor < next;
            if !forward {
                self.cursor -= 1;
            }
            let (_, id, start) = self.events[self.cursor];
            if start == forward {
                self.active.insert(id);
            } else {
                self.active.remove(&id);
            }
            if forward {
                self.cursor += 1;
            }
        }
    }
    pub(super) fn at(
        &mut self,
        t: f64,
        entries: &[SubtitleEntry],
        images: &OverlayImages,
    ) -> &BTreeSet<usize> {
        self.seek(t);
        let bucket = (t * 4.).floor() as i64;
        if self.warmed != Some(bucket) {
            let mut next: Vec<_> = self.events[self.cursor..]
                .iter()
                .take_while(|e| e.0 <= t + 1.)
                .filter(|e| e.2)
                .map(|e| entries[e.1].image)
                .collect();
            // Warm the first frame during configuration too. On subsequent
            // seeks the foreground read is authoritative and never waits for
            // the worker. Prefer pictures at the requested time over future ones.
            next.reverse();
            next.extend(self.active.iter().map(|&i| entries[i].image));
            if next.is_empty() || images.warm.try_send(next).is_ok() {
                self.warmed = Some(bucket);
            }
        }
        &self.active
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries_preserve_order_in_both_directions() {
        let entries = [(1., 2.), (0., 3.), (2., 3.)].map(|(start, end)| SubtitleEntry {
            start,
            end,
            image: 0,
            before_slot: None,
            motion: None,
            rect: [0.; 4],
        });
        let mut v = VisibleEntries::new(&entries);
        for t in [2., 3., 1., 0., 1.999, 2., 0.] {
            v.seek(t);
            let expected = entries
                .iter()
                .enumerate()
                .filter(|(_, e)| e.start <= t && t < e.end)
                .map(|(i, _)| i)
                .collect::<BTreeSet<_>>();
            assert_eq!(v.active, expected);
        }
    }
    #[test]
    fn evict_cold_pixels_and_keep_transparent_hits() {
        let mut c = Cache::new(8);
        let image = Some(Arc::new(SubtitleImage {
            rgba: vec![0; 4],
            width: 1,
            height: 1,
            rect: [0.; 4],
        }));
        c.insert(0, image.clone());
        c.insert(1, image.clone());
        c.get(0);
        c.insert(2, image);
        c.insert(3, None);
        assert!(c.get(1).is_none() && c.get(0).is_some() && matches!(c.get(3), Some(None)));
        assert_eq!(c.bytes, 8);
    }
}
