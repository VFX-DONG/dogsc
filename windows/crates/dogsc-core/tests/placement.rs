use dogsc_core::*;

fn project() -> Project {
    Project::new("project", "wide.mp4", 2.0, 320, 180, 30.0)
        .append_recording(&Project::new("portrait", "tall.mp4", 2.0, 160, 240, 30.0))
        .unwrap()
}
fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-9, "{a} != {b}");
}

#[test]
fn legacy_fit_and_original_pixels_have_explicit_project_plane_geometry() {
    let mut p = project();
    let fit = p.segment_layout(&p.segments[1]).unwrap();
    assert_eq!(
        fit,
        SegmentLayout {
            left: 100.0,
            top: 0.0,
            width: 120.0,
            height: 180.0
        }
    );
    p.segments[1].placement = Some(SegmentPlacement {
        mode: "original".into(),
        ..Default::default()
    });
    let native = p.segment_layout(&p.segments[1]).unwrap();
    assert_eq!(
        native,
        SegmentLayout {
            left: 80.0,
            top: -30.0,
            width: 160.0,
            height: 240.0
        }
    );
    // Global padding/output size changes the enclosing canvas, not source 1:1.
    p.canvas.padding = 96.0;
    p.canvas.scale = 0.5;
    let output = p.canvas_layout(1280.0, 720.0).unwrap();
    assert!(output.width < 1280.0);
    assert_eq!(p.segment_layout(&p.segments[1]).unwrap(), native);
    let placement = p.segments[1].placement.as_mut().unwrap();
    placement.scale = 0.5;
    placement.position_x = 0.0;
    placement.position_y = 1.0;
    assert_eq!(
        p.segment_layout(&p.segments[1]).unwrap(),
        SegmentLayout {
            left: 0.0,
            top: 60.0,
            width: 80.0,
            height: 120.0
        }
    );
}

#[test]
fn repeated_asset_pointer_focus_and_auto_zoom_follow_each_clip_placement() {
    let mut p = project();
    p.sources[1].pointer_events = vec![PointerEvent {
        time: 0.5,
        x: 0.25,
        y: 0.5,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    p.segments[1].placement = Some(SegmentPlacement {
        mode: "original".into(),
        position_x: 0.0,
        ..Default::default()
    });
    let mut repeat = p.segments[1].clone();
    repeat.id = new_id();
    repeat.placement.as_mut().unwrap().position_x = 1.0;
    p.segments.push(repeat);
    let prepared = PreparedScene::new(&p).unwrap();
    for (time, x) in [(2.5, 0.125), (4.5, 0.625)] {
        let scene = p.scene_at(time).unwrap();
        assert_eq!(scene, prepared.sample(time).unwrap());
        close(scene.pointer.unwrap().x, x);
    }
    p.generate_auto_zooms(2.0).unwrap();
    assert_eq!(p.zooms.len(), 2);
    close(p.zooms[0].x, 0.125);
    close(p.zooms[1].x, 0.625);
}

#[test]
fn placement_roundtrips_and_survives_trim_split_and_undo() {
    let mut p = project();
    p.segments[1].placement = Some(SegmentPlacement {
        mode: "original".into(),
        scale: 1.3,
        position_x: 0.2,
        position_y: 0.8,
        ..Default::default()
    });
    let saved = serde_json::to_string(&p).unwrap();
    let mut loaded: Project = serde_json::from_str(&saved).unwrap();
    assert_eq!(p, loaded);
    loaded.split_at(3.0).unwrap();
    assert_eq!(loaded.segments[1].placement, loaded.segments[2].placement);
    let id = loaded.segments[1].id.clone();
    let mut history = History::new(loaded.clone(), 8).unwrap();
    history.commit(|p| p.trim_segment(&id, 0.1, 1.5)).unwrap();
    assert_eq!(
        history.project().segments[1].placement,
        loaded.segments[1].placement
    );
    assert!(history.undo());
    assert_eq!(history.project(), &loaded);
}

#[test]
fn invalid_placement_is_rejected_without_committing() {
    let p = project();
    let mut history = History::new(p.clone(), 8).unwrap();
    for invalid in [
        SegmentPlacement {
            mode: "stretch".into(),
            ..Default::default()
        },
        SegmentPlacement {
            scale: 0.0,
            ..Default::default()
        },
        SegmentPlacement {
            scale: f64::NAN,
            ..Default::default()
        },
        SegmentPlacement {
            scale: 11.0,
            ..Default::default()
        },
        SegmentPlacement {
            position_x: -0.1,
            ..Default::default()
        },
        SegmentPlacement {
            position_y: f64::INFINITY,
            ..Default::default()
        },
    ] {
        assert!(history
            .commit(|p| {
                p.segments[0].placement = Some(invalid);
                Ok(())
            })
            .is_err());
        assert_eq!(history.project(), &p);
        assert!(!history.undo());
    }
}

#[test]
fn cropped_out_clicks_do_not_generate_invalid_auto_zoom_coordinates() {
    let mut p = project();
    p.sources[1].pointer_events = vec![PointerEvent {
        time: 0.5,
        x: 0.0,
        y: 0.0,
        kind: "leftClick".into(),
        extra: Extra::new(),
    }];
    p.segments[1].placement = Some(SegmentPlacement {
        mode: "original".into(),
        scale: 4.0,
        ..Default::default()
    });
    let point = p.scene_at(2.5).unwrap().pointer.unwrap();
    assert!(point.x < 0.0 && point.y < 0.0);
    p.generate_auto_zooms(2.0).unwrap();
    assert!(p.zooms.is_empty());
    p.validate().unwrap();
}
