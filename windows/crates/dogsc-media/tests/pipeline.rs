use dogsc_core::{Project, Segment, Zoom};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

#[test]
fn renders_real_edited_timeline_and_preserves_output_on_cancel() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("FFmpeg unavailable; skipping media integration test");
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "dogsc-media-test-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("source.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=size=640x360:rate=30",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=48000",
            "-t",
            "3",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
        ])
        .arg(&source)
        .status()
        .unwrap();
    assert!(status.success());
    let info = engine.probe(&source).unwrap();
    assert!(info.has_audio);
    let mut project = Project::new(
        "test",
        source.to_string_lossy(),
        info.duration,
        info.width,
        info.height,
        info.fps,
    );
    let mut fast = Segment::new(1.0, 1.2);
    fast.playback_rate = 2.0;
    project.segments = vec![fast, Segment::new(0.0, 0.8)];
    project.zooms.push(Zoom::new(0.1, 1.0, 2.0, 0.7, 0.3));
    project.canvas.padding = 24.0;
    let output = dir.join("edited.mp4");
    let options = ExportOptions {
        output_path: output.to_string_lossy().into_owned(),
        width: 640,
        height: 360,
        fps: 30,
        audio_only: false, quality: Default::default(),
    };
    engine
        .export_project(&project, &options, Arc::new(AtomicBool::new(false)), |_| {})
        .unwrap();
    let exported = engine.probe(&output).unwrap();
    assert!(
        (exported.duration - 1.4).abs() < 0.15,
        "duration {}",
        exported.duration
    );
    assert_eq!((exported.width, exported.height), (640, 360));
    assert!(exported.has_audio);
    let wave = engine.waveform(&output, 64).unwrap();
    assert_eq!(wave.len(), 64);
    assert!(wave.iter().any(|v| *v > 0.01));
    engine
        .thumbnail(&output, 0.5, dir.join("thumb.png"), 320)
        .unwrap();
    assert!(dir.join("thumb.png").metadata().unwrap().len() > 100);
    let mut audio = options.clone();
    audio.audio_only = true;
    audio.output_path = dir.join("edited.m4a").to_string_lossy().into_owned();
    engine
        .export_project(&project, &audio, Arc::new(AtomicBool::new(false)), |_| {})
        .unwrap();
    assert!(engine.probe(&audio.output_path).unwrap().has_audio);
    // All authored layers must be consumed by the real encoder, including 3D/intro.
    project.pointer_events = vec![
        dogsc_core::PointerEvent {
            time: 0.0,
            x: 0.2,
            y: 0.3,
            kind: "move".into(),
            extra: Default::default(),
        },
        dogsc_core::PointerEvent {
            time: 1.15,
            x: 0.7,
            y: 0.5,
            kind: "leftClick".into(),
            extra: Default::default(),
        },
    ];
    project.camera.enabled = true;
    project.camera.source_path = source.to_string_lossy().into_owned();
    project.audio.microphone_path = source.to_string_lossy().into_owned();
    project.stickers.push(dogsc_core::Sticker {
        source_path: dir.join("thumb.png").to_string_lossy().into_owned(),
        duration: 1.4,
        ..Default::default()
    });
    project.redactions.push(dogsc_core::Redaction {
        duration: 1.4,
        ..Default::default()
    });
    project.screen_motions.push(dogsc_core::ScreenMotion {
        rotation_x: 12.0,
        rotation_y: -18.0,
        duration: 0.8,
        ..Default::default()
    });
    project.intro.enabled = true;
    project.intro.preset = "light3D".into();
    project.canvas.crop.x = 0.1;
    project.canvas.crop.width = 0.8;
    project.canvas.frame_style = "browserDark".into();
    project.canvas.border_width = 2.0;
    project.canvas.background = "linear-gradient(135deg, #3344AA, #EE5577)".into();
    project.camera_motions.push(dogsc_core::CameraMotion {
        start: 0.1,
        duration: 0.8,
        x: 0.75,
        y: 0.65,
        size: 0.3,
        opacity: 0.8,
        ..Default::default()
    });
    project.screen_motions[0].focus_effect = Some(dogsc_core::FocusEffect::default());
    let mut layered = options.clone();
    layered.output_path = dir.join("layered.mp4").to_string_lossy().into_owned();
    engine
        .export_project(&project, &layered, Arc::new(AtomicBool::new(false)), |_| {})
        .unwrap();
    assert!((engine.probe(&layered.output_path).unwrap().duration - 1.4).abs() < 0.15);
    let background_pixel = Command::new(&engine.ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            "0.1",
            "-i",
            &layered.output_path,
            "-frames:v",
            "1",
            "-vf",
            "crop=2:2:0:0",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(background_pixel.status.success());
    assert!(
        background_pixel.stdout.iter().any(|v| *v > 60),
        "gradient background is black"
    );
    engine
        .thumbnail(&layered.output_path, 0.6, dir.join("layered.png"), 640)
        .unwrap();
    let frame = dir.join("composed-frame.png");
    engine
        .render_project_frame(&project, 0.6, &frame, 640, 360)
        .unwrap();
    let decode = |path: &std::path::Path| {
        Command::new(&engine.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-i"])
            .arg(path)
            .args([
                "-frames:v",
                "1",
                "-pix_fmt",
                "rgb24",
                "-f",
                "rawvideo",
                "pipe:1",
            ])
            .output()
            .unwrap()
            .stdout
    };
    let encoded_frame = decode(&dir.join("layered.png"));
    let composed_frame = decode(&frame);
    assert_eq!(encoded_frame.len(), 640 * 360 * 3);
    assert_eq!(encoded_frame.len(), composed_frame.len());
    let error = encoded_frame
        .iter()
        .zip(&composed_frame)
        .map(|(a, b)| (*a as f64 - *b as f64).abs())
        .sum::<f64>()
        / encoded_frame.len() as f64;
    assert!(error < 8.0, "preview/export pixel difference: {error}");
    let black = dir.join("black.mp4");
    assert!(Command::new(&engine.ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=640x360:r=30:d=0.5",
            "-c:v",
            "libx264"
        ])
        .arg(&black)
        .status()
        .unwrap()
        .success());
    let mut cursor = Project::new("cursor", black.to_string_lossy(), 0.5, 640, 360, 30.0);
    cursor.cursor.size = 72.0;
    cursor.canvas.padding = 0.0;
    cursor.canvas.corner_radius = 0.0;
    cursor.canvas.shadow = 0.0;
    cursor.pointer_events.push(dogsc_core::PointerEvent {
        time: 0.0,
        x: 0.5,
        y: 0.5,
        kind: "move".into(),
        extra: Default::default(),
    });
    let mut cursor_options = options.clone();
    cursor_options.output_path = dir.join("cursor.mp4").to_string_lossy().into_owned();
    engine
        .export_project(
            &cursor,
            &cursor_options,
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
    let pixels = Command::new(&engine.ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            "0.2",
            "-i",
            &cursor_options.output_path,
            "-frames:v",
            "1",
            "-vf",
            "crop=40:40:315:175",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(
        pixels
            .stdout
            .chunks_exact(3)
            .filter(|rgb| rgb.iter().all(|v| *v > 200))
            .count()
            > 40,
        "cursor pixels missing"
    );
    let original = std::fs::read(&output).unwrap();
    assert!(engine
        .export_project(&project, &options, Arc::new(AtomicBool::new(true)), |_| {})
        .unwrap_err()
        .contains("cancelled"));
    assert_eq!(std::fs::read(&output).unwrap(), original);
    if std::env::var_os("DOGSC_KEEP_TEST_OUTPUT").is_some() {
        println!("Test artifacts: {}", dir.display());
    } else {
        std::fs::remove_dir_all(dir).unwrap();
    }
}
