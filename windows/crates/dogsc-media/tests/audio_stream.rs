//! The preview's sound from the middle of the timeline is the same stretch of
//! the sound from its start: clips cut there, a sped-up clip, a cut back in
//! time, music fading in and out. Runs only with FFmpeg (DOGSC_FFMPEG).
use dogsc_core::{Project, Segment};
use dogsc_media::{audio_stream::{AudioMix, RATE}, MediaEngine};
use std::{
    io::Read,
    path::Path,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

fn make(engine: &MediaEngine, args: &[&str], path: &Path) {
    let status = Command::new(&engine.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).arg(path).status().unwrap();
    assert!(status.success());
}

fn samples(engine: &MediaEngine, mix: &mut AudioMix, p: &Project, from: f64, scratch: &Path) -> Vec<f32> {
    let mut child = mix.spawn(engine, p, from, scratch).unwrap().expect("sound");
    let mut bytes = Vec::new();
    child.stdout.take().unwrap().read_to_end(&mut bytes).unwrap();
    assert!(child.wait().unwrap().success());
    bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()
}

#[test]
fn sound_from_the_middle_matches_the_sound_from_the_start() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("No FFmpeg; skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-audio-stream-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    // A video whose sound is a rising chirp (every moment sounds different),
    // and a music file.
    let (video, music) = (dir.join("chirp.mp4"), dir.join("music.m4a"));
    make(&engine, &["-f", "lavfi", "-i", "color=gray:s=160x90:r=30:d=6", "-f", "lavfi", "-i", "aevalsrc=0.4*sin(2*PI*(200+150*t)*t):s=48000:d=6", "-c:v", "libx264", "-c:a", "aac", "-b:a", "256k", "-shortest"], &video);
    make(&engine, &["-f", "lavfi", "-i", "sine=f=660:r=48000:d=5", "-c:a", "aac", "-b:a", "256k"], &music);
    let mut p = Project::new("sound", video.to_string_lossy(), 6.0, 160, 90, 30.0);
    let mut fast = Segment::new(3.0, 1.2);
    fast.playback_rate = 1.5;
    p.segments = vec![Segment::new(0.5, 1.0), fast, Segment::new(2.0, 1.0)];
    p.extra.insert(
        "music".into(),
        serde_json::json!([{ "sourcePath": music.to_string_lossy(), "start": 0.6, "duration": 2.0, "sourceStart": 0.5, "volume": 0.5, "fadeIn": 0.6, "fadeOut": 0.5 }]),
    );
    p.validate().unwrap();
    let total = p.output_duration();

    let mut mix = AudioMix::default();
    let whole = samples(&engine, &mut mix, &p, 0.0, &dir);
    let frames = |s: &[f32]| s.len() / 2;
    assert!((frames(&whole) as f64 - total * RATE as f64).abs() < 2048.0, "whole: {} frames for {total} s", frames(&whole));
    let mut report = vec![];
    // In the first clip while the music fades in; in the fast clip; in the
    // last clip (after a cut back in time) while the music fades out.
    const SPAN: usize = 14_400; // 0.3 s, after skipping 20 ms of decoder settling
    for from in [0.8, 1.4, 2.0] {
        let part = samples(&engine, &mut mix, &p, from, &dir);
        let offset = (from * RATE as f64).round() as usize + 960;
        assert!((frames(&part) as f64 - (total - from) * RATE as f64).abs() < 2048.0, "from {from}: {} frames", frames(&part));
        // The same sound at most a hair apart: the best alignment within
        // ±25 ms, and how alike the two are there (1 = identical).
        let a = |lag: i64, i: usize| whole[(((offset + i) as i64 + lag) as usize) * 2];
        let b = |i: usize| part[(960 + i) * 2];
        let (best, lag) = (-1200i64..=1200)
            .map(|lag| ((0..SPAN).step_by(2).map(|i| a(lag, i) * b(i)).sum::<f32>(), lag))
            .fold((f32::MIN, 0), |x, y| if y.0 > x.0 { y } else { x });
        let norm = |f: &dyn Fn(usize) -> f32| (0..SPAN).step_by(2).map(|i| f(i) * f(i)).sum::<f32>().sqrt();
        let likeness = best / (norm(&|i| a(lag, i)) * norm(&b));
        report.push(format!("from {from}: {lag} samples apart, likeness {likeness:.4}"));
        // A sped-up clip restarts its time stretching: up to 2 ms apart.
        assert!(lag.abs() <= 96 && likeness > 0.95, "{report:?}");
    }
    println!("{}", report.join("\n"));
    let _ = std::fs::remove_dir_all(&dir);
}
