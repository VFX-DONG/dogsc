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
    pub fn from_project(project: &Project) -> Self {
        let mut extra = project.extra.clone();
        extra.remove("packageRoot");
        extra.remove("workspaceProjectPath");
        extra.remove("workspaceMain");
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
            let mut check = Project::new(
                &source.name,
                &source.source_path,
                source.duration,
                source.width,
                source.height,
                source.fps,
            );
            check.pointer_events = source.pointer_events.clone();
            check.camera = source.camera.clone();
            check.audio = source.audio.clone();
            check.validate()?;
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
            || self.markers.iter().any(|m| m.source_id.is_none())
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
                if marker.source_id.is_none() {
                    marker.source_id = Some(id.clone());
                }
            }
        }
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
        let offset = next.output_duration();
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
        for mut segment in take.segments {
            segment.id = new_id();
            segment.source_id = segment
                .source_id
                .and_then(|id| source_map.get(&id).cloned());
            next.segments.push(segment);
        }
        for mut marker in take.markers {
            marker.id = new_id();
            marker.source_id = marker.source_id.and_then(|id| source_map.get(&id).cloned());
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
        append_effects!(stickers);
        append_effects!(redactions);
        next.validate()?;
        Ok(next)
    }
}
