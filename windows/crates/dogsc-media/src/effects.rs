use crate::{command, Result};
use dogsc_core::Project;
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

#[derive(Default)]
pub(crate) struct Inputs {
    pub clips: Vec<ClipInput>,
    pub cursor: Option<(usize, String)>,
    pub focus: Option<(usize, String)>,
    pub stickers: Vec<usize>,
    pub background: Option<usize>,
    /// Music track clips and their ffmpeg input indices.
    pub music: Vec<(usize, MusicClip)>,
    /// Pre-rendered subtitle image sequence (ffconcat input index).
    pub subtitles: Option<usize>,
}
/// The subtitle image sequence the editor rendered for this export, if any.
pub(crate) fn subtitle_track(p: &Project) -> Option<String> {
    p.extra
        .get("exportSubtitleTrack")
        .and_then(serde_json::Value::as_str)
        .filter(|path| path.ends_with(".ffconcat") && std::path::Path::new(path).is_file())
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
pub(crate) struct ClipInput {
    pub screen: usize,
    pub has_audio: bool,
    pub microphone: Option<usize>,
    pub microphone_offset: f64,
    pub microphone_duration: f64,
    pub camera: Option<usize>,
    pub camera_duration: f64,
    pub camera_timing: dogsc_core::Camera,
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
pub(crate) fn ffpath(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace(':', "\\:")
        .replace('\'', "\\'")
}
pub(crate) fn envelope(start: f64, duration: f64, transition: f64) -> String {
    let ramp = transition.min(duration / 2.0);
    if ramp <= 1e-9 {
        return format!("between(t,{start},{})", start + duration);
    }
    let v = format!(
        "max(0,min(1,min((t-{start})/{ramp},({}-t)/{ramp})))",
        start + duration
    );
    format!("({v})*({v})*(3-2*({v}))")
}

/// Small alpha movie plus a position command file avoids passing full-size CPU frames.
/// The sprite comes from shared/cursor-styles.json with its hotspot at the centre.
pub(crate) fn cursor_movie(
    ffmpeg: &Path,
    p: &Project,
    fps: u32,
    dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> Result<(PathBuf, PathBuf)> {
    let logical = p.height as f64 / 1080.0;
    let cursor_size = p.cursor.size * logical;
    let click_scale = p.cursor.click_scale.clamp(0.25, 3.0);
    let click_alpha = p.cursor.click_alpha.clamp(0.0, 1.0);
    // Room for the rotated sprite around its hotspot and for the widest click ring.
    let reach = (cursor_size * 1.5).max(cursor_size * click_scale * 1.6 + 4.0);
    let size = (reach * 2.0 + 12.0).ceil().clamp(32.0, 1024.0) as usize;
    let movie = dir.join("cursor.mov");
    let command_path = dir.join("cursor-positions.txt");
    let mut positions = BufWriter::new(File::create(&command_path).map_err(|e| e.to_string())?);
    let log = File::create(dir.join("cursor.log")).map_err(|e| e.to_string())?;
    let mut encoder = command(ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "-s",
            &format!("{size}x{size}"),
            "-framerate",
            &fps.to_string(),
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "qtrle",
            "-pix_fmt",
            "argb",
        ])
        .arg(&movie)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|e| e.to_string())?;
    let _job = crate::job::ProcessJob::attach(&encoder)?;
    let mut pipe = encoder.stdin.take().ok_or("Cursor encoder pipe failed")?;
    let count = (p.output_duration() * fps as f64).ceil() as usize;
    let color = parse_rgb(&p.cursor.click_color);
    let mid = size as f64 / 2.0;
    let prepared = dogsc_core::PreparedScene::new(p)?;
    let mut sprites = crate::cursor::SpriteCache::new(&p.cursor.style, size, cursor_size);
    let click_style = p.cursor.click_style.as_str();
    // One frame buffer for the whole run; it is cleared only after a frame drew something.
    let mut frame = vec![0u8; size * size * 4];
    let mut drawn = false;
    for n in 0..count {
        if cancel.load(Ordering::Relaxed) {
            let _ = encoder.kill();
            let _ = encoder.wait();
            return Err("Export cancelled".into());
        }
        let time = n as f64 / fps as f64;
        if drawn {
            frame.fill(0);
            drawn = false;
        }
        if let Some(scene) = prepared.sample(time) {
            let effect = &scene.effects;
            if let Some(pointer) = scene.pointer {
                drawn = true;
                let x = pointer.x * p.width as f64 - mid;
                let y = pointer.y * p.height as f64 - mid;
                writeln!(
                    positions,
                    "{time:.6} overlay@cursor x {x:.3}, overlay@cursor y {y:.3};"
                )
                .map_err(|e| e.to_string())?;
                if effect.click_opacity > 0.0 && effect.cursor_opacity > 0.0 {
                    let envelope = effect.click_opacity * effect.cursor_opacity * click_alpha;
                    let ripple = dogsc_core::click_ripple_geometry(effect.click_radius * click_scale, p.height as f64, 1.0);
                    let parts = crate::cursor::click_primitives(
                        click_style,
                        dogsc_core::click_progress(effect.click_radius, p.cursor.size),
                        cursor_size * click_scale,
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
                                frame[i..i + 4].copy_from_slice(&[color[0], color[1], color[2], (alpha * 255.0) as u8]);
                            }
                        }
                    }
                }
                if effect.cursor_opacity > 0.0 {
                    let tilt = if p.cursor.tilt > 0.0 {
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
                    let sprite = sprites.frame(tilt);
                    for (dst, src) in frame.chunks_exact_mut(4).zip(sprite.chunks_exact(4)) {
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
        if let Err(e) = pipe.write_all(&frame) {
            let _ = encoder.kill();
            let _ = encoder.wait();
            return Err(format!("Cursor encoder: {e}"));
        }
    }
    drop(pipe);
    positions.flush().map_err(|e| e.to_string())?;
    let status = encoder.wait().map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(std::fs::read_to_string(dir.join("cursor.log"))
            .unwrap_or_else(|_| "Cursor encoder failed".into()));
    }
    Ok((movie, command_path))
}
pub(crate) fn focus_movie(
    ffmpeg: &Path,
    p: &Project,
    fps: u32,
    dir: &Path,
    cancel: &Arc<AtomicBool>,
) -> Result<(PathBuf, PathBuf)> {
    let width = 320usize;
    let height = (320.0 / p.cropped_aspect()).round().clamp(32.0, 640.0) as usize;
    let movie = dir.join("focus.mkv");
    let script = dir.join("focus-commands.txt");
    let mut commands = BufWriter::new(File::create(&script).map_err(|e| e.to_string())?);
    let log = File::create(dir.join("focus.log")).map_err(|e| e.to_string())?;
    let mut encoder = command(ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "-s",
            &format!("{width}x{height}"),
            "-framerate",
            &fps.to_string(),
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "ffv1",
        ])
        .arg(&movie)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::from(log))
        .spawn()
        .map_err(|e| e.to_string())?;
    let _job = crate::job::ProcessJob::attach(&encoder)?;
    let mut pipe = encoder
        .stdin
        .take()
        .ok_or("Focus encoder pipe unavailable")?;
    writeln!(commands, "0 gblur@focus sigma 0.01;").map_err(|e| e.to_string())?;
    let prepared = dogsc_core::PreparedScene::new(p)?;
    let logical = p.height as f64 * p.canvas.crop.height / 1080.0;
    for n in 0..(p.output_duration() * fps as f64).ceil() as usize {
        if cancel.load(Ordering::Relaxed) {
            let _ = encoder.kill();
            let _ = encoder.wait();
            return Err("Export cancelled".into());
        }
        let time = n as f64 / fps as f64;
        let mut pixels = vec![0u8; width * height];
        if let Some(focus) = prepared.sample(time).and_then(|scene| scene.effects.focus) {
            let r = (focus.size * width.min(height) as f64 / 2.0).max(0.001);
            let soft = (r * focus.softness).max(0.5);
            let angle = focus.angle.to_radians();
            for y in 0..height {
                for x in 0..width {
                    let dx = x as f64 + 0.5 - focus.center_x * width as f64;
                    let dy = y as f64 + 0.5 - focus.center_y * height as f64;
                    let distance = match focus.shape.as_str() {
                        "radial" => (dx * dx + dy * dy).sqrt(),
                        "linear" => (dx * angle.cos() + dy * angle.sin()).abs(),
                        other => return Err(format!("Unsupported focus shape: {other}")),
                    };
                    let t = ((distance - (r - soft)) / soft).clamp(0.0, 1.0);
                    pixels[y * width + x] =
                        (dogsc_core::smoothstep(t) * focus.amount * 255.0).round() as u8;
                }
            }
            writeln!(
                commands,
                "{time:.6} gblur@focus sigma {}, eq@focus contrast {}, eq@focus brightness {}, eq@focus saturation {};",
                (focus.blur_radius * logical).max(0.01),
                1.0-focus.dimming,
                -focus.dimming/2.0,
                1.0-focus.dimming
            )
            .map_err(|e| e.to_string())?;
        }
        if let Err(e) = pipe.write_all(&pixels) {
            let _ = encoder.kill();
            let _ = encoder.wait();
            return Err(e.to_string());
        }
    }
    drop(pipe);
    commands.flush().map_err(|e| e.to_string())?;
    if !encoder.wait().map_err(|e| e.to_string())?.success() {
        return Err(std::fs::read_to_string(dir.join("focus.log")).unwrap_or_default());
    }
    Ok((movie, script))
}
fn time_variable(expression: &str, name: &str) -> String {
    let mut result = String::new();
    let mut word = String::new();
    for ch in expression.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            word.push(ch);
        } else {
            if word == "t" {
                result.push_str(name)
            } else {
                result.push_str(&word)
            }
            word.clear();
            result.push(ch);
        }
    }
    result.trim_end().to_owned()
}
fn parse_rgb(s: &str) -> [u8; 3] {
    let s = s.trim_start_matches('#');
    if s.len() != 6 {
        return [255, 213, 74];
    }
    let value = u32::from_str_radix(s, 16).unwrap_or(0xffd54a);
    [(value >> 16) as u8, (value >> 8) as u8, value as u8]
}
pub(crate) fn frame_chrome(style: &str, w: u32, _h: u32, logical: f64) -> Result<String> {
    if style == "none" || style.is_empty() {
        return Ok(String::new());
    }
    let top = (24.0 * logical).round().max(1.0);
    let dark = style.ends_with("Dark") || style == "window" || style == "browser";
    if matches!(style, "devicePhone" | "deviceTablet" | "device") {
        let b = ((if style == "deviceTablet" { 8.0 } else { 12.0 }) * logical)
            .round()
            .max(1.0);
        return Ok(format!(",drawbox=x=0:y=0:w=iw:h=ih:c=0x111114:t={b},drawbox=x=0:y=0:w=iw:h={top}:c=0x111114:t=fill"));
    }
    if !matches!(
        style,
        "windowLight" | "windowDark" | "browserLight" | "browserDark" | "window" | "browser"
    ) {
        return Err(format!("Unsupported frame style: {style}"));
    }
    let color = if dark { "0x29292f" } else { "0xefeff2" };
    let mut filters = format!(",drawbox=x=0:y=0:w=iw:h={top}:c={color}:t=fill");
    let radius = (3.5 * logical).max(1.0);
    let circles = (0..3)
        .map(|i| {
            format!(
                "lte(hypot(X-{},Y-{}),{radius})",
                (12.0 + i as f64 * 12.0) * logical,
                12.0 * logical
            )
        })
        .collect::<Vec<_>>();
    filters.push_str(&format!(",geq=r='if({},255,if({},255,if({},40,r(X,Y))))':g='if({},95,if({},189,if({},200,g(X,Y))))':b='if({},86,if({},46,if({},64,b(X,Y))))':a='alpha(X,Y)'",circles[0],circles[1],circles[2],circles[0],circles[1],circles[2],circles[0],circles[1],circles[2]));
    if style.starts_with("browser") {
        let address = if dark { "0x45454d" } else { "0xffffff" };
        filters.push_str(&format!(
            ",drawbox=x={}:y={}:w={}:h={}:c={address}:t=fill",
            w as f64 * 0.2,
            6.0 * logical,
            w as f64 * 0.6,
            12.0 * logical
        ));
    }
    Ok(filters)
}

pub(crate) fn redactions(
    p: &Project,
    graph: &mut Vec<String>,
    mut label: String,
) -> Result<String> {
    for (i, r) in p.redactions.iter().enumerate() {
        let w = (r.width * p.width as f64).round().max(2.0) as u32;
        let h = (r.height * p.height as f64).round().max(2.0) as u32;
        let x = (r.x * p.width as f64).round() as u32;
        let y = (r.y * p.height as f64).round() as u32;
        graph.push(format!("[{label}]split[redbase{i}][redcrop{i}]"));
        let filter = match r.style.as_str() {
            "blur" => format!("gblur=sigma={}", (r.intensity * 40.0).max(0.1)),
            "pixelate" | "mosaic" => {
                let block = (r.intensity * 30.0).max(2.0);
                format!(
                    "scale={}:{}:flags=area,scale={w}:{h}:flags=neighbor",
                    (w as f64 / block).max(1.0) as u32,
                    (h as f64 / block).max(1.0) as u32
                )
            }
            "black" | "solid" => "lutrgb=r=0:g=0:b=0".into(),
            other => return Err(format!("Unsupported redaction style: {other}")),
        };
        let fade = if r.transition > 0.0 {
            format!(
                ",fade=t=in:st={}:d={}:alpha=1,fade=t=out:st={}:d={}:alpha=1",
                r.start,
                r.transition.min(r.duration / 2.0),
                r.start + r.duration - r.transition.min(r.duration / 2.0),
                r.transition.min(r.duration / 2.0)
            )
        } else {
            String::new()
        };
        graph.push(format!(
            "[redcrop{i}]crop={w}:{h}:{x}:{y},{filter},format=rgba{fade}[redpatch{i}]"
        ));
        label = format!("redacted{i}");
        graph.push(format!(
            "[redbase{i}][redpatch{i}]overlay={x}:{y}:format=auto:enable='between(t,{},{})'[{label}]",
            r.start,
            r.start + r.duration
        ));
    }
    Ok(label)
}

pub(crate) fn camera(
    p: &Project,
    clips: &[ClipInput],
    fps: u32,
    width: u32,
    height: u32,
    graph: &mut Vec<String>,
    base: String,
) -> Result<String> {
    let c = &p.camera;
    let mut refs = String::new();
    let size = (c.size * width as f64).round().max(2.0) as u32;
    let normalized_size = size.max(640);
    let mut clock = 0.0;
    let mut visible = Vec::new();
    for (i, s) in p.segments.iter().enumerate() {
        let input = &clips[i];
        let track = &input.camera_timing;
        let raw_start =
            (s.source_start - track.start_offset) * track.time_scale + track.source_start_time;
        let start = raw_start.max(0.0);
        let end = (raw_start + s.source_duration * track.time_scale)
            .min(input.camera_duration)
            .min(track.source_end_time.unwrap_or(f64::MAX));
        let len = (end - start).max(0.0);
        let delay = (-raw_start / (track.time_scale * s.playback_rate))
            .max(0.0)
            .min(s.output_duration());
        if let Some(idx) = input.camera.filter(|_| len > 0.0) {
            graph.push(format!("[{idx}:v]trim=start={start}:duration={len},setpts=(PTS-STARTPTS)/{},fps={fps},scale={normalized_size}:{normalized_size}:force_original_aspect_ratio=increase,crop={normalized_size}:{normalized_size},setsar=1,format=rgba,settb=AVTB,tpad=start_duration={delay}:stop_mode=clone:stop_duration={},trim=duration={}[camera{i}]",track.time_scale*s.playback_rate,s.output_duration(),s.output_duration()));
            visible.push(format!(
                "(gte(T,{})*lt(T,{}))",
                clock + delay,
                clock + delay + len / (track.time_scale * s.playback_rate)
            ));
        } else {
            graph.push(format!("color=c=black:s={normalized_size}x{normalized_size}:r={fps}:d={},format=rgba,settb=AVTB[camera{i}]",s.output_duration()));
        }
        refs.push_str(&format!("[camera{i}]"));
        clock += s.output_duration();
    }
    graph.push(format!(
        "{refs}concat=n={}:v=1:a=0[cameraedited]",
        p.segments.len()
    ));
    let flip = if c.mirrored { "hflip," } else { "" };
    let expressions = dogsc_core::ffmpeg_camera_expressions(p, fps as f64)?;
    let scaled = format!("max(2,{width}*({}))", expressions.size);
    let dynamic_size = time_variable(&scaled, "T");
    let radius = format!(
        "({dynamic_size})*({})",
        time_variable(&expressions.roundness, "T")
    );
    let alpha = format!(
        "({})*({})",
        time_variable(&expressions.opacity, "T"),
        if visible.is_empty() {
            "0".into()
        } else {
            format!("min(1,{})", visible.join("+"))
        }
    );
    let mask=format!("geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({alpha})*if(lte(hypot(max(abs(X-W/2)-(({dynamic_size})/2-({radius})),0),max(abs(Y-H/2)-(({dynamic_size})/2-({radius})),0)),({radius})),1,0)'");
    let max_size = (p
        .camera_motions
        .iter()
        .map(|m| m.size)
        .fold(c.size * c.scale_during_zoom.max(1.0), f64::max)
        * width as f64)
        .ceil() as u32
        + 4;
    graph.push(format!("[cameraedited]{flip}scale={size}:{size}:force_original_aspect_ratio=increase,crop={size}:{size},format=rgba,scale=w='{scaled}':h='{scaled}':eval=frame,pad={max_size}:{max_size}:(ow-iw)/2:(oh-ih)/2:color=black@0:eval=frame,{mask}[camerapip]"));
    let x = format!("{width}*({})-w/2", expressions.x);
    let y = format!("{height}*({})-h/2", expressions.y);
    graph.push(format!(
        "[{base}][camerapip]overlay=x='{x}':y='{y}':eof_action=pass[withcamera]"
    ));
    Ok("withcamera".into())
}

pub(crate) fn stickers(
    p: &Project,
    indices: &[usize],
    width: u32,
    height: u32,
    graph: &mut Vec<String>,
    mut base: String,
) -> Result<String> {
    let mut order = p.stickers.iter().enumerate().collect::<Vec<_>>();
    order.sort_by_key(|(_, s)| s.layer);
    for (i, s) in order {
        let idx = indices[i];
        let env = envelope(s.start, s.duration, s.transition);
        let basew = s.width * width as f64;
        let scale = if s.animation == "pop" {
            format!("0.75+0.25*({env})")
        } else {
            "1".into()
        };
        let startfade = s.transition.min(s.duration / 2.0);
        let fade = if s.animation != "none" && startfade > 0.0 {
            format!(
                ",fade=t=in:st={}:d={startfade}:alpha=1,fade=t=out:st={}:d={startfade}:alpha=1",
                s.start,
                s.start + s.duration - startfade
            )
        } else {
            String::new()
        };
        graph.push(format!("[{idx}:v]format=rgba,scale=w='max(2,{basew}*({scale}))':h=-1:eval=frame,rotate={}:ow=rotw({}):oh=roth({}):c=none,colorchannelmixer=aa={}{}[sticker{i}]",s.rotation.to_radians(),s.rotation.to_radians(),s.rotation.to_radians(),s.opacity,fade));
        let x = format!("{}-w/2", s.x * width as f64);
        let y = format!("{}-h/2", s.y * height as f64);
        let (x, y) = match s.animation.as_str() {
            "slideLeft" => (format!("{x}-{}*(1-({env}))", width as f64 * 0.2), y),
            "slideRight" => (format!("{x}+{}*(1-({env}))", width as f64 * 0.2), y),
            "slideUp" => (x, format!("{y}-{}*(1-({env}))", height as f64 * 0.2)),
            "slideDown" => (x, format!("{y}+{}*(1-({env}))", height as f64 * 0.2)),
            "none" | "pop" | "fade" => (x, y),
            other => return Err(format!("Unsupported sticker animation: {other}")),
        };
        graph.push(format!("[{base}][sticker{i}]overlay=x='{x}':y='{y}':enable='between(t,{},{})':eof_action=pass[withsticker{i}]",s.start,s.start+s.duration));
        base = format!("withsticker{i}");
    }
    Ok(base)
}
