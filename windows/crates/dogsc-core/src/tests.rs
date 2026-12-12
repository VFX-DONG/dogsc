use crate::*;
use serde_json::json;
fn project() -> Project {
    Project::new("Recording", "screen.mp4", 20.0, 1920, 1080, 60.0)
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-8, "{a} != {b}");
}
fn pointer(time: f64, x: f64, y: f64, kind: &str) -> PointerEvent {
    PointerEvent {
        time,
        x,
        y,
        kind: kind.into(),
        extra: Extra::new(),
    }
}
fn metadata() -> SourceMetadata {
    SourceMetadata {
        source_path: "media/screen.mp4".into(),
        duration: 20.0,
        width: 1920,
        height: 1080,
        fps: 60.0,
    }
}
fn swift() -> Value {
    json!({"version":27,"title":"Swift录制","createdAt":"2026-10-10T00:00:00Z","capture":{"retained":true},"camera":{"isHidden":false},"futureUnknown":{"deep":[1,2]},"canvas":{"aspectRatio":"16:9","padding":100,"cornerRadius":24,"shadowStrength":0.28,"backgroundSource":{"kind":"pattern","patternPreset":"黑曜石网格"}},"media":{"screen":{"relativePath":"media/screen.mp4"},"camera":{"relativePath":"media/camera.mov"}},"timeline":{"sourceSequence":{"kind":"edited","segments":[{"id":"a","sourceStart":2,"sourceDuration":8,"playbackRate":2,"futureSegmentField":42}]},"zoomClips":[{"id":"z","startTime":1,"endTime":2,"scale":2,"focus":{"x":0.4,"y":0.6},"origin":"manual","enterDuration":0.3,"exitDuration":0.8,"easing":"弹簧","focusEffect":{"future":true}}],"stickerClips":[{"unimplemented":true}]},"recordingMarkers":[{"id":"m","sourceTime":3,"number":1}]})
}

#[test]
fn freeze_matches_the_visible_clip_at_a_cut_and_rejects_gaps() {
    let mut p = project();
    p.segments = vec![Segment::new(0.0, 5.0), Segment::new(12.0, 4.0)];
    let mut gap = p.clone();
    gap.segments[1].extra.insert("start".into(), json!(6.0));
    assert!(gap.insert_freeze_frame(5.0, 2.0).is_err());
    p.insert_freeze_frame(5.0, 2.0).unwrap();
    near(p.source_time(5.5).unwrap(), 12.0);
    near(p.source_time(7.5).unwrap(), 12.5);
    near(p.output_duration(), 11.0);
}

#[test]
fn freeze_holds_pointer_without_replaying_clicks_or_generating_activity() {
    let mut p = project();
    p.pointer_events = vec![
        pointer(0.0, 0.1, 0.2, "move"),
        pointer(5.0, 0.3, 0.2, "leftClick"),
        pointer(6.0, 0.8, 0.2, "leftClick"),
    ];
    p.insert_freeze_frame(5.0, 2.0).unwrap();
    for t in [5.0, 5.05, 6.05, 6.99] {
        let sample = p.scene_at(t).unwrap().pointer.unwrap();
        near(sample.x, 0.3);
        assert!(!sample.clicking);
    }
    let clicks: Vec<_> = p.output_pointer_segments().iter()
        .flat_map(|s| &s.events).filter(|e| e.click).map(|e| e.time).collect();
    assert_eq!(clicks, vec![7.0, 8.0]);
}

#[test]
fn freeze_resumes_linked_music_and_video_at_the_cut() {
    let mut p = project();
    p.promote_sources();
    p.extra.insert("music".into(), json!([{"id":"m","start":2.0,"duration":7.0,"sourceStart":1.5}]));
    let mut s = Sticker { id:"s".into(), start:3.0, duration:5.0, ..Default::default() };
    s.extra.insert("mediaSourceId".into(), json!(p.sources[0].id));
    s.extra.insert("mediaRate".into(), json!(2.0));
    s.extra.insert("mediaSourceStart".into(), json!(1.0));
    p.stickers.push(s);
    p.extra.insert("clipLinks".into(), json!([
        {"kind":"music","id":"m","clip":p.segments[0].id},
        {"kind":"stickers","id":"s","clip":p.segments[0].id}
    ]));
    p.insert_freeze_frame(5.0, 2.0).unwrap();
    let music = &p.extra["music"][1];
    near(music["start"].as_f64().unwrap(), 7.0);
    near(music["sourceStart"].as_f64().unwrap(), 4.5);
    near(p.stickers[1].media_time(7.0), 5.0);
}

#[test]
fn split_freeze_near_source_end_keeps_the_same_frame() {
    let mut p = project();
    p.insert_freeze_frame(19.5, 4.0).unwrap();
    p.split_at(21.5).unwrap();
    p.validate().unwrap();
    near(p.source_time(20.0).unwrap(), 19.5);
    near(p.source_time(23.0).unwrap(), 19.5);
    near(p.output_duration(), 24.0);
}

#[test]
fn freeze_keeps_redactions_continuous_across_insert_and_resize() {
    for (start, linked) in [(3.0, true), (5.0, true), (3.0, false)] {
        let mut p = project();
        p.redactions.push(Redaction {
            id: "mask".into(), start, duration: 8.0 - start, ..Default::default()
        });
        if linked {
            p.extra.insert("clipLinks".into(), json!([{"kind":"redactions","id":"mask","clip":p.segments[0].id}]));
        }
        p.insert_freeze_frame(5.0, 2.0).unwrap();
        assert_eq!(p.redactions.len(), 1);
        near(p.redactions[0].start, start);
        near(p.redactions[0].duration, 10.0 - start);
        let id = p.segments[1].id.clone();
        for duration in [4.0, 1.0] {
            p.set_freeze_duration(&id, duration).unwrap();
            near(p.redactions[0].duration, 8.0 + duration - start);
            assert_eq!(p.scene_at(5.0 + duration / 2.0).unwrap().effects.redactions.len(), 1);
        }
    }
}

#[test]
fn split_preserves_source_and_output_duration() {
    let mut p = project();
    p.split_at(7.0).unwrap();
    assert_eq!(p.segments.len(), 2);
    near(p.output_duration(), 20.0);
    near(p.segments[1].source_start, 7.0);
    assert_ne!(p.segments[0].id, p.segments[1].id);
    near(p.source_time(7.0).unwrap(), 7.0);
    near(p.source_time(20.0).unwrap(), 20.0);
    assert_eq!(p.source_time(20.1), None);
}
#[test]
fn cut_boundary_selects_next_source() {
    let mut p = project();
    p.segments = vec![Segment::new(0.0, 5.0), Segment::new(12.0, 4.0)];
    near(p.source_time(5.0).unwrap(), 12.0);
    assert!(p.split_at(5.0).is_err());
    assert!(p.source_time(-1.0).is_none());
}
#[test]
fn rate_changes_source_mapping_and_authored_zooms() {
    let mut p = project();
    p.zooms.push(Zoom::new(4.0, 6.0, 2.0, 0.5, 0.5));
    let id = p.segments[0].id.clone();
    p.set_playback_rate(&id, 2.0).unwrap();
    near(p.output_duration(), 10.0);
    near(p.source_time(4.0).unwrap(), 8.0);
    near(p.zooms[0].start, 2.0);
    near(p.zooms[0].duration, 3.0);
}
#[test]
fn ripple_delete_remaps_zooms_and_keeps_source_markers() {
    let mut p = project();
    p.split_at(5.0).unwrap();
    p.zooms.push(Zoom::new(8.0, 3.0, 2.0, 0.5, 0.5));
    p.markers.push(Marker {
        id: new_id(),
        source_id: None,
        source_time: 9.0,
        number: 1,
        extra: Extra::new(),
    });
    let id = p.segments[0].id.clone();
    p.delete_segment(&id).unwrap();
    near(p.zooms[0].start, 3.0);
    near(p.markers[0].source_time, 9.0);
    assert_eq!(p.output_times(9.0), vec![4.0]);
}
#[test]
fn trim_clips_animation_and_is_transactional() {
    let mut p = project();
    p.zooms.push(Zoom::new(2.0, 5.0, 2.0, 0.5, 0.5));
    let id = p.segments[0].id.clone();
    p.trim_segment(&id, 4.0, 12.0).unwrap();
    near(p.zooms[0].start, 0.0);
    near(p.zooms[0].duration, 3.0);
    let before = p.clone();
    assert!(p.trim_segment(&id, 0.0, 30.0).is_err());
    assert_eq!(p, before);
}
#[test]
fn reorder_moves_animations_with_content() {
    let mut p = project();
    p.split_at(5.0).unwrap();
    p.zooms.push(Zoom::new(1.0, 2.0, 2.0, 0.5, 0.5));
    let id = p.segments[0].id.clone();
    p.reorder_segment(&id, 1).unwrap();
    near(p.source_time(0.0).unwrap(), 5.0);
    near(p.zooms[0].start, 16.0);
    near(p.output_duration(), 20.0);
}
#[test]
fn history_rejects_invalid_edits_and_discards_redo_branch() {
    let p = project();
    let mut h = History::new(p, 10).unwrap();
    h.commit(|p| p.split_at(5.0)).unwrap();
    assert!(h.undo());
    assert_eq!(h.project().segments.len(), 1);
    assert!(h.redo());
    assert!(h.undo());
    h.commit(|p| {
        p.name = "Renamed".into();
        Ok(())
    })
    .unwrap();
    assert!(!h.redo());
    let old = h.project().clone();
    assert!(h
        .commit(|p| {
            p.duration = -1.0;
            Ok(())
        })
        .is_err());
    assert_eq!(*h.project(), old);
}
#[test]
fn unknown_fields_survive_native_roundtrip() {
    let mut p = project();
    p.extra.insert("future".into(), json!({"a":42}));
    p.extra.insert("clipLinks".into(), json!([{"kind":"subtitles","id":"caption","clip":p.segments[0].id}]));
    p.canvas.extra.insert("futureCanvas".into(), json!(true));
    p.segments[0]
        .extra
        .insert("futureSegment".into(), json!([1, 2, 3]));
    assert_eq!(Project::from_json(&p.to_json().unwrap()).unwrap(), p);
}
#[test]
fn validation_rejects_nonfinite_and_duplicate_ids() {
    let mut p = project();
    p.fps = f64::NAN;
    assert!(p.validate().is_err());
    p.fps = 60.0;
    p.segments.push(p.segments[0].clone());
    assert!(p.validate().is_err());
}
#[test]
fn pointer_interpolates_continuous_motion_without_anticipating_idle() {
    let mut p = project();
    p.motion.cursor = "none".into();
    p.pointer_events = vec![
        pointer(1.0, 0.1, 0.1, "move"),
        pointer(1.1, 0.3, 0.3, "leftClick"),
        pointer(3.0, 0.9, 0.9, "move"),
    ];
    let at = |t: f64| p.scene_at(t).unwrap().pointer;
    assert!(at(0.9).is_none());
    near(at(1.05).unwrap().x, 0.2);
    near(at(2.0).unwrap().x, 0.3);
    let click = at(1.1).unwrap();
    assert!(click.clicking);
    near(click.x, 0.3);
}
#[test]
fn scene_resolves_zoom_and_stays_inside_frame() {
    let mut p = project();
    p.zooms.push(Zoom::new(2.0, 4.0, 2.0, 0.0, 1.0));
    near(p.scene_at(2.0).unwrap().scale, 1.0);
    let s = p.scene_at(4.0).unwrap();
    near(s.scale, 2.0);
    near(s.focus_x, 0.25);
    near(s.focus_y, 0.75);
    // The hold lasts to the clip's end; the return follows it.
    near(p.scene_at(6.0).unwrap().scale, 2.0);
    near(p.scene_at(6.8).unwrap().scale, 1.0);
}
#[test]
fn older_windows_zooms_migrate_to_enter_hold_exit() {
    let z: Zoom = serde_json::from_value(serde_json::json!({"start": 1.0, "duration": 4.0, "scale": 2.0, "transition": 0.5})).unwrap();
    assert_eq!((z.start, z.duration, z.transition, z.exit_duration), (1.0, 3.5, 0.5, 0.5));
    assert_eq!(z.easing, Easing::Cubic);
    let short: Zoom = serde_json::from_value(serde_json::json!({"start": 0.0, "duration": 1.0, "scale": 2.0, "transition": 0.7})).unwrap();
    assert_eq!((short.duration, short.transition, short.exit_duration), (0.5, 0.5, 0.5));
    // Current zooms are read as written.
    let again: Zoom = serde_json::from_value(serde_json::to_value(&z).unwrap()).unwrap();
    assert_eq!(again, z);
}
#[test]
fn auto_zoom_groups_nearby_clicks_and_preserves_manual() {
    let mut p = project();
    p.pointer_events = vec![
        pointer(3.0, 0.4, 0.4, "leftClick"),
        pointer(3.4, 0.41, 0.4, "leftClick"),
        pointer(12.0, 0.8, 0.8, "rightClick"),
    ];
    p.zooms.push(Zoom::new(11.0, 4.0, 2.0, 0.5, 0.5));
    p.generate_auto_zooms(1.6).unwrap();
    assert_eq!(p.zooms.len(), 2);
    assert_eq!(
        p.zooms.iter().filter(|z| z.origin == "automatic").count(),
        1
    );
    // macOS planner: start 0.18 of the enter before the click, hold 0.9 s
    // after the last click of the group, the project's easing and transition.
    let auto = p.zooms.iter().find(|z| z.origin == "automatic").unwrap();
    near(auto.start, 3.0 - 0.7 * 0.18);
    near(auto.end(), 4.3);
    assert_eq!((auto.easing, auto.transition, auto.exit_duration), (Easing::Spring, 0.7, 0.7));
}
#[test]
fn swift_import_explicitly_preserves_unsupported_fields() {
    let original = swift();
    let result = import_swift_project(original.clone(), metadata()).unwrap();
    assert!(!result.warnings.is_empty());
    near(result.project.output_duration(), 4.0);
    near(result.project.zooms[0].duration, 1.0);
    near(result.project.zooms[0].exit_duration, 0.8);
    assert_eq!(result.project.zooms[0].easing, Easing::Spring);
    assert_eq!(result.project.legacy_document, Some(original.clone()));
    let exported = export_swift_project(&result.project).unwrap().document;
    assert_eq!(exported["futureUnknown"], original["futureUnknown"]);
    assert_eq!(
        exported["timeline"]["stickerClips"],
        original["timeline"]["stickerClips"]
    );
    assert_eq!(
        exported["timeline"]["zoomClips"],
        original["timeline"]["zoomClips"]
    );
    assert_eq!(
        exported["timeline"]["sourceSequence"]["segments"][0]["futureSegmentField"],
        42
    );
}
#[test]
fn unsupported_swift_schema_is_not_silently_downgraded() {
    let mut value = swift();
    value["version"] = json!(28);
    assert!(import_swift_project(value, metadata()).is_err());
    assert!(export_swift_project(&project()).is_err());
}
#[test]
fn hostile_media_paths_are_rejected_on_all_hosts() {
    for path in [
        "../secret",
        "media/../../secret",
        "C:\\secret",
        "\\\\server\\share",
        "/etc/passwd",
        "media/file:stream",
    ] {
        assert!(
            package_asset_path(std::path::Path::new("."), path).is_err(),
            "{path}"
        );
    }
}
#[test]
fn swift_pointer_jsonl_accepts_extra_metadata() {
    let events=import_pointer_events("{\"time\":1,\"location\":{\"x\":0.2,\"y\":0.3},\"kind\":\"leftClick\",\"modifiers\":[\"shift\"]}\n").unwrap();
    near(events[0].x, 0.2);
    assert_eq!(events[0].extra["modifiers"], json!(["shift"]));
}

struct Temp(std::path::PathBuf);

#[test]
fn outside_capture_pointer_is_hidden_and_reentry_resets_idle() {
    let mut p = project();
    p.cursor.hide_when_idle = true;
    p.pointer_events = vec![
        pointer(0.0, 0.5, 0.5, "leftClick"),
        pointer(0.1, 1.0, 0.5, "hidden"),
        pointer(8.0, 1.0, 0.5, "move"),
    ];
    let prepared = PreparedScene::new(&p).unwrap();
    for time in [0.1, 0.2, 7.9] {
        let s = prepared.sample(time).unwrap();
        assert_eq!(s.effects.cursor, None);
        assert_eq!(Some(s), p.scene_at(time));
    }
    assert!(prepared.sample(8.0).unwrap().effects.cursor.is_some());
}

#[test]
fn focus_prioritizes_screen_then_zoom_and_prepared_pointer_matches() {
    let mut p = project();
    p.pointer_events = vec![
        pointer(1.0, 0.3, 0.4, "move"),
        pointer(1.1, 0.5, 0.6, "move"),
    ];
    // A linear cursor, so the pointer is easy to state.
    p.motion.cursor = "none".into();
    let mut zoom = Zoom::new(0.0, 10.0, 2.0, 0.5, 0.5);
    zoom.focus_effect = Some(FocusEffect {
        target: "pointer".into(),
        ..Default::default()
    });
    p.zooms.push(zoom);
    let focus = p.scene_at(1.05).unwrap().effects.focus.unwrap();
    near(focus.center_x, 0.4);
    p.screen_motions.push(ScreenMotion {
        start: 1.0,
        duration: 2.0,
        focus_effect: Some(FocusEffect {
            target: "fixed".into(),
            x: 0.8,
            shape: "linear".into(),
            ..Default::default()
        }),
        ..Default::default()
    });
    let prepared = PreparedScene::new(&p).unwrap();
    for t in [0.5, 1.05, 2.0, 4.0, 8.0] {
        assert_eq!(prepared.sample(t), p.scene_at(t));
    }
    near(
        p.scene_at(2.0).unwrap().effects.focus.unwrap().center_x,
        0.8,
    );
}
#[test]
fn camera_motion_interpolates_radius_and_can_duplicate() {
    let mut p = project();
    p.camera.enabled = true;
    p.camera.source_path = "camera.mp4".into();
    let m = CameraMotion {
        start: 1.0,
        duration: 3.0,
        transition: 1.0,
        shape: "square".into(),
        roundness: 0.0,
        size: 0.8,
        x: 0.5,
        ..Default::default()
    };
    let id = m.id.clone();
    p.camera_motions.push(m);
    // The corner (a fraction of the shorter side) eases from the camera's
    // 0.25 to the target's 0 with the clip's cubic ease.
    let corner = |t: f64| {
        let c = p.scene_at(t).unwrap().effects.camera.unwrap();
        c.radius / (c.width * 1920.0).min(c.height * 1080.0)
    };
    near(corner(1.5), 0.125);
    near(corner(2.0), 0.0);
    p.duplicate_effect("cameraMotion", &id, 18.0).unwrap();
    assert_ne!(p.camera_motions[0].id, p.camera_motions[1].id);
    near(p.camera_motions[1].duration, 2.0);
}
#[test]
fn imported_focus_roundtrips_without_duplicate_json_fields() {
    let mut value = swift();
    value["timeline"]["zoomClips"][0]["focusEffect"] = json!({"shape":"radial","target":"fixed","center":{"x":0.3,"y":0.4},"size":0.45,"blur":0.35,"softness":0.5,"dimming":0.18,"future":true});
    let p = import_swift_project(value, metadata()).unwrap().project;
    let restored = Project::from_json(&p.to_json().unwrap()).unwrap();
    assert_eq!(p, restored);
}
#[test]
fn image_background_is_copied_and_resolved_in_portable_package() {
    let temp = Temp::new();
    let screen = temp.0.join("screen.mp4");
    let image = temp.0.join("wallpaper.png");
    std::fs::write(&screen, b"screen").unwrap();
    std::fs::write(&image, b"wallpaper").unwrap();
    let mut p = project();
    p.source_path = screen.to_string_lossy().into_owned();
    p.canvas.background = format!("image:{}", image.to_string_lossy());
    let destination = temp.0.join("Image.dogscproject");
    save_project_package(&p, &destination).unwrap();
    std::fs::remove_file(image).unwrap();
    let loaded = load_project_package(&destination, |_| panic!()).unwrap();
    let image = loaded
        .project
        .canvas
        .background
        .strip_prefix("image:")
        .unwrap();
    assert_eq!(std::fs::read(image).unwrap(), b"wallpaper");
    assert!(loaded.warnings.is_empty());
}

#[test]
fn restoring_recording_returns_effects_to_original_source_clock() {
    let mut p = project();
    p.segments = vec![Segment {
        playback_rate: 2.0,
        ..Segment::new(8.0, 8.0)
    }];
    p.zooms.push(Zoom::new(1.0, 2.0, 2.0, 0.5, 0.5));
    p.restore_recording().unwrap();
    near(p.output_duration(), 20.0);
    near(p.zooms[0].start, 10.0);
    near(p.zooms[0].duration, 4.0);
    near(p.source_time(10.0).unwrap(), 10.0);
}
#[test]
fn duplicate_effect_has_unique_id_and_fits_timeline() {
    let mut p = project();
    let z = Zoom::new(2.0, 5.0, 2.0, 0.5, 0.5);
    let id = z.id.clone();
    p.zooms.push(z);
    p.duplicate_effect("zoom", &id, 19.0).unwrap();
    assert_ne!(p.zooms[0].id, p.zooms[1].id);
    near(p.zooms[1].duration, 1.0);
    assert!(p.duplicate_effect("zoom", &id, 20.0).is_err());
}
#[test]
fn cropped_canvas_uses_logical_pixels_and_retains_fit_aspect() {
    let mut p = project();
    p.canvas.crop = Crop {
        x: 0.25,
        y: 0.0,
        width: 0.5,
        height: 1.0,
        extra: Extra::new(),
    };
    p.canvas.padding = 60.0;
    p.canvas.border_width = 4.0;
    let a = p.canvas_layout(1920.0, 1080.0).unwrap();
    let b = p.canvas_layout(960.0, 540.0).unwrap();
    near(a.source_x, 480.0);
    near(a.source_width, 960.0);
    near(a.width / a.height, 960.0 / 1080.0);
    near(a.width / 2.0, b.width);
    near(b.padding, 30.0);
    near(b.border_width, 2.0);
    near(a.left, (1920.0 - a.width) / 2.0);
}
#[test]
fn crop_updates_zoom_focus_coordinates() {
    let mut p = project();
    p.canvas.crop = Crop {
        x: 0.25,
        y: 0.0,
        width: 0.5,
        height: 1.0,
        extra: Extra::new(),
    };
    p.zooms.push(Zoom::new(0.0, 10.0, 2.0, 0.5, 0.5));
    near(p.scene_at(5.0).unwrap().focus_x, 0.5);
}
#[test]
fn stationary_capture_samples_do_not_reset_idle_timer_and_prepared_matches() {
    let mut p = project();
    p.cursor.hide_when_idle = true;
    p.cursor.idle_delay = 0.5;
    for i in 0..1000 {
        p.pointer_events
            .push(pointer(i as f64 / 60.0, 0.5, 0.5, "move"));
    }
    p.pointer_events.push(pointer(5.0, 0.5, 0.5, "leftClick"));
    p.pointer_events.reverse();
    let prepared = PreparedScene::new(&p).unwrap();
    assert_eq!(prepared.sample(3.0).unwrap().effects.cursor, None);
    assert!(prepared.sample(5.0).unwrap().effects.cursor.is_some());
    for time in [0.0, 0.25, 0.6, 3.0, 5.0, 5.1, 8.0, 16.5] {
        assert_eq!(prepared.sample(time), p.scene_at(time));
    }
}

#[test]
fn camera_uses_source_clock_after_speed_and_offset() {
    let mut p = project();
    p.camera = Camera {
        enabled: true,
        source_path: "camera.mp4".into(),
        start_offset: 2.0,
        source_start_time: 0.25,
        time_scale: 1.01,
        ..Default::default()
    };
    let id = p.segments[0].id.clone();
    p.set_playback_rate(&id, 2.0).unwrap();
    assert!(p.scene_at(0.5).unwrap().effects.camera.is_none());
    let c = p.scene_at(3.0).unwrap().effects.camera.unwrap();
    near(c.source_time, 4.29);
}
#[test]
fn camera_active_ranges_follow_source_clock_after_reorder_and_speed() {
    let mut p = project();
    p.camera.enabled = true;
    p.camera.source_path = "camera.mp4".into();
    p.camera.active_ranges = Some(vec![
        TimeRange {
            start: 2.0,
            end: 4.0,
        },
        TimeRange {
            start: 10.0,
            end: 11.0,
        },
    ]);
    p.segments = vec![Segment::new(9.0, 3.0), Segment::new(0.0, 6.0)];
    p.segments[0].playback_rate = 2.0;
    p.camera_motions.push(CameraMotion {
        start: 0.0,
        duration: 10.0,
        transition: 0.0,
        opacity: 0.8,
        ..Default::default()
    });
    for (time, expected) in [
        (0.0, 0.0),
        (0.5, 0.8),
        (0.999, 0.8),
        (1.0, 0.0),
        (3.49, 0.0),
        (3.5, 0.8),
        (5.499, 0.8),
        (5.5, 0.0),
    ] {
        near(
            p.scene_at(time).unwrap().effects.camera.unwrap().opacity,
            expected,
        );
    }
    let prepared = PreparedScene::new(&p).unwrap();
    for time in [0.0, 0.5, 1.0, 3.5, 5.5] {
        assert_eq!(prepared.sample(time), p.scene_at(time));
    }
    p.camera.active_ranges = Some(vec![]);
    near(
        p.scene_at(0.5).unwrap().effects.camera.unwrap().opacity,
        0.0,
    );
    p.camera.active_ranges = None;
    near(
        p.scene_at(0.5).unwrap().effects.camera.unwrap().opacity,
        0.8,
    );
    p.camera.active_ranges = Some(vec![TimeRange {
        start: 2.0,
        end: 1.0,
    }]);
    assert!(p.validate().is_err());
}
#[test]
fn idle_cursor_fades_but_click_reveals_again() {
    let mut p = project();
    p.cursor.hide_when_idle = true;
    p.cursor.idle_delay = 1.0;
    p.pointer_events = vec![
        pointer(0.0, 0.2, 0.3, "move"),
        pointer(4.0, 0.5, 0.5, "leftClick"),
    ];
    assert_eq!(p.scene_at(2.0).unwrap().effects.cursor, None);
    let scene = p.scene_at(4.0).unwrap();
    assert!(scene.effects.cursor.is_some());
    assert_eq!(scene.effects.cursor.unwrap().click, Some(0.0));
}
#[test]
fn screen_projection_and_intro_have_stable_endpoints() {
    let mut p = project();
    let base = p.scene_at(2.0).unwrap().effects.screen;
    assert_eq!(
        base.corners,
        [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]]
    );
    p.intro = Intro {
        enabled: true,
        preset: "light3D".into(),
        duration: 2.0,
        ..Default::default()
    };
    near(p.scene_at(0.0).unwrap().effects.screen.opacity, 0.0);
    assert_eq!(p.scene_at(2.0).unwrap().effects.screen, base);
    p.screen_motions.push(ScreenMotion {
        start: 4.0,
        duration: 2.0,
        rotation_y: 25.0,
        ..Default::default()
    });
    let tilted = p.scene_at(5.0).unwrap().effects.screen;
    assert_ne!(tilted.corners, base.corners);
    assert!(tilted.corners.iter().flatten().all(|v| v.is_finite()));
    near(p.scene_at(8.0).unwrap().effects.screen.rotation_y, 0.0);
}
#[test]
fn stickers_keep_project_time_while_redactions_follow_ripple_edits() {
    let mut p = project();
    p.stickers.push(Sticker {
        start: 8.0,
        duration: 3.0,
        source_path: "logo.png".into(),
        ..Default::default()
    });
    p.redactions.push(Redaction {
        start: 8.0,
        duration: 3.0,
        ..Default::default()
    });
    assert_eq!(p.scene_at(9.0).unwrap().effects.stickers.len(), 1);
    assert!(p.scene_at(11.0).unwrap().effects.redactions.is_empty());
    p.split_at(5.0).unwrap();
    let id = p.segments[0].id.clone();
    p.delete_segment(&id).unwrap();
    near(p.stickers[0].start, 8.0);
    near(p.redactions[0].start, 3.0);
    assert_eq!(p.scene_at(4.0).unwrap().effects.redactions.len(), 1);
}
#[test]
fn edit_action_accepts_frontend_camelcase_contract() {
    let p = project();
    let action: EditAction =
        serde_json::from_value(json!({"type":"rate","segmentId":p.segments[0].id,"rate":2.0}))
            .unwrap();
    near(apply_edit(&p, action).unwrap().output_duration(), 10.0);
}
#[test]
fn effects_validation_rejects_invalid_blur_rect_and_clock() {
    let mut p = project();
    p.redactions.push(Redaction {
        x: 0.9,
        width: 0.5,
        ..Default::default()
    });
    assert!(p.validate().is_err());
    p.redactions.clear();
    p.camera.time_scale = 0.0;
    assert!(p.validate().is_err());
}
#[test]
fn camera_and_sticker_assets_are_portable() {
    let temp = Temp::new();
    let screen = temp.0.join("screen.mp4");
    let camera = temp.0.join("camera.mp4");
    let sticker = temp.0.join("logo.png");
    std::fs::write(&screen, b"screen").unwrap();
    std::fs::write(&camera, b"camera").unwrap();
    std::fs::write(&sticker, b"png").unwrap();
    let mut p = project();
    p.source_path = screen.to_string_lossy().into_owned();
    p.camera.source_path = camera.to_string_lossy().into_owned();
    p.camera.enabled = true;
    p.stickers.push(Sticker {
        source_path: sticker.to_string_lossy().into_owned(),
        ..Default::default()
    });
    let destination = temp.0.join("Assets.dogscproject");
    save_project_package(&p, &destination).unwrap();
    std::fs::remove_file(camera).unwrap();
    std::fs::remove_file(sticker).unwrap();
    let loaded = load_project_package(&destination, |_| panic!()).unwrap();
    assert!(std::path::Path::new(&loaded.project.camera.source_path).is_file());
    assert!(std::path::Path::new(&loaded.project.stickers[0].source_path).is_file());
    assert!(loaded.warnings.is_empty());
}
#[test]
fn editable_timeline_media_survives_save_as_and_reopen() {
    let temp = Temp::new();
    let screen = temp.0.join("timeline-screen.mp4");
    let sound = temp.0.join("timeline-audio.wav");
    let background = temp.0.join("timeline-background.png");
    for path in [&screen, &sound, &background] { std::fs::write(path, b"fixture").unwrap(); }
    let mut p = Project::new("Library", screen.to_string_lossy(), 10.0, 1920, 1080, 30.0);
    p.promote_sources();
    p.extra.insert("timelineLibrary".into(), serde_json::json!({
        "activeId":"object-a", "main":{"segments":p.segments},
        "parents":[{"id":"outer","view":{"time":7.5,"scale":2,"left":120,"top":12,"clip":"instance"}}],
        "views":[{"id":"object-a","view":{"time":2.25,"scale":1,"left":80,"top":0,"clip":"child"}}],
        "objects":[{"id":"object-a","name":"Chapter","revision":2,"content":{
            "segments":p.segments, "music":[{"sourcePath":sound,"start":0,"duration":10}],
            "canvas":{"background":format!("image:{}",background.display())}
        }}]
    }));
    p.extra.insert("objectColors".into(), serde_json::json!({"object-a":"#32d74b"}));
    p.extra.insert("gapEnd".into(), 48.56.into());
    let first = temp.0.join("Timeline.dogscproject");
    assert!(!SourceAsset::from_project(&p).extra.contains_key("timelineLibrary"));
    let saved = save_project_package(&p, &first).unwrap();
    let second = temp.0.join("Timeline-copy.dogscproject");
    save_project_package(&saved, &second).unwrap();
    std::fs::remove_file(sound).unwrap(); std::fs::remove_file(background).unwrap();
    let loaded = load_project_package(&second, |_| panic!()).unwrap().project;
    assert_eq!(loaded.extra["objectColors"]["object-a"], "#32d74b");
    near(loaded.output_duration(), 10.0);
    let library = &loaded.extra["timelineLibrary"];
    assert_eq!(library["activeId"], "object-a");
    assert_eq!(library["parents"], p.extra["timelineLibrary"]["parents"]);
    assert_eq!(library["views"], p.extra["timelineLibrary"]["views"]);
    let content = &library["objects"][0]["content"];
    let music = std::path::Path::new(content["music"][0]["sourcePath"].as_str().unwrap());
    let image = std::path::Path::new(content["canvas"]["background"].as_str().unwrap().strip_prefix("image:").unwrap());
    assert!(music.is_file() && image.is_file());
    assert!(music.canonicalize().unwrap().starts_with(second.canonicalize().unwrap()), "{}", music.display());
    assert!(image.canonicalize().unwrap().starts_with(second.canonicalize().unwrap()), "{}", image.display());
    assert_eq!(content["segments"][0]["sourceId"], loaded.sources[0].id);
    let persisted: serde_json::Value = serde_json::from_slice(&std::fs::read(second.join("project.json")).unwrap()).unwrap();
    assert!(!std::path::Path::new(persisted["timelineLibrary"]["objects"][0]["content"]["music"][0]["sourcePath"].as_str().unwrap()).is_absolute());
}
#[test]
fn screen_group_media_is_portable() {
    let temp = Temp::new();
    let left = temp.0.join("left.mp4");
    let right = temp.0.join("right.mp4");
    std::fs::write(&left, b"left").unwrap();
    std::fs::write(&right, b"right").unwrap();
    let (tiles, width, height) = layout_screens(
        &[
            CapturedScreen { name: "DISPLAY1".into(), source_path: String::new(), desktop: (0, 0, 3840, 2160), width: 3840, height: 2160 },
            CapturedScreen { name: "DISPLAY2".into(), source_path: right.to_string_lossy().into_owned(), desktop: (3840, 0, 1920, 1080), width: 1920, height: 1080 },
        ],
        0.0,
    );
    let mut p = Project::new("group", left.to_string_lossy(), 5.0, width, height, 30.0);
    p.screens = tiles;
    p.validate().unwrap();
    let destination = temp.0.join("Group.dogscproject");
    save_project_package(&p, &destination).unwrap();
    std::fs::remove_file(&right).unwrap();
    let loaded = load_project_package(&destination, |_| panic!()).unwrap();
    let screens = &loaded.project.screens;
    assert_eq!(screens.len(), 2);
    assert!(screens[0].source_path.is_empty(), "the first tile stays the source's own media");
    assert!(std::path::Path::new(&screens[1].source_path).is_file(), "{}", screens[1].source_path);
    assert_eq!((loaded.project.width, loaded.project.height), (7680, 2160));
    // Promoting keeps the group on the source asset.
    let mut promoted = loaded.project.clone();
    promoted.promote_sources();
    assert_eq!(promoted.sources[0].screens.len(), 2);
    assert!(promoted.screens.is_empty(), "the group moved to its source");
    promoted.validate().unwrap();
    // The project plane then follows the output format, not the group size.
    (promoted.width, promoted.height) = (2560, 1440);
    promoted.validate().unwrap();
    // Projects saved by 0.1.39 kept a stale top-level group after promotion.
    let mut stale = promoted.clone();
    stale.screens = loaded.project.screens.clone();
    stale.validate().unwrap();
    // ...and removing its media from the library works.
    let id = stale.sources[0].id.clone();
    let removed = crate::apply_edit(&stale, crate::EditAction::RemoveSource { source_id: id }).unwrap();
    assert!(removed.sources.is_empty());
}
impl Temp {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("dogsc-core-test-{}", new_id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
#[test]
fn portable_package_save_load_and_resave() {
    let temp = Temp::new();
    let source = temp.0.join("source.mp4");
    std::fs::write(&source, b"test media").unwrap();
    let mut p = project();
    p.source_path = source.to_string_lossy().into_owned();
    let graphics = serde_json::json!([{
        "kind":"callout", "id":"guide", "beforeStickerId":"media", "text":"保持内容", "x":0.61, "targetX":0.42,
        "graphic":{"family":"note","purpose":"guide","motion":"lively","surface":"contrast",
                   "scale":1.2,"rotation":-12,"opacity":0.9,"binding":"chapter"}
    },{
        "kind":"callout","id":"versioned","text":"Save",
        "graphic":{"family":"signal","purpose":"guide","motion":"gentle","surface":"dark",
                   "scale":1,"rotation":0,"opacity":1,"binding":"shortcut",
                   "component":{"format":2,"id":"night","revision":7,"layout":"row",
                        "padding":16,"gap":8,"radius":12,"align":"center",
                        "resources":[{"id":"arrow","points":[[0,0],[1,0.5],[0,1]]}],
                        "elements":[{"kind":"icon","size":36,"resource":"arrow"},
                                    {"kind":"content","size":40,"label":"","emphasis":false}]}}
    }]);
    p.extra.insert("overlays".into(), graphics.clone());
    let destination = temp.0.join("Portable.dogscproject");
    let saved = save_project_package(&p, &destination).unwrap();
    assert!(std::path::Path::new(&saved.source_path).is_file());
    let manifest: Value =
        serde_json::from_str(&std::fs::read_to_string(destination.join("project.json")).unwrap())
            .unwrap();
    assert!(manifest["sourcePath"]
        .as_str()
        .unwrap()
        .starts_with("media/"));
    let mut loaded = load_project_package(&destination, |_| {
        panic!("Native package must not probe Swift metadata")
    })
    .unwrap()
    .project;
    assert_eq!(loaded.extra.get("overlays"), Some(&graphics));
    loaded.name = "Second save".into();
    save_project_package(&loaded, &destination).unwrap();
    let again = load_project_package(&destination, |_| panic!()).unwrap();
    assert_eq!(again.project.name, "Second save");
    assert_eq!(again.project.extra.get("overlays"), Some(&graphics));
}
#[test]
fn swift_package_save_as_preserves_all_assets_and_original_manifest() {
    let temp = Temp::new();
    let original = temp.0.join("Original.dogscproject");
    std::fs::create_dir_all(original.join("media")).unwrap();
    std::fs::write(original.join("media/screen.mp4"), b"screen").unwrap();
    std::fs::write(original.join("media/camera.mov"), b"camera").unwrap();
    let original_text = serde_json::to_string_pretty(&swift()).unwrap();
    std::fs::write(original.join("project.json"), &original_text).unwrap();
    let loaded = load_project_package(&original, |_| Ok(metadata())).unwrap();
    let copied = temp.0.join("Edited.dogscproject");
    let mut p = loaded.project;
    p.name = "Windows edit".into();
    save_project_package(&p, &copied).unwrap();
    assert_eq!(
        std::fs::read(copied.join("media/camera.mov")).unwrap(),
        b"camera"
    );
    assert_eq!(
        std::fs::read_to_string(copied.join("project.json")).unwrap(),
        original_text
    );
    assert!(copied.join("windows-project.json").is_file());
    assert_eq!(
        load_project_package(&copied, |_| panic!())
            .unwrap()
            .project
            .name,
        "Windows edit"
    );
}
#[test]
fn edited_swift_timing_exports_every_macos_field() {
    let mut original = swift();
    original["motion"] = json!({"screenSpringMass": 3.0, "defaultZoomEasing": "五次平滑", "cursor": "smooth"});
    original["timeline"]["screenMotionClips"] = json!([{"id": "S", "groupID": "G", "timing": {"startTime": 0.5, "duration": 1.0, "leadInDuration": 0.4, "returnDuration": 0.3, "easing": "自定义曲线", "customCurve": {"x1": 0.1, "y1": 0.2, "x2": 0.3, "y2": 0.9}, "leadInProgressOffset": 0.25}, "target": {"position": {"x": 0.3, "y": 0.4}, "scale": 1.2, "rotationX": 10, "rotationY": -20, "rotationZ": 0, "perspective": 0.7}}]);
    let mut p = import_swift_project(original.clone(), metadata()).unwrap().project;
    assert_eq!(p.motion.screen_spring_mass, 3.0);
    assert_eq!(p.motion.default_zoom_easing, Easing::Quintic);
    let s = &p.screen_motions[0];
    assert_eq!((s.easing, s.lead_in_progress_offset, s.custom_curve.y2), (Easing::Custom, 0.25, 0.9));
    // Unedited clips are written back as they were.
    let same = export_swift_project(&p).unwrap().document;
    assert_eq!(same["timeline"]["screenMotionClips"], original["timeline"]["screenMotionClips"]);
    p.zooms[0].easing = Easing::Linear;
    p.zooms[0].exit_progress_offset = 0.5;
    p.screen_motions[0].rotation_y = -30.0;
    let exported = export_swift_project(&p).unwrap().document;
    let z = &exported["timeline"]["zoomClips"][0];
    assert_eq!((z["easing"].as_str(), z["endTime"].as_f64(), z["exitDuration"].as_f64()), (Some("线性"), Some(2.0), Some(0.8)));
    assert_eq!(z["exitProgressOffset"], json!(0.5));
    let m = &exported["timeline"]["screenMotionClips"][0];
    assert_eq!(m["groupID"], json!("G"));
    assert_eq!(m["timing"]["easing"], json!("自定义曲线"));
    assert_eq!(m["timing"]["leadInProgressOffset"], json!(0.25));
    assert_eq!(m["target"]["rotationY"], json!(-30.0));
    // An unknown cursor motion is exported as the default, "平滑".
    assert_eq!(exported["motion"]["cursor"], json!("平滑"));
    assert_eq!(exported["motion"]["defaultZoomEasing"], json!("五次平滑"));
}
#[test]
fn content_timeline_survives_batch_speed_and_video_deletion() {
    let mut p = Project::new("content", "source.mp4", 20.0, 1920, 1080, 30.0);
    p.split_at(10.0).unwrap();
    p.extra.insert("subtitles".into(), serde_json::json!([{"start": 1.0, "duration": 25.0}]));
    p.extra.insert("music".into(), serde_json::json!([{"start": 0.0, "duration": 30.0}]));
    p.stickers.push(Sticker { start: 22.0, duration: 4.0, source_path: "sticker.png".into(), ..Default::default() });
    let ids: Vec<_> = p.segments.iter().map(|s| s.id.clone()).collect();
    p.set_playback_rates(&ids, 2.0).unwrap();
    near(p.video_duration(), 10.0);
    near(p.output_duration(), 30.0);
    near(p.stickers[0].start, 22.0);
    near(p.stickers[0].duration, 4.0);
    for id in &ids { p.delete_segment(id).unwrap(); }
    near(p.video_duration(), 0.0);
    near(p.output_duration(), 30.0);
    assert_eq!(p.stickers.len(), 1);
    p.validate().unwrap();
}

#[test]
fn aligned_content_follows_multi_clip_rate_and_trim() {
    let mut p = Project::new("linked", "video.mp4", 30.0, 1920, 1080, 30.0);
    p.segments = (0..3).map(|i| Segment::new(i as f64 * 10.0, 10.0)).collect();
    p.extra.insert("subtitles".into(), json!([
        {"start":0.0,"duration":20.0,"text":"span"},
        {"start":20.0,"duration":10.0,"text":"later"},
        {"start":0.0,"duration":19.0,"text":"one edge"},
        {"start":0.01,"duration":19.98,"text":"near"},
        {"start":0.02,"duration":19.96,"text":"independent"}
    ]));
    p.extra.insert("music".into(),json!([{"start":0.0,"duration":30.0}]));
    p.stickers.push(Sticker { start:0.0,duration:20.0,source_path:"sticker.png".into(),..Default::default() });
    p.set_playback_rate(&p.segments[0].id.clone(),2.0).unwrap();
    let ranges = |p: &Project| p.extra["subtitles"].as_array().unwrap().iter().map(|s| (s["start"].as_f64().unwrap(),s["duration"].as_f64().unwrap())).collect::<Vec<_>>();
    assert_eq!(ranges(&p),vec![(0.0,15.0),(15.0,10.0),(0.0,19.0),(0.0,15.0),(0.02,19.96)]);
    near(p.stickers[0].duration,15.0);
    let middle = p.segments[1].id.clone();
    p.trim_segment(&middle,12.0,18.0).unwrap();
    assert_eq!(&ranges(&p)[..2], &[(0.0,11.0),(11.0,10.0)]);
    near(p.stickers[0].duration,11.0);
    p.trim_segment(&middle,10.0,20.0).unwrap();
    near(p.stickers[0].duration,15.0);
    assert_eq!(p.extra["music"],json!([{"start":0.0,"duration":30.0}]));
}

#[test]
fn explicit_starts_leave_empty_time_and_split_on_the_output_clock() {
    let mut p = Project::new("gap", "screen.mp4", 6.0, 640, 360, 30.0);
    p.split_at(2.0).unwrap();
    p.segments[1].extra.insert("start".into(), 4.0.into());
    near(p.video_duration(), 8.0);
    assert!(p.segment_at(2.0).is_none());
    assert!(p.split_at(3.0).is_err());
    assert!(p.split_at(4.003).is_err());
    near(p.segment_at(4.0).unwrap().1, 0.0);
    near(p.output_times(3.0)[0], 5.0);
    p.split_at(5.0).unwrap();
    near(p.video_duration(), 8.0);
    near(p.segment_at(5.5).unwrap().1, 0.5);
}

#[test]
fn timeline_markers_need_no_video_and_pin_only_their_timestamp() {
    let mut p = project();
    p.segments.clear();
    p.source_path.clear();
    p.extra.insert("libraryEmpty".into(), json!(true));
    p.markers.push(serde_json::from_value(json!({
        "id":"m","number":1,"outputTime":0,"sourceTime":0
    })).unwrap());
    near(p.output_duration(), 0.0);
    p.markers[0].extra.insert("outputTime".into(), json!(28.0));
    p.markers[0].source_time = 28.0;
    near(p.output_duration(), 28.0);
    let restored = Project::from_json(&p.to_json().unwrap()).unwrap();
    assert_eq!(restored.markers, p.markers);
    p.extra.insert("overlays".into(), json!([{"start":26,"duration":4}]));
    near(p.output_duration(), 30.0);
    p.markers[0].extra.insert("outputTime".into(), json!(-1));
    assert!(p.validate().is_err());
}
