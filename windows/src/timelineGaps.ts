import { shiftTracks, pruneLinks, splitLinks } from "./clipLinks";
import { EFFECT_KINDS, type EffectSelection } from "./effectSelection";
import { isTrackLocked } from "./trackLayout";
import { placeMarker, uid, clipRanges, type Project, type Segment } from "./model";

export function gaps(p: Project) {
  return clipRanges(p.segments)
    .filter((r) => r.start > r.previous + 1e-9)
    .map((r) => ({ id: r.segment.id, start: r.previous, end: r.start }));
}

// Close intervals on the original clock, once, even for non-adjacent selections.
function collapse(p: Project, cuts: { start: number; end: number }[]) {
  const map = (t: number) =>
    Math.max(0, t - cuts.reduce((n, c) => n + Math.max(0, Math.min(t, c.end) - c.start), 0));
  for (const s of p.segments) s.start = map(s.start!);
  for (const m of p.markers) if (m.outputTime != null) placeMarker(m, map(m.outputTime));
  // Collapse each output clock once. Keep authored lengths, including graphics
  // and privacy covers crossing a cut. Missing owners are reported separately.
  for (const kind of EFFECT_KINDS) {
    if (isTrackLocked(p, kind)) continue;
    for (const item of p[kind] ?? []) item.start = map(item.start);
  }
}

export function closeGap(p: Project, id: string) {
  if (isTrackLocked(p, "video")) return;
  const gap = gaps(p).find((g) => g.id === id);
  if (!gap) return;
  for (const r of clipRanges(p.segments)) r.segment.start = r.start;
  collapse(p, [gap]);
  pruneLinks(p);
}

export function deleteClips(p: Project, ids: readonly string[], ripple: boolean) {
  if (isTrackLocked(p, "video")) return;
  const ranges = clipRanges(p.segments),
    cuts = ranges.filter((r) => ids.includes(r.segment.id));
  if (!cuts.length) return;
  p.segments = ranges
    .filter((r) => !ids.includes(r.segment.id))
    .map((r) => ({ ...r.segment, start: r.start }));
  pruneLinks(p);
  if (ripple) {
    collapse(p, cuts);
    pruneLinks(p);
  }
}

// Place selected clips together, retaining spacing. Push collisions right,
// consuming existing gaps before moving any more clips.
export function planMove(
  segments: readonly Segment[],
  ids: readonly string[],
  requested: number,
  tolerance = 0,
) {
  const ranges = clipRanges(segments),
    moving = ranges.filter((r) => ids.includes(r.segment.id));
  if (!moving.length) return ranges;
  const fixed = ranges.filter((r) => !ids.includes(r.segment.id));
  const origin = moving[0].start,
    span = moving[moving.length - 1].end - origin;
  let at = Math.max(0, requested),
    best = tolerance + 1e-9;
  for (const edge of [0, ...fixed.flatMap((r) => [r.start, r.end])]) {
    for (const target of [edge, edge - span]) {
      const distance = Math.abs(target - requested);
      if (target >= 0 && distance < best) {
        at = target;
        best = distance;
      }
    }
  }
  const moved = moving.map((r) => ({ ...r, start: at + (r.start - origin), end: at + (r.end - origin) }));
  // Stable ties put the dropped clip first. Unselected clips between two
  // selected clips keep their place unless the move actually reaches them.
  let clock = 0;
  return [...moved, ...fixed]
    .sort((a, b) => a.start - b.start)
    .map((r) => {
      const previous = clock,
        start = Math.max(previous, r.start);
      clock = start + r.segment.sourceDuration / r.segment.playbackRate;
      return { ...r, previous, start, end: clock };
    });
}

export function moveVideoSelection(
  p: Project,
  ids: readonly string[],
  at: number,
  effects: readonly EffectSelection[],
  tolerance = 0,
) {
  const old = clipRanges(p.segments),
    moving = old.filter((r) => ids.includes(r.segment.id));
  if (!moving.length) return;
  const plan = planMove(p.segments, ids, at, tolerance);
  const starts = new Map(old.map((r) => [r.segment.id, r.start]));
  const delta = Object.fromEntries(plan.map((r) => [r.segment.id, r.start - starts.get(r.segment.id)!]));
  shiftTracks(p, delta, effects, delta[moving[0].segment.id]);
  p.segments = plan.map((r) => ({ ...r.segment, start: r.start }));
}
export function moveClips(p: Project, ids: readonly string[], at: number, tolerance = 0) {
  moveVideoSelection(p, ids, at, [], tolerance);
}

// Insert a block with starts relative to zero. Ordinary insertion consumes gaps
// one by one. Ripple insertion preserves gaps and moves every later lane once.
export function insertBlock(
  p: Project,
  block: Segment[],
  requested: number,
  ripple: boolean,
  additions: EffectSelection[] = [],
  oldOrigin = 0,
  existingMarkerCount = p.markers.length,
) {
  const incoming = clipRanges(block);
  if (!incoming.length) return requested;
  const ranges = clipRanges(p.segments),
    frame = 1 / Math.max(1, p.fps);
  let at = Math.max(0, requested);
  for (const r of ranges)
    if (at > r.start && at < r.end) {
      if (at - r.start < frame - 1e-9) at = r.start;
      else if (r.end - at < frame - 1e-9) at = r.end;
      break;
    }
  const span = incoming[incoming.length - 1].end;
  const before: Segment[] = [],
    after: Segment[] = [],
    delta: Record<string, number> = {};
  let clock = at + span;
  for (const r of ranges) {
    if (r.end <= at + 1e-9) {
      before.push(r.segment);
      continue;
    }
    let s = r.segment,
      start = r.start;
    if (start < at - 1e-9) {
      const cut = (at - start) * s.playbackRate;
      before.push({ ...s, sourceDuration: cut });
      const right = uid();
      splitLinks(p, s.id, right, at);
      s = { ...s, id: right, sourceStart: s.freeze ? s.sourceStart : s.sourceStart + cut, sourceDuration: s.sourceDuration - cut };
      start = at;
    }
    const next = ripple ? start + span : Math.max(clock, start);
    delta[s.id] = next - start;
    after.push({ ...s, start: next });
    clock = next + s.sourceDuration / s.playbackRate;
  }
  p.segments = [...before, ...incoming.map((r) => ({ ...r.segment, start: at + r.start })), ...after];
  p.markers.forEach((m, i) => {
    if (m.outputTime == null) return;
    if (i >= existingMarkerCount) placeMarker(m, m.outputTime + at - oldOrigin);
    else if (ripple && m.outputTime >= at - 1e-9) placeMarker(m, m.outputTime + span);
  });
  shiftTracks(p, delta, additions, at - oldOrigin, ripple ? { at, amount: span } : undefined);
  return at;
}
