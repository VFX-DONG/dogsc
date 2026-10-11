//! Real FFmpeg renders for the cursor style library, click styles and background blur.
use dogsc_core::{Extra, PointerEvent, Project};
use dogsc_media::MediaEngine;
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "dogsc-{name}-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}
fn ffmpeg(e: &MediaEngine, args: &[&str], output: &Path) {
    let out = Command::new(&e.ffmpeg).args(["-v", "error", "-y"]).args(args).arg(output).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}
fn pixels(e: &MediaEngine, path: &Path) -> Vec<u8> {
    let out = Command::new(&e.ffmpeg)
        .args(["-v", "error", "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"])
        .output()
        .unwrap();
    assert!(out.status.success());
    out.stdout
}
fn at(p: &[u8], w: usize, x: usize, y: usize) -> [u8; 3] {
    p[(y * w + x) * 3..(y * w + x) * 3 + 3].try_into().unwrap()
}
fn gray_source(e: &MediaEngine, path: &Path) {
    ffmpeg(e, &["-f", "lavfi", "-i", "color=0x404040:s=320x180:r=30", "-t", "1", "-c:v", "libx264"], path);
}
fn pointer(kind: &str) -> Vec<PointerEvent> {
    vec![PointerEvent { time: 0.0, x: 0.5, y: 0.5, kind: kind.into(), extra: Extra::new() }]
}

#[test]
fn background_blur_softens_image_backgrounds_without_dark_edges() {
    let e = MediaEngine::default();
    assert!(e.capabilities().ffmpeg);
    let dir = std::env::var("DOGSC_TEST_KEEP").map(PathBuf::from).unwrap_or_else(|_| temp_dir("background-blur"));
    std::fs::create_dir_all(&dir).unwrap();
    let checker = dir.join("checker.png");
    ffmpeg(&e, &["-f", "lavfi", "-i", "nullsrc=s=640x360,geq=lum='if(mod(floor(X/20)+floor(Y/20)\\,2)\\,235\\,20)':cb=128:cr=128", "-frames:v", "1"], &checker);
    let src = dir.join("screen.mp4");
    gray_source(&e, &src);
    let mut p = Project::new("blur", src.to_string_lossy(), 1.0, 320, 180, 30.0);
    p.canvas.padding = 70.0;
    p.canvas.shadow = 0.0;
    p.canvas.background = format!("image:{}", checker.to_string_lossy());
    p.cursor.visible = false;
    let contrast = |rgb: &[u8]| {
        // Background strip above the screen and the four corners.
        let mut values = vec![];
        for y in 1..9 {
            for x in 20..300 {
                values.push(f64::from(at(rgb, 320, x, y)[0]));
            }
        }
        let mean = values.iter().sum::<f64>() / values.len() as f64;
        (values.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / values.len() as f64).sqrt()
    };
    let sharp_path = dir.join("sharp.png");
    e.render_project_frame(&p, 0.2, &sharp_path, 320, 180).unwrap();
    let sharp = pixels(&e, &sharp_path);
    p.canvas.background_blur = 48.0;
    let blurred_path = dir.join("blurred.png");
    e.render_project_frame(&p, 0.2, &blurred_path, 320, 180).unwrap();
    let blurred = pixels(&e, &blurred_path);
    eprintln!("contrast sharp {} blurred {}", contrast(&sharp), contrast(&blurred));
    assert!(contrast(&sharp) > 60.0, "checker must be visible: {}", contrast(&sharp));
    assert!(contrast(&blurred) < 15.0, "blur must soften the checker: {}", contrast(&blurred));
    for (x, y) in [(0, 0), (319, 0), (0, 179), (319, 179)] {
        let c = at(&blurred, 320, x, y)[0];
        assert!((80..=180).contains(&c), "edge {x},{y} kept image content, got {c}");
    }
    // Blur never applies to colour backgrounds.
    p.canvas.background = "#336699".into();
    let colour_path = dir.join("colour.png");
    e.render_project_frame(&p, 0.2, &colour_path, 320, 180).unwrap();
    let colour = at(&pixels(&e, &colour_path), 320, 5, 5);
    assert!(colour[2] > colour[0] + 60, "{colour:?}");
}

#[test]
fn cursor_styles_and_click_styles_render_in_export() {
    let e = MediaEngine::default();
    let dir = temp_dir("cursor-styles");
    let src = dir.join("screen.mp4");
    gray_source(&e, &src);
    let mut p = Project::new("cursor", src.to_string_lossy(), 1.0, 320, 180, 30.0);
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.size = 96.0;
    p.cursor.click_effect = false;
    p.pointer_events = pointer("move");
    let render = |p: &Project, name: &str, time: f64| {
        let path = dir.join(format!("{name}.png"));
        e.render_project_frame(p, time, &path, 320, 180).unwrap();
        pixels(&e, &path)
    };
    // Box side is 96 * 180/1080 = 16 px. The white arrow's tip is on the pointer (160,90).
    let arrow = render(&p, "arrow", 0.2);
    let body = at(&arrow, 320, 162, 96);
    assert!(body.iter().all(|&v| v > 200), "arrow body below-right of the hotspot: {body:?}");
    let before_tip = at(&arrow, 320, 156, 86);
    assert!(before_tip.iter().all(|&v| v < 90), "nothing up-left of the hotspot: {before_tip:?}");
    // The touch dot is centred on the pointer and drawn light grey.
    p.cursor.style = "touch-dot".into();
    let dot = render(&p, "touch-dot", 0.2);
    let centre = at(&dot, 320, 160, 90);
    assert!((150..=215).contains(&centre[0]), "touch dot centre {centre:?}");
    let left = at(&dot, 320, 155, 90);
    assert!(left[0] > 120, "touch dot is symmetric around the pointer: {left:?}");
    // Glow click feedback tints the area around the hotspot with the click colour.
    // Click feedback fades with the cursor, as in the preview, so the cursor stays visible.
    p.cursor.style = "arrow".into();
    p.cursor.click_effect = true;
    p.cursor.click_style = "glow".into();
    p.cursor.click_color = "#ff0000".into();
    p.cursor.click_alpha = 1.0;
    p.pointer_events = pointer("leftClick");
    let glow = render(&p, "glow", 0.05);
    let near = at(&glow, 320, 156, 90);
    assert!(near[0] > near[1] + 60, "glow is red near the hotspot: {near:?}");
    let far = at(&glow, 320, 160, 40);
    assert!(far[0].abs_diff(far[1]) < 12, "glow fades with distance: {far:?}");
    // Tilt only rotates the sprite; a still pointer stays upright.
    p.cursor.click_effect = false;
    p.cursor.tilt = 3.0;
    p.pointer_events = pointer("move");
    assert_eq!(render(&p, "tilt-still", 0.2), arrow);
}
