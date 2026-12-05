//! Opt-in native-resolution performance smoke test; no production settings are changed.
use dogsc_media::{MediaEngine, MonitorOptions, RecordingOptions};
use std::{
    io::{Read, Write},
    net::TcpStream,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};
#[cfg(windows)]
fn process_sample() -> (f64, usize, usize) {
    #[repr(C)]
    #[derive(Default)]
    struct FileTime {
        low: u32,
        high: u32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Memory {
        cb: u32,
        faults: u32,
        peak: usize,
        working: usize,
        pool_peak: usize,
        pool: usize,
        nonpool_peak: usize,
        nonpool: usize,
        page: usize,
        page_peak: usize,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentProcess() -> *mut std::ffi::c_void;
        fn GetProcessTimes(
            process: *mut std::ffi::c_void,
            creation: *mut FileTime,
            exit: *mut FileTime,
            kernel: *mut FileTime,
            user: *mut FileTime,
        ) -> i32;
        fn K32GetProcessMemoryInfo(
            process: *mut std::ffi::c_void,
            counters: *mut Memory,
            size: u32,
        ) -> i32;
    }
    unsafe {
        let (mut creation, mut exit, mut kernel, mut user) = (
            FileTime::default(),
            FileTime::default(),
            FileTime::default(),
            FileTime::default(),
        );
        let handle = GetCurrentProcess();
        assert_ne!(
            GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user),
            0
        );
        let mut memory = Memory {
            cb: std::mem::size_of::<Memory>() as u32,
            ..Default::default()
        };
        assert_ne!(K32GetProcessMemoryInfo(handle, &mut memory, memory.cb), 0);
        let value =
            |f: FileTime| ((u64::from(f.high) << 32) | u64::from(f.low)) as f64 / 10_000_000.0;
        (value(kernel) + value(user), memory.working, memory.peak)
    }
}
#[cfg(not(windows))]
fn process_sample() -> (f64, usize, usize) {
    (0.0, 0, 0)
}
fn main() -> Result<(), String> {
    if !std::env::args().any(|v| v == "--record") {
        return Err("Pass --record for the live hardware test".into());
    }
    let mut media = MediaEngine::default();
    let display = media
        .list_sources()?
        .into_iter()
        .find(|s| s.kind == "display")
        .ok_or("No display")?;
    println!("DISPLAY {}", serde_json::to_string(&display).unwrap());
    for fps in [30, 60] {
        let monitor = media.start_monitor(MonitorOptions {
            source_id: display.id.clone(),
            source_kind: "display".into(),
            region: None,
            fps,
            screens: vec![],

        })?;
        println!("MONITOR {}", serde_json::to_string(&monitor).unwrap());
        let address = monitor.url.strip_prefix("http://").unwrap();
        let (host, path) = address.split_once('/').unwrap();
        let mut stream = TcpStream::connect(host).map_err(|e| e.to_string())?;
        stream
            .set_read_timeout(Some(Duration::from_millis(200)))
            .unwrap();
        write!(
            stream,
            "GET /{path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let token = stop.clone();
        let reader = thread::spawn(move || {
            let mut bytes = 0usize;
            let mut frames = 0usize;
            let mut tail = Vec::new();
            let mut buffer = [0u8; 65536];
            while !token.load(Ordering::Relaxed) {
                match stream.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(n) => {
                        bytes += n;
                        tail.extend_from_slice(&buffer[..n]);
                        frames += tail.windows(13).filter(|w| *w == b"--dogsc-frame").count();
                        if tail.len() > 12 {
                            tail.drain(..tail.len() - 12);
                        }
                    }
                    Err(error)
                        if matches!(
                            error.kind(),
                            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                        ) => {}
                    Err(_) => break,
                }
            }
            (bytes, frames)
        });
        let path =
            std::env::temp_dir().join(format!("dogsc-native-{fps}-{}.mp4", dogsc_core::new_id()));
        let cpu_start = process_sample();
        let begin = Instant::now();
        let before = media.monitor_status().unwrap();
        media.start_recording(RecordingOptions {
            source_id: display.id.clone(),
            source_kind: "display".into(),
            output_path: path.to_string_lossy().into_owned(),
            fps,
            system_audio: false,
            microphone: None,
            camera: None,
            region: None,
            screens: vec![],
            window_corner_radius: None,
        })?;
        thread::sleep(Duration::from_secs(3));
        let elapsed = begin.elapsed().as_secs_f64();
        let after = media.monitor_status().unwrap();
        let cpu_end = process_sample();
        let stopping = Instant::now();
        let result = media.stop_recording();
        let stop_ms = stopping.elapsed().as_millis();
        stop.store(true, Ordering::Relaxed);
        let (bytes, jpeg_frames) = reader.join().unwrap();
        media.stop_monitor()?;
        println!(
            "METRICS {}",
            serde_json::json!({"requestedFps":fps,"sourceWidth":display.width,"sourceHeight":display.height,"captureUpdates":after.frames-before.frames,"elapsedSeconds":elapsed,"captureUpdatesPerSecond":(after.frames-before.frames)as f64/elapsed,"previewBytes":bytes,"previewFrames":jpeg_frames,"stopMs":stop_ms,"mainProcessCpuPercentOneCore":(cpu_end.0-cpu_start.0)/elapsed*100.0,"mainProcessWorkingMiB":cpu_end.1 as f64/1048576.0,"mainProcessPeakMiB":cpu_end.2 as f64/1048576.0,"error":after.error})
        );
        match result {
            Ok(info) => {
                println!("OUTPUT {}", serde_json::to_string(&info).unwrap());
                if (info.duration - elapsed).abs() > 0.5 {
                    println!(
                        "WARNING recording duration differs from active wall time by >0.5 seconds"
                    );
                }
            }
            Err(error) => println!("RECORDING_ERROR {error}"),
        }
    }
    Ok(())
}
