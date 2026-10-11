import type { Project } from "./model";
import { t } from "./i18n";

export function selectTimelineClips(order: readonly string[], current: readonly string[], anchor: string, id: string, toggle: boolean, range: boolean) {
  if (!order.includes(id)) return { ids: current.filter(value => order.includes(value)), anchor };
  if (range && order.includes(anchor)) {
    const a = order.indexOf(anchor), b = order.indexOf(id);
    const span = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { ids: order.filter(value => span.includes(value) || (toggle && current.includes(value))), anchor };
  }
  const ids = toggle ? order.filter(value => value === id ? !current.includes(value) : current.includes(value)) : [id];
  return { ids, anchor: id };
}
export function applyClipPlacementMode(project: Project, ids: readonly string[], mode: "fit" | "fill" | "original") {
  if (mode !== "fit" && mode !== "fill" && mode !== "original") throw Error(t("未知的素材缩放模式"));
  for (const segment of project.segments.filter(segment => ids.includes(segment.id)))
    segment.placement = { mode, scale: 1, positionX: 0.5, positionY: 0.5 };
}
