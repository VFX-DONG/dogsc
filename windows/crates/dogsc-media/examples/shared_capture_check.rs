//! Opt-in local hardware acceptance: cargo run --example shared_capture_check -- --record
use dogsc_media::{MediaEngine, MonitorOptions, RecordingOptions, Region};
use std::{
    io::{Read, Write},
    net::TcpStream,
    thread,
    time::{Duration, Instant},
};
fn request(url: &str, wrong: bool) -> Result<TcpStream, String> {
    let address = url.strip_prefix("http://").unwrap();
    let (host, path) = address.split_once('/').unwrap();
    let mut stream = TcpStream::connect(host).map_err(|e| e.to_string())?;
    stream
        .set_read_timeout(Some(Duration::from_secs(8)))
        .unwrap();
    write!(
        stream,
        "GET /{} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n",
        if wrong {
            "invalid-token/stream.mjpg"
        } else {
            path
        }
    )
    .map_err(|e| e.to_string())?;
    Ok(stream)
}
fn main() -> Result<(), String> {
    if !std::env::args().any(|v| v == "--record") {
        return Err("Pass --record to explicitly run live desktop recording acceptance".into());
    }
    let mut media = MediaEngine::default();
    let display = media
        .list_sources()?
        .into_iter()
        .find(|s| s.kind == "display")
        .ok_or("No display")?;
    for fps in [30, 60] {
        let options = MonitorOptions {
            source_id: display.id.clone(),
            source_kind: "display".into(),
            region: Some(Region {
                x: display.x,
                y: display.y,
                width: 640,
                height: 360,
            }),
            fps,
            screens: vec![],

        };
        let monitor = media.start_monitor(options.clone())?;
        println!("MONITOR {}", serde_json::to_string(&monitor).unwrap());
        let mut invalid = request(&monitor.url, true)?;
        let mut bytes = [0; 128];
        let n = invalid.read(&mut bytes).map_err(|e| e.to_string())?;
        assert!(String::from_utf8_lossy(&bytes[..n]).contains("404"));
        let first = Instant::now();
        let mut stream = request(&monitor.url, false)?;
        let mut received = Vec::new();
        let mut buf = [0u8; 32768];
        while !received.windows(2).any(|w| w == [0xff, 0xd9]) {
            let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                return Err("Preview closed before a JPEG".into());
            }
            received.extend_from_slice(&buf[..n]);
        }
        assert!(received.windows(2).any(|w| w == [0xff, 0xd8]));
        println!(
            "PREVIEW first_jpeg_ms={} bytes={}",
            first.elapsed().as_millis(),
            received.len()
        );
        drop(stream);
        let output =
            std::env::temp_dir().join(format!("dogsc-shared-{fps}-{}.mp4", dogsc_core::new_id()));
        let mut recording = RecordingOptions {
            source_id: options.source_id,
            source_kind: options.source_kind,
            region: options.region,
            screens: vec![],
            window_corner_radius: None,
            fps,
            output_path: output.to_string_lossy().into_owned(),
            system_audio: false,
            microphone: None,
            camera: None,
        };
        let began = Instant::now();
        media.start_recording(recording.clone())?;
        thread::sleep(Duration::from_millis(1000));
        media.pause_recording()?;
        let first_duration = media.recording_status().unwrap().elapsed;
        assert!(media.monitor_status().unwrap().shared_capture);
        recording.region.as_mut().unwrap().width = 480;
        recording.region.as_mut().unwrap().height = 320;
        recording.system_audio = true;
        let mut invalid_fps = recording.clone();
        invalid_fps.fps += 1;
        assert!(media.update_recording_options(invalid_fps).is_err());
        media.update_recording_options(recording)?;
        thread::sleep(Duration::from_millis(500));
        media.resume_recording()?;
        thread::sleep(Duration::from_millis(1000));
        let stop = Instant::now();
        let info = media.stop_recording()?;
        println!(
            "RESULT {} stop_ms={} whole_ms={} first_recorded_wall={first_duration}",
            serde_json::to_string(&info).unwrap(),
            stop.elapsed().as_millis(),
            began.elapsed().as_millis()
        );
        assert_eq!((info.width, info.height), (640, 360));
        assert!((info.fps - f64::from(fps)).abs() < 0.1);
        assert!(
            info.duration > 1.8 && info.duration < 3.1,
            "duration includes pauses or omitted frames: {}",
            info.duration
        );
        assert!(info.has_audio);
        assert!(
            media.monitor_status().is_none(),
            "idle capture must stop after recording"
        );
        media.stop_monitor()?;
    }
    Ok(())
}
