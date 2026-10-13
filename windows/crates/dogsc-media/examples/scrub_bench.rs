//! Scrubbing a project package with the preview's decoding budget: how many
//! frames are exact at once, and how long a jump takes to become exact.
//! Usage: cargo run --release --example scrub_bench -- <package>
use dogsc_media::{compositor::Compositor, MediaEngine};
use std::time::{Duration, Instant};

fn main() -> Result<(), String> {
    let package = std::env::args().nth(1).ok_or("package path")?;
    let project = dogsc_core::load_project_package(std::path::Path::new(&package), |_| Err("metadata".into()))?.project;
    let engine = MediaEngine::default();
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("runtime")?)?;
    let gpu = dogsc_gpu::Gpu::new()?;
    let mut compositor = Compositor::new(gpu.clone());
    compositor.configure(&engine, &project, 1600, 900, 30, &std::env::temp_dir().join("dogsc-scrub-bench"))?;
    let target = gpu.render_target(1600, 900)?;
    let budget = Some(Duration::from_millis(12));
    let mut frame = |t: f64| -> Result<(bool, f64), String> {
        let begun = Instant::now();
        let exact = compositor.render(t, dogsc_gpu::Output::Rgba(&target), budget)?;
        gpu.read_rgba(&target)?; // waits for the GPU
        Ok((exact, begun.elapsed().as_secs_f64() * 1000.0))
    };
    frame(40.0)?;
    for (name, from, to) in [("back 40s -> 35s", 40.0, 35.0), ("again over it", 40.0, 35.0), ("forward 35s -> 40s", 35.0, 40.0)] {
        let steps = ((from - to) as f64 * 30.0).abs() as usize;
        let (mut exact, mut worst, mut total) = (0, 0.0f64, 0.0);
        for k in 0..=steps {
            let t = from + (to - from) * k as f64 / steps as f64;
            let (e, ms) = frame(t)?;
            exact += e as usize;
            worst = worst.max(ms);
            total += ms;
        }
        println!("{name}: {exact}/{} frames exact at once, {:.1} ms average, {:.1} ms worst", steps + 1, total / (steps + 1) as f64, worst);
    }
    for t in [12.0, 61.5, 3.3, 47.0, 70.2] {
        let begun = Instant::now();
        let mut tries = 1;
        while !frame(t)?.0 {
            tries += 1;
        }
        println!("jump to {t:>5}: exact after {:.0} ms ({tries} frames)", begun.elapsed().as_secs_f64() * 1000.0);
    }
    Ok(())
}
