use dogsc_core::Project;
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

fn ffmpeg(engine: &MediaEngine, args: &[&str], output: &std::path::Path) {
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(args)
        .arg(output)
        .status()
        .unwrap();
    assert!(status.success(), "ffmpeg {args:?}");
}

/// A silent video plus a music clip and a subtitle image sequence: the export
/// must contain audible audio and the subtitle pixels in the right time range.
#[test]
fn exports_music_track_and_subtitle_sequence() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("FFmpeg unavailable; skipping media integration test");
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "dogsc-music-subs-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("silent.mp4");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "color=c=black:size=320x180:rate=30", "-t", "3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-an"], &source);
    let song = dir.join("song.m4a");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000", "-t", "5", "-c:a", "aac"], &song);
    // Subtitle frames: transparent, then a white block for 1s..2s, then transparent.
    let blank = dir.join("blank.png");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "color=c=black@0.0:size=320x180,format=rgba", "-frames:v", "1"], &blank);
    let white = dir.join("white.png");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "color=c=white:size=320x180,format=rgba", "-frames:v", "1"], &white);
    let list = dir.join("subtitles.ffconcat");
    let path = |p: &std::path::Path| p.to_string_lossy().replace('\\', "/");
    std::fs::write(
        &list,
        format!(
            "ffconcat version 1.0\nfile '{b}'\nduration 1\nfile '{w}'\nduration 1\nfile '{b}'\nduration 1\nfile '{b}'\n",
            b = path(&blank),
            w = path(&white)
        ),
    )
    .unwrap();
    let info = engine.probe(&source).unwrap();
    assert!(!info.has_audio);
    let mut project = Project::new("music", source.to_string_lossy(), info.duration, info.width, info.height, info.fps);
    project.canvas.padding = 0.0;
    project.extra.insert(
        "music".into(),
        serde_json::json!([{ "sourcePath": song.to_string_lossy(), "start": 0.5, "duration": 2.0, "sourceStart": 1.0, "volume": 1.0, "fadeIn": 0.2, "fadeOut": 0.2 }]),
    );
    project.extra.insert("exportSubtitleTrack".into(), serde_json::json!(list.to_string_lossy()));
    let output = dir.join("out.mp4");
    let options = ExportOptions { output_path: output.to_string_lossy().into_owned(), width: 320, height: 180, fps: 30, audio_only: false };
    engine.export_project(&project, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
    let exported = engine.probe(&output).unwrap();
    assert!(exported.has_audio, "music adds an audio track to a silent video");
    assert!((exported.duration - 3.0).abs() < 0.2, "duration {}", exported.duration);
    let wave = engine.waveform(&output, 30).unwrap();
    assert!(wave[2] < 0.01, "silent before the music starts: {wave:?}");
    assert!(wave[15] > 0.05, "music audible mid-clip: {wave:?}");
    // Subtitle frames: bright at 1.5s, dark at 0.5s and 2.5s.
    let brightness = |time: f64| {
        let frame = dir.join(format!("f{time}.png"));
        engine.thumbnail(&output, time, &frame, 32).unwrap();
        let out = Command::new(&engine.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-i"])
            .arg(&frame)
            .args(["-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"])
            .output()
            .unwrap();
        out.stdout[0]
    };
    assert!(brightness(1.5) > 200, "subtitle visible at 1.5s");
    assert!(brightness(0.5) < 40, "no subtitle at 0.5s");
    assert!(brightness(2.5) < 40, "no subtitle at 2.5s");
    // Audio-only export with only music still works.
    let mut audio = options.clone();
    audio.audio_only = true;
    audio.output_path = dir.join("out.m4a").to_string_lossy().into_owned();
    engine.export_project(&project, &audio, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
    assert!(engine.probe(&audio.output_path).unwrap().has_audio);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Downloaded `.m4s` audio (fragmented MP4) rewraps into a playable `.m4a`.
#[test]
fn remuxes_fragmented_m4s_audio() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-m4s-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let segment = dir.join("30280.m4s");
    ffmpeg(&engine, &["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:a", "aac", "-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof"], &segment);
    let output = dir.join("song.m4a");
    engine.remux(&segment, &output).unwrap();
    let info = engine.probe(&output).unwrap();
    assert!(info.has_audio);
    assert_eq!(info.width, 0);
    assert!((info.duration - 2.0).abs() < 0.2, "duration {}", info.duration);
    assert!(engine.remux(dir.join("missing.m4s"), dir.join("x.m4a")).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}
