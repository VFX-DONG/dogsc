use crate::*;
/// Frame evaluation for export/playback. A pointer index is built once; frame
/// lookup then costs O(log n) rather than scanning a long recording.
pub struct PreparedScene {
    project: Project,
    indices: std::collections::HashMap<Option<String>, PointerIndex>,
}
struct PointerIndex {
    events: Vec<PointerEvent>,
    clicks: Vec<usize>,
    activity: Vec<f64>,
}
impl PreparedScene {
    pub fn new(project: &Project) -> CoreResult<Self> {
        project.validate()?;
        let mut project = project.clone();
        let mut indices = std::collections::HashMap::new();
        indices.insert(
            None,
            PointerIndex::new(std::mem::take(&mut project.pointer_events)),
        );
        for source in &mut project.sources {
            indices.insert(
                Some(source.id.clone()),
                PointerIndex::new(std::mem::take(&mut source.pointer_events)),
            );
        }
        Ok(Self { project, indices })
    }
    pub fn sample(&self, time: f64) -> Option<FrameScene> {
        let mut scene = self.project.scene_at(time)?;
        let index = self.indices.get(&scene.source_id)?;
        index.apply(&self.project, &mut scene, time);
        Some(scene)
    }
}
impl PointerIndex {
    fn new(mut events: Vec<PointerEvent>) -> Self {
        events.sort_by(|a, b| a.time.total_cmp(&b.time));
        let clicks = events
            .iter()
            .enumerate()
            .filter(|(_, e)| e.kind.ends_with("Click"))
            .map(|(i, _)| i)
            .collect();
        let activity = activity_times(&events);
        Self {
            events,
            clicks,
            activity,
        }
    }
    fn apply(&self, project: &Project, scene: &mut FrameScene, time: f64) {
        let t = scene.source_time - project.cursor.time_offset;
        let index = self.events.partition_point(|e| e.time <= t);
        let before = index.checked_sub(1).and_then(|i| self.events.get(i));
        let hidden = before.is_some_and(|e| e.kind == "hidden");
        let cursor = &project.cursor;
        let click_index = self.clicks.partition_point(|&i| self.events[i].time <= t);
        let click = click_index
            .checked_sub(1)
            .map(|i| &self.events[self.clicks[i]]);
        scene.pointer = before.map(|e| {
            let (mut x, mut y) = (e.x, e.y);
            if cursor.smoothing {
                if let Some(next) = self.events.get(index) {
                    let gap = next.time - e.time;
                    if gap <= 0.12 || (gap <= 0.5 && (next.x - e.x).hypot(next.y - e.y) <= 0.03) {
                        let p = (t - e.time) / gap;
                        x += (next.x - x) * p;
                        y += (next.y - y) * p;
                    }
                }
            }
            let clicking = click.is_some_and(|e| t - e.time <= 0.18);
            PointerSample {
                x,
                y,
                clicking,
                click_progress: if clicking {
                    (t - click.unwrap().time) / 0.18
                } else {
                    0.0
                },
            }
        });
        let activity_index = self.activity.partition_point(|&time| time <= t);
        let last = activity_index.checked_sub(1).map(|i| self.activity[i]);
        scene.effects.cursor_opacity = if hidden {
            0.0
        } else {
            cursor_opacity(cursor, last, t)
        };
        let progress = click
            .filter(|e| t - e.time < 0.35)
            .map(|e| (t - e.time) / 0.35)
            .unwrap_or(1.0);
        scene.effects.click_radius = cursor.size * (0.5 + progress);
        scene.effects.click_opacity = if cursor.click_effect && !hidden {
            1.0 - progress
        } else {
            0.0
        };
        let focus_pointer = if index > 0 {
            pointer_sample(
                &self.events[index - 1..(index + 1).min(self.events.len())],
                t,
            )
            .map(|p| (p.x, p.y))
        } else {
            None
        };
        if let Some((segment, _)) = project.segment_at(time) {
            if let Some(pointer) = scene.pointer.as_mut() {
                if let Ok(point) = project.segment_source_point(segment, pointer.x, pointer.y) {
                    (pointer.x, pointer.y) = point;
                }
            }
            scene.effects.focus = project.focus_at_with_pointer(
                time,
                focus_pointer.and_then(|(x, y)| project.segment_source_point(segment, x, y).ok()),
            );
        }
    }
}
pub(crate) fn activity_times(events: &[PointerEvent]) -> Vec<f64> {
    let mut ordered: Vec<_> = events.iter().collect();
    ordered.sort_by(|a, b| a.time.total_cmp(&b.time));
    let mut previous: Option<&PointerEvent> = None;
    let mut times = vec![];
    for event in ordered {
        if previous.is_none_or(|p| {
            p.x != event.x || p.y != event.y || (p.kind == "hidden" && event.kind != "hidden")
        }) || event.kind.ends_with("Click")
        {
            times.push(event.time);
        }
        previous = Some(event);
    }
    times
}
pub(crate) fn cursor_opacity(cursor: &CursorStyle, last: Option<f64>, time: f64) -> f64 {
    match last {
        Some(last) if cursor.visible => {
            if cursor.hide_when_idle {
                1.0 - smoothstep((time - last - cursor.idle_delay) / 0.2)
            } else {
                1.0
            }
        }
        _ => 0.0,
    }
}
