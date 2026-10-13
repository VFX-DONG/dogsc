//! Opt-in check of GPU screen recording: captures display N for a few
//! seconds, converts and encodes every frame-clock tick on the GPU into a
//! fragmented MP4, reports CPU time and frames, and deletes the file unless
//! a path is given. This records the screen.
//! Usage: cargo run --release --example gpu_record -- --record <display index> [fps] [seconds] [output]
use dogsc_gpu::{capture::{Capture, Converter, PictureRing, Target}, Encoder, Gpu};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{FILETIME, LPARAM, RECT},
    Graphics::Gdi::{EnumDisplayMonitors, HDC, HMONITOR},
    System::Threading::{GetCurrentProcess, GetProcessTimes},
};

fn cpu_seconds() -> f64 {
    let (mut a, mut b, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut kernel, &mut user).unwrap() };
    let t = |f: FILETIME| ((f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64) as f64 / 1e7;
    t(kernel) + t(user)
}

fn monitors() -> Vec<isize> {
    unsafe extern "system" fn collect(monitor: HMONITOR, _: HDC, _: *mut RECT, out: LPARAM) -> windows::core::BOOL {
        unsafe { (*(out.0 as *mut Vec<isize>)).push(monitor.0 as isize) };
        true.into()
    }
    let mut out: Vec<isize> = Vec::new();
    unsafe { let _ = EnumDisplayMonitors(None, None, Some(collect), LPARAM(&mut out as *mut _ as isize)); }
    out
}

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--record") {
        return Err("Pass --record: this records the screen".into());
    }
    let index: usize = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(0);
    let fps: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(60);
    let seconds: f64 = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(5.0);
    let keep = args.get(5).cloned();
    let output = keep.clone().map(std::path::PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("dogsc-gpu-record-check.mp4"));
    dogsc_gpu::load(std::path::Path::new(&std::env::var("DOGSC_FFMPEG").map_err(|_| "DOGSC_FFMPEG")?).parent().unwrap())?;
    let gpu = Gpu::nvidia()?;
    let target = Target::Display(*monitors().get(index).ok_or("No such display")?);
    let (width, height) = dogsc_gpu::capture::target_size(target)?;
    let (width, height) = (width & !1, height & !1);
    println!("DISPLAY {index}: {width}x{height} at {fps} fps for {seconds} s");
    // The latest picture (our copy) and how many arrived.
    let latest: Arc<Mutex<(Option<dogsc_gpu::ID3D11Texture2D>, u64, f64)>> = Default::default();
    let (shared, copier) = (latest.clone(), gpu.clone());
    let mut ring = PictureRing::default();
    let capture = Capture::start(&gpu, target, move |texture, w, h| {
        let started = Instant::now();
        if let Ok(picture) = ring.copy(&copier, texture, (0, 0, w & !1, h & !1)) {
            let mut latest = shared.lock().unwrap();
            latest.0 = Some(picture);
            latest.1 += 1;
            latest.2 = latest.2.max(started.elapsed().as_secs_f64() * 1000.0);
        }
    }, || eprintln!("capture closed"))?;
    let converter = Converter::new(&gpu)?;
    let mux = "movflags=frag_keyframe+empty_moov:frag_duration=1000000:flush_packets=1";
    let options = format!("preset=p2:tune=ll:rc=vbr:cq=20:b=0:bf=0:g={fps}");
    let mut encoder = Encoder::open_with(&gpu, &output, "h264_nvenc", &options, mux, width, height, fps)?;
    while latest.lock().unwrap().0.is_none() {
        std::thread::sleep(Duration::from_millis(5));
    }
    let (cpu0, start) = (cpu_seconds(), Instant::now());
    let frames = (seconds * fps as f64) as u64;
    let (mut repeated, mut last_count, mut late, mut work_max) = (0u64, 0u64, 0u64, 0f64);
    for n in 0..frames {
        let due = start + Duration::from_secs_f64(n as f64 / fps as f64);
        if let Some(wait) = due.checked_duration_since(Instant::now()) {
            std::thread::sleep(wait);
        } else if Instant::now() - due > Duration::from_millis(40) {
            late += 1;
        }
        let began = Instant::now();
        let (picture, count) = {
            let latest = latest.lock().unwrap();
            (latest.0.clone().unwrap(), latest.1)
        };
        repeated += (count == last_count) as u64;
        last_count = count;
        let (texture, slice) = encoder.frame()?;
        converter.to_nv12(&gpu, &picture, [0.0, 0.0, width as f32, height as f32], (&texture, slice), (width, height), [0.0, 0.0, width as f32, height as f32])?;
        encoder.submit()?;
        work_max = work_max.max(began.elapsed().as_secs_f64() * 1000.0);
    }
    let (cpu, wall) = (cpu_seconds() - cpu0, start.elapsed().as_secs_f64());
    encoder.finish()?;
    drop(capture);
    let arrived = latest.lock().unwrap().1;
    println!("CPU {:.2} cores ({cpu:.2} s in {wall:.2} s)", cpu / wall);
    println!("FRAMES {frames} encoded, {repeated} repeated, {late} late; capture {arrived} pictures ({:.1}/s), copy max {:.1} ms; frame work max {work_max:.1} ms", arrived as f64 / wall, latest.lock().unwrap().2);
    println!("OUTPUT {} bytes", std::fs::metadata(&output).map(|m| m.len()).unwrap_or(0));
    if keep.is_none() {
        let _ = std::fs::remove_file(&output);
        println!("DELETED {}", !output.exists());
    }
    Ok(())
}
