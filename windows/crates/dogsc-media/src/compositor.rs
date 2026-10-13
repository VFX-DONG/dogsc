//! The frame compositor shared by the editor preview and the export: given a
//! project and an output size, `render` draws the picture at any output time
//! with the GPU renderer (crate `dogsc-gpu`). Every effect is described here
//! once; the preview draws onto the screen, the export into the encoder.
use crate::{
    command,
    export::segment_frames,
    MediaEngine, Result,
};
use dogsc_core::Project;
use dogsc_gpu::{Backdrop, Camera, Decoder, Focus, Frame, Gpu, Motion, Output, Redaction, RedactionStyle, Renderer, Shadow, Source, Sprite, SpriteCard};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

/// Video memory all tracks may keep decoded pictures in: a quarter of the
/// card's, between 512 MB and 4 GB (eleven seconds of 4K pictures).
fn cache_bytes(gpu: &Gpu) -> u64 {
    (gpu.video_memory / 4).clamp(512 << 20, 4 << 30)
}
/// Idle decoding reaches this far past the shown time.
const PREFETCH: f64 = 1.0;

fn hex_color(value: &str) -> Option<[u8; 4]> {
    let s = value.strip_prefix('#').unwrap_or(value);
    if !(s.len() == 6 || s.len() == 8) || !s.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |i: usize| u8::from_str_radix(&s[i..i + 2], 16).unwrap();
    Some([byte(0), byte(2), byte(4), if s.len() == 8 { byte(6) } else { 255 }])
}

/// The output-sized RGBA background, made with the same filters as the FFmpeg export.
fn background(engine: &MediaEngine, p: &Project, w: u32, h: u32, dir: &Path) -> Result<Vec<u8>> {
    let Some(path) = crate::effects::prepare_background(&p.canvas.background, w, h, dir)? else {
        let color = hex_color(&p.canvas.background).ok_or("Canvas background must be a hexadecimal color (#RRGGBB)")?;
        return Ok(std::iter::repeat([color[0], color[1], color[2], 255]).take((w * h) as usize).flatten().collect());
    };
    let sigma = crate::export::background_blur_sigma(p, w, h);
    let chain = if sigma > 0.0 {
        let margin = (sigma * 3.0).ceil() as u32;
        let (wide, tall) = (w + margin * 2, h + margin * 2);
        format!("scale={wide}:{tall}:force_original_aspect_ratio=increase,crop={wide}:{tall},gblur=sigma={sigma:.3}:steps=3,crop={w}:{h}:{margin}:{margin}")
    } else {
        format!("scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}")
    };
    let output = command(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(&path)
        .args(["-vf", &format!("{chain},format=rgba"), "-frames:v", "1", "-f", "rawvideo", "-"])
        .output()
        .map_err(|e| format!("Background: {e}"))?;
    if !output.status.success() || output.stdout.len() != (w * h * 4) as usize {
        return Err(format!("Background: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    Ok(output.stdout)
}

/// A sticker's pictures at its base size, as the FFmpeg export scales it
/// (`stickers` in effects.rs): one for an image, one per output frame of a
/// loop for an animation, which plays from the start of the export.
struct StickerImage {
    frames: Vec<Vec<u8>>,
    width: u32,
    height: u32,
}

fn sticker_image(engine: &MediaEngine, s: &dogsc_core::Sticker, output_width: u32, fps: u32) -> Result<StickerImage> {
    let info = engine.probe(&s.source_path)?;
    let width = ((s.width * output_width as f64) as u32).max(2);
    // scale=w:-1 keeps the aspect ratio, rounding to the nearest pixel.
    let height = ((width as u64 * info.height as u64 + info.width as u64 / 2) / info.width.max(1) as u64).max(1) as u32;
    let still = Path::new(&s.source_path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp"));
    let size = (width * height * 4) as usize;
    // Enough frames for one loop, but at most the export's length (and 256 MB).
    let limit = ((256 << 20) / size).max(1);
    let mut cmd = command(&engine.ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-i"]).arg(&s.source_path);
    let filters = if still { format!("scale={width}:{height},format=rgba") } else { format!("fps={fps},scale={width}:{height},format=rgba") };
    cmd.args(["-vf", &filters, "-frames:v", &if still { 1 } else { limit }.to_string(), "-f", "rawvideo", "-"]);
    let output = cmd.output().map_err(|e| format!("Sticker: {e}"))?;
    if !output.status.success() || output.stdout.len() < size {
        return Err(format!("Sticker {}: {}", s.source_path, String::from_utf8_lossy(&output.stderr).trim()));
    }
    let frames = output.stdout.chunks_exact(size).map(<[u8]>::to_vec).collect();
    Ok(StickerImage { frames, width, height })
}

/// Where sticker `s` is drawn at output time `t`, as the FFmpeg export draws it.
/// A sticker as the editor shows it at one time (dogsc_core::stickers_at),
/// on sprite `slot`: centred, sized by its picture's aspect, styled as a
/// macOS card (sizes in pixels of a 1920-wide canvas).
fn sticker_sprite(s: &dogsc_core::StickerScene, slot: usize, image: &StickerImage, w: f64, h: f64) -> Sprite {
    let width = (w * s.width * s.scale).max(2.0);
    let height = width * image.height as f64 / image.width.max(1) as f64;
    let unit = w / 1920.0;
    let color = hex_color(&s.border_color).unwrap_or([255, 255, 255, 255]).map(|v| v as f32 / 255.0);
    Sprite {
        slot,
        center: [(w * s.x) as f32, (h * s.y) as f32],
        size: [width as f32, height as f32],
        rotation: s.rotation.to_radians() as f32,
        opacity: s.opacity as f32,
        card: Some(SpriteCard {
            radius: (s.corner_radius * unit).clamp(0.0, width.min(height) / 2.0) as f32,
            border: if s.border_width > 0.0 { (s.border_width * unit).max(0.5) as f32 } else { 0.0 },
            border_color: color,
            shadow_opacity: if s.shadow_opacity > 0.001 { s.shadow_opacity as f32 } else { 0.0 },
            shadow_sigma: (s.shadow_radius * unit) as f32,
            shadow_offset: [(s.shadow_offset_x * unit) as f32, (s.shadow_offset_y * unit) as f32],
        }),
    }
}

/// One subtitle on screen: the output frames it shows on (as the editor's
/// times round to frames), its picture and where that goes.
struct SubtitleEntry {
    first: u64,
    end: u64,
    /// Index into the track's pictures.
    image: usize,
    /// x, y, width, height as fractions of the output.
    rect: [f64; 4],
}

/// The subtitle track the editor made (see `prepare_subtitle_track`): a JSON
/// manifest of entries in drawing order, `{start, end, image, rect}`, times in
/// seconds, `rect` as fractions of the output. Returns the entries and the
/// distinct pictures they use.
fn subtitle_manifest(path: &Path, fps: u32) -> Result<(Vec<SubtitleEntry>, Vec<PathBuf>)> {
    let text = fs::read_to_string(path).map_err(|e| format!("Subtitles: {e}"))?;
    let manifest: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("Subtitles: {e}"))?;
    let (mut entries, mut images) = (Vec::new(), Vec::<PathBuf>::new());
    for entry in manifest.get("entries").and_then(serde_json::Value::as_array).into_iter().flatten() {
        let number = |key: &str| entry.get(key).and_then(serde_json::Value::as_f64).filter(|v| v.is_finite());
        let (Some(start), Some(end), Some(image)) = (number("start"), number("end"), entry.get("image").and_then(serde_json::Value::as_str)) else {
            return Err("Subtitles: bad entry".into());
        };
        let rect: Vec<f64> = entry.get("rect").and_then(serde_json::Value::as_array).into_iter().flatten().filter_map(serde_json::Value::as_f64).collect();
        let [x, y, w, h] = rect[..] else { return Err("Subtitles: bad rectangle".into()) };
        let image = PathBuf::from(image);
        let index = match images.iter().position(|known| *known == image) {
            Some(index) => index,
            None => {
                images.push(image);
                images.len() - 1
            }
        };
        let (first, end) = ((start * fps as f64).round() as u64, (end * fps as f64).round() as u64);
        if end > first {
            entries.push(SubtitleEntry { first, end, image: index, rect: [x, y, w, h] });
        }
    }
    Ok((entries, images))
}

/// A subtitle picture: the part of the image with any text, and where that
/// part is as fractions of the whole image.
struct SubtitleImage {
    rgba: Vec<u8>,
    width: u32,
    height: u32,
    /// x, y, width, height as fractions of the image.
    rect: [f64; 4],
}

/// The subtitle pictures, decoded ahead of time on a thread of their own
/// (decoding a picture when it comes up would stall that frame). Each is
/// None while pending; Some(None) when it shows nothing.
type SubtitleImages = Arc<Mutex<Vec<Option<Option<Arc<SubtitleImage>>>>>>;

fn decode_subtitles_ahead(paths: Vec<PathBuf>) -> SubtitleImages {
    let images: SubtitleImages = Arc::new(Mutex::new(vec![None; paths.len()]));
    let weak = Arc::downgrade(&images);
    std::thread::spawn(move || {
        for (k, path) in paths.iter().enumerate() {
            // The compositor gone (a new project): stop.
            let Some(images) = weak.upgrade() else { return };
            if images.lock().map(|list| list[k].is_some()).unwrap_or(true) {
                continue;
            }
            drop(images);
            let image = subtitle_image(path).ok().flatten().map(Arc::new);
            let Some(images) = weak.upgrade() else { return };
            if let Ok(mut list) = images.lock() {
                list[k].get_or_insert(image);
            };
        }
    });
    images
}

/// A subtitle picture (any size), cropped to its text, or None when it is
/// empty.
fn subtitle_image(path: &Path) -> Result<Option<SubtitleImage>> {
    let file = fs::File::open(path).map_err(|e| format!("Subtitle image: {e}"))?;
    let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16 | png::Transformations::ALPHA);
    let mut reader = decoder.read_info().map_err(|e| format!("Subtitle image: {e}"))?;
    let mut pixels = vec![0; reader.output_buffer_size().ok_or("Subtitle image too large")?];
    let info = reader.next_frame(&mut pixels).map_err(|e| format!("Subtitle image: {e}"))?;
    if info.color_type != png::ColorType::Rgba {
        return Err(format!("Subtitle image is {:?}, not RGBA", info.color_type));
    }
    pixels.truncate(info.buffer_size());
    let (w, h) = (info.width as usize, info.height as usize);
    let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
    for y in 0..h {
        let row = &pixels[y * w * 4..(y + 1) * w * 4];
        if let Some(first) = row.chunks_exact(4).position(|p| p[3] > 0) {
            let last = w - 1 - row.chunks_exact(4).rev().position(|p| p[3] > 0).unwrap();
            (left, right, top, bottom) = (left.min(first), right.max(last + 1), top.min(y), y + 1);
        }
    }
    if right <= left {
        return Ok(None);
    }
    // A pixel of margin keeps the edges' filtering as in the whole picture.
    let (left, top, right, bottom) = (left.saturating_sub(1), top.saturating_sub(1), (right + 1).min(w), (bottom + 1).min(h));
    let mut rgba = Vec::with_capacity((right - left) * (bottom - top) * 4);
    for y in top..bottom {
        rgba.extend_from_slice(&pixels[(y * w + left) * 4..(y * w + right) * 4]);
    }
    let (fw, fh) = (w as f64, h as f64);
    Ok(Some(SubtitleImage {
        rgba,
        width: (right - left) as u32,
        height: (bottom - top) as u32,
        rect: [left as f64 / fw, top as f64 / fh, (right - left) as f64 / fw, (bottom - top) as f64 / fh],
    }))
}

/// The redactions showing at output time `t`, as effects::redactions draws
/// them: whole plane pixels, linear fades, shown from start to end inclusive.
/// The redactions shown at `t` (the editor's), on the plane: blur grows with
/// its transition inside a rounded area; a spotlight darkens all else.
fn redactions_at(p: &dogsc_core::Project, t: f64) -> Result<Vec<Redaction>> {
    let mut out = Vec::new();
    for r in p.redactions.iter() {
        let amount = r.progress(t);
        if amount <= 0.0 {
            continue;
        }
        let w = (r.width * p.width as f64).round().max(2.0);
        let h = (r.height * p.height as f64).round().max(2.0);
        let x = (r.x * p.width as f64).round();
        let y = (r.y * p.height as f64).round();
        let radius = (w.min(h) * r.corner_radius.clamp(0.0, 0.5)) as f32;
        let (style, opacity) = match r.style.as_str() {
            "blur" => (RedactionStyle::Blur(((4.0 + 44.0 * r.intensity) * amount).max(0.05) as f32), 1.0),
            "spotlight" => (RedactionStyle::Spotlight { dimming: (r.spotlight_dimming * amount) as f32 }, 1.0),
            "pixelate" | "mosaic" => {
                let block = (r.intensity * 30.0).max(2.0);
                (RedactionStyle::Pixelate { columns: (w / block).max(1.0) as u32, rows: (h / block).max(1.0) as u32 }, amount)
            }
            "black" | "solid" => (RedactionStyle::Black, amount),
            // Other styles (newer projects) soften the area.
            _ => (RedactionStyle::Blur(((4.0 + 44.0 * r.intensity) * amount).max(0.05) as f32), 1.0),
        };
        out.push(Redaction { rect: [x as f32, y as f32, w as f32, h as f32], style, opacity: opacity as f32, radius });
    }
    Ok(out)
}

/// One file being decoded, and the pictures of it decoded so far, kept in
/// video memory: going back over them (scrubbing, stepping) costs nothing.
/// Pictures are asked for in any order: playing forward decodes on, going back
/// before what is kept or far ahead seeks (to the keyframe before) first.
struct Track {
    decoder: Decoder,
    /// The track's own decoding device and the way to the drawing one;
    /// back to `pool` when the track closes.
    link: Option<dogsc_gpu::Link>,
    pool: DevicePool,
    /// Duration of one source frame.
    period: f64,
    /// Decoded pictures, in no particular order; `used` orders them for eviction.
    cache: Vec<Cached>,
    /// Pictures evicted from `cache`, written again for new frames (instead
    /// of a new texture for every frame).
    spare: Vec<Source>,
    /// The picture shown (an index into `cache`).
    shown: Option<usize>,
    /// Time of the last picture read from the decoder.
    position: Option<f64>,
    /// A picture read but not yet kept (its texture lives until the next read).
    pending: Option<dogsc_gpu::DecodedFrame>,
    ended: bool,
    /// Bytes of one picture.
    frame_bytes: u64,
}

struct Cached {
    seconds: f64,
    source: Source,
    used: u64,
}

/// Evicted pictures a track keeps to reuse.
const SPARE_PICTURES: usize = 4;

/// Further ahead than this, seeking beats decoding through.
const SEEK_AHEAD: f64 = 1.0;

/// When to stop decoding for now, and the clock for eviction.
#[derive(Clone, Copy)]
struct Budget {
    until: Option<Instant>,
    tick: u64,
}

impl Budget {
    fn spent(&self) -> bool {
        self.until.is_some_and(|t| Instant::now() >= t)
    }
}

/// Decoding devices of closed tracks, for the next files (see dogsc_gpu::Link).
#[derive(Clone, Default)]
struct DevicePool(Arc<Mutex<Vec<SendGpu>>>);

/// Devices kept for reuse at most.
const POOLED_DEVICES: usize = 8;

impl DevicePool {
    fn take(&self) -> Result<Gpu> {
        match self.0.lock().map_err(|e| e.to_string())?.pop() {
            Some(SendGpu(gpu)) => Ok(gpu),
            None => Gpu::new(),
        }
    }

    fn give(&self, gpu: Gpu) {
        if let Ok(mut pool) = self.0.lock() {
            if pool.len() < POOLED_DEVICES {
                pool.push(SendGpu(gpu));
            }
        }
    }
}

impl Drop for Track {
    fn drop(&mut self) {
        // The pictures and the decoder go first; the device is used again.
        self.cache.clear();
        self.spare.clear();
        self.pending = None;
        if let Some(link) = self.link.take() {
            self.pool.give(link.into_decode_gpu());
        }
    }
}

impl Track {
    /// Open `path` for pictures drawn on `gpu`, decoded on a device of the
    /// track's own (from `pool`).
    fn open(gpu: &Gpu, pool: &DevicePool, path: &Path) -> Result<Self> {
        let link = dogsc_gpu::Link::new(gpu, pool.take()?)?;
        let decoder = Decoder::open(link.decode_gpu(), path)?;
        let period = 1.0 / decoder.fps.max(1.0);
        let frame_bytes = decoder.width as u64 * decoder.height as u64 * 3 / 2;
        Ok(Self { decoder, link: Some(link), pool: pool.clone(), period, cache: Vec::new(), spare: Vec::new(), shown: None, position: None, pending: None, ended: false, frame_bytes })
    }


    fn source(&self) -> Option<&Source> {
        self.shown.map(|i| &self.cache[i].source)
    }

    fn seek(&mut self, target: f64) -> Result<()> {
        self.pending = None;
        self.decoder.seek(target)?;
        self.position = None;
        self.ended = false;
        Ok(())
    }

    /// Keep the pending picture (copied out of the decoder's pool).
    fn keep(&mut self, gpu: &Gpu, tick: u64) -> Result<usize> {
        let frame = self.pending.as_ref().unwrap();
        if let Some(i) = self.cache.iter().position(|c| (c.seconds - frame.seconds).abs() < 1e-6) {
            self.cache[i].used = tick;
            return Ok(i);
        }
        let link = self.link.as_mut().ok_or("Track closed")?;
        let mut source = match self.spare.pop() {
            Some(source) => source,
            None => Source::new(gpu, self.decoder.width, self.decoder.height)?,
        };
        (source.bt709, source.full_range) = (self.decoder.bt709, self.decoder.full_range);
        link.upload(gpu, &source, frame)?;
        self.cache.push(Cached { seconds: frame.seconds, source, used: tick });
        Ok(self.cache.len() - 1)
    }

    /// The picture whose time is the nearest to `time` (the FFmpeg `fps`
    /// filter's choice; ties go to the later one), never one from before
    /// `start` (the clip's first source time) unless nothing else exists yet.
    /// With a budget, stops decoding when it is spent, showing the nearest
    /// picture there is: returns whether the shown picture is the right one.
    fn show(&mut self, gpu: &Gpu, start: f64, time: f64, budget: Budget) -> Result<bool> {
        let limit = time + self.period / 2.0 + 1e-6;
        let lower = start - 1e-6;
        // Already decoded: the picture covering `time`, or the clip's first
        // picture when `time` is before it.
        let covering = |c: &Cached| c.seconds <= limit && c.seconds > limit - self.period && c.seconds >= lower;
        let first = |c: &Cached| c.seconds > limit && c.seconds >= lower && c.seconds - start < self.period - 1e-6;
        if let Some(i) = self.cache.iter().position(covering).or_else(|| self.cache.iter().position(first)) {
            self.cache[i].used = budget.tick;
            self.shown = Some(i);
            return Ok(true);
        }
        let reachable = self.position.is_some_and(|p| p < limit && time - p <= SEEK_AHEAD);
        if !reachable {
            self.seek(time.max(start))?;
        }
        // Decode on: the last picture at or before the limit is the one. At
        // least one picture per call, so asking again always gets further.
        let mut best: Option<usize> = None;
        let mut decoded = 0;
        loop {
            if self.pending.is_none() && !self.ended {
                if decoded > 0 && budget.spent() {
                    self.show_nearest(time, best, budget.tick);
                    return Ok(false);
                }
                self.pending = self.decoder.next()?;
                self.ended = self.pending.is_none();
                decoded += 1;
                if let Some(frame) = &self.pending {
                    self.position = Some(frame.seconds);
                }
            }
            let Some(frame) = &self.pending else {
                // The end of the file: the last picture before it.
                if best.is_some() {
                    self.shown = best;
                }
                return Ok(true);
            };
            let seconds = frame.seconds;
            if seconds >= lower || seconds < 0.0 {
                let first = best.is_none() && self.shown.is_none_or(|i| self.cache[i].seconds < start - self.period / 2.0);
                if seconds > limit && !first {
                    self.shown = best.or(self.shown);
                    return Ok(true);
                }
                let i = self.keep(gpu, budget.tick)?;
                best = Some(i);
                self.pending = None;
                if seconds > limit {
                    self.shown = best;
                    return Ok(true);
                }
            } else {
                self.pending = None;
            }
        }
    }

    /// Short of the right picture: the kept one nearest to `time`.
    fn show_nearest(&mut self, time: f64, best: Option<usize>, tick: u64) {
        let nearest = self.cache.iter().enumerate().min_by(|a, b| (a.1.seconds - time).abs().total_cmp(&(b.1.seconds - time).abs())).map(|(i, _)| i);
        if let Some(i) = best.or(nearest) {
            self.cache[i].used = tick;
            self.shown = Some(i);
        }
    }

    /// While nothing else is asked: decode on to `until`, keeping the pictures.
    /// Returns whether there is more to do.
    fn prefetch(&mut self, gpu: &Gpu, until: f64, budget: Budget) -> Result<bool> {
        loop {
            if self.ended || self.position.is_some_and(|p| p >= until) {
                return Ok(false);
            }
            if budget.spent() {
                return Ok(true);
            }
            if self.pending.is_none() {
                self.pending = self.decoder.next()?;
                self.ended = self.pending.is_none();
                match &self.pending {
                    Some(frame) => self.position = Some(frame.seconds),
                    None => return Ok(false),
                }
            }
            self.keep(gpu, budget.tick)?;
            self.pending = None;
        }
    }

    /// Whether the picture at `time` is decoded already or a short decode
    /// ahead (no seeking).
    fn reaches(&self, time: f64) -> bool {
        self.cache.iter().any(|c| (c.seconds - time).abs() <= self.period)
            || self.position.is_some_and(|p| p <= time + self.period && time - p <= SEEK_AHEAD)
    }

    /// Drop the picture at `index` (not the shown one).
    fn evict(&mut self, index: usize) {
        let evicted = self.cache.swap_remove(index);
        // The least used picture: drawn many frames ago, safe to write again.
        if self.spare.len() < SPARE_PICTURES {
            self.spare.push(evicted.source);
        }
        let moved = self.cache.len();
        if self.shown == Some(moved) {
            self.shown = Some(index);
        }
    }
}

/// Opening a file and decoding its first pictures takes tens of milliseconds
/// (a 4K file: 40 ms to open, 20 ms to the first picture); done when the clip
/// comes up, playing would stall at every cut. The clips coming up are
/// prepared on a thread of their own instead: opened, at their start, their
/// first pictures decoded. Tracks no longer needed are closed there too.
struct Preparer {
    jobs: std::sync::mpsc::Sender<Job>,
    done: std::sync::mpsc::Receiver<(PathBuf, u64, Option<SendTrack>)>,
    /// Asked for and not back yet: (file, clip start bits).
    asked: Vec<(PathBuf, u64)>,
    /// Prepared, waiting for their clip: (file, clip start bits, track).
    ready: Vec<(PathBuf, u64, Track)>,
}

enum Job {
    Prepare(PathBuf, f64),
    Close(SendTrack),
}

/// A track moving between the preparing thread and the compositor. The
/// device is multithread-protected (see Gpu::new), so its decoder and
/// pictures may be used from either thread, one at a time.
struct SendTrack(Track);
unsafe impl Send for SendTrack {}

/// How far ahead clips are prepared, seconds of output time.
const PREPARE_AHEAD: f64 = 1.5;
/// Prepared tracks kept at most (each holds a few pictures).
const PREPARED_KEPT: usize = 6;
/// Pictures decoded ahead by the preparing thread, seconds of source time.
const PREPARED_SPAN: f64 = 0.2;

impl Preparer {
    fn new(gpu: Gpu, pool: DevicePool) -> Self {
        let (jobs, inbox) = std::sync::mpsc::channel::<Job>();
        let (outbox, done) = std::sync::mpsc::channel();
        let gpu = SendGpu(gpu);
        std::thread::spawn(move || {
            let gpu = gpu;
            for job in inbox {
                match job {
                    Job::Prepare(file, start) => {
                        let prepared = (|| -> Result<Track> {
                            let mut track = Track::open(&gpu.0, &pool, &file)?;
                            if start > 0.0 {
                                track.seek(start)?;
                            }
                            let unlimited = Budget { until: None, tick: 0 };
                            track.show(&gpu.0, start, start, unlimited)?;
                            track.prefetch(&gpu.0, start + PREPARED_SPAN, unlimited)?;
                            Ok(track)
                        })();
                        if outbox.send((file, start.to_bits(), prepared.ok().map(SendTrack))).is_err() {
                            return;
                        }
                    }
                    Job::Close(track) => drop(track),
                }
            }
        });
        Self { jobs, done, asked: Vec::new(), ready: Vec::new() }
    }

    /// Take what the thread finished.
    fn collect(&mut self) {
        for (file, start, track) in self.done.try_iter() {
            self.asked.retain(|(f, s)| !(*f == file && *s == start));
            if let Some(SendTrack(track)) = track {
                self.ready.push((file, start, track));
                if self.ready.len() > PREPARED_KEPT {
                    let (_, _, oldest) = self.ready.remove(0);
                    let _ = self.jobs.send(Job::Close(SendTrack(oldest)));
                }
            }
        }
    }

    fn ask(&mut self, file: &Path, start: f64) {
        let key = (file.to_path_buf(), start.to_bits());
        if self.asked.contains(&key) || self.ready.iter().any(|(f, s, _)| *f == key.0 && *s == key.1) {
            return;
        }
        if self.jobs.send(Job::Prepare(key.0.clone(), start)).is_ok() {
            self.asked.push(key);
        }
    }

    /// The prepared track of `file` for the clip starting at `start`, if it
    /// reaches `time`.
    fn take(&mut self, file: &Path, start: f64, time: f64) -> Option<Track> {
        let i = self.ready.iter().position(|(f, s, t)| f == file && *s == start.to_bits() && t.reaches(time))?;
        Some(self.ready.remove(i).2)
    }

    fn close(&self, track: Track) {
        let _ = self.jobs.send(Job::Close(SendTrack(track)));
    }
}

struct SendGpu(Gpu);
unsafe impl Send for SendGpu {}

/// The files a clip's pictures come from: its recording, or every display of
/// a screen group.
fn segment_files(p: &Project, s: &dogsc_core::Segment) -> Vec<PathBuf> {
    let asset = p.source_for_segment(s);
    let path = PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&p.source_path));
    let tiles = asset.map(|v| &v.screens).unwrap_or(&p.screens);
    if tiles.len() > 1 {
        tiles.iter().enumerate().map(|(k, t)| if k == 0 { path.clone() } else { PathBuf::from(&t.source_path) }).collect()
    } else {
        vec![path]
    }
}

/// Where the last `render` spent its time, milliseconds: decoding pictures
/// (opening files included), preparing the cursor, sprites and effects,
/// issuing the drawing, freeing cached pictures.
#[derive(Clone, Copy, Debug, Default)]
pub struct Timings {
    pub decode: f64,
    pub prepare: f64,
    pub draw: f64,
    pub evict: f64,
}

/// Everything derived from one project at one output size.
struct Scene {
    project: Project,
    width: u32,
    height: u32,
    fps: u32,
    crop: [f32; 4],
    border_width: f32,
    border_color: [f32; 4],
    shadow: Option<Shadow>,
    chrome: bool,
    moves: bool,
    background: SceneBackground,
    /// Stickers bottom layer first, and the picture each slot shows.
    /// In drawing order (dogsc_core::stickers_at's); a sticker's index is its sprite slot.
    stickers: Vec<(dogsc_core::Sticker, Arc<StickerImage>)>,
    sticker_frames: Vec<usize>,
    /// The subtitles, their pictures (decoded ahead), and the picture on
    /// each subtitle sprite slot (after the stickers').
    subtitles: Vec<SubtitleEntry>,
    subtitle_paths: Vec<PathBuf>,
    subtitle_images: SubtitleImages,
    subtitle_slots: Vec<Option<usize>>,
    focus: Option<dogsc_core::PreparedScene>,
    /// The zooms, with the automatic camera's paths.
    zooms: dogsc_core::ZoomTrack,
    cursor: Option<crate::effects::CursorFrames>,
    /// The first output frame of each clip, then the total.
    starts: Vec<u64>,
}

/// What the canvas background draws each frame.
enum SceneBackground {
    Picture,
    /// A pattern: its colour, tile size (drawn, and before snapping) and
    /// drift in tiles a second.
    Pattern { color: [f32; 3], tile: f64, period: f64, drift: (f64, f64) },
    Aurora { scale: f32, opacity: f32 },
    /// A looping video, blurred by `blur` output pixels.
    Video { file: PathBuf, blur: f32 },
}

/// A frame's background: ready to draw, or a video frame to look up.
enum FrameBackground {
    Ready(dogsc_gpu::Background<'static>),
    Video { file: PathBuf, fill: [f32; 4], blur: f32 },
}

/// Draws projects with the GPU renderer. Keeps the compiled renderer and the
/// open decoders across `configure` calls, so editing and resizing are cheap.
pub struct Compositor {
    gpu: Gpu,
    renderer: Option<Renderer>,
    tracks: HashMap<PathBuf, Track>,
    scene: Option<Scene>,
    backgrounds: HashMap<(String, u64, u32, u32), Arc<Vec<u8>>>,
    sticker_images: HashMap<(String, u32, u32), Arc<StickerImage>>,
    /// Counts renders: the age of cached pictures.
    tick: u64,
    /// The pictures last asked for: (file, clip start, source time).
    wanted: Vec<(PathBuf, f64, f64)>,
    timings: Timings,
    preparer: Preparer,
    pool: DevicePool,
}

impl Compositor {
    pub fn new(gpu: Gpu) -> Self {
        let pool = DevicePool::default();
        Self { gpu: gpu.clone(), renderer: None, tracks: HashMap::new(), scene: None, backgrounds: HashMap::new(), sticker_images: HashMap::new(), tick: 0, wanted: Vec::new(), timings: Timings::default(), preparer: Preparer::new(gpu.clone(), pool.clone()), pool }
    }

    /// Where the last `render` spent its time.
    pub fn timings(&self) -> Timings {
        self.timings
    }

    pub fn gpu(&self) -> &Gpu {
        &self.gpu
    }

    /// The output size `configure` set, if any.
    pub fn size(&self) -> Option<(u32, u32)> {
        self.scene.as_ref().map(|s| (s.width, s.height))
    }

    /// Forget views of an output texture before it is released or resized.
    pub fn release_output(&mut self, texture: &dogsc_gpu::ID3D11Texture2D) {
        if let Some(renderer) = &mut self.renderer {
            renderer.release_output(texture);
        }
    }

    /// Draw a frame this compositor rendered into `from` into `to`, scaled.
    pub fn blit(&mut self, from: &dogsc_gpu::ID3D11Texture2D, to: &dogsc_gpu::ID3D11Texture2D) -> Result<()> {
        self.renderer.as_mut().ok_or("Compositor not configured")?.blit(&self.gpu, from, to)
    }

    /// The number of output frames at the configured frame rate.
    pub fn frame_count(&self) -> u64 {
        self.scene.as_ref().map(|s| *s.starts.last().unwrap()).unwrap_or(0)
    }

    /// Draw `p` at `width` × `height` from now on. Decoders of files the
    /// project still uses stay open; `scratch` holds temporary files.
    pub fn configure(&mut self, engine: &MediaEngine, p: &Project, width: u32, height: u32, fps: u32, scratch: &Path) -> Result<()> {
        p.validate()?;
        // Layout, exactly as the FFmpeg graph rounds it.
        let layout = p.canvas_layout(width as f64, height as f64)?;
        let cropw = (layout.source_width.round() as u32 & !1).max(2);
        let croph = (layout.source_height.round() as u32 & !1).max(2);
        let cropx = (layout.source_x.round() as u32).min(p.width.saturating_sub(cropw));
        let cropy = (layout.source_y.round() as u32).min(p.height.saturating_sub(croph));
        let border = hex_color(&layout.border_color).unwrap_or([255, 255, 255, 255]);
        // The shadow as macOS draws it: its strength the opacity (stored as
        // 80× it), blurred 22 and dropped 12 pixels at a 1080 short side,
        // with the card's scale (see `render`).
        let shadow = (p.canvas.shadow > 0.0).then(|| Shadow {
            offset: [0.0, 12.0],
            opacity: (p.canvas.shadow / 80.0).min(1.0) as f32,
            sigma: 22.0,
        });

        // macOS backgrounds the GPU draws each frame; a colour, gradient or
        // image is a picture drawn once (videos and patterns start from the
        // macOS placeholder colour).
        use crate::background::{background_kind, pattern_spec, pattern_tile, tile_size, BackgroundKind};
        let kind = background_kind(&p.canvas.background);
        let picture = if kind == BackgroundKind::Picture { p.canvas.background.clone() } else { "#2D3342".into() };
        let blur = (crate::export::background_blur_sigma(p, width, height) * 1000.0).round() as u64;
        let key = (picture.clone(), blur, width, height);
        let background = match self.backgrounds.get(&key) {
            Some(b) => b.clone(),
            None => {
                let mut source = p.clone();
                source.canvas.background = picture;
                let b = Arc::new(background(engine, &source, width, height, scratch)?);
                if self.backgrounds.len() >= 8 {
                    self.backgrounds.clear();
                }
                self.backgrounds.insert(key, b.clone());
                b
            }
        };
        match &mut self.renderer {
            Some(r) => r.resize(&self.gpu, width, height, &background)?,
            None => self.renderer = Some(Renderer::new(&self.gpu, width, height, &background)?),
        }
        let renderer = self.renderer.as_mut().unwrap();
        let short = width.min(height) as f64;
        let scene_background = match kind {
            BackgroundKind::Picture => SceneBackground::Picture,
            BackgroundKind::Pattern { id, drift } => {
                let period = tile_size(id, short, p.canvas.pattern_scale);
                let tile = (period * 2.0).round() / 2.0;
                match pattern_tile(id, tile, p.canvas.pattern_opacity) {
                    Some((rgba, size)) => renderer.set_pattern_tile(&self.gpu, &rgba, size)?,
                    None => renderer.clear_pattern_tile(),
                }
                let color = pattern_spec(id).map(|s| s.background.map(|v| v as f32)).unwrap_or([0.0; 3]);
                SceneBackground::Pattern { color, tile, period, drift }
            }
            BackgroundKind::Aurora => SceneBackground::Aurora { scale: p.canvas.pattern_scale as f32, opacity: p.canvas.pattern_opacity as f32 },
            BackgroundKind::Video(file) => SceneBackground::Video {
                file: PathBuf::from(file),
                blur: crate::export::background_blur_sigma_for(p.canvas.background_blur, width, height) as f32,
            },
        };
        // The frame's chrome, drawn once for the card at rest at twice its
        // size (so a zoomed card stays sharp), at most 4096 pixels across.
        let chrome = match p.rest_decoration(width as f64, height as f64, 1.0)? {
            Some(rest) => {
                let resolution = (4096.0 / rest.outer[2].max(rest.outer[3]).max(1.0)).min(2.0);
                let d = p.rest_decoration(width as f64, height as f64, resolution)?.ok_or("Frame")?;
                let image = crate::chrome::chrome_image(&d);
                renderer.set_chrome(&self.gpu, &image.rgba, image.width, image.height)?;
                true
            }
            None => false,
        };
        let mut stickers = Vec::new();
        for s in &p.stickers {
            let key = (s.source_path.clone(), ((s.width * width as f64) as u32).max(2), fps);
            let image = match self.sticker_images.get(&key) {
                Some(i) => i.clone(),
                None => {
                    let i = Arc::new(sticker_image(engine, s, width, fps)?);
                    if self.sticker_images.len() >= 32 {
                        self.sticker_images.clear();
                    }
                    self.sticker_images.insert(key, i.clone());
                    i
                }
            };
            stickers.push((s.clone(), image));
        }
        // In the editor's drawing order: bottom layer first, then by ID.
        stickers.sort_by(|(a, _), (b, _)| a.layer.cmp(&b.layer).then_with(|| a.id.to_uppercase().cmp(&b.id.to_uppercase())));
        let (subtitles, subtitle_paths) = match crate::effects::subtitle_track(p) {
            Some(manifest) => subtitle_manifest(Path::new(&manifest), fps)?,
            None => (vec![], vec![]),
        };
        for (slot, (_, image)) in stickers.iter().enumerate() {
            renderer.set_sprite(&self.gpu, slot, &image.frames[0], image.width, image.height)?;
        }
        // The focus effect as the FFmpeg export drew it: its mask grid, and
        // the blur measured in plane pixels.
        let focused = p.zooms.iter().any(|z| z.focus_effect.is_some()) || p.screen_motions.iter().any(|m| m.focus_effect.is_some());
        let mut starts = vec![0u64];
        for frames in segment_frames(p, fps) {
            starts.push(starts.last().unwrap() + frames);
        }
        // Decoders of files no clip uses any more are closed.
        let mut used: Vec<PathBuf> = Vec::new();
        for s in &p.segments {
            let asset = p.source_for_segment(s);
            used.push(PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&p.source_path)));
            used.extend(asset.map(|v| &v.screens).unwrap_or(&p.screens).iter().skip(1).map(|t| PathBuf::from(&t.source_path)));
            let camera = &p.resolve_source(s.source_id.as_deref())?.camera.source_path;
            if !camera.is_empty() {
                used.push(PathBuf::from(camera));
            }
        }
        if let SceneBackground::Video { file, .. } = &scene_background {
            used.push(file.clone());
        }
        self.tracks.retain(|path, _| used.contains(path));
        self.scene = Some(Scene {
            project: p.clone(),
            width,
            height,
            fps,
            crop: [cropx as f32, cropy as f32, cropw as f32, croph as f32],
            border_width: layout.border_width as f32,
            border_color: border.map(|v| v as f32 / 255.0),
            shadow,
            chrome,
            moves: !p.screen_motions.is_empty() || p.intro.enabled,
            background: scene_background,
            sticker_frames: vec![0; stickers.len()],
            stickers,
            subtitle_images: decode_subtitles_ahead(subtitle_paths.clone()),
            subtitles,
            subtitle_paths,
            subtitle_slots: Vec::new(),
            focus: if focused { Some(dogsc_core::PreparedScene::new(p)?) } else { None },
            zooms: dogsc_core::ZoomTrack::new(p),
            cursor: if crate::effects::CursorFrames::wanted(p) { Some(crate::effects::CursorFrames::new(p, width, height)?) } else { None },
            starts,
        });
        Ok(())
    }

    /// Draw output time `t` (seconds, clamped to the timeline) into `output`.
    /// With a `budget`, decoding stops when it is spent and the nearest
    /// pictures decoded so far are drawn: returns whether the frame is exact
    /// (without a budget it always is).
    pub fn render(&mut self, t: f64, output: Output, budget: Option<Duration>) -> Result<bool> {
        let began = Instant::now();
        self.tick += 1;
        let budget = Budget { until: budget.map(|b| Instant::now() + b), tick: self.tick };
        let mut exact = true;
        self.wanted.clear();
        let scene = self.scene.as_mut().ok_or("Compositor not configured")?;
        let renderer = self.renderer.as_mut().ok_or("Compositor not configured")?;
        let gpu = &self.gpu;
        let p = &scene.project;
        let fps = scene.fps as f64;
        let total = *scene.starts.last().unwrap();
        if total == 0 {
            return Err("Empty timeline".into());
        }
        // The clip under t, cut on whole frames as the export cuts.
        let t = t.clamp(0.0, (total - 1) as f64 / fps);
        let position = t * fps + 1e-6;
        let i = (0..p.segments.len()).rev().find(|&i| scene.starts[i] as f64 <= position && scene.starts[i] < scene.starts[i + 1]).unwrap_or(0);
        let n = (t * fps).round() as u64;
        let s = &p.segments[i];
        let source_time = s.source_start + (t - scene.starts[i] as f64 / fps) * s.playback_rate;

        let asset = p.source_for_segment(s);
        let path = PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&p.source_path));
        let tiles = asset.map(|v| &v.screens).unwrap_or(&p.screens);
        let group = asset.map(|v| (v.width, v.height)).unwrap_or((p.width, p.height));
        let place = p.segment_layout(s)?;
        // Each layer: its file and its rectangle on the plane.
        let layers: Vec<(PathBuf, [f32; 4])> = if tiles.len() > 1 {
            let (kx, ky) = (place.width / group.0 as f64, place.height / group.1 as f64);
            tiles
                .iter()
                .enumerate()
                .map(|(k, t)| {
                    let file = if k == 0 { path.clone() } else { PathBuf::from(&t.source_path) };
                    (file, [(place.left + t.x * kx) as f32, (place.top + t.y * ky) as f32, (t.w * kx) as f32, (t.h * ky) as f32])
                })
                .collect()
        } else {
            vec![(path.clone(), [place.left as f32, place.top as f32, place.width as f32, place.height as f32])]
        };
        if layers.len() > dogsc_gpu::MAX_LAYERS {
            return Err(format!("More than {} screens", dogsc_gpu::MAX_LAYERS));
        }
        // Clips coming up: prepared on the side (see Preparer); a prepared
        // track takes over when the one there would have to seek.
        self.preparer.collect();
        for k in i + 1..p.segments.len() {
            if scene.starts[k] as f64 / fps - t > PREPARE_AHEAD {
                break;
            }
            let next = &p.segments[k];
            for file in segment_files(p, next) {
                if !self.tracks.get(&file).is_some_and(|track| track.reaches(next.source_start)) {
                    self.preparer.ask(&file, next.source_start);
                }
            }
        }
        for (file, _) in &layers {
            if !self.tracks.get(file).is_some_and(|track| track.reaches(source_time)) {
                if let Some(prepared) = self.preparer.take(file, s.source_start, source_time) {
                    if let Some(old) = self.tracks.insert(file.clone(), prepared) {
                        self.preparer.close(old);
                    }
                }
            }
            if !self.tracks.contains_key(file) {
                self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file)?);
            }
            exact &= self.tracks.get_mut(file).unwrap().show(gpu, s.source_start, source_time, budget)?;
            self.wanted.push((file.clone(), s.source_start, source_time));
        }
        let decoded = Instant::now();
        let [_, _, cropw, croph] = scene.crop.map(|v| v as f64);
        // The card as macOS places it: the 3D motion in pixels, the zoom
        // scaling the whole card (a card covering the canvas keeps covering
        // it, square-cornered), the projection about the motion's pivot.
        let geometry = p.screen_geometry(t, scene.width as f64, scene.height as f64, &scene.zooms)?;
        let z = geometry.zoom.scale;
        // A card at rest sits on whole pixels: crisp edges and border.
        let at_rest = (z - 1.0).abs() < 1e-9 && geometry.opacity >= 1.0 && !p.screen_motion_active(t);
        let zoomed_screen = if at_rest {
            // As the export always placed it: position rounded, size even.
            let [x, y, w, h] = geometry.card;
            [x.round() as f32, y.round() as f32, ((w.round() as u32) & !1).max(2) as f32, ((h.round() as u32) & !1).max(2) as f32]
        } else {
            geometry.card.map(|v| v as f32)
        };
        // The cursor as macOS places it: over the card's content where its
        // point of the cropped plane is (none outside the crop), sized by the
        // canvas, not the zoom; moved with the card by its 3D motion.
        let cursor = match scene.cursor.as_mut() {
            Some(c) => {
                let size = c.size;
                let (sprite, cursor) = c.at(t);
                let [cx, cy, cw, ch] = scene.crop.map(|v| v as f64);
                let local = cursor.map(|c| ((c.x * p.width as f64 - cx) / cw, (c.y * p.height as f64 - cy) / ch));
                match local.filter(|(x, y)| (0.0..=1.0).contains(x) && (0.0..=1.0).contains(y)) {
                    Some((x, y)) => {
                        renderer.set_cursor(gpu, sprite, size as u32)?;
                        let [sx, sy, sw, sh] = zoomed_screen.map(|v| v as f64);
                        let (px, py) = (sx + x * sw, sy + y * sh);
                        let mid = size as f64 / 2.0;
                        Some([(px - mid) as f32, (py - mid) as f32, size as f32, size as f32])
                    }
                    None => None,
                }
            }
            None => None,
        };
        // The camera recording of this clip's source, placed as the editor
        // places it now, while the recording lasts (effects::camera's timing).
        let timing = &p.resolve_source(s.source_id.as_deref())?.camera;
        let camera_file = (p.camera.enabled && !timing.source_path.is_empty()).then(|| PathBuf::from(&timing.source_path));
        let camera_start = ((s.source_start - timing.start_offset) * timing.time_scale + timing.source_start_time).max(0.0);
        let camera = match &camera_file {
            Some(file) => match p.effects_at(t, source_time, z).camera {
                Some(c) if c.opacity > 0.0 && c.source_time >= 0.0 => {
                    if !self.tracks.contains_key(file) {
                        self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file)?);
                    }
                    let track = self.tracks.get_mut(file).unwrap();
                    if c.source_time < track.decoder.duration {
                        exact &= track.show(gpu, camera_start, c.source_time, budget)?;
                        self.wanted.push((file.clone(), camera_start, c.source_time));
                        // Placed as the editor places it (dogsc_core::camera_geometry).
                        let aspect = track.decoder.width.max(1) as f64 / track.decoder.height.max(1) as f64;
                        let g = p.camera_geometry(t, scene.width as f64, scene.height as f64, z, aspect);
                        let opacity = if c.opacity > 0.0 { g.opacity } else { 0.0 };
                        Some((file, Camera {
                            rect: g.rect.map(|v| v as f32),
                            radius: g.radius as f32,
                            border: g.border as f32,
                            shadow: g.shadow.map(|(o, s, y)| (o as f32, s as f32, y as f32)),
                            content: g.content.map(|v| v as f32),
                            opacity: opacity as f32,
                            mirrored: g.mirrored,
                        }))
                    } else {
                        None
                    }
                }
                _ => None,
            },
            None => None,
        };
        let (width, height) = (scene.width as f64, scene.height as f64);
        let mut sprites = Vec::new();
        let (shown_stickers, sticker_backdrop) = p.stickers_at(t, p.intro.animates_stickers());
        for sticker in &shown_stickers {
            let Some(slot) = scene.stickers.iter().position(|(s, _)| s.id == sticker.id) else { continue };
            let image = &scene.stickers[slot].1;
            let sprite = sticker_sprite(sticker, slot, image, width, height);
            let shown = n as usize % image.frames.len();
            if scene.sticker_frames[slot] != shown {
                renderer.set_sprite(gpu, slot, &image.frames[shown], image.width, image.height)?;
                scene.sticker_frames[slot] = shown;
            }
            sprites.push(sprite);
        }
        // Subtitles over the stickers, in the editor's order, each on a slot
        // of its own after theirs.
        let mut slot = scene.stickers.len();
        for entry in scene.subtitles.iter().filter(|e| e.first <= n && n < e.end) {
            let ready = scene.subtitle_images.lock().map_err(|e| e.to_string())?[entry.image].clone();
            let image = match ready {
                Some(image) => image,
                // Not decoded yet: now, and kept.
                None => {
                    let image = subtitle_image(&scene.subtitle_paths[entry.image])?.map(Arc::new);
                    scene.subtitle_images.lock().map_err(|e| e.to_string())?[entry.image] = Some(image.clone());
                    image
                }
            };
            let Some(image) = image else { continue };
            let k = slot - scene.stickers.len();
            if scene.subtitle_slots.len() <= k {
                scene.subtitle_slots.resize(k + 1, None);
            }
            if scene.subtitle_slots[k] != Some(entry.image) {
                renderer.set_sprite(gpu, slot, &image.rgba, image.width, image.height)?;
                scene.subtitle_slots[k] = Some(entry.image);
            }
            // The picture's text part, within the entry's rectangle.
            let [ex, ey, ew, eh] = entry.rect;
            let [cx, cy, cw, ch] = image.rect;
            let (x, y, w, h) = ((ex + cx * ew) * width as f64, (ey + cy * eh) * height as f64, cw * ew * width as f64, ch * eh * height as f64);
            sprites.push(Sprite { slot, center: [(x + w / 2.0) as f32, (y + h / 2.0) as f32], size: [w as f32, h as f32], rotation: 0.0, opacity: 1.0, card: None });
            slot += 1;
        }
        // The focus effect as macOS draws it: sized by the zoomed screen's
        // short edge, blurred by the canvas' short edge.
        let focus = scene.focus.as_ref().and_then(|prepared| prepared.sample(t)).and_then(|f| f.effects.focus).map(|f| {
            let short = (zoomed_screen[2].min(zoomed_screen[3]) as f64).max(1.0);
            let radius = short * f.size / 2.0;
            let linear = f.shape == "linear";
            let feather = if linear { (short * f.softness * 0.4).max(1.0) } else { (radius * f.softness * 1.5).max(0.5) };
            Focus {
                center: [f.center_x as f32, f.center_y as f32],
                radius: radius as f32,
                feather: feather as f32,
                linear,
                angle: f.angle.to_radians() as f32,
                amount: f.amount as f32,
                dimming: f.dimming as f32,
                blur: (f.blur_radius * width.min(height) / 1080.0) as f32,
            }
        });
        let redactions = redactions_at(p, t)?;
        if redactions.len() > dogsc_gpu::MAX_REDACTIONS {
            return Err(format!("More than {} redactions at once", dogsc_gpu::MAX_REDACTIONS));
        }
        let screen = zoomed_screen;
        let motion = (scene.moves && !at_rest).then_some(Motion { corners: geometry.quad, opacity: geometry.opacity as f32 });
        // The background this frame: a drifting pattern, the aurora, or the
        // video looping on the output clock.
        let background = match &scene.background {
            SceneBackground::Picture => None,
            SceneBackground::Pattern { color, tile, period, drift } => {
                let offset = [((t * period * drift.0) % period) as f32, ((t * period * drift.1) % period) as f32];
                Some(FrameBackground::Ready(dogsc_gpu::Background::Pattern { color: *color, tile: *tile as f32, offset }))
            }
            SceneBackground::Aurora { scale, opacity } => Some(FrameBackground::Ready(dogsc_gpu::Background::Aurora { time: t as f32, scale: *scale, opacity: *opacity })),
            SceneBackground::Video { file, blur } => {
                if !self.tracks.contains_key(file) {
                    self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file)?);
                }
                let track = self.tracks.get_mut(file).unwrap();
                let duration = track.decoder.duration.max(0.001);
                let local = t.rem_euclid(duration);
                exact &= track.show(gpu, 0.0, local, budget)?;
                let (w, h) = (track.decoder.width.max(1) as f64, track.decoder.height.max(1) as f64);
                let k = (width / w).max(height / h);
                let (vw, vh) = (width / k / w, height / k / h);
                let fill = [((1.0 - vw) / 2.0) as f32, ((1.0 - vh) / 2.0) as f32, vw as f32, vh as f32];
                Some(FrameBackground::Video { file: file.clone(), fill, blur: *blur })
            }
        };
        let tracks = &self.tracks;
        // The frame around the content, and the shadow scaled with the card.
        let (insets, outer_radius) = match &geometry.decoration {
            Some(d) => {
                let [x, y, w, h] = geometry.card;
                let [ox, oy, ow, oh] = d.outer;
                ([y - oy, ox + ow - (x + w), oy + oh - (y + h), x - ox].map(|v| v.max(0.0) as f32), d.outer_radius as f32)
            }
            None => ([0.0; 4], 0.0),
        };
        let style = dogsc_core::Project::style_scale(width, height) * geometry.card_scale;
        let shadow = scene.shadow.map(|s| Shadow { offset: [0.0, s.offset[1] * style as f32], opacity: s.opacity, sigma: s.sigma * style as f32 });
        let frame = Frame {
            screen,
            crop: scene.crop,
            window: [0.0, 0.0, cropw as f32, croph as f32],
            radius: geometry.radius as f32,
            border_width: (scene.border_width as f64 * geometry.card_scale) as f32,
            border_color: scene.border_color,
            shadow,
            layers: layers.iter().filter_map(|(file, rect)| Some((tracks[file].source()?, *rect))).collect(),
            cursor,
            chrome: scene.chrome,
            insets,
            outer_radius,
            background: match &background {
                Some(FrameBackground::Ready(b)) => *b,
                Some(FrameBackground::Video { file, fill, blur }) => match tracks[file].source() {
                    Some(source) => dogsc_gpu::Background::Video { source, fill: *fill, blur: *blur },
                    None => dogsc_gpu::Background::Picture,
                },
                None => dogsc_gpu::Background::Picture,
            },
            motion,
            sprites,
            focus,
            redactions,
            camera: camera.and_then(|(file, c)| Some((tracks[file].source()?, c))),
            // Blur behind stickers in pixels of a 1080-pixel short edge.
            backdrop: Backdrop {
                screen_hidden: sticker_backdrop.screen_suppression as f32,
                camera_hidden: sticker_backdrop.camera_suppression as f32,
                screen_blur: (sticker_backdrop.screen_blur * width.min(height) / 1080.0) as f32,
                camera_blur: (sticker_backdrop.camera_blur * width.min(height) / 1080.0) as f32,
            },
        };
        let prepared = Instant::now();
        renderer.render(gpu, &frame, output)?;
        let drawn = Instant::now();
        self.evict();
        let ms = |a: Instant, b: Instant| (b - a).as_secs_f64() * 1000.0;
        self.timings = Timings { decode: ms(began, decoded), prepare: ms(decoded, prepared), draw: ms(prepared, drawn), evict: ms(drawn, Instant::now()) };
        Ok(exact)
    }

    /// Keep the decoded pictures of all tracks within `cache_bytes`: the
    /// longest unused go first, never one on screen.
    fn evict(&mut self) {
        let total: u64 = self.tracks.values().map(|t| t.cache.len() as u64 * t.frame_bytes).sum();
        let limit = cache_bytes(&self.gpu);
        if total <= limit {
            return;
        }
        let mut ages: Vec<(u64, PathBuf, f64)> = self
            .tracks
            .iter()
            .flat_map(|(path, t)| t.cache.iter().enumerate().filter(move |(i, _)| t.shown != Some(*i)).map(move |(_, c)| (c.used, path.clone(), c.seconds)))
            .collect();
        ages.sort_by(|a, b| a.0.cmp(&b.0).then(a.2.total_cmp(&b.2)));
        let mut excess = total - limit;
        for (_, path, seconds) in ages {
            if excess == 0 {
                break;
            }
            let track = self.tracks.get_mut(&path).unwrap();
            if let Some(i) = track.cache.iter().position(|c| c.seconds == seconds) {
                track.evict(i);
                excess = excess.saturating_sub(track.frame_bytes);
            }
        }
    }

    /// With nothing else to do: decode on past the pictures last drawn, so
    /// playing or stepping on from there finds them ready. Returns whether
    /// there is more to do.
    pub fn prefetch(&mut self, budget: Duration) -> Result<bool> {
        let budget = Budget { until: Some(Instant::now() + budget), tick: self.tick };
        let mut more = false;
        for (file, _, time) in self.wanted.clone() {
            if let Some(track) = self.tracks.get_mut(&file) {
                more |= track.prefetch(&self.gpu, time + PREFETCH, budget)?;
            }
            if budget.spent() {
                return Ok(true);
            }
        }
        // Prefetched pictures count against the memory too.
        self.evict();
        Ok(more)
    }
}
