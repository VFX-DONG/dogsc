use dogsc_core::Project;
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

fn ffmpeg(engine: &MediaEngine, args: &[&str], output: &Path) {
    let result = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(args)
        .arg(output)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
}
fn pixel(engine: &MediaEngine, path: &Path, time: f64, x: u32, y: u32) -> [u8; 3] {
    let result = Command::new(&engine.ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(path)
        .args([
            "-ss",
            &time.to_string(),
            "-frames:v",
            "1",
            "-vf",
            &format!("format=rgb24,crop=1:1:{x}:{y}"),
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    result.stdout[..3].try_into().unwrap()
}
fn tone(engine: &MediaEngine, path: &Path, time: f64, frequency: f64) -> f64 {
    let result = Command::new(&engine.ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(path)
        .args([
            "-ss",
            &time.to_string(),
            "-t",
            "0.2",
            "-vn",
            "-ac",
            "1",
            "-ar",
            "48000",
            "-f",
            "f32le",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(result.status.success());
    let samples = result
        .stdout
        .chunks_exact(4)
        .map(|v| f32::from_le_bytes(v.try_into().unwrap()) as f64)
        .collect::<Vec<_>>();
    let (mut real, mut imag) = (0.0, 0.0);
    for (i, value) in samples.iter().enumerate() {
        let angle = std::f64::consts::TAU * frequency * i as f64 / 48000.0;
        real += value * angle.cos();
        imag += value * angle.sin();
    }
    real.hypot(imag) / samples.len() as f64
}
fn render(engine: &MediaEngine, p: &Project, path: &Path) {
    engine
        .export_project(
            p,
            &ExportOptions {
                output_path: path.to_string_lossy().into(),
                width: 320,
                height: 180,
                fps: 30,
                audio_only: false, quality: Default::default(),
            },
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
}

#[test]
fn append_split_reorder_keeps_each_sources_video_audio_camera_and_silence() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "dogsc-multisource-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let a = dir.join("landscape.mp4");
    let b = dir.join("portrait.mp4");
    let cam = dir.join("camera.mp4");
    let mic = dir.join("microphone.wav");
    ffmpeg(
        &engine,
        &[
            "-f",
            "lavfi",
            "-i",
            "color=red:s=320x180:r=30",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=44100",
            "-t",
            "2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
        ],
        &a,
    );
    ffmpeg(
        &engine,
        &[
            "-f",
            "lavfi",
            "-i",
            "color=blue:s=160x240:r=24",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=660:sample_rate=48000",
            "-t",
            "2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
        ],
        &b,
    );
    ffmpeg(
        &engine,
        &[
            "-f",
            "lavfi",
            "-i",
            "color=lime:s=96x64:r=25",
            "-t",
            "2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ],
        &cam,
    );
    ffmpeg(
        &engine,
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=880:sample_rate=48000",
            "-t",
            "2",
            "-c:a",
            "pcm_s16le",
        ],
        &mic,
    );
    let before_a = std::fs::read(&a).unwrap();
    let before_b = std::fs::read(&b).unwrap();
    let mut first = Project::new("first", a.to_string_lossy(), 2.0, 320, 180, 30.0);
    first.canvas.padding = 0.0;
    first.canvas.corner_radius = 0.0;
    first.canvas.shadow = 0.0;
    // This fixture tests track alignment; the dedicated placement regression
    // verifies that uncovered source area shows a non-black canvas background.
    first.canvas.background = "#000000".into();
    first.camera.enabled = true;
    first.camera.source_path = cam.to_string_lossy().into();
    first.camera.x = 0.85;
    first.camera.y = 0.8;
    first.camera.size = 0.2;
    first.camera.mirrored = false;
    first.audio.microphone_path = mic.to_string_lossy().into();
    let second = Project::new("second", b.to_string_lossy(), 2.0, 160, 240, 24.0);
    let mut p = first.append_recording(&second).unwrap();
    assert_eq!(p.sources.len(), 2);
    assert_eq!(std::fs::read(&a).unwrap(), before_a);
    assert_eq!(std::fs::read(&b).unwrap(), before_b);
    p.split_at(1.0).unwrap();
    let last = p.segments[2].id.clone();
    p.reorder_segment(&last, 0).unwrap();
    let last = p.segments[2].id.clone();
    p.set_playback_rate(&last, 2.0).unwrap();
    assert!((p.output_duration() - 3.5).abs() < 1e-8);
    let output = dir.join("joined.mp4");
    render(&engine, &p, &output);
    let info = engine.probe(&output).unwrap();
    assert!((info.duration - 3.5).abs() < 0.1);
    assert_eq!((info.width, info.height), (320, 180));
    assert!((info.fps - 30.0).abs() < 0.01);
    let blue = pixel(&engine, &output, 0.5, 160, 90);
    assert!(blue[2] > 220 && blue[0] < 25, "{blue:?}");
    let letterbox = pixel(&engine, &output, 0.5, 20, 90);
    assert!(letterbox.iter().all(|v| *v < 20), "{letterbox:?}");
    let red = pixel(&engine, &output, 2.5, 160, 90);
    assert!(red[0] > 220 && red[2] < 25, "{red:?}");
    let absent = pixel(&engine, &output, 0.5, 272, 144);
    assert!(
        absent.iter().all(|v| *v < 20),
        "camera must be absent in second asset: {absent:?}"
    );
    let present = pixel(&engine, &output, 2.5, 272, 144);
    assert!(
        present[1] > 220 && present[0] < 25,
        "camera must follow original asset: {present:?}"
    );
    assert!(tone(&engine, &output, 0.4, 660.0) > 0.03);
    assert!(
        tone(&engine, &output, 0.4, 880.0) < 0.002,
        "absent microphone must be silent"
    );
    assert!(tone(&engine, &output, 2.3, 440.0) > 0.03);
    assert!(
        tone(&engine, &output, 2.3, 880.0) > 0.03,
        "microphone must follow original asset"
    );
    for time in [0.5, 2.5, 3.2] {
        let frame = dir.join(format!("frame-{time}.png"));
        engine
            .render_project_frame(&p, time, &frame, 320, 180)
            .unwrap();
        for (x, y) in [(160, 90), (272, 144), (20, 90)] {
            let png = pixel(&engine, &frame, 0.0, x, y);
            let encoded = pixel(&engine, &output, time, x, y);
            assert!(
                png.iter().zip(encoded).all(|(a, b)| a.abs_diff(b) < 15),
                "PNG/export mismatch at {time}: {png:?} vs {encoded:?}"
            );
        }
    }
    // A second camera has its own path and clock, but uses the global layout.
    let cam2 = dir.join("camera-second.mp4");
    ffmpeg(
        &engine,
        &[
            "-f",
            "lavfi",
            "-i",
            "color=yellow:s=64x96:r=24",
            "-t",
            "2",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ],
        &cam2,
    );
    p.sources[1].camera.source_path = cam2.to_string_lossy().into();
    p.sources[1].camera.start_offset = 0.6;
    p.sources[1].camera.source_start_time = 0.2;
    p.sources[1].camera.time_scale = 0.5;
    p.sources[1].camera.active_ranges = Some(vec![dogsc_core::TimeRange {
        start: 0.8,
        end: 1.5,
    }]);
    p.sources[1].audio.microphone_path = mic.to_string_lossy().into();
    p.sources[1].audio.microphone_offset = 0.6;
    let separate = dir.join("separate-tracks.mp4");
    render(&engine, &p, &separate);
    for time in [0.3, 1.7] {
        let hidden = pixel(&engine, &separate, time, 272, 144);
        assert!(
            hidden.iter().all(|v| *v < 20),
            "second camera visibility at {time}: {hidden:?}"
        );
    }
    let yellow = pixel(&engine, &separate, 1.0, 272, 144);
    assert!(
        yellow[0] > 220 && yellow[1] > 220 && yellow[2] < 25,
        "second source camera: {yellow:?}"
    );
    assert!(tone(&engine, &separate, 0.2, 880.0) < 0.002);
    assert!(tone(&engine, &separate, 1.0, 880.0) > 0.03);
    let restored = pixel(&engine, &separate, 2.5, 272, 144);
    assert!(
        restored[1] > 220 && restored[0] < 25,
        "first camera restored: {restored:?}"
    );
    p.sources[1].camera.source_path.clear();
    // A valid microphone file entirely outside this source interval is silence too.
    p.sources[1].audio.microphone_offset = 10.0;
    // Removing a secondary screen's audio must create silence, not move the next audio earlier.
    let silent = dir.join("silent.mp4");
    ffmpeg(
        &engine,
        &["-i", b.to_str().unwrap(), "-an", "-c:v", "copy"],
        &silent,
    );
    p.sources[1].source_path = silent.to_string_lossy().into();
    let silent_out = dir.join("silent-join.mp4");
    render(&engine, &p, &silent_out);
    assert!(tone(&engine, &silent_out, 0.4, 440.0) < 0.001);
    assert!(tone(&engine, &silent_out, 0.4, 660.0) < 0.001);
    assert!(tone(&engine, &silent_out, 0.4, 880.0) < 0.001);
    assert!(tone(&engine, &silent_out, 2.3, 440.0) > 0.03);
    let error = engine
        .export_project(
            &p,
            &ExportOptions {
                output_path: silent.to_string_lossy().into(),
                width: 320,
                height: 180,
                fps: 30,
                audio_only: false, quality: Default::default(),
            },
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap_err();
    assert!(error.contains("overwrite"));
    assert_eq!(std::fs::read(&a).unwrap(), before_a);
    assert_eq!(std::fs::read(&b).unwrap(), before_b);
    if std::env::var_os("DOGSC_KEEP_TEST_OUTPUT").is_some() {
        eprintln!("Multi-source evidence: {}", dir.display());
    } else {
        std::fs::remove_dir_all(dir).unwrap();
    }
}
