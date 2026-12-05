//! Opt-in crash-recovery check of GPU recordings. `--record <display>`
//! records for 3 s and then aborts the process (a crash); `--recover <pid>`
//! recovers that process's recording folder only, reports the video and
//! deletes the folder and the video. This records the screen.
use dogsc_media::{MediaEngine, MonitorOptions, RecordingOptions};
use std::time::Duration;

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    let mut media = MediaEngine::default();
    match args.get(1).map(String::as_str) {
        Some("--record") => {
            let display = args.get(2).cloned().unwrap_or_else(|| "display:0".into());
            media.start_monitor(MonitorOptions { source_id: display.clone(), source_kind: "display".into(), region: None, fps: 60, screens: vec![] })?;
            let output = std::env::temp_dir().join(format!("dogsc-crash-check-{}.mp4", std::process::id()));
            media.start_recording(RecordingOptions { window_corner_radius: None, source_id: display, source_kind: "display".into(), output_path: output.to_string_lossy().into_owned(), fps: 60, system_audio: true, microphone: None, camera: None, region: None, screens: vec![] })?;
            println!("PID {}", std::process::id());
            std::thread::sleep(Duration::from_secs(3));
            std::process::abort();
        }
        Some("--recover") => {
            let pid = args.get(2).ok_or("pid")?;
            let prefix = format!("dogsc-recording-{pid}-");
            let dir = std::fs::read_dir(std::env::temp_dir()).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(&prefix))).ok_or("No folder of that process")?;
            let listed = media.list_recoverable_recordings()?.into_iter().any(|r| std::path::Path::new(&r.directory) == dir);
            println!("LISTED {listed} {}", dir.display());
            let output = std::env::temp_dir().join(format!("dogsc-crash-recovered-{pid}.mp4"));
            let result = media.recover_recording(&dir, &output);
            match &result {
                Ok(info) => println!("RECOVERED {:.2}s {}x{} {} fps audio {}", info.duration, info.width, info.height, info.fps, info.has_audio),
                Err(e) => println!("RECOVER FAILED {e}"),
            }
            for suffix in ["", ".pointer.json", ".tracks.json", ".camera.mp4", ".microphone.m4a", ".recovered"] {
                let _ = std::fs::remove_file(format!("{}{suffix}", output.display()));
            }
            media.discard_recoverable_recording(&dir)?;
            println!("CLEANED {}", !dir.exists() && !output.exists());
            result.map(|_| ())
        }
        _ => Err("--record <display> | --recover <pid>".into()),
    }
}
