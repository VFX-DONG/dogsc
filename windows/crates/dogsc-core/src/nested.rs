//! Editable sequences are document references, never encoded media caches.
use crate::{CoreResult, Project};
use serde_json::Value;
use std::collections::HashSet;

impl Project {
    pub fn timeline_objects(&self) -> &[Value] {
        self.extra.get("timelineLibrary").and_then(|v| v.get("objects")).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
    }
    pub fn is_timeline_object(&self, id: &str) -> bool {
        self.timeline_objects().iter().any(|v| v["id"].as_str() == Some(id))
    }
    pub fn has_nested_timeline(&self) -> bool {
        self.segments.iter().any(|s| s.source_id.as_deref().is_some_and(|id| self.is_timeline_object(id)))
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
        for key in ["segments", "gapEnd", "width", "height", "fps", "canvas", "zooms", "markers", "camera", "cursor", "intro", "audio", "screenMotions", "cameraMotions", "stickers", "redactions", "motion", "music", "subtitles", "subtitleStyle", "disabledTracks", "renderDuration", "exportSubtitleTrack", "previewCheckerboard", "exportRangeStart", "exportRangeEnd"] { doc.remove(key); }
        doc.extend(content.clone());
        // The sequence is already a composed image, with its own screen group.
        doc.insert("screens".into(), serde_json::json!([]));
        let mut p: Project = serde_json::from_value(value).map_err(|e| format!("Timeline {id}: {e}"))?;
        if let Some(disabled) = p.extra.get("disabledTracks").and_then(Value::as_array).cloned() {
            let duration = p.output_duration();
            let mut value = serde_json::to_value(&p).map_err(|e| e.to_string())?;
            for kind in disabled.iter().filter_map(Value::as_str) {
                if ["zooms","screenMotions","cameraMotions","stickers","redactions","music","subtitles"].contains(&kind) { value[kind] = serde_json::json!([]); }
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
