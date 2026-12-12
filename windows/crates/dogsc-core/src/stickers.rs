//! Stickers and timed overlays (macOS `StickerTransitionTrack` and
//! `MosaicClip`): enter and exit animations on three curves, card styling,
//! and the backdrop treatment stickers apply to the picture behind them.
use crate::*;

/// The ease of sticker and opening motion.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ElementCurve {
    /// Slow at both ends (smootherstep).
    Smooth,
    /// Starts decisively, settles gently: 1 − (1 − x)⁴.
    #[default]
    Swift,
    /// A softer ease-out: 1 − (1 − x)³.
    Gentle,
    /// User-authored cubic-bezier curve carried in `custom_curve`.
    Custom,
}
impl ElementCurve {
    pub fn progress(self, value: f64) -> f64 {
        self.progress_with_custom(None, value)
    }
    pub fn progress_with_custom(self, custom_curve: Option<BezierCurve>, value: f64) -> f64 {
        let x = if value.is_finite() { value.clamp(0.0, 1.0) } else { 0.0 };
        match self {
            ElementCurve::Smooth => x * x * x * (x * (x * 6.0 - 15.0) + 10.0),
            ElementCurve::Swift => 1.0 - (1.0 - x).powi(4),
            ElementCurve::Gentle => 1.0 - (1.0 - x).powi(3),
            ElementCurve::Custom => custom_curve.unwrap_or(BezierCurve::CUBIC).value(x),
        }
    }
}

/// A still or animated image over the composed picture.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", from = "StickerRecord")]
pub struct Sticker {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub source_path: String,
    /// Centre, fractions of the canvas.
    pub x: f64,
    pub y: f64,
    /// Width, fraction of the canvas width (height follows the image).
    pub width: f64,
    /// Degrees, clockwise.
    pub rotation: f64,
    pub opacity: f64,
    /// Entrance preset (none, fade, pop, slide…, diagonal slides).
    pub animation: String,
    /// Exit preset; None mirrors the entrance (a slide leaves the other way).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_animation: Option<String>,
    pub animation_curve: ElementCurve,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_curve: Option<BezierCurve>,
    pub enter_duration: f64,
    pub exit_duration: f64,
    /// Card styling in pixels of a 1920-wide canvas.
    pub corner_radius: f64,
    pub border_width: f64,
    pub border_color: String,
    pub shadow_opacity: f64,
    pub shadow_radius: f64,
    pub shadow_offset_x: f64,
    pub shadow_offset_y: f64,
    /// Blur of the picture behind (pixels), while shown.
    pub backdrop_blur: f64,
    pub backdrop_dimming: f64,
    pub backdrop_blur_includes_camera: bool,
    /// Reveal only the canvas background behind it, or hide the camera.
    pub hides_screen: bool,
    pub hides_camera: bool,
    pub layer: i32,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Sticker {
    /// A new sticker, styled as macOS creates one.
    fn default() -> Self {
        Self {
            id: new_id(),
            start: 0.0,
            duration: 3.0,
            source_path: String::new(),
            x: 0.5,
            y: 0.5,
            width: 0.38,
            rotation: 0.0,
            opacity: 1.0,
            animation: "pop".into(),
            exit_animation: None,
            animation_curve: ElementCurve::Swift,
            custom_curve: None,
            enter_duration: 0.7,
            exit_duration: 0.22,
            corner_radius: 18.0,
            border_width: 0.0,
            border_color: "#FFFFFF".into(),
            shadow_opacity: 0.28,
            shadow_radius: 24.0,
            shadow_offset_x: 0.0,
            shadow_offset_y: 10.0,
            backdrop_blur: 20.0,
            backdrop_dimming: 0.0,
            backdrop_blur_includes_camera: false,
            hides_screen: false,
            hides_camera: false,
            layer: 0,
            extra: Extra::new(),
        }
    }
}
/// A stored sticker. Older Windows stickers had one `transition` for both
/// ends and no card styling: they keep their plain look.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StickerRecord {
    #[serde(default = "new_id")]
    id: String,
    #[serde(default)]
    start: f64,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    source_path: String,
    #[serde(default = "half")]
    x: f64,
    #[serde(default = "half")]
    y: f64,
    #[serde(default = "plain_width")]
    width: f64,
    #[serde(default)]
    rotation: f64,
    #[serde(default = "full")]
    opacity: f64,
    #[serde(default = "pop")]
    animation: String,
    #[serde(default)]
    exit_animation: Option<String>,
    #[serde(default)]
    animation_curve: ElementCurve,
    #[serde(default)]
    custom_curve: Option<BezierCurve>,
    #[serde(default)]
    transition: Option<f64>,
    #[serde(default)]
    enter_duration: Option<f64>,
    #[serde(default)]
    exit_duration: Option<f64>,
    #[serde(default)]
    corner_radius: f64,
    #[serde(default)]
    border_width: f64,
    #[serde(default = "white")]
    border_color: String,
    #[serde(default)]
    shadow_opacity: f64,
    #[serde(default)]
    shadow_radius: f64,
    #[serde(default)]
    shadow_offset_x: f64,
    #[serde(default)]
    shadow_offset_y: f64,
    #[serde(default)]
    backdrop_blur: f64,
    #[serde(default)]
    backdrop_dimming: f64,
    #[serde(default)]
    backdrop_blur_includes_camera: bool,
    #[serde(default)]
    hides_screen: bool,
    #[serde(default)]
    hides_camera: bool,
    #[serde(default)]
    layer: i32,
    #[serde(default, flatten)]
    extra: Extra,
}
fn half() -> f64 {
    0.5
}
fn full() -> f64 {
    1.0
}
fn plain_width() -> f64 {
    0.3
}
fn pop() -> String {
    "pop".into()
}
fn white() -> String {
    "#FFFFFF".into()
}
impl From<StickerRecord> for Sticker {
    fn from(r: StickerRecord) -> Self {
        let legacy = r.transition.unwrap_or(0.35);
        Sticker {
            id: r.id,
            start: r.start,
            duration: r.duration,
            source_path: r.source_path,
            x: r.x,
            y: r.y,
            width: r.width,
            rotation: r.rotation,
            opacity: r.opacity,
            animation: r.animation,
            exit_animation: r.exit_animation,
            animation_curve: r.animation_curve,
            custom_curve: r.custom_curve,
            enter_duration: r.enter_duration.unwrap_or(legacy),
            exit_duration: r.exit_duration.unwrap_or(legacy),
            corner_radius: r.corner_radius,
            border_width: r.border_width,
            border_color: r.border_color,
            shadow_opacity: r.shadow_opacity,
            shadow_radius: r.shadow_radius,
            shadow_offset_x: r.shadow_offset_x,
            shadow_offset_y: r.shadow_offset_y,
            backdrop_blur: r.backdrop_blur,
            backdrop_dimming: r.backdrop_dimming,
            backdrop_blur_includes_camera: r.backdrop_blur_includes_camera,
            hides_screen: r.hides_screen,
            hides_camera: r.hides_camera,
            layer: r.layer,
            extra: r.extra,
        }
    }
}

/// The exit a sticker's entrance implies: slides leave the way they came.
pub fn automatic_exit(animation: &str) -> &str {
    match animation {
        "slideLeft" => "slideRight",
        "slideRight" => "slideLeft",
        "slideUp" => "slideDown",
        "slideDown" => "slideUp",
        "slideTopLeft" => "slideBottomRight",
        "slideTopRight" => "slideBottomLeft",
        "slideBottomLeft" => "slideTopRight",
        "slideBottomRight" => "slideTopLeft",
        other => other,
    }
}
impl Sticker {
    pub fn exit_preset(&self) -> &str {
        self.exit_animation.as_deref().unwrap_or_else(|| automatic_exit(&self.animation))
    }
}

/// What stickers do to the picture behind them at one time.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StickerBackdrop {
    /// 0...1: how far the screen (or camera) is hidden.
    pub screen_suppression: f64,
    pub camera_suppression: f64,
    /// Blur of the picture behind (or of the camera), pixels.
    pub screen_blur: f64,
    pub camera_blur: f64,
    pub dimming: f64,
}
impl StickerBackdrop {
    fn of(s: &Sticker, visibility: f64) -> Self {
        Self {
            dimming: s.backdrop_dimming.clamp(0.0, 1.0) * visibility,
            screen_suppression: if s.hides_screen { visibility } else { 0.0 },
            camera_suppression: if s.hides_camera { visibility } else { 0.0 },
            screen_blur: if s.hides_screen { 0.0 } else { s.backdrop_blur.max(0.0) * visibility },
            camera_blur: if s.backdrop_blur_includes_camera { s.backdrop_blur.max(0.0) * visibility } else { 0.0 },
        }
    }
    fn merge(&mut self, o: Self) {
        self.dimming = self.dimming.max(o.dimming);
        self.screen_suppression = self.screen_suppression.max(o.screen_suppression);
        self.camera_suppression = self.camera_suppression.max(o.camera_suppression);
        self.screen_blur = self.screen_blur.max(o.screen_blur);
        self.camera_blur = self.camera_blur.max(o.camera_blur);
    }
    fn interpolated(&self, to: &Self, t: f64) -> Self {
        Self {
            dimming: mix(self.dimming, to.dimming, t),
            screen_suppression: mix(self.screen_suppression, to.screen_suppression, t),
            camera_suppression: mix(self.camera_suppression, to.camera_suppression, t),
            screen_blur: mix(self.screen_blur, to.screen_blur, t),
            camera_blur: mix(self.camera_blur, to.camera_blur, t),
        }
    }
    fn min(&self, o: &Self) -> Self {
        Self {
            dimming: self.dimming.min(o.dimming),
            screen_suppression: self.screen_suppression.min(o.screen_suppression),
            camera_suppression: self.camera_suppression.min(o.camera_suppression),
            screen_blur: self.screen_blur.min(o.screen_blur),
            camera_blur: self.camera_blur.min(o.camera_blur),
        }
    }
}

/// One sticker drawn at one time.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StickerScene {
    pub id: String,
    pub source_path: String,
    /// Centre with the animation's travel, fractions of the canvas.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub rotation: f64,
    /// Authored opacity × visibility.
    pub opacity: f64,
    pub scale: f64,
    pub layer: i32,
    pub corner_radius: f64,
    pub border_width: f64,
    pub border_color: String,
    pub shadow_opacity: f64,
    pub shadow_radius: f64,
    pub shadow_offset_x: f64,
    pub shadow_offset_y: f64,
    /// Entrance/exit visibility before the authored opacity.
    pub visibility: f64,
}

const ENDPOINT: f64 = 0.000_000_1;

struct Entry<'a> {
    sticker: &'a Sticker,
    enter: f64,
    exit: f64,
    entry_join: Option<usize>,
    exit_join: Option<usize>,
}
impl Entry<'_> {
    fn end(&self) -> f64 {
        self.sticker.start + self.sticker.duration
    }
    fn join_enter(&self) -> f64 {
        if self.sticker.animation == "none" { 0.0 } else { self.enter }
    }
    fn join_exit(&self) -> f64 {
        if self.sticker.exit_preset() == "none" { 0.0 } else { self.exit }
    }
}
struct Join {
    start: f64,
    end: f64,
    outgoing: StickerBackdrop,
    incoming: StickerBackdrop,
    curve: ElementCurve,
    custom_curve: Option<BezierCurve>,
}
impl Join {
    fn contains(&self, t: f64) -> bool {
        t >= self.start && t < self.end
    }
    fn progress(&self, t: f64) -> f64 {
        if self.end <= self.start {
            return if t >= self.end { 1.0 } else { 0.0 };
        }
        ((t - self.start) / (self.end - self.start)).clamp(0.0, 1.0)
    }
}

/// The travel and scale of an animation at eased progress `p` (macOS).
pub(crate) fn animation_transform(preset: &str, p: f64, x: f64, y: f64, width: f64) -> (f64, (f64, f64)) {
    let p = p.clamp(0.0, 1.0);
    let travel = 1.0 - p;
    // Off the canvas, further for a wide card so no edge stays visible.
    let half = width.max(0.02) / 2.0;
    let leading = (-0.85f64).min(-half - 0.06);
    let trailing = 1.85f64.max(1.0 + half + 0.06);
    let (left, right, top, bottom) = (leading - x, trailing - x, leading - y, trailing - y);
    match preset {
        "pop" => (0.72 + p * 0.28, (0.0, 0.0)),
        "slideLeft" => (1.0, (left * travel, 0.0)),
        "slideRight" => (1.0, (right * travel, 0.0)),
        "slideUp" => (1.0, (0.0, top * travel)),
        "slideDown" => (1.0, (0.0, bottom * travel)),
        "slideTopLeft" => (1.0, (left * travel, top * travel)),
        "slideTopRight" => (1.0, (right * travel, top * travel)),
        "slideBottomLeft" => (1.0, (left * travel, bottom * travel)),
        "slideBottomRight" => (1.0, (right * travel, bottom * travel)),
        _ => (1.0, (0.0, 0.0)),
    }
}

impl Project {
    /// The stickers shown at `time` (bottom layer first) and their backdrop.
    /// `suppress_initial_entry`: the opening animates stickers starting at 0.
    pub fn stickers_at(&self, time: f64, suppress_initial_entry: bool) -> (Vec<StickerScene>, StickerBackdrop) {
        let mut ordered: Vec<&Sticker> = self.stickers.iter().filter(|s| s.start.is_finite() && s.duration.is_finite() && s.duration > 0.0).collect();
        ordered.sort_by(|a, b| a.layer.cmp(&b.layer).then_with(|| a.id.to_uppercase().cmp(&b.id.to_uppercase())));
        let mut entries: Vec<Entry> = ordered
            .into_iter()
            .map(|s| {
                let (enter, exit) = (s.enter_duration.max(0.0), s.exit_duration.max(0.0));
                let total = enter + exit;
                // Transitions longer than the sticker share its duration.
                let k = if total > s.duration && total > 0.0 { s.duration / total } else { 1.0 };
                Entry { sticker: s, enter: enter * k, exit: exit * k, entry_join: None, exit_join: None }
            })
            .collect();
        // Stickers that end where others start hand over in one joined move.
        let mut endpoints: Vec<(f64, usize, bool)> = entries.iter().enumerate().flat_map(|(i, e)| [(e.sticker.start, i, true), (e.end(), i, false)]).collect();
        endpoints.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut joins: Vec<Join> = vec![];
        let mut cursor = 0;
        while cursor < endpoints.len() {
            let boundary = endpoints[cursor].0;
            let (mut outgoing, mut incoming) = (vec![], vec![]);
            loop {
                let (_, index, is_start) = endpoints[cursor];
                if is_start { incoming.push(index) } else { outgoing.push(index) }
                cursor += 1;
                if cursor >= endpoints.len() || endpoints[cursor].0 - boundary > ENDPOINT {
                    break;
                }
            }
            let shared: Vec<usize> = outgoing.iter().copied().filter(|i| incoming.contains(i)).collect();
            outgoing.retain(|i| !shared.contains(i));
            incoming.retain(|i| !shared.contains(i));
            if outgoing.is_empty() || incoming.is_empty() {
                continue;
            }
            let before = outgoing.iter().map(|&i| entries[i].join_exit()).fold(f64::INFINITY, f64::min);
            let after = incoming.iter().map(|&i| entries[i].join_enter()).fold(f64::INFINITY, f64::min);
            let (mut out_backdrop, mut in_backdrop) = (StickerBackdrop::default(), StickerBackdrop::default());
            for &i in &outgoing {
                out_backdrop.merge(StickerBackdrop::of(entries[i].sticker, 1.0));
            }
            for &i in &incoming {
                in_backdrop.merge(StickerBackdrop::of(entries[i].sticker, 1.0));
            }
            let join = joins.len();
            let lead = entries[*incoming.iter().max().unwrap()].sticker;
            joins.push(Join {
                start: outgoing.iter().map(|&i| entries[i].end()).fold(f64::INFINITY, f64::min) - before,
                end: incoming.iter().map(|&i| entries[i].sticker.start).fold(f64::NEG_INFINITY, f64::max) + after,
                outgoing: out_backdrop,
                incoming: in_backdrop,
                curve: lead.animation_curve,
                custom_curve: lead.custom_curve,
            });
            for &i in &outgoing {
                entries[i].exit_join = Some(join);
            }
            for &i in &incoming {
                entries[i].entry_join = Some(join);
            }
        }
        // Overlapping stickers keep their shared treatment through the handover.
        let mut bridges: Vec<(f64, f64, StickerBackdrop)> = vec![];
        let mut by_time: Vec<usize> = (0..entries.len()).collect();
        by_time.sort_by(|&a, &b| entries[a].sticker.start.total_cmp(&entries[b].sticker.start).then_with(|| entries[a].end().total_cmp(&entries[b].end())));
        for (offset, &o) in by_time.iter().enumerate() {
            for &i in &by_time[offset + 1..] {
                if entries[i].sticker.start >= entries[o].end() - ENDPOINT {
                    break;
                }
                if entries[i].end() <= entries[o].end() {
                    continue;
                }
                let start = entries[o].end() - entries[o].join_exit();
                let end = entries[i].sticker.start + entries[i].join_enter();
                if end <= start {
                    continue;
                }
                let treatment = StickerBackdrop::of(entries[o].sticker, 1.0).min(&StickerBackdrop::of(entries[i].sticker, 1.0));
                if treatment != StickerBackdrop::default() {
                    bridges.push((start, end, treatment));
                }
            }
        }
        let mut backdrop = StickerBackdrop::default();
        for &(start, end, treatment) in &bridges {
            if time >= start && time < end {
                backdrop.merge(treatment);
            }
        }
        for join in joins.iter().filter(|j| j.contains(time)) {
            backdrop.merge(join.outgoing.interpolated(&join.incoming, join.curve.progress_with_custom(join.custom_curve, join.progress(time))));
        }
        // The opening moves, scales and fades all stickers together.
        let opening = self.opening_sample("stickers", time);
        let mut scenes = vec![];
        for entry in &entries {
            let s = entry.sticker;
            let entry_join = entry.entry_join.map(|j| &joins[j]);
            let exit_join = entry.exit_join.map(|j| &joins[j]);
            let entry_active = entry_join.is_some_and(|j| j.contains(time));
            let exit_active = exit_join.is_some_and(|j| j.contains(time));
            if !((time >= s.start && time < entry.end()) || entry_active || exit_active) {
                continue;
            }
            let local = (time - s.start).max(0.0);
            let remaining = (entry.end() - time).max(0.0);
            let suppress = suppress_initial_entry && s.start <= 0.000_1;
            let linear_enter = match entry_join {
                Some(j) => j.progress(time),
                None if suppress => 1.0,
                None if entry.enter > 0.0 => (local / entry.enter).min(1.0),
                None => 1.0,
            };
            let linear_exit = match exit_join {
                Some(j) => 1.0 - j.progress(time),
                None if entry.exit > 0.0 => (remaining / entry.exit).min(1.0),
                None => 1.0,
            };
            let enter_progress = s.animation_curve.progress_with_custom(s.custom_curve, linear_enter);
            let exit_progress = s.animation_curve.progress_with_custom(s.custom_curve, linear_exit);
            let exit_preset = s.exit_preset();
            let visibility = (if s.animation == "none" { 1.0 } else { enter_progress }).min(if exit_preset == "none" { 1.0 } else { exit_progress });
            let exiting = match exit_join {
                Some(j) => time >= j.start,
                None => entry.exit > 0.0 && remaining < entry.exit,
            };
            if !entry_active && !exit_active {
                backdrop.merge(StickerBackdrop::of(s, visibility));
            }
            let (preset, progress) = if exiting { (exit_preset, exit_progress) } else { (s.animation.as_str(), enter_progress) };
            let (scale, offset) = animation_transform(preset, progress, s.x, s.y, s.width);
            scenes.push(StickerScene {
                id: s.id.clone(),
                source_path: s.source_path.clone(),
                x: s.x + offset.0 + opening.offset.0,
                y: s.y + offset.1 + opening.offset.1,
                width: s.width.clamp(0.02, 2.0),
                rotation: s.rotation,
                opacity: s.opacity.clamp(0.0, 1.0) * visibility * opening.opacity,
                scale: scale * opening.scale * s.hold_scale(local,s.duration),
                layer: s.layer,
                corner_radius: s.corner_radius.max(0.0),
                border_width: s.border_width.max(0.0),
                border_color: s.border_color.clone(),
                shadow_opacity: s.shadow_opacity.clamp(0.0, 1.0),
                shadow_radius: s.shadow_radius.max(0.0),
                shadow_offset_x: s.shadow_offset_x,
                shadow_offset_y: s.shadow_offset_y,
                visibility,
            });
        }
        (scenes, backdrop)
    }
}

/// A timed redaction of a source area.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", from = "RedactionRecord")]
pub struct Redaction {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    /// Source area, fractions of the recording.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub intensity: f64,
    /// blur, spotlight (dims everything else), pixelate or black.
    pub style: String,
    /// Fraction of the area's shorter side.
    pub corner_radius: f64,
    /// Darkening outside a spotlight.
    pub spotlight_dimming: f64,
    /// none, linear or smooth.
    pub transition_style: String,
    pub transition_in: f64,
    pub transition_out: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Redaction {
    /// A new redaction, as macOS creates one.
    fn default() -> Self {
        Self {
            id: new_id(),
            start: 0.0,
            duration: 3.0,
            x: 0.35,
            y: 0.39,
            width: 0.3,
            height: 0.22,
            intensity: 0.55,
            style: "blur".into(),
            corner_radius: 0.08,
            spotlight_dimming: 0.22,
            transition_style: "none".into(),
            transition_in: 0.3,
            transition_out: 0.3,
            extra: Extra::new(),
        }
    }
}
/// A stored redaction. Older Windows redactions had square corners and one
/// smooth `transition` for both ends.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RedactionRecord {
    #[serde(default = "new_id")]
    id: String,
    #[serde(default)]
    start: f64,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    width: f64,
    #[serde(default)]
    height: f64,
    #[serde(default = "intensity")]
    intensity: f64,
    #[serde(default = "blur")]
    style: String,
    #[serde(default)]
    corner_radius: f64,
    #[serde(default = "dimming")]
    spotlight_dimming: f64,
    #[serde(default)]
    transition_style: Option<String>,
    #[serde(default)]
    transition: Option<f64>,
    #[serde(default)]
    transition_in: Option<f64>,
    #[serde(default)]
    transition_out: Option<f64>,
    #[serde(default, flatten)]
    extra: Extra,
}
fn intensity() -> f64 {
    0.55
}
fn blur() -> String {
    "blur".into()
}
fn dimming() -> f64 {
    0.22
}
impl From<RedactionRecord> for Redaction {
    fn from(r: RedactionRecord) -> Self {
        let legacy = r.transition.unwrap_or(0.0);
        let style = r.transition_style.unwrap_or_else(|| if legacy > 0.0 { "smooth" } else { "none" }.into());
        Redaction {
            id: r.id,
            start: r.start,
            duration: r.duration,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            intensity: r.intensity,
            style: r.style,
            corner_radius: r.corner_radius,
            spotlight_dimming: r.spotlight_dimming,
            transition_style: style,
            transition_in: r.transition_in.unwrap_or(if legacy > 0.0 { legacy } else { 0.3 }),
            transition_out: r.transition_out.unwrap_or(if legacy > 0.0 { legacy } else { 0.3 }),
            extra: r.extra,
        }
    }
}
impl Redaction {
    /// Shown at `time`: 0 outside, the transition's progress inside.
    pub fn progress(&self, time: f64) -> f64 {
        if self.duration <= 0.0 || time < self.start || time >= self.start + self.duration {
            return 0.0;
        }
        let elapsed = (time - self.start).max(0.0);
        let remaining = (self.start + self.duration - time).max(0.0);
        let enter = if self.transition_in > 0.0 { (elapsed / self.transition_in).clamp(0.0, 1.0) } else { 1.0 };
        let exit = if self.transition_out > 0.0 { (remaining / self.transition_out).clamp(0.0, 1.0) } else { 1.0 };
        let smoother = |x: f64| x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
        match self.transition_style.as_str() {
            "linear" => enter.min(exit),
            "smooth" => smoother(enter).min(smoother(exit)),
            _ => 1.0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sticker(start: f64, duration: f64, animation: &str) -> Sticker {
        Sticker { start, duration, animation: animation.into(), source_path: "a.png".into(), ..Default::default() }
    }
    #[test]
    fn slides_travel_off_canvas_and_leave_the_other_way() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.stickers = vec![sticker(1.0, 3.0, "slideLeft")];
        let (s, _) = p.stickers_at(1.0, false);
        assert!(s[0].x < -0.3, "{}", s[0].x);
        let (s, _) = p.stickers_at(2.5, false);
        assert!((s[0].x - 0.5).abs() < 1e-12);
        // Exit (0.22 s) toward the right.
        let (s, _) = p.stickers_at(3.95, false);
        assert!(s[0].x > 0.5);
        assert!(p.stickers_at(4.0, false).0.is_empty());
    }
    #[test]
    fn default_stickers_blur_the_picture_behind_while_shown() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.stickers = vec![sticker(1.0, 3.0, "fade")];
        let (_, backdrop) = p.stickers_at(2.0, false);
        assert_eq!(backdrop.screen_blur, 20.0);
        let (_, half) = p.stickers_at(1.1, false);
        assert!(half.screen_blur > 0.0 && half.screen_blur < 20.0);
    }
    #[test]
    fn backdrop_dimming_follows_entry_exit_and_does_not_stack() {
        let mut p = Project::new("dim", "a.mp4", 10.0, 320, 180, 30.0);
        let mut a = sticker(1.0, 3.0, "fade");
        a.backdrop_dimming = 0.6;
        p.stickers = vec![a.clone()];
        assert_eq!(p.stickers_at(0.5, false).1.dimming, 0.0);
        assert_eq!(p.stickers_at(1.0, false).1.dimming, 0.0);
        let entering = p.stickers_at(1.1, false).1.dimming;
        assert!(entering > 0.0 && entering < 0.6);
        assert_eq!(p.stickers_at(2.0, false).1.dimming, 0.6);
        let leaving = p.stickers_at(3.95, false).1.dimming;
        assert!(leaving > 0.0 && leaving < 0.6);
        assert_eq!(p.stickers_at(4.0, false).1.dimming, 0.0);
        let mut b = a.clone(); b.id = new_id(); b.backdrop_dimming = 0.4;
        p.stickers.push(b);
        assert_eq!(p.stickers_at(2.0, false).1.dimming, 0.6);
        p.stickers[1].start = 4.0; p.stickers[1].backdrop_dimming = 0.6;
        for time in [3.95, 4.0, 4.1] { assert!((p.stickers_at(time, false).1.dimming - 0.6).abs() < 1e-9); }
        let old: Sticker = serde_json::from_value(serde_json::json!({"start":0,"duration":2,"sourcePath":"old.png"})).unwrap();
        assert_eq!(old.backdrop_dimming, 0.0);
        a.backdrop_dimming = 0.123456789;
        let saved: Sticker = serde_json::from_str(&serde_json::to_string(&a).unwrap()).unwrap();
        assert_eq!(saved.backdrop_dimming, 0.123456789);
    }
    #[test]
    fn touching_stickers_keep_the_hidden_screen_through_the_handover() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        let mut a = sticker(1.0, 2.0, "fade");
        a.hides_screen = true;
        let mut b = sticker(3.0, 2.0, "fade");
        b.hides_screen = true;
        p.stickers = vec![a, b];
        for t in [2.85, 2.95, 3.0, 3.1, 3.5] {
            let (_, backdrop) = p.stickers_at(t, false);
            assert!((backdrop.screen_suppression - 1.0).abs() < 1e-9, "{t}: {backdrop:?}");
        }
    }
    #[test]
    fn older_stickers_and_redactions_keep_their_plain_look() {
        let s: Sticker = serde_json::from_value(serde_json::json!({"start": 1.0, "duration": 2.0, "sourcePath": "a.png", "transition": 0.4})).unwrap();
        assert_eq!((s.enter_duration, s.exit_duration, s.corner_radius, s.shadow_opacity, s.backdrop_blur), (0.4, 0.4, 0.0, 0.0, 0.0));
        let r: Redaction = serde_json::from_value(serde_json::json!({"start": 1.0, "duration": 2.0, "x": 0.1, "y": 0.1, "width": 0.2, "height": 0.2, "transition": 0.5})).unwrap();
        assert_eq!((r.transition_style.as_str(), r.transition_in, r.corner_radius), ("smooth", 0.5, 0.0));
        assert!((r.progress(1.25) - 0.5).abs() < 1e-12);
    }
}
