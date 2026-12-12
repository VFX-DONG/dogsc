import { placeMarker, type Project } from "../../model";

export type TimingTarget = { id: string; start: number; duration?: number };
export type TimingField = "start" | "duration";

export function timingStep(fps: number, shift: boolean, ctrl: boolean) {
  return shift ? 1 / Math.max(1, fps) : ctrl ? 1 : 0.1;
}

export function changeTiming(p: Project, target: TimingTarget, field: TimingField, value: number) {
  if (!Number.isFinite(value)) return;
  if (target.duration !== undefined) {
    const item = p.subtitles?.find(s => s.id === target.id);
    if (item) item[field] = Math.max(field === "duration" ? 1 / Math.max(1, p.fps) : 0, value);
    return;
  }
  const marker = p.markers.find(m => m.id === target.id);
  if (marker) placeMarker(marker, value);
}

export function parseStamp(raw: string) {
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(raw.trim())) return null;
  const parts = raw.trim().split(":").map(Number);
  if (parts.slice(1).some(n => n >= 60)) return null;
  const time = parts.reduce((sum, n) => sum * 60 + n, 0);
  return Number.isFinite(time) ? time : null;
}

// The gaps share a single boundary, regardless of their duration on the timeline.
export function railPosition(rows: readonly TimingTarget[], time: number) {
  let low = 0, high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].start <= time) low = mid + 1;
    else high = mid;
  }
  const index = low - 1;
  if (index < 0) return { index, progress: 0, active: false };
  const row = rows[index];
  const span = Math.min(row.duration ?? 0, (rows[index + 1]?.start ?? Infinity) - row.start);
  const progress = span > 0 ? Math.min(1, (time - row.start) / span) : 1;
  return { index, progress, active: row.duration === undefined || progress < 1 };
}
