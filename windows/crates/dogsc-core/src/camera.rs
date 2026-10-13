//! The camera picture-in-picture (macOS `CameraMotionTrack` and
//! `evaluateCamera`): shaped, placed and sized on the canvas, following its
//! motions and the screen's zoom, filled with the camera picture.
use crate::*;

/// A camera layout: placement fraction (0...1 across the free canvas),
/// height as a fraction of the canvas' shorter side, shape and roundness.
#[derive(Debug, Clone, PartialEq)]
pub struct CameraState {
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub roundness: f64,
    pub opacity: f64,
    /// square, circle, horizontal, vertical, original or fullscreen.
    pub shape: String,
}

/// A layout resolved into continuous values, so shape changes interpolate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CameraSample {
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub aspect: f64,
    pub corner: f64,
    pub fullscreen: f64,
    pub opacity: f64,
}

/// The camera on a canvas (output pixels).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CameraGeometry {
    pub rect: [f64; 4],
    pub radius: f64,
    pub border: f64,
    pub opacity: f64,
    /// Shadow opacity, Gaussian sigma and downward offset (pixels).
    pub shadow: Option<(f64, f64, f64)>,
    /// The visible part of the camera picture (x, y, w, h as fractions of it),
    /// before mirroring.
    pub content: [f64; 4],
    pub mirrored: bool,
    pub fullscreen: f64,
}

fn resolve(s: &CameraState, camera_aspect: f64, canvas_aspect: f64) -> CameraSample {
    let r = s.roundness.clamp(0.0, 1.0);
    let (aspect, corner, fullscreen) = match s.shape.as_str() {
        "fullscreen" => (canvas_aspect.max(0.01), 0.0, 1.0),
        "circle" => (1.0, 0.5, 0.0),
        "horizontal" => (1.5, 0.5 * r, 0.0),
        "vertical" => (0.72, 0.5 * r, 0.0),
        "original" => (camera_aspect.max(0.01), 0.5 * r, 0.0),
        _ => (1.0, 0.5 * r, 0.0),
    };
    CameraSample { x: s.x, y: s.y, size: s.size, aspect, corner, fullscreen, opacity: s.opacity }
}

/// Hidden ends fade in place; otherwise every value interpolates.
fn transition(from: CameraSample, to: CameraSample, progress: f64) -> CameraSample {
    let t = progress.clamp(0.0, 1.0);
    if to.opacity < 0.01 {
        return CameraSample { opacity: mix(from.opacity, 0.0, t), ..from };
    }
    if from.opacity < 0.01 {
        return CameraSample { opacity: mix(0.0, to.opacity, t), ..to };
    }
    CameraSample {
        x: mix(from.x, to.x, t),
        y: mix(from.y, to.y, t),
        size: mix(from.size, to.size, t),
        aspect: mix(from.aspect, to.aspect, t),
        corner: mix(from.corner, to.corner, t),
        fullscreen: mix(from.fullscreen, to.fullscreen, t),
        opacity: mix(from.opacity, to.opacity, t),
    }
}

/// An older Windows layout (centre, side as a fraction of the canvas width,
/// circle/square/rounded) as the macOS layout drawing the same square.
fn from_legacy(s: &CameraState, width: f64, height: f64) -> CameraState {
    let base = width.min(height).max(1.0);
    let side = width * s.size;
    let place = |centre: f64, extent: f64| if (extent - side).abs() > 1e-9 { (centre * extent - side / 2.0) / (extent - side) } else { 0.5 };
    let (shape, roundness) = match s.shape.as_str() {
        "circle" => ("circle", s.roundness),
        "rounded" => ("square", (s.roundness.clamp(0.0, 0.5) * 2.0).min(1.0)),
        "fullscreen" => ("fullscreen", 0.0),
        _ => ("square", 0.0),
    };
    CameraState { x: place(s.x, width), y: place(s.y, height), size: side / base, roundness, opacity: s.opacity, shape: shape.into() }
}

/// The visible part of a `aspect` picture filling `w` × `h` (aspect fill with
/// a 1% overscan, zoomed by `scale`, panned to `focus`).
pub fn camera_content(aspect: f64, w: f64, h: f64, focus: (f64, f64), scale: f64) -> [f64; 4] {
    let (sw, sh) = (aspect.max(0.01), 1.0);
    let zoom = if scale.is_finite() { scale.clamp(1.0, 4.0) } else { 1.0 };
    let k = (w / sw).max(h / sh) * 1.01 * zoom;
    let (vw, vh) = (w / k, h / k);
    let fx = if focus.0.is_finite() { focus.0.clamp(0.0, 1.0) } else { 0.5 };
    let fy = if focus.1.is_finite() { focus.1.clamp(0.0, 1.0) } else { 0.5 };
    [(sw - vw) * fx / sw, (sh - vh) * fy / sh, vw / sw, vh / sh]
}

impl Camera {
    /// Values in the macOS layout (`placement` fraction) rather than an
    /// older Windows centre.
    pub fn is_placed(&self) -> bool {
        self.placement == "fraction"
    }
}

impl Project {
    /// The camera at output `time` on a `width` × `height` canvas, for a
    /// camera picture of `camera_aspect`, while the screen zooms by `zoom_scale`.
    pub fn camera_geometry(&self, time: f64, width: f64, height: f64, zoom_scale: f64, camera_aspect: f64) -> CameraGeometry {
        let c = &self.camera;
        let (w, h) = (width.max(2.0), height.max(2.0));
        let style = w.min(h).max(1.0) / 1080.0;
        let base_state = CameraState { x: c.x, y: c.y, size: c.size, roundness: c.roundness, opacity: 1.0, shape: c.shape.clone() };
        let (order, timings) = self.camera_timings();
        let state = |index: Option<usize>| -> CameraState {
            let s = match index {
                None => base_state.clone(),
                Some(k) => {
                    let m = &self.camera_motions[order[k]];
                    CameraState { x: m.x, y: m.y, size: m.size, roundness: m.roundness, opacity: m.opacity, shape: m.shape.clone() }
                }
            };
            if c.is_placed() { s } else { from_legacy(&s, w, h) }
        };
        let resolved = |index: Option<usize>| resolve(&state(index), camera_aspect, w / h);
        let sample = match sample_track(&timings, time, &self.motion) {
            TrackSample::State(index) => resolved(index),
            TrackSample::Mix { from, to, progress } => transition(resolved(from), resolved(to), progress),
        };
        let base = w.min(h);
        let zoom_progress = ((zoom_scale - 1.0) / 0.565).clamp(0.0, 1.0);
        let zoom = 1.0 + (c.scale_during_zoom - 1.0) * zoom_progress;
        let preferred_h = (base * sample.size * zoom).max(72.0 * style).min(base * 1.2);
        let preferred_w = preferred_h * sample.aspect.max(0.01);
        let fit = 1f64.min(w * 1.2 / preferred_w.max(0.000_1)).min(h * 1.2 / preferred_h.max(0.000_1));
        let (cw, ch) = (preferred_w * fit, preferred_h * fit);
        let (px, py) = (sample.x.clamp(0.0, 1.0), sample.y.clamp(0.0, 1.0));
        let shaped = [px * (w - cw), py * (h - ch), cw, ch];
        let fs = sample.fullscreen.clamp(0.0, 1.0);
        let rect = [mix(shaped[0], 0.0, fs), mix(shaped[1], 0.0, fs), mix(shaped[2], w, fs), mix(shaped[3], h, fs)];
        let radius = rect[2].min(rect[3]) * sample.corner.clamp(0.0, 0.5);
        let border = c.border_width.clamp(0.0, 18.0) * style * (1.0 - fs);
        // The opening moves, scales and fades it.
        let opening = self.opening_sample("camera", time);
        let rect = opening.rect(rect, w, h);
        let focus = (if c.mirrored { 1.0 - c.content_x } else { c.content_x }, c.content_y);
        CameraGeometry {
            rect,
            radius: radius * opening.scale,
            border: border * opening.scale,
            opacity: sample.opacity.clamp(0.0, 1.0) * opening.opacity * c.opacity.clamp(0.0, 1.0),
            shadow: (c.shadow_strength > 0.0).then_some((c.shadow_strength.min(1.0), 14.0 * style, 8.0 * style)),
            content: camera_content(camera_aspect, rect[2], rect[3], focus, c.content_scale),
            mirrored: c.mirrored,
            fullscreen: fs,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn project() -> Project {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.camera = Camera { enabled: true, source_path: "c.mp4".into(), ..Default::default() };
        p
    }
    #[test]
    fn placement_and_size_follow_the_canvas_short_side() {
        let mut p = project();
        (p.camera.x, p.camera.y, p.camera.size, p.camera.shape) = (1.0, 1.0, 0.25, "horizontal".into());
        let g = p.camera_geometry(1.0, 1920.0, 1080.0, 1.0, 16.0 / 9.0);
        assert!((g.rect[3] - 270.0).abs() < 1e-9 && (g.rect[2] - 405.0).abs() < 1e-9);
        assert!((g.rect[0] + g.rect[2] - 1920.0).abs() < 1e-9 && (g.rect[1] + g.rect[3] - 1080.0).abs() < 1e-9);
        // The screen's zoom shrinks it (scale during zoom 0.7, full at 1.565x).
        let zoomed = p.camera_geometry(1.0, 1920.0, 1080.0, 1.565, 16.0 / 9.0);
        assert!((zoomed.rect[3] - 270.0 * 0.7).abs() < 1e-9);
    }
    #[test]
    fn fullscreen_motion_grows_to_the_canvas() {
        let mut p = project();
        p.camera_motions = vec![CameraMotion { start: 1.0, duration: 2.0, transition: 0.0, shape: "fullscreen".into(), ..Default::default() }];
        let g = p.camera_geometry(2.0, 1920.0, 1080.0, 1.0, 16.0 / 9.0);
        assert_eq!(g.rect, [0.0, 0.0, 1920.0, 1080.0]);
        assert_eq!((g.radius, g.border), (0.0, 0.0));
    }
    #[test]
    fn older_windows_cameras_keep_their_square() {
        let mut p = project();
        p.camera.placement = String::new();
        (p.camera.x, p.camera.y, p.camera.size, p.camera.shape) = (0.8, 0.7, 0.2, "circle".into());
        let g = p.camera_geometry(1.0, 1920.0, 1080.0, 1.0, 1.0);
        let side = 1920.0 * 0.2;
        assert!((g.rect[2] - side).abs() < 1e-9 && (g.rect[3] - side).abs() < 1e-9);
        assert!((g.rect[0] + side / 2.0 - 0.8 * 1920.0).abs() < 1e-9 && (g.rect[1] + side / 2.0 - 0.7 * 1080.0).abs() < 1e-9);
        assert!((g.radius - side / 2.0).abs() < 1e-9);
    }
    #[test]
    fn content_fills_with_overscan_and_pans() {
        let c = camera_content(16.0 / 9.0, 100.0, 100.0, (0.0, 0.5), 1.0);
        assert!(c[0].abs() < 1e-12 && (c[2] - 9.0 / 16.0 / 1.01).abs() < 1e-12);
    }
}
