//! Automatic zooms (macOS `AutoZoomPlanner`) and the automatic camera that
//! follows the pointer inside them (macOS `ProjectPointerTrack`).
use crate::*;

const ENDPOINT: f64 = 1.0 / 10_000.0;

/// A pointer event on the output clock, in project-plane coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OutputPointerEvent {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub click: bool,
    /// A position carried over a cut, not recorded activity.
    pub seed: bool,
}

/// The pointer of one retained clip on the output clock.
#[derive(Debug, Clone, PartialEq)]
pub struct OutputPointerSegment {
    pub start: f64,
    pub end: f64,
    /// The clip does not continue the previous clip's recording.
    pub after_discontinuity: bool,
    pub events: Vec<OutputPointerEvent>,
}
impl OutputPointerSegment {
    /// Events in [start, end] (inclusive).
    fn between(&self, start: f64, end: f64) -> &[OutputPointerEvent] {
        if !(start.is_finite() && end.is_finite() && end >= start) {
            return &[];
        }
        let lower = self.events.partition_point(|e| e.time < start);
        let upper = self.events.partition_point(|e| e.time <= end);
        &self.events[lower..upper.max(lower)]
    }
}

impl Project {
    /// Each clip's pointer on the output clock. A clip that does not start on
    /// an event begins with the preceding position (a seed), so following
    /// never replays deleted movement.
    pub fn output_pointer_segments(&self) -> Vec<OutputPointerSegment> {
        let mut result = vec![];
        let mut output = 0.0;
        let mut previous: Option<(&Option<String>, f64)> = None;
        for segment in &self.segments {
            let duration = segment.output_duration();
            let (start, end) = (output, output + duration);
            output = end;
            let source_end = segment.source_start + segment.source_duration;
            let after_discontinuity = match previous {
                // The recording starts at 0; a first clip after it is a cut.
                None => segment.source_start.abs() > ENDPOINT,
                Some((id, previous_end)) => id != &segment.source_id || (segment.source_start - previous_end).abs() > ENDPOINT,
            };
            previous = Some((&segment.source_id, source_end));
            let Ok(source) = self.resolve_source(segment.source_id.as_deref()) else { continue };
            let Ok(layout) = self.segment_layout(segment) else { continue };
            let (w, h) = (self.width as f64, self.height as f64);
            let map = |x: f64, y: f64| ((layout.left + x * layout.width) / w, (layout.top + y * layout.height) / h);
            // Pointer events appear `time_offset` later on the source clock.
            let shift = self.cursor.time_offset;
            let mut ordered: Vec<&PointerEvent> = source.pointer_events.iter().filter(|e| e.time.is_finite()).collect();
            ordered.sort_by(|a, b| a.time.total_cmp(&b.time));
            let lower = ordered.partition_point(|e| e.time + shift < segment.source_start);
            let upper = ordered.partition_point(|e| e.time + shift < source_end);
            let mut events = vec![];
            let exact = ordered.get(lower).is_some_and(|e| (e.time + shift - segment.source_start).abs() < 0.000_001);
            if !exact && lower > 0 {
                let seed = ordered[lower - 1];
                let (x, y) = map(seed.x, seed.y);
                events.push(OutputPointerEvent { time: start, x, y, click: false, seed: true });
            }
            for e in &ordered[lower..upper.max(lower)] {
                let (x, y) = map(e.x, e.y);
                events.push(OutputPointerEvent {
                    time: start + (e.time + shift - segment.source_start) / segment.playback_rate,
                    x,
                    y,
                    click: e.kind == "leftClick" || e.kind == "rightClick",
                    seed: false,
                });
            }
            result.push(OutputPointerSegment { start, end, after_discontinuity, events });
        }
        result
    }

    /// Replaces the automatic zooms with planned ones; manual zooms stay and
    /// automatic ones never overlap them.
    pub fn generate_auto_zooms(&mut self, scale: f64) -> CoreResult<()> {
        if !scale.is_finite() || !(1.0..=20.0).contains(&scale) {
            return Err("Auto zoom scale must be between 1 and 20".into());
        }
        self.validate()?;
        let segments = self.output_pointer_segments();
        let mut clicks = vec![];
        let mut activity = vec![];
        for segment in &segments {
            for e in segment.events.iter().filter(|e| !e.seed && e.time < segment.end) {
                activity.push(e.time);
                if e.click && (0.0..=1.0).contains(&e.x) && (0.0..=1.0).contains(&e.y) {
                    clicks.push((e.time, e.x, e.y));
                }
            }
        }
        activity.sort_by(f64::total_cmp);
        let transition = self.motion.default_zoom_transition_duration.clamp(0.0, 5.0);
        let planned = plan_auto_zooms(&clicks, &activity, scale, self.motion.default_zoom_easing, transition);
        let duration = self.output_duration();
        self.zooms.retain(|z| z.origin != "automatic");
        let manual = self.zooms.clone();
        self.zooms.extend(
            planned
                .into_iter()
                .filter_map(|mut z| {
                    // Kept within the output, as macOS clips them to the recording.
                    if z.start >= duration {
                        return None;
                    }
                    let end = z.end().min(duration);
                    z.exit_duration = z.exit_duration.min((duration - end).max(0.0));
                    z.duration = end - z.start;
                    (z.duration > 0.01).then_some(z)
                })
                .filter(|a| !manual.iter().any(|m| a.start < m.end() + m.exit_duration && a.end() + a.exit_duration > m.start)),
        );
        self.zooms.sort_by(|a, b| a.start.total_cmp(&b.start));
        Ok(())
    }
}

/// Automatic zooms for clicks (output time, x, y) and pointer activity times
/// (sorted): nearby clicks form one region held while the pointer stays
/// active, and one continuous burst is one zoom.
pub fn plan_auto_zooms(clicks: &[(f64, f64, f64)], activity: &[f64], scale: f64, easing: Easing, transition: f64) -> Vec<Zoom> {
    let mut ordered: Vec<(f64, f64, f64)> = clicks.iter().copied().filter(|c| c.0.is_finite() && c.0 >= 0.0).collect();
    ordered.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (enter, exit) = (transition, transition);
    let (hold, group_gap, safe) = (0.9, 1.4, 0.12);
    let mut temporal: Vec<Vec<(f64, f64, f64)>> = vec![];
    for click in &ordered {
        match temporal.last_mut() {
            Some(group) if click.0 - group.last().unwrap().0 <= group_gap => group.push(*click),
            _ => temporal.push(vec![*click]),
        }
    }
    let mut zooms: Vec<Zoom> = vec![];
    let mut earliest_next_start = 0.0f64;
    for group in &temporal {
        let (first, last) = (group[0], *group.last().unwrap());
        // Nearby clicks are one stable camera region; a new region starts only
        // when the clicks no longer fit comfortably in the zoomed view.
        let visible = 1.0 / scale.max(1.0);
        let regions = spatial_groups(group, visible * 0.50, visible * 0.70);
        let mut starts = vec![(first.0 - enter * 0.18).max(earliest_next_start).max(0.0)];
        for region in regions.iter().skip(1) {
            let minimum = starts.last().unwrap() + 0.16;
            starts.push((region.first_time - enter).max(minimum));
        }
        for (index, region) in regions.iter().enumerate() {
            let start = starts[index];
            let is_last = index == regions.len() - 1;
            let end = if is_last { (last.0 + hold).max(start + enter) } else { starts[index + 1] };
            if end - start <= 0.01 {
                continue;
            }
            let (fx, fy) = region.focus();
            let mut z = Zoom::new(start, end - start, scale.max(1.0), fx.clamp(safe, 1.0 - safe), fy.clamp(safe, 1.0 - safe));
            z.origin = "automatic".into();
            z.easing = easing;
            z.transition = enter.clamp(0.0, 5.0);
            z.exit_duration = if is_last { exit.clamp(0.0, 5.0) } else { 0.0 };
            zooms.push(z);
        }
        earliest_next_start = zooms.last().map(|z| z.end() + z.exit_duration).unwrap_or(last.0);
    }
    extend_through_activity(&mut zooms, &ordered, activity, 1.4, 0.55);
    merge_connected(zooms)
}

struct Region {
    first_time: f64,
    min_x: f64,
    max_x: f64,
    min_y: f64,
    max_y: f64,
}
impl Region {
    fn focus(&self) -> (f64, f64) {
        ((self.min_x + self.max_x) / 2.0, (self.min_y + self.max_y) / 2.0)
    }
}
fn spatial_groups(clicks: &[(f64, f64, f64)], span_x: f64, span_y: f64) -> Vec<Region> {
    let mut regions: Vec<Region> = vec![];
    for &(time, x, y) in clicks {
        if let Some(r) = regions.last_mut() {
            if r.max_x.max(x) - r.min_x.min(x) <= span_x && r.max_y.max(y) - r.min_y.min(y) <= span_y {
                r.min_x = r.min_x.min(x);
                r.max_x = r.max_x.max(x);
                r.min_y = r.min_y.min(y);
                r.max_y = r.max_y.max(y);
                continue;
            }
        }
        regions.push(Region { first_time: time, min_x: x, max_x: x, min_y: y, max_y: y });
    }
    regions
}

/// A click starts the camera; continuous pointer activity keeps the last
/// region of its group until a short settle after the activity ends.
fn extend_through_activity(zooms: &mut [Zoom], clicks: &[(f64, f64, f64)], activity: &[f64], idle_gap: f64, settle: f64) {
    if zooms.is_empty() || clicks.is_empty() {
        return;
    }
    for index in 0..zooms.len() {
        if zooms[index].exit_duration <= 0.001 {
            continue;
        }
        let (start, end) = (zooms[index].start, zooms[index].end());
        let count = clicks.partition_point(|c| c.0 <= end + 0.000_1);
        let Some(last_click) = count.checked_sub(1).map(|i| clicks[i].0) else { continue };
        if last_click < start - 0.000_1 {
            continue;
        }
        let next_start = zooms.get(index + 1).map(|z| z.start).unwrap_or(f64::INFINITY);
        let (mut previous, mut activity_end) = (last_click, last_click);
        for &time in &activity[activity.partition_point(|&t| t <= last_click)..] {
            if time >= next_start - 0.000_1 || time - previous > idle_gap {
                break;
            }
            previous = time;
            activity_end = time;
        }
        if activity_end <= last_click + 0.000_1 {
            continue;
        }
        let extended = end.max(activity_end + settle).min(next_start);
        if extended <= end + 0.000_1 {
            continue;
        }
        zooms[index].duration = extended - start;
        if next_start.is_finite() {
            // The return must still end before the next region starts.
            zooms[index].exit_duration = zooms[index].exit_duration.min((next_start - extended).max(0.0));
        }
    }
}

/// Touching automatic zooms of one burst become one zoom (one camera move).
fn merge_connected(mut zooms: Vec<Zoom>) -> Vec<Zoom> {
    zooms.sort_by(|a, b| a.start.total_cmp(&b.start).then_with(|| a.id.to_uppercase().cmp(&b.id.to_uppercase())));
    let mut result: Vec<Zoom> = vec![];
    for zoom in zooms {
        if let Some(previous) = result.last_mut() {
            if previous.origin == "automatic"
                && zoom.origin == "automatic"
                && previous.exit_duration <= ADJACENCY
                && (previous.end() - zoom.start).abs() <= ADJACENCY
                && (previous.scale - zoom.scale).abs() <= 0.000_001
                && previous.easing == zoom.easing
                && previous.custom_curve == zoom.custom_curve
            {
                let end = previous.end().max(zoom.end());
                previous.duration = end - previous.start;
                previous.exit_duration = zoom.exit_duration;
                continue;
            }
        }
        result.push(zoom);
    }
    result
}

/// The zooms of a project prepared for sampling: resolved clips, the output
/// pointer and each automatic zoom's camera path.
#[derive(Debug, Clone)]
pub struct ZoomTrack {
    pub clips: Vec<ZoomClip>,
    segments: Vec<OutputPointerSegment>,
    /// Per clip: (time, focus) at 1/120 s for an automatic zoom.
    paths: Vec<Option<Vec<(f64, (f64, f64))>>>,
    motion: MotionSettings,
    crop: [f64; 4],
    /// The cursor, made when first asked for.
    cursor: std::sync::OnceLock<CursorTrack>,
}

fn interpolated(events: &[OutputPointerEvent], time: f64) -> Option<(f64, f64)> {
    let first = events.first()?;
    if time <= first.time {
        return Some((first.x, first.y));
    }
    let last = events.last()?;
    if time >= last.time {
        return Some((last.x, last.y));
    }
    let upper = events.partition_point(|e| e.time <= time).min(events.len() - 1);
    let lower = upper.saturating_sub(1);
    let (a, b) = (&events[lower], &events[upper]);
    let progress = ((time - a.time) / (b.time - a.time).max(f64::from_bits(1))).clamp(0.0, 1.0);
    Some((mix(a.x, b.x, progress), mix(a.y, b.y, progress)))
}

impl ZoomTrack {
    pub fn new(project: &Project) -> Self {
        let clips = project.resolved_zooms();
        let segments = if clips.iter().any(|c| c.automatic) { project.output_pointer_segments() } else { vec![] };
        let c = &project.canvas.crop;
        let mut track = Self {
            clips,
            segments,
            paths: vec![],
            motion: project.motion.clone(),
            crop: [c.x, c.y, c.width, c.height],
            cursor: std::sync::OnceLock::new(),
        };
        track.paths = track.clips.iter().map(|clip| track.camera_path(clip)).collect();
        track
    }
    fn segment_index(&self, time: f64) -> Option<usize> {
        if !time.is_finite() || time < 0.0 {
            return None;
        }
        let index = self.segments.partition_point(|s| s.end <= time);
        self.segments.get(index).filter(|s| time >= s.start).map(|_| index)
    }
    /// The cursor of `project` (the project these zooms were made for).
    pub fn cursor(&self, project: &Project) -> &CursorTrack {
        self.cursor.get_or_init(|| CursorTrack::new(project))
    }
    /// The zoom starts exactly where a clip begins after a jump in its recording.
    pub fn entry_starts_after_cut(&self, clip: &ZoomClip) -> bool {
        clip.automatic
            && self
                .segment_index(clip.start)
                .is_some_and(|i| self.segments[i].after_discontinuity && (self.segments[i].start - clip.start).abs() <= ENDPOINT)
    }
    fn events_between(&self, start: f64, end: f64) -> Vec<OutputPointerEvent> {
        self.segments.iter().flat_map(|s| s.between(start, end).iter().copied()).collect()
    }
    /// Where an automatic zoom first looks: the click that caused it, else
    /// the pointer at its start (never across a cut).
    fn entry_focus(&self, clip: &ZoomClip, fallback: (f64, f64)) -> (f64, f64) {
        if !(clip.enter_offset <= ENDPOINT || self.entry_starts_after_cut(clip)) {
            return fallback;
        }
        let Some(index) = self.segment_index(clip.start) else { return fallback };
        let segment = &self.segments[index];
        let entry_end = (clip.start + clip.enter.max(0.0).min(clip.duration())).min(segment.end);
        let click = segment.between(clip.start, entry_end).iter().find(|e| e.time < segment.end && e.click).map(|e| (e.x, e.y));
        click
            .or_else(|| interpolated(&segment.events, clip.start))
            .map(|(x, y)| (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0)))
            .unwrap_or(fallback)
    }
    /// The camera keeps its target while the pointer stays in a central rest
    /// area; leaving it moves that axis' target, and a spring follows.
    fn camera_path(&self, clip: &ZoomClip) -> Option<Vec<(f64, (f64, f64))>> {
        if !clip.automatic || clip.end <= clip.start {
            return None;
        }
        let base = self.entry_focus(clip, (clip.focus.0.clamp(0.0, 1.0), clip.focus.1.clamp(0.0, 1.0)));
        let interval = 1.0 / 120.0;
        let visible_half = 1.0 / (2.0 * clip.scale.max(1.0));
        let rest_half = (visible_half - (2.0 * visible_half) * 0.22).max(0.01);
        let follow_start = (clip.start + clip.enter.max(0.0).min(clip.duration())).min(clip.end);
        let m = &self.motion;
        let (mass, stiffness, damping) = (m.screen_spring_mass.max(0.01), m.screen_spring_stiffness.max(0.01), m.screen_spring_damping.max(0.01));
        let (mut position, mut target, mut velocity) = (base, base, (0.0, 0.0));
        let events = self.events_between(clip.start, clip.end);
        let mut time = clip.start;
        let mut path = vec![(time, position)];
        while time < clip.end {
            let next = (time + interval).min(clip.end);
            if next >= follow_start {
                if let Some((cx, cy)) = interpolated(&events, next) {
                    if cx < target.0 - rest_half || cx > target.0 + rest_half {
                        target.0 = cx;
                    }
                    if cy < target.1 - rest_half || cy > target.1 + rest_half {
                        target.1 = cy;
                    }
                    target = (target.0.clamp(0.0, 1.0), target.1.clamp(0.0, 1.0));
                }
            }
            let dt = (next - time).max(0.0);
            let ax = (stiffness * (target.0 - position.0) - damping * velocity.0) / mass;
            let ay = (stiffness * (target.1 - position.1) - damping * velocity.1) / mass;
            velocity.0 += ax * dt;
            velocity.1 += ay * dt;
            position = ((position.0 + velocity.0 * dt).clamp(0.0, 1.0), (position.1 + velocity.1 * dt).clamp(0.0, 1.0));
            time = next;
            path.push((time, position));
        }
        Some(path)
    }
    /// The automatic camera's focus for clip `index` at `time` (held outside the hold).
    pub fn camera_focus(&self, index: usize, time: f64) -> Option<(f64, f64)> {
        let clip = &self.clips[index];
        let path = self.paths[index].as_ref()?;
        let time = time.clamp(clip.start, clip.end);
        let first = path.first()?;
        if time <= first.0 {
            return Some(first.1);
        }
        let last = path.last()?;
        if time >= last.0 {
            return Some(last.1);
        }
        let upper = path.partition_point(|p| p.0 <= time).min(path.len() - 1);
        let lower = upper.saturating_sub(1);
        let (a, b) = (path[lower], path[upper]);
        let progress = ((time - a.0) / (b.0 - a.0).max(f64::from_bits(1))).clamp(0.0, 1.0);
        Some((mix(a.1 .0, b.1 .0, progress), mix(a.1 .1, b.1 .1, progress)))
    }
    /// The zoom at `time` with the automatic camera.
    pub fn sample(&self, time: f64) -> ZoomSample {
        let Some(index) = active_zoom(&self.clips, time) else { return ZoomSample::default() };
        let clip = &self.clips[index];
        let automatic = self.camera_focus(index, time);
        let inherited = index
            .checked_sub(1)
            .filter(|&p| (self.clips[p].end - clip.start).abs() <= ADJACENCY && self.clips[p].automatic)
            .and_then(|p| self.camera_focus(p, self.clips[p].end));
        sample_zoom(&self.clips, time, &self.motion, automatic, inherited, self.entry_starts_after_cut(clip))
    }
    /// The sample and its viewport, kept covering the screen's own rectangle.
    pub fn viewport(&self, time: f64) -> (ZoomSample, ZoomViewport) {
        self.viewport_covering(time, Some([0.0, 0.0, 1.0, 1.0]))
    }
    /// The sample and its viewport; `covering` (x, y, w, h in the screen's
    /// unzoomed rectangle) is the canvas a screen covering it must keep
    /// covering, None lets the zoomed card move freely.
    pub fn viewport_covering(&self, time: f64, covering: Option<[f64; 4]>) -> (ZoomSample, ZoomViewport) {
        let sample = self.sample(time);
        let viewport = ZoomViewport::make(&sample, self.crop, covering);
        (sample, viewport)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nearby_clicks_form_one_region_and_far_ones_a_new_region() {
        let clicks = [(2.0, 0.40, 0.40), (2.5, 0.45, 0.42), (3.0, 0.90, 0.85)];
        let zooms = plan_auto_zooms(&clicks, &[], 1.6, Easing::Spring, 0.7);
        // Touching regions of one burst merge into one automatic zoom.
        assert_eq!(zooms.len(), 1);
        let z = &zooms[0];
        assert!((z.start - (2.0 - 0.7 * 0.18)).abs() < 1e-9);
        assert!((z.end() - 3.9).abs() < 1e-9);
        assert!((z.x - 0.425).abs() < 1e-12 && (z.y - 0.41).abs() < 1e-12);
        assert_eq!((z.easing, z.exit_duration, z.origin.as_str()), (Easing::Spring, 0.7, "automatic"));
    }
    #[test]
    fn separate_bursts_and_activity_extension() {
        let clicks = [(1.0, 0.5, 0.5), (6.0, 0.02, 0.98)];
        let activity: Vec<f64> = (0..30).map(|i| 1.0 + i as f64 * 0.1).collect();
        let zooms = plan_auto_zooms(&clicks, &activity, 2.0, Easing::Cubic, 0.5);
        assert_eq!(zooms.len(), 2);
        // Activity until 3.9 s holds the first zoom to 3.9 + 0.55 s.
        assert!((zooms[0].end() - 4.45).abs() < 1e-9, "{}", zooms[0].end());
        // Edge clicks are kept inside the safe inset.
        assert_eq!((zooms[1].x, zooms[1].y), (0.12, 0.88));
        // The second waits for the first one's return.
        assert!(zooms[1].start >= zooms[0].end() + zooms[0].exit_duration - 1e-9);
    }
    #[test]
    fn automatic_camera_follows_the_pointer_out_of_its_rest_area() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.pointer_events = vec![
            PointerEvent { time: 1.0, x: 0.3, y: 0.3, kind: "leftClick".into(), extra: Extra::new() },
            PointerEvent { time: 2.0, x: 0.32, y: 0.3, kind: "move".into(), extra: Extra::new() },
            PointerEvent { time: 3.0, x: 0.8, y: 0.3, kind: "move".into(), extra: Extra::new() },
        ];
        let mut z = Zoom::new(0.9, 4.0, 2.0, 0.3, 0.3);
        z.origin = "automatic".into();
        p.zooms = vec![z];
        let track = ZoomTrack::new(&p);
        // Inside the rest area the camera stays; outside it, the target jumps
        // to the pointer each time the pointer leaves the area again (0.14
        // either side at 2x), and the spring follows.
        let early = track.sample(2.0).focus;
        assert!((early.0 - 0.3).abs() < 1e-6, "{early:?}");
        let late = track.sample(4.5).focus;
        assert!(late.0 > 0.7 && late.0 < 0.8, "{late:?}");
        assert!((late.1 - 0.3).abs() < 1e-6);
    }
}
