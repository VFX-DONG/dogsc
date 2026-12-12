//! The cursor on the output clock (macOS `PointerTrack` and
//! `ProjectPointerTrack`): each retained clip's pointer reconstructed on its
//! own (a 240 Hz spring anchored to the clicks, or monotone Hermite curves),
//! leaning while it moves, hidden after an idle delay, and joined across a
//! cut by a short bridge. The same evaluation drives the cursor, its click
//! effects and the focus effect.
use crate::*;

const CONTINUOUS_GAP: f64 = 0.12;
const SLOW_GAP: f64 = 0.50;
const SLOW_DISTANCE: f64 = 0.03;
const ANCHOR_LEAD: f64 = 0.18;
const ANCHOR_TRAIL: f64 = 0.18;
const BRIDGE: f64 = 0.28;
const ENDPOINT: f64 = 1.0 / 10_000.0;
const SPRING_STEP: f64 = 1.0 / 240.0;

/// How the cursor follows the recorded pointer (macOS `CursorMotionStyle`;
/// `Step`, the older Windows "no smoothing", holds each recorded position).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CursorMotion {
    Smooth,
    Medium,
    Rapid,
    Linear,
    Step,
}
impl CursorMotion {
    pub fn of(project: &Project) -> Self {
        if !project.cursor.smoothing {
            return Self::Step;
        }
        match project.motion.cursor.as_str() {
            "medium" => Self::Medium,
            "rapid" => Self::Rapid,
            "none" => Self::Linear,
            _ => Self::Smooth,
        }
    }
    /// Sample window, maximum degrees, retained previous velocity and response span.
    fn tilt_profile(self) -> Option<(f64, f64, f64, f64)> {
        match self {
            Self::Smooth => Some((0.08, 9.0, 0.38, 0.18)),
            Self::Medium => Some((0.065, 8.0, 0.24, 0.22)),
            Self::Rapid => Some((0.05, 7.0, 0.12, 0.28)),
            Self::Linear | Self::Step => None,
        }
    }
}

/// How long a click effect lasts (macOS `CursorClickEffectStyle.duration`).
pub fn click_duration(style: &str) -> f64 {
    match style {
        "glow" => 0.32,
        "pulse" => 0.38,
        "burst" => 0.22,
        _ => 0.36,
    }
}

/// A recorded pointer event on a clip's output clock, in the recording's
/// coordinates (0...1).
#[derive(Debug, Clone, PartialEq)]
pub struct TrackEvent {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub click: bool,
    /// Outside the recorded area (a Windows recording).
    pub hidden: bool,
    /// The system cursor shown then (macOS `CursorAssetID`), if recorded.
    pub asset: Option<String>,
}
impl TrackEvent {
    fn from(e: &PointerEvent, time: f64) -> Self {
        Self {
            time,
            x: e.x,
            y: e.y,
            click: e.kind == "leftClick" || e.kind == "rightClick",
            hidden: e.kind == "hidden",
            asset: e.extra.get("cursorAssetID").and_then(|v| v.as_str()).map(String::from),
        }
    }
}

/// The cursor at a time: where it is, the progress of its click effect,
/// its lean (degrees, clockwise on screen) and the recorded cursor shape.
#[derive(Debug, Clone, PartialEq)]
pub struct CursorPoint {
    pub x: f64,
    pub y: f64,
    pub click: Option<f64>,
    pub rotation: f64,
    pub asset: Option<String>,
}

/// The pointer's position (even while the cursor is hidden) and the cursor.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct PointerEvaluation {
    pub position: Option<(f64, f64)>,
    pub cursor: Option<CursorPoint>,
}

fn smoother_step(value: f64) -> f64 {
    let t = value.clamp(0.0, 1.0);
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

/// Close enough in time (or slow and short enough) to be one movement.
fn continuous(lower: &TrackEvent, upper: &TrackEvent) -> bool {
    let duration = upper.time - lower.time;
    if duration <= 0.0 {
        return false;
    }
    if duration <= CONTINUOUS_GAP {
        return true;
    }
    if duration > SLOW_GAP {
        return false;
    }
    let (dx, dy) = (upper.x - lower.x, upper.y - lower.y);
    dx * dx + dy * dy <= SLOW_DISTANCE * SLOW_DISTANCE
}

/// One retained clip's pointer.
#[derive(Debug, Clone)]
pub struct PointerTrack {
    events: Vec<TrackEvent>,
    clicks: Vec<usize>,
    /// The smooth cursor's path: (time, x, y).
    spring: Vec<(f64, f64, f64)>,
    motion: CursorMotion,
}

impl PointerTrack {
    pub fn new(mut events: Vec<TrackEvent>, motion: CursorMotion, settings: &MotionSettings) -> Self {
        events.retain(|e| e.time.is_finite());
        events.sort_by(|a, b| a.time.total_cmp(&b.time));
        let clicks = events.iter().enumerate().filter(|(_, e)| e.click).map(|(i, _)| i).collect();
        let mut track = Self { events, clicks, spring: vec![], motion };
        if motion == CursorMotion::Smooth {
            track.spring = track.anchored(track.spring_path(settings));
        }
        track
    }
    pub fn events(&self) -> &[TrackEvent] {
        &self.events
    }
    /// The first event after `time`.
    fn upper(&self, time: f64) -> usize {
        self.events.partition_point(|e| e.time <= time)
    }

    /// A second-order spring towards the recorded path at 240 Hz
    /// (semi-implicit Euler), ignoring sub-pixel jitter.
    fn spring_path(&self, settings: &MotionSettings) -> Vec<(f64, f64, f64)> {
        let (Some(first), Some(last)) = (self.events.first(), self.events.last()) else { return vec![] };
        let mass = settings.cursor_spring_mass.max(0.01);
        let stiffness = settings.cursor_spring_stiffness.max(0.01);
        let damping = settings.cursor_spring_damping.max(0.01);
        let settle = 0.65f64.max(6.0 * (mass / stiffness).sqrt());
        let end_time = last.time.max(first.time) + settle;
        let jitter = 0.000_35 * 0.000_35;
        let (mut x, mut y, mut vx, mut vy) = (first.x, first.y, 0.0, 0.0);
        let mut stable = (first.x, first.y);
        let mut index = 1;
        let mut time = first.time;
        let mut result = Vec::with_capacity(((end_time - first.time) / SPRING_STEP) as usize + 2);
        result.push((time, x, y));
        while time < end_time {
            let next = (time + SPRING_STEP).min(end_time);
            while index < self.events.len() && self.events[index].time <= next {
                index += 1;
            }
            let lower = &self.events[index.saturating_sub(1)];
            let target = match self.events.get(index) {
                Some(upper) if continuous(lower, upper) => {
                    let duration = (upper.time - lower.time).max(f64::MIN_POSITIVE);
                    let p = ((next - lower.time) / duration).clamp(0.0, 1.0);
                    (lower.x + (upper.x - lower.x) * p, lower.y + (upper.y - lower.y) * p)
                }
                Some(_) => (lower.x, lower.y),
                None => (last.x, last.y),
            };
            let (dx, dy) = (target.0 - stable.0, target.1 - stable.1);
            if dx * dx + dy * dy >= jitter {
                stable = target;
            }
            let dt = (next - time).max(0.0);
            vx += (stiffness * (stable.0 - x) - damping * vx) / mass * dt;
            vy += (stiffness * (stable.1 - y) - damping * vy) / mass * dt;
            x = (x + vx * dt).clamp(0.0, 1.0);
            y = (y + vy * dt).clamp(0.0, 1.0);
            time = next;
            result.push((time, x, y));
        }
        result
    }

    /// Moves the path through every click exactly: a correction faded in
    /// and out over ±0.18 s (to the midpoint between neighbouring clicks).
    fn anchored(&self, base: Vec<(f64, f64, f64)>) -> Vec<(f64, f64, f64)> {
        if base.len() < 2 || self.clicks.is_empty() {
            return base;
        }
        let eps = 0.000_000_1;
        // The click times joined to the grid.
        let mut samples: Vec<(f64, f64, f64)> = Vec::with_capacity(base.len() + self.clicks.len());
        let mut b = 0;
        let (first_time, last_time) = (base[0].0, base[base.len() - 1].0);
        for &c in &self.clicks {
            let click = &self.events[c];
            if click.time < first_time || click.time > last_time {
                continue;
            }
            while b < base.len() && base[b].0 < click.time - eps {
                samples.push(base[b]);
                b += 1;
            }
            if b < base.len() && (base[b].0 - click.time).abs() <= eps {
                if samples.last().map(|s| s.0) != Some(base[b].0) {
                    samples.push(base[b]);
                }
                b += 1;
                continue;
            }
            let Some(&before) = samples.last() else { continue };
            if b >= base.len() || (before.0 - click.time).abs() <= eps {
                continue;
            }
            let after = base[b];
            let p = ((click.time - before.0) / (after.0 - before.0).max(f64::MIN_POSITIVE)).clamp(0.0, 1.0);
            samples.push((click.time, before.1 + (after.1 - before.1) * p, before.2 + (after.2 - before.2) * p));
        }
        samples.extend_from_slice(&base[b..]);
        let clicks: Vec<&TrackEvent> = self.clicks.iter().map(|&i| &self.events[i]).collect();
        for (k, click) in clicks.iter().enumerate() {
            let at = samples.partition_point(|s| s.0 < click.time);
            if at >= samples.len() || (samples[at].0 - click.time).abs() > eps {
                continue;
            }
            let previous = k.checked_sub(1).map(|j| (clicks[j].time + click.time) * 0.5).unwrap_or(f64::NEG_INFINITY);
            let next = clicks.get(k + 1).map(|n| (click.time + n.time) * 0.5).unwrap_or(f64::INFINITY);
            let start = samples[0].0.max((click.time - ANCHOR_LEAD).max(previous));
            let end = samples[samples.len() - 1].0.min((click.time + ANCHOR_TRAIL).min(next));
            let (cx, cy) = (click.x - samples[at].1, click.y - samples[at].2);
            let from = samples.partition_point(|s| s.0 < start);
            let to = samples.partition_point(|s| s.0 <= end);
            for s in &mut samples[from..to] {
                let weight = if s.0 <= click.time {
                    let d = click.time - start;
                    smoother_step(if d > 0.0 { (s.0 - start) / d } else { 1.0 })
                } else {
                    let d = end - click.time;
                    1.0 - smoother_step(if d > 0.0 { (s.0 - click.time) / d } else { 1.0 })
                };
                s.1 = (s.1 + cx * weight).clamp(0.0, 1.0);
                s.2 = (s.2 + cy * weight).clamp(0.0, 1.0);
            }
            samples[at] = (click.time, click.x, click.y);
        }
        samples
    }

    fn spring_at(&self, time: f64) -> Option<(f64, f64)> {
        let first = self.spring.first()?;
        if time <= first.0 {
            return Some((first.1, first.2));
        }
        let last = self.spring[self.spring.len() - 1];
        if time >= last.0 {
            return Some((last.1, last.2));
        }
        let upper = self.spring.partition_point(|s| s.0 <= time).min(self.spring.len() - 1);
        let (a, b) = (self.spring[upper.saturating_sub(1)], self.spring[upper]);
        let p = ((time - a.0) / (b.0 - a.0).max(f64::MIN_POSITIVE)).clamp(0.0, 1.0);
        Some((a.1 + (b.1 - a.1) * p, a.2 + (b.2 - a.2) * p))
    }

    /// The reconstructed position (macOS `resolvedLocation`), none before the
    /// first event.
    pub fn location(&self, time: f64) -> Option<(f64, f64)> {
        let first = self.events.first()?;
        if !(time >= first.time) {
            return None;
        }
        let upper = self.upper(time);
        let lower = &self.events[upper.saturating_sub(1)];
        Some(match self.motion {
            CursorMotion::Smooth => self.spring_at(time).unwrap_or((lower.x, lower.y)),
            CursorMotion::Step => (lower.x, lower.y),
            _ => match self.events.get(upper) {
                Some(next) if next.time > lower.time => self.interpolated(upper - 1, upper, time),
                _ => (lower.x, lower.y),
            },
        })
    }

    /// Monotone cubic Hermite between two events (linear for `Linear`).
    fn interpolated(&self, lower: usize, upper: usize, time: f64) -> (f64, f64) {
        let (a, b) = (&self.events[lower], &self.events[upper]);
        let duration = b.time - a.time;
        if duration <= 0.0 || !continuous(a, b) {
            return (a.x, a.y);
        }
        let p = ((time - a.time) / duration).clamp(0.0, 1.0);
        let scale = match self.motion {
            CursorMotion::Linear => return (a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p),
            CursorMotion::Medium => 0.78,
            _ => 1.0,
        };
        let (ta, tb) = (self.tangent(lower), self.tangent(upper));
        let (p2, p3) = (p * p, p * p * p);
        let h00 = 2.0 * p3 - 3.0 * p2 + 1.0;
        let h10 = p3 - 2.0 * p2 + p;
        let h01 = -2.0 * p3 + 3.0 * p2;
        let h11 = p3 - p2;
        let axis = |pa: f64, pb: f64, ma: f64, mb: f64| {
            (h00 * pa + h10 * duration * ma * scale + h01 * pb + h11 * duration * mb * scale).clamp(0.0, 1.0)
        };
        (axis(a.x, b.x, ta.0, tb.0), axis(a.y, b.y, ta.1, tb.1))
    }

    fn tangent(&self, index: usize) -> (f64, f64) {
        let current = &self.events[index];
        let previous = (0..index).rev().find(|&i| self.events[i].time < current.time);
        let next = (index + 1..self.events.len()).find(|&i| self.events[i].time > current.time);
        let secant = |a: &TrackEvent, b: &TrackEvent| {
            let d = b.time - a.time;
            if d > 0.0 { ((b.x - a.x) / d, (b.y - a.y) / d) } else { (0.0, 0.0) }
        };
        match (previous, next) {
            (Some(p), Some(n)) => {
                let (p, n) = (&self.events[p], &self.events[n]);
                let (hp, hn) = (current.time - p.time, n.time - current.time);
                if hp <= 0.0 || hn <= 0.0 {
                    return (0.0, 0.0);
                }
                let axis = |pv: f64, v: f64, nv: f64| {
                    let (s0, s1) = ((v - pv) / hp, (nv - v) / hn);
                    if !(s0.is_finite() && s1.is_finite()) || s0 * s1 <= 0.0 {
                        return 0.0;
                    }
                    let (w1, w2) = (2.0 * hn + hp, hn + 2.0 * hp);
                    let denominator = w1 / s0 + w2 / s1;
                    if !denominator.is_finite() || denominator.abs() <= f64::MIN_POSITIVE {
                        return 0.0;
                    }
                    (w1 + w2) / denominator
                };
                (axis(p.x, current.x, n.x), axis(p.y, current.y, n.y))
            }
            (None, Some(n)) => secant(current, &self.events[n]),
            (Some(p), None) => secant(&self.events[p], current),
            (None, None) => (0.0, 0.0),
        }
    }

    /// The lean of a moving cursor, degrees clockwise on screen: its tail
    /// swings behind the hotspot, more for a stronger `strength` (2...4),
    /// settling within 0.18 s of the last event.
    fn tilt(&self, time: f64, current: (f64, f64), strength: f64) -> f64 {
        let Some((window, maximum, weight, span)) = self.motion.tilt_profile() else { return 0.0 };
        if strength <= 0.0 || !strength.is_finite() {
            return 0.0;
        }
        let strength = strength.clamp(2.0, 4.0);
        let (Some(previous), Some(older)) = (self.location(time - window), self.location(time - window * 2.0)) else {
            return 0.0;
        };
        let vx = (current.0 - previous.0) / window * (1.0 - weight) + (previous.0 - older.0) / window * weight;
        let vy = (current.1 - previous.1) / window * (1.0 - weight) + (previous.1 - older.1) / window * weight;
        let speed = vx.hypot(vy);
        let threshold = 0.006 / strength;
        if !speed.is_finite() || speed <= threshold {
            return 0.0;
        }
        let torque = ((vx - vy) / speed.max(0.000_001) / std::f64::consts::SQRT_2).clamp(-1.0, 1.0);
        let response = ((speed - threshold) / (span / strength)).clamp(0.0, 1.0);
        let smooth = response * response * (3.0 - 2.0 * response);
        let last = &self.events[self.upper(time).saturating_sub(1)];
        let decay = (1.0 - (time - last.time).max(0.0) / 0.18).clamp(0.0, 1.0);
        let degrees = maximum * (0.35 + 0.65 * strength) * smooth * torque * decay;
        if degrees == 0.0 { 0.0 } else { degrees }
    }

    /// The latest click in [start, end].
    fn latest_click(&self, start: f64, end: f64) -> Option<&TrackEvent> {
        let upper = self.clicks.partition_point(|&i| self.events[i].time <= end);
        let click = &self.events[self.clicks[upper.checked_sub(1)?]];
        (click.time >= start).then_some(click)
    }

    /// The pointer at `time` (the clip's output clock), its idle state aside.
    pub fn evaluate(&self, time: f64, style: &CursorStyle) -> PointerEvaluation {
        let Some(position) = self.location(time) else { return PointerEvaluation::default() };
        let lower = &self.events[self.upper(time).saturating_sub(1)];
        if lower.hidden {
            return PointerEvaluation { position: Some(position), cursor: None };
        }
        let duration = click_duration(&style.click_style);
        let click = if style.click_effect {
            self.latest_click(time - duration, time).map(|c| ((time - c.time).max(0.0) / duration).clamp(0.0, 1.0))
        } else {
            None
        };
        PointerEvaluation {
            position: Some(position),
            cursor: Some(CursorPoint {
                x: position.0,
                y: position.1,
                click,
                rotation: self.tilt(time, position, style.tilt),
                asset: lower.asset.clone(),
            }),
        }
    }
}

/// A retained clip's pointer and where its recording sits on the plane.
#[derive(Debug, Clone)]
struct CursorSegment {
    start: f64,
    end: f64,
    frozen: bool,
    track: PointerTrack,
    first_click: Option<f64>,
    map: crate::placement::MediaPlane,
}
impl CursorSegment {
    fn place(&self, p:(f64,f64),time:f64) -> (f64, f64) {
        self.map.point(p,time-self.start)
    }
}

/// The project's cursor on the output clock (macOS `ProjectPointerTrack`).
#[derive(Debug, Clone)]
pub struct CursorTrack {
    segments: Vec<CursorSegment>,
    /// Output times of real pointer activity (movement and clicks).
    activity: Vec<f64>,
    style: CursorStyle,
}

impl CursorTrack {
    pub fn new(project: &Project) -> Self {
        let motion = CursorMotion::of(project);
        let mut segments = vec![];
        let mut output = 0.0;
        for segment in &project.segments {
            output = segment.timeline_start(output);
            let duration = segment.output_duration();
            let (start, end) = (output, output + duration);
            output = end;
            let Ok(source) = project.resolve_source(segment.source_id.as_deref()) else { continue };
            let Ok(map)=project.media_plane(segment) else {continue};
            // Pointer events appear `time_offset` later on the source clock.
            let shift = project.cursor.time_offset;
            let source_end = segment.source_start + segment.source_duration;
            let mut ordered: Vec<&PointerEvent> = source.pointer_events.iter().filter(|e| e.time.is_finite()).collect();
            ordered.sort_by(|a, b| a.time.total_cmp(&b.time));
            // Hold the last known position, including events at the sample.
            // The resumed clip owns the click at that instant.
            let frozen = segment.is_freeze();
            let lower = ordered.partition_point(|e| if frozen {
                e.time + shift <= segment.source_start
            } else {
                e.time + shift < segment.source_start
            });
            let upper = if frozen { lower } else { ordered.partition_point(|e| e.time + shift < source_end).max(lower) };
            let mut events = vec![];
            let exact = ordered.get(lower).is_some_and(|e| (e.time + shift - segment.source_start).abs() < 0.000_001);
            if (frozen || !exact) && lower > 0 {
                // The position carried over the cut, as a move.
                let mut seed = TrackEvent::from(ordered[lower - 1], start);
                seed.click = false;
                events.push(seed);
            }
            for e in &ordered[lower..upper] {
                events.push(TrackEvent::from(e, start + (e.time + shift - segment.source_start) / segment.playback_rate));
            }
            let track = PointerTrack::new(events, motion, &project.motion);
            let first_click = track.events.iter().find(|e| e.time >= start && e.click).map(|e| e.time);
            segments.push(CursorSegment { start, end, frozen, track, first_click, map });
        }
        // Cut seeds locate the pointer; they are not new activity.
        let mut activity = vec![];
        let mut previous: Option<(f64, f64, bool)> = None;
        let mut previous_end: Option<f64> = None;
        for segment in &segments {
            if previous_end.is_some_and(|end| segment.start > end + ENDPOINT) {
                previous = None;
            }
            for e in segment.track.events.iter().filter(|e| e.time >= segment.start) {
                // Coming back into the recorded area is activity too.
                let moved = previous.is_none_or(|(x, y, hidden)| {
                    (x - e.x).abs() > 0.000_001 || (y - e.y).abs() > 0.000_001 || (hidden && !e.hidden)
                });
                if moved || e.click {
                    activity.push(e.time);
                }
                previous = Some((e.x, e.y, e.hidden));
            }
            previous_end = Some(segment.end);
        }
        Self { segments, activity, style: project.cursor.clone() }
    }

    fn segment_index(&self, time: f64) -> Option<usize> {
        if !time.is_finite() || time < 0.0 {
            return None;
        }
        let index = self.segments.partition_point(|s| s.end <= time);
        match self.segments.get(index) {
            Some(s) if time >= s.start => Some(index),
            // The last clip includes its end.
            None if self.segments.last().is_some_and(|s| (time - s.end).abs() < 1e-9) => Some(index - 1),
            _ => None,
        }
    }

    /// The pointer and cursor at output `time`, on the project plane
    /// (fractions of it).
    pub fn evaluate(&self, time: f64, zooms: &ZoomTrack) -> PointerEvaluation {
        let Some(index) = self.segment_index(time) else { return PointerEvaluation::default() };
        let segment = &self.segments[index];
        let mut current = segment.track.evaluate(time, &self.style);
        if self.style.hide_when_idle {
            let lo = self.activity.partition_point(|&t| t <= time);
            if lo > 0 && time - self.activity[lo - 1] > self.style.idle_delay {
                current.cursor = None;
            }
        }
        let place = |mut e: PointerEvaluation, segment: &CursorSegment| {
            e.position = e.position.map(|p| segment.place(p,time));
            if let Some(c) = e.cursor.as_mut() {
                (c.x, c.y) = segment.place((c.x,c.y),time);
            }
            e
        };
        // A fresh automatic zoom already frames this clip's pointer.
        let fresh = active_zoom(&zooms.clips, time)
            .map(|i| &zooms.clips[i])
            .is_some_and(|clip| zooms.entry_starts_after_cut(clip) && (clip.start - segment.start).abs() <= ENDPOINT);
        if index == 0 || fresh || segment.frozen {
            return place(current, segment);
        }
        match self.bridge(time, index) {
            Some(point) => {
                let mut result = place(current, segment);
                result.position = Some(point);
                if let Some(c) = result.cursor.as_mut() {
                    (c.x, c.y) = point;
                }
                result
            }
            None => place(current, segment),
        }
    }

    /// Joins the previous clip's last position to this clip's over up to
    /// 0.28 s (ending at its first click), with a quintic smootherstep.
    fn bridge(&self, time: f64, index: usize) -> Option<(f64, f64)> {
        let segment = &self.segments[index];
        let start = segment.start;
        if time < start {
            return None;
        }
        let until_click = segment.first_click.map(|c| (c - start).max(0.0)).unwrap_or(BRIDGE);
        let duration = BRIDGE.min(until_click).min(segment.end - segment.start);
        if duration <= ENDPOINT || time >= start + duration {
            return None;
        }
        let previous = &self.segments[index - 1];
        let previous_time = previous.start.max(previous.end - ENDPOINT);
        let from = previous.place(previous.track.evaluate(previous_time, &self.style).position?,previous_time);
        let to = segment.place(segment.track.evaluate(start + duration, &self.style).position?,start+duration);
        let eased = smoother_step((time - start) / duration);
        Some((from.0 + (to.0 - from.0) * eased, from.1 + (to.1 - from.1) * eased))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn event(time: f64, x: f64, click: bool) -> TrackEvent {
        TrackEvent { time, x, y: 0.5, click, hidden: false, asset: None }
    }
    #[test]
    fn spring_lags_then_settles_and_meets_clicks() {
        let settings = MotionSettings::default();
        let events = vec![event(0.0, 0.2, false), event(0.05, 0.4, false), event(0.1, 0.6, false), event(1.001, 0.6, true)];
        let track = PointerTrack::new(events, CursorMotion::Smooth, &settings);
        let (x, _) = track.location(0.1).unwrap();
        assert!(x > 0.2 && x < 0.6, "{x}");
        assert!((track.location(1.001).unwrap().0 - 0.6).abs() < 1e-12);
        assert!((track.location(3.0).unwrap().0 - 0.6).abs() < 1e-4);
        assert_eq!(track.location(-1.0), None);
    }
    #[test]
    fn hermite_reaches_each_event_and_holds_across_idle_gaps() {
        let settings = MotionSettings::default();
        let events = vec![event(0.0, 0.2, false), event(0.05, 0.3, false), event(0.1, 0.5, false), event(2.0, 0.9, false)];
        let track = PointerTrack::new(events, CursorMotion::Medium, &settings);
        assert!((track.location(0.05).unwrap().0 - 0.3).abs() < 1e-12);
        assert!((track.location(1.0).unwrap().0 - 0.5).abs() < 1e-12);
    }
    #[test]
    fn tilt_leans_clockwise_when_moving_right() {
        let settings = MotionSettings::default();
        let events: Vec<_> = (0..40).map(|i| event(i as f64 / 100.0, 0.1 + i as f64 * 0.01, false)).collect();
        let track = PointerTrack::new(events, CursorMotion::Rapid, &settings);
        let style = CursorStyle { tilt: 2.0, ..Default::default() };
        let rotation = track.evaluate(0.3, &style).cursor.unwrap().rotation;
        assert!(rotation > 1.0, "{rotation}");
    }
    #[test]
    fn click_effect_lasts_its_style_duration() {
        let settings = MotionSettings::default();
        let track = PointerTrack::new(vec![event(0.0, 0.5, false), event(1.0, 0.5, true)], CursorMotion::Linear, &settings);
        let style = CursorStyle { click_style: "burst".into(), ..Default::default() };
        assert!((track.evaluate(1.11, &style).cursor.unwrap().click.unwrap() - 0.5).abs() < 1e-9);
        assert_eq!(track.evaluate(1.23, &style).cursor.unwrap().click, None);
    }
}
