import type { Segment } from "./model";

/** Resolve a drag selection in timeline order, never selection/click order. */
export function clipDragIds(segments: readonly Segment[], selectedIds: readonly string[], pressedId: string): string[] {
  if (!segments.some(segment => segment.id === pressedId)) return [];
  const chosen = new Set(selectedIds.includes(pressedId) ? selectedIds : [pressedId]);
  return segments.filter(segment => chosen.has(segment.id)).map(segment => segment.id);
}

/** Index among NON-moving clips; centers stay in the original timeline. */
export function clipGroupInsertionIndex(segments: readonly Segment[], movingIds: readonly string[], dropTime: number): number {
  if (!Number.isFinite(dropTime)) throw new RangeError("dropTime must be finite");
  const moving = checkedIds(segments, movingIds);
  let clock = 0, insertion = 0;
  for (const segment of segments) {
    clock = Math.max(clock, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
    if (!Number.isFinite(duration) || duration < 0 || segment.playbackRate <= 0)
      throw new RangeError("Invalid segment duration or playback rate");
    if (!moving.has(segment.id) && dropTime >= clock + duration / 2) insertion++;
    clock += duration;
  }
  return insertion;
}

function checkedIds(segments: readonly Segment[], ids: readonly string[]): Set<string> {
  const moving = new Set(ids);
  if (!moving.size || moving.size !== ids.length || ids.some(id => !segments.some(segment => segment.id === id)))
    throw new RangeError("Moving segments must be unique and present in the timeline");
  return moving;
}

/** Pure stable group move. Noncontiguous clips become one contiguous group. */
export function reorderClipGroup(segments: readonly Segment[], ids: readonly string[], toIndex: number): Segment[] {
  const moving = checkedIds(segments, ids);
  const remaining = segments.filter(segment => !moving.has(segment.id));
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > remaining.length)
    throw new RangeError("Group insertion index is outside the remaining timeline");
  remaining.splice(toIndex, 0, ...segments.filter(segment => moving.has(segment.id)));
  return remaining;
}
