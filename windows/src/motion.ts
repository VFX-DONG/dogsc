// Animation timing shared by zoom, screen 3D and camera motion. Mirrors
// dogsc-core/src/motion.rs; tests/scene-parity.mjs compares the two.
import type { BezierCurve, Easing, MotionSettings, Zoom } from "./model";

/** Clips closer than this are one continuous move. */
export const ADJACENCY = 1 / 120;
const EPSILON = 0.0001;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
export const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;

export const CURVES = {
  linear: { x1: 0, y1: 0, x2: 1, y2: 1 },
  quadratic: { x1: 0.45, y1: 0, x2: 0.55, y2: 1 },
  cubic: { x1: 0.65, y1: 0, x2: 0.35, y2: 1 },
  quintic: { x1: 0.82, y1: 0, x2: 0.18, y2: 1 },
} as const satisfies Record<string, BezierCurve>;
export const EASINGS: Easing[] = ["linear", "quadratic", "cubic", "quintic", "spring", "custom"];
export const defaultMotion: MotionSettings = {
  screenSpringMass: 2.4,
  screenSpringStiffness: 210,
  screenSpringDamping: 42,
  defaultZoomEasing: "spring",
  defaultZoomTransitionDuration: 0.7,
  cursor: "smooth",
  cursorSpringMass: 2.8,
  cursorSpringStiffness: 450,
  cursorSpringDamping: 66,
};
export const motionOf = (project: { motion?: Partial<MotionSettings> }): MotionSettings => ({ ...defaultMotion, ...project.motion });

function clampedCurve(c: BezierCurve): BezierCurve {
  const f = (v: number) => (Number.isFinite(v) ? clamp(v, 0, 1) : 0);
  return { x1: f(c.x1), y1: f(c.y1), x2: f(c.x2), y2: f(c.y2) };
}
function point(c: BezierCurve, parameter: number): [number, number] {
  const t = clamp(parameter, 0, 1), inverse = 1 - t;
  return [
    3 * inverse * inverse * t * c.x1 + 3 * inverse * t * t * c.x2 + t * t * t,
    3 * inverse * inverse * t * c.y1 + 3 * inverse * t * t * c.y2 + t * t * t,
  ];
}
function xDerivative(c: BezierCurve, parameter: number) {
  const t = clamp(parameter, 0, 1), inverse = 1 - t;
  return 3 * inverse * inverse * c.x1 + 6 * inverse * t * (c.x2 - c.x1) + 3 * t * t * (1 - c.x2);
}
/** The curve's y at x = time: Newton steps, then bisection. */
export function bezierValue(curve: BezierCurve, time: number): number {
  const c = clampedCurve(curve), target = clamp(time, 0, 1);
  if (target <= 0 || target >= 1) return target;
  let parameter = target;
  for (let i = 0; i < 7; i++) {
    const [x, y] = point(c, parameter), error = x - target;
    if (Math.abs(error) < 0.00001) return y;
    const derivative = xDerivative(c, parameter);
    if (Math.abs(derivative) < 0.00001) break;
    const next = parameter - error / derivative;
    if (!(next >= 0 && next <= 1)) break;
    parameter = next;
  }
  let lower = 0, upper = 1;
  parameter = target;
  for (let i = 0; i < 18; i++) {
    const [x, y] = point(c, parameter);
    if (Math.abs(x - target) < 0.00001) return y;
    if (x < target) lower = parameter;
    else upper = parameter;
    parameter = (lower + upper) / 2;
  }
  return point(c, parameter)[1];
}
export function springProgress(value: number, mass: number, stiffness: number, damping: number) {
  const t = clamp(value, 0, 1);
  if (t <= 0 || t >= 1) return t;
  const m = Math.max(mass, 0.01), k = Math.max(stiffness, 0.01), c = Math.max(damping, 0.01);
  const omega0 = Math.sqrt(k / m);
  const zeta = Math.min(c / (2 * Math.sqrt(k * m)), 0.9999);
  const omegaD = omega0 * Math.sqrt(Math.max(1 - zeta * zeta, Number.MIN_VALUE));
  const duration = 0.72;
  const response = (s: number) => 1 - Math.exp(-zeta * omega0 * s) * (Math.cos(omegaD * s) + ((zeta * omega0) / omegaD) * Math.sin(omegaD * s));
  return clamp(response(t * duration) / response(duration), 0, 1);
}
export function eased(value: number, easing: Easing | undefined, curve: BezierCurve | undefined, motion: MotionSettings): number {
  const t = Number.isFinite(value) ? clamp(value, 0, 1) : 0;
  switch (easing ?? "cubic") {
    case "linear": return bezierValue(CURVES.linear, t);
    case "quadratic": return bezierValue(CURVES.quadratic, t);
    case "quintic": return bezierValue(CURVES.quintic, t);
    case "spring": return springProgress(t, motion.screenSpringMass, motion.screenSpringStiffness, motion.screenSpringDamping);
    case "custom": return bezierValue(curve ?? CURVES.cubic, t);
    default: return bezierValue(CURVES.cubic, t);
  }
}

export interface Timing {
  start: number;
  duration: number;
  leadIn: number;
  leadInOffset: number;
  returnDuration: number;
  returnOffset: number;
  easing: Easing;
  curve: BezierCurve;
}
const end = (t: Timing) => t.start + t.duration;
const effectEnd = (t: Timing) => end(t) + t.returnDuration;
/** A screen or camera motion's timing fields. */
export interface TimedClip {
  id: string;
  start: number;
  duration: number;
  transition: number;
  returnDuration: number;
  easing?: Easing;
  customCurve?: BezierCurve;
  leadInProgressOffset?: number;
  returnProgressOffset?: number;
}
export const timingOf = (m: TimedClip): Timing => ({
  start: m.start,
  duration: m.duration,
  leadIn: clamp(m.transition, 0, 5),
  leadInOffset: clamp(m.leadInProgressOffset ?? 0, 0, 1),
  returnDuration: clamp(m.returnDuration, 0, 5),
  returnOffset: clamp(m.returnProgressOffset ?? 0, 0, 1),
  easing: m.easing ?? "cubic",
  curve: m.customCurve ?? CURVES.cubic,
});
const byStartThenId = (a: { start: number; id: string }, b: { start: number; id: string }) => {
  if (a.start !== b.start) return a.start - b.start;
  const x = a.id.toUpperCase(), y = b.id.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
};
/** Clips sorted for sampleTrack with their timings. */
export function sortedTimings<T extends TimedClip>(clips: readonly T[]): { clips: T[]; timings: Timing[] } {
  const sorted = [...clips].sort(byStartThenId);
  return { clips: sorted, timings: sorted.map(timingOf) };
}

/** null is the base state. */
export type TrackSample =
  | { kind: "state"; index: number | null }
  | { kind: "mix"; from: number | null; to: number | null; progress: number };
const state = (index: number | null): TrackSample => ({ kind: "state", index });

function enter(clip: Timing, index: number, inherited: number | null, time: number, motion: MotionSettings): TrackSample {
  const leadIn = Math.min(clip.leadIn, clip.duration);
  if (leadIn <= EPSILON) return state(index);
  const local = Math.min((time - clip.start) / leadIn, 1);
  const linear = clip.leadInOffset + (1 - clip.leadInOffset) * local;
  return { kind: "mix", from: inherited, to: index, progress: eased(linear, clip.easing, clip.curve, motion) };
}
const touchesNext = (clips: Timing[], index: number) =>
  index + 1 < clips.length && Math.abs(clips[index + 1].start - end(clips[index])) <= ADJACENCY;
function returnFalloff(clips: Timing[], index: number, time: number, motion: MotionSettings): TrackSample | null {
  const clip = clips[index];
  if (clip.returnDuration <= EPSILON || touchesNext(clips, index) || time > end(clip) + clip.returnDuration) return null;
  const local = clamp((time - end(clip)) / clip.returnDuration, 0, 1);
  const linear = clip.returnOffset + (1 - clip.returnOffset) * local;
  return { kind: "mix", from: index, to: null, progress: eased(linear, clip.easing, clip.curve, motion) };
}
function sampleByScanning(clips: Timing[], time: number, motion: MotionSettings): TrackSample {
  let inherited: number | null = null, previous: number | null = null;
  for (let index = 0; index < clips.length; index++) {
    const clip = clips[index];
    if (!Number.isFinite(clip.start) || !Number.isFinite(clip.duration) || clip.duration <= 0) continue;
    if (time < clip.start) {
      const falling = previous === null ? null : returnFalloff(clips, previous, time, motion);
      return falling ?? state(inherited);
    }
    if (time < end(clip)) return enter(clip, index, inherited, time, motion);
    inherited = touchesNext(clips, index) || clip.returnDuration <= EPSILON ? index : null;
    previous = index;
  }
  const falling = previous === null ? null : returnFalloff(clips, previous, time, motion);
  if (falling) return falling;
  return previous !== null && clips[previous].returnDuration > EPSILON ? state(null) : state(inherited);
}
/** Samples clips sorted by start (ties by ID). */
export function sampleTrack(clips: Timing[], time: number, motion: MotionSettings): TrackSample {
  let valid = clips.every((c) => Number.isFinite(c.start) && Number.isFinite(c.duration) && c.duration > 0);
  for (let i = 1; valid && i < clips.length; i++) {
    const gap = clips[i].start - end(clips[i - 1]);
    valid = clips[i].start >= end(clips[i - 1]) - EPSILON && (gap <= ADJACENCY || clips[i].start >= effectEnd(clips[i - 1]) - EPSILON);
  }
  if (!valid || !Number.isFinite(time)) return sampleByScanning(clips, time, motion);
  let index = -1;
  for (let i = clips.length - 1; i >= 0; i--) if (clips[i].start <= time) { index = i; break; }
  if (index < 0) return state(null);
  const clip = clips[index];
  if (time < end(clip)) {
    let inherited: number | null = null;
    if (index > 0) {
      const previous = clips[index - 1];
      const touches = Math.abs(end(previous) - clip.start) <= ADJACENCY;
      inherited = touches || previous.returnDuration <= EPSILON ? index - 1 : null;
    }
    return enter(clip, index, inherited, time, motion);
  }
  if (touchesNext(clips, index)) return state(index);
  const falling = returnFalloff(clips, index, time, motion);
  if (falling) return falling;
  return state(clip.returnDuration <= EPSILON ? index : null);
}

export function mixAngle(from: number, to: number, progress: number) {
  let delta = (to - from) % 360;
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return from + delta * progress;
}

/** How far a focus effect is shown at time. */
export function focusProgress(timing: Timing, time: number, holds: boolean, motion: MotionSettings) {
  if (time < timing.start) return 0;
  const enterDuration = Math.min(timing.leadIn, timing.duration);
  let linear: number, exiting: boolean;
  if (enterDuration > 0 && time < timing.start + enterDuration) {
    linear = timing.leadInOffset + ((1 - timing.leadInOffset) * (time - timing.start)) / enterDuration;
    exiting = false;
  } else if (time < end(timing)) return 1;
  else if (timing.returnDuration > 0) {
    linear = timing.returnOffset + ((1 - timing.returnOffset) * (time - end(timing))) / timing.returnDuration;
    exiting = true;
  } else return holds ? 1 : 0;
  const e = eased(clamp(linear, 0, 1), timing.easing, timing.curve, motion);
  return clamp(exiting ? 1 - e : e, 0, 1);
}

export interface ZoomClip {
  index: number;
  start: number;
  end: number;
  scale: number;
  focus: [number, number];
  automatic: boolean;
  centered: boolean;
  easing: Easing;
  curve: BezierCurve;
  enter: number;
  exit: number;
  enterOffset: number;
  exitOffset: number;
}
const clipDuration = (c: ZoomClip) => Math.max(c.end - c.start, 0);
const exitOf = (z: Zoom) => z.exitDuration ?? z.transition;
export const requestedEnter = (z: Zoom) => z.preferredEnterDuration ?? z.transition;
export const requestedExit = (z: Zoom, defaultTransition = 0.7) =>
  z.preferredExitDuration ?? (exitOf(z) > EPSILON ? exitOf(z) : Math.max(defaultTransition, 0));

export function resolveZooms(zooms: readonly Zoom[], outputDuration: number): ZoomClip[] {
  if (!Number.isFinite(outputDuration) || outputDuration <= 0) return [];
  const ordered = zooms
    .map((z, index) => ({ z, index, start: z.start, id: z.id }))
    .filter(({ z }) => z.start < outputDuration && z.duration > 0.001)
    .sort(byStartThenId);
  return ordered.map(({ z, index: authored }, index) => {
    const start = Math.max(z.start, 0);
    const clip: ZoomClip = {
      index: authored,
      start,
      end: Math.max(z.start + z.duration, start),
      scale: Math.max(z.scale, 1),
      focus: [z.x, z.y],
      automatic: z.origin === "automatic",
      centered: z.framing === "screen",
      easing: z.easing ?? "cubic",
      curve: z.customCurve ?? CURVES.cubic,
      enter: clamp(z.transition, 0, 5),
      exit: clamp(exitOf(z), 0, 5),
      enterOffset: clamp(z.enterProgressOffset ?? 0, 0, 1),
      exitOffset: clamp(z.exitProgressOffset ?? 0, 0, 1),
    };
    const enterWanted = Math.max(requestedEnter(z), 0), exitWanted = Math.max(requestedExit(z), 0);
    const next = ordered[index + 1];
    if (next) {
      const gap = Math.max(next.z.start - clip.end, 0);
      clip.exit = gap <= ADJACENCY ? 0 : Math.min(exitWanted, gap);
    } else {
      const available = Math.max(outputDuration - clip.start, 0);
      const exit = Math.min(exitWanted, Math.max(available - Math.min(enterWanted, available * 0.5), 0));
      const authoredEnd = clip.end;
      clip.end = Math.min(clip.end, outputDuration - exit);
      if (clip.end < authoredEnd - 0.000001) clip.exitOffset = 0;
      clip.exit = Math.min(exitWanted, Math.max(outputDuration - clip.end, 0));
    }
    clip.enter = Math.min(enterWanted, clipDuration(clip));
    return clip;
  });
}

export interface ViewportTransition {
  fromCentered?: boolean;
  toCentered?: boolean;
  fromScale: number;
  fromFocus: [number, number];
  toScale: number;
  toFocus: [number, number];
  progress: number;
}
export interface ZoomSample {
  centered?: boolean;
  scale: number;
  focus: [number, number];
  framingProgress: number;
  targetScale: number;
  manualTransition: ViewportTransition | null;
  progress: number;
}
const noZoom = (): ZoomSample => ({ scale: 1, focus: [0.5, 0.5], framingProgress: 0, targetScale: 1, manualTransition: null, progress: 0 });

export function activeZoom(clips: ZoomClip[], time: number): number | null {
  if (!Number.isFinite(time)) return null;
  let started = -1;
  for (let i = clips.length - 1; i >= 0; i--) if (clips[i].start <= time) { started = i; break; }
  for (let i = started; i >= 0; i--) if (time >= clips[i].start && time <= clips[i].end + clips[i].exit) return i;
  return null;
}
export function zoomTargetFocus(clip: ZoomClip, automaticFocus: [number, number] | null): [number, number] {
  const f = clip.automatic && automaticFocus ? automaticFocus : clip.focus;
  return [clamp(f[0], 0, 1), clamp(f[1], 0, 1)];
}
export function sampleZoom(
  clips: ZoomClip[],
  time: number,
  motion: MotionSettings,
  automaticFocus: [number, number] | null = null,
  inheritedAutomaticFocus: [number, number] | null = null,
  reanchorAutomaticEntry = false,
): ZoomSample {
  const index = activeZoom(clips, time);
  if (index === null) return noZoom();
  const clip = clips[index];
  const target = zoomTargetFocus(clip, automaticFocus);
  const previous = index > 0 ? clips[index - 1] : null;
  const inherited = previous && Math.abs(previous.end - clip.start) <= ADJACENCY
    ? { scale: previous.scale, focus: zoomTargetFocus(previous, inheritedAutomaticFocus), centered: previous.centered }
    : null;
  const wantedEnter = inherited && clip.enter <= 0.001 ? motion.defaultZoomTransitionDuration : clip.enter;
  const enterDuration = Math.min(wantedEnter, clipDuration(clip));
  let progress: number;
  if (enterDuration > 0.001 && time < clip.start + enterDuration) {
    const local = (time - clip.start) / enterDuration;
    const offset = reanchorAutomaticEntry ? 0 : clip.enterOffset;
    progress = eased(offset + (1 - offset) * local, clip.easing, clip.curve, motion);
  } else if (time <= clip.end) progress = 1;
  else if (clip.exit > 0.001) {
    const local = (time - clip.end) / clip.exit;
    progress = 1 - eased(clip.exitOffset + (1 - clip.exitOffset) * local, clip.easing, clip.curve, motion);
  } else progress = 0;
  if (inherited && time <= clip.end) {
    const scale = mix(inherited.scale, clip.scale, progress);
    return {
      centered: clip.centered,
      scale,
      focus: [mix(inherited.focus[0], target[0], progress), mix(inherited.focus[1], target[1], progress)],
      framingProgress: 1,
      targetScale: scale,
      manualTransition: clip.automatic && !clip.centered && !inherited.centered ? null : { fromCentered: inherited.centered, toCentered: clip.centered, fromScale: inherited.scale, fromFocus: inherited.focus, toScale: clip.scale, toFocus: clip.focus, progress },
      progress,
    };
  }
  return { centered: clip.centered, scale: mix(1, clip.scale, progress), focus: target, framingProgress: progress, targetScale: clip.scale, manualTransition: null, progress };
}

export interface ZoomViewport {
  scale: number;
  translation: [number, number];
}
export const FRAMING_INSET = 0.3;
/** The part of the screen shown in its unzoomed rectangle: x, y, w, h. */
export function viewportWindow(v: ZoomViewport): [number, number, number, number] {
  const w = 1 / v.scale;
  return [0.5 - (0.5 + v.translation[0]) * w, 0.5 - (0.5 + v.translation[1]) * w, w, w];
}
export function makeViewport(
  sample: ZoomSample,
  crop: [number, number, number, number],
  covering: [number, number, number, number] | null,
): ZoomViewport {
  const t = sample.manualTransition;
  if (t) {
    const framed = (scale: number, focus: [number, number], centered?: boolean) =>
      makeViewport({ ...noZoom(), scale, focus, centered, framingProgress: 1 }, crop, covering);
    const from = framed(t.fromScale, t.fromFocus, t.fromCentered), to = framed(t.toScale, t.toFocus, t.toCentered), p = clamp(t.progress, 0, 1);
    return {
      scale: mix(from.scale, to.scale, p),
      translation: [mix(from.translation[0], to.translation[0], p), mix(from.translation[1], to.translation[1], p)],
    };
  }
  const scale = clamp(sample.scale, 1, 6);
  const [cx, cy, cw, ch] = crop;
  const local: [number, number] = [clamp((sample.focus[0] - cx) / cw, 0, 1), clamp((sample.focus[1] - cy) / ch, 0, 1)];
  const destination = sample.centered ? [0.5, 0.5] : [clamp(local[0], FRAMING_INSET, 1 - FRAMING_INSET), clamp(local[1], FRAMING_INSET, 1 - FRAMING_INSET)];
  const progress = clamp(sample.framingProgress, 0, 1);
  const desired = [mix(local[0], destination[0], progress), mix(local[1], destination[1], progress)];
  const scaled = [0.5 + scale * (local[0] - 0.5), 0.5 + scale * (local[1] - 0.5)];
  const translation: [number, number] = [desired[0] - scaled[0], desired[1] - scaled[1]];
  if (covering && !sample.centered) {
    const [vx, vy, vw, vh] = covering;
    translation[0] = Math.min(Math.max(translation[0], vx + vw - 0.5 - scale / 2), vx - 0.5 + scale / 2);
    translation[1] = Math.min(Math.max(translation[1], vy + vh - 0.5 - scale / 2), vy - 0.5 + scale / 2);
  }
  return { scale, translation };
}
