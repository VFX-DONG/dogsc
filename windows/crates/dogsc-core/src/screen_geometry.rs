//! Where the screen card is drawn at one time, in output pixels (macOS
//! `CompositionSceneEvaluator` and `ScreenMotionTrack.sampleLayout`): its
//! 3D motion placed in pixels, the zoom scaling the whole card, and the
//! perspective projection about the motion's anchor.
use crate::*;

/// One screen 3D state: position 0...1 (placement across the canvas, or a
/// point of interest when framed), scale, rotations (degrees), perspective.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenState {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub rotation_x: f64,
    pub rotation_y: f64,
    pub rotation_z: f64,
    pub perspective: f64,
}

/// What positions mean: the project's placement (edge values keep the whole
/// card inside the canvas) or a 3D target's point of interest (which moves
/// toward a central safe area as the card grows, and is the 3D pivot).
#[derive(Debug, Clone, Copy, PartialEq)]
enum Framing {
    Placement,
    Focus,
}

/// The canvas and the fitted card at motion scale 1 (output pixels).
#[derive(Debug, Clone, Copy, PartialEq)]
struct AnchorViewport {
    canvas: (f64, f64),
    fitted: (f64, f64),
    border: f64,
    /// The frame's insets at card scale 1: top, right, bottom, left.
    insets: [f64; 4],
}

/// The state, its pixel offset of the content centre from the canvas centre,
/// and the 3D pivot (0...1 of the content).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenLayoutSample {
    pub state: ScreenState,
    pub offset: (f64, f64),
    pub anchor: (f64, f64),
}

fn direct_offset(s: &ScreenState, v: &AnchorViewport, framing: Framing) -> (f64, f64) {
    let (w, h) = (v.fitted.0 * s.scale, v.fitted.1 * s.scale);
    let border = v.border * s.scale;
    // The whole card's bounds: border and frame around the content.
    let [top, right, bottom, left] = v.insets.map(|i| border + i * s.scale);
    let (cw, ch) = v.canvas;
    let (cx, cy) = match framing {
        Framing::Placement => (s.x * (cw - (w + left + right)) + w / 2.0 + left, s.y * (ch - (h + top + bottom)) + h / 2.0 + top),
        Framing::Focus => {
            let (fx, fy) = (s.x.clamp(0.0, 1.0), s.y.clamp(0.0, 1.0));
            // At high zoom the point of interest moves into a central safe
            // area (about 31%/69% at 3x and above); it stays the pivot.
            let recenter = ((s.scale - 1.0) / 2.0).clamp(0.0, 1.0) * 0.62;
            let bx = left + fx * (cw - left - right).max(0.0);
            let by = top + fy * (ch - top - bottom).max(0.0);
            let tx = mix(bx, (cw + left - right) / 2.0, recenter);
            let ty = mix(by, (ch + top - bottom) / 2.0, recenter);
            (tx + (0.5 - fx) * w, ty + (0.5 - fy) * h)
        }
    };
    (cx - cw / 2.0, cy - ch / 2.0)
}

fn layout_sample(s: ScreenState, v: &AnchorViewport, framing: Framing) -> ScreenLayoutSample {
    ScreenLayoutSample { state: s, offset: direct_offset(&s, v, framing), anchor: (s.x, s.y) }
}

#[allow(clippy::too_many_arguments)]
fn interpolate_layout(
    from: ScreenState,
    to: ScreenState,
    progress: f64,
    v: &AnchorViewport,
    from_framing: Framing,
    to_framing: Framing,
    inherited_anchor: Option<(f64, f64)>,
    anchor: (f64, f64),
) -> ScreenLayoutSample {
    let t = progress.clamp(0.0, 1.0);
    // Position in rect space: the scale anchor stays on the line between the
    // two rectangles instead of growing centred and drifting afterwards.
    let axis = |fp: f64, tp: f64, fitted: f64, canvas: f64| {
        let (a, b) = (from.scale * fitted, to.scale * fitted);
        let size = mix(a, b, t);
        let u = mix(fp * (canvas - a), tp * (canvas - b), t);
        let denominator = canvas - size;
        if denominator.abs() > 0.001 { u / denominator } else { mix(fp, tp, t) }
    };
    let state = ScreenState {
        x: axis(from.x, to.x, v.fitted.0, v.canvas.0),
        y: axis(from.y, to.y, v.fitted.1, v.canvas.1),
        scale: mix(from.scale, to.scale, t),
        rotation_x: mix_angle(from.rotation_x, to.rotation_x, t),
        rotation_y: mix_angle(from.rotation_y, to.rotation_y, t),
        rotation_z: mix_angle(from.rotation_z, to.rotation_z, t),
        perspective: mix(from.perspective, to.perspective, t),
    };
    let (a, b) = (direct_offset(&from, v, from_framing), direct_offset(&to, v, to_framing));
    ScreenLayoutSample {
        state,
        offset: (mix(a.0, b.0, t), mix(a.1, b.1, t)),
        // A first entry pivots on its own target from the start; a chained
        // one carries the previous pivot over with the same progress.
        anchor: match inherited_anchor {
            Some(i) => (mix(i.0, anchor.0, t), mix(i.1, anchor.1, t)),
            None => anchor,
        },
    }
}

/// Where the screen card is drawn at one time (output pixels).
#[derive(Debug, Clone, PartialEq)]
pub struct ScreenGeometry {
    /// The 3D motion's state, its card before the zoom, and after.
    pub layout: ScreenLayoutSample,
    pub fitted: [f64; 4],
    pub base: [f64; 4],
    pub card: [f64; 4],
    /// The card covers the canvas (and keeps covering it while zoomed).
    pub covers: bool,
    pub zoom: ZoomViewport,
    /// Card scale (motion × zoom × intro), for radius, border and shadow.
    pub card_scale: f64,
    pub rotation: [f64; 3],
    pub perspective: f64,
    /// The card's corners after the 3D projection, clockwise from top left.
    pub quad: [[f64; 2]; 4],
    pub opacity: f64,
    /// The content's corner radius (output pixels).
    pub radius: f64,
    /// The frame around the content, if any.
    pub decoration: Option<ScreenDecoration>,
}

/// The card's corners rotated about `anchor` (X, then Y, then Z) and seen
/// from 2 × its longer side / perspective (macOS `ScreenProjection`).
pub fn project_card(rect: [f64; 4], rotation: [f64; 3], perspective: f64, anchor: (f64, f64)) -> [[f64; 2]; 4] {
    project_card_within(rect, (rect[2], rect[3]), rotation, perspective, anchor)
}
/// `project_card` of a rectangle inside a larger card of `extent` (its
/// framed size), which sets the viewing distance.
pub fn project_card_within(rect: [f64; 4], extent: (f64, f64), rotation: [f64; 3], perspective: f64, anchor: (f64, f64)) -> [[f64; 2]; 4] {
    let [x, y, w, h] = rect;
    let (w, h) = (w.max(0.0), h.max(0.0));
    let pivot = if anchor.0.is_finite() && anchor.1.is_finite() { anchor } else { (x + w / 2.0, y + h / 2.0) };
    let depth = perspective.clamp(0.0, 2.0);
    let distance = if depth > 0.0 { extent.0.max(extent.1).max(0.0).max(1.0) * 2.0 / depth.max(0.000_1) } else { f64::INFINITY };
    let [rx, ry, rz] = rotation.map(f64::to_radians);
    let (sx, cx) = rx.sin_cos();
    let (sy, cy) = ry.sin_cos();
    let (sz, cz) = rz.sin_cos();
    let point = |px: f64, py: f64| {
        let (y1, z1) = (py * cx, py * sx);
        let (x2, z2) = (px * cy + z1 * sy, -px * sy + z1 * cy);
        let (x3, y3) = (x2 * cz - y1 * sz, x2 * sz + y1 * cz);
        let k = if distance.is_finite() { distance / (distance - z2).max(distance * 0.12) } else { 1.0 };
        [pivot.0 + x3 * k, pivot.1 + y3 * k]
    };
    [
        point(x - pivot.0, y - pivot.1),
        point(x + w - pivot.0, y - pivot.1),
        point(x + w - pivot.0, y + h - pivot.1),
        point(x - pivot.0, y + h - pivot.1),
    ]
}

impl Project {
    /// The screen's 3D state at `time` with its pixel offset and pivot, for
    /// a canvas of `width` × `height` whose fitted card is `fitted`.
    fn screen_layout(&self, time: f64, viewport: &AnchorViewport) -> ScreenLayoutSample {
        let base = ScreenState {
            x: self.canvas.position_x,
            y: self.canvas.position_y,
            scale: self.canvas.scale,
            rotation_x: 0.0,
            rotation_y: 0.0,
            rotation_z: 0.0,
            perspective: 0.65,
        };
        let (order, timings) = self.screen_timings();
        let target = |k: usize| {
            let m = &self.screen_motions[order[k]];
            ScreenState { x: m.x, y: m.y, scale: m.scale, rotation_x: m.rotation_x, rotation_y: m.rotation_y, rotation_z: m.rotation_z, perspective: m.perspective }
        };
        let state = |index: Option<usize>| match index {
            None => (base, Framing::Placement),
            Some(k) => (target(k), Framing::Focus),
        };
        match sample_track(&timings, time, &self.motion) {
            TrackSample::State(index) => {
                let (s, framing) = state(index);
                layout_sample(s, viewport, framing)
            }
            TrackSample::Mix { from, to, progress } => {
                let ((a, af), (b, bf)) = (state(from), state(to));
                let inherited = (af == Framing::Focus).then_some((a.x, a.y));
                // A return keeps the pivot of the clip it leaves.
                let anchor = if to.is_some() { (b.x, b.y) } else { (a.x, a.y) };
                interpolate_layout(a, b, progress, viewport, af, bf, if to.is_some() { inherited } else { None }, anchor)
            }
        }
    }

    /// The content's size fitted inside the padding on a `width` × `height` canvas.
    pub fn screen_fitted(&self, width: f64, height: f64) -> CoreResult<(f64, f64)> {
        let layout = self.layout_unchecked(width, height)?;
        let aspect = self.cropped_aspect().max(0.01);
        let (aw, ah) = ((width - 2.0 * layout.padding).max(2.0), (height - 2.0 * layout.padding).max(2.0));
        let fw = aw.min(ah * aspect);
        Ok((fw, fw / aspect))
    }
    /// The frame of a card at rest (the canvas' scale, no motion or zoom) with
    /// its content at the origin, `resolution` times larger: the picture the
    /// moving card's chrome is drawn from.
    pub fn rest_decoration(&self, width: f64, height: f64, resolution: f64) -> CoreResult<Option<ScreenDecoration>> {
        let (fw, fh) = self.screen_fitted(width, height)?;
        let scale = self.canvas.scale.clamp(0.2, 4.0) * resolution;
        Ok(self.screen_decoration([0.0, 0.0, fw * scale, fh * scale], (fw, fh), Project::style_scale(width, height), scale))
    }
    /// Where the screen card is drawn at `time` on a `width` × `height` canvas.
    pub fn screen_geometry(&self, time: f64, width: f64, height: f64, zooms: &ZoomTrack) -> CoreResult<ScreenGeometry> {
        let layout = self.layout_unchecked(width, height)?;
        let (fw, fh) = self.screen_fitted(width, height)?;
        let fitted = [(width - fw) / 2.0, (height - fh) / 2.0, fw, fh];
        let style_scale = Project::style_scale(width, height);
        let c = &self.canvas;
        let insets = decoration_insets(&c.frame_style, c.frame_scale, c.toolbar_scale, (fw, fh), style_scale);
        let viewport = AnchorViewport { canvas: (width, height), fitted: (fw, fh), border: layout.border_width, insets };
        let sample = self.screen_layout(time, &viewport);
        let manual = sample.state.scale.clamp(0.2, 4.0);
        let (w, h) = (fw * manual, fh * manual);
        let base = [fitted[0] + fw / 2.0 - w / 2.0 + sample.offset.0, fitted[1] + fh / 2.0 - h / 2.0 + sample.offset.1, w, h];
        // A card covering the canvas zooms within it (and keeps covering it).
        // Even-pixel preview rounding can introduce <= 1px edge slack when padding is 0;
        // tolerate up to 2px so preview and overlay agree on full-bleed framing.
        let tolerance = if layout.padding <= 1e-6 { 2.0 } else { width.max(height) * 1e-9 };
        let covers = frame_kind(&layout.frame_style).is_none()
            && !self.screen_motion_active(time)
            && base[0] <= tolerance
            && base[1] <= tolerance
            && base[0] + base[2] >= width - tolerance
            && base[1] + base[3] >= height - tolerance;
        let covering = covers.then(|| [-base[0] / base[2], -base[1] / base[3], width / base[2], height / base[3]]);
        let (_, zoom) = zooms.viewport_covering(time, covering);
        let z = zoom.scale;
        // Magnified about the whole card's centre: a top toolbar does not
        // push the content away.
        let growth = manual * (z - 1.0) / 2.0;
        let [top, right, bottom, left] = insets;
        let mut card = [
            base[0] + base[2] / 2.0 - base[2] * z / 2.0 + zoom.translation.0 * base[2] + (left - right) * growth,
            base[1] + base[3] / 2.0 - base[3] * z / 2.0 + zoom.translation.1 * base[3] + (top - bottom) * growth,
            base[2] * z,
            base[3] * z,
        ];
        let mut rotation = [sample.state.rotation_x.clamp(-89.0, 89.0), sample.state.rotation_y.clamp(-89.0, 89.0), sample.state.rotation_z];
        let mut perspective = sample.state.perspective.clamp(0.0, 2.0);
        // The opening moves, scales, tilts and fades the card.
        let opening = self.opening_sample("screen", time);
        card = opening.rect(card, width, height);
        let card_scale = manual * z * opening.scale;
        rotation[0] += opening.rotation_x;
        rotation[1] += opening.rotation_y;
        perspective = (perspective + opening.perspective).clamp(0.0, 2.0);
        let opacity = opening.opacity;
        let anchor = (card[0] + card[2] * sample.anchor.0, card[1] + card[3] * sample.anchor.1);
        let decoration = self.screen_decoration(card, (fw, fh), style_scale, card_scale);
        // The framed card is what turns in 3D (its size sets the distance).
        let extent = decoration.as_ref().map(|d| (d.outer[2], d.outer[3])).unwrap_or((card[2], card[3]));
        let quad = project_card_within(card, extent, rotation, perspective, anchor);
        let radius = match &decoration {
            Some(d) => d.content_radius,
            None if covers => 0.0,
            None => (layout.corner_radius * card_scale).min(card[2].min(card[3]) / 2.0),
        };
        Ok(ScreenGeometry { layout: sample, fitted, base, card, covers, zoom, card_scale, rotation, perspective, quad, opacity, radius, decoration })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unmoved_card_matches_the_canvas_layout_and_projects_to_itself() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.canvas.padding = 100.0;
        p.canvas.position_x = 0.2;
        let g = p.screen_geometry(1.0, 1920.0, 1080.0, &ZoomTrack::new(&p)).unwrap();
        let l = p.canvas_layout(1920.0, 1080.0).unwrap();
        assert!((g.base[0] - l.left).abs() < 1e-9 && (g.base[1] - l.top).abs() < 1e-9 && (g.base[2] - l.width).abs() < 1e-9);
        assert_eq!(g.base, g.card);
        let [x, y, w, h] = g.card;
        let expected = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        for (a, b) in g.quad.iter().zip(expected) {
            assert!((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9);
        }
    }
    #[test]
    fn tilt_pivots_on_the_motion_target_and_large_targets_recentre() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.screen_motions = vec![ScreenMotion { start: 0.0, duration: 5.0, transition: 0.0, x: 0.0, y: 0.0, scale: 3.0, rotation_y: 30.0, ..Default::default() }];
        let g = p.screen_geometry(1.0, 1920.0, 1080.0, &ZoomTrack::new(&p)).unwrap();
        // The top-left content point is the pivot: it does not move.
        assert!((g.quad[0][0] - g.card[0]).abs() < 1e-9 && (g.quad[0][1] - g.card[1]).abs() < 1e-9);
        // At 3x it sits at 31% of the canvas.
        assert!((g.card[0] - 1920.0 * 0.31).abs() < 1e-6, "{:?}", g.card);
        assert!(!g.covers);
    }
}
