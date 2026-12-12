//! Times preparing and drawing a project package with the compositor.
//! Usage: cargo run --release --example compositor_bench -- <package> [width height [--throughput]]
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
    if args.get(4).is_some_and(|s| s == "--throughput") {
        // No swap chain or encoder. Fence every one-second block by reading
        // its last image, so queued GPU work is included in the measurement.
        let fps = project.fps.round().clamp(1., 120.) as u32;
        compositor.configure(&engine, &project, width, height, fps, &scratch)?;
        let frames = compositor.frame_count();
        let target = gpu.render_target(width, height)?;
        let start = Instant::now();
        let mut block = start;
        let mut exact = 0;
        for n in 0..frames {
            if compositor.render(n as f64 / fps as f64, dogsc_gpu::Output::Rgba(&target), None)? {
                exact += 1;
            }
            if (n + 1) % fps as u64 == 0 || n + 1 == frames {
                let _ = gpu.read_rgba(&target)?;
                println!("through frame {} block {:.2} ms", n+1, block.elapsed().as_secs_f64()*1000.);
                block = Instant::now();
            }
        }
        let elapsed = start.elapsed().as_secs_f64();
        println!("{width}x{height} {exact}/{frames} exact, {:.2} frames/s offscreen in {elapsed:.3}s", frames as f64 / elapsed);
        return Ok(());
    }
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
