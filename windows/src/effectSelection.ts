import { isContentTrack, type Project } from "./model";
import type { EffectKind, TrackEffect } from "./TimelineEffectTracks";
import { t } from "./i18n";
import { isTrackLocked } from "./trackLayout";

export interface EffectSelection { kind: EffectKind; id: string }
export const EFFECT_KINDS: readonly EffectKind[] = [
  "zooms", "screenMotions", "cameraMotions", "stickers", "redactions", "music", "subtitles", "overlays",
];
const key = (effect: EffectSelection) => JSON.stringify([effect.kind, effect.id]);

/** Track order first, chronological (stable) order inside each track. */
export function effectSelectionOrder(project: Project | null): EffectSelection[] {
  return EFFECT_KINDS.filter(kind => !isTrackLocked(project, kind)).flatMap(kind => [...(project?.[kind] || [])]
    .sort((a, b) => a.start - b.start)
    .map(item => ({ kind, id: item.id })));
}

export function selectTimelineEffects(
  order: readonly EffectSelection[], current: readonly EffectSelection[],
  anchor: EffectSelection | null, target: EffectSelection,
  toggle: boolean, range: boolean,
): { effects: EffectSelection[]; anchor: EffectSelection | null } {
  const currentKeys = new Set(current.map(key));
  const targetIndex = order.findIndex(value => key(value) === key(target));
  const anchorIndex = anchor ? order.findIndex(value => key(value) === key(anchor)) : -1;
  if (targetIndex < 0) return {
    effects: order.filter(value => currentKeys.has(key(value))),
    anchor: anchorIndex < 0 ? null : anchor,
  };
  if (range && anchorIndex >= 0) {
    const first = Math.min(anchorIndex, targetIndex), last = Math.max(anchorIndex, targetIndex);
    return {
      effects: order.filter((value, index) => (index >= first && index <= last)
        || (toggle && currentKeys.has(key(value)))),
      anchor,
    };
  }
  return {
    effects: toggle ? order.filter(value => key(value) === key(target)
      ? !currentKeys.has(key(value)) : currentKeys.has(key(value))) : [order[targetIndex]],
    anchor: order[targetIndex],
  };
}

function selectedItems(project: Project, selection: readonly EffectSelection[]): TrackEffect[] {
  const keys = new Set(selection.map(key));
  return EFFECT_KINDS.flatMap(kind => (project[kind] || [])
    .filter(item => keys.has(key({ kind, id: item.id }))));
}

/** Mutates an editor transaction's project copy. All members move by one delta;
 * transitions, durations, relative timing and unselected effects are untouched.
 * Validate the entire group before writing, so rejected edits are transactional.
 */
export function moveSelectedEffects(
  project: Project, selection: readonly EffectSelection[], delta: number, totalDuration: number,
): number {
  if (!Number.isFinite(delta) || !Number.isFinite(totalDuration) || totalDuration < 0)
    throw Error(t("效果移动距离或时间轴时长无效"));
  const items = selectedItems(project, selection);
  if (!items.length) return 0;
  if (items.some(item => !Number.isFinite(item.start) || !Number.isFinite(item.duration) || item.duration <= 0))
    throw Error(t("效果时间范围无效"));
  const min = Math.min(...items.map(item => item.start));
  const bounded = selectedItems(project, selection.filter(item => !isContentTrack(item.kind)));
  const max = Math.max(-Infinity, ...bounded.map(item => item.start + item.duration));
  const lower = -min, upper = totalDuration - max;
  if (lower > upper) throw Error(t("选中效果的整体范围超出时间轴，无法整组移动"));
  const applied = Math.max(lower, Math.min(upper, delta));
  for (const item of items) item.start += applied;
  return applied;
}

/** Batch removal from one transaction; IDs are scoped to their effect kind. */
export function deleteSelectedEffects(project: Project, selection: readonly EffectSelection[]): number {
  const keys = new Set(selection.map(key));
  let count = 0;
  for (const kind of EFFECT_KINDS) {
    if (isTrackLocked(project, kind)) continue;
    const items: TrackEffect[] = project[kind] || [];
    // Splice preserves each track's specific item type and the array identity.
    for (let i = items.length - 1; i >= 0; i--) {
      if (keys.has(key({ kind, id: items[i].id }))) { items.splice(i, 1); count++; }
    }
  }
  return count;
}
