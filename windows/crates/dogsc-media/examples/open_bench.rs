//! Times opening a video for GPU decoding and reading its first pictures.
//! Usage: cargo run --release --example open_bench -- <video>...
use std::time::Instant;

fn main() -> Result<(), String> {
    let engine = dogsc_media::MediaEngine::default();
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("runtime")?)?;
    let gpu = dogsc_gpu::Gpu::nvidia()?;
    for path in std::env::args().skip(1) {
        for round in 0..2 {
            let t = Instant::now();
            let mut decoder = dogsc_gpu::Decoder::open(&gpu, std::path::Path::new(&path))?;
            let opened = t.elapsed().as_secs_f64() * 1000.0;
            decoder.next()?;
            let first = t.elapsed().as_secs_f64() * 1000.0 - opened;
            for _ in 0..4 {
                decoder.next()?;
            }
            let five = t.elapsed().as_secs_f64() * 1000.0 - opened - first;
            println!("{path} #{round}: open {opened:.1} ms, first picture {first:.1} ms, next four {five:.1} ms ({}x{})", decoder.width, decoder.height);
        }
    }
    Ok(())
}
