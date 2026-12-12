//! The opening (macOS `OpeningSequence`): the screen, camera and stickers
//! enter one after another from off the canvas.
use crate::*;

/// Every element keeps at least this much motion inside the opening.
pub const MINIMUM_ELEMENT_DURATION: f64 = 0.18;
pub const OPENING_ELEMENTS: [&str; 3] = ["screen", "camera", "stickers"];

/// One element's opening transform at one time. `offset` is in fractions of
/// the canvas (x of its width, y of its height).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpeningSample {
    pub opacity: f64,
    pub scale: f64,
    pub offset: (f64, f64),
    pub rotation_x: f64,
    pub rotation_y: f64,
    pub perspective: f64,
}
impl OpeningSample {
    pub const IDENTITY: Self = Self { opacity: 1.0, scale: 1.0, offset: (0.0, 0.0), rotation_x: 0.0, rotation_y: 0.0, perspective: 0.0 };
    /// A rectangle (x, y, w, h) scaled about its centre and moved by `offset`
    /// on a `width` × `height` canvas.
    pub fn rect(&self, [x, y, w, h]: [f64; 4], width: f64, height: f64) -> [f64; 4] {
        let (nw, nh) = (w * self.scale, h * self.scale);
        [x + w / 2.0 - nw / 2.0 + self.offset.0 * width, y + h / 2.0 - nh / 2.0 + self.offset.1 * height, nw, nh]
    }
}

impl Intro {
    pub fn curve(&self) -> ElementCurve {
        self.motion_curve
    }
    fn clamped_duration(&self) -> f64 {
        if self.duration.is_finite() { self.duration.clamp(0.4, 8.0) } else { 2.2 }
    }
    fn maximum_stagger(&self, count: usize) -> f64 {
        if count <= 1 {
            return 1.2;
        }
        ((self.clamped_duration() - MINIMUM_ELEMENT_DURATION).max(0.0) / (count - 1) as f64).min(1.2)
    }
    /// Includes the stickers' entrances (stickers at the start do not fade in twice).
    pub fn animates_stickers(&self) -> bool {
        self.enabled && self.included_elements.iter().any(|e| e == "stickers")
    }
}

impl Project {
    /// The elements the opening animates, in order: the screen always, the
    /// camera when it is shown, stickers when one is shown from the start.
    pub fn opening_elements(&self) -> Vec<&'static str> {
        let has_camera = self.camera.enabled && !self.resolve_source(self.segments.first().and_then(|s| s.source_id.as_deref())).map(|s| s.camera.source_path.is_empty()).unwrap_or(true);
        let has_sticker = self.stickers.iter().any(|s| s.start <= 0.000_1 && s.start + s.duration > 0.000_1);
        let mut order: Vec<&'static str> = vec![];
        for e in self.intro.element_order.iter().filter_map(|e| OPENING_ELEMENTS.iter().find(|k| *k == e)) {
            if !order.contains(e) {
                order.push(e);
            }
        }
        for e in OPENING_ELEMENTS {
            if !order.contains(&e) {
                order.push(e);
            }
        }
        order
            .into_iter()
            .filter(|e| self.intro.included_elements.iter().any(|i| i == e))
            .filter(|e| match *e {
                "camera" => has_camera,
                "stickers" => has_sticker,
                _ => true,
            })
            .collect()
    }

    /// `element`'s opening transform at `time`.
    pub fn opening_sample(&self, element: &str, time: f64) -> OpeningSample {
        let intro = &self.intro;
        let duration = intro.clamped_duration();
        if !intro.enabled || !(time < duration) {
            return OpeningSample::IDENTITY;
        }
        let active = self.opening_elements();
        let Some(index) = active.iter().position(|e| *e == element) else { return OpeningSample::IDENTITY };
        let included = intro.included_elements.iter().filter(|e| OPENING_ELEMENTS.contains(&e.as_str())).count();
        let stagger = if intro.stagger.is_finite() { intro.stagger } else { 0.16 }.clamp(0.0, intro.maximum_stagger(included));
        let stagger = stagger.min(intro.maximum_stagger(active.len()));
        let last_delay = stagger * active.len().saturating_sub(1) as f64;
        let item = (duration - last_delay).max(MINIMUM_ELEMENT_DURATION);
        let start = stagger * index as f64;
        let linear = ((time - start) / item).clamp(0.0, 1.0);
        let curve = intro.curve();
        let eased = curve.progress_with_custom(intro.custom_curve, linear);
        let opacity = curve.progress_with_custom(intro.custom_curve, (linear * 1.65).min(1.0));
        let remaining = 1.0 - eased;
        // The 3D pose stays visible after the card enters the canvas.
        let rotation_remaining = (1.0 - linear).powf(1.5);
        let overshoot = 1.0 + 1.35 * (linear - 1.0).powi(3) + 0.35 * (linear - 1.0).powi(2);
        let (scale_start, offset, rx, ry, perspective) = match (intro.preset.as_str(), element) {
            ("converge", "screen") => (0.72, (-1.05, -0.62), 0.0, 0.0, 0.0),
            ("converge", "camera") => (0.58, (1.12, 0.72), 0.0, 0.0, 0.0),
            ("converge", _) => (0.62, (-1.30, -0.70), 0.0, 0.0, 0.0),
            ("sideSlide", "screen") => (0.94, (-1.12, 0.0), 0.0, 0.0, 0.0),
            ("sideSlide", "camera") => (0.88, (1.15, 0.0), 0.0, 0.0, 0.0),
            ("sideSlide", _) => (0.9, (-1.35, 0.0), 0.0, 0.0, 0.0),
            (_, "screen") => (0.80, (-1.05, 0.08), 9.0 * rotation_remaining, -22.0 * rotation_remaining, 0.72 * rotation_remaining),
            (_, "camera") => (0.72, (1.10, 0.16), 0.0, 0.0, 0.0),
            (_, _) => (0.76, (-1.30, -0.12), 0.0, 0.0, 0.0),
        };
        let settled = overshoot.clamp(0.0, 1.04);
        OpeningSample {
            opacity,
            scale: scale_start + (settled - scale_start) * eased,
            offset: (offset.0 * remaining, offset.1 * remaining),
            rotation_x: rx,
            rotation_y: ry,
            perspective,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn elements_enter_in_turn_from_off_the_canvas() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.intro.enabled = true;
        p.intro.preset = "sideSlide".into();
        p.stickers = vec![Sticker { start: 0.0, duration: 3.0, source_path: "a.png".into(), ..Default::default() }];
        assert_eq!(p.opening_elements(), vec!["screen", "stickers"]);
        let screen = p.opening_sample("screen", 0.0);
        assert!((screen.offset.0 + 1.12).abs() < 1e-12 && screen.opacity == 0.0);
        // The stickers start one stagger later.
        assert_eq!(p.opening_sample("stickers", 0.16).opacity, 0.0);
        assert!(p.opening_sample("stickers", 0.5).opacity > 0.0);
        assert_eq!(p.opening_sample("screen", 2.2), OpeningSample::IDENTITY);
        // The screen settles back to its own size after a slight overshoot.
        let late = p.opening_sample("screen", 2.0);
        assert!(late.scale > 1.0 && late.scale <= 1.04, "{}", late.scale);
    }
}
