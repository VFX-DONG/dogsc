//! Times one frame of a project package, drawn as the export draws it.
//! Usage: cargo run --release --example preview_frame_bench -- <package> <time> [width height]
//! DOGSC_SUBTITLE_TRACK: a subtitle track (manifest) to draw with it.
use dogsc_media::MediaEngine;
use std::time::Instant;

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let package = args.get(1).ok_or("package path")?;
    let time: f64 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let width: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(640);
    let height: u32 = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(360);
    let loaded = dogsc_core::load_project_package(std::path::Path::new(package), |_| Err("metadata".into()))?;
    let mut project = loaded.project;
    if let Ok(track) = std::env::var("DOGSC_SUBTITLE_TRACK") {
        project.extra.insert("exportSubtitleTrack".into(), track.into());
    }
    println!("duration {:.2}s, {} segments", project.output_duration(), project.segments.len());
    let output = std::env::temp_dir().join(format!("dogsc-preview-bench-{}.png", std::process::id()));
    let engine = MediaEngine::default();
    let begin = Instant::now();
    engine.render_project_frame(&project, time, &output, width, height)?;
    println!("FRAME at {time}s in {:.2}s -> {}", begin.elapsed().as_secs_f64(), output.display());
    Ok(())
}
