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
    rich.redactions = vec![Redaction {
        start: 4.0,
        duration: 2.0,
        transition: 0.3,
        ..Default::default()
    }];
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
    let times: Vec<f64> = (-1..430)
        .map(|i| i as f64 * 0.037)
        .chain([
            0.0, 0.1, 1.7, 2.0, 3.5, 4.0, 4.2, 6.0, 7.0, 13.0, 20.0, 21.0,
        ])
        .collect();
    let fixtures: Vec<_> = [base, rich, raw, converge, empty,cropped,camera_ranges,camera_empty,multi,multi_no_camera,placed]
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
