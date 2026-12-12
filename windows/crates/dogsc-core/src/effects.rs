//! Renderer-independent scene values. Positions and sizes are normalized to the
//! canvas except redaction rectangles, which use source-screen coordinates.
use crate::*;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct CameraMotion {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub transition: f64,
    pub return_duration: f64,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub roundness: f64,
    pub opacity: f64,
    pub shape: String,
    /// Ease of the lead-in and return.
    pub easing: Easing,
    pub custom_curve: BezierCurve,
    /// Phase the lead-in or return resumes from after a cut.
    pub lead_in_progress_offset: f64,
    pub return_progress_offset: f64,
    /// Authored transition lengths kept through edits that shorten them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_lead_in_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_return_duration: Option<f64>,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for CameraMotion {
    fn default() -> Self {
        Self {
            id: new_id(),
            start: 0.0,
            duration: 3.0,
            transition: 0.7,
            return_duration: 0.7,
            x: 0.86,
            y: 0.82,
            size: 0.35,
            roundness: 0.5,
            opacity: 1.0,
            shape: "square".into(),
            easing: Easing::Cubic,
            custom_curve: BezierCurve::CUBIC,
            lead_in_progress_offset: 0.0,
            return_progress_offset: 0.0,
            preferred_lead_in_duration: None,
            preferred_return_duration: None,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct FocusEffect {
    pub shape: String,
    pub target: String,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub blur: f64,
    pub softness: f64,
    pub dimming: f64,
    pub angle: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for FocusEffect {
    fn default() -> Self {
        Self {
            shape: "radial".into(),
            target: "animation".into(),
            x: 0.5,
            y: 0.5,
            size: 0.45,
            blur: 0.35,
            softness: 0.5,
            dimming: 0.18,
            angle: 0.0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FocusScene {
    pub shape: String,
    pub center_x: f64,
    pub center_y: f64,
    pub size: f64,
    pub blur_radius: f64,
    pub softness: f64,
    pub dimming: f64,
    pub angle: f64,
    pub amount: f64,
}

pub fn motion_amount(
    time: f64,
    start: f64,
    duration: f64,
    transition: f64,
    return_duration: f64,
) -> f64 {
    if time < start {
        return 0.0;
    }
    let enter = transition.min(duration);
    if time < start + enter && enter > 0.0 {
        smoothstep((time - start) / enter)
    } else if time <= start + duration || return_duration <= 0.0 {
        1.0
    } else {
        1.0 - smoothstep((time - start - duration) / return_duration)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TimeRange {
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Camera {
    pub enabled: bool,
    pub source_path: String,
    pub start_offset: f64,
    pub source_start_time: f64,
    pub time_scale: f64,
    pub source_end_time: Option<f64>,
    /// Source-screen clock intervals with actual camera footage. None is the
    /// legacy/full-length behavior; an explicit empty list hides the camera.
    pub active_ranges: Option<Vec<TimeRange>>,
    /// Placement across the free canvas (0...1); in an older Windows project
    /// (`placement` empty) the centre instead.
    pub x: f64,
    pub y: f64,
    /// Height, fraction of the canvas' shorter side (older: side, of its width).
    pub size: f64,
    /// square, circle, horizontal, vertical or original.
    pub shape: String,
    pub roundness: f64,
    pub mirrored: bool,
    pub opacity: f64,
    pub scale_during_zoom: f64,
    /// Border (pixels at a 1080 short side) and shadow strength.
    #[serde(default = "zero")]
    pub border_width: f64,
    #[serde(default = "zero")]
    pub shadow_strength: f64,
    /// Visual focus and zoom of the picture inside its shape.
    pub content_x: f64,
    pub content_y: f64,
    pub content_scale: f64,
    /// "fraction": the macOS layout; empty: an older Windows centre.
    #[serde(default)]
    pub placement: String,
    #[serde(flatten)]
    pub extra: Extra,
}
fn zero() -> f64 {
    0.0
}
impl Default for Camera {
    fn default() -> Self {
        Self {
            enabled: false,
            source_path: String::new(),
            start_offset: 0.0,
            source_start_time: 0.0,
            time_scale: 1.0,
            source_end_time: None,
            active_ranges: None,
            // As macOS places a new camera.
            x: 0.96,
            y: 0.47,
            size: 0.29,
            shape: "square".into(),
            roundness: 0.5,
            mirrored: true,
            opacity: 1.0,
            scale_during_zoom: 0.7,
            border_width: 3.0,
            shadow_strength: 0.25,
            content_x: 0.5,
            content_y: 0.5,
            content_scale: 1.0,
            placement: "fraction".into(),
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct CursorStyle {
    pub visible: bool,
    pub size: f64,
    pub hide_when_idle: bool,
    pub idle_delay: f64,
    pub click_effect: bool,
    pub click_color: String,
    pub time_offset: f64,
    pub smoothing: bool,
    /// Sprite id from shared/cursor-styles.json (unknown ids render as the
    /// arrow), or "automatic": the cursor shape recorded at each moment.
    pub style: String,
    /// ripple, glow, pulse or burst.
    pub click_style: String,
    pub click_alpha: f64,
    pub click_scale: f64,
    /// Tilt-while-moving strength: 0 off, 2–4 as in macOS.
    pub tilt: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for CursorStyle {
    fn default() -> Self {
        Self {
            visible: true,
            // As macOS starts: 1.25× its 44-pixel arrow (26.5 of the
            // sprites' 32 units) at a 1080-pixel short side.
            size: 1.25 * 44.0 * 32.0 / 26.5,
            hide_when_idle: false,
            idle_delay: 1.2,
            click_effect: true,
            click_color: "#EDA647".into(),
            time_offset: 0.0,
            smoothing: true,
            style: "automatic".into(),
            click_style: "ripple".into(),
            click_alpha: 0.8,
            click_scale: 1.0,
            tilt: 2.0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Intro {
    pub enabled: bool,
    /// converge, sideSlide or light3D.
    pub preset: String,
    pub duration: f64,
    pub motion_curve: ElementCurve,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_curve: Option<BezierCurve>,
    /// Delay between the elements' entrances.
    pub stagger: f64,
    /// Which of screen, camera and stickers enter, and in what order.
    pub included_elements: Vec<String>,
    pub element_order: Vec<String>,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Intro {
    fn default() -> Self {
        Self {
            enabled: false,
            preset: "light3D".into(),
            duration: 2.2,
            motion_curve: ElementCurve::Swift,
            custom_curve: None,
            stagger: 0.16,
            included_elements: OPENING_ELEMENTS.map(String::from).to_vec(),
            element_order: OPENING_ELEMENTS.map(String::from).to_vec(),
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct AudioStyle {
    pub system_volume: f64,
    pub microphone_volume: f64,
    pub system_muted: bool,
    pub microphone_muted: bool,
    pub microphone_path: String,
    pub microphone_offset: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for AudioStyle {
    fn default() -> Self {
        Self {
            system_volume: 0.82,
            microphone_volume: 0.9,
            system_muted: false,
            microphone_muted: false,
            microphone_path: String::new(),
            microphone_offset: 0.0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct ScreenMotion {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub transition: f64,
    pub return_duration: f64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub rotation_x: f64,
    pub rotation_y: f64,
    pub rotation_z: f64,
    pub perspective: f64,
    pub focus_effect: Option<FocusEffect>,
    /// Ease of the lead-in and return.
    pub easing: Easing,
    pub custom_curve: BezierCurve,
    /// Phase the lead-in or return resumes from after a cut.
    pub lead_in_progress_offset: f64,
    pub return_progress_offset: f64,
    /// Authored transition lengths kept through edits that shorten them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_lead_in_duration: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_return_duration: Option<f64>,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for ScreenMotion {
    fn default() -> Self {
        Self {
            id: new_id(),
            start: 0.0,
            duration: 3.0,
            transition: 0.7,
            return_duration: 0.7,
            x: 0.5,
            y: 0.5,
            scale: 1.0,
            rotation_x: 0.0,
            rotation_y: 0.0,
            rotation_z: 0.0,
            perspective: 0.65,
            focus_effect: None,
            easing: Easing::Cubic,
            custom_curve: BezierCurve::CUBIC,
            lead_in_progress_offset: 0.0,
            return_progress_offset: 0.0,
            preferred_lead_in_duration: None,
            preferred_return_duration: None,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CameraScene {
    pub source_path: String,
    pub source_time: f64,
    /// Its rectangle on a 1920 × 1080 canvas, as fractions of it.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Corner radius and border there, pixels.
    pub radius: f64,
    pub border: f64,
    pub opacity: f64,
    pub mirrored: bool,
    /// The visible part of the camera picture (fractions of it).
    pub content: [f64; 4],
}
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScreenScene {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub rotation_x: f64,
    pub rotation_y: f64,
    pub rotation_z: f64,
    pub perspective: f64,
    pub opacity: f64,
    pub corners: [[f64; 2]; 4],
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RedactionScene {
    pub id: String,
    /// Source area, fractions of the recording.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Blur in source pixels (4 + 44 × intensity, growing with the transition).
    pub blur_radius: f64,
    /// The transition's progress.
    pub amount: f64,
    pub style: String,
    /// Fraction of the area's shorter side.
    pub corner_radius: f64,
    /// Darkening outside a spotlight at this time.
    pub dimming: f64,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EffectsScene {
    pub camera: Option<CameraScene>,
    pub screen: ScreenScene,
    pub stickers: Vec<StickerScene>,
    /// What the stickers do to the picture behind them.
    pub sticker_backdrop: StickerBackdrop,
    pub redactions: Vec<RedactionScene>,
    pub cursor: Option<CursorScene>,
    pub system_gain: f64,
    pub microphone_gain: f64,
    pub focus: Option<FocusScene>,
}
/// The cursor of a frame: its hotspot on the project plane (fractions of it),
/// its sprite (none: hidden, click effects only), lean (degrees, clockwise)
/// and the progress of its click effect.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CursorScene {
    pub x: f64,
    pub y: f64,
    pub sprite: Option<String>,
    pub rotation: f64,
    pub click: Option<f64>,
}
/// The sprite drawn for a recorded macOS/Windows cursor shape.
pub fn cursor_sprite(style: &CursorStyle, asset: Option<&str>) -> Option<String> {
    if !style.visible {
        return None;
    }
    if style.style != "automatic" {
        return Some(style.style.clone());
    }
    Some(
        match asset.unwrap_or("system.arrow") {
            "system.hidden" => return None,
            "system.pointing-hand" | "system.open-hand" | "system.closed-hand" => "pointing-hand",
            "system.crosshair" => "crosshair",
            "system.ibeam" => "ibeam",
            "system.not-allowed" => "not-allowed",
            "system.touch-dot" => "touch-dot",
            _ => "arrow",
        }
        .into(),
    )
}
fn timing_fields_valid(curve: &BezierCurve, lead_in: f64, ret: f64, preferred_lead_in: Option<f64>, preferred_return: Option<f64>) -> bool {
    [curve.x1, curve.y1, curve.x2, curve.y2].iter().all(|v| v.is_finite())
        && (0.0..=1.0).contains(&lead_in)
        && (0.0..=1.0).contains(&ret)
        && preferred_lead_in.iter().chain(preferred_return.iter()).all(|v| v.is_finite() && *v >= 0.0)
}
pub fn smoothstep(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
/// Symmetric enter/exit, where duration includes both transition windows.
pub fn envelope(time: f64, start: f64, duration: f64, transition: f64) -> f64 {
    if time < start || time >= start + duration {
        return 0.0;
    }
    let ramp = transition.min(duration / 2.0);
    if ramp <= 0.0 {
        return 1.0;
    }
    smoothstep(((time - start) / ramp).min((start + duration - time) / ramp))
}

impl Project {
    pub(crate) fn validate_effects(&self) -> CoreResult<()> {
        let c = &self.camera;
        if c.active_ranges.as_ref().is_some_and(|ranges| {
            ranges.iter().any(|r| {
                !r.start.is_finite() || !r.end.is_finite() || r.start < 0.0 || r.end <= r.start
            })
        }) {
            return Err("Invalid camera active range".into());
        }
        if [
            c.start_offset,
            c.source_start_time,
            c.time_scale,
            c.x,
            c.y,
            c.size,
            c.roundness,
            c.opacity,
            c.scale_during_zoom,
            self.cursor.size,
            self.cursor.idle_delay,
            self.cursor.time_offset,
            self.cursor.click_alpha,
            self.cursor.click_scale,
            self.cursor.tilt,
            self.intro.duration,
            self.audio.system_volume,
            self.audio.microphone_volume,
            self.audio.microphone_offset,
        ]
        .iter()
        .any(|v| !v.is_finite())
        {
            return Err("Non-finite camera, cursor, intro or audio value".into());
        }
        if c.time_scale <= 0.0
            || c.start_offset < 0.0
            || c.source_start_time < 0.0
            || !(0.0..=1.0).contains(&c.opacity)
            || !(0.0..=2.0).contains(&c.size)
            || c.source_end_time.is_some_and(|t| !t.is_finite() || t < 0.0)
            || self.cursor.size < 0.0
            || self.cursor.idle_delay < 0.0
            || !(0.0..=1.0).contains(&self.cursor.click_alpha)
            || !(0.25..=3.0).contains(&self.cursor.click_scale)
            || ![self.motion.cursor_spring_mass, self.motion.cursor_spring_stiffness, self.motion.cursor_spring_damping]
                .iter()
                .all(|v| v.is_finite() && *v > 0.0)
            || !(0.0..=4.0).contains(&self.cursor.tilt)
            || (self.intro.enabled && self.intro.duration <= 0.0)
            || !(0.0..=2.0).contains(&self.audio.system_volume)
            || !(0.0..=2.0).contains(&self.audio.microphone_volume)
        {
            return Err("Camera, cursor, intro or audio setting is out of range".into());
        }
        for m in &self.screen_motions {
            if [
                m.start,
                m.duration,
                m.transition,
                m.return_duration,
                m.x,
                m.y,
                m.scale,
                m.rotation_x,
                m.rotation_y,
                m.rotation_z,
                m.perspective,
            ]
            .iter()
            .any(|v| !v.is_finite())
                || m.start < 0.0
                || m.duration <= 0.0
                || m.transition < 0.0
                || m.return_duration < 0.0
                || m.scale <= 0.0
                || m.perspective < 0.0
                || !timing_fields_valid(&m.custom_curve, m.lead_in_progress_offset, m.return_progress_offset, m.preferred_lead_in_duration, m.preferred_return_duration)
            {
                return Err(format!("Invalid screen motion {}", m.id));
            }
        }
        for m in &self.camera_motions {
            if [
                m.start,
                m.duration,
                m.transition,
                m.return_duration,
                m.x,
                m.y,
                m.size,
                m.roundness,
                m.opacity,
            ]
            .iter()
            .any(|v| !v.is_finite())
                || m.start < 0.0
                || m.duration <= 0.0
                || m.transition < 0.0
                || m.return_duration < 0.0
                || m.size <= 0.0
                || !(0.0..=1.0).contains(&m.opacity)
                || !timing_fields_valid(&m.custom_curve, m.lead_in_progress_offset, m.return_progress_offset, m.preferred_lead_in_duration, m.preferred_return_duration)
            {
                return Err(format!("Invalid camera motion {}", m.id));
            }
        }
        for f in self
            .zooms
            .iter()
            .filter_map(|z| z.focus_effect.as_ref())
            .chain(
                self.screen_motions
                    .iter()
                    .filter_map(|m| m.focus_effect.as_ref()),
            )
        {
            if [f.x, f.y, f.size, f.blur, f.softness, f.dimming, f.angle]
                .iter()
                .any(|v| !v.is_finite())
                || f.size <= 0.0
                || !(0.0..=1.0).contains(&f.blur)
                || !(0.0..=1.0).contains(&f.softness)
                || !(0.0..=1.0).contains(&f.dimming)
            {
                return Err("Invalid focus effect".into());
            }
        }
        for s in &self.stickers {
            if [
                s.start,
                s.duration,
                s.x,
                s.y,
                s.width,
                s.rotation,
                s.opacity,
                s.enter_duration,
                s.exit_duration,
                s.corner_radius,
                s.border_width,
                s.shadow_opacity,
                s.shadow_radius,
                s.shadow_offset_x,
                s.shadow_offset_y,
                s.backdrop_blur,
            ]
            .iter()
            .any(|v| !v.is_finite())
                || s.start < 0.0
                || s.duration <= 0.0
                || s.width <= 0.0
                || !(0.0..=1.0).contains(&s.opacity)
                || s.enter_duration < 0.0
                || s.exit_duration < 0.0
                || s.corner_radius < 0.0
                || s.border_width < 0.0
                || !(0.0..=1.0).contains(&s.shadow_opacity)
                || s.shadow_radius < 0.0
                || s.backdrop_blur < 0.0
            {
                return Err(format!("Invalid sticker {}", s.id));
            }
        }
        for r in &self.redactions {
            if [
                r.start,
                r.duration,
                r.x,
                r.y,
                r.width,
                r.height,
                r.intensity,
                r.corner_radius,
                r.spotlight_dimming,
                r.transition_in,
                r.transition_out,
            ]
            .iter()
            .any(|v| !v.is_finite())
                || r.start < 0.0
                || r.duration <= 0.0
                || r.x < 0.0
                || r.y < 0.0
                || r.width <= 0.0
                || r.height <= 0.0
                || r.x + r.width > 1.000_001
                || r.y + r.height > 1.000_001
                || !(0.0..=1.0).contains(&r.intensity)
                || !(0.0..=0.5).contains(&r.corner_radius)
                || !(0.0..=1.0).contains(&r.spotlight_dimming)
                || r.transition_in < 0.0
                || r.transition_out < 0.0
            {
                return Err(format!("Invalid redaction {}", r.id));
            }
        }
        Ok(())
    }
    /// The screen's 3D motion and intro at output `time`; `corners` are its
    /// projected card on a 1920 × 1080 canvas, as fractions of it.
    pub fn screen_at(&self, time: f64) -> ScreenScene {
        self.screen_with(time, &ZoomTrack::new(self))
    }
    pub fn screen_with(&self, time: f64, zooms: &ZoomTrack) -> ScreenScene {
        let (w, h) = (1920.0, 1080.0);
        let Ok(g) = self.screen_geometry(time, w, h, zooms) else { return ScreenScene::default() };
        let s = g.layout.state;
        ScreenScene {
            x: s.x,
            y: s.y,
            scale: s.scale,
            rotation_x: g.rotation[0],
            rotation_y: g.rotation[1],
            rotation_z: g.rotation[2],
            perspective: g.perspective,
            opacity: g.opacity,
            corners: g.quad.map(|[x, y]| [x / w, y / h]),
        }
    }
    pub fn effects_at(&self, time: f64, source_time: f64, zoom_scale: f64) -> EffectsScene {
        self.effects_with(time, source_time, zoom_scale, &ZoomTrack::new(self))
    }
    /// `effects_at` with the project's prepared zooms.
    pub fn effects_with(&self, time: f64, source_time: f64, zoom_scale: f64, zooms: &ZoomTrack) -> EffectsScene {
        let source = self
            .resolve_source(
                self.segment_at(time)
                    .and_then(|(s, _)| s.source_id.as_deref()),
            )
            .unwrap_or_else(|_| self.resolve_source(None).unwrap());
        let screen = self.screen_with(time, zooms);
        let c = &self.camera;
        let track = source.camera;
        let camera_time =
            (source_time - track.start_offset) * track.time_scale + track.source_start_time;
        let mut camera = if c.enabled
            && !track.source_path.is_empty()
            && source_time >= track.start_offset
            && track.source_end_time.is_none_or(|end| camera_time <= end)
        {
            // On a 1920 × 1080 canvas, for a 16:9 picture.
            let g = self.camera_geometry(time, 1920.0, 1080.0, zoom_scale, 16.0 / 9.0);
            Some(CameraScene {
                source_path: track.source_path.clone(),
                source_time: camera_time,
                x: g.rect[0] / 1920.0,
                y: g.rect[1] / 1080.0,
                width: g.rect[2] / 1920.0,
                height: g.rect[3] / 1080.0,
                radius: g.radius,
                border: g.border,
                opacity: g.opacity,
                mirrored: g.mirrored,
                content: g.content,
            })
        } else {
            None
        };
        if let Some(camera) = &mut camera {
            if track.active_ranges.as_ref().is_some_and(|ranges| {
                !ranges
                    .iter()
                    .any(|r| source_time >= r.start && source_time < r.end)
            }) {
                camera.opacity = 0.0;
            }
        }
        let (stickers, sticker_backdrop) = self.stickers_at(time, self.intro.animates_stickers());
        let redactions = self
            .redactions
            .iter()
            .filter_map(|r| {
                let amount = r.progress(time);
                if amount <= 0.0 {
                    return None;
                }
                Some(RedactionScene {
                    id: r.id.clone(),
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    blur_radius: (4.0 + 44.0 * r.intensity) * amount,
                    amount,
                    style: r.style.clone(),
                    corner_radius: r.corner_radius,
                    dimming: if r.style == "spotlight" { r.spotlight_dimming * amount } else { 0.0 },
                })
            })
            .collect();
        let pointer = zooms.cursor(self).evaluate(time, zooms);
        let cursor = pointer.cursor.map(|c| CursorScene {
            x: c.x,
            y: c.y,
            sprite: cursor_sprite(&self.cursor, c.asset.as_deref()),
            rotation: c.rotation,
            click: c.click,
        });
        EffectsScene {
            camera,
            screen,
            stickers,
            sticker_backdrop,
            redactions,
            cursor,
            system_gain: if self.audio.system_muted {
                0.0
            } else {
                self.audio.system_volume
            },
            microphone_gain: if self.audio.microphone_muted {
                0.0
            } else {
                self.audio.microphone_volume
            },
            focus: self.focus_with_pointer(time, pointer.position, zooms),
        }
    }

    pub fn focus_at(&self, time: f64) -> Option<FocusScene> {
        let zooms = ZoomTrack::new(self);
        self.focus_with_pointer(time, zooms.cursor(self).evaluate(time, &zooms).position, &zooms)
    }
    pub fn focus_at_with_pointer(
        &self,
        time: f64,
        pointer: Option<(f64, f64)>,
    ) -> Option<FocusScene> {
        self.focus_with_pointer(time, pointer, &ZoomTrack::new(self))
    }
    /// The focus effect at `time`; the zoom's anchor is its (automatic) focus.
    pub fn focus_with_pointer(
        &self,
        time: f64,
        pointer: Option<(f64, f64)>,
        zooms: &ZoomTrack,
    ) -> Option<FocusScene> {
        let crop = &self.canvas.crop;
        // The active 3D clip's focus owns the effect; otherwise the active zoom's.
        let (order, timings) = self.screen_timings();
        let screen = timings
            .iter()
            .rposition(|t| t.start <= time)
            .filter(|&k| !(timings[k].return_duration > 0.0 && time >= timings[k].effect_end()))
            .map(|k| (&self.screen_motions[order[k]], timings[k]))
            .filter(|(m, _)| m.focus_effect.is_some());
        let (effect, anchor, timing, holds) = if let Some((m, timing)) = screen {
            let anchor = (crop.x + m.x * crop.width, crop.y + m.y * crop.height);
            (m.focus_effect.as_ref()?, anchor, timing, timing.return_duration == 0.0)
        } else {
            let z = &zooms.clips[active_zoom(&zooms.clips, time)?];
            let effect = self.zooms[z.index].focus_effect.as_ref()?;
            let sample = zooms.sample(time);
            let timing = Timing {
                start: z.start,
                duration: z.duration(),
                lead_in: z.enter,
                lead_in_offset: z.enter_offset,
                return_duration: z.exit,
                return_offset: z.exit_offset,
                easing: z.easing,
                curve: z.curve,
            };
            (effect, sample.focus, timing, false)
        };
        if !(0.1..=1.0).contains(&effect.size) || (effect.blur <= 0.0 && effect.dimming <= 0.0) {
            return None;
        }
        let amount = focus_progress(&timing, time, holds, &self.motion);
        if amount <= 0.0 {
            return None;
        }
        let center = match effect.target.as_str() {
            "fixed" => (effect.x, effect.y),
            "pointer" => pointer.unwrap_or(anchor),
            _ => anchor,
        };
        let center = (center.0.clamp(0.0, 1.0), center.1.clamp(0.0, 1.0));
        // A centre cropped away shows no effect.
        let local = ((center.0 - crop.x) / crop.width, (center.1 - crop.y) / crop.height);
        if !(0.0..=1.0).contains(&local.0) || !(0.0..=1.0).contains(&local.1) {
            return None;
        }
        Some(FocusScene {
            shape: effect.shape.clone(),
            center_x: local.0,
            center_y: local.1,
            size: effect.size,
            // Gaussian radius at a 1080-pixel canvas short edge.
            blur_radius: effect.blur * 28.0,
            softness: effect.softness,
            dimming: effect.dimming,
            angle: effect.angle,
            amount,
        })
    }
}

/// How far a focus effect is shown: in with its clip's lead-in, out with its
/// return; a 3D clip without a return keeps it.
fn focus_progress(timing: &Timing, time: f64, holds: bool, motion: &MotionSettings) -> f64 {
    if time < timing.start {
        return 0.0;
    }
    let enter = timing.lead_in.min(timing.duration);
    let (linear, exiting) = if enter > 0.0 && time < timing.start + enter {
        (timing.lead_in_offset + (1.0 - timing.lead_in_offset) * (time - timing.start) / enter, false)
    } else if time < timing.end() {
        return 1.0;
    } else if timing.return_duration > 0.0 {
        (timing.return_offset + (1.0 - timing.return_offset) * (time - timing.end()) / timing.return_duration, true)
    } else {
        return if holds { 1.0 } else { 0.0 };
    };
    let e = eased(linear.clamp(0.0, 1.0), timing.easing, &timing.curve, motion);
    (if exiting { 1.0 - e } else { e }).clamp(0.0, 1.0)
}
