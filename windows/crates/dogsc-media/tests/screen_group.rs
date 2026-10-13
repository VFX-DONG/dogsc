use dogsc_core::{layout_screens, CapturedScreen, Project, Segment};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

fn ffmpeg(engine: &MediaEngine, args: &[&str], output: &Path) {
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(args)
        .arg(output)
        .status()
        .unwrap();
    assert!(status.success(), "ffmpeg {args:?}");
}

/// Average RGB of a region of the frame at `time`.
fn color(engine: &MediaEngine, video: &Path, time: f64, crop: &str) -> [u8; 3] {
    let out = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-ss", &time.to_string(), "-i"])
        .arg(video)
        .args(["-frames:v", "1", "-vf", &format!("crop={crop},scale=1:1,format=rgb24"), "-f", "rawvideo", "-"])
        .output()
        .unwrap();
    [out.stdout[0], out.stdout[1], out.stdout[2]]
}

/// Two displays of different resolution recorded together export side by side,
/// each scaled from its own file, with the audio of the first.
#[test]
fn screen_group_exports_displays_side_by_side() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("FFmpeg unavailable; skipping media integration test");
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "dogsc-screen-group-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let left = dir.join("left.mp4");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "color=c=red:size=640x360:rate=30", "-f", "lavfi", "-i", "sine=frequency=500:sample_rate=48000", "-t", "4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"], &left);
    let right = dir.join("right.mp4");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "color=c=blue:size=320x180:rate=30", "-t", "4", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"], &right);
    let (tiles, width, height) = layout_screens(
        &[
            CapturedScreen { name: "main".into(), source_path: String::new(), desktop: (0, 0, 640, 360), width: 640, height: 360 },
            CapturedScreen { name: "side".into(), source_path: right.to_string_lossy().into_owned(), desktop: (640, 0, 320, 180), width: 320, height: 180 },
        ],
        0.0,
    );
    assert_eq!((width, height), (1280, 360));
    let info = engine.probe(&left).unwrap();
    let mut project = Project::new("group", left.to_string_lossy(), info.duration, width, height, info.fps);
    project.screens = tiles;
    project.canvas.padding = 0.0;
    // A normal segment and a sped-up one: both keep the displays together.
    let mut fast = Segment::new(2.0, 2.0);
    fast.playback_rate = 2.0;
    project.segments = vec![Segment::new(0.0, 2.0), fast];
    project.validate().unwrap();
    let output = dir.join("out.mp4");
    let options = ExportOptions { output_path: output.to_string_lossy().into_owned(), width: 1280, height: 360, fps: 30, audio_only: false , quality: Default::default()};
    engine.export_project(&project, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
    let exported = engine.probe(&output).unwrap();
    assert_eq!((exported.width, exported.height), (1280, 360));
    assert!((exported.duration - 3.0).abs() < 0.2, "duration {}", exported.duration);
    assert!(exported.has_audio, "the first display carries the audio");
    for time in [0.5, 2.5] {
        let l = color(&engine, &output, time, "560:300:40:30");
        let r = color(&engine, &output, time, "560:300:680:30");
        assert!(l[0] > 200 && l[2] < 60, "left half red at {time}: {l:?}");
        assert!(r[2] > 200 && r[0] < 60, "right half blue at {time}: {r:?}");
    }
    // Thumbnails show both displays.
    let thumb = dir.join("thumb.png");
    engine.group_thumbnail(&left, &project.screens, (width, height), 1.0, &thumb, 480).unwrap();
    let thumb_info = engine.probe(&thumb).unwrap();
    assert_eq!((thumb_info.width, thumb_info.height), (480, 136));
    let l = color(&engine, &thumb, 0.0, "200:100:20:18");
    let r = color(&engine, &thumb, 0.0, "200:100:260:18");
    assert!(l[0] > 200 && r[2] > 200, "thumbnail halves {l:?} {r:?}");
    // Opening the group as a package keeps the second display.
    let package = dir.join("Group.dogscproject");
    dogsc_core::save_project_package(&project, &package).unwrap();
    let loaded = dogsc_core::load_project_package(&package, |_| panic!()).unwrap();
    assert!(Path::new(&loaded.project.screens[1].source_path).is_file());
    let _ = std::fs::remove_dir_all(&dir);
}
