//! Screen-aware planning. All targets are ordinary editable zoom clips; only
//! their framing mode differs from legacy click-focus zooms.
use crate::*;

const OPENING_OVERVIEW: f64 = 3.0;
const RAPID: f64 = 2.4;
const QUIET: f64 = 1.8;
const DWELL: f64 = 1.0;

#[derive(Clone, Copy)]
struct ScreenActivity {
    time: f64,
    screen: usize,
    // Dwell is confirmed using future samples, then starts at screen entry.
    // Clicks retain their existing lead-in timing.
    lead: f64,
    clicked: bool,
}

fn screen_activity(
    events: &OutputPointerSegment,
    screen_at: impl Fn(&OutputPointerEvent) -> Option<usize>,
    enter: f64,
) -> Vec<ScreenActivity> {
    let mut result = vec![];
    let mut candidate: Option<(usize, f64)> = None;
    let mut selected = None;
    // A stationary cursor stays on its last screen until the next event (or
    // the end). Do not require another move event to complete a dwell.
    let tail = OutputPointerEvent {
        time: events.end,
        x: 0.0,
        y: 0.0,
        click: false,
        hidden: true,
        seed: false,
    };
    for event in events.events.iter().chain(std::iter::once(&tail)) {
        if let Some((screen, since)) = candidate {
            let due = since + DWELL;
            if selected != Some(screen) && due < event.time && due < events.end {
                result.push(ScreenActivity {
                    time: due,
                    screen,
                    lead: DWELL,
                    clicked: false,
                });
                selected = Some(screen);
            }
        }
        let screen = if event.hidden { None } else { screen_at(event) };
        if candidate.map(|(screen, _)| screen) != screen {
            candidate = screen.map(|s| (s, event.time));
        }
        if event.click && !event.seed {
            if let Some(screen) = screen {
                result.push(ScreenActivity {
                    time: event.time,
                    screen,
                    lead: enter,
                    clicked: true,
                });
                selected = Some(screen);
            }
        }
    }
    result
}

pub(crate) fn plan_screen_group(
    project: &Project,
    clips: &[(&Segment, &OutputPointerSegment)],
    events: &OutputPointerSegment,
    transition: f64,
    preserved: &[Zoom],
) -> CoreResult<Vec<Zoom>> {
    let crop = &project.canvas.crop;
    // Reuse identities for the same project-plane screen across clips/sources.
    // Each clip still maps through its own resolution and placement, so a
    // screen index from a different recording cannot select the wrong tile.
    let mut rectangles: Vec<[f64; 4]> = vec![];
    let mut clip_screens: Vec<Vec<usize>> = vec![];
    for &(segment, _) in clips {
        let plane=project.media_plane(segment)?;
        let source = project.resolve_source(segment.source_id.as_deref())?;
        let screens = project
            .source_for_segment(segment)
            .map(|s| s.screens.as_slice())
            .unwrap_or(&project.screens);
        let mapped: Vec<_> = if screens.len() > 1 {
            screens
                .iter()
                .map(|s| {
                    let mut lo=[f64::INFINITY;2];
                    let mut hi=[f64::NEG_INFINITY;2];
                    for (x,y) in [(s.x,s.y),(s.x+s.w,s.y),(s.x+s.w,s.y+s.h),(s.x,s.y+s.h)] {
                        let (x,y)=plane.point((x/source.width as f64,y/source.height as f64),segment.output_duration()/2.0);
                        for (i,v) in [x,y].into_iter().enumerate(){lo[i]=lo[i].min(v);hi[i]=hi[i].max(v);}
                    }
                    [lo[0],lo[1],hi[0]-lo[0],hi[1]-lo[1]]
                })
                .collect()
        } else {
            vec![[crop.x, crop.y, crop.width, crop.height]]
        };
        let mut ids = vec![];
        for rectangle in mapped {
            let id = rectangles
                .iter()
                .position(|r| r.iter().zip(rectangle).all(|(a, b)| (a - b).abs() < 1e-9))
                .unwrap_or_else(|| {
                    rectangles.push(rectangle);
                    rectangles.len() - 1
                });
            ids.push(id);
        }
        clip_screens.push(ids);
    }
    let enter = transition.clamp(0.15, 1.0);
    let activity = screen_activity(
        events,
        |e| {
            if e.x < crop.x
                || e.x > crop.x + crop.width
                || e.y < crop.y
                || e.y > crop.y + crop.height
            {
                return None;
            }
            let index = clips.partition_point(|(_, clip)| clip.end <= e.time);
            clip_screens.get(index)?.iter().copied().find(|&index| {
                let r = rectangles[index];
                e.x >= r[0] && e.x < r[0] + r[2] && e.y >= r[1] && e.y < r[1] + r[3]
            })
        },
        enter,
    );
    // Runs, not raw clicks: a double-click is not a screen switch. Detect
    // two switches within RAPID seconds with offline look-ahead, so the first
    // leg of A-B-A never initiates a pointless camera sweep.
    let mut runs = vec![];
    for &ScreenActivity {
        time, screen, lead, ..
    } in &activity
    {
        match runs.last_mut() {
            Some((_, last, previous, _)) if *previous == screen => *last = time,
            _ => runs.push((time, time, screen, lead)),
        }
    }
    let mut panoramas: Vec<(f64, f64)> = vec![];
    for three in runs.windows(3) {
        if three[2].0 - three[1].0 <= RAPID {
            let interval = (
                (three[1].0 - three[1].3).max(events.start),
                (three[2].0 + QUIET).min(events.end),
            );
            if let Some(previous) = panoramas.last_mut().filter(|p| p.1 >= interval.0) {
                previous.1 = previous.1.max(interval.1);
            } else {
                panoramas.push(interval);
            }
        }
    }
    // Once in overview, every further screen switch restarts the settling
    // window, even if it does not itself form another rapid triple. Clicks
    // on the same screen do not postpone recovery indefinitely.
    let mut settled: Vec<(f64, f64)> = vec![];
    for (start, mut end) in panoramas {
        let mut next = runs.partition_point(|r| r.0 <= start);
        while let Some(&(time, _, _, _)) = runs.get(next).filter(|r| r.0 <= end) {
            end = end.max(time + QUIET).min(events.end);
            next += 1;
        }
        if let Some(previous) = settled.last_mut().filter(|p| p.1 >= start) {
            previous.1 = previous.1.max(end);
        } else {
            settled.push((start, end));
        }
    }
    let panoramas = settled;
    // Target events: None is a deliberate overview, not missing data.
    let mut targets: Vec<(f64, f64, Option<usize>)> =
        panoramas.iter().map(|&(a, b)| (a, b, None)).collect();
    for &(_, end) in &panoramas {
        // Resume from the last confirmed screen, ignoring brief pass-throughs.
        // Leave enough time for a readable focus before a clip ends.
        if end + enter + 0.15 > events.end {
            continue;
        }
        let last = activity.partition_point(|a| a.time <= end);
        if let Some(a) = last.checked_sub(1).and_then(|i| activity.get(i)) {
            let screen = a.screen;
            targets.push((end, events.end, Some(screen)));
        }
    }
    for (
        index,
        &ScreenActivity {
            time,
            screen,
            lead,
            clicked,
        },
    ) in activity.iter().enumerate()
    {
        let next = panoramas.partition_point(|&(_, end)| end < time);
        if panoramas.get(next).is_some_and(|&(start, _)| start <= time) {
            continue;
        }
        let mut start = (time - lead).max(events.start);
        // Offline planning already knows the first operated screen. Establish
        // it after a short opening, rather than waiting for a late first click.
        if index == 0 && clicked {
            start = start.min(events.start + OPENING_OVERVIEW);
        }
        if let Some(&(_, end)) = next.checked_sub(1).and_then(|i| panoramas.get(i)) {
            start = start.max(end);
        }
        // Screen selection is persistent state, not a timed click highlight.
        // Reading or typing without clicks must not return to the overview.
        targets.push((start, events.end, Some(screen)));
    }
    targets.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut spans: Vec<(f64, f64, Option<usize>)> = vec![];
    for (start, end, target) in targets {
        if let Some(previous) = spans.last_mut() {
            if previous.2 == target && start <= previous.1 + enter {
                previous.1 = previous.1.max(end);
                continue;
            }
            previous.1 = previous.1.min(start);
        }
        spans.push((start, end, target));
    }
    // Long-lived screen states must yield only the occupied interval to a
    // manual zoom, rather than losing the whole screen's automatic framing.
    let mut blocked: Vec<_> = preserved
        .iter()
        .map(|z| (z.start, z.end() + z.exit_duration))
        .collect();
    blocked.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut available = vec![];
    for (mut start, end, screen) in spans {
        // Keep the opening overview even when clicks arrive immediately.
        // Clamp after resolving screen changes so the current target wins.
        if screen.is_some() {
            start = start.max(events.start + OPENING_OVERVIEW);
        }
        for &(a, b) in &blocked {
            if b <= start || a >= end {
                continue;
            }
            if a > start {
                available.push((start, a, screen));
            }
            start = start.max(b);
            if start >= end {
                break;
            }
        }
        if start < end {
            available.push((start, end, screen));
        }
    }
    let mut zooms = vec![];
    for (start, end, screen) in available {
        if end - start < 0.05 {
            continue;
        }
        let (scale, x, y) = if let Some(screen) = screen {
            let [x, y, w, h] = rectangles[screen];
            let left = x.max(crop.x);
            let top = y.max(crop.y);
            let right = (x + w).min(crop.x + crop.width);
            let bottom = (y + h).min(crop.y + crop.height);
            if right <= left || bottom <= top {
                continue;
            }
            // Fit the visible screen with a 6% reading margin, independently
            // of source resolution, aspect ratio and horizontal/vertical layout.
            (
                (0.94 * (crop.width / (right - left)).min(crop.height / (bottom - top)))
                    .clamp(1.0, 6.0),
                (left + right) * 0.5,
                (top + bottom) * 0.5,
            )
        } else {
            (1.0, crop.x + crop.width * 0.5, crop.y + crop.height * 0.5)
        };
        let mut z = Zoom::new(start, end - start, scale, x, y);
        z.origin = "automatic".into();
        z.easing = Easing::Cubic; // No spring overshoot across screen boundaries.
        z.transition = enter.min(z.duration);
        z.exit_duration = 0.0;
        z.preferred_exit_duration = Some(0.0);
        z.extra.insert("framing".into(), "screen".into());
        zooms.push(z);
    }
    Ok(zooms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(vertical: bool, clicks: &[(f64, f64, f64)]) -> Project {
        let (width, height) = if vertical { (1920, 2160) } else { (3840, 1080) };
        let mut capture = Project::new("Dual", "first.mp4", 20.0, width, height, 30.0);
        capture.screens = (0..2)
            .map(|i| ScreenTile {
                source_path: if i == 0 {
                    String::new()
                } else {
                    "second.mp4".into()
                },
                width: 1920,
                height: 1080,
                x: if vertical { 0.0 } else { i as f64 * 1920.0 },
                y: if vertical { i as f64 * 1080.0 } else { 0.0 },
                w: 1920.0,
                h: 1080.0,
                ..Default::default()
            })
            .collect();
        capture.pointer_events = clicks
            .iter()
            .map(|&(time, x, y)| PointerEvent {
                time,
                x,
                y,
                kind: "leftClick".into(),
                extra: Extra::new(),
            })
            .collect();
        let source = SourceAsset::from_project(&capture);
        let mut p = Project::new("Edit", "first.mp4", 20.0, 1920, 1080, 30.0);
        p.segments[0].source_id = Some(source.id.clone());
        p.sources.push(source);
        p
    }
    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-8, "{a} != {b}");
    }

    #[test]
    fn click_switches_screens_and_frames_the_whole_display() {
        // Even clicks either side of the seam must select different screens.
        let mut p = project(false, &[(5.0, 0.49, 0.5), (7.0, 0.51, 0.5)]);
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[0].x, 0.25);
        near(p.zooms[1].x, 0.75);
        for (time, focus) in [(5.1, 0.25), (7.1, 0.75)] {
            let (_, viewport) = p.zoom_at(time);
            near(viewport.scale, 1.88);
            near(viewport.apply((focus, 0.5)).0, 0.5);
            near(viewport.apply((focus - 0.25, 0.25)).0, 0.03);
            near(viewport.apply((focus + 0.25, 0.75)).0, 0.97);
        }
        let boundary = p.zooms[1].start;
        let (_, before) = p.zoom_at(boundary - 1e-7);
        let (_, after) = p.zoom_at(boundary);
        assert!((before.translation.0 - after.translation.0).abs() < 1e-5);
    }

    #[test]
    fn movement_hidden_events_and_same_screen_clicks_do_not_pan() {
        let mut p = project(false, &[(2.0, 0.1, 0.1), (3.0, 0.45, 0.9)]);
        for kind in ["move", "hidden"] {
            p.sources[0].pointer_events.push(PointerEvent {
                time: 2.5,
                x: 0.8,
                y: 0.4,
                kind: kind.into(),
                extra: Extra::new(),
            });
        }
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 1);
        near(p.zooms[0].x, 0.25);
        near(p.zooms[0].start, 3.0);
        near(p.zoom_at(2.99).1.scale, 1.0);
        assert_eq!(p.zoom_at(4.1).1, p.zoom_at(5.1).1);
    }

    #[test]
    fn rapid_round_trip_holds_panorama_then_allows_a_stable_switch() {
        let mut p = project(
            false,
            &[
                (2.0, 0.2, 0.5),
                (2.6, 0.8, 0.5),
                (3.1, 0.2, 0.5),
                (7.0, 0.8, 0.5),
            ],
        );
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 3);
        for t in [1.9, 2.0, 2.6, 3.1, 4.8] {
            let (_, v) = p.zoom_at(t);
            near(v.scale, 1.0);
            near(v.translation.0, 0.0);
        }
        // No new click between 3.1 and 7.0: recover to the last screen anyway.
        near(p.zoom_at(5.7).1.scale, 1.88);
        near(p.zoom_at(5.7).1.apply((0.25, 0.5)).0, 0.5);
        near(p.zoom_at(7.1).1.scale, 1.88);
        near(p.zoom_at(7.1).1.apply((0.75, 0.5)).0, 0.5);
    }

    #[test]
    fn continuous_fast_switches_extend_the_panorama() {
        let mut p = project(
            false,
            &[
                (1.0, 0.2, 0.5),
                (1.5, 0.8, 0.5),
                (2.0, 0.2, 0.5),
                (2.5, 0.8, 0.5),
                (3.0, 0.2, 0.5),
            ],
        );
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[0].scale, 1.0);
        assert!(p.zooms[0].end() >= 4.8);
        near(p.zoom_at(5.6).1.scale, 1.88);
        near(p.zoom_at(5.6).1.apply((0.25, 0.5)).0, 0.5);
    }

    #[test]
    fn switch_during_settling_delays_recovery_and_updates_the_last_screen() {
        // Continued switches extend the overview. A same-screen click at 5.0
        // and a brief pass-through at 6.4 do not change the confirmed screen.
        let mut p = project(
            false,
            &[
                (1.0, 0.2, 0.5),
                (2.0, 0.8, 0.5),
                (3.0, 0.2, 0.5),
                (4.7, 0.8, 0.5),
                (5.0, 0.8, 0.5),
            ],
        );
        p.sources[0].pointer_events.push(PointerEvent {
            time: 6.4,
            x: 0.2,
            y: 0.5,
            kind: "move".into(),
            extra: Extra::new(),
        });
        p.sources[0].pointer_events.push(PointerEvent {
            time: 6.6,
            x: 0.8,
            y: 0.5,
            kind: "move".into(),
            extra: Extra::new(),
        });
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[0].end(), 6.5);
        near(p.zoom_at(6.49).1.scale, 1.0);
        near(p.zoom_at(7.3).1.scale, 1.88);
        near(p.zoom_at(7.3).1.apply((0.75, 0.5)).0, 0.5);
        let a = p.zoom_at(6.5 - 1e-7).1;
        let b = p.zoom_at(6.5).1;
        near(a.scale, b.scale);
        near(a.translation.0, b.translation.0);
    }

    #[test]
    fn recovery_never_spills_over_a_clip_end_or_overwrites_manual_zoom() {
        let mut p = project(
            false,
            &[(17.0, 0.2, 0.5), (17.5, 0.8, 0.5), (18.0, 0.2, 0.5)],
        );
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 1);
        near(p.zooms[0].scale, 1.0);
        assert!(p.zooms[0].end() + p.zooms[0].exit_duration <= 20.0);
        let mut p = project(false, &[(1.0, 0.2, 0.5), (1.5, 0.8, 0.5), (2.0, 0.2, 0.5)]);
        let manual = Zoom::new(4.0, 3.0, 2.5, 0.8, 0.3);
        p.zooms.push(manual.clone());
        p.generate_auto_zooms(1.6).unwrap();
        assert!(p.zooms.contains(&manual));
        for z in p.zooms.iter().filter(|z| z.origin == "automatic") {
            assert!(z.end() <= manual.start || z.start >= manual.end() + manual.exit_duration);
        }
        near(p.zoom_at(9.0).1.scale, 1.88);
    }

    #[test]
    fn stacked_screens_are_centered_vertically() {
        let mut p = project(true, &[(2.0, 0.5, 0.2), (6.0, 0.5, 0.8)]);
        p.generate_auto_zooms(1.6).unwrap();
        for (i, time) in [4.1, 6.1].into_iter().enumerate() {
            let z = &p.zooms[i];
            near(z.scale, 1.88);
            near(z.x, 0.5);
            near(z.y, if i == 0 { 0.25 } else { 0.75 });
            near(p.zoom_at(time).1.apply((z.x, z.y)).1, 0.5);
        }
    }

    #[test]
    fn mixed_portrait_and_landscape_displays_fit_without_cropping() {
        let mut p = project(false, &[(2.0, 0.1, 0.5), (6.0, 0.8, 0.5)]);
        let source = &mut p.sources[0];
        source.width = 3000;
        source.height = 1920;
        source.screens[0].width = 1080;
        source.screens[0].height = 1920;
        source.screens[0].w = 1080.0;
        source.screens[0].h = 1920.0;
        source.screens[1].x = 1080.0;
        source.screens[1].y = 420.0;
        p.generate_auto_zooms(1.6).unwrap();
        let layout = p.segment_layout(&p.segments[0]).unwrap();
        for (i, time) in [4.1, 6.1].into_iter().enumerate() {
            let s = &p.sources[0].screens[i];
            let map = |x, y| {
                (
                    (layout.left + x / 3000.0 * layout.width) / 1920.0,
                    (layout.top + y / 1920.0 * layout.height) / 1080.0,
                )
            };
            let v = p.zoom_at(time).1;
            for (x, y) in [map(s.x, s.y), map(s.x + s.w, s.y + s.h)] {
                let (x, y) = v.apply((x, y));
                assert!((-1e-8..=1.00000001).contains(&x) && (-1e-8..=1.00000001).contains(&y));
            }
            let center = v.apply(map(s.x + s.w / 2.0, s.y + s.h / 2.0));
            near(center.0, 0.5);
            near(center.1, 0.5);
        }
    }

    #[test]
    fn trimmed_sped_up_clips_keep_zooms_within_the_output() {
        let mut p = project(
            false,
            &[
                (2.0, 0.2, 0.5),
                (6.0, 0.8, 0.5),
                (9.9, 0.2, 0.5),
                (12.0, 0.8, 0.5),
            ],
        );
        p.segments[0].source_start = 4.0;
        p.segments[0].source_duration = 8.0;
        p.segments[0].playback_rate = 2.0;
        p.generate_auto_zooms(1.6).unwrap();
        assert!(!p.zooms.is_empty());
        for z in &p.zooms {
            assert!(z.start >= 0.0 && z.end() + z.exit_duration <= 4.000001);
        }
        assert_eq!(p.zoom_at(4.01).1.scale, 1.0);
    }

    #[test]
    fn regeneration_preserves_manual_zooms_and_screen_framing_roundtrips() {
        let mut p = project(false, &[(2.0, 0.2, 0.5), (8.0, 0.8, 0.5)]);
        let manual = Zoom::new(1.0, 3.0, 2.5, 0.1, 0.3);
        p.zooms.push(manual.clone());
        p.generate_auto_zooms(1.6).unwrap();
        assert!(p.zooms.contains(&manual));
        assert_eq!(p.zooms.len(), 3);
        // Automatic screen framing resumes after the manual interval.
        near(p.zoom_at(6.0).1.apply((0.25, 0.5)).0, 0.5);
        let copy: Project = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(p.zoom_at(8.1), copy.zoom_at(8.1));
        let z = p.zooms.last_mut().unwrap();
        z.origin = "manual".into();
        z.x = 0.7;
        let edited = z.clone();
        p.generate_auto_zooms(1.6).unwrap();
        assert!(p.zooms.contains(&edited));
        p.zooms.clear();
        assert_eq!(p.zoom_at(8.1).1.scale, 1.0);
    }

    #[test]
    fn late_first_click_establishes_the_screen_early_and_idle_does_not_zoom_out() {
        // Regression from a 33.067s dual-screen take: the old 2.4s hold
        // returned at 22.0846859 + 2.4 despite the next click staying right.
        let mut p = project(
            false,
            &[
                (7.5349714, 0.184, 0.5),
                (15.187, 0.335, 0.5),
                (17.4803909, 0.756, 0.5),
                (22.0846859, 0.576, 0.5),
                (27.0596812, 0.803, 0.5),
                (32.929, 0.801, 0.5),
            ],
        );
        p.duration = 33.066667;
        p.sources[0].duration = 33.066667;
        p.segments[0].source_duration = 33.066667;
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[0].start, OPENING_OVERVIEW);
        near(p.zooms[0].end(), 16.7803909);
        near(p.zoom_at(2.99).1.scale, 1.0);
        near(p.zoom_at(3.8).1.apply((0.25, 0.5)).0, 0.5);
        for t in [18.3, 22.5, 24.485, 25.0, 25.185, 26.0, 27.06, 32.9] {
            near(p.zoom_at(t).1.scale, 1.88);
            near(p.zoom_at(t).1.apply((0.75, 0.5)).0, 0.5);
        }
        near(p.zooms[1].end(), p.video_duration());
        near(p.zooms[1].exit_duration, 0.0);
    }

    #[test]
    fn no_clicks_keep_overview_and_recovered_focus_survives_long_idle() {
        let mut p = project(false, &[]);
        p.generate_auto_zooms(1.6).unwrap();
        assert!(p.zooms.is_empty());
        let mut p = project(false, &[(1.0, 0.2, 0.5), (1.5, 0.8, 0.5), (2.0, 0.2, 0.5)]);
        p.generate_auto_zooms(1.6).unwrap();
        for t in [5.0, 10.0, 19.9] {
            near(p.zoom_at(t).1.scale, 1.88);
            near(p.zoom_at(t).1.apply((0.25, 0.5)).0, 0.5);
        }
    }

    fn pointer_take(events: &[(f64, f64, &str)]) -> Project {
        let mut p = project(false, &[]);
        p.sources[0].pointer_events = events
            .iter()
            .map(|&(time, x, kind)| PointerEvent {
                time,
                x,
                y: 0.5,
                kind: kind.into(),
                extra: Extra::new(),
            })
            .collect();
        p
    }

    #[test]
    fn confirmed_dwell_starts_at_screen_entry_without_waiting_for_another_move() {
        let mut p = pointer_take(&[(0.0, 0.2, "move"), (8.0, 0.8, "move")]);
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[0].start, 3.0);
        near(p.zooms[1].start, 8.0);
        near(p.zoom_at(7.99).1.apply((0.25, 0.5)).0, 0.5);
        near(p.zoom_at(8.8).1.apply((0.75, 0.5)).0, 0.5);
        near(p.zoom_at(19.9).1.scale, 1.88);
    }

    #[test]
    fn brief_crossings_reset_dwell_instead_of_accumulating_time() {
        let mut p = pointer_take(&[
            (0.0, 0.2, "move"),
            (5.0, 0.8, "move"),
            (5.5, 0.2, "move"),
            (6.0, 0.8, "move"),
            (6.5, 0.2, "move"),
            (8.0, 0.8, "move"),
        ]);
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 2);
        near(p.zooms[1].start, 8.0);
        for t in [5.2, 5.7, 6.2, 6.7] {
            near(p.zoom_at(t).1.apply((0.25, 0.5)).0, 0.5);
        }
    }

    #[test]
    fn hidden_and_outside_events_cancel_pending_dwell() {
        for kind in ["hidden", "move"] {
            let outside = if kind == "hidden" { 0.8 } else { 1.0 };
            let mut p = pointer_take(&[
                (0.0, 0.2, "move"),
                (8.0, 0.8, "move"),
                (8.5, outside, kind),
                (9.0, 0.2, "move"),
                (12.0, 0.8, "move"),
            ]);
            p.generate_auto_zooms(1.6).unwrap();
            assert_eq!(p.zooms.len(), 2);
            near(p.zooms[1].start, 12.0);
        }
    }

    #[test]
    fn click_confirms_before_dwell_and_fast_confirmed_returns_use_overview() {
        let mut clicked = pointer_take(&[
            (0.0, 0.2, "move"),
            (8.0, 0.8, "move"),
            (8.2, 0.8, "leftClick"),
        ]);
        clicked.generate_auto_zooms(1.6).unwrap();
        assert_eq!(clicked.zooms.len(), 2);
        near(clicked.zooms[1].start, 7.5);
        let mut rapid = pointer_take(&[(0.0, 0.2, "move"), (8.0, 0.8, "move"), (9.1, 0.2, "move")]);
        rapid.generate_auto_zooms(1.6).unwrap();
        assert_eq!(rapid.zooms.len(), 3);
        near(rapid.zooms[1].start, 8.0);
        near(rapid.zooms[1].scale, 1.0);
        near(rapid.zoom_at(10.0).1.scale, 1.0);
        near(rapid.zoom_at(12.7).1.apply((0.25, 0.5)).0, 0.5);
    }

    #[test]
    fn dwell_respects_output_speed_and_restarts_at_trim_boundaries() {
        let mut p = pointer_take(&[(0.0, 0.2, "move"), (8.0, 0.8, "move")]);
        p.segments[0].playback_rate = 2.0;
        p.generate_auto_zooms(1.6).unwrap();
        near(p.zooms[1].start, 4.0);
        let mut p = pointer_take(&[(4.0, 0.8, "move"), (5.3, 0.2, "move")]);
        p.segments[0].source_start = 5.0;
        p.segments[0].source_duration = 10.0;
        p.generate_auto_zooms(1.6).unwrap();
        assert_eq!(p.zooms.len(), 1);
        near(p.zooms[0].x, 0.25);
    }

    #[test]
    fn one_second_pass_through_does_not_switch_but_longer_dwell_is_backdated() {
        for leave in [8.9, 9.0] {
            let mut p =
                pointer_take(&[(0.0, 0.2, "move"), (8.0, 0.8, "move"), (leave, 0.2, "move")]);
            p.generate_auto_zooms(1.6).unwrap();
            assert_eq!(p.zooms.len(), 1);
            near(p.zooms[0].x, 0.25);
        }
        let mut late = pointer_take(&[(8.0, 0.8, "move")]);
        late.generate_auto_zooms(1.6).unwrap();
        assert_eq!(late.zooms.len(), 1);
        near(late.zooms[0].start, 8.0);
        near(late.zooms[0].x, 0.75);
    }
}
