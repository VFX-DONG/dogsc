//! Does opening/decoding a video on one thread stall GPU work on another?
//! Thread A reads a render target back every 16 ms and reports slow reads;
//! thread B opens <video> and decodes a few pictures, reporting its steps.
//! Usage: cargo run --release --example stall_probe -- <video>
use std::time::{Duration, Instant};

struct SendGpu(dogsc_gpu::Gpu);
unsafe impl Send for SendGpu {}

fn main() -> Result<(), String> {
    let path = std::env::args().nth(1).ok_or("video")?;
    let engine = dogsc_media::MediaEngine::default();
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("runtime")?)?;
    let gpu = dogsc_gpu::Gpu::nvidia()?;
    let target = gpu.render_target(1600, 900)?;
    let start = Instant::now();
    // DOGSC_SEPARATE_DEVICE: the decoder on a device of its own.
    let other = SendGpu(if std::env::var_os("DOGSC_SEPARATE_DEVICE").is_some() { dogsc_gpu::Gpu::nvidia()? } else { gpu.clone() });
    let worker = std::thread::spawn(move || {
        let gpu = other;
        std::thread::sleep(Duration::from_millis(500));
        let at = |what: &str| println!("{:8.1} ms  B {what}", start.elapsed().as_secs_f64() * 1000.0);
        at("open…");
        let mut decoder = dogsc_gpu::Decoder::open(&gpu.0, std::path::Path::new(&path)).unwrap();
        at("opened; decoding…");
        decoder.next().unwrap();
        at("first picture");
        for _ in 0..5 {
            decoder.next().unwrap();
        }
        at("six pictures");
        std::thread::sleep(Duration::from_millis(300));
        drop(decoder);
        at("closed");
    });
    while start.elapsed() < Duration::from_millis(1500) {
        let t = Instant::now();
        gpu.read_rgba(&target)?;
        let ms = t.elapsed().as_secs_f64() * 1000.0;
        if ms > 8.0 {
            println!("{:8.1} ms  A read took {ms:.1} ms", t.duration_since(start).as_secs_f64() * 1000.0);
        }
        std::thread::sleep(Duration::from_millis(16));
    }
    worker.join().unwrap();
    Ok(())
}
