//! Automatic zooms: click regions for single screens, confirmed screen activity
//! for screen groups. Each generated region keeps its authored focus.
use crate::*;

const ENDPOINT: f64 = 1.0 / 10_000.0;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AutoZoomExisting {
    #[default]
    ReplaceAutomatic,
    Overwrite,
    Preserve,
}

/// A pointer event on the output clock, in project-plane coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OutputPointerEvent {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub click: bool,
    pub hidden: bool,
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

impl Project {
    /// Each clip's pointer on the output clock. A clip that does not start on
    /// an event begins with the preceding position (a seed), so following
    /// never replays deleted movement.
    pub fn output_pointer_segments(&self) -> Vec<OutputPointerSegment> {
        self.output_pointer_segments_scoped(None)
    }

    fn output_pointer_segments_scoped(&self, selection: Option<&[String]>) -> Vec<OutputPointerSegment> {
        let mut result = vec![];
        let mut output = 0.0;
        let mut previous: Option<(&Option<String>, f64)> = None;
        for segment in &self.segments {
            let gap = segment.timeline_start(output) > output + 1e-9;
            output = segment.timeline_start(output);
            let duration = segment.output_duration();
            let (start, end) = (output, output + duration);
            output = end;
            let source_end = segment.source_start + segment.source_duration;
            let after_discontinuity = gap || match previous {
                // The recording starts at 0; a first clip after it is a cut.
                None => segment.source_start.abs() > ENDPOINT,
                Some((id, previous_end)) => id != &segment.source_id || (segment.source_start - previous_end).abs() > ENDPOINT,
            };
            previous = Some((&segment.source_id, source_end));
            if selection.is_some_and(|ids| !ids.contains(&segment.id)) {
                result.push(OutputPointerSegment { start, end, after_discontinuity, events: vec![] });
                continue;
            }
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
                events.push(OutputPointerEvent { time: start, x, y, click: false, hidden: seed.kind == "hidden", seed: true });
            }
            for e in &ordered[lower..upper.max(lower)] {
                let (x, y) = map(e.x, e.y);
                events.push(OutputPointerEvent {
                    time: start + (e.time + shift - segment.source_start) / segment.playback_rate,
                    x,
                    y,
                    click: e.kind == "leftClick" || e.kind == "rightClick",
                    hidden: e.kind == "hidden",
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
        self.generate_auto_zooms_scoped(scale, None, AutoZoomExisting::ReplaceAutomatic)
    }

    /// Regenerate only explicitly selected video clips. A stale or empty
    /// selection must never fall back to replacing the whole timeline.
    pub fn generate_auto_zooms_for_segments(&mut self, scale: f64, ids: &[String]) -> CoreResult<()> {
        self.generate_auto_zooms_for_segments_with_policy(scale, ids, AutoZoomExisting::ReplaceAutomatic)
    }

    pub fn generate_auto_zooms_for_segments_with_policy(&mut self, scale: f64, ids: &[String], existing: AutoZoomExisting) -> CoreResult<()> {
        if ids.is_empty() { return Err("Select video clips before generating automatic zooms".into()); }
        if ids.iter().any(|id| !self.segments.iter().any(|s| &s.id == id)) {
            return Err("A selected video clip no longer exists".into());
        }
        self.generate_auto_zooms_scoped(scale, Some(ids), existing)
    }

    fn generate_auto_zooms_scoped(&mut self, scale: f64, selection: Option<&[String]>, existing: AutoZoomExisting) -> CoreResult<()> {
        if !scale.is_finite() || !(1.0..=20.0).contains(&scale) {
            return Err("Auto zoom scale must be between 1 and 20".into());
        }
        self.validate()?;
        let segments = self.output_pointer_segments_scoped(selection);
        let selected = |s: &Segment| selection.is_none_or(|ids| ids.contains(&s.id));
        let mut ranges: Vec<(f64,f64)> = vec![];
        for (_,events) in self.segments.iter().zip(&segments).filter(|(s,_)| selected(s)) {
            if let Some(last) = ranges.last_mut().filter(|r| (r.1-events.start).abs()<ENDPOINT) {
                last.1=events.end;
            } else { ranges.push((events.start,events.end)); }
        }
        let resolved=self.resolved_zooms();
        let mut keep: Vec<bool> = self.zooms.iter().enumerate().map(|(index,z)| {
            if existing == AutoZoomExisting::Preserve { return true; }
            if z.origin != "automatic" && existing != AutoZoomExisting::Overwrite { return true; }
            if selection.is_none() { return false; }
            let end=resolved.iter().find(|c| c.index==index).map(|c| c.effect_end()).unwrap_or(z.end())
                .max(z.end()+z.exit_duration);
            // Preserve cross-boundary effects in full, including return tails.
            !ranges.iter().any(|&(a,b)| z.start>=a-ENDPOINT && end<=b+ENDPOINT)
        }).collect();
        if selection.is_some() {
            // A neighbouring clip's picture can depend on a zoom inside the
            // selection: touching clips inherit its focus, and a successor
            // can shorten its predecessor's return. Keep those dependencies
            // as well, without rewriting any authored neighbouring effect.
            loop {
                let mut changed = false;
                for pair in resolved.windows(2) {
                    let (a, b) = (&pair[0], &pair[1]);
                    if keep[b.index] && !keep[a.index] && (a.end - b.start).abs() <= ADJACENCY {
                        keep[a.index] = true;
                        changed = true;
                    }
                    let requested_exit = self.zooms[a.index].requested_exit(0.7);
                    if keep[a.index] && !keep[b.index] && b.start < a.end + requested_exit - ENDPOINT {
                        keep[b.index] = true;
                        changed = true;
                    }
                }
                if !changed { break; }
            }
        }
        let preserved: Vec<Zoom> = self.zooms.iter().zip(&keep).filter(|(_,keep)| **keep).map(|(z,_)| z.clone()).collect();
        let protected: Vec<Zoom> = preserved.iter().map(|z| {
            let mut blocked=z.clone();
            if let Some(c)=resolved.iter().find(|c| self.zooms[c.index].id==z.id) {
                blocked.exit_duration=blocked.exit_duration.max((c.effect_end()-z.end()).max(0.0));
            }
            blocked
        }).collect();
        let mut clicks = vec![];
        for segment in &segments {
            for e in segment.events.iter().filter(|e| !e.seed && e.time < segment.end) {
                if e.click && (0.0..=1.0).contains(&e.x) && (0.0..=1.0).contains(&e.y) {
                    clicks.push((e.time, e.x, e.y));
                }
            }
        }
        let transition = self.motion.default_zoom_transition_duration.clamp(0.0, 5.0);
        let has_screens = self.segments.iter().any(|s| self.source_for_segment(s)
            .map(|source| source.screens.len()).unwrap_or(self.screens.len()) > 1);
        let planned = if has_screens || selection.is_some() {
            let mut planned = vec![];
            let mut groups: Vec<Vec<usize>> = vec![];
            for (index, segment) in self.segments.iter().enumerate() {
                if !selected(segment) { continue; }
                if let Some(group) = groups.last_mut().filter(|g| selection.is_some() && g.last() == index.checked_sub(1).as_ref()) {
                    group.push(index);
                } else {
                    groups.push(vec![index]);
                }
            }
            for group in groups {
                let first = &segments[group[0]];
                let mut events = OutputPointerSegment {
                    start: first.start,
                    end: segments[*group.last().unwrap()].end,
                    after_discontinuity: first.after_discontinuity,
                    events: vec![],
                };
                for (position, &index) in group.iter().enumerate() {
                    let clip = &segments[index];
                    // A source cut resets an unconfirmed dwell, not the held
                    // camera. A plain split must preserve dwell/rapid history.
                    if position > 0 && clip.after_discontinuity {
                        events.events.push(OutputPointerEvent {
                            time: clip.start, x: 0.0, y: 0.0, click: false, hidden: true, seed: true,
                        });
                    }
                    events.events.extend_from_slice(&clip.events);
                }
                let screen_group = group.iter().any(|&index| self.source_for_segment(&self.segments[index])
                    .map(|s| s.screens.len()).unwrap_or(self.screens.len()) > 1);
                let mut clip_zooms = vec![];
                if screen_group {
                    let clips: Vec<_> = group.iter().map(|&index| (&self.segments[index], &segments[index])).collect();
                    clip_zooms = crate::screen_autozoom::plan_screen_group(self, &clips, &events, transition, &protected)?;
                } else {
                    let clicks: Vec<_> = events.events.iter().filter(|e| e.click && !e.seed && (0.0..=1.0).contains(&e.x) && (0.0..=1.0).contains(&e.y))
                        .map(|e| (e.time-events.start,e.x,e.y)).collect();
                    for mut z in plan_auto_zooms(&clicks,&[],scale,self.motion.default_zoom_easing,transition) {
                        z.start += events.start;
                        if selection.is_none() {
                            z.duration = z.duration.min(events.end-z.start-z.exit_duration);
                        }
                        if z.duration > 0.01 { clip_zooms.push(z); }
                    }
                }
                if selection.is_some() {
                    clip_zooms = fit_selected_group_zooms(clip_zooms, &events, &protected, transition, self.video_duration());
                }
                planned.extend(clip_zooms);
            }
            planned
        } else { plan_auto_zooms(&clicks, &[], scale, self.motion.default_zoom_easing, transition) };
        let duration = self.video_duration();
        self.zooms = preserved.clone();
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
                .filter(|a| !protected.iter().any(|m| a.start < m.end() + m.exit_duration && a.end() + a.exit_duration > m.start)),
        );
        self.zooms.sort_by(|a, b| a.start.total_cmp(&b.start));
        Ok(())
    }
}

/// Reserve the complete return inside a contiguous selection, before its end
/// or a preserved effect. Keep joins between generated targets in the group;
/// they should pan directly rather than repeatedly returning to overview.
fn fit_selected_group_zooms(
    mut planned: Vec<Zoom>,
    events: &OutputPointerSegment,
    protected: &[Zoom],
    transition: f64,
    output_end: f64,
) -> Vec<Zoom> {
    planned.sort_by(|a, b| a.start.total_cmp(&b.start));
    let mut fitted: Vec<Zoom> = vec![];
    for mut z in planned.into_iter().rev() {
        let authored_end = z.end();
        let screen = z.extra.get("framing").and_then(serde_json::Value::as_str) == Some("screen");
        let enter = if screen { transition.clamp(0.15, 1.0) } else { transition };
        // Do not join to the held state of a preserved zoom with zero return.
        // Such a join would change its resolved return and the new entry.
        for old in protected {
            let end = old.end() + old.exit_duration;
            if z.start >= end && z.start - old.end() <= ADJACENCY {
                z.start = z.start.max(end + ADJACENCY + ENDPOINT);
            }
        }
        let next = fitted.last();
        let mut limit = events.end.min(next.map_or(events.end, |z| z.start));
        for old in protected.iter().filter(|old| old.start >= z.start) {
            limit = limit.min(old.start);
        }
        let joined = next.is_some_and(|next| (authored_end - next.start).abs() <= ADJACENCY && next.start <= limit);
        // Keep persistent screen framing at the actual end of the movie.
        let final_screen = screen && (limit - output_end).abs() < ENDPOINT && authored_end >= output_end - ENDPOINT;
        let exit = if joined || final_screen { 0.0 } else { enter };
        let reserved = if joined || final_screen { 0.0 } else { exit.max(ADJACENCY + ENDPOINT) };
        let end = authored_end.min(limit - reserved);
        // A partial entry followed immediately by a return is a distracting
        // flash. Prefer overview if a full entry and readable hold cannot fit.
        if end - z.start < enter + 0.15 { continue; }
        z.duration = end - z.start;
        z.transition = enter;
        z.preferred_enter_duration = Some(enter);
        z.exit_duration = exit;
        z.preferred_exit_duration = Some(exit);
        if protected.iter().any(|old| z.start < old.end() + old.exit_duration && end + exit > old.start) {
            continue;
        }
        fitted.push(z);
    }
    fitted.reverse();
    fitted
}

/// Automatic zooms for clicks (output time, x, y) and pointer activity times
/// (activity is retained for API compatibility but ignored): nearby clicks share
/// a stable region; distant clicks get distinct, editable regions.
pub fn plan_auto_zooms(clicks: &[(f64, f64, f64)], _activity: &[f64], scale: f64, easing: Easing, transition: f64) -> Vec<Zoom> {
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
    zooms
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

/// The zooms of a project prepared for sampling: resolved clips, the output
/// pointer discontinuities and the authored click-region focus.
#[derive(Debug, Clone)]
pub struct ZoomTrack {
    pub clips: Vec<ZoomClip>,
    segments: Vec<OutputPointerSegment>,
    motion: MotionSettings,
    crop: [f64; 4],
    /// The cursor, made when first asked for.
    cursor: std::sync::OnceLock<CursorTrack>,
}

impl ZoomTrack {
    pub fn new(project: &Project) -> Self {
        let clips = project.resolved_zooms();
        let segments = if clips.iter().any(|c| c.automatic) { project.output_pointer_segments() } else { vec![] };
        let c = &project.canvas.crop;
        Self {
            clips,
            segments,
            motion: project.motion.clone(),
            crop: [c.x, c.y, c.width, c.height],
            cursor: std::sync::OnceLock::new(),
        }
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
    /// Automatic regions keep their editable focus throughout the clip.
    pub fn camera_focus(&self, index: usize, _time: f64) -> Option<(f64, f64)> {
        let clip = &self.clips[index];
        clip.automatic.then_some((clip.focus.0.clamp(0.0, 1.0), clip.focus.1.clamp(0.0, 1.0)))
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
        // Separate click regions remain editable and transition without zooming out.
        assert_eq!(zooms.len(), 2);
        assert_eq!(zooms[0].end(), zooms[1].start);
        assert_eq!(zooms[0].exit_duration, 0.0);
        assert!((zooms[1].x - 0.88).abs() < 1e-12);
        let z = &zooms[0];
        assert!((z.start - (2.0 - 0.7 * 0.18)).abs() < 1e-9);
        assert!((zooms[1].end() - 3.9).abs() < 1e-9);
        assert!((z.x - 0.425).abs() < 1e-12 && (z.y - 0.41).abs() < 1e-12);
        assert_eq!((z.easing, z.exit_duration, z.origin.as_str()), (Easing::Spring, 0.0, "automatic"));
    }
    #[test]
    fn pointer_movement_does_not_extend_click_regions() {
        let clicks = [(1.0, 0.5, 0.5), (6.0, 0.02, 0.98)];
        let activity: Vec<f64> = (0..30).map(|i| 1.0 + i as f64 * 0.1).collect();
        let zooms = plan_auto_zooms(&clicks, &activity, 2.0, Easing::Cubic, 0.5);
        assert_eq!(zooms.len(), 2);
        // Movement after the click must not extend its hold.
        assert!((zooms[0].end() - 1.9).abs() < 1e-9, "{}", zooms[0].end());
        // Edge clicks are kept inside the safe inset.
        assert_eq!((zooms[1].x, zooms[1].y), (0.12, 0.88));
        // The second waits for the first one's return.
        assert!(zooms[1].start >= zooms[0].end() + zooms[0].exit_duration - 1e-9);
    }
    #[test]
    fn automatic_camera_keeps_authored_focus_despite_pointer_movement() {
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
        let early = track.sample(2.0).focus;
        assert!((early.0 - 0.3).abs() < 1e-6, "{early:?}");
        let late = track.sample(4.5).focus;
        assert!((late.0 - 0.3).abs() < 1e-6, "{late:?}");
        p.zooms[0].x = 0.6;
        assert!((ZoomTrack::new(&p).sample(2.0).focus.0 - 0.6).abs() < 1e-6);
        assert!((late.1 - 0.3).abs() < 1e-6);
    }
}
