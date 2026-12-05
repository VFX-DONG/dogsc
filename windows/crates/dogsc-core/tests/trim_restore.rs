use dogsc_core::*;

fn project(duration: f64) -> Project {
    Project::new("trim", "trim.mp4", duration, 1920, 1080, 30.0)
}

fn close(actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 1e-9, "{actual} != {expected}");
}

fn add_effects(p: &mut Project, start: f64, duration: f64) {
    p.zooms.push(Zoom::new(start, duration, 2.0, 0.5, 0.5));
    p.screen_motions.push(ScreenMotion {
        start,
        duration,
        ..Default::default()
    });
    p.camera_motions.push(CameraMotion {
        start,
        duration,
        ..Default::default()
    });
    p.stickers.push(Sticker {
        start,
        duration,
        source_path: "sticker.png".into(),
        ..Default::default()
    });
    p.redactions.push(Redaction {
        start,
        duration,
        ..Default::default()
    });
}

fn effect_ranges(p: &Project) -> Vec<Vec<(f64, f64)>> {
    vec![
        p.zooms.iter().map(|e| (e.start, e.duration)).collect(),
        p.screen_motions
            .iter()
            .map(|e| (e.start, e.duration))
            .collect(),
        p.camera_motions
            .iter()
            .map(|e| (e.start, e.duration))
            .collect(),
        p.redactions.iter().map(|e| (e.start, e.duration)).collect(),
    ]
}

fn assert_ranges(p: &Project, expected: &[(f64, f64)]) {
    for ranges in effect_ranges(p) {
        assert_eq!(ranges.len(), expected.len(), "{ranges:?}");
        for ((start, duration), (expected_start, expected_duration)) in ranges.iter().zip(expected)
        {
            close(*start, *expected_start);
            close(*duration, *expected_duration);
        }
    }
}

#[test]
fn trim_can_restore_both_edges_of_original_media() {
    let mut p = project(10.0);
    let id = p.segments[0].id.clone();
    for (start, end) in [(3.0, 7.0), (1.0, 7.0), (1.0, 9.0), (0.0, 10.0)] {
        p.trim_segment(&id, start, end).unwrap();
        assert_eq!(p.segments[0].id, id);
        assert_eq!(p.segments[0].source_start, start);
        close(p.output_duration(), end - start);
    }
}

#[test]
fn extension_uses_each_asset_duration_and_retains_playback_rate() {
    let mut p = project(3.0).append_recording(&project(12.0)).unwrap();
    let first = p.segments[0].clone();
    let id = p.segments[1].id.clone();
    let source_id = p.segments[1].source_id.clone();
    p.trim_segment(&id, 2.0, 6.0).unwrap();
    p.set_playback_rate(&id, 2.0).unwrap();
    p.trim_segment(&id, 0.0, 12.0).unwrap();
    assert_eq!(p.segments[0], first);
    assert_eq!(p.segments[1].source_id, source_id);
    assert_eq!(p.segments[1].playback_rate, 2.0);
    close(p.output_duration(), 9.0);
    close(p.scene_at(8.0).unwrap().source_time, 10.0);

    let before = p.clone();
    for (start, end) in [
        (-1.0, 2.0),
        (0.0, 12.01),
        (4.0, 4.0),
        (5.0, 4.0),
        (f64::NAN, 2.0),
        (0.0, f64::INFINITY),
    ] {
        assert!(p.trim_segment(&id, start, end).is_err());
        assert_eq!(p, before);
    }
    assert!(p.trim_segment(&first.id, 0.0, 4.0).is_err());
    assert_eq!(p, before);
}

fn three_clips() -> Project {
    let mut p = project(10.0);
    p.segments = vec![
        Segment::new(0.0, 2.0),
        Segment::new(4.0, 2.0),
        Segment::new(7.0, 2.0),
    ];
    p.segments[1].playback_rate = 2.0;
    p
}

#[test]
fn extending_middle_clip_does_not_copy_any_neighbor_effect_track() {
    let mut p = three_clips();
    add_effects(&mut p, 0.5, 1.0);
    add_effects(&mut p, 2.1, 0.7);
    add_effects(&mut p, 3.2, 1.0);
    p.trim_segment(&p.segments[1].id.clone(), 2.0, 8.0).unwrap();
    close(p.output_duration(), 7.0);
    assert_ranges(&p, &[(0.5, 1.0), (3.1, 0.7), (5.2, 1.0)]);
    assert_eq!(p.stickers.iter().map(|s| (s.start, s.duration)).collect::<Vec<_>>(), vec![(0.5, 1.0), (2.1, 0.7), (3.2, 1.0)]);
}

#[test]
fn effects_crossing_old_boundaries_do_not_cover_newly_restored_material() {
    let mut p = three_clips();
    add_effects(&mut p, 1.8, 1.4);
    p.trim_segment(&p.segments[1].id.clone(), 2.0, 8.0).unwrap();
    assert_ranges(&p, &[(1.8, 0.2), (3.0, 1.0), (5.0, 0.2)]);
}

#[test]
fn moving_trim_to_disjoint_source_range_cannot_borrow_later_effects() {
    let mut p = three_clips();
    add_effects(&mut p, 2.1, 0.7);
    add_effects(&mut p, 3.2, 1.0);
    p.trim_segment(&p.segments[1].id.clone(), 8.0, 10.0)
        .unwrap();
    assert_ranges(&p, &[(3.2, 1.0)]);
}

#[test]
fn extending_after_trim_is_undoable_and_invalid_edit_preserves_redo() {
    let mut original = project(10.0);
    add_effects(&mut original, 4.0, 2.0);
    let id = original.segments[0].id.clone();
    let mut history = History::new(original.clone(), 10).unwrap();
    history.commit(|p| p.trim_segment(&id, 3.0, 7.0)).unwrap();
    let trimmed = history.project().clone();
    history.commit(|p| p.trim_segment(&id, 0.0, 10.0)).unwrap();
    let extended = history.project().clone();
    assert_ranges(&extended, &[(4.0, 2.0)]);
    assert!(history.undo());
    assert_eq!(history.project(), &trimmed);
    assert!(history.commit(|p| p.trim_segment(&id, -1.0, 10.0)).is_err());
    assert_eq!(history.project(), &trimmed);
    assert!(history.redo());
    assert_eq!(history.project(), &extended);
    assert!(history.undo());
    assert!(history.undo());
    assert_eq!(history.project(), &original);
    assert!(!history.undo());
}
