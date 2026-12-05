//! IPC-only pointer tracks. Project files remain complete and self-contained.
use dogsc_core::{PointerEvent, Project};
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};

#[derive(Default, Deserialize)]
pub struct PointerBindings {
    pub root: Option<String>,
    #[serde(default)]
    pub sources: HashMap<String, String>,
}

#[derive(Default)]
pub struct PointerCache(HashMap<String, Arc<Vec<PointerEvent>>>);

impl PointerCache {
    /// Build a new cache transactionally; callers commit it only after send succeeds.
    pub fn prepare(
        &self,
        mut project: Option<Project>,
        bindings: Option<PointerBindings>,
        uploads: HashMap<String, Vec<PointerEvent>>,
    ) -> Result<(Option<Project>, Self), String> {
        let Some(bindings) = bindings else { return Ok((project, Self::default())); };
        let p = project.as_mut().ok_or("Pointer bindings require a project")?;
        if bindings.sources.keys().any(|id| !p.sources.iter().any(|source| &source.id == id)) {
            return Err("Unknown pointer source".into());
        }
        let uploaded: HashMap<_, _> = uploads.into_iter().map(|(id, events)| (id, Arc::new(events))).collect();
        let mut next = HashMap::new();
        let mut resolve = |id: &str| -> Result<Vec<PointerEvent>, String> {
            let events = uploaded.get(id).or_else(|| self.0.get(id))
                .ok_or_else(|| format!("Missing pointer track: {id}"))?;
            next.insert(id.to_owned(), Arc::clone(events));
            Ok(events.as_ref().clone())
        };
        if let Some(id) = bindings.root { p.pointer_events = resolve(&id)?; }
        for source in &mut p.sources {
            if let Some(id) = bindings.sources.get(&source.id) { source.pointer_events = resolve(id)?; }
        }
        Ok((project, Self(next)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn project() -> Project { Project::new("fixture", "test.mp4", 10.0, 1920, 1080, 30.0) }
    fn event() -> PointerEvent {
        PointerEvent { time: 1.0, x: 0.2, y: 0.3, kind: "move".into(), extra: Default::default() }
    }
    fn root() -> Option<PointerBindings> {
        Some(PointerBindings { root: Some("track".into()), ..Default::default() })
    }
    #[test]
    fn tracks_survive_metadata_edits_and_are_pruned_on_close() {
        let (first, cache) = PointerCache::default().prepare(Some(project()), root(),
            HashMap::from([("track".into(), vec![event()])])).unwrap();
        assert_eq!(first.unwrap().pointer_events, vec![event()]);
        let (second, cache) = cache.prepare(Some(project()), root(), HashMap::new()).unwrap();
        assert_eq!(second.unwrap().pointer_events, vec![event()]);
        assert_eq!(cache.0.len(), 1);
        let (_, cache) = cache.prepare(None, None, HashMap::new()).unwrap();
        assert!(cache.0.is_empty());
        assert!(cache.prepare(Some(project()), root(), HashMap::new()).is_err());
    }
    #[test]
    fn shared_root_and_source_bindings_rehydrate_without_duplicate_cache_entries() {
        let mut p = project();
        let source = dogsc_core::SourceAsset::from_project(&p);
        let source_id = source.id.clone();
        p.sources.push(source);
        let bindings = Some(PointerBindings {
            root: Some("shared".into()),
            sources: HashMap::from([(source_id, "shared".into())]),
        });
        let (restored, cache) = PointerCache::default().prepare(Some(p), bindings,
            HashMap::from([("shared".into(), vec![event()])])).unwrap();
        let restored = restored.unwrap();
        assert_eq!(restored.pointer_events, restored.sources[0].pointer_events);
        assert_eq!(restored.sources[0].pointer_events, vec![event()]);
        assert_eq!(cache.0.len(), 1);
        let unknown = Some(PointerBindings {
            sources: HashMap::from([("deleted-source".into(), "shared".into())]),
            ..Default::default()
        });
        assert!(cache.prepare(Some(project()), unknown, HashMap::new()).is_err());
    }
    #[test]
    fn rejected_update_keeps_previous_cache_usable() {
        let (_, cache) = PointerCache::default().prepare(Some(project()), root(),
            HashMap::from([("track".into(), vec![event()])])).unwrap();
        let unknown = Some(PointerBindings { root: Some("missing".into()), ..Default::default() });
        assert!(cache.prepare(Some(project()), unknown, HashMap::new()).is_err());
        assert!(cache.prepare(Some(project()), root(), HashMap::new()).is_ok());
    }
}
