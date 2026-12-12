// The automatic camera inside automatic zooms. Mirrors ZoomTrack in
// dogsc-core/src/autozoom.rs; tests/scene-parity.mjs compares the two.
import { defaults, videoDuration, type MotionSettings, type Project } from "./model";
import {mediaPoint} from "./mediaGeometry";
import { resolveSource, sourcePoint } from "./projectSources";
import { CursorTrack, type PointerEvaluation } from "./pointer";
import {
  ADJACENCY,
  activeZoom,
  makeViewport,
  motionOf,
  resolveZooms,
  sampleZoom,
  type ZoomClip,
  type ZoomSample,
  type ZoomViewport,
} from "./motion";

const ENDPOINT = 1 / 10_000;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export interface OutputPointerEvent { time: number; x: number; y: number; click: boolean; hidden: boolean; seed: boolean }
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
/** Each clip's pointer on the output clock, seeded at cuts. */
export function outputPointerSegments(project: Project): OutputPointerSegment[] {
  const result: OutputPointerSegment[] = [];
  let output = 0;
  let previous: { id: string | null | undefined; end: number } | null = null;
  const shift = { ...defaults.cursor, ...project.cursor }.timeOffset;
  for (const segment of project.segments) {
    const gap = (segment.start ?? 0) > output + 1e-9;
    output = Math.max(output, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
    const start = output, end = output + duration;
    output = end;
    const sourceEnd = segment.sourceStart + (segment.freeze ? 0 : segment.sourceDuration);
    const afterDiscontinuity = gap || (previous === null
      ? Math.abs(segment.sourceStart) > ENDPOINT
      : (previous.id ?? null) !== (segment.sourceId ?? null) || Math.abs(segment.sourceStart - previous.end) > ENDPOINT);
    previous = { id: segment.sourceId, end: sourceEnd };
    if (segment.freeze) {
      result.push({ start, end, afterDiscontinuity, events: [] });
      continue;
    }
    let source;
    try {
      source = resolveSource(project, segment);
    } catch {
      continue;
    }
    const map = (x:number,y:number,local=0) => segment.mediaStyle?mediaPoint(project,segment,local,x,y):sourcePoint(project, source, x, y, segment);
    const ordered = (source.pointerEvents || []).filter((e) => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
    const lower = lowerBound(ordered, (e) => e.time + shift < segment.sourceStart);
    const upper = lowerBound(ordered, (e) => e.time + shift < sourceEnd);
    const events: OutputPointerEvent[] = [];
    const exact = lower < ordered.length && Math.abs(ordered[lower].time + shift - segment.sourceStart) < 0.000001;
    if (!exact && lower > 0) {
      const seed = ordered[lower - 1], p = map(seed.x, seed.y);
      events.push({ time: start, x: p.x, y: p.y, click: false, hidden: seed.kind === "hidden", seed: true });
    }
    for (const e of ordered.slice(lower, Math.max(upper, lower))) {
      const p = map(e.x,e.y,(e.time+shift-segment.sourceStart)/segment.playbackRate);
      events.push({
        time: start + (e.time + shift - segment.sourceStart) / segment.playbackRate,
        x: p.x,
        y: p.y,
        click: e.kind === "leftClick" || e.kind === "rightClick",
        hidden: e.kind === "hidden",
        seed: false,
      });
    }
    result.push({ start, end, afterDiscontinuity, events });
  }
  return result;
}

/** Screen groups can use dwell without clicks; single screens still need clicks. */
export function hasAutoZoomActivity(project: Project, selectedIds?: readonly string[]): boolean {
  const crop = { x: 0, y: 0, width: 1, height: 1, ...project.canvas.crop };
  return project.segments.some(segment => {
    if (segment.freeze || (selectedIds && !selectedIds.includes(segment.id))) return false;
    let source;
    try { source = resolveSource(project, segment); } catch { return false; }
    const multi = (source.screens?.length ?? 0) > 1;
    const shift = { ...defaults.cursor, ...project.cursor }.timeOffset;
    const usable = (event: SourceEvent) => {
      if (event.kind === "hidden") return false;
      if (!multi && event.kind !== "leftClick" && event.kind !== "rightClick") return false;
      const point = segment.mediaStyle?mediaPoint(project,segment,Math.max(0,(event.time+shift-segment.sourceStart)/segment.playbackRate),event.x,event.y):sourcePoint(project,source,event.x,event.y,segment);
      if (point.x < crop.x || point.x > crop.x + crop.width || point.y < crop.y || point.y > crop.y + crop.height) return false;
      return !multi || source.screens!.some(s => event.x * source.width >= s.x && event.x * source.width < s.x + s.w
        && event.y * source.height >= s.y && event.y * source.height < s.y + s.h);
    };
    type SourceEvent = (typeof source.pointerEvents)[number];
    const recorded = source.pointerEvents || [];
    if (recorded.some(event => event.time + shift >= segment.sourceStart
      && event.time + shift < segment.sourceStart + segment.sourceDuration && usable(event))) return true;
    // A stationary cursor carried into a trimmed clip can still establish dwell.
    let seed: SourceEvent | undefined;
    for (const event of recorded) {
      if (event.time + shift <= segment.sourceStart && (!seed || event.time >= seed.time)) seed = event;
    }
    return multi && !!seed && usable(seed);
  });
}

/** Inspect the explicit video selection, including return tails when warning
 * about existing zooms. Never infer video selection from selected effects. */
export function prepareAutoZoom(project: Project | null, segmentIds: readonly string[]) {
  const ids = [...new Set(segmentIds)];
  if (!project || !ids.length || ids.some(id => !project.segments.some(s => s.id === id)))
    return { status: "selectVideo" as const };
  if (!hasAutoZoomActivity(project, ids)) return { status: "noActivity" as const };
  let offset = 0;
  const ranges = project.segments.flatMap(segment => {
    offset = Math.max(offset, segment.start ?? 0);
    const start = offset;
    offset += segment.sourceDuration / segment.playbackRate;
    return ids.includes(segment.id) ? [{start,end:offset}] : [];
  });
  const resolved = resolveZooms(project.zooms, videoDuration(project));
  const zoomCount = project.zooms.filter((zoom,index) => {
    const clip = resolved.find(c => c.index === index);
    const end = Math.max(zoom.start + zoom.duration + (zoom.exitDuration ?? 0), clip ? clip.end + clip.exit : 0);
    return ranges.some(r => zoom.start < r.end && end > r.start);
  }).length;
  return { status: "ready" as const, segmentIds: ids, zoomCount };
}

export class ZoomTrack {
  readonly clips: ZoomClip[];
  private readonly segments: OutputPointerSegment[];
  private readonly motion: MotionSettings;
  private readonly crop: [number, number, number, number];
  private cursorTrack?: CursorTrack;

  constructor(project: Project) {
    this.clips = resolveZooms(project.zooms, videoDuration(project));
    this.segments = this.clips.some((c) => c.automatic) ? outputPointerSegments(project) : [];
    this.motion = motionOf(project);
    const c = { x: 0, y: 0, width: 1, height: 1, ...project.canvas.crop };
    this.crop = [c.x, c.y, c.width, c.height];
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
  /** Generated regions use their editable focus, independent of pointer movement. */
  cameraFocus(index: number, _at: number): [number, number] | null {
    const clip = this.clips[index];
    return clip.automatic ? [clamp(clip.focus[0], 0, 1), clamp(clip.focus[1], 0, 1)] : null;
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
