use dogsc_core::{Extra, PointerEvent, Project};
use dogsc_media::{ExportOptions, MediaEngine};
use std::{
    path::Path,
    process::Command,
    sync::{atomic::AtomicBool, Arc},
    time::{SystemTime, UNIX_EPOCH},
};
fn source(e: &MediaEngine, path: &Path, w: u32, h: u32) {
    let out = Command::new(&e.ffmpeg)
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            &format!("color=blue:s={w}x{h}:r=30"),
            "-t",
            "1",
            "-c:v",
            "libx264",
        ])
        .arg(path)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}
fn pixels(e: &MediaEngine, path: &Path) -> Vec<u8> {
    pixels_at(e, path, 0.0)
}
fn pixels_at(e: &MediaEngine, path: &Path, time: f64) -> Vec<u8> {
    let out = Command::new(&e.ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(path)
        .args([
            "-ss",
            &time.to_string(),
            "-frames:v",
            "1",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .unwrap();
    assert!(out.status.success());
    out.stdout
}
fn at(p: &[u8], w: usize, x: usize, y: usize) -> [u8; 3] {
    p[(y * w + x) * 3..(y * w + x) * 3 + 3].try_into().unwrap()
}
#[test]
fn outer_border_preserves_pixels_shadow_tracks_outer_edge_and_click_rings_are_circular() {
    let e = MediaEngine::default();
    assert!(e.capabilities().ffmpeg);
    let dir = std::env::temp_dir().join(format!(
        "dogsc-decoration-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let src = dir.join("wide.mp4");
    source(&e, &src, 320, 180);
    let mut p = Project::new("border", src.to_string_lossy(), 1.0, 320, 180, 30.0);
    p.canvas.padding = 120.0;
    p.canvas.corner_radius = 60.0;
    p.canvas.shadow = 0.0;
    p.canvas.background = "#e0e0e0".into();
    p.canvas.border_width = 0.0;
    p.canvas.border_color = "#ff0000".into();
    p.cursor.visible = false;
    let original = dir.join("original.png");
    e.render_project_frame(&p, 0.3, &original, 320, 180)
        .unwrap();
    let before = pixels(&e, &original);
    p.canvas.border_width = 48.0;
    let bordered = dir.join("bordered.png");
    e.render_project_frame(&p, 0.3, &bordered, 320, 180)
        .unwrap();
    let after = pixels(&e, &bordered);
    // Content left is x36; its edge pixels must remain blue, not be covered or rescaled.
    for (x, y) in [(38, 90), (160, 22), (281, 90), (160, 156)] {
        let a = at(&before, 320, x, y);
        let b = at(&after, 320, x, y);
        assert!(
            a.iter().zip(b).all(|(a, b)| a.abs_diff(b) < 10),
            "content {x},{y}: {a:?} => {b:?}"
        );
        assert!(b[2] > 230 && b[0] < 20);
    }
    let ring = at(&after, 320, 32, 90);
    assert!(ring[0] > 220 && ring[1] < 20, "outer border {ring:?}");
    let outside = at(&after, 320, 24, 90);
    assert!(outside.iter().all(|&v| v > 210), "outside {outside:?}");
    p.canvas.shadow = 60.0;
    let shadow = dir.join("shadow-border.png");
    e.render_project_frame(&p, 0.3, &shadow, 320, 180).unwrap();
    let shadow_border = pixels(&e, &shadow);
    p.canvas.border_width = 0.0;
    let no_border = dir.join("shadow-only.png");
    e.render_project_frame(&p, 0.3, &no_border, 320, 180)
        .unwrap();
    let shadow_only = pixels(&e, &no_border);
    assert!(
        at(&shadow_border, 320, 160, 170)[1] + 5 < at(&shadow_only, 320, 160, 170)[1],
        "shadow must start from outer stroke edge: {:?} vs {:?}",
        at(&shadow_border, 320, 160, 170),
        at(&shadow_only, 320, 160, 170)
    );
    for (w, h) in [(320, 180), (180, 320)] {
        let src = dir.join(format!("source-{w}.mp4"));
        source(&e, &src, w, h);
        let mut p = Project::new("ring", src.to_string_lossy(), 1.0, w, h, 30.0);
        p.canvas.padding = 0.0;
        p.canvas.corner_radius = 0.0;
        p.canvas.shadow = 0.0;
        p.cursor.size = 120.0;
        p.cursor.click_color = "#ff0000".into();
        p.cursor.click_effect = true;
        p.cursor.visible = true;
        p.pointer_events = vec![PointerEvent {
            time: 0.0,
            x: 0.5,
            y: 0.5,
            kind: "leftClick".into(),
            extra: Extra::new(),
        }];
        let out = dir.join(format!("ring-{w}.png"));
        e.render_project_frame(&p, 0.1, &out, w, h).unwrap();
        let rgb = pixels(&e, &out);
        let video = dir.join(format!("ring-{w}.mp4"));
        e.export_project(
            &p,
            &ExportOptions {
                output_path: video.to_string_lossy().into(),
                width: w,
                height: h,
                fps: 30,
                audio_only: false, quality: Default::default(),
            },
            Arc::new(AtomicBool::new(false)),
            |_| {},
        )
        .unwrap();
        let encoded = pixels_at(&e, &video, 0.1);
        let average = rgb
            .iter()
            .zip(&encoded)
            .map(|(a, b)| f64::from(a.abs_diff(*b)))
            .sum::<f64>()
            / rgb.len() as f64;
        assert!(average < 2.0, "PNG/video ripple mismatch: {average}");
        let (mut minx, mut miny, mut maxx, mut maxy) = (w, h, 0, 0);
        let mut count = 0;
        for y in 0..h {
            for x in 0..w {
                let c = at(&rgb, w as usize, x as usize, y as usize);
                if c[0] > 70 && c[1] < 35 && c[2] < 205 {
                    minx = minx.min(x);
                    miny = miny.min(y);
                    maxx = maxx.max(x);
                    maxy = maxy.max(y);
                    count += 1;
                }
            }
        }
        assert!(count > 20, "no visible ripple");
        assert!(
            (maxx - minx).abs_diff(maxy - miny) <= 2,
            "{w}x{h} ripple bounds {minx},{miny}..{maxx},{maxy}"
        );
    }
    if std::env::var_os("DOGSC_KEEP_TEST_OUTPUT").is_some() {
        eprintln!("Decoration evidence: {}", dir.display());
    } else {
        std::fs::remove_dir_all(dir).unwrap();
    }
}
