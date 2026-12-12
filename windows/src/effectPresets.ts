import { t } from "./i18n";
import { inheritGraphicTheme } from "./presentationThemes";
import { outputPointerSegments } from "./autoZoom";
import { buildChapters } from "./chapterBar";
import { resolveKeystrokes } from "./keystrokeHud";
import { totalDuration, type Project } from "./model";
import {planeAt} from "./followGeometry";
import { calloutFollowPatch, makeCallout, mapOverlayPoint, type CalloutOverlay } from "./visualOverlays";
import { resolveCanvasRatio } from "./canvasRatio";
import { FAMILIES, PURPOSES, type Family, type Purpose, type GraphicPreset } from "./graphicStyle";
export * from "./graphicStyle";

const defaults = {
  text: "输入文字",
  guide: "看这里",
  step: "调整曝光",
  keys: "Ctrl + S",
  chapter: "保存项目",
};
export function builtin(family: Family, purpose: Purpose): GraphicPreset {
  return {
    version: 1,
    name: purpose === "text" ? PURPOSES.text : FAMILIES[family].label + " · " + PURPOSES[purpose],
    text: defaults[purpose],
    accent: purpose === "text" ? "#FFFFFF" : FAMILIES[family].color,
    style: {
      family,
      purpose,
      scale: 1,
      rotation: 0,
      opacity: 1,
      motion: purpose === "text" ? "still" : ["note", "print"].includes(family) ? "lively" : "gentle",
      surface: "contrast",
      binding: "manual",
    },
  };
}
export const FREE_TEXT = builtin("ink", "text");
export const BUILTINS = [
  FREE_TEXT,
  ...(["guide", "step", "keys", "chapter"] as Purpose[]).flatMap((purpose) =>
    (Object.keys(FAMILIES) as Family[]).map((f) => builtin(f, purpose)),
  ),
];

export const EFFECT_MIME = "application/x-dogsc-effect";
export function latestClick(project: Project, time: number) {
  const segment = outputPointerSegments(project).find((s) => time >= s.start && time < s.end);
  return segment?.events.filter((e) => e.click && e.time <= time && time - e.time <= 5).at(-1);
}
export function screenPointOnCanvas(project: Project, time: number, point: { x: number; y: number }) {
  const h = 1080,
    w = Math.round((h * resolveCanvasRatio(project.canvas, project.width, project.height)) / 2) * 2;
  const [x, y] = mapOverlayPoint(project, time, w, h, point.x, point.y, true);
  return { x: x / w, y: y / h };
}
export function createGraphic(
  project: Project,
  time: number,
  preset: GraphicPreset = FREE_TEXT,
  point?: { x: number; y: number },
): CalloutOverlay {
  const total = totalDuration(project);
  const start = Math.max(0, Math.min(time, Math.max(0, total - 1 / Math.max(1, project.fps))));
  const style = structuredClone(preset.style);
  const guide = style.purpose === "guide";
  const item = makeCallout(start, total, guide ? "arrow" : "pill");
  item.start = start;
  item.duration = total > 0 ? Math.min(3.5, total - start) : 3.5;
  item.graphic = style;
  item.accentColor = preset.accent;
  item.text = BUILTINS.includes(preset) ? t(preset.text) : preset.text;
  item.attachToScreen = false;
  item.x = point?.x ?? (guide ? 0.64 : 0.5);
  item.y = point?.y ?? (guide ? 0.31 : 0.5);
  if (guide) {
    const click = latestClick(project, start);
    const at = click ? screenPointOnCanvas(project, start, click) : null;
    if (at && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1) {
      item.targetX = at.x;
      item.targetY = at.y;
      if (!point) {
        item.x = at.x > 0.5 ? 0.31 : 0.69;
        item.y = at.y > 0.5 ? 0.32 : 0.68;
      }
    }
  }
  if(guide && planeAt(project,start))Object.assign(item,calloutFollowPatch(project,item,start,true));
  if (style.purpose === "step")
    item.badgeNumber =
      1 +
      (project.overlays ?? []).filter((o) => o.kind === "callout" && o.graphic?.purpose === "step").length;
  if (
    BUILTINS.includes(preset) &&
    style.purpose === "chapter" &&
    buildChapters(project).some((ch) => start >= ch.start && start < ch.end)
  )
    style.binding = "chapter";
  if (BUILTINS.includes(preset) && style.purpose === "keys") {
    const key = resolveKeystrokes(project)
      .filter((e) => e.kind === "shortcut" && e.time <= start && start - e.time < 5)
      .at(-1);
    if (key) item.text = key.label;
  }
  if (preset === FREE_TEXT) inheritGraphicTheme(project, item);
  return item;
}

/** Preserve content, geometry, tracking and event bindings when changing a look. */
export function replaceLook(item: CalloutOverlay, preset: GraphicPreset) {
  const old = item.graphic;
  const purpose =
    old?.purpose ?? (item.variant === "arrow" ? "guide" : item.variant === "badge" ? "step" : "chapter");
  const custom =
    old &&
    item.accentColor &&
    item.accentColor !== FAMILIES[old.family].color &&
    item.accentColor !== "#FFFFFF";
  item.graphic = {
    ...structuredClone(preset.style),
    purpose,
    binding: old?.binding ?? "manual",
    scale: old?.scale ?? preset.style.scale,
    rotation: old?.rotation ?? preset.style.rotation,
  };
  if (!custom) item.accentColor = preset.accent;
  item.variant = purpose === "guide" ? "arrow" : "pill";
}
export function presetOf(item: CalloutOverlay, name: string): GraphicPreset {
  if (!item.graphic) throw Error(t("请选择一个图文组件"));
  return {
    version: item.graphic.component ? 2 : 1,
    name,
    text: item.text,
    accent: item.accentColor ?? FAMILIES[item.graphic.family].color,
    style: structuredClone(item.graphic),
  };
}
