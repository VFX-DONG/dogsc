import { clipRanges, type BezierCurve, type Project, type Segment } from "./model";
import { bezierValue, CURVES } from "./motion";
export type VideoTransitionKind = "dissolve" | "fadeBlack" | "push";
export type PushDirection = "left" | "right" | "up" | "down";
export type TransitionEasing = "linear" | "easeIn" | "easeOut" | "easeInOut" | "smoothstep" | "custom";
export function transitionEase(value: number, easing: TransitionEasing = "linear", customCurve?: BezierCurve) {
  const x = Math.max(0, Math.min(1, value));
  switch(easing) {
    case "easeIn": return x*x;
    case "easeOut": return 1-(1-x)*(1-x);
    case "easeInOut": return x < .5 ? 2*x*x : 1-2*(1-x)*(1-x);
    case "smoothstep": return x*x*(3-2*x);
    case "custom": return bezierValue(customCurve ?? CURVES.cubic, x);
    default: return x;
  }
}
export interface VideoTransition { kind: VideoTransitionKind; duration: number; nextId: string; direction: PushDirection; easing?: TransitionEasing; customCurve?: BezierCurve }
export const DEFAULT_TRANSITION_DURATION = .5;

export function transitionJoins(project: Project) {
  const fps = Math.max(1, Math.round(project.fps));
  const ranges = clipRanges(project.segments);
  return ranges.slice(0,-1).flatMap(({segment:left,start,end:cut},index) => {
    const right = ranges[index+1].segment;
    if (ranges[index+1].start > cut+1e-9) return [];
    const boundary = Math.round(cut*fps)/fps;
    const max = Math.max(0, Math.min(boundary-Math.round(start*fps)/fps,
      Math.round((cut+right.sourceDuration/right.playbackRate)*fps)/fps-boundary));
    const saved = left.transition;
    const transition = saved?.nextId === right.id && saved.duration > 0 ? {...saved,duration:Math.min(saved.duration,max)} : undefined;
    return [{leftId:left.id,rightId:right.id,time:boundary,max,transition}];
  });
}
export function setVideoTransition(project: Project, leftId: string, change: Partial<VideoTransition> | null) {
  const join = transitionJoins(project).find(j => j.leftId === leftId);
  const segment = project.segments.find(s => s.id === leftId);
  if (!segment || !join) return;
  if (!change) {delete segment.transition;return;}
  const next = {easing:"linear" as const,kind:"dissolve" as const,direction:"left" as const,duration:Math.min(DEFAULT_TRANSITION_DURATION,join.max),...join.transition,...change,nextId:join.rightId};
  if (!Number.isFinite(next.duration) || join.max <= 0) return;
  next.duration = Math.min(join.max, Math.max(Math.min(1/Math.max(1,project.fps),join.max),next.duration));
  segment.transition = next;
}
export type TransitionSettings = Pick<VideoTransition, "kind" | "duration" | "direction" | "easing" | "customCurve">;
/** Batch operations stay in the current document; never descend into child objects. */
export function transitionTargets(project: Project, ids: readonly string[] | "all") {
  const selected = ids === "all" ? null : new Set(ids);
  return transitionJoins(project).filter(join => join.max > 0 && (!selected || selected.has(join.leftId)));
}
export function applyVideoTransitions(project: Project, ids: readonly string[] | "all", settings: TransitionSettings | null) {
  const targets = transitionTargets(project, ids);
  for (const join of targets) setVideoTransition(project, join.leftId, settings);
  return targets.length;
}
/** New clip IDs must preserve only the joins wholly inside the copied group. */
export function remapCopiedTransitions(originals: readonly Segment[], copies: Segment[]) {
  const ids = new Map(originals.map((clip,i) => [clip.id,copies[i].id]));
  for (const copy of copies) if (copy.transition) {
    const nextId = ids.get(copy.transition.nextId);
    if (nextId) copy.transition.nextId=nextId;
    else delete copy.transition;
  }
}
