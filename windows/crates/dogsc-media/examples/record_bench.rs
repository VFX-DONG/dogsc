//! Opt-in recording benchmark: records the first display for a few seconds
//! exactly like the app, reports the CPU time this process used (capture and
//! frame feeding; the encoder process is measured from outside), the
//! recording diagnostics, then deletes the recording.
//! Usage: cargo run --release --example record_bench -- --record [fps] [seconds] [display id] [more display ids, comma separated]
//! DOGSC_PAUSE: pause for a second halfway (two parts).
use dogsc_media::{MediaEngine, MonitorOptions, RecordingOptions};
use std::{thread, time::{Duration, Instant}};
use windows::Win32::{Foundation::FILETIME, System::Threading::{GetCurrentProcess, GetProcessTimes}};

fn cpu_seconds() -> f64 {
    let (mut a, mut b, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut kernel, &mut user).unwrap() };
    let t = |f: FILETIME| ((f.dwHighDateTime as u64) << 32 | f.dwLowDateTime as u64) as f64 / 1e7;
    t(kernel) + t(user)
}

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    if !args.iter().any(|v| v == "--record") {
        return Err("Pass --record: this records the screen".into());
    }
    let fps: u32 = args.get(2).and_then(|v| v.parse().ok()).unwrap_or(60);
    let seconds: u64 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(10);
    let output = std::env::temp_dir().join(format!("dogsc-record-bench-{}.mp4", dogsc_core::new_id()));
    let mut media = MediaEngine::default();
    let wanted = args.get(4).cloned();
    let screens: Vec<String> = args.get(5).map(|v| v.split(',').map(str::to_owned).collect()).unwrap_or_default();
    let display = media.list_sources()?.into_iter().find(|s| s.kind == "display" && wanted.as_ref().is_none_or(|id| *id == s.id)).ok_or("No display")?;
    println!("DISPLAY {}x{} at {fps} fps for {seconds} s", display.width, display.height);
    media.start_monitor(MonitorOptions { source_id: display.id.clone(), source_kind: "display".into(), region: None, fps, screens: screens.clone() })?;
    media.start_recording(RecordingOptions {
        source_id: display.id.clone(),
        source_kind: "display".into(),
        output_path: output.to_string_lossy().into_owned(),
        fps,
        system_audio: false,
        microphone: None,
        camera: None,
        region: None,
        screens,
        window_corner_radius: None,
    })?;
    // Settled first: the measured stretch excludes starting up.
    thread::sleep(Duration::from_secs(2));
    let (cpu0, wall0) = (cpu_seconds(), Instant::now());
    println!("MEASURE_START");
    if std::env::var_os("DOGSC_PAUSE").is_some() {
        thread::sleep(Duration::from_secs_f64(seconds as f64 / 2.0));
        media.pause_recording()?;
        thread::sleep(Duration::from_secs(1));
        media.resume_recording()?;
        thread::sleep(Duration::from_secs_f64(seconds as f64 / 2.0));
    } else {
        thread::sleep(Duration::from_secs(seconds));
    }
    let (cpu, wall) = (cpu_seconds() - cpu0, wall0.elapsed().as_secs_f64());
    println!("MEASURE_END");
    let info = media.stop_recording()?;
    media.stop_monitor()?;
    println!("THIS PROCESS {:.2} cores ({cpu:.1} s CPU in {wall:.1} s)", cpu / wall);
    println!("OUTPUT {:.2}s {}x{} {} fps, audio {}", info.duration, info.width, info.height, info.fps, info.has_audio);
    for tile in &info.screens {
        println!("SCREEN {} {}x{} {}", tile.name, tile.width, tile.height, tile.source_path);
        if !tile.source_path.is_empty() {
            let _ = std::fs::remove_file(&tile.source_path);
        }
    }
    // DOGSC_KEEP_RECORDING: keep the video at that path (sidecars still go).
    if let Ok(keep) = std::env::var("DOGSC_KEEP_RECORDING") {
        std::fs::copy(&info.path, &keep).map_err(|e| e.to_string())?;
    }
    // The recording and its sidecar files (pointer events, tracks).
    for path in [info.path.clone(), output.to_string_lossy().into_owned()] {
        for suffix in ["", ".pointer.json", ".tracks.json"] {
            let _ = std::fs::remove_file(format!("{path}{suffix}"));
        }
    }
    println!("DELETED {}", !std::path::Path::new(&info.path).exists());
    Ok(())
}
