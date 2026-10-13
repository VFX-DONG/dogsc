//! Times a full export of a project package and prints its progress messages.
//! Usage: cargo run --release --example export_bench -- <package> <output.mp4> [width height]
use dogsc_media::{ExportOptions, MediaEngine};
use std::{sync::{atomic::AtomicBool, Arc}, time::Instant};

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let package = args.get(1).ok_or("package path")?;
    let output = args.get(2).ok_or("output path")?.clone();
    let width: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(2560);
    let height: u32 = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(1440);
    let project = dogsc_core::load_project_package(std::path::Path::new(package), |_| Err("metadata".into()))?.project;
    let mut engine = MediaEngine::default();
    let probe = Instant::now();
    let encoder = engine.probe_encoder();
    println!("ENCODER {encoder} ({:.1}s)", probe.elapsed().as_secs_f64());
    let begin = Instant::now();
    let last = std::sync::Mutex::new(String::new());
    engine.export_project(&project, &ExportOptions { output_path: output, width, height, fps: project.fps.round() as u32, audio_only: false , quality: Default::default()}, Arc::new(AtomicBool::new(false)), |p| {
        let mut last = last.lock().unwrap();
        if *last != p.message { println!("{:7.1}s {:5.1}% {}", begin.elapsed().as_secs_f64(), p.progress * 100.0, p.message); *last = p.message.clone(); }
    })?;
    println!("EXPORT {:.2}s of video in {:.1}s", project.output_duration(), begin.elapsed().as_secs_f64());
    Ok(())
}
