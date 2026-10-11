//! FFmpeg expression lowering of the same ScreenScene math as effects.rs.
use crate::*;
#[derive(Debug, Clone)]
pub struct ScreenExpressions {
    pub corners: [[String; 2]; 4],
    pub opacity: String,
}
#[derive(Debug, Clone)]
pub struct CameraExpressions {
    pub x: String,
    pub y: String,
    pub size: String,
    pub roundness: String,
    pub opacity: String,
}
/// Camera layout expressions use output seconds `t`; replace with FFmpeg `T`
/// only in filters whose expression evaluator names its time variable `T`.
pub fn ffmpeg_camera_expressions(project: &Project, _fps: f64) -> CoreResult<CameraExpressions> {
    project.validate()?;
    let c = &project.camera;
    let mut zoom = "1".to_owned();
    let mut zooms: Vec<_> = project.zooms.iter().collect();
    zooms.sort_by(|a, b| a.start.total_cmp(&b.start));
    for z in zooms {
        let ramp = z.transition.min(z.duration / 2.0);
        let amount = if ramp <= 1e-9 {
            "1".into()
        } else {
            ease(&format!(
                "min((t-{})/{},({}-t)/{})",
                n(z.start),
                n(ramp),
                n(z.start + z.duration),
                n(ramp)
            ))
        };
        zoom = format!(
            "if(between(t,{},{}),1+{}*{amount},{zoom})",
            n(z.start),
            n(z.start + z.duration),
            n(z.scale - 1.0)
        );
    }
    let (mut x, mut y, mut size, mut roundness, mut opacity) = (
        n(c.x),
        n(c.y),
        format!(
            "{}*(1+{}*clip(({zoom})-1,0,1))",
            n(c.size),
            n(c.scale_during_zoom - 1.0)
        ),
        n(camera_roundness(&c.shape, c.roundness)),
        n(c.opacity),
    );
    let mut motions: Vec<_> = project.camera_motions.iter().collect();
    motions.sort_by(|a, b| a.start.total_cmp(&b.start));
    for m in motions {
        let enter = m.transition.min(m.duration);
        let enter_amount = if enter > 0.0 {
            ease(&format!("(t-{})/{}", n(m.start), n(enter)))
        } else {
            "1".into()
        };
        let after = if m.return_duration <= 0.0 {
            "1".into()
        } else {
            format!(
                "1-{}",
                ease(&format!(
                    "(t-{})/{}",
                    n(m.start + m.duration),
                    n(m.return_duration)
                ))
            )
        };
        let amount = format!(
            "if(lt(t,{}),0,if(lt(t,{}),{enter_amount},if(lte(t,{}),1,{after})))",
            n(m.start),
            n(m.start + enter),
            n(m.start + m.duration)
        );
        x = mix(x, m.x, &amount);
        y = mix(y, m.y, &amount);
        size = mix(size, m.size, &amount);
        roundness = mix(roundness, camera_roundness(&m.shape, m.roundness), &amount);
        opacity = mix(opacity, m.opacity, &amount);
    }
    {
        let mut clock = 0.0;
        let mut visible = Vec::new();
        for segment in &project.segments {
            let source = project.resolve_source(segment.source_id.as_deref())?;
            let track = source.camera;
            let full = [TimeRange {
                start: 0.0,
                end: source.duration,
            }];
            let ranges = track.active_ranges.as_deref().unwrap_or(&full);
            for range in ranges.iter().filter(|_| !track.source_path.is_empty()) {
                let start = range
                    .start
                    .max(segment.source_start)
                    .max(track.start_offset);
                let end = range
                    .end
                    .min(segment.source_start + segment.source_duration)
                    .min(
                        track
                            .source_end_time
                            .map(|end| {
                                track.start_offset
                                    + (end - track.source_start_time) / track.time_scale
                            })
                            .unwrap_or(f64::INFINITY),
                    );
                if end > start {
                    let from = clock + (start - segment.source_start) / segment.playback_rate;
                    let to = clock + (end - segment.source_start) / segment.playback_rate;
                    visible.push(format!("(gte(t,{})*lt(t,{}))", n(from), n(to)));
                }
            }
            clock += segment.output_duration();
        }
        opacity = if visible.is_empty() {
            "0".into()
        } else {
            format!("({opacity})*min(1,{})", visible.join("+"))
        };
    }
    if !c.enabled {
        opacity = "0".into();
    }
    Ok(CameraExpressions {
        x,
        y,
        size,
        roundness,
        opacity,
    })
}
fn n(value: f64) -> String {
    format!("{value:.9}")
}
fn ease(value: &str) -> String {
    let t = format!("clip({value},0,1)");
    format!("({t}*{t}*(3-2*{t}))")
}
fn mix(previous: String, target: f64, amount: &str) -> String {
    format!("(({previous})*(1-({amount}))+{}*({amount}))", n(target))
}
/// Expressions use the frame index `in` and caller-provided frame rate. Corner
/// order is clockwise TL, TR, BR, BL; FFmpeg perspective uses TL, TR, BL, BR.
pub fn ffmpeg_screen_expressions(project: &Project, fps: f64) -> CoreResult<ScreenExpressions> {
    ffmpeg_screen_expressions_for_bounds(project, fps, [0.0, 0.0, 1.0, 1.0])
}
/// Bounds are a rectangle in normalized source-screen space, permitting padded
/// alpha surfaces to extend outside [0,1] without clipping tilted screen edges.
pub fn ffmpeg_screen_expressions_for_bounds(
    project: &Project,
    fps: f64,
    bounds: [f64; 4],
) -> CoreResult<ScreenExpressions> {
    project.validate()?;
    if !fps.is_finite() || fps <= 0.0 {
        return Err("Invalid expression frame rate".into());
    }
    if bounds.iter().any(|v| !v.is_finite()) || bounds[2] <= bounds[0] || bounds[3] <= bounds[1] {
        return Err("Invalid projection bounds".into());
    }
    let t = format!("(in/{})", n(fps));
    let (mut x, mut y, mut scale, mut rx, mut ry, mut rz, mut perspective) = (
        "0.5".to_owned(),
        "0.5".to_owned(),
        "1".to_owned(),
        "0".to_owned(),
        "0".to_owned(),
        "0".to_owned(),
        "0.65".to_owned(),
    );
    let mut motions: Vec<_> = project.screen_motions.iter().collect();
    motions.sort_by(|a, b| a.start.total_cmp(&b.start));
    for m in motions {
        let enter = m.transition.min(m.duration);
        let enter_amount = if enter > 0.0 {
            ease(&format!("({t}-{})/{}", n(m.start), n(enter)))
        } else {
            "1".into()
        };
        let after = if m.return_duration <= 0.0 {
            "1".into()
        } else {
            format!(
                "(1-{})",
                ease(&format!(
                    "({t}-{})/{}",
                    n(m.start + m.duration),
                    n(m.return_duration)
                ))
            )
        };
        let amount = format!(
            "if(lt({t},{}),0,if(lt({t},{}),{enter_amount},if(lte({t},{}),1,{after})))",
            n(m.start),
            n(m.start + enter),
            n(m.start + m.duration)
        );
        x = mix(x, m.x, &amount);
        y = mix(y, m.y, &amount);
        scale = mix(scale, m.scale, &amount);
        rx = mix(rx, m.rotation_x, &amount);
        ry = mix(ry, m.rotation_y, &amount);
        rz = mix(rz, m.rotation_z, &amount);
        perspective = format!("if(gt({amount},0),{},({perspective}))", n(m.perspective));
    }
    let mut opacity = "1".to_owned();
    if project.intro.enabled && project.intro.duration > 0.0 {
        let progress = ease(&format!("{t}/{}", n(project.intro.duration)));
        opacity = progress.clone();
        match project.intro.preset.as_str() {
            "sideSlide" => x = format!("({x})+(1-{progress})*0.3"),
            "light3D" => {
                ry = format!("({ry})+(1-{progress})*28");
                scale = format!("({scale})*(0.85+0.15*{progress})");
            }
            _ => scale = format!("({scale})*(0.75+0.25*{progress})"),
        }
    }
    let radians = std::f64::consts::PI / 180.0;
    let rx = format!("(({rx})*{})", n(radians));
    let ry = format!("(({ry})*{})", n(radians));
    let rz = format!("(({rz})*{})", n(radians));
    let aspect = project.cropped_aspect();
    let corners = [
        [bounds[0] - 0.5, bounds[1] - 0.5],
        [bounds[2] - 0.5, bounds[1] - 0.5],
        [bounds[2] - 0.5, bounds[3] - 0.5],
        [bounds[0] - 0.5, bounds[3] - 0.5],
    ]
    .map(|[cx, cy]| {
        let px = format!("({}*{}*({scale}))", n(cx), n(aspect));
        let py = format!("({}*({scale}))", n(cy));
        let y1 = format!("({py}*cos({rx}))");
        let z1 = format!("({py}*sin({rx}))");
        let x2 = format!("({px}*cos({ry})+{z1}*sin({ry}))");
        let z2 = format!("(-{px}*sin({ry})+{z1}*cos({ry}))");
        let x3 = format!("({x2}*cos({rz})-{y1}*sin({rz}))");
        let y3 = format!("({x2}*sin({rz})+{y1}*cos({rz}))");
        let d = format!("(2/max(({perspective}),0.01))");
        let p = format!("({d}/max({d}-{z2},0.1))");
        [
            format!("({x})+{x3}*{p}/{}", n(aspect)),
            format!("({y})+{y3}*{p}"),
        ]
    });
    Ok(ScreenExpressions { corners, opacity })
}
