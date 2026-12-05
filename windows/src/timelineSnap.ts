import { rulerTicks } from "./timelineGeometry";
import { clipRanges, totalDuration, type Project } from "./model";
import { recordingMarkerRows } from "./timelineAssistModel";
import { DEFAULT_TRACK_ORDER } from "./trackLayout";
import type { EffectSelection } from "./effectSelection";

/** One output-clock set shared by dragging and pasting, including disabled tracks. */
export function timelineSnapPoints(
  project: Project,
  excluded: readonly EffectSelection[] = [],
  moving: readonly string[] = [],
) {
  const points = excluded.length || moving.length ? [0] : [0, totalDuration(project)];
  for (const { segment, start, end } of clipRanges(project.segments)) {
    if (!moving.includes(segment.id)) points.push(start, end);
  }
  for (const kind of DEFAULT_TRACK_ORDER)
    for (const item of project[kind] || []) {
      if (!excluded.some((value) => value.kind === kind && value.id === item.id))
        points.push(item.start, item.start + item.duration);
    }
  for (const row of recordingMarkerRows(project))
    if (!moving.includes(row.segmentId)) points.push(row.outputTime);
  return [...new Set(points.filter(Number.isFinite))];
}

export function effectEdges(project: Project, items: readonly EffectSelection[]) {
  return items.flatMap(({ kind, id }) => {
    const item = project[kind]?.find((x) => x.id === id);
    return item ? [item.start, item.start + item.duration] : [];
  });
}

export function dragTargets(
  project: Project,
  playhead: number,
  pps: number,
  excluded: readonly EffectSelection[] = [],
  moving: readonly string[] = [],
) {
  return {
    playhead,
    pps,
    points: timelineSnapPoints(project, excluded, moving),
    tick: rulerTicks(200 / pps, pps)[1].time,
  };
}
export type DragTargets = ReturnType<typeof dragTargets>;

// All selected edges move by one delta. Prefer the stationary playhead, then
// authored boundaries, then a nearby labelled ruler tick.
export function snapEdges(value: number, offsets: readonly number[], targets?: DragTargets) {
  const free = { value, guide: null as number | null };
  if (!targets) return free;
  const { playhead, pps, points, tick } = targets;
  function nearest(candidates: (edge: number) => readonly number[], pixels: number) {
    let best = pixels / pps + 1e-9,
      result = free;
    for (const offset of offsets) {
      const edge = value + offset;
      for (const point of candidates(edge)) {
        const distance = Math.abs(point - edge);
        if (distance >= best || point - offset < -1e-9) continue;
        best = distance;
        result = { value: Math.max(0, point - offset), guide: point };
      }
    }
    return result;
  }
  const head = nearest(() => [playhead], 8);
  if (head.guide !== null) return head;
  const clip = nearest(() => points, 8);
  return clip.guide !== null ? clip : nearest((edge) => [Math.round(edge / tick) * tick], 4);
}
