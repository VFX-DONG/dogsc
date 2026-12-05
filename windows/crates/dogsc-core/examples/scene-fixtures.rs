use dogsc_core::*;
use serde_json::json;
fn event(time: f64, x: f64, y: f64, kind: &str) -> PointerEvent {
    PointerEvent {
        time,
        x,
        y,
        kind: kind.into(),
        extra: Extra::new(),
    }
}
fn main() {
    let base = Project::new("Parity", "source.mp4", 20.0, 1920, 1080, 60.0);
    let mut rich = base.clone();
    rich.split_at(6.0).unwrap();
    let id = rich.segments[1].id.clone();
    rich.set_playback_rate(&id, 2.0).unwrap();
    rich.zooms = vec![
        Zoom::new(1.0, 3.5, 2.2, 0.1, 0.9),
        Zoom::new(4.0, 3.0, 1.6, 0.7, 0.2),
    ];
    rich.camera = Camera {
        enabled: true,
        source_path: "camera.mp4".into(),
        start_offset: 1.0,
        source_start_time: 0.2,
        time_scale: 1.002,
        source_end_time: Some(17.0),
        ..Default::default()
    };
    rich.cursor.hide_when_idle = true;
    rich.cursor.idle_delay = 0.7;
    rich.cursor.time_offset = 0.1;
    rich.pointer_events = vec![
        event(0.0, 0.1, 0.1, "move"),
        event(0.1, 0.15, 0.12, "move"),
        event(0.2, 0.2, 0.15, "leftClick"),
        event(4.1, 0.8, 0.8, "move"),
        event(4.15, 0.82, 0.79, "rightClick"),
        event(6.2, 0.5, 0.6, "move"),
    ];
    rich.intro = Intro {
        enabled: true,
        preset: "light3D".into(),
        duration: 1.7,
        ..Default::default()
    };
    rich.screen_motions = vec![
        ScreenMotion {
            start: 2.0,
            duration: 2.0,
            rotation_x: 12.0,
            rotation_y: -24.0,
            rotation_z: 6.0,
            scale: 0.9,
            x: 0.4,
            y: 0.6,
            ..Default::default()
        },
        ScreenMotion {
            start: 3.5,
            duration: 3.0,
            transition: 1.0,
            return_duration: 0.0,
            rotation_y: 15.0,
            ..Default::default()
        },
    ];
    rich.stickers = vec![
        Sticker {
            start: 6.0,
            duration: 1.5,
            source_path: "c.png".into(),
            animation: "slideTopRight".into(),
            animation_curve: ElementCurve::Smooth,
            hides_screen: true,
            ..Default::default()
        },
        Sticker {
            start: 7.5,
            duration: 2.0,
            source_path: "d.png".into(),
            animation: "fade".into(),
            exit_animation: Some("slideBottomLeft".into()),
            animation_curve: ElementCurve::Gentle,
            hides_screen: true,
            hides_camera: true,
            backdrop_blur_includes_camera: true,
            backdrop_dimming: 0.45,
            ..Default::default()
        },
        Sticker {
            start: 2.0,
            duration: 4.0,
            source_path: "a.png".into(),
            animation: "slideLeft".into(),
            layer: 2,
            ..Default::default()
        },
        Sticker {
            start: 3.0,
            duration: 2.0,
            source_path: "b.png".into(),
            layer: 1,
            ..Default::default()
        },
    ];
    rich.redactions = vec![
        Redaction {
            start: 4.0,
            duration: 2.0,
            transition_style: "smooth".into(),
            transition_in: 0.3,
            transition_out: 0.5,
            ..Default::default()
        },
        Redaction {
            start: 1.0,
            duration: 3.0,
            style: "spotlight".into(),
            transition_style: "linear".into(),
            x: 0.1,
            y: 0.2,
            ..Default::default()
        },
    ];
    rich.audio.system_muted = true;
    rich.camera_motions = vec![
        CameraMotion {
            start: 2.0,
            duration: 3.0,
            x: 0.5,
            y: 0.5,
            size: 0.8,
            shape: "rounded".into(),
            roundness: 0.12,
            ..Default::default()
        },
        CameraMotion {
            start: 6.0,
            duration: 2.0,
            return_duration: 0.0,
            size: 0.3,
            shape: "square".into(),
            ..Default::default()
        },
    ];
    rich.zooms[0].focus_effect = Some(FocusEffect {
        target: "pointer".into(),
        ..Default::default()
    });
    rich.screen_motions[0].focus_effect = Some(FocusEffect {
        shape: "linear".into(),
        target: "fixed".into(),
        angle: 27.0,
        x: 0.45,
        y: 0.55,
        ..Default::default()
    });
    let mut raw = rich.clone();
    raw.cursor.smoothing = false;
    raw.cursor.visible = false;
    raw.intro.preset = "sideSlide".into();
    raw.pointer_events.reverse();
    let mut converge = rich.clone();
    converge.intro.preset = "converge".into();
    converge.camera.enabled = false;
    converge.audio.microphone_muted = true;
    let mut empty = base.clone();
    empty.segments.clear();
    let mut cropped = rich.clone();
    cropped.canvas.crop = Crop {
        x: 0.1,
        y: 0.15,
        width: 0.7,
        height: 0.8,
        ..Default::default()
    };
    cropped.canvas.position_x = 0.7;
    cropped.canvas.position_y = 0.25;
    cropped.canvas.scale = 0.85;
    cropped.canvas.border_width = 4.0;
    let mut camera_ranges = rich.clone();
    camera_ranges.camera.start_offset = 0.75;
    camera_ranges.camera.source_start_time = 0.4;
    camera_ranges.camera.time_scale = 1.12;
    camera_ranges.camera.active_ranges = Some(vec![
        TimeRange {
            start: 1.0,
            end: 3.5,
        },
        TimeRange {
            start: 6.0,
            end: 9.0,
        },
        TimeRange {
            start: 12.0,
            end: 16.0,
        },
    ]);
    camera_ranges.segments.reverse();
    let mut camera_empty = rich.clone();
    camera_empty.camera.active_ranges = Some(vec![]);
    let mut portrait = Project::new("Portrait take", "second.mp4", 5.0, 320, 1920, 24.0);
    portrait.pointer_events = vec![
        event(0.0, 0.1, 0.7, "move"),
        event(0.3, 0.2, 0.7, "leftClick"),
        event(0.6, 0.3, 0.7, "move"),
        event(1.1, 0.4, 0.2, "hidden"),
        event(1.5, 0.8, 0.2, "rightClick"),
    ];
    portrait.camera.source_path = "second-camera.mp4".into();
    portrait.camera.start_offset = 0.25;
    portrait.camera.source_start_time = 0.3;
    portrait.camera.time_scale = 1.2;
    portrait.camera.source_end_time = Some(4.0);
    portrait.camera.active_ranges = Some(vec![
        TimeRange {
            start: 0.5,
            end: 1.0,
        },
        TimeRange {
            start: 1.5,
            end: 4.5,
        },
    ]);
    portrait.audio.microphone_path = "second-microphone.wav".into();
    portrait.audio.microphone_offset = 0.2;
    let mut multi = rich.append_recording(&portrait).unwrap();
    let last = multi.segments.last().unwrap().id.clone();
    multi.reorder_segment(&last, 0).unwrap();
    multi.split_at(2.5).unwrap();
    let second = multi.segments[1].id.clone();
    multi.set_playback_rate(&second, 1.5).unwrap();
    multi.zooms.push(Zoom {
        focus_effect: Some(FocusEffect {
            target: "pointer".into(),
            ..Default::default()
        }),
        ..Zoom::new(0.0, 4.0, 1.5, 0.5, 0.5)
    });
    let mut multi_no_camera = multi.clone();
    multi_no_camera.sources[1].camera.source_path.clear();
    let mut placed = multi.clone();
    placed.segments[0].placement = Some(SegmentPlacement {
        mode: "original".into(), scale: 0.75, position_x: 0.2, position_y: 0.8,
        ..Default::default()
    });
    placed.segments[1].placement = Some(SegmentPlacement {
        mode: "fit".into(), scale: 1.6, position_x: 0.9, position_y: 0.1,
        ..Default::default()
    });
    placed.canvas.crop = Crop {x:0.1,y:0.15,width:0.8,height:0.7,..Default::default()};
    // Every easing, touching (chained) and separate clips, cut phases, a
    // custom spring, a zero enter after a touching zoom and the last zoom
    // fitted to the output end.
    let mut timing = base.clone();
    timing.motion.screen_spring_mass = 1.7;
    timing.motion.screen_spring_damping = 30.0;
    timing.motion.default_zoom_transition_duration = 0.45;
    let curve = BezierCurve { x1: 0.1, y1: 0.8, x2: 0.3, y2: 1.0 };
    let easings = [Easing::Linear, Easing::Quadratic, Easing::Cubic, Easing::Quintic, Easing::Spring, Easing::Custom];
    timing.zooms = vec![
        Zoom { easing: Easing::Spring, transition: 0.6, exit_duration: 0.4, enter_progress_offset: 0.3, ..Zoom::new(0.5, 2.0, 2.0, 0.05, 0.95) },
        Zoom { easing: Easing::Custom, custom_curve: curve, transition: 0.0, exit_duration: 0.8, ..Zoom::new(2.5 + 0.004, 2.0, 3.0, 0.9, 0.1) },
        Zoom { easing: Easing::Quintic, transition: 0.5, exit_duration: 2.0, exit_progress_offset: 0.4, ..Zoom::new(5.0, 2.0, 1.8, 0.5, 0.4) },
        Zoom { easing: Easing::Quadratic, origin: "automatic".into(), preferred_exit_duration: Some(3.0), ..Zoom::new(8.0, 3.0, 2.5, 0.3, 0.3) },
        Zoom { easing: Easing::Linear, transition: 1.0, exit_duration: 1.5, ..Zoom::new(18.8, 1.0, 1.5, 0.7, 0.7) },
    ];
    timing.zooms[2].focus_effect = Some(FocusEffect::default());
    timing.screen_motions = easings
        .iter()
        .enumerate()
        .map(|(i, &easing)| ScreenMotion {
            start: [0.3, 1.8, 3.3, 5.0, 9.0, 12.0][i],
            duration: 1.5,
            transition: 0.7,
            return_duration: [0.0, 0.0, 0.8, 0.6, 0.0, 1.2][i],
            lead_in_progress_offset: if i == 3 { 0.25 } else { 0.0 },
            return_progress_offset: if i == 5 { 0.5 } else { 0.0 },
            easing,
            custom_curve: curve,
            rotation_y: [30.0, -170.0, 170.0, 10.0, -40.0, 0.0][i],
            rotation_x: 8.0 * i as f64,
            scale: 0.8 + 0.1 * i as f64,
            x: 0.2 + 0.1 * i as f64,
            perspective: 0.4 + 0.2 * i as f64,
            focus_effect: (i == 4).then(|| FocusEffect { shape: "linear".into(), ..Default::default() }),
            ..Default::default()
        })
        .collect();
    timing.camera = rich.camera.clone();
    timing.camera_motions = vec![
        CameraMotion { start: 1.0, duration: 1.0, transition: 0.5, return_duration: 0.0, opacity: 0.0, easing: Easing::Spring, ..Default::default() },
        CameraMotion { start: 2.0, duration: 1.5, transition: 0.6, return_duration: 0.7, x: 0.3, size: 0.5, shape: "square".into(), easing: Easing::Quintic, ..Default::default() },
        CameraMotion { start: 6.0, duration: 1.0, transition: 0.4, return_duration: 0.5, x: 0.6, y: 0.2, opacity: 0.6, easing: Easing::Custom, custom_curve: curve, lead_in_progress_offset: 0.5, ..Default::default() },
    ];
    // Planned automatic zooms whose camera follows the pointer, across a cut
    // that jumps in the recording, with a cursor time offset.
    let mut auto = base.clone();
    auto.cursor.time_offset = 0.05;
    let mut wander = vec![];
    for i in 0..400 {
        let t = 0.5 + i as f64 * 0.04;
        let phase = t * 0.9;
        wander.push(event(t, 0.5 + 0.4 * phase.sin(), 0.5 + 0.35 * (phase * 1.3).cos(), "move"));
    }
    for &(t, x, y) in &[(1.0, 0.2, 0.3), (1.6, 0.25, 0.32), (2.4, 0.8, 0.7), (7.0, 0.5, 0.5), (11.5, 0.1, 0.9), (12.2, 0.12, 0.85)] {
        wander.push(event(t, x, y, "leftClick"));
    }
    auto.pointer_events = wander;
    auto.generate_auto_zooms(1.6).unwrap();
    auto.split_at(9.0).unwrap();
    auto.split_at(10.0).unwrap();
    let cut = auto.segments[1].id.clone();
    auto.delete_segment(&cut).unwrap();
    assert!(auto.zooms.iter().any(|z| z.origin == "automatic"));
    // The opening with each preset: screen, camera and an opening sticker.
    let openings: Vec<Project> = ["converge", "sideSlide", "light3D"]
        .iter()
        .enumerate()
        .map(|(i, preset)| {
            let mut p = rich.clone();
            p.intro = Intro {
                enabled: true,
                preset: (*preset).into(),
                duration: [1.6, 2.2, 3.0][i],
                motion_curve: [ElementCurve::Smooth, ElementCurve::Swift, ElementCurve::Gentle][i],
                stagger: [0.0, 0.16, 2.0][i],
                element_order: vec!["stickers".into(), "screen".into()],
                ..Default::default()
            };
            p.stickers.push(Sticker { start: 0.0, duration: 2.5, source_path: "o.png".into(), animation: "slideUp".into(), ..Default::default() });
            p
        })
        .collect();
    // An older Windows camera (centre, side of the width, rounded shape).
    let mut legacy_camera = rich.clone();
    legacy_camera.camera.placement = String::new();
    (legacy_camera.camera.x, legacy_camera.camera.y, legacy_camera.camera.size, legacy_camera.camera.shape) = (0.8, 0.7, 0.2, "rounded".into());
    legacy_camera.camera.roundness = 0.2;
    // The cursor: Hermite curves (medium, rapid) across the cut and its
    // bridge, recorded shapes, idle hiding and per-style click durations.
    let cursors: Vec<Project> = ["medium", "rapid"]
        .iter()
        .enumerate()
        .map(|(i, motion)| {
            let mut p = auto.clone();
            p.motion.cursor = (*motion).into();
            p.cursor.click_style = ["burst", "pulse"][i].into();
            p.cursor.hide_when_idle = true;
            p.cursor.idle_delay = 0.4;
            p.cursor.tilt = [2.5, 4.0][i];
            for (k, e) in p.pointer_events.iter_mut().enumerate() {
                let asset = ["system.arrow", "system.pointing-hand", "system.ibeam", "system.hidden"][(k / 37) % 4];
                e.extra.insert("cursorAssetID".into(), json!(asset));
            }
            p
        })
        .collect();
    // Screen-aware framing: row/column, rapid returns, custom crop and an
    // automatic screen viewport touching a manually authored zoom.
    let mut screen_cases: Vec<Project> = [false,true].into_iter().flat_map(|vertical| {
        let (w,h)=if vertical {(1920,2160)} else {(3840,1080)};
        let mut capture=Project::new("Dual screen","first.mp4",20.0,w,h,30.0);
        capture.screens=(0..2).map(|i| ScreenTile {
            source_path:if i==0 {String::new()} else {"second.mp4".into()},
            width:1920,height:1080,w:1920.0,h:1080.0,
            x:if vertical {0.0} else {1920.0*i as f64},
            y:if vertical {1080.0*i as f64} else {0.0},..Default::default()
        }).collect();
        capture.pointer_events=[(1.0,0.25),(3.0,0.75),(7.0,0.25),(7.5,0.75),(8.0,0.25),(12.0,0.75)]
            .into_iter().map(|(t,p)| if vertical {event(t,0.5,p,"leftClick")} else {event(t,p,0.5,"leftClick")}).collect();
        let source=SourceAsset::from_project(&capture);
        let mut p=Project::new("Screen framing","first.mp4",20.0,1920,1080,30.0);
        p.segments[0].source_id=Some(source.id.clone());p.sources.push(source);
        p.generate_auto_zooms(1.6).unwrap();
        let mut cropped=p.clone();
        cropped.canvas.crop.x=0.05;cropped.canvas.crop.width=0.9;
        cropped.generate_auto_zooms(1.6).unwrap();
        let mut manual=p.clone();
        let last=manual.zooms.last_mut().unwrap();last.duration=last.duration.min(3.0);last.exit_duration=0.0;last.preferred_exit_duration=Some(0.0);
        let end=last.end();
        manual.zooms.push(Zoom::new(end,1.5,2.2,0.1,0.7));
        [p,cropped,manual]
    }).collect();
    let mut idle=screen_cases[0].clone();
    idle.duration=33.066667;idle.sources[0].duration=33.066667;
    idle.segments[0].source_duration=33.066667;
    idle.sources[0].pointer_events=[(7.5349714,0.184),(15.187,0.335),
        (17.4803909,0.756),(22.0846859,0.576),(27.0596812,0.803),(32.929,0.801)]
        .into_iter().map(|(t,x)| event(t,x,0.5,"leftClick")).collect();
    idle.generate_auto_zooms(1.6).unwrap();
    screen_cases.push(idle);
    for (index,vertical) in [(0,false),(3,true)] {
        let mut dwell=screen_cases[index].clone();
        dwell.sources[0].pointer_events=[(0.0,0.25),(4.0,0.75),(4.3,0.25),(8.0,0.75),(9.1,0.25),(13.0,0.75)]
            .into_iter().map(|(t,p)| if vertical {event(t,0.5,p,"move")} else {event(t,p,0.5,"move")}).collect();
        dwell.generate_auto_zooms(1.6).unwrap();
        screen_cases.push(dwell);
    }
    // Scoped regeneration: entry, the in-clip return, protected manual
    // transitions and the final screen hold must match in preview/export.
    let mut scoped = screen_cases[0].clone();
    scoped.zooms.clear();
    let source_id = scoped.segments[0].source_id.clone();
    scoped.segments = [(0.0,6.0),(6.0,8.0),(14.0,6.0)].into_iter().map(|(start,duration)| {
        let mut segment = Segment::new(start,duration);
        segment.source_id = source_id.clone();
        segment
    }).collect();
    for ids in [vec![scoped.segments[1].id.clone()], scoped.segments.iter().map(|s| s.id.clone()).collect()] {
        let mut p = scoped.clone();
        p.generate_auto_zooms_for_segments(1.6, &ids).unwrap();
        screen_cases.push(p);
    }
    scoped.zooms.push(Zoom::new(10.5,1.0,2.2,0.2,0.5));
    scoped.generate_auto_zooms_for_segments(1.6, &[scoped.segments[1].id.clone()]).unwrap();
    screen_cases.push(scoped);
    let times: Vec<f64> = (-1..430)
        .map(|i| i as f64 * 0.037)
        .chain([
            0.0, 0.1, 1.7, 2.0, 2.502, 2.506, 3.5, 4.0, 4.2, 6.0, 7.0, 13.0, 18.5, 19.8, 20.0, 21.0,
            24.485,25.0,25.185,26.0,27.06,32.9,
            5.3,5.99,6.0,6.001,9.0,10.499,10.5,11.5,12.2,13.3,13.999,14.0,14.001,
        ])
        .collect();
    let fixtures: Vec<_> = [base, rich, raw, converge, empty,cropped,camera_ranges,camera_empty,multi,multi_no_camera,placed,timing,auto].into_iter().chain(openings).chain([legacy_camera]).chain(cursors).chain(screen_cases)
        .into_iter()
        .enumerate()
        .map(|(i, project)| {
            project.validate().unwrap();
            let prepared=PreparedScene::new(&project).unwrap();
            let samples: Vec<_> = times
                .iter()
                .map(|&time| {let scene=project.scene_at(time);assert_eq!(scene,prepared.sample(time),"Prepared Rust scene differs at {time}");json!({"time":time,"scene":scene})})
                .collect();
            let layouts:Vec<_>=[[1920.0,1080.0],[960.0,540.0],[720.0,1280.0]].into_iter().map(|[width,height]|json!({"width":width,"height":height,"layout":project.canvas_layout(width,height).unwrap()})).collect();
            json!({"name":format!("case-{i}"),"project":project,"samples":samples,"layouts":layouts})
        })
        .collect();
    println!("{}", serde_json::to_string(&fixtures).unwrap());
}
