// The cursor on the output clock. Mirrors dogsc-core/src/pointer.rs;
// tests/scene-parity.mjs compares the two.
import { defaults, type CursorStyle, type Project } from "./model";
import { motionOf } from "./motion";
import {mediaPoint} from "./mediaGeometry";
import { resolveSource, sourcePoint } from "./projectSources";

const CONTINUOUS_GAP = 0.12, SLOW_GAP = 0.5, SLOW_DISTANCE = 0.03;
const ANCHOR_LEAD = 0.18, ANCHOR_TRAIL = 0.18, BRIDGE = 0.28, ENDPOINT = 1 / 10_000;
const SPRING_STEP = 1 / 240;
const MIN_POSITIVE = Number.MIN_VALUE;

/** How the cursor follows the recorded pointer (`step`: no smoothing). */
export type CursorMotion = "smooth" | "medium" | "rapid" | "linear" | "step";
export function cursorMotionOf(project: Project): CursorMotion {
  const cursor = { ...defaults.cursor, ...project.cursor };
  if (!cursor.smoothing) return "step";
  switch (motionOf(project).cursor) {
    case "medium": return "medium";
    case "rapid": return "rapid";
    case "none": return "linear";
    default: return "smooth";
  }
}
const TILT: Partial<Record<CursorMotion, [number, number, number, number]>> = {
  smooth: [0.08, 9, 0.38, 0.18],
  medium: [0.065, 8, 0.24, 0.22],
  rapid: [0.05, 7, 0.12, 0.28],
};
/** How long a click effect lasts. */
export function clickDuration(style: string) {
  return style === "glow" ? 0.32 : style === "pulse" ? 0.38 : style === "burst" ? 0.22 : 0.36;
}

export interface TrackEvent { time: number; x: number; y: number; click: boolean; hidden: boolean; asset: string | null }
export interface CursorPoint { x: number; y: number; click: number | null; rotation: number; asset: string | null }
export interface PointerEvaluation { position: [number, number] | null; cursor: CursorPoint | null }
type RawEvent = NonNullable<Project["pointerEvents"]>[number];
const trackEvent = (e: RawEvent, time: number): TrackEvent => ({
  time, x: e.x, y: e.y,
  click: e.kind === "leftClick" || e.kind === "rightClick",
  hidden: e.kind === "hidden",
  asset: typeof (e as Record<string, unknown>).cursorAssetID === "string" ? (e as Record<string, unknown>).cursorAssetID as string : null,
});

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const smootherStep = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
function continuous(a: TrackEvent, b: TrackEvent) {
  const d = b.time - a.time;
  if (d <= 0) return false;
  if (d <= CONTINUOUS_GAP) return true;
  if (d > SLOW_GAP) return false;
  const dx = b.x - a.x, dy = b.y - a.y;
  return dx * dx + dy * dy <= SLOW_DISTANCE * SLOW_DISTANCE;
}
/** First index whose `pred` is false (the slice is partitioned by it). */
function partition<T>(list: T[], pred: (item: T) => boolean) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pred(list[mid])) lo = mid + 1; else hi = mid;
  }
  return lo;
}

interface SpringSettings { mass: number; stiffness: number; damping: number }
type Sample = [number, number, number];

/** One retained clip's pointer. */
export class PointerTrack {
  readonly events: TrackEvent[];
  private readonly clicks: number[];
  private readonly spring: Sample[];
  constructor(events: TrackEvent[], private readonly motion: CursorMotion, settings: SpringSettings) {
    this.events = events.filter((e) => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
    this.clicks = this.events.flatMap((e, i) => (e.click ? [i] : []));
    this.spring = motion === "smooth" ? this.anchored(this.springPath(settings)) : [];
  }
  private upper(time: number) {
    return partition(this.events, (e) => e.time <= time);
  }
  private springPath(settings: SpringSettings): Sample[] {
    const first = this.events[0], last = this.events[this.events.length - 1];
    if (!first) return [];
    const mass = Math.max(settings.mass, 0.01), stiffness = Math.max(settings.stiffness, 0.01), damping = Math.max(settings.damping, 0.01);
    const settle = Math.max(0.65, 6 * Math.sqrt(mass / stiffness));
    const endTime = Math.max(last.time, first.time) + settle;
    const jitter = 0.00035 * 0.00035;
    let x = first.x, y = first.y, vx = 0, vy = 0;
    let stable: [number, number] = [first.x, first.y];
    let index = 1, time = first.time;
    const result: Sample[] = [[time, x, y]];
    while (time < endTime) {
      const next = Math.min(time + SPRING_STEP, endTime);
      while (index < this.events.length && this.events[index].time <= next) index++;
      const lower = this.events[Math.max(index - 1, 0)];
      const upper = this.events[index];
      let target: [number, number];
      if (upper && continuous(lower, upper)) {
        const p = clamp((next - lower.time) / Math.max(upper.time - lower.time, MIN_POSITIVE), 0, 1);
        target = [lower.x + (upper.x - lower.x) * p, lower.y + (upper.y - lower.y) * p];
      } else target = upper ? [lower.x, lower.y] : [last.x, last.y];
      const dx = target[0] - stable[0], dy = target[1] - stable[1];
      if (dx * dx + dy * dy >= jitter) stable = target;
      const dt = Math.max(next - time, 0);
      vx += ((stiffness * (stable[0] - x) - damping * vx) / mass) * dt;
      vy += ((stiffness * (stable[1] - y) - damping * vy) / mass) * dt;
      x = clamp(x + vx * dt, 0, 1);
      y = clamp(y + vy * dt, 0, 1);
      time = next;
      result.push([time, x, y]);
    }
    return result;
  }
  private anchored(base: Sample[]): Sample[] {
    if (base.length < 2 || !this.clicks.length) return base;
    const eps = 0.0000001;
    const samples: Sample[] = [];
    let b = 0;
    const firstTime = base[0][0], lastTime = base[base.length - 1][0];
    for (const c of this.clicks) {
      const click = this.events[c];
      if (click.time < firstTime || click.time > lastTime) continue;
      while (b < base.length && base[b][0] < click.time - eps) samples.push(base[b++]);
      if (b < base.length && Math.abs(base[b][0] - click.time) <= eps) {
        if (samples.length === 0 || samples[samples.length - 1][0] !== base[b][0]) samples.push(base[b]);
        b++;
        continue;
      }
      const before = samples[samples.length - 1];
      if (!before || b >= base.length || Math.abs(before[0] - click.time) <= eps) continue;
      const after = base[b];
      const p = clamp((click.time - before[0]) / Math.max(after[0] - before[0], MIN_POSITIVE), 0, 1);
      samples.push([click.time, before[1] + (after[1] - before[1]) * p, before[2] + (after[2] - before[2]) * p]);
    }
    for (; b < base.length; b++) samples.push(base[b]);
    const clicks = this.clicks.map((i) => this.events[i]);
    clicks.forEach((click, k) => {
      const at = partition(samples, (s) => s[0] < click.time);
      if (at >= samples.length || Math.abs(samples[at][0] - click.time) > eps) return;
      const previous = k > 0 ? (clicks[k - 1].time + click.time) * 0.5 : -Infinity;
      const next = k + 1 < clicks.length ? (click.time + clicks[k + 1].time) * 0.5 : Infinity;
      const start = Math.max(samples[0][0], Math.max(click.time - ANCHOR_LEAD, previous));
      const end = Math.min(samples[samples.length - 1][0], Math.min(click.time + ANCHOR_TRAIL, next));
      const cx = click.x - samples[at][1], cy = click.y - samples[at][2];
      const from = partition(samples, (s) => s[0] < start), to = partition(samples, (s) => s[0] <= end);
      for (let i = from; i < to; i++) {
        const s = samples[i];
        let weight: number;
        if (s[0] <= click.time) {
          const d = click.time - start;
          weight = smootherStep(d > 0 ? (s[0] - start) / d : 1);
        } else {
          const d = end - click.time;
          weight = 1 - smootherStep(d > 0 ? (s[0] - click.time) / d : 1);
        }
        samples[i] = [s[0], clamp(s[1] + cx * weight, 0, 1), clamp(s[2] + cy * weight, 0, 1)];
      }
      samples[at] = [click.time, click.x, click.y];
    });
    return samples;
  }
  private springAt(time: number): [number, number] | null {
    const first = this.spring[0];
    if (!first) return null;
    if (time <= first[0]) return [first[1], first[2]];
    const last = this.spring[this.spring.length - 1];
    if (time >= last[0]) return [last[1], last[2]];
    const upper = Math.min(partition(this.spring, (s) => s[0] <= time), this.spring.length - 1);
    const a = this.spring[Math.max(upper - 1, 0)], b = this.spring[upper];
    const p = clamp((time - a[0]) / Math.max(b[0] - a[0], MIN_POSITIVE), 0, 1);
    return [a[1] + (b[1] - a[1]) * p, a[2] + (b[2] - a[2]) * p];
  }
  /** The reconstructed position, none before the first event. */
  location(time: number): [number, number] | null {
    const first = this.events[0];
    if (!first || !(time >= first.time)) return null;
    const upper = this.upper(time);
    const lower = this.events[Math.max(upper - 1, 0)];
    switch (this.motion) {
      case "smooth": return this.springAt(time) ?? [lower.x, lower.y];
      case "step": return [lower.x, lower.y];
      default: {
        const next = this.events[upper];
        return next && next.time > lower.time ? this.interpolated(upper - 1, upper, time) : [lower.x, lower.y];
      }
    }
  }
  private interpolated(lower: number, upper: number, time: number): [number, number] {
    const a = this.events[lower], b = this.events[upper];
    const duration = b.time - a.time;
    if (duration <= 0 || !continuous(a, b)) return [a.x, a.y];
    const p = clamp((time - a.time) / duration, 0, 1);
    if (this.motion === "linear") return [a.x + (b.x - a.x) * p, a.y + (b.y - a.y) * p];
    const scale = this.motion === "medium" ? 0.78 : 1;
    const ta = this.tangent(lower), tb = this.tangent(upper);
    const p2 = p * p, p3 = p * p * p;
    const h00 = 2 * p3 - 3 * p2 + 1, h10 = p3 - 2 * p2 + p, h01 = -2 * p3 + 3 * p2, h11 = p3 - p2;
    const axis = (pa: number, pb: number, ma: number, mb: number) =>
      clamp(h00 * pa + h10 * duration * ma * scale + h01 * pb + h11 * duration * mb * scale, 0, 1);
    return [axis(a.x, b.x, ta[0], tb[0]), axis(a.y, b.y, ta[1], tb[1])];
  }
  private tangent(index: number): [number, number] {
    const current = this.events[index];
    let previous = index - 1;
    while (previous >= 0 && this.events[previous].time >= current.time) previous--;
    let next = index + 1;
    while (next < this.events.length && this.events[next].time <= current.time) next++;
    const secant = (a: TrackEvent, b: TrackEvent): [number, number] => {
      const d = b.time - a.time;
      return d > 0 ? [(b.x - a.x) / d, (b.y - a.y) / d] : [0, 0];
    };
    if (previous >= 0 && next < this.events.length) {
      const p = this.events[previous], n = this.events[next];
      const hp = current.time - p.time, hn = n.time - current.time;
      if (hp <= 0 || hn <= 0) return [0, 0];
      const axis = (pv: number, v: number, nv: number) => {
        const s0 = (v - pv) / hp, s1 = (nv - v) / hn;
        if (!(Number.isFinite(s0) && Number.isFinite(s1)) || s0 * s1 <= 0) return 0;
        const w1 = 2 * hn + hp, w2 = hn + 2 * hp;
        const denominator = w1 / s0 + w2 / s1;
        if (!Number.isFinite(denominator) || Math.abs(denominator) <= MIN_POSITIVE) return 0;
        return (w1 + w2) / denominator;
      };
      return [axis(p.x, current.x, n.x), axis(p.y, current.y, n.y)];
    }
    if (next < this.events.length) return secant(current, this.events[next]);
    if (previous >= 0) return secant(this.events[previous], current);
    return [0, 0];
  }
  private tilt(time: number, current: [number, number], strength: number) {
    const profile = TILT[this.motion];
    if (!profile || !(strength > 0) || !Number.isFinite(strength)) return 0;
    const [window, maximum, weight, span] = profile;
    const s = clamp(strength, 2, 4);
    const previous = this.location(time - window), older = this.location(time - window * 2);
    if (!previous || !older) return 0;
    const vx = ((current[0] - previous[0]) / window) * (1 - weight) + ((previous[0] - older[0]) / window) * weight;
    const vy = ((current[1] - previous[1]) / window) * (1 - weight) + ((previous[1] - older[1]) / window) * weight;
    const speed = Math.hypot(vx, vy);
    const threshold = 0.006 / s;
    if (!Number.isFinite(speed) || speed <= threshold) return 0;
    const torque = clamp((vx - vy) / Math.max(speed, 0.000001) / Math.SQRT2, -1, 1);
    const response = clamp((speed - threshold) / (span / s), 0, 1);
    const smooth = response * response * (3 - 2 * response);
    const last = this.events[Math.max(this.upper(time) - 1, 0)];
    const decay = clamp(1 - Math.max(time - last.time, 0) / 0.18, 0, 1);
    const degrees = maximum * (0.35 + 0.65 * s) * smooth * torque * decay;
    return degrees === 0 ? 0 : degrees;
  }
  private latestClick(start: number, end: number): TrackEvent | null {
    const upper = partition(this.clicks, (i) => this.events[i].time <= end);
    if (upper === 0) return null;
    const click = this.events[this.clicks[upper - 1]];
    return click.time >= start ? click : null;
  }
  evaluate(time: number, style: CursorStyle): PointerEvaluation {
    const position = this.location(time);
    if (!position) return { position: null, cursor: null };
    const lower = this.events[Math.max(this.upper(time) - 1, 0)];
    if (lower.hidden) return { position, cursor: null };
    const duration = clickDuration(style.clickStyle ?? "ripple");
    const latest = style.clickEffect ? this.latestClick(time - duration, time) : null;
    return {
      position,
      cursor: {
        x: position[0], y: position[1],
        click: latest ? clamp(Math.max(time - latest.time, 0) / duration, 0, 1) : null,
        rotation: this.tilt(time, position, style.tilt ?? 0),
        asset: lower.asset,
      },
    };
  }
}

interface CursorSegment { start: number; end: number; frozen: boolean; track: PointerTrack; firstClick: number | null; place: (p: [number, number],time:number) => [number, number] }

/** The project's cursor on the output clock. */
export class CursorTrack {
  private readonly segments: CursorSegment[] = [];
  private readonly activity: number[] = [];
  private readonly style: CursorStyle;
  constructor(project: Project) {
    this.style = { ...defaults.cursor, ...project.cursor };
    const motion = cursorMotionOf(project);
    const m = motionOf(project);
    const spring = { mass: m.cursorSpringMass ?? 2.8, stiffness: m.cursorSpringStiffness ?? 450, damping: m.cursorSpringDamping ?? 66 };
    const shift = this.style.timeOffset;
    let output = 0;
    for (const segment of project.segments) {
      output = Math.max(output, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
      const start = output, end = output + duration;
      output = end;
      let source;
      try {
        source = resolveSource(project, segment);
      } catch {
        continue;
      }
      const place = ([x, y]: [number, number],time:number): [number, number] => {
        const p = segment.mediaStyle ? mediaPoint(project,segment,time-start,x,y) : sourcePoint(project, source, x, y, segment);
        return [p.x, p.y];
      };
      const sourceEnd = segment.sourceStart + segment.sourceDuration;
      const ordered = (source.pointerEvents || []).filter((e) => Number.isFinite(e.time)).sort((a, b) => a.time - b.time);
      // A held sample has a position but consumes no movement or clicks.
      const frozen = !!segment.freeze;
      const lower = partition(ordered, (e) => frozen
        ? e.time + shift <= segment.sourceStart : e.time + shift < segment.sourceStart);
      const upper = frozen ? lower : Math.max(partition(ordered, (e) => e.time + shift < sourceEnd), lower);
      const events: TrackEvent[] = [];
      const exact = lower < ordered.length && Math.abs(ordered[lower].time + shift - segment.sourceStart) < 0.000001;
      if ((frozen || !exact) && lower > 0) events.push({ ...trackEvent(ordered[lower - 1], start), click: false });
      for (const e of ordered.slice(lower, upper))
        events.push(trackEvent(e, start + (e.time + shift - segment.sourceStart) / segment.playbackRate));
      const track = new PointerTrack(events, motion, spring);
      const firstClick = track.events.find((e) => e.time >= start && e.click)?.time ?? null;
      this.segments.push({ start, end, frozen, track, firstClick, place });
    }
    let previous: [number, number, boolean] | null = null;
    let previousEnd: number | null = null;
    for (const segment of this.segments) {
      if (previousEnd !== null && segment.start > previousEnd + ENDPOINT) previous = null;
      for (const e of segment.track.events) {
        if (e.time < segment.start) continue;
        const moved = !previous || Math.abs(previous[0] - e.x) > 0.000001 || Math.abs(previous[1] - e.y) > 0.000001 || (previous[2] && !e.hidden);
        if (moved || e.click) this.activity.push(e.time);
        previous = [e.x, e.y, e.hidden];
      }
      previousEnd = segment.end;
    }
  }
  private segmentIndex(time: number): number | null {
    if (!Number.isFinite(time) || time < 0) return null;
    const index = partition(this.segments, (s) => s.end <= time);
    if (index < this.segments.length) return time >= this.segments[index].start ? index : null;
    const last = this.segments[this.segments.length - 1];
    return last && Math.abs(time - last.end) < 1e-9 ? index - 1 : null;
  }
  /** The pointer and cursor at output `time`, on the project plane. `freshEntry`:
   * whether an automatic zoom starting after a cut begins at this clip. */
  evaluate(time: number, freshEntry: (segmentStart: number) => boolean): PointerEvaluation {
    const index = this.segmentIndex(time);
    if (index === null) return { position: null, cursor: null };
    const segment = this.segments[index];
    const current = segment.track.evaluate(time, this.style);
    if (this.style.hideWhenIdle) {
      const lo = partition(this.activity, (t) => t <= time);
      if (lo > 0 && time - this.activity[lo - 1] > this.style.idleDelay) current.cursor = null;
    }
    const placed = (e: PointerEvaluation, s: CursorSegment): PointerEvaluation => {
      const position = e.position ? s.place(e.position,time) : null;
      if (!e.cursor) return { position, cursor: null };
      const [x, y] = s.place([e.cursor.x,e.cursor.y],time);
      return { position, cursor: { ...e.cursor, x, y } };
    };
    if (index === 0 || segment.frozen || freshEntry(segment.start)) return placed(current, segment);
    const bridged = this.bridge(time, index);
    const result = placed(current, segment);
    if (!bridged) return result;
    return { position: bridged, cursor: result.cursor ? { ...result.cursor, x: bridged[0], y: bridged[1] } : null };
  }
  private bridge(time: number, index: number): [number, number] | null {
    const segment = this.segments[index];
    const start = segment.start;
    if (time < start) return null;
    const untilClick = segment.firstClick !== null ? Math.max(segment.firstClick - start, 0) : BRIDGE;
    const duration = Math.min(BRIDGE, untilClick, segment.end - segment.start);
    if (duration <= ENDPOINT || time >= start + duration) return null;
    const previous = this.segments[index - 1];
    const previousTime = Math.max(previous.start, previous.end - ENDPOINT);
    const fromRaw = previous.track.evaluate(previousTime, this.style).position;
    const toRaw = segment.track.evaluate(start + duration, this.style).position;
    if (!fromRaw || !toRaw) return null;
    const from = previous.place(fromRaw,previousTime), to = segment.place(toRaw,start+duration);
    const eased = smootherStep((time - start) / duration);
    return [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased];
  }
}

/** The sprite drawn for a recorded cursor shape (null: none). */
export function cursorSprite(style: CursorStyle, asset: string | null): string | null {
  if (!style.visible) return null;
  if (style.style !== "automatic") return style.style ?? "arrow";
  switch (asset ?? "system.arrow") {
    case "system.hidden": return null;
    case "system.pointing-hand": case "system.open-hand": case "system.closed-hand": return "pointing-hand";
    case "system.crosshair": return "crosshair";
    case "system.ibeam": return "ibeam";
    case "system.not-allowed": return "not-allowed";
    case "system.touch-dot": return "touch-dot";
    default: return "arrow";
  }
}
