import { CURVES, defaultMotion, eased } from "./motion";
import { redactionProgress, stickersAt } from "./stickers";
import type { BezierCurve, Easing, ElementCurve, MotionSettings, Project, Redaction, Sticker } from "./model";
import type { EffectKind } from "./TimelineEffectTracks";
import { t } from "./i18n";

export interface EffectPreviewItem {
  start: number;
  duration: number;
  transition?: number;
  returnDuration?: number;
  scale?: number;
  opacity?: number;
  animation?: string;
  x?: number;
  y?: number;
  exitDuration?: number;
  easing?: Easing;
  customCurve?: BezierCurve;
  enterProgressOffset?: number;
  exitProgressOffset?: number;
  leadInProgressOffset?: number;
  returnProgressOffset?: number;
  enterDuration?: number;
  exitAnimation?: string;
  animationCurve?: ElementCurve;
  transitionStyle?: string;
  transitionIn?: number;
  transitionOut?: number;
}
export interface EffectCurvePoint {
  /** Normalized local horizontal position and upward-positive vertical value. */
  x: number;
  y: number;
  /** Local seconds (tail points are local to the tail); actual property value. */
  time: number;
  value: number;
}
export interface EffectCurveBoundary { time: number; x: number; label: string }
export interface EffectPreviewCurve {
  label: string;
  summary: string;
  clipDuration: number;
  valueRange: [number, number];
  points: EffectCurvePoint[];
  boundaries: EffectCurveBoundary[];
  constant: boolean;
  /** Screen/camera returns occur AFTER the authored clip. Never stretch these
   * tail points into the clip rectangle; their duration is separate. */
  tail?: { duration: number; points: EffectCurvePoint[]; boundaries: EffectCurveBoundary[] };
}
const finite = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const numberLabel = (value: number) => Number(value.toFixed(3)).toString();

function boundaries(duration: number, phases: Array<[number, string]>): EffectCurveBoundary[] {
  const unique = new Map<number, string>();
  for (const [time, label] of phases) {
    if (time < 0 || time > duration) continue;
    const previous = unique.get(time);
    unique.set(time, previous ? `${previous} / ${label}` : label);
  }
  return [...unique].sort((a, b) => a[0] - b[0]).map(([time, label]) => ({ time, x: time / duration, label }));
}
function sample(
  duration: number, count: number, evaluate: (time: number) => number,
  range: [number, number], phases: EffectCurveBoundary[],
): EffectCurvePoint[] {
  const times = new Set(phases.map(boundary => boundary.time));
  for (let i = 0; i < count; i++) times.add(duration * i / (count - 1));
  const [min, max] = range;
  return [...times].sort((a, b) => a - b).map(time => {
    const value = evaluate(time);
    return { x: time / duration, y: max === min ? 0.5 : clamp01((value - min) / (max - min)), time, value };
  });
}

/** Preview the effect's own authored property or interpolation weight, not the
 * result of overlapping effects/intro/source gating. Values and ramps reuse the
 * scene evaluator. Boundary removal is represented by the clip edge, not a fake
 * fade: zero-transition and animation:none clips remain horizontal throughout.
 */
export function effectPreviewCurve(kind: EffectKind, item: EffectPreviewItem, sampleCount = 257, motion: MotionSettings = defaultMotion): EffectPreviewCurve {
  const duration = item.duration;
  if (!Number.isFinite(duration) || duration <= 0) return {
    label: t("无效时间范围"), summary: t("效果时长必须为正数"), clipDuration: 0,
    valueRange: [0, 1], points: [], boundaries: [], constant: true,
  };
  const count = Math.max(2, Math.min(1025, Math.floor(finite(sampleCount, 33))));
  const transition = Math.max(0, finite(item.transition, 0));
  // A redaction's mask strength, as rendered; at the clip end the left limit
  // (removal belongs to the next clip).
  const redaction: Redaction = {
    id: "preview", start: 0, duration, x: 0, y: 0, width: 1, height: 1, intensity: finite(item.opacity, 0.55),
    style: "blur", cornerRadius: 0, spotlightDimming: 0.22, transitionStyle: item.transitionStyle ?? "none",
    transitionIn: Math.max(0, finite(item.transitionIn, 0.3)), transitionOut: Math.max(0, finite(item.transitionOut, 0.3)),
  };
  const amount = (time: number) => redactionProgress(redaction, Math.min(time, duration * (1 - 1e-12)));
  let evaluate: (time: number) => number = amount;
  let range: [number, number] = [0, 1];
  let label = t("遮罩透明度"), summary = t("遮罩显现强度；模糊半径保持设定值");
  let animated = true;
  let phaseTimes: Array<[number, string]> = [[0, t("开始")], [duration, t("结束")]];
  let tail: EffectPreviewCurve["tail"];

  // Enter (with its cut phase) and return of zooms and motions, eased as rendered.
  const ease = (value: number) => eased(value, item.easing, item.customCurve ?? CURVES.cubic, motion);
  const phase = (offset: number | undefined, local: number) => {
    const o = Math.max(0, Math.min(1, finite(offset, 0)));
    return ease(o + (1 - o) * local);
  };
  if (kind === "screenMotions" || kind === "cameraMotions" || kind === "zooms") {
    const zoom = kind === "zooms";
    const enter = Math.min(transition, duration);
    const returning = Math.max(0, finite(zoom ? item.exitDuration : item.returnDuration, 0));
    const enterOffset = zoom ? item.enterProgressOffset : item.leadInProgressOffset;
    const returnOffset = zoom ? item.exitProgressOffset : item.returnProgressOffset;
    const weight = (time: number) => (enter > 0.0001 && time < enter ? phase(enterOffset, time / enter) : 1);
    const falling = (time: number) => 1 - phase(returnOffset, Math.max(0, Math.min(1, time / returning)));
    let toValue = (w: number) => w;
    if (zoom) {
      const scale = finite(item.scale, 1);
      range = [Math.min(1, scale), Math.max(1, scale)];
      toValue = (w) => 1 + (scale - 1) * w;
      label = t("缩放倍数");
      animated = scale !== 1;
      summary = scale === 1 ? t("恒定 1×，无缩放变化") : t("1× → {scale}×；{transition}", { scale: numberLabel(scale), transition: enter <= 0.0001 ? t("无过渡，片段内保持") : t("平滑进入与恢复") });
    } else {
      label = kind === "screenMotions" ? t("屏幕运镜插值权重") : t("摄像头运镜插值权重");
      summary = t("目标位置、缩放等属性使用此权重插值；{tail}", { tail: returning > 0 ? t("片段结束后回落 {seconds} 秒", { seconds: numberLabel(returning) }) : t("片段结束后保持目标值") });
    }
    evaluate = (time) => toValue(weight(time));
    if (animated && enter > 0.0001) phaseTimes.push([enter, t("进入完成")]);
    if (animated && returning > 0) {
      const tailBoundaries = boundaries(returning, [[0, t("回落开始")], [returning, t("回落完成")]]);
      tail = { duration: returning, boundaries: tailBoundaries,
        points: sample(returning, count, time => toValue(falling(time)), range, tailBoundaries) };
    }
  } else {
    if (kind === "stickers") {
      // The sticker as the scene draws it (entrance, then exit; macOS curves).
      const opacity = clamp01(finite(item.opacity, 1));
      const animation = item.animation || "fade";
      const enter = Math.max(0, finite(item.enterDuration, transition)), exit = Math.max(0, finite(item.exitDuration, transition));
      const sticker: Sticker = {
        id: "preview", start: 0, duration, sourcePath: "", x: finite(item.x, 0.5), y: finite(item.y, 0.5), width: 0.3, rotation: 0, opacity,
        animation, exitAnimation: item.exitAnimation, animationCurve: item.animationCurve ?? "swift", customCurve: item.customCurve, enterDuration: enter, exitDuration: exit,
        cornerRadius: 0, borderWidth: 0, borderColor: "#FFFFFF", shadowOpacity: 0, shadowRadius: 0, shadowOffsetX: 0, shadowOffsetY: 0,
        backdropBlur: 0, backdropBlurIncludesCamera: false, hidesScreen: false, hidesCamera: false, layer: 0,
      };
      const shown = (time: number) => stickersAt({ stickers: [sticker] } as unknown as Project, Math.min(time, duration * (1 - 1e-12))).stickers[0];
      const horizontal = animation === "slideLeft" || animation === "slideRight" || /^slide(Top|Bottom)/.test(animation);
      label = t("贴图透明度");
      if (animation === "pop") {
        evaluate = (time) => shown(time)?.scale ?? 1;
        label = t("弹出缩放");
        summary = t("0.72× → 1×，同时淡入淡出");
      } else if (animation.startsWith("slide")) {
        evaluate = (time) => (horizontal ? shown(time)?.x : shown(time)?.y) ?? 0;
        label = horizontal ? t("贴图水平位置") : t("贴图垂直位置");
        summary = t("从画面外滑入，再滑出画面；同时淡入淡出");
      } else if (animation === "none") {
        evaluate = () => opacity;
        animated = false;
        summary = t("无动画，保持设定透明度");
      } else {
        evaluate = (time) => shown(time)?.opacity ?? 0;
        summary = t("淡入 → {opacity}% 不透明度 → 淡出", { opacity: numberLabel(opacity * 100) });
      }
      const values: number[] = [];
      for (let i = 0; i <= 64; i++) values.push(evaluate((duration * i) / 64));
      const low = Math.min(...values), high = Math.max(...values);
      range = high > low ? [low, high] : [Math.min(low, 0), Math.max(high, 1)];
      if (animation === "fade" || animation === "none") range = [0, 1];
      if (enter + exit <= 0 && animation !== "none") {
        animated = false;
        summary = t("无过渡，保持{opacity}% 不透明度", { opacity: numberLabel(opacity * 100) });
      }
      const k = enter + exit > duration && enter + exit > 0 ? duration / (enter + exit) : 1;
      if (animated && enter > 0) phaseTimes.push([enter * k, t("进入完成")]);
      if (animated && exit > 0) phaseTimes.push([duration - exit * k, t("退出开始")]);
    } else if (redaction.transitionStyle !== "none") {
      if (redaction.transitionIn > 0) phaseTimes.push([Math.min(redaction.transitionIn, duration), t("进入完成")]);
      if (redaction.transitionOut > 0) phaseTimes.push([Math.max(duration - redaction.transitionOut, 0), t("退出开始")]);
    } else {
      summary = t("无过渡，遮罩全程显示");
    }
  }
  const divisions = boundaries(duration, phaseTimes);
  const points = sample(duration, count, evaluate, range, divisions);
  return { label, summary, clipDuration: duration, valueRange: range, points, boundaries: divisions,
    constant: points.every(point => Math.abs(point.value - points[0].value) < 1e-12), ...(tail ? { tail } : {}) };
}
