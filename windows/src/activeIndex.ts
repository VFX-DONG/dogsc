/** Follow half-open cue intervals in either direction. Sorting only the active
 * indices preserves authored overlap order while long subtitle lists stay off
 * the per-frame path. Rebuild when the immutable project changes. */
export function activeIndex(items: readonly { start: number; duration: number }[]) {
  const edges = items
    .flatMap(({ start, duration }, index) =>
      duration > 0
        ? [
            { at: start, index, enter: true },
            { at: start + duration, index, enter: false },
          ]
        : [],
    )
    .sort((a, b) => a.at - b.at);
  const active = new Set<number>();
  let cursor = 0,
    indices: number[] = [];
  return (time: number) => {
    const before = cursor;
    while (cursor < edges.length && edges[cursor].at <= time) {
      const { index, enter } = edges[cursor++];
      if (enter) active.add(index);
      else active.delete(index);
    }
    while (cursor > 0 && edges[cursor - 1].at > time) {
      const { index, enter } = edges[--cursor];
      if (enter) active.delete(index);
      else active.add(index);
    }
    if (cursor !== before) indices = [...active].sort((a, b) => a - b);
    return indices;
  };
}
