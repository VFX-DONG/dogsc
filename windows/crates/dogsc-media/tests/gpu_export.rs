//! The GPU export against the editor's timeline (every output frame of every
//! screen shows the source frame the timeline puts there) and against
//! reviewed exports of the same effects (tests/golden; first made by the
//! retired FFmpeg export, animated scenes renewed with the macOS-parity
//! timing). DOGSC_UPDATE_GOLDEN=<names, comma separated> rewrites those from
//! this export after a reviewed, intended change. Runs only with the bundled FFmpeg runtime
//! (DOGSC_FFMPEG) on an NVIDIA GPU; otherwise it is skipped.
use dogsc_core::{layout_screens, CapturedScreen, Project, Segment};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

const W: u32 = 320;
const H: u32 = 180;

/// A video showing its frame number (plus `offset`) in binary: eight vertical
/// stripes, white for a set bit. Robust to the encoders' small errors. Not
/// lossless: that is High 4:4:4, which hardware decoders reject.
fn counter(engine: &MediaEngine, path: &Path, offset: u32, seconds: u32) {
    let stripe = W / 8;
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!("color=black:s={W}x{H}:r=30:d={seconds},format=gray,geq=lum='if(mod(floor((N+{offset})/pow(2,floor(X/{stripe}))),2),235,16)',format=yuv420p"))
        .args(["-c:v", "libx264", "-qp", "1", "-preset", "ultrafast", "-g", "30"])
        .arg(path)
        .status()
        .unwrap();
    assert!(status.success());
}

/// The number each frame of a screen shows: its stripes read as bits.
fn numbers(engine: &MediaEngine, video: &Path, x: u32) -> Vec<i64> {
    let stripe = W / 8;
    let out = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(video)
        .args(["-vf", &format!("crop={W}:{}:{x}:20,extractplanes=y", H - 40), "-f", "rawvideo", "-"])
        .output()
        .unwrap();
    let row = W as usize;
    out.stdout
        .chunks(row * (H - 40) as usize)
        .map(|frame| {
            (0..8)
                .map(|bit| {
                    // The middle of the stripe, away from its edges.
                    let (from, to) = ((bit * stripe + stripe / 4) as usize, ((bit + 1) * stripe - stripe / 4) as usize);
                    let sum: f64 = frame.chunks(row).map(|line| line[from..to].iter().map(|&v| v as f64).sum::<f64>()).sum();
                    let mean = sum / ((to - from) * frame.len() / row) as f64;
                    ((mean > 128.0) as i64) << bit
                })
                .sum()
        })
        .collect()
}

fn export(engine: &MediaEngine, p: &Project, output: &Path, messages: &Mutex<Vec<String>>) {
    let options = ExportOptions { output_path: output.to_string_lossy().into_owned(), width: 2 * W, height: H, fps: 30, audio_only: false , quality: Default::default()};
    engine
        .export_project(p, &options, Arc::new(AtomicBool::new(false)), |m| messages.lock().unwrap().push(m.message))
        .unwrap();
}

#[test]
fn gpu_export_shows_each_screens_frame_on_time() {
    let mut engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg || engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping GPU export test");
        return;
    }
    if engine.probe_encoder() == "libx264" {
        eprintln!("No hardware encoder; skipping GPU export test");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-gpu-export-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    // Two screens counting frames, the right one 5 ahead (a swap would show).
    let (left, right) = (dir.join("left.mp4"), dir.join("right.mp4"));
    counter(&engine, &left, 0, 2);
    counter(&engine, &right, 5, 2);
    let (tiles, width, height) = layout_screens(
        &[
            CapturedScreen { name: "a".into(), source_path: String::new(), desktop: (0, 0, W, H), width: W, height: H },
            CapturedScreen { name: "b".into(), source_path: right.to_string_lossy().into_owned(), desktop: (W as i32, 0, W, H), width: W, height: H },
        ],
        0.0,
    );
    let mut p = Project::new("group", left.to_string_lossy(), 2.0, width, height, 30.0);
    p.screens = tiles;
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.visible = false;
    // A cut back in time, a 1.5x clip and clips not a whole number of frames long.
    let mut fast = Segment::new(0.9, 0.7);
    fast.playback_rate = 1.5;
    p.segments = vec![Segment::new(0.2, 10.4 / 30.0), Segment::new(0.0, 0.3), fast];
    p.validate().unwrap();
    let messages = Mutex::new(vec![]);
    let gpu = dir.join("gpu.mp4");
    export(&engine, &p, &gpu, &messages);
    let messages = messages.into_inner().unwrap();
    assert!(messages.iter().any(|m| m.contains("(GPU)")) && !messages.iter().any(|m| m.starts_with("GPU export unavailable")), "the GPU path ran: {messages:?}");

    // Expected source frame of output frame n, from the timeline (nearest frame).
    let fps = 30.0;
    let mut starts = vec![0u64];
    let mut clock = 0.0;
    for s in &p.segments {
        clock += s.output_duration();
        starts.push((clock * fps).round() as u64);
    }
    let expected = |n: u64| -> usize {
        let k = (0..p.segments.len()).rev().find(|&k| n >= starts[k]).unwrap();
        let s = &p.segments[k];
        ((s.source_start + (n - starts[k]) as f64 / fps * s.playback_rate) * fps).round() as usize
    };
    let mut report = vec![];
    for (name, video) in [("GPU", &gpu)] {
        for (screen, offset, x) in [("left", 0, 0), ("right", 5, W)] {
            let shown = numbers(&engine, video, x);
            assert_eq!(shown.len() as u64, *starts.last().unwrap(), "{name}: frame count");
            let wrong: Vec<(usize, i64, i64)> = shown
                .iter()
                .enumerate()
                .map(|(n, s)| (n, s - offset, expected(n as u64) as i64))
                .filter(|(_, s, e)| s != e)
                .collect();
            report.push(format!("{name} {screen}: {} wrong of {} (frame, shown, expected) {:?}", wrong.len(), shown.len(), &wrong[..wrong.len().min(8)]));
        }
    }
    println!("{}", report.join("
"));
    assert!(report.iter().filter(|r| r.starts_with("GPU")).all(|r| r.contains(": 0 wrong")), "{}", report.join("
"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn overlapping_spotlights_fade_independently_with_clip_focus() {
    let engine = MediaEngine::default();
    if !engine.ffmpeg.is_file() {
        eprintln!("Set DOGSC_FFMPEG to run the spotlight GPU export test");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-spotlights-{}", dogsc_core::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("white.mp4");
    assert!(Command::new(&engine.ffmpeg)
        .args(["-v", "error", "-f", "lavfi", "-i", "color=white:s=320x180:r=30:d=4", "-c:v", "libx264"])
        .arg(&source).status().unwrap().success());
    let mut project = Project::new("spotlights", source.to_string_lossy(), 4.0, W, H, 30.0);
    project.cursor.visible = false;
    let first = dogsc_core::Redaction {
        start: 0.0, duration: 4.0, x: 0.1, y: 0.25, width: 0.4, height: 0.5,
        style: "spotlight".into(), spotlight_dimming: 0.3, transition_style: "none".into(),
        ..Default::default()
    };
    let second = dogsc_core::Redaction {
        id: dogsc_core::new_id(), start: 1.0, duration: 2.0, x: 0.35, spotlight_dimming: 0.6,
        transition_style: "linear".into(), transition_in: 0.5, transition_out: 1.0,
        ..first.clone()
    };
    project.redactions = vec![second, first]; // Deliberately opposite to entry order.
    let mut zoom = dogsc_core::Zoom::new(0.5, 3.0, 1.0, 0.5, 0.5);
    zoom.transition = 0.25;
    zoom.focus_effect = Some(dogsc_core::FocusEffect {
        target: "fixed".into(), x: 0.85, y: 0.5, size: 0.15, dimming: 0.4,
        ..Default::default()
    });
    project.zooms.push(zoom);
    let video = dir.join("overlap.mp4");
    let options = ExportOptions {
        output_path: video.to_string_lossy().into_owned(), width: W, height: H, fps: 30,
        audio_only: false, quality: Default::default(),
    };
    engine.export_project(&project, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
    let decoded = Command::new(&engine.ffmpeg).args(["-v", "error", "-i"]).arg(&video)
        .args(["-pix_fmt", "rgb24", "-f", "rawvideo", "-"]).output().unwrap();
    assert!(decoded.status.success(), "{}", String::from_utf8_lossy(&decoded.stderr));
    for frame in 30..=91 {
        let t = frame as f64 / 30.0;
        let progress = ((t - 1.0) / 0.5).min(3.0 - t).clamp(0.0, 1.0);
        let background = 1.0 - (0.6 * progress).max(0.4);
        let second_only = 1.0 - 0.4 * (1.0 - progress);
        // Background, first only, both spotlights, second only, clip focus.
        for (x, light) in [(10, background), (64, 1.0), (130, 1.0), (200, second_only), (272, 1.0)] {
            let pixel = ((frame * H as usize + 90) * W as usize + x) * 3;
            let actual = decoded.stdout[pixel];
            assert!((f64::from(actual) - 255.0 * light).abs() < 5.0, "frame {frame} x={x}: {actual}");
        }
    }
    std::fs::remove_dir_all(dir).unwrap();
}

/// Per-frame SSIM (luma and chroma together) between two videos.
fn ssim(engine: &MediaEngine, a: &Path, b: &Path, stats: &Path) -> Vec<f64> {
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(a)
        .arg("-i")
        .arg(b)
        .args(["-lavfi", &format!("ssim=stats_file={}", stats.file_name().unwrap().to_string_lossy()), "-f", "null", "-"])
        .current_dir(stats.parent().unwrap())
        .status()
        .unwrap();
    assert!(status.success());
    std::fs::read_to_string(stats)
        .unwrap()
        .lines()
        .filter_map(|l| l.split_whitespace().find_map(|f| f.strip_prefix("All:")).and_then(|v| v.parse().ok()))
        .collect()
}

#[test]
fn gpu_export_matches_golden_effects() {
    let mut engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg || engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) || engine.probe_encoder() == "libx264" {
        eprintln!("No bundled FFmpeg runtime or hardware encoder; skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-gpu-motion-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("source.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=3", "-c:v", "libx264", "-qp", "1", "-pix_fmt", "yuv420p"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(status.success());
    let mut report = vec![];
    // Stickers: a round PNG with soft alpha and an animated GIF.
    let (png, gif) = (dir.join("sticker.png"), dir.join("sticker.gif"));
    for (path, input) in [(&png, "testsrc=s=300x200:d=1,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip((90-hypot(X-150,Y-100))/4,0,1)'"), (&gif, "testsrc=s=160x120:r=10:d=1")] {
        let status = Command::new(&engine.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", input, "-frames:v", if path == &png { "1" } else { "10" }]).arg(path).status().unwrap();
        assert!(status.success());
    }
    let sticker = |path: &Path, start: f64, x: f64, rotation: f64, animation: &str, layer: i32| dogsc_core::Sticker {
        id: format!("s{start}"),
        start,
        duration: 1.5,
        source_path: path.to_string_lossy().into_owned(),
        x,
        y: 0.45,
        width: 0.25,
        rotation,
        opacity: 0.9,
        animation: animation.into(),
        enter_duration: 0.4,
        exit_duration: 0.4,
        // A border on the bottom layer; macOS card styling otherwise.
        border_width: if layer == 0 { 6.0 } else { 0.0 },
        border_color: "#FF8800".into(),
        layer,
        ..Default::default()
    };
    for (name, style, intro) in [("motion+windowDark", "windowDark", false), ("intro+browserLight", "browserLight", true), ("motion+devicePhone", "devicePhone", false), ("stickers", "none", false), ("focus", "none", false), ("subtitles", "none", false), ("redactions", "none", false), ("camera", "none", false)] {
        let mut p = Project::new("motion", source.to_string_lossy(), 3.0, 1280, 720, 30.0);
        p.cursor.visible = false;
        // FFmpeg's perspective stretches the layer's edge pixels outward, so
        // the screen must not touch the canvas edge for a fair comparison.
        p.canvas.padding = 80.0;
        p.canvas.shadow = 30.0;
        p.canvas.corner_radius = 16.0;
        p.canvas.border_width = 2.0;
        p.canvas.frame_style = style.into();
        if intro {
            p.intro.enabled = true;
            p.intro.preset = "light3D".into();
            p.intro.duration = 1.2;
        } else if name == "camera" {
            // A 4:3 camera (cropped to its middle square), starting 0.3 s into
            // the screen recording, mirrored, then moved by a camera motion.
            let camera = dir.join("camera.mp4");
            let status = Command::new(&engine.ffmpeg)
                .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x480:r=30:d=3", "-c:v", "libx264", "-qp", "1", "-pix_fmt", "yuv420p"])
                .arg(&camera)
                .status()
                .unwrap();
            assert!(status.success());
            p.camera.enabled = true;
            p.camera.source_path = camera.to_string_lossy().into_owned();
            p.camera.start_offset = 0.3;
            (p.camera.x, p.camera.y, p.camera.size) = (0.8, 0.72, 0.22);
            p.camera.shape = "circle".into();
            p.camera.mirrored = true;
            p.camera_motions.push(dogsc_core::CameraMotion {
                id: "c".into(),
                start: 1.5,
                duration: 1.0,
                transition: 0.3,
                return_duration: 0.0,
                x: 0.25,
                y: 0.7,
                size: 0.3,
                roundness: 0.15,
                opacity: 0.8,
                shape: "rounded".into(),
                extra: Default::default(),
                ..Default::default()
            });
        } else if name == "redactions" {
            let redaction = |start: f64, x: f64, y: f64, style: &str, intensity: f64| dogsc_core::Redaction {
                id: format!("r{start}"),
                start,
                duration: 1.6,
                x,
                y,
                width: 0.3,
                height: 0.25,
                intensity,
                style: style.into(),
                transition_style: "smooth".into(),
                transition_in: 0.3,
                transition_out: 0.3,
                ..Default::default()
            };
            p.redactions = vec![redaction(0.1, 0.05, 0.1, "blur", 0.5), redaction(0.5, 0.4, 0.3, "pixelate", 0.6), redaction(1.2, 0.6, 0.6, "black", 1.0), redaction(1.0, 0.2, 0.55, "spotlight", 0.5)];
        } else if name == "subtitles" {
            // A subtitle manifest (as prepare_subtitle_track writes it) with
            // frame-sized pictures; the golden reference drew the same ones.
            let mut entries = vec![];
            for (i, (boxes, start, end)) in [("drawbox=x=200:y=560:w=880:h=80:c=white@0.8:t=fill,drawbox=x=240:y=580:w=300:h=40:c=red:t=fill", 0.5, 1.734), ("drawbox=x=300:y=600:w=680:h=60:c=0x2040ff@0.6:t=fill", 2.034, 3.0)].iter().enumerate() {
                let png = dir.join(format!("sub{i}.png"));
                let status = Command::new(&engine.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=black@0:s=1280x720,format=rgba", "-vf", &format!("format=rgba,{boxes}"), "-frames:v", "1"]).arg(&png).status().unwrap();
                assert!(status.success());
                entries.push(serde_json::json!({ "start": start, "end": end, "image": png.to_string_lossy(), "rect": [0.0, 0.0, 1.0, 1.0] }));
            }
            let path = dir.join("subtitles.json");
            std::fs::write(&path, serde_json::json!({ "entries": entries }).to_string()).unwrap();
            p.extra.insert("exportSubtitleTrack".into(), path.to_string_lossy().into_owned().into());
        } else if name == "focus" {
            let effect = |shape: &str, blur: f64, angle: f64| dogsc_core::FocusEffect {
                shape: shape.into(),
                target: "fixed".into(),
                x: 0.4,
                y: 0.45,
                size: 0.4,
                blur,
                softness: 0.3,
                dimming: 0.5,
                angle,
                extra: Default::default(),
            };
            let zoom = |start: f64, scale: f64, focus: dogsc_core::FocusEffect| dogsc_core::Zoom {
                id: format!("z{start}"),
                transition: 0.4,
                exit_duration: 0.4,
                focus_effect: Some(focus),
                ..dogsc_core::Zoom::new(start, 0.9, scale, 0.4, 0.45)
            };
            p.zooms = vec![zoom(0.1, 1.5, effect("radial", 0.3, 0.0)), zoom(1.6, 1.0, effect("linear", 0.0, 30.0))];
        } else if name == "stickers" {
            p.stickers = vec![
                sticker(&png, 0.2, 0.3, -11.0, "none", 1),
                sticker(&png, 0.6, 0.6, 25.0, "pop", 0),
                sticker(&gif, 1.0, 0.5, 0.0, "slideLeft", 2),
                sticker(&gif, 1.3, 0.7, -40.0, "fade", 0),
            ];
        } else {
            p.screen_motions.push(dogsc_core::ScreenMotion {
                id: "m".into(),
                start: 0.4,
                duration: 1.6,
                transition: 0.6,
                return_duration: 0.6,
                x: 0.45,
                y: 0.52,
                scale: 0.85,
                rotation_x: 12.0,
                rotation_y: -22.0,
                rotation_z: 4.0,
                perspective: 0.65,
                focus_effect: None,
                extra: Default::default(),
                ..Default::default()
            });
        }
        p.validate().unwrap();
        let messages = Mutex::new(vec![]);
        let slug = name.replace('+', "-");
        // The reference: what the FFmpeg filter-graph export (retired) made
        // of this same project, from these same generated inputs.
        let golden = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("golden").join(format!("{slug}.mp4"));
        let gpu = dir.join(format!("{slug}-export.mp4"));
        let options = ExportOptions { output_path: gpu.to_string_lossy().into_owned(), width: 1280, height: 720, fps: 30, audio_only: false , quality: Default::default()};
        engine.export_project(&p, &options, Arc::new(AtomicBool::new(false)), |m| messages.lock().unwrap().push(m.message)).unwrap();
        let messages = messages.into_inner().unwrap();
        assert!(messages.iter().any(|m| m.contains("(GPU)")) && !messages.iter().any(|m| m.starts_with("GPU export unavailable")), "{name}: the GPU path ran: {messages:?}");
        if std::env::var("DOGSC_UPDATE_GOLDEN").is_ok_and(|names| names.split(',').any(|n| n.trim() == slug)) {
            std::fs::copy(&gpu, &golden).unwrap();
        }
        let scores = ssim(&engine, &golden, &gpu, &dir.join(format!("{slug}.ssim")));
        assert_eq!(scores.len(), 90, "{name}: frame count");
        // The camera starts exactly on frame 9 (0.3 s): the editor's rule shows
        // it there, FFmpeg's gte(T,0.3) may not; the pictures agree otherwise.
        let tie = if name == "camera" { Some(9) } else { None };
        let (worst, at) = scores.iter().enumerate().filter(|(i, _)| Some(*i) != tie).map(|(i, v)| (*v, i)).fold((1.0, 0), |a, b| if b.0 < a.0 { b } else { a });
        let mean = scores.iter().sum::<f64>() / scores.len() as f64;
        report.push((name, worst, at, mean));
    }
    for (name, worst, at, mean) in &report {
        println!("{name}: SSIM mean {mean:.4}, worst {worst:.4} at frame {at}");
    }
    // FFmpeg resamples the camera three times and rounds its size to whole
    // pixels every frame; while it moves that alone costs about 0.03.
    assert!(report.iter().all(|r| r.1 > if r.0 == "camera" { 0.96 } else { 0.97 }), "{report:?} in {}", dir.display());
    if std::env::var_os("DOGSC_KEEP_TEST_OUTPUT").is_none() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Sources the GPU's decoder cannot take (ProRes, H.264 4:4:4, 10-bit HEVC)
/// are decoded in software and export like any other.
#[test]
fn sources_beyond_the_hardware_decoder_export() {
    let engine = MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-software-decode-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    for (name, codec) in [
        ("prores.mov", &["-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le"][..]),
        ("lossless444.mp4", &["-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p"][..]),
        ("hevc10.mp4", &["-c:v", "libx265", "-x265-params", "log-level=error", "-pix_fmt", "yuv420p10le"][..]),
    ] {
        let source = dir.join(name);
        let status = Command::new(&engine.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=1"])
            .args(codec)
            .arg(&source)
            .status()
            .unwrap();
        assert!(status.success(), "{name}");
        let mut p = Project::new("software", source.to_string_lossy(), 1.0, 640, 360, 30.0);
        p.canvas.padding = 0.0;
        p.canvas.corner_radius = 0.0;
        p.canvas.shadow = 0.0;
        p.cursor.visible = false;
        p.validate().unwrap();
        let out = dir.join(format!("{name}-export.mp4"));
        let options = ExportOptions { output_path: out.to_string_lossy().into_owned(), width: 640, height: 360, fps: 30, audio_only: false , quality: Default::default()};
        engine.export_project(&p, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap_or_else(|e| panic!("{name}: {e}"));
        let scores = ssim(&engine, &source, &out, &dir.join(format!("{name}.ssim")));
        assert_eq!(scores.len(), 30, "{name}: frame count");
        let worst = scores.iter().cloned().fold(1.0, f64::min);
        println!("{name}: SSIM worst {worst:.4}");
        assert!(worst > 0.97, "{name}: SSIM {worst}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// Any number of stickers (drawn in batches) and up to sixteen redactions at once.
#[test]
fn many_stickers_and_redactions_draw() {
    let engine = MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-many-stickers-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let (source, red) = (dir.join("black.mp4"), dir.join("red.png"));
    for (path, input) in [(&source, "color=black:s=640x360:r=30:d=1"), (&red, "color=red:s=40x40:d=1")] {
        let mut command = Command::new(&engine.ffmpeg);
        command.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", input]);
        if path == &red {
            command.args(["-frames:v", "1"]);
        } else {
            command.args(["-c:v", "libx264", "-pix_fmt", "yuv420p"]);
        }
        assert!(command.arg(path).status().unwrap().success());
    }
    let mut p = Project::new("many", source.to_string_lossy(), 1.0, 640, 360, 30.0);
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.visible = false;
    // Twenty stickers on a 5×4 grid in the top half's columns, sixteen black
    // redactions are drawn over the bottom strip (on black: no change, only
    // that they are accepted).
    let spot = |k: usize| (0.1 + 0.2 * (k % 5) as f64, 0.1 + 0.2 * (k / 5) as f64);
    p.stickers = (0..20)
        .map(|k| dogsc_core::Sticker {
            id: format!("s{k}"),
            start: 0.0,
            duration: 1.0,
            source_path: red.to_string_lossy().into_owned(),
            x: spot(k).0,
            y: spot(k).1,
            width: 0.04,
            rotation: 0.0,
            opacity: 1.0,
            animation: "none".into(),
            enter_duration: 0.0,
            exit_duration: 0.0,
            // Plain pictures: no card styling, nothing blurred behind.
            corner_radius: 0.0,
            shadow_opacity: 0.0,
            backdrop_blur: 0.0,
            layer: k as i32,
            ..Default::default()
        })
        .collect();
    p.redactions = (0..16)
        .map(|k| dogsc_core::Redaction {
            id: format!("r{k}"),
            start: 0.0,
            duration: 1.0,
            x: k as f64 / 16.0,
            y: 0.9,
            width: 0.05,
            height: 0.05,
            intensity: 1.0,
            style: if k % 2 == 0 { "blur" } else { "pixelate" }.into(),
            ..Default::default()
        })
        .collect();
    p.validate().unwrap();
    let still = dir.join("still.png");
    engine.render_project_frame(&p, 0.5, &still, 640, 360).unwrap();
    let decoder = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(&still).unwrap()));
    let mut reader = decoder.read_info().unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    reader.next_frame(&mut pixels).unwrap();
    for k in 0..20 {
        let (x, y) = spot(k);
        let i = (((y * 360.0) as usize) * 640 + (x * 640.0) as usize) * 4;
        assert!(pixels[i] > 200 && pixels[i + 1] < 60, "sticker {k} is drawn: {:?}", &pixels[i..i + 4]);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// The compact quality makes a clearly smaller file than the balanced one.
#[test]
fn compact_quality_is_smaller() {
    let engine = MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-quality-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("source.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=3", "-c:v", "libx264", "-qp", "1", "-pix_fmt", "yuv420p"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(status.success());
    let mut p = Project::new("quality", source.to_string_lossy(), 3.0, 1280, 720, 30.0);
    p.cursor.visible = false;
    p.validate().unwrap();
    let size = |quality: dogsc_media::ExportQuality| {
        let out = dir.join(format!("{quality:?}.mp4"));
        let options = ExportOptions { output_path: out.to_string_lossy().into_owned(), width: 1280, height: 720, fps: 30, audio_only: false, quality };
        engine.export_project(&p, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
        std::fs::metadata(&out).unwrap().len()
    };
    let (balanced, compact) = (size(dogsc_media::ExportQuality::Balanced), size(dogsc_media::ExportQuality::Compact));
    println!("balanced {balanced} bytes, compact {compact} bytes");
    assert!(compact * 10 < balanced * 8, "compact {compact} vs balanced {balanced}");
    let _ = std::fs::remove_dir_all(&dir);
}
#[test]
fn content_tail_exports_background_overlays_and_music_without_video() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg || engine.ffmpeg.parent().is_none_or(|d| d.as_os_str().is_empty()) {
        eprintln!("No bundled FFmpeg runtime; skipping content tail test");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-content-tail-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("video.mp4");
    let music = dir.join("music.wav");
    let image = dir.join("overlay.png");
    for (filter, path, args) in [
        ("color=red:s=640x360:r=30:d=1", &source, vec!["-c:v", "libx264", "-pix_fmt", "yuv420p"]),
        ("sine=frequency=440:duration=4", &music, vec!["-c:a", "pcm_s16le"]),
        ("color=blue:s=32x32,format=rgba", &image, vec!["-frames:v", "1"]),
    ] {
        let mut command = Command::new(&engine.ffmpeg);
        command.args(["-hide_banner","-loglevel","error","-y","-f","lavfi","-i",filter]);
        if path == &source { command.args(["-f","lavfi","-i","sine=frequency=220:duration=1","-shortest"]); }
        assert!(command.args(args).arg(path).status().unwrap().success());
    }
    let mut p = Project::new("tail", source.to_string_lossy(), 1.0, 640, 360, 30.0);
    p.canvas.background = "#00ff00".into();
    p.canvas.padding = 0.0; p.canvas.shadow = 0.0; p.cursor.visible = false;
    p.extra.insert("subtitles".into(), serde_json::json!([{"start":1.0,"duration":2.0,"text":"tail"}]));
    p.extra.insert("music".into(), serde_json::json!([{"sourcePath":music.to_string_lossy(),"start":0.0,"duration":4.0,"volume":1.0}]));
    p.stickers.push(dogsc_core::Sticker { start:1.0,duration:2.0,source_path:image.to_string_lossy().into_owned(),x:0.25,y:0.5,width:0.1,animation:"none".into(),enter_duration:0.0,exit_duration:0.0,corner_radius:0.0,shadow_opacity:0.0,backdrop_blur:0.0,..Default::default() });
    let manifest = dir.join("subtitles.json");
    std::fs::write(&manifest,serde_json::json!({"entries":[{"start":1.0,"end":3.0,"image":image.to_string_lossy(),"rect":[0.7,0.7,0.1,0.1]}]}).to_string()).unwrap();
    p.extra.insert("exportSubtitleTrack".into(),manifest.to_string_lossy().into_owned().into());
    p.set_playback_rate(&p.segments[0].id.clone(),2.0).unwrap();
    // The same overlays must survive a middle gap. The second clip resumes
    // at 3s, with its own audio, while the independent music continues.
    let mut last = p.segments[0].clone();
    last.id = "after-gap".into();
    last.extra.insert("start".into(), 3.0.into());
    p.segments.push(last);
    for content_only in [false,true] {
        if content_only { p.segments.clear(); }
        let out = dir.join(format!("tail-{content_only}.mp4"));
        engine.export_project(&p,&ExportOptions {output_path:out.to_string_lossy().into_owned(),width:640,height:360,fps:30,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();
        let info = engine.probe(&out).unwrap();
        assert!((info.duration-4.0).abs()<0.1,"full content duration: {}",info.duration);
        let pixels = Command::new(&engine.ffmpeg).args(["-hide_banner","-loglevel","error","-ss","2","-i"]).arg(&out).args(["-frames:v","1","-pix_fmt","rgb24","-f","rawvideo","-"]).output().unwrap();
        assert!(pixels.status.success());
        let rgb = |x:usize,y:usize| &pixels.stdout[(y*640+x)*3..(y*640+x)*3+3];
        let bg=rgb(320,180); assert!(bg[1]>200 && bg[0]<50 && bg[2]<50,"background {bg:?}");
        for (x,y) in [(160,180),(480,270)] { let v=rgb(x,y);assert!(v[2]>200 && v[0]<50,"tail overlay {x},{y}: {v:?}"); }
        if !content_only {
            let frame = Command::new(&engine.ffmpeg).args(["-v","error","-ss","3.2","-i"]).arg(&out)
                .args(["-frames:v","1","-vf","scale=1:1","-pix_fmt","rgb24","-f","rawvideo","-"]).output().unwrap();
            assert!(frame.status.success() && frame.stdout[0] > 180, "video must resume after gap");
            for (time, audible) in [("2",false),("3.1",true)] {
                let pcm = Command::new(&engine.ffmpeg).args(["-v","error","-ss",time,"-i"]).arg(&out)
                    .args(["-t","0.2","-vn","-ac","1","-ar","48000","-f","f32le","-"]).output().unwrap();
                assert!(pcm.status.success() && pcm.stdout.len() >= 38000);
                for (hz,expected) in [(220.0,audible),(440.0,true)] {
                    let (mut x,mut y) = (0.0,0.0);
                    for (i,b) in pcm.stdout.chunks_exact(4).enumerate() {
                        let sample = f32::from_le_bytes(b.try_into().unwrap()) as f64;
                        let angle = std::f64::consts::TAU * hz * i as f64 / 48000.0;
                        x += sample*angle.cos(); y += sample*angle.sin();
                    }
                    assert_eq!(x.hypot(y)>60.0,expected,"{hz} Hz at {time}");
                }
            }
        }
        let audio = Command::new(&engine.ffmpeg).args(["-hide_banner","-loglevel","error","-ss","3","-i"]).arg(&out).args(["-t","0.5","-vn","-ac","1","-ar","48000","-f","f32le","-"]).output().unwrap();
        assert!(audio.stdout.len()>80000,"music reaches tail");
        let peak=audio.stdout.chunks_exact(4).map(|b|f32::from_le_bytes(b.try_into().unwrap()).abs()).fold(0.0_f32,f32::max);
        assert!(peak>0.05,"tail music audible: {peak}");
    }
    println!("Content tail verified (with video and without video): {}",dir.display());
}
