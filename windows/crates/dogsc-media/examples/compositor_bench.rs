//! Times preparing and drawing a project package with the compositor.
//! Usage: cargo run --release --example compositor_bench -- <package> [width height]
use dogsc_media::{compositor::Compositor, MediaEngine};
use std::time::Instant;

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let package = args.get(1).ok_or("package path")?;
    let width: u32 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(1600);
    let height: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(900);
    let project = dogsc_core::load_project_package(std::path::Path::new(package), |_| Err("metadata".into()))?.project;
    let engine = MediaEngine::default();
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("runtime")?)?;
    let gpu = dogsc_gpu::Gpu::new()?;
    let scratch = std::env::temp_dir().join("dogsc-compositor-bench");
    let mut compositor = Compositor::new(gpu.clone());
    for round in 0..2 {
        let t = Instant::now();
        compositor.configure(&engine, &project, width, height, 30, &scratch)?;
        println!("configure #{round}: {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
    }
    let target = gpu.render_target(width, height)?;
    for time in [0.0, 0.0, 10.0, 10.033, 40.0] {
        let t = Instant::now();
        compositor.render(time, dogsc_gpu::Output::Rgba(&target), None)?;
        let _ = gpu.read_rgba(&target)?;
        println!("render {time:>6}: {:.0} ms", t.elapsed().as_secs_f64() * 1000.0);
    }
    Ok(())
}
