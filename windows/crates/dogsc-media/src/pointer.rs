use dogsc_core::{Extra, PointerEvent};
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
/// One display of a screen group: its desktop rectangle (physical pixels) and
/// where it sits in the composed picture (normalized 0..1).
#[derive(Clone, Copy, Debug)]
pub struct PointerTile {
    pub desktop: (i32, i32, u32, u32),
    pub target: (f64, f64, f64, f64),
}
/// Map a cursor position to the composed picture of a screen group; `None`
/// when the cursor is on none of the recorded displays.
pub fn tile_position(tiles: &[PointerTile], px: i32, py: i32) -> Option<(f64, f64)> {
    let tile = tiles.iter().find(|t| {
        let (x, y, w, h) = t.desktop;
        px >= x && py >= y && px < x + w as i32 && py < y + h as i32
    })?;
    let (x, y, w, h) = tile.desktop;
    let u = (px - x) as f64 / w.max(1) as f64;
    let v = (py - y) as f64 / h.max(1) as f64;
    let (tx, ty, tw, th) = tile.target;
    Some((tx + u * tw, ty + v * th))
}
pub struct PointerRecorder {
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<Vec<PointerEvent>>>,
}
impl PointerRecorder {
    pub fn start(
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        journal: PathBuf,
        window: Option<usize>,
        tiles: Vec<PointerTile>,
    ) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let token = stop.clone();
        let worker = thread::spawn(move || {
            #[cfg(windows)]
            let _physical = crate::dpi::PhysicalCoordinates::enter();
            let origin = Instant::now();
            let mut result = vec![];
            let mut journal = File::create(journal).ok().map(BufWriter::new);
            let (mut left, mut right) = (false, false);
            while !token.load(Ordering::Relaxed) {
                if let Some((px, py, l, r)) = sample() {
                    let (x, y, width, height) = window
                        .and_then(window_bounds)
                        .unwrap_or((x, y, width, height));
                    let time = origin.elapsed().as_secs_f64();
                    let grouped = (!tiles.is_empty()).then(|| tile_position(&tiles, px, py));
                    let (nx, ny) = match grouped {
                        Some(Some(position)) => position,
                        Some(None) => (0.5, 0.5),
                        None => (
                            ((px - x) as f64 / width as f64).clamp(0.0, 1.0),
                            ((py - y) as f64 / height as f64).clamp(0.0, 1.0),
                        ),
                    };
                    let outside = match grouped {
                        Some(position) => position.is_none(),
                        None => px < x || py < y || px >= x + width as i32 || py >= y + height as i32,
                    };
                    let kind =
                        if outside {
                            "hidden"
                        } else if l && !left {
                            "leftClick"
                        } else if r && !right {
                            "rightClick"
                        } else {
                            "move"
                        };
                    result.push(PointerEvent {
                        time,
                        x: nx,
                        y: ny,
                        kind: kind.into(),
                        extra: Extra::new(),
                    });
                    if let Some(file) = journal.as_mut() {
                        if let Some(event) = result.last() {
                            let _ = serde_json::to_writer(&mut *file, event);
                            let _ = file.write_all(b"\n");
                            if result.len().is_multiple_of(60) {
                                let _ = file.flush();
                            }
                        }
                    }
                    left = l;
                    right = r;
                }
                thread::sleep(Duration::from_millis(16));
            }
            result
        });
        Self {
            stop,
            worker: Some(worker),
        }
    }
    pub fn finish(mut self) -> Vec<PointerEvent> {
        self.stop.store(true, Ordering::Relaxed);
        self.worker
            .take()
            .and_then(|t| t.join().ok())
            .unwrap_or_default()
    }
}
impl Drop for PointerRecorder {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn group_pointer_lands_on_the_screen_it_is_on() {
        // 4K at x 0..3840 shown in the left half; 1080p at 3840..5760 shown in the right half.
        let tiles = [
            PointerTile { desktop: (0, 0, 3840, 2160), target: (0.0, 0.0, 0.5, 1.0) },
            PointerTile { desktop: (3840, 0, 1920, 1080), target: (0.5, 0.0, 0.5, 1.0) },
        ];
        assert_eq!(tile_position(&tiles, 1920, 1080), Some((0.25, 0.5)));
        assert_eq!(tile_position(&tiles, 3840 + 960, 540), Some((0.75, 0.5)));
        // Below the shorter display: on no recorded screen.
        assert_eq!(tile_position(&tiles, 3840 + 960, 1500), None);
        assert_eq!(tile_position(&tiles, -10, 10), None);
    }
}
#[cfg(windows)]
fn sample() -> Option<(i32, i32, bool, bool)> {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCursorPos(point: *mut Point) -> i32;
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    let mut p = Point { x: 0, y: 0 };
    unsafe {
        if GetCursorPos(&mut p) == 0 {
            return None;
        }
        Some((p.x, p.y, GetAsyncKeyState(1) < 0, GetAsyncKeyState(2) < 0))
    }
}
#[cfg(not(windows))]
fn sample() -> Option<(i32, i32, bool, bool)> {
    None
}
#[cfg(windows)]
fn window_bounds(window: usize) -> Option<(i32, i32, u32, u32)> {
    crate::sources::window_bounds(window)
}
#[cfg(not(windows))]
fn window_bounds(_: usize) -> Option<(i32, i32, u32, u32)> {
    None
}
