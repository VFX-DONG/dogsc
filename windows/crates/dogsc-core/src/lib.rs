//! Portable project model and editing rules. Seconds use a source clock for
//! recorded events and an output clock for authored animation.
mod canvas;
mod cursor;
mod effects;
mod expressions;
mod legacy;
mod package;
mod placement;
mod prepared;
mod screens;
mod sources;
mod timeline;
pub use canvas::*;
pub use cursor::*;
pub use effects::*;
pub use expressions::*;
pub use legacy::*;
pub use package::*;
pub use placement::*;
pub use prepared::*;
pub use screens::*;
pub use sources::*;
pub use timeline::*;
#[cfg(test)]
mod tests;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub type Extra = Map<String, Value>;
pub type CoreResult<T> = Result<T, String>;
pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn one() -> f64 {
    1.0
}
fn center() -> f64 {
    0.5
}
fn transition() -> f64 {
    0.7
}
fn default_origin() -> String {
    "manual".into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    #[serde(default = "new_id")]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    pub source_start: f64,
    pub source_duration: f64,
    #[serde(default = "one")]
    pub playback_rate: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement: Option<SegmentPlacement>,
    #[serde(default, flatten)]
    pub extra: Extra,
}
impl Segment {
    pub fn new(source_start: f64, source_duration: f64) -> Self {
        Self {
            id: new_id(),
            source_id: None,
            source_start,
            source_duration,
            playback_rate: 1.0,
            placement: None,
            extra: Extra::new(),
        }
    }
    pub fn output_duration(&self) -> f64 {
        self.source_duration / self.playback_rate
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Canvas {
    pub aspect_ratio: String,
    pub background: String,
    /// Gaussian blur for image backgrounds, in pixels at a 1080-pixel short edge.
    pub background_blur: f64,
    pub padding: f64,
    pub corner_radius: f64,
    pub shadow: f64,
    pub crop: Crop,
    pub position_x: f64,
    pub position_y: f64,
    pub scale: f64,
    pub border_width: f64,
    pub border_color: String,
    pub frame_style: String,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Canvas {
    fn default() -> Self {
        Self {
            aspect_ratio: "custom".into(),
            background: "#e8edea".into(),
            background_blur: 0.0,
            padding: 0.0,
            corner_radius: 0.0,
            shadow: 0.0,
            crop: Crop::default(),
            position_x: 0.5,
            position_y: 0.5,
            scale: 1.0,
            border_width: 0.0,
            border_color: "#FFFFFF".into(),
            frame_style: "none".into(),
            // New projects start at 2K 16:9, 30 fps; the editor keeps the
            // project plane equal to this format.
            extra: default_format_extra(),
        }
    }
}

pub const DEFAULT_FORMAT: (u32, u32, f64) = (2560, 1440, 30.0);

fn default_format_extra() -> Extra {
    let (width, height, fps) = DEFAULT_FORMAT;
    let mut extra = Extra::new();
    extra.insert("customAspectRatio".into(), serde_json::json!({ "width": width, "height": height }));
    extra.insert("format".into(), serde_json::json!({ "width": width, "height": height, "fps": fps }));
    extra
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Zoom {
    #[serde(default = "new_id")]
    pub id: String,
    pub start: f64,
    pub duration: f64,
    pub scale: f64,
    #[serde(default = "center")]
    pub x: f64,
    #[serde(default = "center")]
    pub y: f64,
    #[serde(default = "transition")]
    pub transition: f64,
    #[serde(default = "default_origin")]
    pub origin: String,
    #[serde(default)]
    pub focus_effect: Option<FocusEffect>,
    #[serde(default, flatten)]
    pub extra: Extra,
}
impl Zoom {
    pub fn new(start: f64, duration: f64, scale: f64, x: f64, y: f64) -> Self {
        Self {
            id: new_id(),
            start,
            duration,
            scale,
            x,
            y,
            transition: transition(),
            origin: default_origin(),
            focus_effect: None,
            extra: Extra::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    #[serde(default = "new_id")]
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    pub source_time: f64,
    pub number: u32,
    #[serde(default, flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PointerEvent {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub kind: String,
    #[serde(default, flatten)]
    pub extra: Extra,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    #[serde(default = "new_id")]
    pub id: String,
    pub name: String,
    pub version: u32,
    pub source_path: String,
    /// Duration of the original recording, not the edited timeline.
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub segments: Vec<Segment>,
    #[serde(default)]
    pub sources: Vec<SourceAsset>,
    /// Displays recorded together with this media (screen group); empty for one screen.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screens: Vec<ScreenTile>,
    #[serde(default)]
    pub canvas: Canvas,
    #[serde(default)]
    pub zooms: Vec<Zoom>,
    #[serde(default)]
    pub markers: Vec<Marker>,
    #[serde(default)]
    pub pointer_events: Vec<PointerEvent>,
    #[serde(default)]
    pub camera: Camera,
    #[serde(default)]
    pub cursor: CursorStyle,
    #[serde(default)]
    pub intro: Intro,
    #[serde(default)]
    pub audio: AudioStyle,
    #[serde(default)]
    pub screen_motions: Vec<ScreenMotion>,
    #[serde(default)]
    pub camera_motions: Vec<CameraMotion>,
    #[serde(default)]
    pub stickers: Vec<Sticker>,
    #[serde(default)]
    pub redactions: Vec<Redaction>,
    /// Original macOS document. Unimplemented fields survive Windows save/load.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy_document: Option<Value>,
    #[serde(default, flatten)]
    pub extra: Extra,
}

impl Project {
    pub fn new(
        name: impl Into<String>,
        source_path: impl Into<String>,
        duration: f64,
        width: u32,
        height: u32,
        fps: f64,
    ) -> Self {
        Self {
            id: new_id(),
            name: name.into(),
            version: 1,
            source_path: source_path.into(),
            duration,
            width,
            height,
            fps,
            segments: if duration > 0.0 {
                vec![Segment::new(0.0, duration)]
            } else {
                vec![]
            },
            sources: vec![],
            screens: vec![],
            canvas: Canvas::default(),
            zooms: vec![],
            markers: vec![],
            pointer_events: vec![],
            camera: Camera::default(),
            cursor: CursorStyle::default(),
            intro: Intro::default(),
            audio: AudioStyle::default(),
            screen_motions: vec![],
            camera_motions: vec![],
            stickers: vec![],
            redactions: vec![],
            legacy_document: None,
            extra: Extra::new(),
        }
    }
    pub fn output_duration(&self) -> f64 {
        self.segments.iter().map(Segment::output_duration).sum()
    }
    pub fn validate(&self) -> CoreResult<()> {
        self.validate_effects()?;
        self.validate_canvas()?;
        // Top-level screens describe the top-level media; once that media is a
        // library source the project plane is the output format instead.
        let legacy_media = self.sources.is_empty()
            || self.segments.iter().any(|s| s.source_id.is_none())
            || self.markers.iter().any(|m| m.source_id.is_none());
        if !self.screens.is_empty() && !self.library_empty() && legacy_media {
            validate_screens(&self.screens, self.width, self.height)?;
        }
        if !matches!(self.version, 1 | 2) {
            return Err(format!(
                "Unsupported Windows project version {}",
                self.version
            ));
        }
        if !self.duration.is_finite()
            || self.duration < 0.0
            || !self.fps.is_finite()
            || self.fps <= 0.0
            || self.width == 0
            || self.height == 0
        {
            return Err("Invalid source duration, dimensions or frame rate".into());
        }
        let mut ids = std::collections::HashSet::new();
        self.validate_sources()?;
        for s in &self.segments {
            let source = self.resolve_source(s.source_id.as_deref())?;
            if let Some(placement) = &s.placement {
                placement.validate()?;
            }
            if !ids.insert(&s.id) {
                return Err("Duplicate segment ID".into());
            }
            if !s.source_start.is_finite()
                || !s.source_duration.is_finite()
                || !s.playback_rate.is_finite()
                || s.source_start < 0.0
                || s.source_duration <= 0.0
                || !(0.1..=100.0).contains(&s.playback_rate)
                || s.source_start + s.source_duration > source.duration + 0.000_001
            {
                return Err(format!("Invalid recording segment {}", s.id));
            }
        }
        if !self.output_duration().is_finite() {
            return Err("Output duration overflow".into());
        }
        for z in &self.zooms {
            if [z.start, z.duration, z.scale, z.x, z.y, z.transition]
                .iter()
                .any(|n| !n.is_finite())
                || z.start < 0.0
                || z.duration <= 0.0
                || z.scale < 1.0
                || z.scale > 20.0
                || z.transition < 0.0
                || !(0.0..=1.0).contains(&z.x)
                || !(0.0..=1.0).contains(&z.y)
            {
                return Err(format!("Invalid zoom {}", z.id));
            }
        }
        if [
            self.canvas.padding,
            self.canvas.corner_radius,
            self.canvas.shadow,
        ]
        .iter()
        .any(|n| !n.is_finite() || *n < 0.0)
        {
            return Err("Invalid canvas geometry".into());
        }
        for e in &self.pointer_events {
            if !e.time.is_finite()
                || e.time < 0.0
                || !e.x.is_finite()
                || !e.y.is_finite()
                || !(0.0..=1.0).contains(&e.x)
                || !(0.0..=1.0).contains(&e.y)
            {
                return Err("Invalid pointer event".into());
            }
        }
        for m in &self.markers {
            let source = self.resolve_source(m.source_id.as_deref())?;
            if !m.source_time.is_finite()
                || m.source_time < 0.0
                || m.source_time > source.duration
                || m.number == 0
            {
                return Err("Invalid recording marker".into());
            }
        }
        Ok(())
    }
    pub fn from_json(json: &str) -> CoreResult<Self> {
        let p: Self = serde_json::from_str(json).map_err(|e| e.to_string())?;
        p.validate()?;
        Ok(p)
    }
    pub fn to_json(&self) -> CoreResult<String> {
        self.validate()?;
        serde_json::to_string_pretty(self).map_err(|e| e.to_string())
    }
}
