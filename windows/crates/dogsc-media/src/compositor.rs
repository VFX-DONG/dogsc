//! The frame compositor shared by the editor preview and the export: given a
//! project and an output size, `render` draws the picture at any output time
//! with the GPU renderer (crate `dogsc-gpu`). Every effect is described here
//! once; the preview draws onto the screen, the export into the encoder.
use crate::{
    command,
    export::segment_frames,
    MediaEngine, Result,
};
use dogsc_core::{OpeningSample, Project};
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
    original_size: [u32; 2],
    crop: [f64; 4],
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
    let frames:Vec<Vec<u8>> = output.stdout.chunks_exact(size).map(<[u8]>::to_vec).collect();
    Ok(cropped_sprite(s, width, height, frames))
}

fn cropped_sprite(s: &dogsc_core::Sticker, width:u32, height:u32, mut frames: Vec<Vec<u8>>) -> StickerImage {
    let original_size=[width,height];
    let mut crop=[0.0,0.0,1.0,1.0];
    let (mut width,mut height)=(width,height);
    if let Some(c)=s.extra.get("crop") {
        let get=|k:&str,d:f64|c.get(k).and_then(|v|v.as_f64()).unwrap_or(d).clamp(0.0,1.0);
        let x=((get("x",0.0)*width as f64).round() as u32).min(width-1);
        let y=((get("y",0.0)*height as f64).round() as u32).min(height-1);
        let right=(((get("x",0.0)+get("width",1.0))*width as f64).round() as u32).clamp(x+1,width);
        let bottom=(((get("y",0.0)+get("height",1.0))*height as f64).round() as u32).clamp(y+1,height);
        for frame in &mut frames {
            let mut cut=Vec::with_capacity(((right-x)*(bottom-y)*4) as usize);
            for row in y..bottom {cut.extend_from_slice(&frame[((row*width+x)*4) as usize..((row*width+right)*4) as usize]);}
            *frame=cut;
        }
        crop=[x as f64/width as f64,y as f64/height as f64,(right-x) as f64/width as f64,(bottom-y) as f64/height as f64];
        width=right-x;height=bottom-y;
    }
    StickerImage { frames, width, height, original_size, crop }
}

/// Where sticker `s` is drawn at output time `t`, as the FFmpeg export draws it.
/// A sticker as the editor shows it at one time (dogsc_core::stickers_at),
/// on sprite `slot`: centred, sized by its picture's aspect, styled as a
/// macOS card (sizes in pixels of a 1920-wide canvas).
fn sticker_sprite(s: &dogsc_core::StickerScene, slot: usize, image: &StickerImage, w: f64, h: f64, flip:[bool;2]) -> Sprite {
    let width = (w * s.width * s.scale).max(2.0);
    let height = width * image.original_size[1] as f64 / image.original_size[0].max(1) as f64;
    let [x,y,cw,ch]=image.crop;
    let dx=(x+cw/2.0-0.5)*width*if flip[0]{-1.0}else{1.0};let dy=(y+ch/2.0-0.5)*height*if flip[1]{-1.0}else{1.0};
    let angle=s.rotation.to_radians();
    let center=[(w*s.x+dx*angle.cos()-dy*angle.sin()) as f32,(h*s.y+dx*angle.sin()+dy*angle.cos()) as f32];
    let (width,height)=(width*cw,height*ch);
    let unit = w / 1920.0;
    let color = hex_color(&s.border_color).unwrap_or([255, 255, 255, 255]).map(|v| v as f32 / 255.0);
    Sprite {
        slot,
        center,
        size: [width as f32, height as f32],
        rotation: s.rotation.to_radians() as f32,
        opacity: s.opacity as f32,
        wipe: None,
        card: Some(SpriteCard {
            flip,
            radius: (s.corner_radius * unit).clamp(0.0, width.min(height) / 2.0) as f32,
            border: if s.border_width > 0.0 { (s.border_width * unit).max(0.5) as f32 } else { 0.0 },
            border_color: color,
            shadow_opacity: if s.shadow_opacity > 0.001 { s.shadow_opacity as f32 } else { 0.0 },
            shadow_sigma: (s.shadow_radius * unit) as f32,
            shadow_offset: [(s.shadow_offset_x * unit) as f32, (s.shadow_offset_y * unit) as f32],
        }),
    }
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum MotionKind { Left, Right, Move }

#[derive(Clone, Copy, serde::Deserialize)]
struct Bounce {
    hz: f64,
    amplitude: f64,
    tilt: f64,
    y: f64,
}

#[derive(Clone, Copy, serde::Deserialize)]
struct SubtitleMotion {
    kind: MotionKind,
    from: f64,
    to: f64,
    #[serde(default)]
    bounce: Option<Bounce>,
}

/// Half-open output times match the canvas, including non-frame-aligned seeks.
struct SubtitleEntry {
    // Resolved against all media slots, including temporarily invisible ones.
    before_slot: Option<usize>,
    start: f64,
    end: f64,
    motion: Option<SubtitleMotion>,
    /// Index into the track's pictures.
    image: usize,
    /// x, y, width, height as fractions of the output.
    rect: [f64; 4],
}

/// The subtitle track the editor made (see `prepare_subtitle_track`): a JSON
/// manifest of entries in drawing order, `{start, end, image, rect}`, times in
/// seconds, `rect` as fractions of the output. Returns the entries and the
/// distinct pictures they use.
fn subtitle_manifest(path: &Path, slots: &HashMap<&str, usize>) -> Result<(Vec<SubtitleEntry>, Vec<PathBuf>)> {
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
        let motion: Option<SubtitleMotion> = serde_json::from_value(entry["motion"].clone())
            .map_err(|e| format!("Subtitles: invalid motion: {e}"))?;
        if end > start {
            let before_slot = entry["beforeStickerId"].as_str().and_then(|id| slots.get(id)).copied();
            entries.push(SubtitleEntry { before_slot, start, end, motion, image: index, rect: [x, y, w, h] });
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

mod overlay_cache;
use overlay_cache::{OverlayImages, VisibleEntries};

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
fn redactions_at(p: &dogsc_core::Project, t: f64, pointer: Option<(f64, f64)>) -> Result<Vec<Redaction>> {
    let mut out = Vec::new();
    for r in p.redactions.iter() {
        let amount = r.progress(t);
        if amount <= 0.0 {
            continue;
        }
        let mut shape = r.extra.get("shape").and_then(|v| v.as_str()).unwrap_or("rect");
        let target = r.extra.get("target").and_then(|v| v.as_str()).unwrap_or("fixed");
        let mut bounds=[r.x,r.y,r.width,r.height];
        let mut conservative=false;
        if target!="pointer" {
            if let (Some(reference),Some((segment,local)))=(r.extra.get("followPlane"),p.segment_at(t)) {
                if let Ok(old)=serde_json::from_value::<[(f64,f64);4]>(reference.clone()) {
                    let (rect,rotated)=follow_bounds(old,p.media_quad(segment,local)?,bounds);
                    bounds=rect;
                    // A rotated pill or ellipse can expose private corners
                    // inside its new bounding box. Match followGeometry.ts.
                    conservative=rotated && !matches!(r.style.as_str(),"spotlight"|"magnifier");
                    if conservative {shape="rect";}
                }
            }
        }
        let mut w = (bounds[2] * p.width as f64).round().max(2.0);
        let mut h = (bounds[3] * p.height as f64).round().max(2.0);
        let (mut cx, mut cy) = if target == "pointer" {
            if let Some((px, py)) = pointer {
                (px * p.width as f64, py * p.height as f64)
            } else {
                ((r.x + r.width * 0.5) * p.width as f64, (r.y + r.height * 0.5) * p.height as f64)
            }
        } else {
            ((bounds[0] + bounds[2] * 0.5) * p.width as f64, (bounds[1] + bounds[3] * 0.5) * p.height as f64)
        };
        if shape == "circle" {
            let side = w.min(h);
            w = side;
            h = side;
        }
        cx = cx.clamp(w * 0.5, (p.width as f64 - w * 0.5).max(w * 0.5));
        cy = cy.clamp(h * 0.5, (p.height as f64 - h * 0.5).max(h * 0.5));
        let x = (cx - w * 0.5).round();
        let y = (cy - h * 0.5).round();
        let radius = match shape {
            _ if conservative => 0.0,
            "ellipse" | "circle" => -1.0f32,
            "pill" => (w.min(h) * 0.5) as f32,
            _ => (w.min(h) * r.corner_radius.clamp(0.0, 0.5)) as f32,
        };
        let (style, opacity) = match r.style.as_str() {
            "blur" => (RedactionStyle::Blur(((4.0 + 44.0 * r.intensity) * amount).max(0.05) as f32), 1.0),
            "spotlight" => (RedactionStyle::Spotlight { dimming: r.spotlight_dimming as f32 }, amount),
            "pixelate" | "mosaic" => {
                let block = (r.intensity * 30.0).max(2.0);
                (RedactionStyle::Pixelate { columns: (w / block).max(1.0) as u32, rows: (h / block).max(1.0) as u32 }, amount)
            }
            "black" | "solid" => (RedactionStyle::Black, amount),
            "magnifier" => {
                let zoom = 1.25 + 2.75 * r.intensity.clamp(0.0, 1.0);
                (RedactionStyle::Magnifier { zoom: zoom as f32 }, amount)
            }
            // Other styles (newer projects) soften the area.
            _ => (RedactionStyle::Blur(((4.0 + 44.0 * r.intensity) * amount).max(0.05) as f32), 1.0),
        };
        out.push(Redaction { rect: [x as f32, y as f32, w as f32, h as f32], style, opacity: opacity as f32, radius });
    }
    Ok(out)
}

// Match followGeometry.ts. Transform all four corners so rotating a clip
// expands the rectangular cover instead of leaving the original corners out.
fn follow_bounds(old:[(f64,f64);4],new:[(f64,f64);4],rect:[f64;4])->([f64;4],bool) {
    let (ox,oy)=old[0];
    let (ax,ay)=(old[1].0-ox,old[1].1-oy);
    let (bx,by)=(old[3].0-ox,old[3].1-oy);
    let det=ax*by-ay*bx;
    let new_det=(new[1].0-new[0].0)*(new[3].1-new[0].1)-(new[1].1-new[0].1)*(new[3].0-new[0].0);
    if det.abs()<=1e-10 || new_det.abs()<=1e-10 {return (rect,false);}
    let [x,y,w,h]=rect;
    let mut lo=[f64::INFINITY;2];
    let mut hi=[f64::NEG_INFINITY;2];
    let mut corners=[[0.;2];4];
    for (k,(px,py)) in [(x,y),(x+w,y),(x+w,y+h),(x,y+h)].into_iter().enumerate() {
        let u=((px-ox)*by-(py-oy)*bx)/det;
        let v=(ax*(py-oy)-ay*(px-ox))/det;
        let point=[new[0].0+u*(new[1].0-new[0].0)+v*(new[3].0-new[0].0),
                   new[0].1+u*(new[1].1-new[0].1)+v*(new[3].1-new[0].1)];
        corners[k]=point;
        for i in 0..2 {lo[i]=lo[i].min(point[i]);hi[i]=hi[i].max(point[i]);}
    }
    let w=(hi[0]-lo[0]).min(1.0);
    let h=(hi[1]-lo[1]).min(1.0);
    let rotated=(corners[1][1]-corners[0][1]).abs()>1e-8 || (corners[3][0]-corners[0][0]).abs()>1e-8;
    ([lo[0].clamp(0.0,1.0-w),lo[1].clamp(0.0,1.0-h),w,h],rotated)
}

#[test]
fn linked_mask_rotates_and_mirrors_with_the_recording() {
    let old=[(0.,0.),(1.,0.),(1.,1.),(0.,1.)];
    let rect=[0.125,0.25,0.25,0.125];
    assert_eq!(follow_bounds(old,[old[1],old[2],old[3],old[0]],rect),([0.625,0.125,0.125,0.25],true));
    assert_eq!(follow_bounds(old,[old[1],old[0],old[3],old[2]],rect),([0.625,0.25,0.25,0.125],false));
}

/// One file being decoded, and the pictures of it decoded so far, kept in
/// video memory: going back over them (scrubbing, stepping) costs nothing.
/// Pictures are asked for in any order: playing forward decodes on, going back
/// before what is kept or far ahead seeks (to the keyframe before) first.
struct Track {
    decoder: Option<Decoder>,
    alpha: Option<AlphaReader>,
    width: u32, height: u32, duration: f64,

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
    /// Pending long-GOP seek; retain decoder progress across preview budgets.
    seek_target: Option<f64>,
    /// A picture read but not yet kept (its texture lives until the next read).
    pending: Option<dogsc_gpu::DecodedFrame>,
    ended: bool,
    /// Bytes of one picture.
    frame_bytes: u64,
}

struct AlphaReader { ffmpeg:PathBuf,path:PathBuf,child:Option<std::process::Child>,next:u64,fps:f64 }
impl AlphaReader {
    fn reset(&mut self) { if let Some(mut child)=self.child.take(){let _=child.kill();let _=child.wait();} }
    fn open(&mut self,index:u64)->Result<()> {self.reset();self.next=index;
        self.child=Some(command(&self.ffmpeg).args(["-hide_banner","-loglevel","error","-ss",&(index as f64/self.fps).to_string(),"-i"]).arg(&self.path).args(["-an","-sn","-vf",&format!("fps={}",self.fps),"-pix_fmt","rgba","-f","rawvideo","pipe:1"]).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn().map_err(|e|e.to_string())?);Ok(())}
}
impl Drop for AlphaReader {fn drop(&mut self){self.reset();}}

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

fn rgba_file(path:&Path) -> bool {
    path.extension().and_then(|s|s.to_str()).is_some_and(|s|matches!(s.to_ascii_lowercase().as_str(),"mov"|"png"|"jpg"|"jpeg"|"webp"|"bmp"|"gif"))
}

impl Track {
    /// Open `path` for pictures drawn on `gpu`, decoded on a device of the
    /// track's own (from `pool`).
    fn open(gpu: &Gpu, pool: &DevicePool, path: &Path, engine: Option<&MediaEngine>) -> Result<Self> {
        if rgba_file(path) {
            let engine=engine.ok_or("Alpha track must be opened on the rendering thread")?;
            let info=engine.probe(path)?;
            return Ok(Self {decoder:None,alpha:Some(AlphaReader {ffmpeg:engine.ffmpeg.clone(),path:path.into(),child:None,next:0,fps:info.fps.max(1.0)}),width:info.width,height:info.height,duration:info.duration,link:None,pool:pool.clone(),period:1.0/info.fps.max(1.0),cache:Vec::new(),spare:Vec::new(),shown:None,position:None,seek_target:None,pending:None,ended:false,frame_bytes:info.width as u64*info.height as u64*6});
        }
        let link = dogsc_gpu::Link::new(gpu, pool.take()?)?;
        let decoder = Decoder::open(link.decode_gpu(), path)?;
        let period = 1.0 / decoder.fps.max(1.0);
        let frame_bytes = decoder.width as u64 * decoder.height as u64 * 3 / 2;
        Ok(Self { width:decoder.width,height:decoder.height,duration:decoder.duration, decoder:Some(decoder),alpha:None, link: Some(link), pool: pool.clone(), period, cache: Vec::new(), spare: Vec::new(), shown: None, position: None, seek_target: None, pending: None, ended: false, frame_bytes })
    }


    fn source(&self) -> Option<&Source> {
        self.shown.map(|i| &self.cache[i].source)
    }

    fn seek(&mut self, target: f64) -> Result<()> {
        self.pending = None;
        if let Some(alpha)=&mut self.alpha { alpha.reset(); } else { self.decoder.as_mut().unwrap().seek(target)?; }
        self.position = None;
        self.seek_target = Some(target);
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
            None => Source::new(gpu, self.width, self.height)?,
        };
        (source.bt709, source.full_range) = (self.decoder.as_ref().unwrap().bt709, self.decoder.as_ref().unwrap().full_range);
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
        if let Some(alpha)=&mut self.alpha {
            use std::io::Read;
            let index=(time.max(start)/self.period).round().max(0.0).min((self.duration/self.period).ceil().max(1.0)-1.0) as u64;
            if let Some(i)=self.cache.iter().position(|c|(c.seconds-index as f64*self.period).abs()<1e-6) {self.shown=Some(i);self.cache[i].used=budget.tick;return Ok(true);}
            if alpha.child.is_none() || index<alpha.next || index-alpha.next>alpha.fps.ceil() as u64 {alpha.open(index)?;}
            let mut bytes=vec![0u8;(self.width*self.height*4) as usize];
            while alpha.next<=index {
                alpha.child.as_mut().unwrap().stdout.as_mut().ok_or("Alpha decoder output missing")?.read_exact(&mut bytes).map_err(|e|format!("Alpha decode {}: {e}",alpha.path.display()))?;
                alpha.next+=1;
            }
            let source=Source::from_rgba(gpu,self.width,self.height,&bytes)?;
            self.cache.push(Cached {seconds:index as f64*self.period,source,used:budget.tick});self.shown=Some(self.cache.len()-1);self.position=Some(index as f64*self.period);return Ok(true);
        }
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
        // A seek may land several seconds before the requested frame. Restarting
        // it after every decode-budget slice would decode that keyframe forever.
        // Cached reads of the other transition side must not cancel this work.
        let continuing = self.seek_target.is_some_and(|target| (time-target).abs() <= SEEK_AHEAD)
            && self.position.is_none_or(|position| position < limit);
        let reachable = continuing || self.position.is_some_and(|p| p < limit && time - p <= SEEK_AHEAD);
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
                self.pending = self.decoder.as_mut().unwrap().next()?;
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
                self.seek_target = None;
                return Ok(true);
            };
            let seconds = frame.seconds;
            if seconds >= lower || seconds < 0.0 {
                let first = best.is_none() && self.shown.is_none_or(|i| self.cache[i].seconds < start - self.period / 2.0);
                if seconds > limit && !first {
                    self.shown = best.or(self.shown);
                    self.seek_target = None;
                    return Ok(true);
                }
                let i = self.keep(gpu, budget.tick)?;
                best = Some(i);
                self.pending = None;
                if seconds > limit {
                    self.shown = best;
                    self.seek_target = None;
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
        if self.alpha.is_some() {return Ok(false);}
        loop {
            if self.ended || self.position.is_some_and(|p| p >= until) {
                return Ok(false);
            }
            if budget.spent() {
                return Ok(true);
            }
            if self.pending.is_none() {
                self.pending = self.decoder.as_mut().unwrap().next()?;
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
                            let mut track = Track::open(&gpu.0, &pool, &file, None)?;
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
        if rgba_file(file){return;}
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
        self.collect();
        // A trimmed parent may enter halfway through this child clip. Its
        // prepared decoder is keyed by that entry point, not the clip origin.
        let i = self.ready.iter().position(|(f, s, t)| f == file && *s == start.to_bits() && t.reaches(time))
            .or_else(|| self.ready.iter().position(|(f, _, t)| f == file && t.reaches(time)))?;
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
    if s.source_id.as_deref().is_some_and(|id| p.is_timeline_object(id)) { return vec![]; }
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

/// Source-clock intervals backed by decoded GPU pictures, not rendered effects.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedSourceRanges {
    pub path: String,
    pub source_start: Option<f64>,
    pub ranges: Vec<[f64; 2]>,
}

fn cached_ranges(path: &Path, track: &Track, source_start: Option<f64>) -> CachedSourceRanges {
    let half = track.period / 2.0;
    let mut times: Vec<f64> = track.cache.iter().map(|frame| frame.seconds).collect();
    times.sort_by(f64::total_cmp);
    let mut ranges: Vec<[f64; 2]> = Vec::new();
    for time in times {
        let start = (time - half).max(0.0);
        let end = time + half;
        if let Some(last) = ranges.last_mut().filter(|last| start <= last[1] + 1e-6) {
            last[1] = last[1].max(end);
        } else {
            ranges.push([start, end]);
        }
    }
    CachedSourceRanges { path: path.to_string_lossy().into_owned(), source_start, ranges }
}

/// Everything derived from one project at one output size.
struct Scene {
    media_styles: Vec<Option<dogsc_core::Sticker>>,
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
    subtitle_images: OverlayImages,
    visible_entries: VisibleEntries,
    subtitle_slots: Vec<Option<usize>>,
    focus: Option<dogsc_core::PreparedScene>,
    /// The zooms, with the automatic camera's paths.
    zooms: dogsc_core::ZoomTrack,
    cursor: Option<crate::effects::CursorFrames>,
    /// The first output frame of each clip, then the total.
    starts: Vec<(u64, u64)>,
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
struct NestedFrame {
    document: String,
    compositor: Box<Compositor>,
    texture: dogsc_gpu::ID3D11Texture2D,
    source: Source,
}
struct TransitionPlanes {
    size: (u32,u32),
    a: dogsc_gpu::ID3D11Texture2D, b: dogsc_gpu::ID3D11Texture2D, mixed: dogsc_gpu::ID3D11Texture2D,
    source_a: Source, source_b: Source, source: Source,
}
impl TransitionPlanes {
    fn new(gpu: &Gpu, width: u32, height: u32) -> Result<Self> {
        let a=gpu.render_target(width,height)?; let b=gpu.render_target(width,height)?; let mixed=gpu.render_target(width,height)?;
        Ok(Self {size:(width,height),source_a:Source::from_render_texture(gpu,&a,width,height)?,
            source_b:Source::from_render_texture(gpu,&b,width,height)?,source:Source::from_render_texture(gpu,&mixed,width,height)?,a,b,mixed})
    }
}
fn overlay_key(id:&str) -> PathBuf { PathBuf::from(format!("overlay:{id}")) }
fn sequence_key(id: &str) -> PathBuf { PathBuf::from(format!("sequence:{id}")) }
pub struct Compositor {
    transition_was_active: bool,
    transition_planes: Option<TransitionPlanes>,
    nested: HashMap<PathBuf, NestedFrame>,
    active_children: Vec<PathBuf>,
    engine: Option<MediaEngine>,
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
        Self { transition_was_active: false, transition_planes: None, nested: HashMap::new(), active_children: Vec::new(), engine:None, gpu: gpu.clone(), renderer: None, tracks: HashMap::new(), scene: None, backgrounds: HashMap::new(), sticker_images: HashMap::new(), tick: 0, wanted: Vec::new(), timings: Timings::default(), preparer: Preparer::new(gpu.clone(), pool.clone()), pool }
    }

    /// Where the last `render` spent its time.
    pub fn timings(&self) -> Timings {
        self.timings
    }

    pub fn cached_sources(&mut self) -> Vec<CachedSourceRanges> {
        self.preparer.collect();
        let mut ranges: Vec<_> = self.tracks.iter().map(|(path, track)| cached_ranges(path, track, None)).collect();
        ranges.extend(self.preparer.ready.iter().map(|(path, start, track)| cached_ranges(path, track, Some(f64::from_bits(*start)))));
        ranges
    }

    pub fn preparing_sources(&self) -> bool {
        !self.preparer.asked.is_empty()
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
        self.scene.as_ref().map(|s| (s.project.output_duration() * s.fps as f64).round() as u64).unwrap_or(0)
    }

    /// Draw `p` at `width` × `height` from now on. Decoders of files the
    /// project still uses stay open; `scratch` holds temporary files.
    pub fn configure(&mut self, engine: &MediaEngine, p: &Project, width: u32, height: u32, fps: u32, scratch: &Path) -> Result<()> {
        p.validate()?;
        p.validate_timeline_graph()?;
        let mut keys = Vec::new();
        let sequences = p.segments.iter().filter_map(|s| s.source_id.as_deref()).filter(|id| p.is_timeline_object(id)).map(|id| (sequence_key(id),id));
        // Each overlay has its own playhead even when several share a source.
        let overlays = p.stickers.iter().filter_map(|s| Some((overlay_key(&s.id),s.media_source_id()?)));
        for (key,id) in sequences.chain(overlays) {
            if keys.contains(&key) { continue; }
            keys.push(key.clone());
            let child = p.overlay_project(id)?;
            let document = serde_json::to_string(&child).map_err(|e| e.to_string())?;
            let cw = (child.width + 1) & !1; let ch = (child.height + 1) & !1;
            if self.nested.get(&key).is_some_and(|n| n.document == document && n.compositor.scene.as_ref().is_some_and(|s| s.fps == fps)) { continue; }
            let mut nested = if let Some(n) = self.nested.remove(&key).filter(|n| n.compositor.size() == Some((cw, ch))) { n } else { NestedFrame {
                document: String::new(), compositor: Box::new(Compositor::new(self.gpu.clone())),
                texture: self.gpu.render_target(cw, ch)?, source: Source::new(&self.gpu, cw, ch)?,
            } };
            nested.compositor.configure(engine, &child, cw, ch, fps, scratch)?;
            nested.source = Source::from_render_texture(&self.gpu, &nested.texture, cw, ch)?;
            nested.document = document;
            self.nested.insert(key, nested);
        }
        self.nested.retain(|key, _| keys.contains(key));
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
        self.engine=Some(MediaEngine::new(engine.ffmpeg.clone(),engine.ffprobe.clone()));
        let kind = background_kind(&p.canvas.background);
        let picture = if p.canvas.background == "transparent" { "#000000".into() } else if kind == BackgroundKind::Picture { p.canvas.background.clone() } else { "#2D3342".into() };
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
            if s.media_source_id().is_some() {
                let (w,h) = self.nested[&overlay_key(&s.id)].compositor.size().ok_or("Overlay has no size")?;
                stickers.push((s.clone(), Arc::new(cropped_sprite(s,w,h,vec![]))));
                continue;
            }
            let key = (format!("{}|{}",s.source_path,s.extra.get("crop").unwrap_or(&serde_json::Value::Null)), ((s.width * width as f64) as u32).max(2), fps);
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
            Some(manifest) => {
                let slots = stickers.iter().enumerate().map(|(i,(s,_))| (s.id.as_str(),i)).collect();
                subtitle_manifest(Path::new(&manifest), &slots)?
            },
            None => (vec![], vec![]),
        };
        for (slot, (_, image)) in stickers.iter().enumerate() {
            if let Some(frame) = image.frames.first() { renderer.set_sprite(&self.gpu, slot, frame, image.width, image.height)?; }
        }
        // The focus effect as the FFmpeg export drew it: its mask grid, and
        // the blur measured in plane pixels.
        let focused = p.zooms.iter().any(|z| z.focus_effect.is_some()) || p.screen_motions.iter().any(|m| m.focus_effect.is_some());
        let starts = segment_frames(p, fps);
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
        let mut cursor = if crate::effects::CursorFrames::wanted(p) {
            Some(crate::effects::CursorFrames::new(p, width, height)?)
        } else { None };
        if let (Some(next), Some(previous)) = (&mut cursor, self.scene.as_mut().and_then(|s| s.cursor.as_mut())) {
            next.reuse_sprites(previous);
        }
        // The editor names cached PNGs by pixel content. A placement-only edit
        // can reuse both decoded pixels and GPU slots. Arbitrary external paths
        // may be overwritten in place, so keep reloading those on configure.
        let keep_slots=self.scene.as_ref().is_some_and(|s|
            s.stickers.len()==stickers.len() && s.width==width && s.height==height);
        let (subtitle_images,subtitle_slots)=OverlayImages::prepare(
            &subtitle_paths,self.scene.as_ref(),keep_slots)?;
        let mut visible_entries = VisibleEntries::new(&subtitles);
        visible_entries.at(0.0, &subtitles, &subtitle_images);
        self.scene = Some(Scene {
            media_styles:p.segments.iter().map(|s|s.media_style()).collect::<Result<Vec<_>>>()?,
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
            subtitle_images,
            visible_entries,
            subtitles,
            subtitle_paths,
            subtitle_slots,
            focus: if focused { Some(dogsc_core::PreparedScene::new(p)?) } else { None },
            zooms: dogsc_core::ZoomTrack::new(p),
            cursor,
            starts,
        });
        Ok(())
    }

    // Prepare the real decoders behind an upcoming sequence without drawing
    // into its texture. Each level maps the lookahead through its own cuts.
    fn prepare_range(&mut self, from: f64, until: f64) {
        let Some(scene) = &self.scene else { return };
        let fps = scene.fps as f64;
        self.preparer.collect();
        let first = scene.starts.partition_point(|&(_, end)| end as f64 <= from * fps);
        for index in first..scene.starts.len() {
            let (a,b) = scene.starts[index];
            let start = a as f64 / fps;
            if start > until { break; }
            if a == b { continue; }
            let clip = &scene.project.segments[index];
            let source = if clip.is_freeze() { clip.source_start } else { clip.source_start + (from-start).max(0.0)*clip.playback_rate };
            if let Some(child) = clip.source_id.as_deref().and_then(|id| self.nested.get_mut(&sequence_key(id))) {
                let end = if clip.is_freeze() { clip.source_start } else { clip.source_start + (until.min(b as f64/fps)-start)*clip.playback_rate };
                child.compositor.prepare_range(source,end);
            } else {
                for file in segment_files(&scene.project,clip) {
                    if !self.tracks.get(&file).is_some_and(|track| track.reaches(source)) {
                        self.preparer.ask(&file,source);
                    }
                }
            }
        }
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
        self.active_children.clear();
        let scene = self.scene.as_mut().ok_or("Compositor not configured")?;
        let renderer = self.renderer.as_mut().ok_or("Compositor not configured")?;
        let gpu = &self.gpu;
        let p = &scene.project;
        let fps = scene.fps as f64;
        let total = (p.output_duration() * fps).round() as u64;
        if total == 0 {
            return Err("Empty timeline".into());
        }
        // The clip under t, cut on whole frames as the export cuts.
        let t = t.clamp(0.0, (total - 1) as f64 / fps);
        let position = t * fps + 1e-6;
        let i = scene.starts.partition_point(|&(_, end)| end as f64 <= position);
        let n = (t * fps).round() as u64;
        let has_video = scene.starts.get(i).is_some_and(|&(start, _)| start as f64 <= position);
        let segment = has_video.then(|| &p.segments[i]);
        let source_time = segment.map_or(0.0, |s| if s.is_freeze() { s.source_start } else { s.source_start + (t-scene.starts[i].0 as f64/fps)*s.playback_rate });
        let transition = has_video.then(|| p.video_transition(t,fps)).flatten();
        if transition.is_some() || self.transition_was_active {renderer.invalidate_shadow();}
        self.transition_was_active=transition.is_some();
        if transition.is_some() && self.transition_planes.as_ref().is_none_or(|planes| planes.size != (scene.width,scene.height)) {
            if let Some(old)=self.transition_planes.take() {
                for texture in [&old.a,&old.b,&old.mixed] {renderer.release_output(texture);}
            }
            self.transition_planes=Some(TransitionPlanes::new(gpu,scene.width,scene.height)?);
        }
        let samples: Vec<(usize,f64)> = match &transition {
            Some(sample) => vec![(sample.left,sample.left_time),(sample.right,sample.right_time)],
            None if has_video => vec![(i,source_time)], None => vec![],
        };
        let mut layers = Vec::new();
        // Clips coming up: prepared on the side (see Preparer); a prepared
        // track takes over when the one there would have to seek.
        self.preparer.collect();
        for k in (i + usize::from(has_video))..p.segments.len() {
            if scene.starts[k].0 as f64 / fps - t > PREPARE_AHEAD {
                break;
            }
            let next = &p.segments[k];
            if let Some(child) = next.source_id.as_deref().and_then(|id| self.nested.get_mut(&sequence_key(id))) {
                let start = scene.starts[k].0 as f64 / fps;
                let span = (t + PREPARE_AHEAD - start).min(next.output_duration());
                child.compositor.prepare_range(next.source_start, next.source_start + span * next.playback_rate);
                continue;
            }
            for file in segment_files(p, next) {
                if !self.tracks.get(&file).is_some_and(|track| track.reaches(next.source_start)) {
                    self.preparer.ask(&file, next.source_start);
                }
            }
        }
        let mut prepared_sides=0;
        for (side,(index,source_time)) in samples.into_iter().enumerate() {
            let s=&p.segments[index];
            let asset = p.source_for_segment(s);
            let path = s.source_id.as_deref().filter(|id| p.is_timeline_object(id)).map(sequence_key)
                .unwrap_or_else(|| PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&p.source_path)));
            let tiles = asset.map(|v| &v.screens).unwrap_or(&p.screens);
            let group = asset.map(|v| (v.width, v.height)).unwrap_or((p.width, p.height));
            let style=scene.media_styles[index].as_ref();
            let local=t-scene.starts[index].0 as f64/fps;
            let (place,alpha)=p.media_layout(s,style,local)?;
            let flip=style.map(|s|s.flips()).unwrap_or_default();
            let card=style.map(|s|{
                let unit=p.width as f64/1920.0;
                SpriteCard {
                    flip,radius:(s.corner_radius.max(0.0)*unit) as f32,
                    border:(s.border_width.max(0.0)*unit) as f32,
                    border_color:hex_color(&s.border_color).unwrap_or([255;4]).map(|v|v as f32/255.0),
                    shadow_opacity:s.shadow_opacity.clamp(0.0,1.0) as f32,
                    shadow_sigma:(s.shadow_radius.max(0.0)*unit) as f32,
                    shadow_offset:[(s.shadow_offset_x*unit) as f32,(s.shadow_offset_y*unit) as f32],
                }
            });
            let angle = s.placement.as_ref().and_then(|v| v.extra.get("rotation"))
                .and_then(|v| v.as_f64()).unwrap_or(0.0).to_radians();
            let crop = s.extra.get("crop");
            let edge = |key: &str, default: f64| crop.and_then(|v| v.get(key)).and_then(|v| v.as_f64()).unwrap_or(default);
            let clip = [edge("x", 0.0), edge("y", 0.0), edge("width", 1.0), edge("height", 1.0)];
            // Each layer: its file and its rectangle on the plane.
            layers = if tiles.len() > 1 {
                let (kx, ky) = (place.width / group.0 as f64, place.height / group.1 as f64);
                tiles
                    .iter()
                    .enumerate()
                    .map(|(k, t)| {
                    let file = if k == 0 { path.clone() } else { PathBuf::from(&t.source_path) };
                    let (w, h) = (t.w * kx, t.h * ky);
                    let dx = t.x * kx + w / 2.0 - place.width / 2.0;
                    let dy = t.y * ky + h / 2.0 - place.height / 2.0;
                    let dx=if flip[0]{-dx}else{dx};let dy=if flip[1]{-dy}else{dy};
                    let (sin, cos) = angle.sin_cos();
                    let x = place.left + place.width / 2.0 + dx * cos - dy * sin - w / 2.0;
                    let y = place.top + place.height / 2.0 + dx * sin + dy * cos - h / 2.0;
                    (file, [x as f32, y as f32, w as f32, h as f32])
                    })
                    .collect()
            } else {
                vec![(path.clone(), [place.left as f32, place.top as f32, place.width as f32, place.height as f32])]
            };

            if layers.len() > dogsc_gpu::MAX_LAYERS {return Err("Too many video layers".into());}
            let mut side_exact=true;
            for (k, (file, _)) in layers.iter().enumerate() {
                // Crop coordinates belong to the entire recording. Each tile
                // samples only the portion of that rectangle in its own UVs.
                let local_clip = if tiles.len() > 1 {
                    let tile = &tiles[k];
                    let (w, h) = (group.0 as f64, group.1 as f64);
                    [(clip[0]*w-tile.x)/tile.w, (clip[1]*h-tile.y)/tile.h, clip[2]*w/tile.w, clip[3]*h/tile.h]
                } else { clip }.map(|v| v as f32);
                if let Some(child) = self.nested.get_mut(file) {
                    self.active_children.push(file.clone());
                    let remaining = budget.until.map(|end| end.saturating_duration_since(Instant::now()));
                    side_exact &= child.compositor.render(source_time, Output::Rgba(&child.texture), remaining)?;
                    child.source.card=card;child.source.opacity=alpha as f32;
                    child.source.clip = local_clip;
                    child.source.rotation = angle as f32;
                    continue;
                }
                if !self.tracks.get(file).is_some_and(|track| track.reaches(source_time)) {
                    if let Some(prepared) = self.preparer.take(file, s.source_start, source_time) {
                        if let Some(old) = self.tracks.insert(file.clone(), prepared) {
                            self.preparer.close(old);
                        }
                    }
                }
                if !self.tracks.contains_key(file) {
                    self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file, self.engine.as_ref())?);
                }
                side_exact &= self.tracks.get_mut(file).unwrap().show(gpu, if transition.is_some() {0.0} else {s.source_start}, source_time, budget)?;
                if let Some(track)=self.tracks.get_mut(file) {if let Some(shown)=track.shown {
                    let source_extra=s.source_id.as_ref().and_then(|id|p.sources.iter().find(|v|&v.id==id)).map(|v|&v.extra).unwrap_or(&p.extra);
                    track.cache[shown].source.corner_radius=source_extra.get("captureCornerRadius").and_then(|v|v.as_f64()).unwrap_or(0.0).clamp(0.0,256.0) as f32;
                    track.cache[shown].source.card=card;track.cache[shown].source.opacity=alpha as f32;
                    track.cache[shown].source.clip=local_clip;
                    track.cache[shown].source.rotation=angle as f32;
                }}
                self.wanted.push((file.clone(), s.source_start, source_time));
            }

            if transition.is_some() {
                let planes=self.transition_planes.as_ref().unwrap();
                let frame=Frame::video_plane(layers.iter().filter_map(|(file,rect)|
                    Some((self.nested.get(file).map(|n| &n.source).or_else(|| self.tracks.get(file).and_then(Track::source))?,*rect))).collect(),
                    (p.width,p.height),(scene.width,scene.height));
                renderer.render(gpu,&frame,Output::Rgba(if side==0 {&planes.a} else {&planes.b}))?;
                prepared_sides+=1;
            }
            exact &= side_exact;
            // Finish the first target before seeking the same decoder elsewhere.
            // This guarantees progress with tiny preview decode budgets.
            if !side_exact {break;}
        }
        if let Some(sample)=&transition {
            use dogsc_core::{VideoTransitionKind as Kind, PushDirection as Direction};
            let planes=self.transition_planes.as_ref().unwrap();
            let kind=match sample.kind {Kind::Dissolve=>0.0,Kind::FadeBlack=>1.0,Kind::Push=>2.0};
            let direction=match sample.direction {Direction::Left=>[1.0,0.0],Direction::Right=>[-1.0,0.0],Direction::Up=>[0.0,1.0],Direction::Down=>[0.0,-1.0]};
            renderer.transition(gpu,&planes.source_a,if prepared_sides==2 {&planes.source_b} else {&planes.source_a},&planes.mixed,
                if prepared_sides==2 {sample.progress as f32} else {0.0},kind,direction)?;
        }
        let decoded = Instant::now();
        let [_, _, cropw, croph] = scene.crop.map(|v| v as f64);
        // The card as macOS places it: the 3D motion in pixels, the zoom
        // scaling the whole card (a card covering the canvas keeps covering
        // it, square-cornered), the projection about the motion's pivot.
        let geometry = p.screen_geometry(t, scene.width as f64, scene.height as f64, &scene.zooms)?;
        let z = geometry.zoom.scale;
        // A card at rest sits on whole pixels: crisp edges and border.
        // The opening becomes opaque before its scale and perspective settle.
        // Keep its projection and subpixel placement until the whole transform ends.
        let at_rest = (z - 1.0).abs() < 1e-9
            && p.opening_sample("screen", t) == OpeningSample::IDENTITY
            && !p.screen_motion_active(t);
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
        let cursor = match scene.cursor.as_mut().filter(|_| has_video) {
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
        let (camera_file, camera_start) = if let Some(s) = segment {
            let timing = &p.resolve_source(s.source_id.as_deref())?.camera;
            ((p.camera.enabled && !timing.source_path.is_empty()).then(|| PathBuf::from(&timing.source_path)),
             ((s.source_start - timing.start_offset) * timing.time_scale + timing.source_start_time).max(0.0))
        } else { (None, 0.0) };
        let camera = match &camera_file {
            Some(file) => match p.effects_at(t, source_time, z).camera {
                Some(c) if c.opacity > 0.0 && c.source_time >= 0.0 => {
                    if !self.tracks.contains_key(file) {
                        self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file, self.engine.as_ref())?);
                    }
                    let track = self.tracks.get_mut(file).unwrap();
                    if c.source_time < track.duration {
                        exact &= track.show(gpu, camera_start, c.source_time, budget)?;
                        self.wanted.push((file.clone(), camera_start, c.source_time));
                        // Placed as the editor places it (dogsc_core::camera_geometry).
                        let aspect = track.width.max(1) as f64 / track.height.max(1) as f64;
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
            let sprite = sticker_sprite(sticker,slot,image,width,height,scene.stickers[slot].0.flips());
            let item = &scene.stickers[slot].0;
            if item.media_source_id().is_some() {
                let key = overlay_key(&item.id);
                let child = self.nested.get_mut(&key).ok_or("Missing overlay compositor")?;
                let remaining = budget.until.map(|end| end.saturating_duration_since(Instant::now()));
                exact &= child.compositor.render(item.media_time(t), Output::Rgba(&child.texture), remaining)?;
                self.active_children.push(key);
                let x = (image.crop[0]*image.original_size[0] as f64).round() as u32;
                let y = (image.crop[1]*image.original_size[1] as f64).round() as u32;
                renderer.set_sprite_region(gpu, slot, &child.texture, [x,y,image.width,image.height])?;
                sprites.push(sprite);
                continue;
            }
            let shown = n as usize % image.frames.len();
            if scene.sticker_frames[slot] != shown {
                renderer.set_sprite(gpu, slot, &image.frames[shown], image.width, image.height)?;
                scene.sticker_frames[slot] = shown;
            }
            sprites.push(sprite);
        }
        // Subtitles over the stickers, in the editor's order, each on a slot
        // of its own after theirs.
        let media_count = scene.stickers.len();
        let mut slot = media_count;
        // Most projects retain the original fixed foreground order, with
        // neither sorting nor an extra allocation. On the first interleaved
        // bitmap, backfill preceding ordinary foreground entries as topmost.
        let mut bitmap_order = Vec::new();
        let visible = scene.visible_entries.at(t, &scene.subtitles, &scene.subtitle_images);
        for &index in visible {
            let entry = &scene.subtitles[index];
            let image = scene.subtitle_images.get(entry.image, &scene.subtitle_paths[entry.image])?;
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
            let [mut ex, ey, ew, eh] = entry.rect;
            let mut wipe = None;
            let mut bounce = None;
            if let Some(motion) = entry.motion {
                let fraction = ((t - entry.start) / (entry.end - entry.start)).clamp(0.0, 1.0);
                let x = motion.from + (motion.to - motion.from) * fraction;
                match motion.kind {
                    MotionKind::Move => { ex += x; bounce = motion.bounce.map(|b| (x, b)); },
                    MotionKind::Left => wipe = Some(((x * width as f64) as f32, true)),
                    MotionKind::Right => wipe = Some(((x * width as f64) as f32, false)),
                }
            }
            let [cx, cy, cw, ch] = image.rect;
            let (x, y, w, h) = ((ex + cx * ew) * width as f64, (ey + cy * eh) * height as f64, cw * ew * width as f64, ch * eh * height as f64);
            let (mut center_x, mut center_y) = (x + w / 2.0, y + h / 2.0);
            let mut rotation = 0.0;
            if let Some((head_x, b)) = bounce {
                // The decoder trims transparent margins. Rotate the trimmed
                // center around the original character pivot, not its bounds.
                let wave = (std::f64::consts::TAU * b.hz * t).sin();
                rotation = wave * b.tilt;
                let (sin, cos) = rotation.sin_cos();
                let (px, py) = (head_x * width as f64, b.y * height as f64);
                let (dx, dy) = (center_x - px, center_y - py);
                center_x = px + dx * cos - dy * sin;
                center_y = py + dx * sin + dy * cos - wave.abs() * b.amplitude * height as f64;
            }
            sprites.push(Sprite { slot, center: [center_x as f32, center_y as f32], size: [w as f32, h as f32], rotation: rotation as f32, opacity: 1.0, card: None, wipe });
            if entry.before_slot.is_some() || !bitmap_order.is_empty() {
                bitmap_order.resize(slot - media_count, usize::MAX);
                bitmap_order.push(entry.before_slot.map_or(usize::MAX, |index| index * 2));
            }
            slot += 1;
        }
        if !bitmap_order.is_empty() {
            // Stable sorting preserves manifest order within each gap and
            // keeps all unanchored foreground elements above sorted media.
            sprites.sort_by_key(|sprite| if sprite.slot < media_count {
                sprite.slot * 2 + 1
            } else {
                bitmap_order[sprite.slot - media_count]
            });
        }
        // The focus effect as macOS draws it: sized by the zoomed screen's
        // short edge, blurred by the canvas' short edge.
        let focus = scene.focus.as_ref().filter(|_| has_video).and_then(|prepared| prepared.sample(t)).and_then(|f| f.effects.focus).map(|f| {
            let short = (zoomed_screen[2].min(zoomed_screen[3]) as f64).max(1.0);
            let radius = short * f.size / 2.0;
            let shape: u8 = match f.shape.as_str() {
                "linear" => 1,
                "rect" => 2,
                "ellipse" => 3,
                "pill" => 4,
                _ => 0,
            };
            let feather = if shape == 1 { (short * f.softness * 0.4).max(1.0) } else { (radius * f.softness * 1.5).max(0.5) };
            Focus {
                center: [f.center_x as f32, f.center_y as f32],
                radius: radius as f32,
                feather: feather as f32,
                shape,
                angle: f.angle.to_radians() as f32,
                amount: f.amount as f32,
                dimming: f.dimming as f32,
                blur: (f.blur_radius * width.min(height) / 1080.0) as f32,
            }
        });
        let pointer_for_redactions = if has_video
            && p.redactions.iter().any(|r| r.extra.get("target").and_then(|v| v.as_str()) == Some("pointer"))
        {
            scene.zooms.cursor(p).evaluate(t, &scene.zooms).position
        } else {
            None
        };
        let redactions = if has_video { redactions_at(p, t, pointer_for_redactions)? } else { vec![] };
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
                    self.tracks.insert(file.clone(), Track::open(gpu, &self.pool, file, self.engine.as_ref())?);
                }
                let track = self.tracks.get_mut(file).unwrap();
                let duration = track.duration.max(0.001);
                let local = t.rem_euclid(duration);
                exact &= track.show(gpu, 0.0, local, budget)?;
                let (w, h) = (track.width.max(1) as f64, track.height.max(1) as f64);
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
            layers: if transition.is_some() {vec![(&self.transition_planes.as_ref().unwrap().source,[0.0,0.0,p.width as f32,p.height as f32])]}
                else {layers.iter().filter_map(|(file, rect)| Some((self.nested.get(file).map(|n| &n.source).or_else(|| tracks.get(file).and_then(Track::source))?, *rect))).collect()},
            cursor,
            cursor_frost: [
                (p.cursor.size * width.min(height) / 1080.0 * 12.3 / 32.0) as f32,
                (p.cursor.extra.get("frost").and_then(|v|v.as_f64()).unwrap_or(8.0).clamp(0.0,24.0)*width.min(height)/1080.0) as f32,
                if p.cursor.style == "touch-glass" {2.0} else if p.cursor.style == "touch-dot" {1.0} else {0.0},
                p.cursor.extra.get("opacity").and_then(|v|v.as_f64()).unwrap_or(0.55).clamp(0.0,1.0) as f32],
            cursor_tint: hex_color(p.cursor.extra.get("color").and_then(|v|v.as_str()).unwrap_or("#E5EDF2")).unwrap_or([229,237,242,255]).map(|v|v as f32/255.0),
            chrome: scene.chrome && has_video,
            insets,
            outer_radius,
            background: if p.canvas.background == "transparent" { dogsc_gpu::Background::Transparent { checkerboard: p.extra.get("previewCheckerboard").and_then(serde_json::Value::as_bool).unwrap_or(false) } } else { match &background {
                Some(FrameBackground::Ready(b)) => *b,
                Some(FrameBackground::Video { file, fill, blur }) => match tracks[file].source() {
                    Some(source) => dogsc_gpu::Background::Video { source, fill: *fill, blur: *blur },
                    None => dogsc_gpu::Background::Picture,
                },
                None => dogsc_gpu::Background::Picture,
            } },
            motion,
            sprites,
            focus,
            redactions,
            camera: camera.and_then(|(file, c)| Some((tracks[file].source()?, c))),
            // Blur behind stickers in pixels of a 1080-pixel short edge.
            backdrop: Backdrop {
                dimming: sticker_backdrop.dimming as f32,
                screen_hidden: if has_video { sticker_backdrop.screen_suppression as f32 } else { 1.0 },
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
        for key in &self.active_children {
            if let Some(child) = self.nested.get_mut(key) {
                let remaining = budget.until.unwrap().saturating_duration_since(Instant::now());
                if remaining.is_zero() { return Ok(true); }
                more |= child.compositor.prefetch(remaining)?;
            }
        }
        // Prefetched pictures count against the memory too.
        self.evict();
        Ok(more)
    }
}
