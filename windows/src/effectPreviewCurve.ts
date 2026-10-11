import { envelope, motionAmount, smoothstep } from "./scene";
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
export function effectPreviewCurve(kind: EffectKind, item: EffectPreviewItem, sampleCount = 33): EffectPreviewCurve {
  const duration = item.duration;
  if (!Number.isFinite(duration) || duration <= 0) return {
    label: t("无效时间范围"), summary: t("效果时长必须为正数"), clipDuration: 0,
    valueRange: [0, 1], points: [], boundaries: [], constant: true,
  };
  const count = Math.max(2, Math.min(129, Math.floor(finite(sampleCount, 33))));
  const transition = Math.max(0, finite(item.transition, 0));
  const ramp = Math.min(transition, duration / 2);
  // At a zero-ramp clip end, show the left limit, since removal belongs to the
  // next clip. Nonzero ramps genuinely reach zero at the end.
  const amount = (time: number) => ramp === 0 ? 1 : envelope(time, 0, duration, transition);
  let evaluate: (time: number) => number = amount;
  let range: [number, number] = [0, 1];
  let label = t("遮罩透明度"), summary = t("遮罩显现强度；模糊半径保持设定值");
  let animated = true;
  let phaseTimes: Array<[number, string]> = [[0, t("开始")], [duration, t("结束")]];
  let tail: EffectPreviewCurve["tail"];

  if (kind === "screenMotions" || kind === "cameraMotions") {
    const enter = Math.min(transition, duration);
    const returning = Math.max(0, finite(item.returnDuration, 0));
    label = kind === "screenMotions" ? t("屏幕运镜插值权重") : t("摄像头运镜插值权重");
    summary = t("目标位置、缩放等属性使用此权重插值；{tail}", { tail: returning > 0 ? t("片段结束后回落 {seconds} 秒", { seconds: numberLabel(returning) }) : t("片段结束后保持目标值") });
    evaluate = time => motionAmount(time, 0, duration, transition, returning);
    if (enter > 0) phaseTimes.push([enter, t("进入完成")]);
    if (returning > 0) {
      const tailBoundaries = boundaries(returning, [[0, t("回落开始")], [returning, t("回落完成")]]);
      tail = { duration: returning, boundaries: tailBoundaries,
        points: sample(returning, count, time => motionAmount(duration + time, 0, duration, transition, returning), range, tailBoundaries) };
    }
  } else {
    if (kind === "zooms") {
      const scale = finite(item.scale, 1);
      range = [Math.min(1, scale), Math.max(1, scale)];
      label = t("缩放倍数");
      // sceneAt uses an inclusive endpoint and a 1e-9 zero-ramp threshold.
      evaluate = time => 1 + (scale - 1) * (ramp <= 1e-9 ? 1 : smoothstep(Math.min(time / ramp, (duration - time) / ramp)));
      animated = scale !== 1 && ramp > 1e-9;
      summary = scale === 1 ? t("恒定 1×，无缩放变化") : t("1× → {scale}×；{transition}", { scale: numberLabel(scale), transition: ramp <= 1e-9 ? t("无过渡，片段内保持") : t("平滑进入与恢复") });
    } else if (kind === "stickers") {
      const opacity = clamp01(finite(item.opacity, 1));
      const animation = item.animation || "fade";
      label = t("贴图透明度");
      if (animation === "none") {
        evaluate = () => opacity; animated = false; summary = t("无动画，保持设定透明度");
      } else if (animation === "pop") {
        range = [0.75, 1]; evaluate = time => 0.75 + 0.25 * amount(time);
        label = t("弹出缩放"); summary = t("0.75× → 1×，同时淡入淡出");
      } else if (["slideLeft", "slideRight", "slideUp", "slideDown"].includes(animation)) {
        const horizontal = animation === "slideLeft" || animation === "slideRight";
        const target = finite(horizontal ? item.x : item.y, 0.5);
        const offset = animation === "slideLeft" || animation === "slideUp" ? -0.2 : 0.2;
        range = [Math.min(target, target + offset), Math.max(target, target + offset)];
        evaluate = time => target + offset * (1 - amount(time));
        label = horizontal ? t("贴图水平位置") : t("贴图垂直位置");
        const direction = ({ slideLeft: "左", slideRight: "右", slideUp: "上", slideDown: "下" } as Record<string, string>)[animation];
        summary = t("从{direction}侧滑入，返回原侧退出；同时淡入淡出", { direction: t(direction) });
      } else {
        evaluate = time => opacity * amount(time);
        summary = t("淡入 → {opacity}% 不透明度 → 淡出", { opacity: numberLabel(opacity * 100) });
      }
      if (ramp === 0 && animation !== "none") summary = animation === "pop" ? t("无过渡，保持 1× 缩放与{opacity}% 不透明度", { opacity: numberLabel(opacity * 100) }) : animation.startsWith("slide") ? t("无过渡，保持设定位置及{opacity}% 不透明度", { opacity: numberLabel(opacity * 100) }) : t("无过渡，保持{opacity}% 不透明度", { opacity: numberLabel(opacity * 100) });
    }
    if (animated && ramp > 0) phaseTimes.push([ramp, t("进入完成")], [duration - ramp, t("退出开始")]);
  }
  const divisions = boundaries(duration, phaseTimes);
  const points = sample(duration, count, evaluate, range, divisions);
  return { label, summary, clipDuration: duration, valueRange: range, points, boundaries: divisions,
    constant: points.every(point => Math.abs(point.value - points[0].value) < 1e-12), ...(tail ? { tail } : {}) };
}
