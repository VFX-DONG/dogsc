//! Plays a project package through the compositor as the editor's preview
//! does (a frame every 1/60 s of real time, decoding within a budget) and
//! reports the slow frames and where their time went.
//! Usage: cargo run --release --example play_bench -- <package> <from> <to> [width height]
use dogsc_media::{compositor::Compositor, MediaEngine};
use std::time::{Duration, Instant};

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let package = args.get(1).ok_or("package path")?;
    let from: f64 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let to: f64 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(from + 10.0);
    let width: u32 = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(1600);
    let height: u32 = args.get(5).and_then(|v| v.parse().ok()).unwrap_or(900);
    let project = dogsc_core::load_project_package(std::path::Path::new(package), |_| Err("metadata".into()))?.project;
    let engine = MediaEngine::default();
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("runtime")?)?;
    let gpu = dogsc_gpu::Gpu::nvidia()?;
    let scratch = std::env::temp_dir().join("dogsc-play-bench");
    let mut compositor = Compositor::new(gpu.clone());
    compositor.configure(&engine, &project, width, height, 30, &scratch)?;
    let target = gpu.render_target(width, height)?;
    compositor.render(from, dogsc_gpu::Output::Rgba(&target), None)?;
    gpu.read_rgba(&target)?;
    let start = Instant::now();
    let mut samples=Vec::new();
    let (mut frames, mut slow, mut inexact) = (0, 0, 0);
    loop {
        let t = from + start.elapsed().as_secs_f64();
        if t > to {
            break;
        }
        let began = Instant::now();
        let exact = compositor.render(t, dogsc_gpu::Output::Rgba(&target), Some(Duration::from_millis(12)))?;
        let issued = began.elapsed().as_secs_f64() * 1000.0;
        // Wait for the GPU, as presenting does.
        gpu.read_rgba(&target)?;
        let ms = began.elapsed().as_secs_f64() * 1000.0;
        samples.push(ms);
        frames += 1;
        inexact += !exact as u32;
        if ms > 25.0 {
            slow += 1;
            println!("t={t:7.3} {ms:6.1} ms (render {issued:.1} ms, GPU wait {:.1} ms) exact={exact} {:?}", ms - issued, compositor.timings());
        }
        let next = Duration::from_secs_f64(frames as f64 / 60.0);
        if let Some(wait) = next.checked_sub(start.elapsed()) {
            std::thread::sleep(wait);
        }
    }
    let seconds = start.elapsed().as_secs_f64();
    samples.sort_by(f64::total_cmp);
    if !samples.is_empty() {
        let percentile = |p:usize| samples[(samples.len()-1)*p/100];
        println!("Frame work including GPU readback (ms): p50 {:.2}, p95 {:.2}, p99 {:.2}, max {:.2}",percentile(50),percentile(95),percentile(99),percentile(100));
    }
    println!("{frames} frames in {seconds:.2} s ({:.1} fps), {slow} slow, {inexact} not exact", frames as f64 / seconds);
    Ok(())
}
