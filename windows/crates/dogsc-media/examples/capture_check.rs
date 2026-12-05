use dogsc_media::{MediaEngine, RecordingOptions, Region};
use std::{thread, time::Duration};
fn main() -> Result<(), String> {
    let mut media = MediaEngine::default();
    println!("Capabilities: {:?}", media.capabilities());
    let sources = media.list_sources()?;
    println!("Available capture sources: {}", sources.len());
    println!("Devices: {:?}", media.list_devices()?);
    let recover = std::env::args().any(|a| a == "--recover");
    if !std::env::args().any(|a| a == "--record") && !recover {
        return Ok(());
    }
    let source = sources
        .iter()
        .find(|s| s.kind == "display")
        .ok_or("No display")?;
    let output = std::env::temp_dir().join(format!("dogsc-capture-{}.mp4", std::process::id()));
    media.start_recording(RecordingOptions {
        source_id: source.id.clone(),
        source_kind: "display".into(),
        output_path: output.to_string_lossy().into_owned(),
        fps: 15,
        system_audio: true,
        microphone: None,
        camera: None,
        region: Some(Region {
            x: source.x,
            y: source.y,
            width: 640,
            height: 360,
        }),
        screens: vec![],
            window_corner_radius: None,
    })?;
    if recover {
        thread::sleep(Duration::from_secs(3));
        drop(media);
        let media = MediaEngine::default();
        let entry = media
            .list_recoverable_recordings()?
            .into_iter()
            .find(|v| v.output_path == output.to_string_lossy())
            .ok_or("Interrupted session was not discovered")?;
        let recovered = output.with_extension("recovered.mp4");
        let info = media.recover_recording(&entry.directory, &recovered)?;
        assert!(info.duration > 1.0);
        assert!(info.has_audio);
        assert!(!media.read_pointer_events(&info.path)?.is_empty());
        println!("Recovered interrupted recording: {:?}", info);
        return Ok(());
    }
    thread::sleep(Duration::from_secs(2));
    println!("Paused: {:?}", media.pause_recording()?);
    thread::sleep(Duration::from_millis(400));
    media.resume_recording()?;
    thread::sleep(Duration::from_secs(1));
    let result = media.stop_recording()?;
    println!("Recorded: {:?}", result);
    println!(
        "Pointer events: {}",
        media.read_pointer_events(&result.path)?.len()
    );
    assert!(result.duration > 2.0);
    assert!(result.has_audio);
    Ok(())
}
