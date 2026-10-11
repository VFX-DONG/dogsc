use dogsc_core::*;
use std::fs;

fn take(name: &str, duration: f64, width: u32, height: u32) -> Project {
    let mut p = Project::new(name, format!("{name}.mp4"), duration, width, height, 30.0);
    p.pointer_events = vec![PointerEvent {
        time: 0.0,
        x: 0.1,
        y: 0.7,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    p.markers.push(Marker {
        id: new_id(),
        source_id: None,
        source_time: 0.5,
        number: 1,
        extra: Extra::new(),
    });
    p
}

#[test]
fn append_preserves_edits_and_source_clocks_through_all_timeline_operations() {
    let mut a = take("a", 4.0, 1920, 1080);
    a.trim_segment(&a.segments[0].id.clone(), 1.0, 3.0).unwrap();
    a.zooms.push(Zoom::new(0.2, 1.0, 2.0, 0.4, 0.6));
    let mut b = take("b", 3.0, 1080, 1920);
    b.pointer_events[0].x = 0.9;
    b.zooms.push(Zoom::new(0.1, 1.0, 1.5, 0.5, 0.5));
    let mut p = a.append_recording(&b).unwrap();
    assert_eq!(p.sources.len(), 2);
    assert_eq!(p.output_duration(), 5.0);
    assert_eq!(p.segments[0].source_start, 1.0);
    assert_eq!(p.zooms[1].start, 2.1);
    let second = p.scene_at(2.0).unwrap();
    assert_eq!(second.source_id.as_deref(), Some(b.id.as_str()));
    assert_eq!(second.source_time, 0.0);
    assert_eq!(second.source_width, 1080);
    assert_eq!(p.output_times_for_source(Some(&b.id), 0.5), vec![2.5]);
    p.split_at(3.0).unwrap();
    let last = p.segments[2].id.clone();
    p.set_playback_rate(&last, 2.0).unwrap();
    p.reorder_segment(&last, 0).unwrap();
    assert_eq!(p.scene_at(0.0).unwrap().source_path, "b.mp4");
    assert_eq!(p.scene_at(0.0).unwrap().source_time, 1.0);
    p.delete_segment(&last).unwrap();
    p.restore_recording().unwrap();
    assert_eq!(p.output_duration(), 7.0);
    assert_eq!(p.segments.len(), 2);
    assert_eq!(p.scene_at(4.0).unwrap().source_path, "b.mp4");
    p.validate().unwrap();
}

#[test]
fn camera_pointer_and_prepared_scene_are_scoped_to_each_asset() {
    let mut a = take("a", 2.0, 1920, 1080);
    a.camera.enabled = true;
    a.camera.source_path = "camera-a.mp4".into();
    let mut b = take("b", 3.0, 320, 1920);
    b.pointer_events = vec![
        PointerEvent {
            time: 0.0,
            x: 0.1,
            y: 0.7,
            kind: "move".into(),
            extra: Extra::new(),
        },
        PointerEvent {
            time: 0.3,
            x: 0.2,
            y: 0.7,
            kind: "move".into(),
            extra: Extra::new(),
        },
    ];
    b.camera.source_path = "camera-b.mp4".into();
    b.camera.enabled = false; // Global enabled wins; this asset only provides its track.
    b.camera.start_offset = 0.25;
    b.camera.time_scale = 1.2;
    b.camera.active_ranges = Some(vec![TimeRange {
        start: 0.5,
        end: 1.0,
    }]);
    let p = a.append_recording(&b).unwrap();
    let prepared = PreparedScene::new(&p).unwrap();
    for i in 0..500 {
        let t = i as f64 / 100.0;
        assert_eq!(p.scene_at(t), prepared.sample(t), "at {t}");
    }
    assert!(p.scene_at(2.2).unwrap().effects.camera.is_none());
    assert!(p.scene_at(2.6).unwrap().effects.camera.unwrap().opacity > 0.0);
    assert_eq!(
        p.scene_at(3.1).unwrap().effects.camera.unwrap().opacity,
        0.0
    );
    assert!(ffmpeg_camera_expressions(&p, 30.0)
        .unwrap()
        .opacity
        .contains("2.500000"));
}

#[test]
fn legacy_missing_ids_remain_valid_and_explicit_unknown_ids_fail() {
    let a = take("legacy", 2.0, 640, 360);
    let mut value = serde_json::to_value(&a).unwrap();
    value.as_object_mut().unwrap().remove("sources");
    let mut legacy: Project = serde_json::from_value(value).unwrap();
    legacy.validate().unwrap();
    legacy.segments[0].source_id = Some("missing".into());
    assert!(legacy.validate().is_err());
    assert!(legacy.scene_at(0.5).is_none());
    let appended = a.append_recording(&a).unwrap();
    assert_eq!(appended.sources.len(), 1);
    assert_ne!(appended.segments[0].id, appended.segments[1].id);
}

#[test]
fn removing_sources_ripples_effects_and_empty_library_never_restores_deleted_source() {
    let a = take("first", 2.0, 640, 360);
    let mut b = take("second", 3.0, 640, 360);
    b.zooms.push(Zoom::new(1.0, 1.0, 2.0, 0.5, 0.5));
    let mut p = a.append_recording(&b).unwrap();
    p.remove_source(&a.id).unwrap();
    assert_eq!(p.output_duration(), 3.0);
    assert_eq!(p.zooms[0].start, 1.0);
    assert!(p
        .markers
        .iter()
        .all(|m| m.source_id.as_deref() == Some(b.id.as_str())));
    p.remove_source(&b.id).unwrap();
    assert!(p.library_empty());
    assert!(p.sources.is_empty());
    assert!(p.segments.is_empty());
    let mut restored = Project::from_json(&p.to_json().unwrap()).unwrap();
    restored.restore_recording().unwrap();
    assert!(restored.segments.is_empty());
    let appended = restored.append_recording(&a).unwrap();
    assert!(!appended.library_empty());
    assert_eq!(appended.sources.len(), 1);
    assert_eq!(appended.output_duration(), 2.0);
    let mut clip_only = a.clone();
    clip_only
        .delete_segment(&clip_only.segments[0].id.clone())
        .unwrap();
    assert!(clip_only.segments.is_empty());
    clip_only.restore_recording().unwrap();
    assert_eq!(clip_only.output_duration(), 2.0);
    let action: EditAction =
        serde_json::from_value(serde_json::json!({"type":"removeSource","sourceId":a.id})).unwrap();
    assert!(apply_edit(&a, action).unwrap().library_empty());
}

#[test]
fn portable_multi_asset_main_save_can_retry_from_older_take_snapshot() {
    let root = std::env::temp_dir().join(format!("dogsc-multiple-{}", new_id()));
    fs::create_dir_all(&root).unwrap();
    let mut a = take("a", 2.0, 640, 360);
    let mut b = take("b", 3.0, 360, 640);
    for (i, p) in [&mut a, &mut b].into_iter().enumerate() {
        for (label, path) in [
            ("screen", &mut p.source_path),
            ("camera", &mut p.camera.source_path),
            ("microphone", &mut p.audio.microphone_path),
        ] {
            let asset = root.join(format!("{i}-{label}.mp4"));
            fs::write(&asset, format!("unaltered recording {i} {label}")).unwrap();
            *path = asset.to_string_lossy().into_owned();
        }
    }
    let original = save_project_package(&a, &root.join("take.dogscproject")).unwrap();
    let main = original.append_recording(&b).unwrap();
    let target = root.join("main.dogscproject");
    save_project_package(&main, &target).unwrap();
    let mut newer_snapshot = main.clone();
    newer_snapshot.name = "Edited while the save was running".into();
    save_project_package(&newer_snapshot, &target).unwrap();
    let loaded = load_project_package(&target, |_| panic!("native needs no probe"))
        .unwrap()
        .project;
    assert_eq!(loaded.name, newer_snapshot.name);
    assert_eq!(loaded.sources.len(), 2);
    for source in &loaded.sources {
        for path in [
            &source.source_path,
            &source.camera.source_path,
            &source.audio.microphone_path,
        ] {
            assert!(std::path::Path::new(path).starts_with(&target));
            assert!(fs::read_to_string(path)
                .unwrap()
                .starts_with("unaltered recording"));
        }
    }
    assert_eq!(
        load_project_package(&root.join("take.dogscproject"), |_| panic!(
            "native needs no probe"
        ))
        .unwrap()
        .project
        .name,
        "a"
    );
    save_project_package(&loaded, &target).unwrap();
    let mut empty = loaded.clone();
    for id in loaded.sources.iter().map(|source| source.id.clone()) {
        empty.remove_source(&id).unwrap();
    }
    save_project_package(&empty, &target).unwrap();
    let mut reopened = load_project_package(&target, |_| panic!("native needs no probe"))
        .unwrap()
        .project;
    assert!(reopened.library_empty());
    assert!(reopened.segments.is_empty());
    reopened.restore_recording().unwrap();
    assert!(reopened.segments.is_empty());
    assert!(std::path::Path::new(&reopened.source_path).is_file());
    fs::remove_dir_all(&root).unwrap();
}
