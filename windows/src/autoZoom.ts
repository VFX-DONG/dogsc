// The automatic camera inside automatic zooms. Mirrors ZoomTrack in
// dogsc-core/src/autozoom.rs; tests/scene-parity.mjs compares the two.
import { defaults, totalDuration, type MotionSettings, type Project } from "./model";
import { resolveSource, sourcePoint } from "./projectSources";
import { CursorTrack, type PointerEvaluation } from "./pointer";
import {
  ADJACENCY,
  activeZoom,
  makeViewport,
  mix,
  motionOf,
  resolveZooms,
  sampleZoom,
  type ZoomClip,
  type ZoomSample,
  type ZoomViewport,
} from "./motion";

const ENDPOINT = 1 / 10_000;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export interface OutputPointerEvent { time: number; x: number; y: number; click: boolean; seed: boolean }
export interface OutputPointerSegment { start: number; end: number; afterDiscontinuity: boolean; events: OutputPointerEvent[] }

const lowerBound = <T>(items: T[], before: (item: T) => boolean) => {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before(items[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
function between(segment: OutputPointerSegment, start: number, end: number): OutputPointerEvent[] {
  if (!(Number.isFinite(start) && Number.isFinite(end) && end >= start)) return [];
  const lower = lowerBound(segment.events, (e) => e.time < start);
  const upper = lowerBound(segment.events, (e) => e.time <= end);
  return segment.events.slice(lower, Math.max(upper, lower));
}

/** Each clip's pointer on the output clock, seeded at cuts. */
export function outputPointerSegments(project: Project): OutputPointerSegment[] {
  const result: OutputPointerSegment[] = [];
  let output = 0;
  let previous: { id: string | null | undefined; end: number } | null = null;
  const shift = { ...defaults.cursor, ...project.cursor }.timeOffset;
  for (const segment of project.segments) {
    const duration = segment.sourceDuration / segment.playbackRate;
    const start = output, end = output + duration;
    output = end;
    const sourceEnd = segment.sourceStart + segment.sourceDuration;
    const afterDiscontinuity = previous === null
      ? Math.abs(segment.sourceStart) > ENDPOINT
      : (previous.id ?? null) !== (segment.sourceId ?? null) || Math.abs(segment.sourceStart - previous.end) > ENDPOINT;
    previous = { id: segment.sourceId, end: sourceEnd };
    let source;
    try {
      source = resolveSource(project, segment);
    } catch {
      continue;
    }
    const map = (x: number, y: number) => sourcePoint(project, source, x, y, segment);
    const ordered = (source.pointerEvents || []).filter((e) => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
    const lower = lowerBound(ordered, (e) => e.time + shift < segment.sourceStart);
    const upper = lowerBound(ordered, (e) => e.time + shift < sourceEnd);
    const events: OutputPointerEvent[] = [];
    const exact = lower < ordered.length && Math.abs(ordered[lower].time + shift - segment.sourceStart) < 0.000001;
    if (!exact && lower > 0) {
      const seed = ordered[lower - 1], p = map(seed.x, seed.y);
      events.push({ time: start, x: p.x, y: p.y, click: false, seed: true });
    }
    for (const e of ordered.slice(lower, Math.max(upper, lower))) {
      const p = map(e.x, e.y);
      events.push({
        time: start + (e.time + shift - segment.sourceStart) / segment.playbackRate,
        x: p.x,
        y: p.y,
        click: e.kind === "leftClick" || e.kind === "rightClick",
        seed: false,
      });
    }
    result.push({ start, end, afterDiscontinuity, events });
  }
  return result;
}

function interpolated(events: OutputPointerEvent[], time: number): [number, number] | null {
  if (!events.length) return null;
  const first = events[0], last = events[events.length - 1];
  if (time <= first.time) return [first.x, first.y];
  if (time >= last.time) return [last.x, last.y];
  const upper = Math.min(lowerBound(events, (e) => e.time <= time), events.length - 1);
  const lower = Math.max(upper - 1, 0);
  const a = events[lower], b = events[upper];
  const progress = clamp((time - a.time) / Math.max(b.time - a.time, Number.MIN_VALUE), 0, 1);
  return [mix(a.x, b.x, progress), mix(a.y, b.y, progress)];
}

type Path = Array<[number, [number, number]]>;

export class ZoomTrack {
  readonly clips: ZoomClip[];
  private readonly segments: OutputPointerSegment[];
  private readonly paths: Array<Path | null>;
  private readonly motion: MotionSettings;
  private readonly crop: [number, number, number, number];
  private cursorTrack?: CursorTrack;

  constructor(project: Project) {
    this.clips = resolveZooms(project.zooms, totalDuration(project));
    this.segments = this.clips.some((c) => c.automatic) ? outputPointerSegments(project) : [];
    this.motion = motionOf(project);
    const c = { x: 0, y: 0, width: 1, height: 1, ...project.canvas.crop };
    this.crop = [c.x, c.y, c.width, c.height];
    this.paths = this.clips.map((clip) => this.cameraPath(clip));
  }
  private segmentIndex(time: number): number | null {
    if (!Number.isFinite(time) || time < 0) return null;
    const index = lowerBound(this.segments, (s) => s.end <= time);
    return index < this.segments.length && time >= this.segments[index].start ? index : null;
  }
  /** The cursor of `project` (the project these zooms were made for) at `time`. */
  cursorAt(project: Project, time: number): PointerEvaluation {
    this.cursorTrack ??= new CursorTrack(project);
    const active = activeZoom(this.clips, time);
    const clip = active === null ? null : this.clips[active];
    // A fresh automatic zoom already frames the new clip's pointer: no bridge.
    return this.cursorTrack.evaluate(time, (start) => !!clip && this.entryStartsAfterCut(clip) && Math.abs(clip.start - start) <= ENDPOINT);
  }
  entryStartsAfterCut(clip: ZoomClip): boolean {
    if (!clip.automatic) return false;
    const i = this.segmentIndex(clip.start);
    return i !== null && this.segments[i].afterDiscontinuity && Math.abs(this.segments[i].start - clip.start) <= ENDPOINT;
  }
  private eventsBetween(start: number, end: number) {
    return this.segments.flatMap((s) => between(s, start, end));
  }
  private entryFocus(clip: ZoomClip, fallback: [number, number]): [number, number] {
    if (!(clip.enterOffset <= ENDPOINT || this.entryStartsAfterCut(clip))) return fallback;
    const index = this.segmentIndex(clip.start);
    if (index === null) return fallback;
    const segment = this.segments[index];
    const entryEnd = Math.min(clip.start + Math.min(Math.max(clip.enter, 0), Math.max(clip.end - clip.start, 0)), segment.end);
    const click = between(segment, clip.start, entryEnd).find((e) => e.time < segment.end && e.click);
    const focus: [number, number] | null = click ? [click.x, click.y] : interpolated(segment.events, clip.start);
    return focus ? [clamp(focus[0], 0, 1), clamp(focus[1], 0, 1)] : fallback;
  }
  private cameraPath(clip: ZoomClip): Path | null {
    if (!clip.automatic || clip.end <= clip.start) return null;
    const base = this.entryFocus(clip, [clamp(clip.focus[0], 0, 1), clamp(clip.focus[1], 0, 1)]);
    const interval = 1 / 120;
    const visibleHalf = 1 / (2 * Math.max(clip.scale, 1));
    const restHalf = Math.max(visibleHalf - 2 * visibleHalf * 0.22, 0.01);
    const followStart = Math.min(clip.start + Math.min(Math.max(clip.enter, 0), Math.max(clip.end - clip.start, 0)), clip.end);
    const mass = Math.max(this.motion.screenSpringMass, 0.01), stiffness = Math.max(this.motion.screenSpringStiffness, 0.01), damping = Math.max(this.motion.screenSpringDamping, 0.01);
    let position: [number, number] = [base[0], base[1]];
    const target: [number, number] = [base[0], base[1]];
    let vx = 0, vy = 0;
    const events = this.eventsBetween(clip.start, clip.end);
    let time = clip.start;
    const path: Path = [[time, position]];
    while (time < clip.end) {
      const next = Math.min(time + interval, clip.end);
      if (next >= followStart) {
        const cursor = interpolated(events, next);
        if (cursor) {
          if (cursor[0] < target[0] - restHalf || cursor[0] > target[0] + restHalf) target[0] = cursor[0];
          if (cursor[1] < target[1] - restHalf || cursor[1] > target[1] + restHalf) target[1] = cursor[1];
          target[0] = clamp(target[0], 0, 1);
          target[1] = clamp(target[1], 0, 1);
        }
      }
      const dt = Math.max(next - time, 0);
      const ax = (stiffness * (target[0] - position[0]) - damping * vx) / mass;
      const ay = (stiffness * (target[1] - position[1]) - damping * vy) / mass;
      vx += ax * dt;
      vy += ay * dt;
      position = [clamp(position[0] + vx * dt, 0, 1), clamp(position[1] + vy * dt, 0, 1)];
      time = next;
      path.push([time, position]);
    }
    return path;
  }
  cameraFocus(index: number, at: number): [number, number] | null {
    const clip = this.clips[index], path = this.paths[index];
    if (!path || !path.length) return null;
    const time = clamp(at, clip.start, clip.end);
    const first = path[0], last = path[path.length - 1];
    if (time <= first[0]) return first[1];
    if (time >= last[0]) return last[1];
    const upper = Math.min(lowerBound(path, (p) => p[0] <= time), path.length - 1);
    const lower = Math.max(upper - 1, 0);
    const a = path[lower], b = path[upper];
    const progress = clamp((time - a[0]) / Math.max(b[0] - a[0], Number.MIN_VALUE), 0, 1);
    return [mix(a[1][0], b[1][0], progress), mix(a[1][1], b[1][1], progress)];
  }
  sample(time: number): ZoomSample {
    const index = activeZoom(this.clips, time);
    if (index === null) return sampleZoom([], time, this.motion);
    const clip = this.clips[index];
    const automatic = this.cameraFocus(index, time);
    let inherited: [number, number] | null = null;
    if (index > 0 && Math.abs(this.clips[index - 1].end - clip.start) <= ADJACENCY && this.clips[index - 1].automatic)
      inherited = this.cameraFocus(index - 1, this.clips[index - 1].end);
    return sampleZoom(this.clips, time, this.motion, automatic, inherited, this.entryStartsAfterCut(clip));
  }
  viewport(time: number, covering: [number, number, number, number] | null = [0, 0, 1, 1]): { sample: ZoomSample; viewport: ZoomViewport } {
    const sample = this.sample(time);
    return { sample, viewport: makeViewport(sample, this.crop, covering) };
  }
}
