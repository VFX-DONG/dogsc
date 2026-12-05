use dogsc_core::*;

fn project() -> Project {
    let mut p = Project::new("Selected auto zoom", "first.mp4", 30.0, 3840, 1080, 30.0);
    p.screens = (0..2)
        .map(|i| ScreenTile {
            source_path: if i == 0 {
                String::new()
            } else {
                "second.mp4".into()
            },
            width: 1920,
            height: 1080,
            x: i as f64 * 1920.0,
            y: 0.0,
            w: 1920.0,
            h: 1080.0,
            ..Default::default()
        })
        .collect();
    p.segments = (0..3)
        .map(|i| Segment::new(i as f64 * 10.0, 10.0))
        .collect();
    p.pointer_events = [(1.0, 0.2), (12.0, 0.8), (22.0, 0.2)]
        .into_iter()
        .map(|(time, x)| PointerEvent {
            time,
            x,
            y: 0.5,
            kind: "leftClick".into(),
            extra: Extra::new(),
        })
        .collect();
    p.generate_auto_zooms(1.6).unwrap();
    p
}

#[test]
fn only_the_selected_clip_is_replaced_and_other_ids_and_values_survive() {
    let p = project();
    let updated = apply_edit(
        &p,
        EditAction::AutoZoom {
            scale: 1.6,
            segment_ids: vec![p.segments[1].id.clone()],
            existing: AutoZoomExisting::ReplaceAutomatic,
        },
    )
    .unwrap();
    assert_eq!(updated.segments, p.segments);
    assert_eq!(updated.zooms.len(), 3);
    assert_eq!(updated.zooms[0], p.zooms[0]);
    assert_eq!(updated.zooms[2], p.zooms[2]);
    assert_ne!(updated.zooms[1].id, p.zooms[1].id);
    assert!(
        updated.zooms[1].start >= 10.0
            && updated.zooms[1].end() + updated.zooms[1].exit_duration <= 20.0
    );
    for t in [4.0, 8.0, 24.0, 28.0] {
        assert_eq!(updated.zoom_at(t).1, p.zoom_at(t).1);
    }
}

#[test]
fn disjoint_multiselection_and_duplicate_ids_never_touch_the_middle_clip() {
    let mut p = project();
    let middle = p.zooms[1].clone();
    let ids = vec![
        p.segments[2].id.clone(),
        p.segments[0].id.clone(),
        p.segments[0].id.clone(),
    ];
    p.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
    assert_eq!(p.zooms.len(), 3);
    assert_eq!(p.zooms[1], middle);
}

#[test]
fn empty_missing_and_stale_selections_cannot_trigger_global_regeneration() {
    let mut p = project();
    let baseline = p.clone();
    assert!(p.generate_auto_zooms_for_segments(1.6, &[]).is_err());
    assert_eq!(p, baseline);
    assert!(p
        .generate_auto_zooms_for_segments(1.6, &[p.segments[0].id.clone(), "missing".into()])
        .is_err());
    assert_eq!(p, baseline);
    assert!(serde_json::from_str::<EditAction>(r#"{"type":"autoZoom","scale":1.6}"#).is_err());
    let action: EditAction = serde_json::from_value(
        serde_json::json!({"type":"autoZoom","scale":1.6,"segmentIds":[p.segments[1].id]}),
    )
    .unwrap();
    assert!(apply_edit(&p, action).is_ok());
}

#[test]
fn manual_and_cross_boundary_effects_are_preserved_including_their_return() {
    let mut p = project();
    let mut crossing = Zoom::new(8.0, 4.0, 2.0, 0.3, 0.5);
    crossing.origin = "automatic".into();
    let manual = Zoom::new(15.0, 1.0, 2.5, 0.4, 0.5);
    p.zooms = vec![crossing.clone(), manual.clone()];
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[1].id.clone()])
        .unwrap();
    assert!(p.zooms.contains(&crossing));
    assert!(p.zooms.contains(&manual));
    let generated: Vec<_> = p
        .zooms
        .iter()
        .filter(|z| z.id != crossing.id && z.id != manual.id)
        .collect();
    assert!(!generated.is_empty());
    for z in generated {
        assert!(z.start >= 10.0 && z.end() <= 20.0);
        for old in [&crossing, &manual] {
            assert!(z.end() <= old.start || z.start >= old.end() + old.exit_duration);
        }
    }
}

#[test]
fn scoped_single_screen_generation_is_bounded_and_does_not_replace_other_sources() {
    let mut p = project();
    p.screens.clear();
    p.zooms.clear();
    p.generate_auto_zooms(1.6).unwrap();
    let old: Vec<_> = p
        .zooms
        .iter()
        .filter(|z| z.start < 10.0 || z.start >= 20.0)
        .cloned()
        .collect();
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[1].id.clone()])
        .unwrap();
    for z in &old {
        assert!(p.zooms.contains(z));
    }
    for z in p
        .zooms
        .iter()
        .filter(|z| !old.iter().any(|old| old.id == z.id))
    {
        assert!(z.start >= 10.0 && z.end() + z.exit_duration <= 20.0);
    }
}

fn framed_project() -> Project {
    let mut p = project();
    p.zooms.clear();
    let source = SourceAsset::from_project(&p);
    p.width = 1920;
    p.height = 1080;
    for segment in &mut p.segments {
        segment.source_id = Some(source.id.clone());
    }
    p.sources = vec![source];
    p
}

fn viewport_near(a: ZoomViewport, b: ZoomViewport, tolerance: f64) {
    assert!(
        (a.scale - b.scale).abs() < tolerance,
        "scale: {a:?} != {b:?}"
    );
    assert!(
        (a.translation.0 - b.translation.0).abs() < tolerance,
        "x: {a:?} != {b:?}"
    );
    assert!(
        (a.translation.1 - b.translation.1).abs() < tolerance,
        "y: {a:?} != {b:?}"
    );
}

fn unchanged_outside(before: &Project, after: &Project, ranges: &[(f64, f64)]) {
    let old = ZoomTrack::new(before);
    let new = ZoomTrack::new(after);
    for frame in 0..=(before.video_duration() * 240.0) as usize {
        let t = frame as f64 / 240.0;
        if !ranges
            .iter()
            .any(|&(a, b)| t >= a && (t < b || b == before.video_duration() && t == b))
        {
            viewport_near(old.viewport(t).1, new.viewport(t).1, 1e-10);
        }
    }
}

#[test]
fn selected_screen_clip_enters_smoothly_and_returns_before_the_next_video() {
    let before = framed_project();
    let mut p = before.clone();
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[1].id.clone()])
        .unwrap();
    assert!(!p.zooms.is_empty());
    unchanged_outside(&before, &p, &[(10.0, 20.0)]);
    for boundary in [10.0, 13.0, 13.7, 19.3, 20.0] {
        viewport_near(
            p.zoom_at(boundary - 1e-5).1,
            p.zoom_at(boundary + 1e-5).1,
            1e-4,
        );
    }
    assert!(p.zoom_at(18.0).1.scale > 1.5);
    assert!(p.zoom_at(19.65).1.scale < p.zoom_at(19.3).1.scale);
    viewport_near(p.zoom_at(20.0).1, before.zoom_at(20.0).1, 1e-10);
}

#[test]
fn replacing_a_selection_cannot_lengthen_the_previous_clips_return() {
    let mut before = framed_project();
    let previous = Zoom::new(8.0, 1.9, 2.4, 0.2, 0.5);
    let mut inside = Zoom::new(10.0, 2.0, 1.8, 0.8, 0.5);
    inside.origin = "automatic".into();
    before.zooms = vec![previous.clone(), inside];
    let mut after = before.clone();
    after
        .generate_auto_zooms_for_segments(1.6, &[after.segments[1].id.clone()])
        .unwrap();
    assert!(after.zooms.contains(&previous));
    unchanged_outside(&before, &after, &[(10.0, 20.0)]);
}

#[test]
fn next_clips_inherited_viewport_survives_selected_regeneration() {
    let mut before = framed_project();
    let mut inside = Zoom::new(13.0, 7.0, 2.4, 0.2, 0.5);
    inside.origin = "automatic".into();
    inside.exit_duration = 0.0;
    inside.preferred_exit_duration = Some(0.0);
    let next = Zoom::new(20.0, 3.0, 1.8, 0.8, 0.5);
    before.zooms = vec![inside, next.clone()];
    let mut after = before.clone();
    after
        .generate_auto_zooms_for_segments(1.6, &[after.segments[1].id.clone()])
        .unwrap();
    assert!(after.zooms.contains(&next));
    unchanged_outside(&before, &after, &[(10.0, 20.0)]);
}

#[test]
fn short_screen_clips_do_not_flash_focus_before_a_cut() {
    let mut p = framed_project();
    p.segments[1].source_duration = 3.8;
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[1].id.clone()])
        .unwrap();
    assert!(
        p.zooms.is_empty(),
        "not enough time to enter, hold and return"
    );
}

#[test]
fn adjacent_selected_clips_keep_focus_across_cuts_and_at_the_final_frame() {
    let mut p = framed_project();
    let ids = p.segments.iter().map(|s| s.id.clone()).collect::<Vec<_>>();
    p.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
    for cut in [10.0, 20.0] {
        viewport_near(p.zoom_at(cut - 1e-5).1, p.zoom_at(cut + 1e-5).1, 1e-4);
        for time in [cut - 0.5, cut, cut + 0.5, cut + 2.9] {
            assert!(
                p.zoom_at(time).1.scale > 1.5,
                "unexpected overview at {time}"
            );
        }
    }
    assert!(
        p.zoom_at(29.99).1.scale > 1.5,
        "no needless return at the end of the video"
    );
}

fn select_all(p: &mut Project) {
    let ids = p.segments.iter().map(|s| s.id.clone()).collect::<Vec<_>>();
    p.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
}

#[test]
fn splitting_a_selected_recording_does_not_change_dwell_or_rapid_camera_motion() {
    for trace in [
        vec![(0.0, 0.2, "move"), (9.5, 0.8, "move"), (15.0, 0.2, "move")],
        vec![
            (1.0, 0.2, "leftClick"),
            (9.8, 0.8, "leftClick"),
            (10.6, 0.2, "leftClick"),
            (18.0, 0.8, "leftClick"),
        ],
    ] {
        let mut split = framed_project();
        split.sources[0].pointer_events = trace
            .into_iter()
            .map(|(time, x, kind)| PointerEvent {
                time,
                x,
                y: 0.5,
                kind: kind.into(),
                extra: Extra::new(),
            })
            .collect();
        let mut whole = split.clone();
        whole.segments.truncate(1);
        whole.segments[0].source_duration = 30.0;
        select_all(&mut whole);
        select_all(&mut split);
        for frame in 0..7200 {
            let t = frame as f64 / 240.0;
            viewport_near(whole.zoom_at(t).1, split.zoom_at(t).1, 1e-10);
        }
        // Regenerating the group must also remove its former cross-cut zooms.
        let before = split.clone();
        select_all(&mut split);
        for frame in 0..1800 {
            let t = frame as f64 / 60.0;
            viewport_near(before.zoom_at(t).1, split.zoom_at(t).1, 1e-10);
        }
    }
}

#[test]
fn contiguous_selection_returns_only_at_its_outer_boundary() {
    let before = framed_project();
    let mut p = before.clone();
    let ids = p.segments[..2]
        .iter()
        .map(|s| s.id.clone())
        .collect::<Vec<_>>();
    p.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
    unchanged_outside(&before, &p, &[(0.0, 20.0)]);
    assert_eq!(p.zoom_at(2.9).1.scale, 1.0);
    for time in [4.0, 9.9, 10.0, 10.1, 12.9, 19.0] {
        assert!(
            p.zoom_at(time).1.scale > 1.5,
            "unexpected overview at {time}"
        );
    }
    viewport_near(p.zoom_at(20.0 - 1e-5).1, p.zoom_at(20.0 + 1e-5).1, 1e-4);
}

#[test]
fn an_unselected_gap_starts_a_new_opening_and_never_carries_camera_state() {
    let before = framed_project();
    let mut p = before.clone();
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[0].id.clone(), p.segments[2].id.clone()])
        .unwrap();
    unchanged_outside(&before, &p, &[(0.0, 10.0), (20.0, 30.0)]);
    assert_eq!(p.zoom_at(22.9).1.scale, 1.0);
    assert!(p.zoom_at(24.0).1.scale > 1.5);
}

#[test]
fn short_adjacent_clips_share_one_opening_even_with_speed_changes() {
    let mut p = framed_project();
    p.segments[0].source_duration = 2.0;
    p.segments[1].source_start = 2.0;
    p.segments[1].source_duration = 8.0;
    p.segments[1].playback_rate = 2.0;
    p.segments[2].source_start = 10.0;
    p.segments[2].source_duration = 20.0;
    select_all(&mut p);
    assert_eq!(p.zoom_at(2.9).1.scale, 1.0);
    for time in [4.0, 5.9, 6.0, 6.1, 8.9] {
        assert!(
            p.zoom_at(time).1.scale > 1.5,
            "unexpected overview at {time}"
        );
    }
}

#[test]
fn adjacent_recordings_use_their_own_screen_mapping_without_another_opening() {
    let mut p = framed_project();
    let mut other = p.sources[0].clone();
    other.id = "other-recording".into();
    other.screens[0].source_path = "first.mp4".into();
    other.screens.reverse();
    other.pointer_events = vec![PointerEvent {
        time: 0.0,
        x: 0.8,
        y: 0.5,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    p.segments[1].source_id = Some(other.id.clone());
    p.segments[1].source_start = 0.0;
    p.sources.push(other);
    select_all(&mut p);
    assert!(p.zoom_at(10.1).1.scale > 1.5);
    assert!(
        p.zoom_at(10.1).1.translation.0 < -0.4,
        "must frame the second recording's right screen"
    );
}

#[test]
fn single_screen_late_click_does_not_squeeze_entry_into_a_flash() {
    let mut p = framed_project();
    p.sources[0].screens.clear();
    p.sources[0].pointer_events = vec![PointerEvent {
        time: 19.0,
        x: 0.5,
        y: 0.5,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    p.generate_auto_zooms_for_segments(1.6, &[p.segments[1].id.clone()])
        .unwrap();
    assert!(p.zooms.is_empty());
}

#[test]
fn new_zooms_do_not_change_a_manual_effects_entry_or_return() {
    let mut before = framed_project();
    before.zooms.push(Zoom::new(15.0, 1.0, 2.2, 0.4, 0.5));
    let mut after = before.clone();
    after
        .generate_auto_zooms_for_segments(1.6, &[after.segments[1].id.clone()])
        .unwrap();
    assert!(after.zooms.len() > 1);
    for i in 0..=408 {
        let t = 15.0 + i as f64 / 240.0;
        viewport_near(before.zoom_at(t).1, after.zoom_at(t).1, 1e-10);
    }
    for cut in [15.0, 16.7, 20.0] {
        viewport_near(
            after.zoom_at(cut - 1e-5).1,
            after.zoom_at(cut + 1e-5).1,
            1e-4,
        );
    }
}

#[test]
fn trimmed_sped_up_and_disjoint_selections_leave_all_other_frames_unchanged() {
    for rate in [0.5, 1.0, 2.0] {
        for indices in [vec![0], vec![1], vec![2], vec![0, 2]] {
            let mut before = framed_project();
            before.segments[1].source_start = 11.0;
            before.segments[1].source_duration = 8.0;
            before.segments[1].playback_rate = rate;
            let mut offset = 0.0;
            let mut ranges = vec![];
            let mut ids = vec![];
            for (index, segment) in before.segments.iter().enumerate() {
                let end = offset + segment.output_duration();
                if indices.contains(&index) {
                    ranges.push((offset, end));
                    ids.push(segment.id.clone());
                } else {
                    before
                        .zooms
                        .push(Zoom::new(offset + 1.0, 2.0, 2.0, 0.3, 0.6));
                }
                offset = end;
            }
            let mut after = before.clone();
            after.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
            unchanged_outside(&before, &after, &ranges);
            for clip in after
                .resolved_zooms()
                .iter()
                .filter(|c| !before.zooms.iter().any(|z| z.id == after.zooms[c.index].id))
            {
                assert!(ranges
                    .iter()
                    .any(|&(a, b)| clip.start >= a && clip.effect_end() <= b + 1e-9));
            }
        }
    }
}

#[test]
fn zero_length_transition_cannot_link_new_focus_into_the_next_manual_clip() {
    let mut before = framed_project();
    before.sources[0].screens.clear();
    before.motion.default_zoom_transition_duration = 0.0;
    before.sources[0].pointer_events = vec![PointerEvent {
        time: 19.0,
        x: 0.5,
        y: 0.5,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    before.zooms.push(Zoom::new(19.9, 2.0, 2.5, 0.8, 0.5));
    let mut after = before.clone();
    after
        .generate_auto_zooms_for_segments(1.6, &[after.segments[1].id.clone()])
        .unwrap();
    assert!(after.zooms.len() > before.zooms.len());
    unchanged_outside(&before, &after, &[(10.0, 20.0)]);
}

#[test]
fn preserve_choice_keeps_manual_and_automatic_zooms_and_only_fills_gaps() {
    let mut before = framed_project();
    let manual = Zoom::new(15.0, 1.0, 2.3, 0.3, 0.5);
    let mut automatic = Zoom::new(18.0, 0.3, 1.8, 0.7, 0.5);
    automatic.origin = "automatic".into();
    before.zooms = vec![manual.clone(), automatic.clone()];
    let mut after = before.clone();
    after
        .generate_auto_zooms_for_segments_with_policy(
            1.6,
            &[after.segments[1].id.clone()],
            AutoZoomExisting::Preserve,
        )
        .unwrap();
    for old in [&manual, &automatic] {
        assert!(after.zooms.contains(old));
        for i in 0..408 {
            let t = old.start + i as f64 / 240.0;
            viewport_near(before.zoom_at(t).1, after.zoom_at(t).1, 1e-10);
        }
    }
    assert!(after
        .zooms
        .iter()
        .any(|z| z.id != manual.id && z.id != automatic.id));
    unchanged_outside(&before, &after, &[(10.0, 20.0)]);
}

#[test]
fn overwrite_choice_replaces_manual_and_auto_inside_selection_and_preserves_neighbors() {
    let mut before = framed_project();
    let manual = Zoom::new(14.0, 1.0, 2.3, 0.3, 0.5);
    let mut automatic = Zoom::new(17.0, 1.0, 1.8, 0.7, 0.5);
    automatic.origin = "automatic".into();
    let crossing = Zoom::new(8.0, 3.0, 2.0, 0.3, 0.5);
    let outside = Zoom::new(23.0, 2.0, 2.0, 0.3, 0.5);
    before.zooms = vec![
        crossing.clone(),
        manual.clone(),
        automatic.clone(),
        outside.clone(),
    ];
    let action: EditAction = serde_json::from_value(serde_json::json!({
        "type":"autoZoom", "scale":1.6, "segmentIds":[before.segments[1].id], "existing":"overwrite"
    }))
    .unwrap();
    let after = apply_edit(&before, action).unwrap();
    assert!(!after
        .zooms
        .iter()
        .any(|z| z.id == manual.id || z.id == automatic.id));
    assert!(after.zooms.contains(&crossing));
    assert!(after.zooms.contains(&outside));
    assert!(after.zooms.iter().any(|z| z.origin == "automatic"));
    unchanged_outside(&before, &after, &[(10.0, 20.0)]);
}
