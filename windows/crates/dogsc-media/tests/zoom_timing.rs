//! Frame timing of the export: output frame n shows source frame n, and a
//! zoom is at the scale the editor shows at n / fps (no one-frame drift).
use dogsc_core::{Project, Segment, Zoom};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};

const W: u32 = 320;
const H: u32 = 180;

fn make(engine: &MediaEngine, filter: &str, output: &Path) {
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!("color=black:s={W}x{H}:r=30:d=3,format=gray,{filter},format=yuv420p"))
        .args(["-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-g", "1"])
        .arg(output)
        .status()
        .unwrap();
    assert!(status.success());
}

/// Gray frames (`crop` region of each) of a video, as their mean values.
fn means(engine: &MediaEngine, video: &Path, crop: &str) -> Vec<f64> {
    let (w, h) = crop.split(':').take(2).map(|v| v.parse::<usize>().unwrap()).fold((0, 0), |(a, _), v| if a == 0 { (v, 0) } else { (a, v) });
    let out = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(video)
        .args(["-vf", &format!("crop={crop},format=gray"), "-f", "rawvideo", "-"])
        .output()
        .unwrap();
    out.stdout.chunks(w * h).map(|f| f.iter().map(|&v| v as f64).sum::<f64>() / f.len() as f64).collect()
}

fn project(source: &Path) -> Project {
    let mut p = Project::new("timing", source.to_string_lossy(), 3.0, W, H, 30.0);
    p.segments = vec![Segment::new(0.0, 3.0)];
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.visible = false;
    p
}

fn export(engine: &MediaEngine, p: &Project, output: &Path) {
    let options = ExportOptions { output_path: output.to_string_lossy().into_owned(), width: W, height: H, fps: 30, audio_only: false , quality: Default::default()};
    engine.export_project(p, &options, Arc::new(AtomicBool::new(false)), |_| {}).unwrap();
}

#[test]
fn export_frames_and_zoom_are_on_time() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("FFmpeg unavailable; skipping media integration test");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-zoom-timing-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();

    // 1. Every frame has its own brightness; a zoom later on keeps the zoom path in use.
    let counter = dir.join("counter.mp4");
    make(&engine, "geq=lum='20+5*N'", &counter);
    let mut p = project(&counter);
    p.zooms = vec![Zoom { id: "z".into(), start: 1.4, duration: 0.6, scale: 1.5, x: 0.5, y: 0.5, transition: 0.2, origin: "manual".into(), focus_effect: None, extra: Default::default() }];
    let out = dir.join("counter-out.mp4");
    export(&engine, &p, &out);
    let source = means(&engine, &counter, &format!("{W}:{H}:0:0"));
    let output = means(&engine, &out, &format!("{W}:{H}:0:0"));
    for n in 1..40 {
        // Brightness stays below 256 for the first 47 frames.
        let best = (0..47).min_by(|&a, &b| (source[a] - output[n]).abs().total_cmp(&(source[b] - output[n]).abs())).unwrap();
        assert_eq!(best, n, "output frame {n} shows source frame {best}");
    }
    // The preview frame (rendered from a slice of the timeline) is the same frame.
    for n in [12usize, 25, 31, 43, 44] {
        let still = dir.join(format!("still-{n}.png"));
        engine.render_project_frame(&p, n as f64 / 30.0, &still, W, H).unwrap();
        let value = means(&engine, &still, &format!("{W}:{H}:0:0"))[0];
        let best = (0..47).min_by(|&a, &b| (source[a] - value).abs().total_cmp(&(source[b] - value).abs())).unwrap();
        assert_eq!(best, n, "preview at frame {n} shows source frame {best}");
    }

    // Clips of 10.4 frames each: frames follow the timeline's rounded clip
    // boundaries instead of drifting by a frame per clip.
    let mut cuts = project(&counter);
    cuts.segments = (0..4).map(|k| Segment::new(11.0 * k as f64 / 30.0, 10.4 / 30.0)).collect();
    let out = dir.join("cuts-out.mp4");
    export(&engine, &cuts, &out);
    let output = means(&engine, &out, &format!("{W}:{H}:0:0"));
    assert_eq!(output.len(), 42, "frames of a 41.6-frame timeline");
    for n in 1..42 {
        let k = (0..4).rev().find(|&k| n as f64 >= (10.4 * k as f64).round()).unwrap();
        let expected = 11 * k + n - (10.4 * k as f64).round() as usize;
        let best = (0..47).min_by(|&a, &b| (source[a] - output[n]).abs().total_cmp(&(source[b] - output[n]).abs())).unwrap();
        assert_eq!(best, expected, "output frame {n} (clip {k}) shows source frame {best}");
    }

    // 2. A horizontal ramp: the left edge of a centred zoom tells its scale.
    let ramp = dir.join("ramp.mp4");
    make(&engine, &format!("geq=lum='16+219*X/{W}'"), &ramp);
    let mut p = project(&ramp);
    let zoom = Zoom { id: "z".into(), start: 0.5, duration: 2.0, scale: 2.0, x: 0.5, y: 0.5, transition: 0.8, origin: "manual".into(), focus_effect: None, extra: Default::default() };
    p.zooms = vec![zoom.clone()];
    let out = dir.join("ramp-out.mp4");
    export(&engine, &p, &out);
    // Column brightness across the middle of each frame; its slope gives the
    // scale (the ramp spans W source pixels), away from resampled edges.
    let rows = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(&out)
        .args(["-vf", &format!("crop={W}:60:0:60,scale={W}:1:flags=area,format=gray"), "-f", "rawvideo", "-"])
        .output()
        .unwrap()
        .stdout;
    let scale_at = |n: usize| {
        let row = &rows[n * W as usize..(n + 1) * W as usize];
        let xs: Vec<f64> = (40..280).map(|x| x as f64).collect();
        let ys: Vec<f64> = (40..280).map(|x| row[x] as f64).collect();
        let (mx, my) = (xs.iter().sum::<f64>() / xs.len() as f64, ys.iter().sum::<f64>() / ys.len() as f64);
        let slope = xs.iter().zip(&ys).map(|(x, y)| (x - mx) * (y - my)).sum::<f64>() / xs.iter().map(|x| (x - mx).powi(2)).sum::<f64>();
        219.0 / (slope * W as f64)
    };
    let expected = |t: f64| {
        if t < zoom.start || t > zoom.start + zoom.duration {
            return 1.0;
        }
        let v = ((t - zoom.start) / zoom.transition).min((zoom.start + zoom.duration - t) / zoom.transition).clamp(0.0, 1.0);
        1.0 + (zoom.scale - 1.0) * v * v * (3.0 - 2.0 * v)
    };
    // Each frame is close to the scale at its own time, and the whole ramp
    // matches its own times far better than times one frame off.
    let (mut own, mut early, mut late) = (0.0, 0.0, 0.0);
    for n in 0..85 {
        let t = n as f64 / 30.0;
        let measured = scale_at(n);
        let error = (measured - expected(t)).abs();
        assert!(error < 0.025, "frame {n}: scale {measured:.3}, expected {:.3}", expected(t));
        own += error;
        early += (measured - expected(t - 1.0 / 30.0)).abs();
        late += (measured - expected(t + 1.0 / 30.0)).abs();
    }
    assert!(own * 2.0 < early && own * 2.0 < late, "zoom drifts: error {own:.3}, one frame early {early:.3}, late {late:.3}");
    let _ = std::fs::remove_dir_all(&dir);
}
