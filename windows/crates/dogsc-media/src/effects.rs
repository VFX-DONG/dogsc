use crate::Result;
use dogsc_core::Project;
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
};

/// The FFmpeg inputs of a sound mix (see export::audio_graph).
#[derive(Default)]
pub(crate) struct Inputs {
    pub clips: Vec<ClipInput>,
    /// Music track clips and their ffmpeg input indices.
    pub music: Vec<(usize, MusicClip)>,
    /// Mix the music from this output time on (the preview playing from the
    /// middle); the timeline's clips are cut there already.
    pub music_from: f64,
}
/// The subtitle track (a manifest of pictures, see compositor) the editor
/// made for this preview or export, if any.
pub(crate) fn subtitle_track(p: &Project) -> Option<String> {
    p.extra
        .get("exportSubtitleTrack")
        .and_then(serde_json::Value::as_str)
        .filter(|path| path.ends_with(".json") && std::path::Path::new(path).is_file())
        .map(str::to_owned)
}
/// One clip on the music track, parsed from the project's `music` array.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct MusicClip {
    pub source_path: String,
    pub start: f64,
    pub duration: f64,
    pub source_start: f64,
    pub volume: f64,
    pub fade_in: f64,
    pub fade_out: f64,
}
/// Audible music clips inside the output; muted, silent or invalid clips are dropped.
pub(crate) fn music_clips(p: &Project) -> Vec<MusicClip> {
    let total = p.output_duration();
    let number = |v: &serde_json::Value, key: &str| v.get(key).and_then(serde_json::Value::as_f64).filter(|n| n.is_finite());
    p.extra
        .get("music")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| {
            if v.get("muted").and_then(serde_json::Value::as_bool).unwrap_or(false) {
                return None;
            }
            let source_path = v.get("sourcePath")?.as_str()?.to_owned();
            let start = number(v, "start")?.max(0.0);
            let duration = number(v, "duration")?.min(total - start);
            let volume = number(v, "volume").unwrap_or(1.0).clamp(0.0, 4.0);
            if source_path.is_empty() || duration <= 0.01 || volume <= 0.0 {
                return None;
            }
            Some(MusicClip {
                source_path,
                start,
                duration,
                source_start: number(v, "sourceStart").unwrap_or(0.0).max(0.0),
                volume,
                fade_in: number(v, "fadeIn").unwrap_or(0.0).clamp(0.0, duration),
                fade_out: number(v, "fadeOut").unwrap_or(0.0).clamp(0.0, duration),
            })
        })
        .collect()
}
/// One timeline clip's sound inputs.
pub(crate) struct ClipInput {
    pub screen: usize,
    pub has_audio: bool,
    pub microphone: Option<usize>,
    pub microphone_offset: f64,
    pub microphone_duration: f64,
}
pub(crate) fn prepare_background(
    background: &str,
    width: u32,
    height: u32,
    dir: &Path,
) -> Result<Option<PathBuf>> {
    if let Some(path) = background.strip_prefix("image:") {
        let path = PathBuf::from(path);
        if !path.is_file() {
            return Err("Background image does not exist".into());
        }
        return Ok(Some(path));
    }
    let Some(value) = background
        .strip_prefix("linear-gradient(")
        .and_then(|v| v.strip_suffix(')'))
    else {
        return Ok(None);
    };
    let fields = value.split(',').map(str::trim).collect::<Vec<_>>();
    if fields.len() != 3 {
        return Err("Background gradient requires an angle and two hexadecimal colors".into());
    }
    let angle = fields[0]
        .strip_suffix("deg")
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| v.is_finite())
        .ok_or("Invalid gradient angle")?
        .to_radians();
    for color in &fields[1..] {
        if color.len() != 7
            || !color.starts_with('#')
            || !color[1..].chars().all(|v| v.is_ascii_hexdigit())
        {
            return Err("Gradient colors must use #RRGGBB".into());
        }
    }
    let a = parse_rgb(fields[1]);
    let b = parse_rgb(fields[2]);
    let (dx, dy) = (angle.sin(), -angle.cos());
    let length = (width as f64 * dx).abs() + (height as f64 * dy).abs();
    let path = dir.join("background.ppm");
    let mut file = BufWriter::new(File::create(&path).map_err(|e| e.to_string())?);
    write!(file, "P6\n{width} {height}\n255\n").map_err(|e| e.to_string())?;
    for y in 0..height {
        for x in 0..width {
            let t = (0.5
                + ((x as f64 + 0.5 - width as f64 / 2.0) * dx
                    + (y as f64 + 0.5 - height as f64 / 2.0) * dy)
                    / length)
                .clamp(0.0, 1.0);
            let pixel = [
                (a[0] as f64 * (1.0 - t) + b[0] as f64 * t).round() as u8,
                (a[1] as f64 * (1.0 - t) + b[1] as f64 * t).round() as u8,
                (a[2] as f64 * (1.0 - t) + b[2] as f64 * t).round() as u8,
            ];
            file.write_all(&pixel).map_err(|e| e.to_string())?;
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    Ok(Some(path))
}
/// The cursor of each output frame: a square RGBA sprite (straight alpha) with
/// the pointer (rotated, faded) and click effects, and where its top-left corner
/// goes on the project plane.
pub struct CursorFrames {
    project: Project,
    prepared: dogsc_core::PreparedScene,
    sprites: crate::cursor::SpriteCache,
    pub size: usize,
    frame: Vec<u8>,
    drawn: bool,
    cursor_size: f64,
    click_scale: f64,
    click_alpha: f64,
    color: [u8; 3],
}
impl CursorFrames {
    pub fn new(p: &Project) -> Result<Self> {
        let logical = p.height as f64 / 1080.0;
        let cursor_size = p.cursor.size * logical;
        let click_scale = p.cursor.click_scale.clamp(0.25, 3.0);
        // Room for the rotated sprite around its hotspot and for the widest click ring.
        let reach = (cursor_size * 1.5).max(cursor_size * click_scale * 1.6 + 4.0);
        let size = (reach * 2.0 + 12.0).ceil().clamp(32.0, 1024.0) as usize;
        Ok(Self {
            project: p.clone(),
            prepared: dogsc_core::PreparedScene::new(p)?,
            sprites: crate::cursor::SpriteCache::new(&p.cursor.style, size, cursor_size),
            size,
            frame: vec![0u8; size * size * 4],
            drawn: false,
            cursor_size,
            click_scale,
            click_alpha: p.cursor.click_alpha.clamp(0.0, 1.0),
            color: parse_rgb(&p.cursor.click_color),
        })
    }
    /// Whether the project shows a cursor or click effects at all.
    pub fn wanted(p: &Project) -> bool {
        (!p.pointer_events.is_empty() || p.sources.iter().any(|v| !v.pointer_events.is_empty()))
            && (p.cursor.visible || p.cursor.click_effect)
    }
    /// The sprite at output time `time` and its top-left plane position, or
    /// `None` when no pointer is known (the sprite is then fully transparent).
    pub fn at(&mut self, time: f64) -> (&[u8], Option<(f64, f64)>) {
        let p = &self.project;
        let size = self.size;
        let mid = size as f64 / 2.0;
        if self.drawn {
            self.frame.fill(0);
            self.drawn = false;
        }
        let mut position = None;
        if let Some(scene) = self.prepared.sample(time) {
            let effect = &scene.effects;
            if let Some(pointer) = scene.pointer {
                self.drawn = true;
                position = Some((pointer.x * p.width as f64 - mid, pointer.y * p.height as f64 - mid));
                let click_style = p.cursor.click_style.as_str();
                if effect.click_opacity > 0.0 && effect.cursor_opacity > 0.0 {
                    let envelope = effect.click_opacity * effect.cursor_opacity * self.click_alpha;
                    let ripple = dogsc_core::click_ripple_geometry(effect.click_radius * self.click_scale, p.height as f64, 1.0);
                    let parts = crate::cursor::click_primitives(
                        click_style,
                        dogsc_core::click_progress(effect.click_radius, p.cursor.size),
                        self.cursor_size * self.click_scale,
                        envelope,
                    );
                    let classic = !matches!(click_style, "glow" | "pulse" | "burst");
                    for py in 0..size {
                        for px in 0..size {
                            let dx = px as f64 - mid;
                            let dy = py as f64 - mid;
                            let alpha = if classic {
                                let radius = (dx * dx + dy * dy).sqrt();
                                envelope * (ripple.stroke_width / 2.0 + 0.5 - (radius - ripple.radius).abs()).clamp(0.0, 1.0)
                            } else {
                                crate::cursor::click_alpha_at(&parts, dx, dy)
                            };
                            if alpha > 0.0 {
                                let i = (py * size + px) * 4;
                                self.frame[i..i + 4].copy_from_slice(&[self.color[0], self.color[1], self.color[2], (alpha * 255.0) as u8]);
                            }
                        }
                    }
                }
                if effect.cursor_opacity > 0.0 {
                    let tilt = if p.cursor.tilt > 0.0 {
                        let prepared = &self.prepared;
                        let at = |t: f64| prepared.sample(t.max(0.0)).and_then(|s| s.pointer).map(|q| (q.x, q.y));
                        dogsc_core::cursor_tilt_degrees(
                            Some((pointer.x, pointer.y)),
                            at(time - dogsc_core::TILT_WINDOW),
                            at(time - 2.0 * dogsc_core::TILT_WINDOW),
                            p.cursor.tilt,
                        )
                    } else {
                        0.0
                    };
                    let sprite = self.sprites.frame(tilt);
                    for (dst, src) in self.frame.chunks_exact_mut(4).zip(sprite.chunks_exact(4)) {
                        let sa = src[3] as f64 / 255.0 * effect.cursor_opacity;
                        if sa <= 0.0 {
                            continue;
                        }
                        let da = dst[3] as f64 / 255.0;
                        let a = sa + da * (1.0 - sa);
                        for k in 0..3 {
                            dst[k] = ((src[k] as f64 * sa + dst[k] as f64 * da * (1.0 - sa)) / a).round() as u8;
                        }
                        dst[3] = (a * 255.0).round() as u8;
                    }
                }
            }
        }
        (&self.frame, position)
    }
}

fn parse_rgb(s: &str) -> [u8; 3] {
    let s = s.trim_start_matches('#');
    if s.len() != 6 {
        return [255, 213, 74];
    }
    let value = u32::from_str_radix(s, 16).unwrap_or(0xffd54a);
    [(value >> 16) as u8, (value >> 8) as u8, value as u8]
}
