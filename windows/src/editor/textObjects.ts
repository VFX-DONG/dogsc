import type { Project } from "../model";
import { recordingMarkerRows } from "../timelineAssistModel";

export type TextTab = "subtitles" | "bookmarks";
export type NameMode = "same" | "number" | "prefix" | "suffix";
export interface TextMenu {
  x: number;
  y: number;
  id?: string;
  time?: number;
  ruler?: boolean;
  stack?: string[];
}
export type Modifiers = { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };

export function selectRows(order: string[], current: string[], anchor: string | undefined, id: string, keys: Modifiers) {
  const additive = keys.ctrlKey || keys.metaKey;
  const ids = [...new Set(order)];
  const first = ids.indexOf(anchor ?? current[0]), last = ids.indexOf(id);
  if (keys.shiftKey && first >= 0 && last >= 0) {
    const range = ids.slice(Math.min(first, last), Math.max(first, last) + 1);
    return additive ? [...new Set([...current, ...range])] : range;
  }
  if (!additive) return [id];
  return current.includes(id) ? current.filter(value => value !== id) : [...current, id];
}

export function emptyTextIds(p: Project, tab: TextTab) {
  // A source bookmark may occur more than once. Never delete trimmed-away or
  // other timeline bookmarks merely because they aren't in the filtered list.
  if (tab === "subtitles") return (p.subtitles ?? []).filter(s => !s.text.trim()).map(s => s.id);
  const visible = new Set(recordingMarkerRows(p).map(row => row.markerId));
  return p.markers.filter(m => visible.has(m.id) && !m.name?.trim()).map(m => m.id);
}

export function renamedMarkers(p: Project, ids: string[], mode: NameMode, text: string) {
  const selected = new Set(ids);
  const names = new Map(p.markers.map(m => [m.id, m.name ?? ""]));
  const result = new Map<string, string>();
  for (const { markerId: id } of recordingMarkerRows(p)) {
    if (!selected.has(id) || result.has(id)) continue;
    const old = names.get(id) ?? "";
    const next = mode === "prefix" ? text + old : mode === "suffix" ? old + text :
      mode === "number" ? [text.trim(), result.size + 1].filter(Boolean).join(" ") : text;
    result.set(id, next);
  }
  return result;
}
