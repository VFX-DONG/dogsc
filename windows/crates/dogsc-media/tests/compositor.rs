//! The compositor draws any output time in any order (the editor preview
//! scrubs, steps back and jumps) exactly as it does playing straight through
//! (the export). Runs only with the bundled FFmpeg runtime (DOGSC_FFMPEG).
use dogsc_core::{Project, Segment};
use dogsc_media::{compositor::Compositor, MediaEngine};
use std::{
    path::Path,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

const W: u32 = 320;
const H: u32 = 180;

/// A video showing its frame number in binary: eight vertical stripes.
fn counter(engine: &MediaEngine, path: &Path, seconds: u32) {
    let stripe = W / 8;
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!("color=black:s={W}x{H}:r=30:d={seconds},format=gray,geq=lum='if(mod(floor(N/pow(2,floor(X/{stripe}))),2),235,16)',format=yuv420p"))
        .args(["-c:v", "libx264", "-qp", "1", "-preset", "ultrafast", "-g", "15", "-colorspace", "bt709"])
        .arg(path)
        .status()
        .unwrap();
    assert!(status.success());
}

/// The frame number an RGBA picture of the counter shows.
fn number(pixels: &[u8]) -> i64 {
    let stripe = (W / 8) as usize;
    let row = (W * 4) as usize;
    (0..8)
        .map(|bit| {
            let x = bit * stripe + stripe / 2;
            let sum: u32 = (40..H as usize - 40).map(|y| pixels[y * row + x * 4 + 1] as u32).sum();
            ((sum / (H - 80) > 128) as i64) << bit
        })
        .sum()
}

#[test]
fn compositor_draws_any_time_in_any_order_like_straight_through() {
    let engine = MediaEngine::default();
    let Some(runtime) = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()) else {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping");
        return;
    };
    dogsc_gpu::load(runtime).unwrap();
    let Ok(gpu) = dogsc_gpu::Gpu::new() else {
        eprintln!("No GPU; skipping");
        return;
    };
    let dir = std::env::temp_dir().join(format!("dogsc-compositor-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let video = dir.join("counter.mp4");
    counter(&engine, &video, 4);
    let mut p = Project::new("random", video.to_string_lossy(), 4.0, W, H, 30.0);
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.visible = false;
    // A cut back in time, a 1.5x clip, a jump far ahead.
    let mut fast = Segment::new(0.9, 0.7);
    fast.playback_rate = 1.5;
    p.segments = vec![Segment::new(0.2, 10.4 / 30.0), Segment::new(0.0, 0.3), fast, Segment::new(3.0, 0.5)];
    p.validate().unwrap();

    let mut compositor = Compositor::new(gpu.clone());
    compositor.configure(&engine, &p, W, H, 30, &dir).unwrap();
    let target = gpu.render_target(W, H).unwrap();
    let total = compositor.frame_count();
    let mut draw = |n: u64| {
        compositor.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), None).unwrap();
        gpu.read_rgba(&target).unwrap()
    };
    let straight: Vec<Vec<u8>> = (0..total).map(&mut draw).collect();

    // Expected source frame of output frame n, from the timeline (nearest frame).
    let mut starts = vec![0u64];
    let mut clock = 0.0;
    for s in &p.segments {
        clock += s.output_duration();
        starts.push((clock * 30.0).round() as u64);
    }
    let expected = |n: u64| -> i64 {
        let k = (0..p.segments.len()).rev().find(|&k| n >= starts[k]).unwrap();
        let s = &p.segments[k];
        ((s.source_start + (n - starts[k]) as f64 / 30.0 * s.playback_rate) * 30.0).round() as i64
    };
    let wrong: Vec<(u64, i64, i64)> = (0..total).map(|n| (n, number(&straight[n as usize]), expected(n))).filter(|(_, a, b)| a != b).collect();
    assert!(wrong.is_empty(), "straight through: (frame, shown, expected) {wrong:?}");

    // Backwards, then hopping about: every picture as before.
    let mut order: Vec<u64> = (0..total).rev().collect();
    order.extend([0, total - 1, 5, 4, 30, 12, 13, 11, 40, 2, total / 2, 1]);
    for n in order {
        let pixels = draw(n);
        assert!(pixels == straight[n as usize], "frame {n} drawn out of order shows {} instead of {}", number(&pixels), number(&straight[n as usize]));
    }

    // Scrubbing with almost no time per frame (a fresh compositor, nothing
    // kept): asked again and again, every frame ends up exact and right; a
    // frame already decoded is exact at once.
    drop(draw);
    let mut scrub = Compositor::new(gpu.clone());
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    for n in [40, 3, total - 1, 20, 19, 18, 33, 0] {
        let mut tries = 0;
        while !scrub.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), Some(std::time::Duration::ZERO)).unwrap() {
            tries += 1;
            assert!(tries < 500, "frame {n} never became exact");
        }
        let pixels = gpu.read_rgba(&target).unwrap();
        assert!(pixels == straight[n as usize], "scrubbed frame {n} shows {} instead of {}", number(&pixels), number(&straight[n as usize]));
        assert!(scrub.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), Some(std::time::Duration::ZERO)).unwrap(), "frame {n} kept");
    }
    let _ = std::fs::remove_dir_all(&dir);
}
