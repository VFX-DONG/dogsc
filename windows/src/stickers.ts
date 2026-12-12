// Stickers and timed overlays. Mirrors dogsc-core/src/stickers.rs;
// tests/scene-parity.mjs compares the two.
import type { BezierCurve, ElementCurve, Project, Redaction, Sticker } from "./model";
import { bezierValue, CURVES } from "./motion";

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function curveProgress(curve: ElementCurve | undefined, value: number, customCurve?: BezierCurve) {
  const x = Number.isFinite(value) ? clamp(value, 0, 1) : 0;
  switch (curve ?? "swift") {
    case "smooth": return x * x * x * (x * (x * 6 - 15) + 10);
    case "gentle": return 1 - (1 - x) ** 3;
    case "custom": return bezierValue(customCurve ?? CURVES.cubic, x);
    default: return 1 - (1 - x) ** 4;
  }
}

const AUTOMATIC_EXIT: Record<string, string> = {
  slideLeft: "slideRight", slideRight: "slideLeft", slideUp: "slideDown", slideDown: "slideUp",
  slideTopLeft: "slideBottomRight", slideTopRight: "slideBottomLeft",
  slideBottomLeft: "slideTopRight", slideBottomRight: "slideTopLeft",
};
export const automaticExit = (animation: string) => AUTOMATIC_EXIT[animation] ?? animation;
export const exitPreset = (s: Pick<Sticker, "animation" | "exitAnimation">) => s.exitAnimation ?? automaticExit(s.animation);

export interface StickerBackdrop { screenSuppression: number; cameraSuppression: number; screenBlur: number; cameraBlur: number; dimming: number }
const noBackdrop = (): StickerBackdrop => ({ screenSuppression: 0, cameraSuppression: 0, screenBlur: 0, cameraBlur: 0, dimming: 0 });
function backdropOf(s: Sticker, visibility: number): StickerBackdrop {
  return {
    dimming: clamp(s.backdropDimming ?? 0, 0, 1) * visibility,
    screenSuppression: s.hidesScreen ? visibility : 0,
    cameraSuppression: s.hidesCamera ? visibility : 0,
    screenBlur: s.hidesScreen ? 0 : Math.max(s.backdropBlur, 0) * visibility,
    cameraBlur: s.backdropBlurIncludesCamera ? Math.max(s.backdropBlur, 0) * visibility : 0,
  };
}
function merge(a: StickerBackdrop, o: StickerBackdrop) {
  a.dimming = Math.max(a.dimming, o.dimming);
  a.screenSuppression = Math.max(a.screenSuppression, o.screenSuppression);
  a.cameraSuppression = Math.max(a.cameraSuppression, o.cameraSuppression);
  a.screenBlur = Math.max(a.screenBlur, o.screenBlur);
  a.cameraBlur = Math.max(a.cameraBlur, o.cameraBlur);
}
const isDefault = (b: StickerBackdrop) => !b.screenSuppression && !b.cameraSuppression && !b.screenBlur && !b.cameraBlur && !b.dimming;

export interface StickerScene {
  id: string;
  sourcePath: string;
  x: number;
  y: number;
  width: number;
  rotation: number;
  opacity: number;
  scale: number;
  layer: number;
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  visibility: number;
}

const ENDPOINT = 0.0000001;
interface Entry { s: Sticker; enter: number; exit: number; entryJoin: number | null; exitJoin: number | null }
interface Join { start: number; end: number; outgoing: StickerBackdrop; incoming: StickerBackdrop; curve: ElementCurve | undefined; customCurve?: BezierCurve }
const entryEnd = (e: Entry) => e.s.start + e.s.duration;
const joinEnter = (e: Entry) => (e.s.animation === "none" ? 0 : e.enter);
const joinExit = (e: Entry) => (exitPreset(e.s) === "none" ? 0 : e.exit);
const joinContains = (j: Join, t: number) => t >= j.start && t < j.end;
const joinProgress = (j: Join, t: number) => (j.end <= j.start ? (t >= j.end ? 1 : 0) : clamp((t - j.start) / (j.end - j.start), 0, 1));

export function animationTransform(preset: string, progress: number, x: number, y: number, width: number): [number, [number, number]] {
  const p = clamp(progress, 0, 1), travel = 1 - p;
  const half = Math.max(width, 0.02) / 2;
  const leading = Math.min(-0.85, -half - 0.06), trailing = Math.max(1.85, 1 + half + 0.06);
  const left = leading - x, right = trailing - x, top = leading - y, bottom = trailing - y;
  switch (preset) {
    case "pop": return [0.72 + p * 0.28, [0, 0]];
    case "slideLeft": return [1, [left * travel, 0]];
    case "slideRight": return [1, [right * travel, 0]];
    case "slideUp": return [1, [0, top * travel]];
    case "slideDown": return [1, [0, bottom * travel]];
    case "slideTopLeft": return [1, [left * travel, top * travel]];
    case "slideTopRight": return [1, [right * travel, top * travel]];
    case "slideBottomLeft": return [1, [left * travel, bottom * travel]];
    case "slideBottomRight": return [1, [right * travel, bottom * travel]];
    default: return [1, [0, 0]];
  }
}

export const byLayerThenId = (a: Sticker, b: Sticker) => {
  if (a.layer !== b.layer) return a.layer - b.layer;
  const x = a.id.toUpperCase(), y = b.id.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
};

/** The stickers shown at `time` (bottom layer first) and their backdrop. */
export function holdScale(s:Partial<Sticker>,local:number,duration:number) {
  const t=clamp(local/Math.max(.001,duration),0,1);
  const a=clamp(s.motionAmount??.08,0,.5);
  const cycles=Math.max(.1,s.motionSpeed??1);
  switch(s.holdMotion){
    case "push":return 1+a*Math.pow(t,1/cycles);
    case "pull":return 1+a*Math.pow(1-t,1/cycles);
    case "breathe":return 1+a*(1-Math.cos(2*Math.PI*t*cycles))/2;
    default:return 1;
  }
}

export function stickersAt(project: Project, time: number, suppressInitialEntry = false): { stickers: StickerScene[]; backdrop: StickerBackdrop } {
  const entries: Entry[] = (project.stickers || [])
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.duration) && s.duration > 0)
    .sort(byLayerThenId)
    .map((s) => {
      const enter = Math.max(s.enterDuration, 0), exit = Math.max(s.exitDuration, 0), total = enter + exit;
      const k = total > s.duration && total > 0 ? s.duration / total : 1;
      return { s, enter: enter * k, exit: exit * k, entryJoin: null, exitJoin: null };
    });
  const endpoints: Array<[number, number, boolean]> = entries.flatMap((e, i): Array<[number, number, boolean]> => [[e.s.start, i, true], [entryEnd(e), i, false]]);
  endpoints.sort((a, b) => a[0] - b[0]);
  const joins: Join[] = [];
  let cursor = 0;
  while (cursor < endpoints.length) {
    const boundary = endpoints[cursor][0];
    let outgoing: number[] = [], incoming: number[] = [];
    for (;;) {
      const [, index, isStart] = endpoints[cursor];
      (isStart ? incoming : outgoing).push(index);
      cursor++;
      if (cursor >= endpoints.length || endpoints[cursor][0] - boundary > ENDPOINT) break;
    }
    const shared = outgoing.filter((i) => incoming.includes(i));
    outgoing = outgoing.filter((i) => !shared.includes(i));
    incoming = incoming.filter((i) => !shared.includes(i));
    if (!outgoing.length || !incoming.length) continue;
    const before = Math.min(...outgoing.map((i) => joinExit(entries[i])));
    const after = Math.min(...incoming.map((i) => joinEnter(entries[i])));
    const out = noBackdrop(), inc = noBackdrop();
    for (const i of outgoing) merge(out, backdropOf(entries[i].s, 1));
    for (const i of incoming) merge(inc, backdropOf(entries[i].s, 1));
    const join = joins.length;
    joins.push({
      start: Math.min(...outgoing.map((i) => entryEnd(entries[i]))) - before,
      end: Math.max(...incoming.map((i) => entries[i].s.start)) + after,
      outgoing: out,
      incoming: inc,
      curve: entries[Math.max(...incoming)].s.animationCurve,
      customCurve: entries[Math.max(...incoming)].s.customCurve,
    });
    for (const i of outgoing) entries[i].exitJoin = join;
    for (const i of incoming) entries[i].entryJoin = join;
  }
  const bridges: Array<[number, number, StickerBackdrop]> = [];
  const byTime = entries.map((_, i) => i).sort((a, b) => entries[a].s.start - entries[b].s.start || entryEnd(entries[a]) - entryEnd(entries[b]));
  byTime.forEach((o, offset) => {
    for (const i of byTime.slice(offset + 1)) {
      if (entries[i].s.start >= entryEnd(entries[o]) - ENDPOINT) break;
      if (entryEnd(entries[i]) <= entryEnd(entries[o])) continue;
      const start = entryEnd(entries[o]) - joinExit(entries[o]);
      const end = entries[i].s.start + joinEnter(entries[i]);
      if (end <= start) continue;
      const a = backdropOf(entries[o].s, 1), b = backdropOf(entries[i].s, 1);
      const treatment = {
        dimming: Math.min(a.dimming, b.dimming),
        screenSuppression: Math.min(a.screenSuppression, b.screenSuppression),
        cameraSuppression: Math.min(a.cameraSuppression, b.cameraSuppression),
        screenBlur: Math.min(a.screenBlur, b.screenBlur),
        cameraBlur: Math.min(a.cameraBlur, b.cameraBlur),
      };
      if (!isDefault(treatment)) bridges.push([start, end, treatment]);
    }
  });
  const backdrop = noBackdrop();
  for (const [start, end, treatment] of bridges) if (time >= start && time < end) merge(backdrop, treatment);
  for (const j of joins)
    if (joinContains(j, time)) {
      const t = curveProgress(j.curve, joinProgress(j, time), j.customCurve);
      merge(backdrop, {
        dimming: mix(j.outgoing.dimming, j.incoming.dimming, t),
        screenSuppression: mix(j.outgoing.screenSuppression, j.incoming.screenSuppression, t),
        cameraSuppression: mix(j.outgoing.cameraSuppression, j.incoming.cameraSuppression, t),
        screenBlur: mix(j.outgoing.screenBlur, j.incoming.screenBlur, t),
        cameraBlur: mix(j.outgoing.cameraBlur, j.incoming.cameraBlur, t),
      });
    }
  const stickers: StickerScene[] = [];
  for (const entry of entries) {
    const s = entry.s;
    const ej = entry.entryJoin === null ? null : joins[entry.entryJoin];
    const xj = entry.exitJoin === null ? null : joins[entry.exitJoin];
    const entryActive = !!ej && joinContains(ej, time), exitActive = !!xj && joinContains(xj, time);
    if (!((time >= s.start && time < entryEnd(entry)) || entryActive || exitActive)) continue;
    const local = Math.max(time - s.start, 0), remaining = Math.max(entryEnd(entry) - time, 0);
    const suppress = suppressInitialEntry && s.start <= 0.0001;
    const linearEnter = ej ? joinProgress(ej, time) : suppress ? 1 : entry.enter > 0 ? Math.min(local / entry.enter, 1) : 1;
    const linearExit = xj ? 1 - joinProgress(xj, time) : entry.exit > 0 ? Math.min(remaining / entry.exit, 1) : 1;
    const enterProgress = curveProgress(s.animationCurve, linearEnter, s.customCurve), exitProgress = curveProgress(s.animationCurve, linearExit, s.customCurve);
    const exit = exitPreset(s);
    const visibility = Math.min(s.animation === "none" ? 1 : enterProgress, exit === "none" ? 1 : exitProgress);
    const exiting = xj ? time >= xj.start : entry.exit > 0 && remaining < entry.exit;
    if (!entryActive && !exitActive) merge(backdrop, backdropOf(s, visibility));
    const [scale, offset] = animationTransform(exiting ? exit : s.animation, exiting ? exitProgress : enterProgress, s.x, s.y, s.width);
    stickers.push({
      id: s.id,
      sourcePath: s.sourcePath,
      x: s.x + offset[0],
      y: s.y + offset[1],
      width: clamp(s.width, 0.02, 2),
      rotation: s.rotation,
      opacity: clamp(s.opacity, 0, 1) * visibility,
      scale:scale*holdScale(s,local,s.duration),
      layer: s.layer,
      cornerRadius: Math.max(s.cornerRadius, 0),
      borderWidth: Math.max(s.borderWidth, 0),
      borderColor: s.borderColor,
      shadowOpacity: clamp(s.shadowOpacity, 0, 1),
      shadowRadius: Math.max(s.shadowRadius, 0),
      shadowOffsetX: s.shadowOffsetX,
      shadowOffsetY: s.shadowOffsetY,
      visibility,
    });
  }
  return { stickers, backdrop };
}

/** A redaction's transition progress at `time` (0 when not shown). */
export function redactionProgress(r: Redaction, time: number) {
  if (r.duration <= 0 || time < r.start || time >= r.start + r.duration) return 0;
  const elapsed = Math.max(time - r.start, 0), remaining = Math.max(r.start + r.duration - time, 0);
  const enter = r.transitionIn > 0 ? clamp(elapsed / r.transitionIn, 0, 1) : 1;
  const exit = r.transitionOut > 0 ? clamp(remaining / r.transitionOut, 0, 1) : 1;
  const smoother = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
  if (r.transitionStyle === "linear") return Math.min(enter, exit);
  if (r.transitionStyle === "smooth") return Math.min(smoother(enter), smoother(exit));
  return 1;
}
