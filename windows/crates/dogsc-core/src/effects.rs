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
            x: 0.80,
            y: 0.65,
            size: 0.35,
            roundness: 0.5,
            opacity: 1.0,
            shape: "circle".into(),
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
pub fn camera_roundness(shape: &str, roundness: f64) -> f64 {
    match shape {
        "circle" => 0.5,
        "square" => 0.0,
        _ => roundness.clamp(0.0, 0.5),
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
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub shape: String,
    pub roundness: f64,
    pub mirrored: bool,
    pub opacity: f64,
    pub scale_during_zoom: f64,
    #[serde(flatten)]
    pub extra: Extra,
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
            x: 0.86,
            y: 0.72,
            size: 0.25,
            shape: "circle".into(),
            roundness: 0.5,
            mirrored: true,
            opacity: 1.0,
            scale_during_zoom: 0.7,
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
    /// Sprite id from shared/cursor-styles.json; unknown ids render as the arrow.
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
            size: 24.0,
            hide_when_idle: false,
            idle_delay: 2.0,
            click_effect: true,
            click_color: "#FFD54A".into(),
            time_offset: 0.0,
            smoothing: true,
            style: "arrow".into(),
            click_style: "ripple".into(),
            click_alpha: 180.0 / 255.0,
            click_scale: 1.0,
            tilt: 0.0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Intro {
    pub enabled: bool,
    pub preset: String,
    pub duration: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Intro {
    fn default() -> Self {
        Self {
            enabled: false,
            preset: "converge".into(),
            duration: 1.2,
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
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Sticker {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub source_path: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub rotation: f64,
    pub opacity: f64,
    pub animation: String,
    pub transition: f64,
    pub layer: i32,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Sticker {
    fn default() -> Self {
        Self {
            id: new_id(),
            start: 0.0,
            duration: 3.0,
            source_path: String::new(),
            x: 0.5,
            y: 0.5,
            width: 0.3,
            rotation: 0.0,
            opacity: 1.0,
            animation: "pop".into(),
            transition: 0.35,
            layer: 0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Redaction {
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub intensity: f64,
    pub style: String,
    pub transition: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Redaction {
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
            transition: 0.0,
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CameraScene {
    pub source_path: String,
    pub source_time: f64,
    pub x: f64,
    pub y: f64,
    pub size: f64,
    pub opacity: f64,
    pub shape: String,
    pub roundness: f64,
    pub mirrored: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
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
pub struct StickerScene {
    pub id: String,
    pub source_path: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub rotation: f64,
    pub opacity: f64,
    pub scale: f64,
    pub layer: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RedactionScene {
    pub id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub blur_radius: f64,
    pub amount: f64,
    pub style: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EffectsScene {
    pub camera: Option<CameraScene>,
    pub screen: ScreenScene,
    pub stickers: Vec<StickerScene>,
    pub redactions: Vec<RedactionScene>,
    pub cursor_opacity: f64,
    pub cursor_size: f64,
    pub click_radius: f64,
    pub click_opacity: f64,
    pub click_color: String,
    pub system_gain: f64,
    pub microphone_gain: f64,
    pub focus: Option<FocusScene>,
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
                s.transition,
            ]
            .iter()
            .any(|v| !v.is_finite())
                || s.start < 0.0
                || s.duration <= 0.0
                || s.width <= 0.0
                || !(0.0..=1.0).contains(&s.opacity)
                || s.transition < 0.0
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
                r.transition,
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
                || r.transition < 0.0
            {
                return Err(format!("Invalid redaction {}", r.id));
            }
        }
        Ok(())
    }
    /// The screen's 3D motion and intro animation at output `time`.
    pub fn screen_at(&self, time: f64) -> ScreenScene {
        let mut screen = ScreenScene {
            x: 0.5,
            y: 0.5,
            scale: 1.0,
            rotation_x: 0.0,
            rotation_y: 0.0,
            rotation_z: 0.0,
            perspective: 0.65,
            opacity: 1.0,
            corners: [[0.0; 2]; 4],
        };
        let mut motions: Vec<_> = self.screen_motions.iter().collect();
        motions.sort_by(|a, b| a.start.total_cmp(&b.start));
        for motion in motions {
            if time < motion.start {
                break;
            }
            let enter = motion.transition.min(motion.duration);
            let amount = if time < motion.start + enter && enter > 0.0 {
                smoothstep((time - motion.start) / enter)
            } else if time <= motion.start + motion.duration || motion.return_duration <= 0.0 {
                1.0
            } else {
                1.0 - smoothstep((time - motion.start - motion.duration) / motion.return_duration)
            };
            if amount > 0.0 {
                screen.x += (motion.x - screen.x) * amount;
                screen.y += (motion.y - screen.y) * amount;
                screen.scale += (motion.scale - screen.scale) * amount;
                screen.rotation_x += (motion.rotation_x - screen.rotation_x) * amount;
                screen.rotation_y += (motion.rotation_y - screen.rotation_y) * amount;
                screen.rotation_z += (motion.rotation_z - screen.rotation_z) * amount;
                screen.perspective = motion.perspective;
            }
        }
        if self.intro.enabled && self.intro.duration > 0.0 && time < self.intro.duration {
            let progress = smoothstep(time / self.intro.duration);
            screen.opacity = progress;
            match self.intro.preset.as_str() {
                "sideSlide" => screen.x += (1.0 - progress) * 0.3,
                "light3D" => {
                    screen.rotation_y += (1.0 - progress) * 28.0;
                    screen.scale *= 0.85 + 0.15 * progress;
                }
                _ => screen.scale *= 0.75 + 0.25 * progress,
            }
        }
        screen.corners = project_corners(&screen, self.cropped_aspect());
        screen
    }
    pub fn effects_at(&self, time: f64, source_time: f64, zoom_scale: f64) -> EffectsScene {
        let source = self
            .resolve_source(
                self.segment_at(time)
                    .and_then(|(s, _)| s.source_id.as_deref()),
            )
            .unwrap_or_else(|_| self.resolve_source(None).unwrap());
        let screen = self.screen_at(time);
        let c = &self.camera;
        let track = source.camera;
        let camera_time =
            (source_time - track.start_offset) * track.time_scale + track.source_start_time;
        let mut camera = if c.enabled
            && !track.source_path.is_empty()
            && source_time >= track.start_offset
            && track.source_end_time.is_none_or(|end| camera_time <= end)
        {
            Some(CameraScene {
                source_path: track.source_path.clone(),
                source_time: camera_time,
                x: c.x,
                y: c.y,
                size: c.size
                    * (1.0 + (c.scale_during_zoom - 1.0) * (zoom_scale - 1.0).clamp(0.0, 1.0)),
                opacity: c.opacity,
                shape: c.shape.clone(),
                roundness: camera_roundness(&c.shape, c.roundness),
                mirrored: c.mirrored,
            })
        } else {
            None
        };
        if let Some(camera) = &mut camera {
            let mut motions: Vec<_> = self.camera_motions.iter().collect();
            motions.sort_by(|a, b| a.start.total_cmp(&b.start));
            for motion in motions {
                let amount = motion_amount(
                    time,
                    motion.start,
                    motion.duration,
                    motion.transition,
                    motion.return_duration,
                );
                if amount > 0.0 {
                    camera.x += (motion.x - camera.x) * amount;
                    camera.y += (motion.y - camera.y) * amount;
                    camera.size += (motion.size - camera.size) * amount;
                    camera.roundness += (camera_roundness(&motion.shape, motion.roundness)
                        - camera.roundness)
                        * amount;
                    camera.opacity += (motion.opacity - camera.opacity) * amount;
                    if amount >= 0.5 {
                        camera.shape = motion.shape.clone();
                    }
                }
            }
            if track.active_ranges.as_ref().is_some_and(|ranges| {
                !ranges
                    .iter()
                    .any(|r| source_time >= r.start && source_time < r.end)
            }) {
                camera.opacity = 0.0;
            }
        }
        let mut stickers: Vec<_> = self
            .stickers
            .iter()
            .filter_map(|s| {
                let amount = envelope(time, s.start, s.duration, s.transition);
                if amount <= 0.0 {
                    return None;
                }
                let mut x = s.x;
                let mut y = s.y;
                let mut scale = 1.0;
                let mut opacity = s.opacity;
                match s.animation.as_str() {
                    "none" => {}
                    "pop" => {
                        scale = 0.75 + 0.25 * amount;
                        opacity *= amount;
                    }
                    "slideLeft" => {
                        x -= 0.2 * (1.0 - amount);
                        opacity *= amount;
                    }
                    "slideRight" => {
                        x += 0.2 * (1.0 - amount);
                        opacity *= amount;
                    }
                    "slideUp" => {
                        y -= 0.2 * (1.0 - amount);
                        opacity *= amount;
                    }
                    "slideDown" => {
                        y += 0.2 * (1.0 - amount);
                        opacity *= amount;
                    }
                    _ => opacity *= amount,
                }
                Some(StickerScene {
                    id: s.id.clone(),
                    source_path: s.source_path.clone(),
                    x,
                    y,
                    width: s.width,
                    rotation: s.rotation,
                    opacity,
                    scale,
                    layer: s.layer,
                })
            })
            .collect();
        stickers.sort_by_key(|s| s.layer);
        let redactions = self
            .redactions
            .iter()
            .filter_map(|r| {
                let amount = envelope(time, r.start, r.duration, r.transition);
                if amount <= 0.0 {
                    return None;
                }
                Some(RedactionScene {
                    id: r.id.clone(),
                    x: r.x,
                    y: r.y,
                    width: r.width,
                    height: r.height,
                    blur_radius: r.intensity * 40.0,
                    amount,
                    style: r.style.clone(),
                })
            })
            .collect();
        let pointer_time = source_time - self.cursor.time_offset;
        let hidden = source
            .pointer_events
            .iter()
            .filter(|e| e.time <= pointer_time)
            .max_by(|a, b| a.time.total_cmp(&b.time))
            .is_some_and(|e| e.kind == "hidden");
        let activity = crate::prepared::activity_times(source.pointer_events);
        let last = activity.into_iter().rfind(|&t| t <= pointer_time);
        let cursor_opacity = if hidden {
            0.0
        } else {
            crate::prepared::cursor_opacity(&self.cursor, last, pointer_time)
        };
        let click = source
            .pointer_events
            .iter()
            .filter(|e| {
                e.time <= pointer_time && pointer_time - e.time < 0.35 && e.kind.ends_with("Click")
            })
            .max_by(|a, b| a.time.total_cmp(&b.time));
        let progress = click.map(|e| (pointer_time - e.time) / 0.35).unwrap_or(1.0);
        EffectsScene {
            camera,
            screen,
            stickers,
            redactions,
            cursor_opacity,
            cursor_size: self.cursor.size,
            click_radius: self.cursor.size * (0.5 + progress),
            click_opacity: if self.cursor.click_effect && !hidden {
                1.0 - progress
            } else {
                0.0
            },
            click_color: self.cursor.click_color.clone(),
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
            focus: self.focus_at(time, source_time),
        }
    }

    pub fn focus_at(&self, time: f64, source_time: f64) -> Option<FocusScene> {
        let (segment, _) = self.segment_at(time)?;
        let source = self
            .resolve_source(
                self.segment_at(time)
                    .and_then(|(s, _)| s.source_id.as_deref()),
            )
            .ok()?;
        let pointer = pointer_sample(source.pointer_events, source_time - self.cursor.time_offset)
            .and_then(|p| self.segment_source_point(segment, p.x, p.y).ok());
        self.focus_at_with_pointer(time, pointer)
    }
    pub fn focus_at_with_pointer(
        &self,
        time: f64,
        pointer: Option<(f64, f64)>,
    ) -> Option<FocusScene> {
        let screen = self
            .screen_motions
            .iter()
            .filter(|m| {
                m.start <= time
                    && m.focus_effect.is_some()
                    && motion_amount(time, m.start, m.duration, m.transition, m.return_duration)
                        > 0.0
            })
            .max_by(|a, b| a.start.total_cmp(&b.start));
        let zoom = self
            .zooms
            .iter()
            .filter(|z| time >= z.start && time < z.start + z.duration && z.focus_effect.is_some())
            .max_by(|a, b| a.start.total_cmp(&b.start));
        let (effect, anchor, amount) = if let Some(m) = screen {
            (
                m.focus_effect.as_ref()?,
                (m.x, m.y),
                motion_amount(time, m.start, m.duration, m.transition, m.return_duration),
            )
        } else {
            let z = zoom?;
            (
                z.focus_effect.as_ref()?,
                (z.x, z.y),
                envelope(time, z.start, z.duration, z.transition),
            )
        };
        if amount <= 0.0 {
            return None;
        }
        let center = match effect.target.as_str() {
            "fixed" => (effect.x, effect.y),
            "pointer" => pointer.unwrap_or(anchor),
            _ => anchor,
        };
        let crop = &self.canvas.crop;
        Some(FocusScene {
            shape: effect.shape.clone(),
            center_x: ((center.0 - crop.x) / crop.width).clamp(0.0, 1.0),
            center_y: ((center.1 - crop.y) / crop.height).clamp(0.0, 1.0),
            size: effect.size,
            blur_radius: effect.blur * 40.0,
            softness: effect.softness,
            dimming: effect.dimming,
            angle: effect.angle,
            amount,
        })
    }
}

/// Four perspective-projected corners in normalized canvas coordinates,
/// clockwise from top-left. Uses Rx, Ry, Rz (degrees) and a focal distance of
/// 2/max(perspective,.01), in units of the screen's height.
pub fn project_corners(s: &ScreenScene, aspect: f64) -> [[f64; 2]; 4] {
    let (sx, cx) = s.rotation_x.to_radians().sin_cos();
    let (sy, cy) = s.rotation_y.to_radians().sin_cos();
    let (sz, cz) = s.rotation_z.to_radians().sin_cos();
    let d = 2.0 / s.perspective.max(0.01);
    [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(|[x, y]| {
        let (x, y) = (x * aspect * s.scale, y * s.scale);
        let (y, z) = (y * cx, y * sx);
        let (x, z) = (x * cy + z * sy, -x * sy + z * cy);
        let (x, y) = (x * cz - y * sz, x * sz + y * cz);
        let perspective = d / (d - z).max(0.1);
        [s.x + x * perspective / aspect, s.y + y * perspective]
    })
}
