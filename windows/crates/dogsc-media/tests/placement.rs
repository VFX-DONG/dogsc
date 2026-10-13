use dogsc_core::{FocusEffect, Project, Redaction, ScreenMotion, SegmentPlacement, Zoom};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

fn ffmpeg(engine: &MediaEngine, args: &[&str], output: &Path) {
    let out = Command::new(&engine.ffmpeg)
        .args(["-v", "error", "-y"])
        .args(args)
        .arg(output)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}
fn pixel(engine: &MediaEngine, file: &Path, time: f64, x: u32, y: u32) -> [u8; 3] {
    let out = Command::new(&engine.ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(file)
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
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    out.stdout[..3].try_into().unwrap()
}
fn near(pixel: [u8; 3], expected: [u8; 3]) {
    assert!(
        pixel.iter().zip(expected).all(|(a, b)| a.abs_diff(b) < 18),
        "{pixel:?} != {expected:?}"
    );
}
fn export(engine: &MediaEngine, p: &Project, path: &Path) {
    engine
        .export_project(
            p,
            &ExportOptions {
                output_path: path.to_string_lossy().into(),
                width: 320,
                height: 180,
                fps: 12,
                audio_only: false, quality: Default::default(),
            },
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
}

#[test]
fn different_source_sizes_fit_or_keep_pixels_without_black_padding_through_effects() {
    let engine = MediaEngine::default();
    assert!(
        engine.capabilities().ffmpeg,
        "This regression requires actual FFmpeg"
    );
    let dir = std::env::temp_dir().join(format!(
        "dogsc-placement-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let tall = dir.join("tall.mp4");
    let small = dir.join("small.mp4");
    let large = dir.join("large.mp4");
    for (path, filter) in [
        (&tall, "color=blue:s=160x240:r=12"),
        (&small, "color=red:s=80x60:r=12"),
        (
            &large,
            "color=blue:s=640x360:r=12,drawbox=x=320:y=0:w=320:h=360:color=red:t=fill",
        ),
    ] {
        ffmpeg(
            &engine,
            &[
                "-f", "lavfi", "-i", filter, "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            ],
            path,
        );
    }
    let mut p = Project::new("canvas", tall.to_string_lossy(), 1.0, 320, 180, 12.0);
    p.segments.clear();
    p = p
        .append_recording(&Project::new(
            "portrait",
            tall.to_string_lossy(),
            1.0,
            160,
            240,
            12.0,
        ))
        .unwrap();
    let mut original = p.segments[0].clone();
    original.id = dogsc_core::new_id();
    original.placement = Some(SegmentPlacement {
        mode: "original".into(),
        ..Default::default()
    });
    p.segments.push(original);
    p = p
        .append_recording(&Project::new(
            "small",
            small.to_string_lossy(),
            1.0,
            80,
            60,
            12.0,
        ))
        .unwrap();
    p.segments[2].placement = Some(SegmentPlacement {
        mode: "original".into(),
        position_x: 0.0,
        position_y: 1.0,
        ..Default::default()
    });
    p = p
        .append_recording(&Project::new(
            "large",
            large.to_string_lossy(),
            1.0,
            640,
            360,
            12.0,
        ))
        .unwrap();
    p.segments[3].placement = Some(SegmentPlacement {
        mode: "original".into(),
        position_x: 1.0,
        ..Default::default()
    });
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.canvas.background = "#20c080".into();
    p.cursor.visible = false;
    let out = dir.join("placement.mp4");
    export(&engine, &p, &out);
    let bg = [32, 192, 128];
    for (time, x, y, color) in [
        (0.4, 90, 90, bg),
        (0.4, 110, 90, [0, 0, 255]),
        (1.4, 70, 90, bg),
        (1.4, 90, 90, [0, 0, 255]),
        (2.4, 20, 130, [255, 0, 0]),
        (2.4, 90, 130, bg),
        (2.4, 20, 110, bg),
        (3.4, 10, 90, [255, 0, 0]),
        (3.4, 310, 90, [255, 0, 0]),
    ] {
        near(pixel(&engine, &out, time, x, y), color);
    }
    assert_eq!(
        (
            engine.probe(&tall).unwrap().width,
            engine.probe(&tall).unwrap().height
        ),
        (160, 240)
    );
    assert!((engine.probe(&out).unwrap().duration - 4.0).abs() < 0.1);
    // Exercise concat + zoompan + corner mask + focus + redaction + 3D alpha.
    p.segments.truncate(1);
    p.segments[0].placement = Some(SegmentPlacement {
        mode: "original".into(),
        scale: 0.5,
        ..Default::default()
    });
    p.canvas.corner_radius = 48.0;
    let mut zoom = Zoom::new(0.0, 1.0, 1.25, 0.5, 0.5);
    zoom.transition = 0.0;
    zoom.focus_effect = Some(FocusEffect {
        blur: 0.25,
        dimming: 0.2,
        ..Default::default()
    });
    p.zooms = vec![zoom];
    p.screen_motions = vec![ScreenMotion {
        start: 0.0,
        duration: 1.0,
        transition: 0.0,
        return_duration: 0.0,
        rotation_y: 10.0,
        rotation_z: 5.0,
        ..Default::default()
    }];
    p.redactions = vec![Redaction {
        start: 0.0,
        duration: 1.0,
        x: 0.0,
        y: 0.0,
        width: 0.15,
        height: 1.0,
        ..Default::default()
    }];
    let layered = dir.join("layered.mp4");
    export(&engine, &p, &layered);
    let frame = dir.join("layered.png");
    engine
        .render_project_frame(&p, 0.5, &frame, 320, 180)
        .unwrap();
    // The focus effect darkens the whole canvas outside its clear region
    // (macOS): the background, never black padding.
    let dimmed = bg.map(|v| (v as f64 * 0.8).round() as u8);
    for (x, y) in [(10, 10), (20, 90), (300, 90), (160, 5)] {
        near(pixel(&engine, &layered, 0.5, x, y), dimmed);
        near(pixel(&engine, &frame, 0.0, x, y), dimmed);
    }
    let center = pixel(&engine, &layered, 0.5, 160, 90);
    assert!(
        center[2] > 150 && center[0] < 40,
        "source remains visible: {center:?}"
    );
    near(pixel(&engine, &frame, 0.0, 160, 90), center);
    if std::env::var_os("DOGSC_KEEP_TEST_OUTPUT").is_some() {
        eprintln!("Placement evidence: {}", dir.display());
    } else {
        std::fs::remove_dir_all(dir).unwrap();
    }
}
