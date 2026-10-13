//! Opt-in acceptance: export the same edited 4K clip with every encoder this
//! machine supports and compare speed, size and fidelity.
//! Run: cargo test --release --lib export_acceptance -- --ignored --nocapture
use crate::{ExportOptions, MediaEngine};
use dogsc_core::{Project, Segment, Zoom};
use std::{
    process::Command,
    sync::{atomic::AtomicBool, Arc, Mutex},
    time::Instant,
};

fn encoder_works(engine: &MediaEngine, encoder: &str) -> bool {
    Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=size=320x180:rate=30", "-frames:v", "3", "-an", "-c:v", encoder, "-pix_fmt", "nv12", "-f", "null", "-"])
        .status()
        .is_ok_and(|s| s.success())
}

/// Mean SSIM of `video` against `reference` (both scaled to 1280x720). Both
/// sides get the same colour tags first: encoders tag differently (AMF writes
/// BT.709, x264 leaves it unset) and FFmpeg would otherwise convert one side,
/// which measures the tag mismatch instead of the encoding.
fn ssim(engine: &MediaEngine, video: &std::path::Path, reference: &std::path::Path) -> f64 {
    let out = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-i"])
        .arg(video)
        .arg("-i")
        .arg(reference)
        .args(["-lavfi", "[0:v]setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709,scale=1280:720,setpts=PTS-STARTPTS[a];[1:v]setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709,scale=1280:720,setpts=PTS-STARTPTS[b];[a][b]ssim", "-f", "null", "-"])
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&out.stderr);
    log.split("All:").nth(1).and_then(|v| v.split_whitespace().next()).and_then(|v| v.parse().ok()).unwrap_or(0.0)
}

#[test]
#[ignore = "opt-in: exports a 4K clip with every available encoder (slow, needs a real GPU)"]
fn export_with_every_available_encoder() {
    let mut engine = MediaEngine::default();
    let dir = std::env::temp_dir().join(format!("dogsc-export-acceptance-{}", dogsc_core::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("source.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=3840x2160:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "8", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest"])
        .arg(&source)
        .status()
        .unwrap();
    assert!(status.success());
    let info = engine.probe(&source).unwrap();
    // A plain edit (no zoom) for fidelity against the source, and an edit with
    // a zoom and two segments for the effect path.
    let plain = Project::new("plain", source.to_string_lossy(), info.duration, info.width, info.height, info.fps);
    let mut edited = plain.clone();
    let mut fast = Segment::new(4.0, 2.0);
    fast.playback_rate = 2.0;
    edited.segments = vec![Segment::new(0.0, 4.0), fast];
    edited.zooms.push(Zoom::new(1.0, 2.0, 2.0, 0.6, 0.4));
    println!("| encoder | plain export | SSIM vs source | size | edited export | fallback |");
    println!("|---|---|---|---|---|---|");
    for encoder in ["libx264", "h264_nvenc", "h264_qsv", "h264_amf"] {
        if encoder != "libx264" && !encoder_works(&engine, encoder) {
            println!("| {encoder} | unavailable on this machine | | | | |");
            continue;
        }
        engine.encoder = Some(encoder.into());
        let mut row = vec![encoder.to_string()];
        let mut fallback = false;
        for (name, project) in [("plain", &plain), ("edited", &edited)] {
            let output = dir.join(format!("{name}-{encoder}.mp4"));
            let options = ExportOptions { output_path: output.to_string_lossy().into_owned(), width: 3840, height: 2160, fps: 30, audio_only: false , quality: Default::default()};
            let messages = Mutex::new(Vec::new());
            let started = Instant::now();
            let result = engine.export_project(project, &options, Arc::new(AtomicBool::new(false)), |p| messages.lock().unwrap().push(p.message));
            let seconds = started.elapsed().as_secs_f64();
            fallback |= messages.lock().unwrap().iter().any(|m| m.contains("retrying"));
            match result {
                Ok(_) => {
                    let out = engine.probe(&output).unwrap();
                    row.push(format!("{seconds:.1}s ({:.1}s video)", out.duration));
                    if name == "plain" {
                        row.push(format!("{:.4}", ssim(&engine, &output, &source)));
                        row.push(format!("{:.1} MB", std::fs::metadata(&output).unwrap().len() as f64 / 1e6));
                    }
                    assert!((out.duration - if name == "plain" { 8.0 } else { 5.0 }).abs() < 0.2, "{encoder} {name} duration {}", out.duration);
                }
                Err(error) => {
                    row.push(format!("FAILED: {}", error.lines().next().unwrap_or("")));
                    if name == "plain" {
                        row.push(String::new());
                        row.push(String::new());
                    }
                }
            }
        }
        row.push(if fallback { "yes (software retry)".into() } else { "no".into() });
        println!("| {} |", row.join(" | "));
    }
    let _ = std::fs::remove_dir_all(&dir);
}
