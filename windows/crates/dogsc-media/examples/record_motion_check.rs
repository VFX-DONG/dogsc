//! Opt-in live check: records the first display for a few seconds exactly like
//! the app (no preview client) and reports how many capture updates arrived.
//! Usage: cargo run --release --example record_motion_check -- --record [fps] [seconds] [output]
use dogsc_media::{MediaEngine, MonitorOptions, RecordingOptions};
use std::{
    thread,
    time::{Duration, Instant},
};

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|v| v == "--record") {
        return Err("Pass --record for the live hardware test".into());
    }
    let fps: u32 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(30);
    let seconds: u64 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(6);
    let output = args
        .get(4)
        .cloned()
        .unwrap_or_else(|| std::env::temp_dir().join(format!("dogsc-motion-{}.mp4", dogsc_core::new_id())).to_string_lossy().into_owned());
    let mut media = MediaEngine::default();
    let display = media
        .list_sources()?
        .into_iter()
        .find(|s| s.kind == "display")
        .ok_or("No display")?;
    println!("DISPLAY {}x{} at ({}, {})", display.width, display.height, display.x, display.y);
    let monitor = media.start_monitor(MonitorOptions {
        source_id: display.id.clone(),
        source_kind: "display".into(),
        region: None,
        fps,
    })?;
    println!("ENCODER {}", monitor.encoder);
    let before = media.monitor_status().unwrap().frames;
    let begin = Instant::now();
    media.start_recording(RecordingOptions {
        source_id: display.id.clone(),
        source_kind: "display".into(),
        output_path: output.clone(),
        fps,
        system_audio: false,
        microphone: None,
        camera: None,
        region: None,
    })?;
    thread::sleep(Duration::from_secs(seconds));
    let after = media.monitor_status().unwrap();
    let elapsed = begin.elapsed().as_secs_f64();
    let info = media.stop_recording()?;
    println!(
        "CAPTURE {:.1} updates/s over {:.1}s (requested {fps} fps), error {:?}",
        (after.frames - before) as f64 / elapsed,
        elapsed,
        after.error
    );
    println!("OUTPUT {} {:.2}s {}x{} {} fps", info.path, info.duration, info.width, info.height, info.fps);
    media.stop_monitor()?;
    Ok(())
}
