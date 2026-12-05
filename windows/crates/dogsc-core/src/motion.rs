//! Animation timing shared by zoom, screen 3D and camera motion: the macOS
//! easing presets (Bezier and spring), enter/hold/return timing with
//! ripple-cut phase offsets, chaining of touching clips, the end-of-output
//! zoom fitting and the zoom viewport transform.
use crate::*;

/// Clips closer than this are one continuous move: the next starts from the
/// previous one's target and the previous one does not return in between.
pub const ADJACENCY: f64 = 1.0 / 120.0;
const EPSILON: f64 = 0.000_1;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Easing {
    Linear,
    Quadratic,
    #[default]
    Cubic,
    Quintic,
    Spring,
    Custom,
}
impl Easing {
    /// The macOS project's raw value.
    pub fn swift(self) -> &'static str {
        match self {
            Easing::Linear => "线性",
            Easing::Quadratic => "二次方缓动",
            Easing::Cubic => "三次方缓动",
            Easing::Quintic => "五次平滑",
            Easing::Spring => "弹簧",
            Easing::Custom => "自定义曲线",
        }
    }
    pub fn from_swift(raw: &str) -> Option<Self> {
        [Easing::Linear, Easing::Quadratic, Easing::Cubic, Easing::Quintic, Easing::Spring, Easing::Custom]
            .into_iter()
            .find(|e| e.swift() == raw)
    }
}

/// A CSS-style cubic Bezier from (0,0) to (1,1); control points in 0...1.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BezierCurve {
    pub x1: f64,
    pub y1: f64,
    pub x2: f64,
    pub y2: f64,
}
impl Default for BezierCurve {
    fn default() -> Self {
        Self::CUBIC
    }
}
impl BezierCurve {
    pub const LINEAR: Self = Self { x1: 0.0, y1: 0.0, x2: 1.0, y2: 1.0 };
    pub const QUADRATIC: Self = Self { x1: 0.45, y1: 0.0, x2: 0.55, y2: 1.0 };
    pub const CUBIC: Self = Self { x1: 0.65, y1: 0.0, x2: 0.35, y2: 1.0 };
    pub const QUINTIC: Self = Self { x1: 0.82, y1: 0.0, x2: 0.18, y2: 1.0 };
    pub fn clamped(self) -> Self {
        let c = |v: f64| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        Self { x1: c(self.x1), y1: c(self.y1), x2: c(self.x2), y2: c(self.y2) }
    }
    fn point(&self, parameter: f64) -> (f64, f64) {
        let t = parameter.clamp(0.0, 1.0);
        let inverse = 1.0 - t;
        let x = 3.0 * inverse * inverse * t * self.x1 + 3.0 * inverse * t * t * self.x2 + t * t * t;
        let y = 3.0 * inverse * inverse * t * self.y1 + 3.0 * inverse * t * t * self.y2 + t * t * t;
        (x, y)
    }
    fn x_derivative(&self, parameter: f64) -> f64 {
        let t = parameter.clamp(0.0, 1.0);
        let inverse = 1.0 - t;
        3.0 * inverse * inverse * self.x1 + 6.0 * inverse * t * (self.x2 - self.x1) + 3.0 * t * t * (1.0 - self.x2)
    }
    /// The curve's y at x = `time`: Newton steps, then bisection for flat handles.
    pub fn value(&self, time: f64) -> f64 {
        let curve = self.clamped();
        let target = time.clamp(0.0, 1.0);
        if target <= 0.0 || target >= 1.0 {
            return target;
        }
        let mut parameter = target;
        for _ in 0..7 {
            let (x, y) = curve.point(parameter);
            let error = x - target;
            if error.abs() < 0.000_01 {
                return y;
            }
            let derivative = curve.x_derivative(parameter);
            if derivative.abs() < 0.000_01 {
                break;
            }
            let next = parameter - error / derivative;
            if !(0.0..=1.0).contains(&next) {
                break;
            }
            parameter = next;
        }
        let (mut lower, mut upper) = (0.0, 1.0);
        parameter = target;
        for _ in 0..18 {
            let (x, y) = curve.point(parameter);
            if (x - target).abs() < 0.000_01 {
                return y;
            }
            if x < target {
                lower = parameter;
            } else {
                upper = parameter;
            }
            parameter = (lower + upper) / 2.0;
        }
        curve.point(parameter).1
    }
}

/// Project-wide motion settings (macOS `MotionStyle`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct MotionSettings {
    pub screen_spring_mass: f64,
    pub screen_spring_stiffness: f64,
    pub screen_spring_damping: f64,
    /// Easing of newly created zooms.
    pub default_zoom_easing: Easing,
    /// Enter/exit of newly created zooms, and the hand-off of touching zooms
    /// whose enter is zero.
    pub default_zoom_transition_duration: f64,
    /// How the cursor follows the pointer: smooth (a spring), medium, rapid
    /// or none (linear).
    pub cursor: String,
    pub cursor_spring_mass: f64,
    pub cursor_spring_stiffness: f64,
    pub cursor_spring_damping: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for MotionSettings {
    fn default() -> Self {
        Self {
            screen_spring_mass: 2.4,
            screen_spring_stiffness: 210.0,
            screen_spring_damping: 42.0,
            default_zoom_easing: Easing::Spring,
            default_zoom_transition_duration: 0.7,
            cursor: "smooth".into(),
            cursor_spring_mass: 2.8,
            cursor_spring_stiffness: 450.0,
            cursor_spring_damping: 66.0,
            extra: Extra::new(),
        }
    }
}

/// An under-damped spring normalized to end exactly at 1.
pub fn spring_progress(value: f64, mass: f64, stiffness: f64, damping: f64) -> f64 {
    let t = value.clamp(0.0, 1.0);
    if t <= 0.0 || t >= 1.0 {
        return t;
    }
    let (mass, stiffness, damping) = (mass.max(0.01), stiffness.max(0.01), damping.max(0.01));
    let omega0 = (stiffness / mass).sqrt();
    let zeta = (damping / (2.0 * (stiffness * mass).sqrt())).min(0.9999);
    let omega_d = omega0 * (1.0 - zeta * zeta).max(f64::from_bits(1)).sqrt();
    let duration = 0.72;
    let response = |s: f64| 1.0 - (-zeta * omega0 * s).exp() * ((omega_d * s).cos() + (zeta * omega0 / omega_d) * (omega_d * s).sin());
    (response(t * duration) / response(duration)).clamp(0.0, 1.0)
}

/// Eased progress of a linear 0...1 value.
pub fn eased(value: f64, easing: Easing, curve: &BezierCurve, motion: &MotionSettings) -> f64 {
    let t = if value.is_finite() { value.clamp(0.0, 1.0) } else { 0.0 };
    match easing {
        Easing::Linear => BezierCurve::LINEAR.value(t),
        Easing::Quadratic => BezierCurve::QUADRATIC.value(t),
        Easing::Cubic => BezierCurve::CUBIC.value(t),
        Easing::Quintic => BezierCurve::QUINTIC.value(t),
        Easing::Spring => spring_progress(t, motion.screen_spring_mass, motion.screen_spring_stiffness, motion.screen_spring_damping),
        Easing::Custom => curve.value(t),
    }
}

/// The phase a transition keeps across a cut that deletes output time
/// `deleted` (start, end): the near side's phase, never caught up to the
/// far side (which would jump).
pub fn continued_phase_offset(original: f64, phase_start: f64, phase_duration: f64, deleted: (f64, f64)) -> f64 {
    let safe = original.clamp(0.0, 1.0);
    if phase_duration <= EPSILON || phase_start < deleted.0 - EPSILON || phase_start >= deleted.1 - EPSILON {
        return safe;
    }
    let elapsed = ((deleted.0 - phase_start) / phase_duration).clamp(0.0, 1.0);
    safe + (1.0 - safe) * elapsed
}

/// Enter/hold/return timing of a screen or camera motion clip (macOS
/// `TransitionTiming`): the target eases in over `lead_in` from `start`,
/// holds until `start + duration`, then a clip that does not touch the next
/// one eases back to the base over `return_duration` (0 keeps the target).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Timing {
    pub start: f64,
    pub duration: f64,
    pub lead_in: f64,
    pub lead_in_offset: f64,
    pub return_duration: f64,
    pub return_offset: f64,
    pub easing: Easing,
    pub curve: BezierCurve,
}
impl Timing {
    pub fn end(&self) -> f64 {
        self.start + self.duration
    }
    pub fn effect_end(&self) -> f64 {
        self.end() + self.return_duration
    }
}

/// Which states a track blends at one time. `None` is the base state.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum TrackSample {
    State(Option<usize>),
    Mix { from: Option<usize>, to: Option<usize>, progress: f64 },
}

/// Samples clips sorted by start (ties by ID).
pub fn sample_track(clips: &[Timing], time: f64, motion: &MotionSettings) -> TrackSample {
    let valid = clips.iter().all(|c| c.start.is_finite() && c.duration.is_finite() && c.duration > 0.0)
        && clips.windows(2).all(|w| {
            let gap = w[1].start - w[0].end();
            w[1].start >= w[0].end() - EPSILON && (gap <= ADJACENCY || w[1].start >= w[0].effect_end() - EPSILON)
        });
    if !valid || !time.is_finite() {
        return sample_by_scanning(clips, time, motion);
    }
    let Some(index) = clips.iter().rposition(|c| c.start <= time) else {
        return TrackSample::State(None);
    };
    let clip = &clips[index];
    if time < clip.end() {
        let inherited = match index.checked_sub(1).map(|i| (i, &clips[i])) {
            Some((i, previous)) => {
                let touches = (previous.end() - clip.start).abs() <= ADJACENCY;
                (touches || previous.return_duration <= EPSILON).then_some(i)
            }
            None => None,
        };
        return enter(clip, index, inherited, time, motion);
    }
    if touches_next(clips, index) {
        return TrackSample::State(Some(index));
    }
    if let Some(falling) = return_falloff(clips, index, time, motion) {
        return falling;
    }
    TrackSample::State((clip.return_duration <= EPSILON).then_some(index))
}

fn enter(clip: &Timing, index: usize, inherited: Option<usize>, time: f64, motion: &MotionSettings) -> TrackSample {
    let lead_in = clip.lead_in.min(clip.duration);
    if lead_in <= EPSILON {
        return TrackSample::State(Some(index));
    }
    let local = ((time - clip.start) / lead_in).min(1.0);
    let linear = clip.lead_in_offset + (1.0 - clip.lead_in_offset) * local;
    TrackSample::Mix { from: inherited, to: Some(index), progress: eased(linear, clip.easing, &clip.curve, motion) }
}

fn touches_next(clips: &[Timing], index: usize) -> bool {
    clips.get(index + 1).is_some_and(|next| (next.start - clips[index].end()).abs() <= ADJACENCY)
}

fn return_falloff(clips: &[Timing], index: usize, time: f64, motion: &MotionSettings) -> Option<TrackSample> {
    let clip = &clips[index];
    if clip.return_duration <= EPSILON || touches_next(clips, index) || time > clip.end() + clip.return_duration {
        return None;
    }
    let local = ((time - clip.end()) / clip.return_duration).clamp(0.0, 1.0);
    let linear = clip.return_offset + (1.0 - clip.return_offset) * local;
    Some(TrackSample::Mix { from: Some(index), to: None, progress: eased(linear, clip.easing, &clip.curve, motion) })
}

/// Overlapping (unvalidated) clips: walk them in order.
fn sample_by_scanning(clips: &[Timing], time: f64, motion: &MotionSettings) -> TrackSample {
    let mut inherited = None;
    let mut previous = None;
    for (index, clip) in clips.iter().enumerate() {
        if !clip.start.is_finite() || !clip.duration.is_finite() || clip.duration <= 0.0 {
            continue;
        }
        if time < clip.start {
            if let Some(falling) = previous.and_then(|p| return_falloff(clips, p, time, motion)) {
                return falling;
            }
            return TrackSample::State(inherited);
        }
        if time < clip.end() {
            return enter(clip, index, inherited, time, motion);
        }
        inherited = (touches_next(clips, index) || clip.return_duration <= EPSILON).then_some(index);
        previous = Some(index);
    }
    if let Some(falling) = previous.and_then(|p| return_falloff(clips, p, time, motion)) {
        return falling;
    }
    match previous {
        Some(p) if clips[p].return_duration > EPSILON => TrackSample::State(None),
        _ => TrackSample::State(inherited),
    }
}

/// The difference to `to` along the shorter way round, in degrees.
pub fn mix_angle(from: f64, to: f64, progress: f64) -> f64 {
    let mut delta = (to - from) % 360.0;
    if delta > 180.0 {
        delta -= 360.0;
    }
    if delta < -180.0 {
        delta += 360.0;
    }
    from + delta * progress
}

pub fn mix(from: f64, to: f64, progress: f64) -> f64 {
    from + (to - from) * progress
}

/// A zoom resolved for evaluation (macOS `ZoomAnimationClip`): enter over
/// `enter` from `start`, hold until `end`, return over `exit`.
#[derive(Debug, Clone, PartialEq)]
pub struct ZoomClip {
    /// Index of the authored zoom.
    pub index: usize,
    pub start: f64,
    pub end: f64,
    pub scale: f64,
    pub focus: (f64, f64),
    pub automatic: bool,
    pub centered: bool,
    pub easing: Easing,
    pub curve: BezierCurve,
    pub enter: f64,
    pub exit: f64,
    pub enter_offset: f64,
    pub exit_offset: f64,
}
impl ZoomClip {
    pub fn duration(&self) -> f64 {
        (self.end - self.start).max(0.0)
    }
    pub fn effect_end(&self) -> f64 {
        self.end + self.exit
    }
}

impl Zoom {
    pub fn end(&self) -> f64 {
        self.start + self.duration
    }
    pub fn requested_enter(&self) -> f64 {
        self.preferred_enter_duration.unwrap_or(self.transition)
    }
    pub fn requested_exit(&self, default_transition: f64) -> f64 {
        self.preferred_exit_duration
            .unwrap_or(if self.exit_duration > EPSILON { self.exit_duration } else { default_transition.max(0.0) })
    }
    /// Keeps the authored transition lengths through edits that shorten them.
    pub fn preserve_transition_intent(&mut self, default_transition: f64) {
        if self.preferred_enter_duration.is_none() {
            self.preferred_enter_duration = Some(self.transition);
        }
        if self.preferred_exit_duration.is_none() {
            self.preferred_exit_duration = Some(self.requested_exit(default_transition));
        }
    }
}

/// The zooms as evaluated in an output of `output_duration`: sorted, a
/// touching successor removes the return, a gap limits it, and the last
/// zoom's hold is shortened so its return fits before the end.
pub fn resolve_zooms(zooms: &[Zoom], output_duration: f64) -> Vec<ZoomClip> {
    if !output_duration.is_finite() || output_duration <= 0.0 {
        return vec![];
    }
    let mut ordered: Vec<(usize, &Zoom)> =
        zooms.iter().enumerate().filter(|(_, z)| z.start < output_duration && z.duration > 0.001).collect();
    ordered.sort_by(|(_, a), (_, b)| a.start.total_cmp(&b.start).then_with(|| a.id.to_uppercase().cmp(&b.id.to_uppercase())));
    ordered
        .iter()
        .enumerate()
        .map(|(index, &(authored, z))| {
            let mut clip = ZoomClip {
                index: authored,
                start: z.start.max(0.0),
                end: z.end().max(z.start.max(0.0)),
                scale: z.scale.max(1.0),
                focus: (z.x, z.y),
                automatic: z.origin == "automatic",
                centered: z.extra.get("framing").and_then(serde_json::Value::as_str) == Some("screen"),
                easing: z.easing,
                curve: z.custom_curve,
                enter: z.transition.clamp(0.0, 5.0),
                exit: z.exit_duration.clamp(0.0, 5.0),
                enter_offset: z.enter_progress_offset.clamp(0.0, 1.0),
                exit_offset: z.exit_progress_offset.clamp(0.0, 1.0),
            };
            let requested_enter = z.requested_enter().max(0.0);
            let requested_exit = z.requested_exit(0.7).max(0.0);
            match ordered.get(index + 1) {
                Some((_, next)) => {
                    let gap = (next.start - clip.end).max(0.0);
                    clip.exit = if gap <= ADJACENCY { 0.0 } else { requested_exit.min(gap) };
                }
                None => {
                    let available = (output_duration - clip.start).max(0.0);
                    let exit = requested_exit.min((available - requested_enter.min(available * 0.5)).max(0.0));
                    let authored_end = clip.end;
                    clip.end = clip.end.min(output_duration - exit);
                    if clip.end < authored_end - 0.000_001 {
                        clip.exit_offset = 0.0;
                    }
                    clip.exit = requested_exit.min((output_duration - clip.end).max(0.0));
                }
            }
            clip.enter = requested_enter.min(clip.duration());
            clip
        })
        .collect()
}

/// A transition between two framed viewports (manual zooms touching).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ViewportTransition {
    pub from_centered: bool,
    pub to_centered: bool,
    pub from_scale: f64,
    pub from_focus: (f64, f64),
    pub to_scale: f64,
    pub to_focus: (f64, f64),
    pub progress: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZoomSample {
    pub centered: bool,
    pub scale: f64,
    pub focus: (f64, f64),
    /// How far an edge focus has moved toward the readable framing area.
    pub framing_progress: f64,
    pub target_scale: f64,
    pub manual_transition: Option<ViewportTransition>,
    /// Enter/hold/return progress of the active zoom (0 without one).
    pub progress: f64,
}
impl Default for ZoomSample {
    fn default() -> Self {
        Self { centered: false, scale: 1.0, focus: (0.5, 0.5), framing_progress: 0.0, target_scale: 1.0, manual_transition: None, progress: 0.0 }
    }
}

/// The latest-started zoom whose effect covers `time` (with return).
pub fn active_zoom(clips: &[ZoomClip], time: f64) -> Option<usize> {
    if !time.is_finite() {
        return None;
    }
    let started = clips.iter().rposition(|c| c.start <= time)?;
    (0..=started).rev().find(|&i| time >= clips[i].start && time <= clips[i].effect_end())
}

/// The focus a zoom moves to: an automatic zoom follows the supplied focus.
pub fn zoom_target_focus(clip: &ZoomClip, automatic_focus: Option<(f64, f64)>) -> (f64, f64) {
    let constrain = |(x, y): (f64, f64)| (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
    match automatic_focus {
        Some(focus) if clip.automatic => constrain(focus),
        _ => constrain(clip.focus),
    }
}

/// The zoom at `time` (macOS `ZoomInterpolator.sample`).
pub fn sample_zoom(
    clips: &[ZoomClip],
    time: f64,
    motion: &MotionSettings,
    automatic_focus: Option<(f64, f64)>,
    inherited_automatic_focus: Option<(f64, f64)>,
    reanchor_automatic_entry: bool,
) -> ZoomSample {
    let Some(index) = active_zoom(clips, time) else {
        return ZoomSample::default();
    };
    let clip = &clips[index];
    let target = zoom_target_focus(clip, automatic_focus);
    // Touching zooms are one camera move: start from the previous held state.
    let inherited = index
        .checked_sub(1)
        .map(|i| &clips[i])
        .filter(|previous| (previous.end - clip.start).abs() <= ADJACENCY)
        .map(|previous| (previous.scale, zoom_target_focus(previous, inherited_automatic_focus), previous.centered));
    let requested_enter = if inherited.is_some() && clip.enter <= 0.001 { motion.default_zoom_transition_duration } else { clip.enter };
    let enter = requested_enter.min(clip.duration());
    let progress = if enter > 0.001 && time < clip.start + enter {
        let local = (time - clip.start) / enter;
        let offset = if reanchor_automatic_entry { 0.0 } else { clip.enter_offset };
        eased(offset + (1.0 - offset) * local, clip.easing, &clip.curve, motion)
    } else if time <= clip.end {
        1.0
    } else if clip.exit > 0.001 {
        let local = (time - clip.end) / clip.exit;
        1.0 - eased(clip.exit_offset + (1.0 - clip.exit_offset) * local, clip.easing, &clip.curve, motion)
    } else {
        0.0
    };
    if let (Some((from_scale, from_focus, from_centered)), true) = (inherited, time <= clip.end) {
        let scale = mix(from_scale, clip.scale, progress);
        return ZoomSample {
            centered: clip.centered,
            scale,
            focus: (mix(from_focus.0, target.0, progress), mix(from_focus.1, target.1, progress)),
            framing_progress: 1.0,
            target_scale: scale,
            manual_transition: (!clip.automatic || clip.centered || from_centered).then_some(ViewportTransition {
                from_centered,
                to_centered: clip.centered,
                from_scale,
                from_focus,
                to_scale: clip.scale,
                to_focus: clip.focus,
                progress,
            }),
            progress,
        };
    }
    ZoomSample {
        centered: clip.centered,
        scale: mix(1.0, clip.scale, progress),
        focus: target,
        framing_progress: progress,
        target_scale: clip.scale,
        manual_transition: None,
        progress,
    }
}

/// How a zoom moves the screen: a point p (0...1 of the cropped screen) is
/// shown at 0.5 + scale·(p − 0.5) + translation.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ZoomViewport {
    pub scale: f64,
    pub translation: (f64, f64),
}
impl ZoomViewport {
    /// Edge targets are framed inside this inset at full zoom.
    pub const FRAMING_INSET: f64 = 0.30;
    pub fn apply(&self, (x, y): (f64, f64)) -> (f64, f64) {
        (0.5 + self.scale * (x - 0.5) + self.translation.0, 0.5 + self.scale * (y - 0.5) + self.translation.1)
    }
    /// The part of the screen shown in its unzoomed rectangle: x, y, w, h.
    pub fn window(&self) -> [f64; 4] {
        let w = 1.0 / self.scale;
        [0.5 - (0.5 + self.translation.0) * w, 0.5 - (0.5 + self.translation.1) * w, w, w]
    }
    /// `crop` is x, y, w, h of the source; `covering` (x, y, w, h in the
    /// screen's own unzoomed coordinates) is the canvas when the screen
    /// already covers it, which the zoomed screen must keep covering.
    pub fn make(sample: &ZoomSample, crop: [f64; 4], covering: Option<[f64; 4]>) -> Self {
        if let Some(t) = sample.manual_transition {
            let framed = |scale, focus, centered| {
                Self::make(
                    &ZoomSample { scale, focus, centered, framing_progress: 1.0, ..ZoomSample::default() },
                    crop,
                    covering,
                )
            };
            let (from, to) = (framed(t.from_scale, t.from_focus, t.from_centered), framed(t.to_scale, t.to_focus, t.to_centered));
            let p = t.progress.clamp(0.0, 1.0);
            return Self {
                scale: mix(from.scale, to.scale, p),
                translation: (mix(from.translation.0, to.translation.0, p), mix(from.translation.1, to.translation.1, p)),
            };
        }
        let scale = sample.scale.clamp(1.0, 6.0);
        let [cx, cy, cw, ch] = crop;
        let local = (((sample.focus.0 - cx) / cw).clamp(0.0, 1.0), ((sample.focus.1 - cy) / ch).clamp(0.0, 1.0));
        let inset = Self::FRAMING_INSET;
        let destination = if sample.centered { (0.5,0.5) } else { (local.0.clamp(inset, 1.0 - inset), local.1.clamp(inset, 1.0 - inset)) };
        let progress = sample.framing_progress.clamp(0.0, 1.0);
        let desired = (mix(local.0, destination.0, progress), mix(local.1, destination.1, progress));
        let scaled = (0.5 + scale * (local.0 - 0.5), 0.5 + scale * (local.1 - 0.5));
        let mut translation = (desired.0 - scaled.0, desired.1 - scaled.1);
        if let Some([vx, vy, vw, vh]) = covering.filter(|_| !sample.centered) {
            translation.0 = translation.0.max(vx + vw - 0.5 - scale / 2.0).min(vx - 0.5 + scale / 2.0);
            translation.1 = translation.1.max(vy + vh - 0.5 - scale / 2.0).min(vy - 0.5 + scale / 2.0);
        }
        Self { scale, translation }
    }
}

impl Project {
    /// The zooms as evaluated over this project's output.
    pub fn resolved_zooms(&self) -> Vec<ZoomClip> {
        resolve_zooms(&self.zooms, self.video_duration())
    }
    /// The zoom at output `time` and how it frames the cropped screen (kept
    /// covering the screen's own rectangle). Prepare a `ZoomTrack` to sample
    /// many times.
    pub fn zoom_at(&self, time: f64) -> (ZoomSample, ZoomViewport) {
        ZoomTrack::new(self).viewport(time)
    }
    /// Timing of the screen motions sorted for `sample_track`, with their indices.
    pub fn screen_timings(&self) -> (Vec<usize>, Vec<Timing>) {
        sorted_timings(self.screen_motions.iter().map(|m| (&m.id, m.timing())))
    }
    /// A screen 3D clip is shown (entering, holding or returning) at `time`.
    pub fn screen_motion_active(&self, time: f64) -> bool {
        let (_, timings) = self.screen_timings();
        timings
            .iter()
            .rposition(|t| t.start <= time)
            .is_some_and(|k| !(timings[k].return_duration > 0.0 && time >= timings[k].effect_end()))
    }
    pub fn camera_timings(&self) -> (Vec<usize>, Vec<Timing>) {
        sorted_timings(self.camera_motions.iter().map(|m| (&m.id, m.timing())))
    }
}

fn sorted_timings<'a>(clips: impl Iterator<Item = (&'a String, Timing)>) -> (Vec<usize>, Vec<Timing>) {
    let mut all: Vec<(usize, &String, Timing)> = clips.enumerate().map(|(i, (id, t))| (i, id, t)).collect();
    all.sort_by(|a, b| a.2.start.total_cmp(&b.2.start).then_with(|| a.1.to_uppercase().cmp(&b.1.to_uppercase())));
    all.into_iter().map(|(i, _, t)| (i, t)).unzip()
}

impl ScreenMotion {
    pub fn timing(&self) -> Timing {
        Timing {
            start: self.start,
            duration: self.duration,
            lead_in: self.transition.clamp(0.0, 5.0),
            lead_in_offset: self.lead_in_progress_offset.clamp(0.0, 1.0),
            return_duration: self.return_duration.clamp(0.0, 5.0),
            return_offset: self.return_progress_offset.clamp(0.0, 1.0),
            easing: self.easing,
            curve: self.custom_curve,
        }
    }
}
impl CameraMotion {
    pub fn timing(&self) -> Timing {
        Timing {
            start: self.start,
            duration: self.duration,
            lead_in: self.transition.clamp(0.0, 5.0),
            lead_in_offset: self.lead_in_progress_offset.clamp(0.0, 1.0),
            return_duration: self.return_duration.clamp(0.0, 5.0),
            return_offset: self.return_progress_offset.clamp(0.0, 1.0),
            easing: self.easing,
            curve: self.custom_curve,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bezier_presets_match_their_curves() {
        let m = MotionSettings::default();
        for easing in [Easing::Linear, Easing::Quadratic, Easing::Cubic, Easing::Quintic, Easing::Spring] {
            assert_eq!(eased(0.0, easing, &BezierCurve::CUBIC, &m), 0.0);
            assert_eq!(eased(1.0, easing, &BezierCurve::CUBIC, &m), 1.0);
        }
        assert!((eased(0.3, Easing::Linear, &BezierCurve::CUBIC, &m) - 0.3).abs() < 1e-4);
        // Symmetric presets pass through the middle.
        for easing in [Easing::Quadratic, Easing::Cubic, Easing::Quintic] {
            assert!((eased(0.5, easing, &BezierCurve::CUBIC, &m) - 0.5).abs() < 1e-4);
        }
        // Steeper presets are slower at the start.
        let q = eased(0.2, Easing::Quadratic, &BezierCurve::CUBIC, &m);
        let c = eased(0.2, Easing::Cubic, &BezierCurve::CUBIC, &m);
        let f = eased(0.2, Easing::Quintic, &BezierCurve::CUBIC, &m);
        assert!(q > c && c > f, "{q} {c} {f}");
        // A custom curve uses its own handles.
        let custom = BezierCurve { x1: 0.0, y1: 1.0, x2: 0.0, y2: 1.0 };
        assert!(eased(0.2, Easing::Custom, &custom, &m) > 0.5);
    }
    #[test]
    fn spring_overshoots_and_ends_on_one() {
        let m = MotionSettings::default();
        let values: Vec<f64> = (1..100).map(|i| eased(i as f64 / 100.0, Easing::Spring, &BezierCurve::CUBIC, &m)).collect();
        assert!(values.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(values[50] > 0.8, "{}", values[50]);
    }
    #[test]
    fn swift_raw_easings_round_trip() {
        for e in [Easing::Linear, Easing::Quadratic, Easing::Cubic, Easing::Quintic, Easing::Spring, Easing::Custom] {
            assert_eq!(Easing::from_swift(e.swift()), Some(e));
        }
    }
    fn timing(start: f64, duration: f64, lead_in: f64, ret: f64) -> Timing {
        Timing { start, duration, lead_in, lead_in_offset: 0.0, return_duration: ret, return_offset: 0.0, easing: Easing::Linear, curve: BezierCurve::CUBIC }
    }
    #[test]
    fn tracks_chain_touching_clips_and_return_otherwise() {
        let m = MotionSettings::default();
        let clips = [timing(1.0, 2.0, 1.0, 0.5), timing(3.0 + 0.005, 2.0, 1.0, 0.5), timing(8.0, 1.0, 0.0, 0.0)];
        assert_eq!(sample_track(&clips, 0.5, &m), TrackSample::State(None));
        match sample_track(&clips, 1.5, &m) {
            TrackSample::Mix { from: None, to: Some(0), progress } => assert!((progress - 0.5).abs() < 1e-4),
            other => panic!("{other:?}"),
        }
        // Within the sub-frame gap the first target holds; the second starts from it.
        assert_eq!(sample_track(&clips, 3.002, &m), TrackSample::State(Some(0)));
        assert!(matches!(sample_track(&clips, 3.5, &m), TrackSample::Mix { from: Some(0), to: Some(1), .. }));
        // The second returns to the base after it ends.
        assert!(matches!(sample_track(&clips, 5.2, &m), TrackSample::Mix { from: Some(1), to: None, .. }));
        assert_eq!(sample_track(&clips, 6.0, &m), TrackSample::State(None));
        // No lead-in jumps; no return holds the target.
        assert_eq!(sample_track(&clips, 8.5, &m), TrackSample::State(Some(2)));
        assert_eq!(sample_track(&clips, 20.0, &m), TrackSample::State(Some(2)));
    }
    #[test]
    fn progress_offsets_resume_a_cut_transition() {
        let m = MotionSettings::default();
        let mut clip = timing(0.0, 2.0, 1.0, 1.0);
        clip.lead_in_offset = 0.5;
        clip.return_offset = 0.5;
        match sample_track(&[clip], 0.0, &m) {
            TrackSample::Mix { progress, .. } => assert!((progress - 0.5).abs() < 1e-4),
            other => panic!("{other:?}"),
        }
        match sample_track(&[clip], 2.5, &m) {
            TrackSample::Mix { progress, .. } => assert!((progress - 0.75).abs() < 1e-4),
            other => panic!("{other:?}"),
        }
        assert_eq!(continued_phase_offset(0.25, 1.0, 1.0, (0.0, 0.5)), 0.25);
    }
    fn zoom(start: f64, duration: f64, scale: f64, x: f64, y: f64) -> Zoom {
        let mut z = Zoom::new(start, duration, scale, x, y);
        z.easing = Easing::Linear;
        z.transition = 0.5;
        z.exit_duration = 0.5;
        z
    }
    #[test]
    fn zoom_enters_holds_and_returns_after_its_end() {
        let m = MotionSettings::default();
        let clips = resolve_zooms(&[zoom(1.0, 2.0, 2.0, 0.5, 0.5)], 10.0);
        let s = |t| sample_zoom(&clips, t, &m, None, None, false);
        assert_eq!(s(0.5).scale, 1.0);
        assert!((s(1.25).scale - 1.5).abs() < 1e-4);
        assert_eq!(s(2.0).scale, 2.0);
        assert_eq!(s(3.0).scale, 2.0);
        assert!((s(3.25).scale - 1.5).abs() < 1e-4);
        assert_eq!(s(3.6).scale, 1.0);
    }
    #[test]
    fn touching_zooms_chain_and_the_last_fits_the_output() {
        let m = MotionSettings::default();
        let mut second = zoom(3.0, 2.0, 3.0, 0.8, 0.8);
        second.transition = 0.0;
        let clips = resolve_zooms(&[zoom(1.0, 2.0, 2.0, 0.2, 0.2), second], 5.2);
        // The first does not return; the last returns within the output.
        assert_eq!(clips[0].exit, 0.0);
        assert!((clips[1].effect_end() - 5.2).abs() < 1e-9);
        // A zero enter after a touching zoom uses the default hand-off.
        let s = sample_zoom(&clips, 3.35, &m, None, None, false);
        assert!(s.scale > 2.0 && s.scale < 3.0, "{}", s.scale);
        let t = s.manual_transition.unwrap();
        assert_eq!((t.from_scale, t.to_scale), (2.0, 3.0));
    }
    #[test]
    fn viewport_frames_edges_inside_the_safe_area() {
        let s = ZoomSample { centered: false, scale: 2.0, focus: (0.0, 1.0), framing_progress: 1.0, target_scale: 2.0, manual_transition: None, progress: 1.0 };
        let v = ZoomViewport::make(&s, [0.0, 0.0, 1.0, 1.0], None);
        let (x, y) = v.apply((0.0, 1.0));
        assert!((x - 0.3).abs() < 1e-9 && (y - 0.7).abs() < 1e-9);
        // Covering keeps the screen over its own rectangle.
        let w = ZoomViewport::make(&s, [0.0, 0.0, 1.0, 1.0], Some([0.0, 0.0, 1.0, 1.0])).window();
        assert!(w[0].abs() < 1e-9 && (w[1] - 0.5).abs() < 1e-9 && (w[2] - 0.5).abs() < 1e-9);
    }
}
