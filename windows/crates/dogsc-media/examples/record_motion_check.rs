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
    // Optional 5th argument: extra display ids to record together, comma separated.
    let screens: Vec<String> = args.get(5).map(|v| v.split(',').map(str::to_owned).collect()).unwrap_or_default();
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
        // The live monitor shows the extra displays too; the recording shares them.
        screens: screens.clone(),
    })?;
    if let Some(group) = &monitor.group {
        println!("MONITOR GROUP {}", serde_json::to_string(group).unwrap());
        for tile in &group.tiles {
            let url = tile.url.trim_start_matches("http://");
            let (host, path) = url.split_once('/').unwrap();
            let mut stream = std::net::TcpStream::connect(host).map_err(|e| e.to_string())?;
            use std::io::{Read, Write};
            write!(stream, "GET /{path} HTTP/1.1
Host: {host}

").unwrap();
            let mut head = vec![0u8; 4096];
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut n = 0;
            while n < head.len() { match stream.read(&mut head[n..]) { Ok(0) | Err(_) => break, Ok(k) => n += k } if String::from_utf8_lossy(&head[..n]).contains("image/jpeg") { break } }
            println!("TILE {} stream jpeg: {}", tile.name, String::from_utf8_lossy(&head[..n]).contains("image/jpeg"));
        }
    }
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
        screens,
        window_corner_radius: None,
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
    for tile in &info.screens {
        println!("SCREEN {} {}x{} at ({}, {}) {}x{} {}", tile.name, tile.width, tile.height, tile.x, tile.y, tile.w, tile.h, tile.source_path);
    }
    media.stop_monitor()?;
    Ok(())
}
