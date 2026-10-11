use dogsc_core::*;
#[test]
fn border_and_shadow_never_change_content_geometry() {
    let mut p = Project::new("layout", "source.mp4", 2.0, 1920, 1080, 30.0);
    for (w, h) in [(1920.0, 1080.0), (1080.0, 1920.0), (800.0, 800.0)] {
        let before = p.canvas_layout(w, h).unwrap();
        p.canvas.border_width = 60.0;
        p.canvas.shadow = 80.0;
        let after = p.canvas_layout(w, h).unwrap();
        assert_eq!(
            (before.left, before.top, before.width, before.height),
            (after.left, after.top, after.width, after.height)
        );
        p.canvas.border_width = 0.0;
        p.canvas.shadow = 0.0;
    }
}
#[test]
fn click_ripple_uses_uniform_pixel_diameter_and_centered_stroke() {
    for height in [180.0, 320.0, 1080.0, 2160.0] {
        for scale in [0.2, 1.0, 2.0] {
            let g = click_ripple_geometry(30.0, height, scale);
            assert!((g.radius - 30.0 * height / 1080.0 * scale).abs() < 1e-9);
            assert!((g.diameter - 2.0 * g.radius - g.stroke_width).abs() < 1e-9);
        }
    }
}
