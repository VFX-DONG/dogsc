//! Editable sequences are document references, never encoded media caches.
use crate::{CoreResult, Project};
use serde_json::Value;
use std::collections::HashSet;

impl crate::Sticker {
    pub fn media_source_id(&self) -> Option<&str> {
        self.extra.get("mediaSourceId")?.as_str().filter(|s| !s.is_empty())
    }
    pub fn media_rate(&self) -> f64 {
        if self.extra.get("mediaFrozen").and_then(Value::as_bool)==Some(true) { return 0.0; }
        self.extra.get("mediaRate").and_then(Value::as_f64).unwrap_or(1.0).clamp(0.1, 100.0)
    }
    pub fn media_time(&self, t: f64) -> f64 {
        self.extra.get("mediaSourceStart").and_then(Value::as_f64).unwrap_or(0.0).max(0.0)
            + (t - self.start).max(0.0) * self.media_rate()
    }
    pub fn media_volume(&self) -> f64 {
        if self.media_rate()==0.0 { return 0.0; }
        if self.extra.get("mediaMuted").and_then(Value::as_bool) != Some(false) { return 0.0; }
        self.extra.get("mediaVolume").and_then(Value::as_f64).unwrap_or(1.0).clamp(0.0, 2.0)
    }
}

impl Project {
    pub fn overlay_project(&self, id: &str) -> CoreResult<Project> {
        if self.is_timeline_object(id) { return self.timeline_object(id); }
        let s = self.resolve_source(Some(id))?;
        let mut child = Project::new(s.name, s.source_path, s.duration, s.width, s.height, s.fps);
        child.id = id.into();
        if let Some(segment) = child.segments.first_mut() { segment.id = id.into(); }
        child.audio = s.audio.clone();
        child.screens = self.sources.iter().find(|a| a.id == id).unwrap().screens.clone();
        child.canvas.padding = 0.0;
        child.canvas.corner_radius = 0.0;
        child.canvas.shadow = 0.0;
        child.canvas.background = "transparent".into();
        Ok(child)
    }

    pub fn timeline_objects(&self) -> &[Value] {
        self.extra.get("timelineLibrary").and_then(|v| v.get("objects")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
    }
    pub fn is_timeline_object(&self, id: &str) -> bool {
        self.timeline_objects().iter().any(|v| v["id"].as_str() == Some(id))
    }
    pub fn has_nested_timeline(&self) -> bool {
        self.stickers.iter().any(|s| s.media_source_id().is_some() && s.media_volume() > 0.0) || self.segments.iter().any(|s| s.source_id.as_deref().is_some_and(|id| self.is_timeline_object(id)))
    }
    pub fn timeline_object(&self, id: &str) -> CoreResult<Project> {
        let object = self.timeline_objects().iter().find(|v| v["id"].as_str() == Some(id)).ok_or("Unknown timeline object")?;
        let content = object["content"].as_object().ok_or("Invalid timeline content")?;
        // Source catalogs and pointer samples are shared by every sequence.
        // Keep them typed instead of serializing the entire recording for each
        // node visited during validation, audio planning and preview setup.
        let mut base = self.clone();
        let sources = std::mem::take(&mut base.sources);
        let pointers = std::mem::take(&mut base.pointer_events);
        let library = base.extra.remove("timelineLibrary");
        let mut value = serde_json::to_value(base).map_err(|e| e.to_string())?;
        let doc = value.as_object_mut().unwrap();
        for key in ["segments", "clipLinks", "orphanedLinks", "gapEnd", "width", "height", "fps", "canvas", "zooms", "markers", "camera", "cursor", "intro", "audio", "screenMotions", "cameraMotions", "stickers", "redactions", "motion", "music", "subtitles", "subtitleStyle", "overlays", "chapterBar", "keystrokeHud", "presentationTheme", "disabledTracks", "renderDuration", "exportSubtitleTrack", "previewCheckerboard", "exportRangeStart", "exportRangeEnd"] { doc.remove(key); }
        doc.extend(content.clone());
        // The sequence is already a composed image, with its own screen group.
        doc.insert("screens".into(), serde_json::json!([]));
        let mut p: Project = serde_json::from_value(value).map_err(|e| format!("Timeline {id}: {e}"))?;
        if let Some(disabled) = p.extra.get("disabledTracks").and_then(Value::as_array).cloned() {
            let duration = p.output_duration();
            let mut value = serde_json::to_value(&p).map_err(|e| e.to_string())?;
            for kind in disabled.iter().filter_map(Value::as_str) {
                if ["zooms","screenMotions","cameraMotions","stickers","redactions","music","subtitles","overlays"].contains(&kind) { value[kind] = serde_json::json!([]); }
            }
            value["renderDuration"] = serde_json::json!(duration);
            p = serde_json::from_value(value).map_err(|e| e.to_string())?;
        }
        p.sources = sources;
        p.pointer_events = pointers;
        if let Some(library) = library { p.extra.insert("timelineLibrary".into(), library); }
        p.validate()?;
        Ok(p)
    }
    /// Validate every object, including unused ones, before recursive evaluation.
    pub fn validate_timeline_graph(&self) -> CoreResult<()> {
        fn visit(p: &Project, id: &str, active: &mut HashSet<String>, done: &mut HashSet<String>) -> CoreResult<()> {
            if active.len() >= 32 { return Err("Timeline nesting exceeds 32 levels".into()); }
            if active.contains(id) { return Err("Timeline objects cannot reference themselves recursively".into()); }
            if done.contains(id) { return Ok(()); }
            active.insert(id.into());
            let child = p.timeline_object(id)?;
            for s in &child.segments { if let Some(next) = s.source_id.as_deref().filter(|id| p.is_timeline_object(id)) { visit(p, next, active, done)?; } }
            // Include hidden lanes so re-enabling one cannot introduce a cycle.
            let object = p.timeline_objects().iter().find(|o| o["id"] == id).unwrap();
            for sticker in object["content"]["stickers"].as_array().into_iter().flatten() {
                if let Some(next) = sticker["mediaSourceId"].as_str().filter(|id| p.is_timeline_object(id)) {
                    visit(p, next, active, done)?;
                }
            }
            active.remove(id); done.insert(id.into()); Ok(())
        }
        let mut ids = HashSet::new(); let mut done = HashSet::new();
        for object in self.timeline_objects() {
            let id = object["id"].as_str().filter(|id| !id.is_empty()).ok_or("Invalid timeline ID")?;
            if !ids.insert(id) { return Err("Duplicate timeline ID".into()); }
            visit(self, id, &mut HashSet::new(), &mut done)?;
        }
        Ok(())
    }
}
