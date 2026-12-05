// Timeline track order (a UI preference) and disabled tracks (a project setting:
// a disabled track's items stay in the project but are left out of preview and export).
import { totalDuration, type Project } from "./model";
import type { EffectKind } from "./TimelineEffectTracks";

export const DEFAULT_TRACK_ORDER: readonly EffectKind[] = [
  "zooms", "subtitles", "screenMotions", "stickers", "redactions", "music", "cameraMotions",
];
const ORDER_KEY = "dogsc-track-order-v3";

/** Keep known kinds once each, in the stored order, appending any new kinds. */
export function normalizeTrackOrder(value: unknown): EffectKind[] {
  const stored = Array.isArray(value) ? value.filter((kind): kind is EffectKind => DEFAULT_TRACK_ORDER.includes(kind as EffectKind)) : [];
  return [...new Set([...stored, ...DEFAULT_TRACK_ORDER])];
}
export function loadTrackOrder(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage) {
  try { return normalizeTrackOrder(JSON.parse(storage?.getItem(ORDER_KEY) || "null")); }
  catch { return [...DEFAULT_TRACK_ORDER]; }
}
export function saveTrackOrder(order: readonly EffectKind[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  storage?.setItem(ORDER_KEY, JSON.stringify(order));
}
/** Move `kind` to the position of `target` (before it when moving up, after it when moving down). */
export function moveTrack(order: readonly EffectKind[], kind: EffectKind, target: EffectKind): EffectKind[] {
  const from = order.indexOf(kind), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return [...order];
  const next = order.filter(item => item !== kind);
  next.splice(to, 0, kind);
  return next;
}

export function disabledTracks(project: Pick<Project, "disabledTracks"> | null): EffectKind[] {
  const value = project?.disabledTracks;
  return Array.isArray(value) ? value.filter((kind): kind is EffectKind => DEFAULT_TRACK_ORDER.includes(kind as EffectKind)) : [];
}
/** The project as rendered: disabled tracks are emptied (the stored project keeps them). */
export function withoutDisabledTracks<T extends Project | null>(project: T): T {
  const disabled = disabledTracks(project);
  if (!project || !disabled.length) return project;
  const next = { ...project, renderDuration: totalDuration(project) } as Project;
  for (const kind of disabled) (next as Record<string, unknown>)[kind] = [];
  return next as T;
}
