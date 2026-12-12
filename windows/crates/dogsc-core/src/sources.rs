use crate::*;

fn yes() -> bool {
    true
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceAsset {
    pub id: String,
    pub name: String,
    pub source_path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    #[serde(default = "yes")]
    pub has_audio: bool,
    #[serde(default)]
    pub pointer_events: Vec<PointerEvent>,
    #[serde(default)]
    pub camera: Camera,
    #[serde(default)]
    pub audio: AudioStyle,
    /// Displays recorded together (screen group); empty for one screen.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screens: Vec<ScreenTile>,
    #[serde(default, flatten)]
    pub extra: Extra,
}
#[derive(Clone, Copy)]
pub struct SourceContext<'a> {
    pub id: Option<&'a str>,
    pub name: &'a str,
    pub source_path: &'a str,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub pointer_events: &'a [PointerEvent],
    pub camera: &'a Camera,
    pub audio: &'a AudioStyle,
}
impl SourceAsset {
    /// The checks `Project::validate` applies to a recording's own fields. Earlier this
    /// built a throwaway `Project` and cloned every pointer event per source, which made
    /// each edit of a long recording cost tens of milliseconds.
    pub fn validate(&self) -> CoreResult<()> {
        if !self.duration.is_finite()
            || self.duration < 0.0
            || !self.fps.is_finite()
            || self.fps <= 0.0
            || self.width == 0
            || self.height == 0
        {
            return Err("Invalid source duration, dimensions or frame rate".into());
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
        if self.camera.active_ranges.as_ref().is_some_and(|ranges| {
            ranges.iter().any(|r| {
                !r.start.is_finite() || !r.end.is_finite() || r.start < 0.0 || r.end <= r.start
            })
        }) {
            return Err("Invalid camera active range".into());
        }
        if !self.screens.is_empty() {
            validate_screens(&self.screens, self.width, self.height)?;
        }
        Ok(())
    }
    pub fn from_project(project: &Project) -> Self {
        let mut extra = project.extra.clone();
        extra.remove("packageRoot");
        extra.remove("workspaceProjectPath");
        extra.remove("workspaceMain");
        extra.remove("timelineLibrary");
        // This has a typed SourceAsset field; keeping the flattened copy
        // would write duplicate JSON keys and prevent package reload.
        extra.remove("hasAudio");
        if let Some(legacy) = &project.legacy_document {
            extra.insert("legacyDocument".into(), legacy.clone());
        }
        Self {
            id: project.id.clone(),
            name: project.name.clone(),
            source_path: project.source_path.clone(),
            duration: project.duration,
            width: project.width,
            height: project.height,
            fps: project.fps,
            has_audio: project
                .extra
                .get("hasAudio")
                .and_then(Value::as_bool)
                .unwrap_or(true),
            pointer_events: project.pointer_events.clone(),
            camera: project.camera.clone(),
            audio: project.audio.clone(),
            screens: project.screens.clone(),
            extra,
        }
    }
    fn context(&self) -> SourceContext<'_> {
        SourceContext {
            id: Some(&self.id),
            name: &self.name,
            source_path: &self.source_path,
            duration: self.duration,
            width: self.width,
            height: self.height,
            fps: self.fps,
            has_audio: self.has_audio,
            pointer_events: &self.pointer_events,
            camera: &self.camera,
            audio: &self.audio,
        }
    }
}
impl Project {
    pub fn library_empty(&self) -> bool {
        self.extra.get("libraryEmpty").and_then(Value::as_bool) == Some(true)
    }
    pub fn source_for_segment(&self, segment: &Segment) -> Option<&SourceAsset> {
        segment
            .source_id
            .as_ref()
            .and_then(|id| self.sources.iter().find(|s| &s.id == id))
    }
    pub fn resolve_source(&self, source_id: Option<&str>) -> CoreResult<SourceContext<'_>> {
        match source_id {
            Some(id) => self
                .sources
                .iter()
                .find(|s| s.id == id)
                .map(SourceAsset::context)
                .ok_or_else(|| format!("Unknown recording source {id}")),
            None => Ok(SourceContext {
                id: None,
                name: &self.name,
                source_path: &self.source_path,
                duration: self.duration,
                width: self.width,
                height: self.height,
                fps: self.fps,
                has_audio: self
                    .extra
                    .get("hasAudio")
                    .and_then(Value::as_bool)
                    .unwrap_or(true),
                pointer_events: &self.pointer_events,
                camera: &self.camera,
                audio: &self.audio,
            }),
        }
    }
    pub(crate) fn validate_sources(&self) -> CoreResult<()> {
        let mut ids = std::collections::HashSet::new();
        for source in &self.sources {
            if source.id.is_empty() || !ids.insert(&source.id) {
                return Err("Duplicate or empty source asset ID".into());
            }
            source.validate()?;
        }
        Ok(())
    }
    /// Map raw capture coordinates into the fixed project screen rectangle,
    /// matching the exporter's contain-scale and centered letterboxing.
    pub fn source_point(&self, source: &SourceContext<'_>, x: f64, y: f64) -> (f64, f64) {
        let scale = (self.width as f64 / source.width as f64)
            .min(self.height as f64 / source.height as f64);
        let w = source.width as f64 * scale;
        let h = source.height as f64 * scale;
        (
            ((self.width as f64 - w) / 2.0 + x * w) / self.width as f64,
            ((self.height as f64 - h) / 2.0 + y * h) / self.height as f64,
        )
    }
    pub fn promote_sources(&mut self) {
        if self.library_empty() {
            return;
        }
        if self.segments.iter().any(|s| s.source_id.is_none())
            || self.markers.iter().any(|m| !m.extra.contains_key("outputTime") && m.source_id.is_none())
            || self.sources.is_empty()
        {
            let mut primary = SourceAsset::from_project(self);
            if self.sources.iter().any(|s| s.id == primary.id) {
                primary.id = new_id();
            }
            let id = primary.id.clone();
            self.sources.insert(0, primary);
            for s in &mut self.segments {
                if s.source_id.is_none() {
                    s.source_id = Some(id.clone());
                }
            }
            for marker in &mut self.markers {
                if !marker.extra.contains_key("outputTime") && marker.source_id.is_none() {
                    marker.source_id = Some(id.clone());
                }
            }
        }
        // The screen group now lives on its source.
        self.screens.clear();
        self.version = 2;
    }
    /// Append references and edit metadata only. No media is decoded or rewritten.
    pub fn append_recording(&self, recording: &Project) -> CoreResult<Project> {
        self.validate()?;
        recording.validate()?;
        if recording
            .extra
            .get("workspaceMain")
            .and_then(Value::as_bool)
            == Some(true)
            && recording.id == self.id
        {
            return Err("Cannot append the main timeline to itself".into());
        }
        let mut next = self.clone();
        next.promote_sources();
        let mut take = recording.clone();
        take.promote_sources();
        let offset = next.video_duration();
        let mut source_map = std::collections::HashMap::new();
        let had_camera = next
            .sources
            .iter()
            .any(|s| !s.camera.source_path.is_empty());
        for mut source in take.sources {
            let old = source.id.clone();
            if let Some(existing) = next
                .sources
                .iter()
                .find(|s| s.id == source.id && s.source_path == source.source_path)
            {
                source_map.insert(old, existing.id.clone());
                continue;
            }
            if next.sources.iter().any(|s| s.id == source.id) {
                source.id = new_id();
            }
            source_map.insert(old, source.id.clone());
            next.sources.push(source);
        }
        if !had_camera
            && next
                .sources
                .iter()
                .any(|s| !s.camera.source_path.is_empty())
        {
            next.camera.enabled = true;
        }
        if !next.sources.is_empty() {
            next.extra.remove("libraryEmpty");
        }
        let segment_map: std::collections::HashMap<_,_> = take.segments.iter().map(|s| (s.id.clone(),new_id())).collect();
        for mut segment in take.segments {
            if let Some(start) = segment.extra.get("start").and_then(Value::as_f64) {
                segment.extra.insert("start".into(), (offset + start).into());
            }
            segment.id = segment_map[&segment.id].clone();
            if let Some(transition) = segment.extra.get_mut("transition") {
                if let Some(next) = transition.get("nextId").and_then(Value::as_str).and_then(|id| segment_map.get(id)) {
                    transition["nextId"] = next.clone().into();
                } else { segment.extra.remove("transition"); }
            }
            segment.source_id = segment
                .source_id
                .and_then(|id| source_map.get(&id).cloned());
            next.segments.push(segment);
        }
        for mut marker in take.markers {
            marker.id = new_id();
            marker.source_id = marker.source_id.and_then(|id| source_map.get(&id).cloned());
            if let Some(time) = marker.extra.get("outputTime").and_then(|v| v.as_f64()) {
                marker.source_id = None;
                marker.source_time = offset + time;
                marker.extra.insert("outputTime".into(), marker.source_time.into());
            }
            next.markers.push(marker);
        }
        macro_rules! append_effects {
            ($field:ident) => {
                for mut effect in take.$field {
                    effect.id = new_id();
                    effect.start += offset;
                    next.$field.push(effect);
                }
            };
        }
        append_effects!(zooms);
        append_effects!(screen_motions);
        append_effects!(camera_motions);
        for sticker in &mut take.stickers {
            if let Some(id) = sticker.media_source_id().and_then(|id|source_map.get(id)) {
                sticker.extra.insert("mediaSourceId".into(),id.clone().into());
            }
        }
        append_effects!(stickers);
        append_effects!(redactions);
        next.validate()?;
        Ok(next)
    }
}
