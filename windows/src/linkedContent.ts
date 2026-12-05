import { clipRanges as bounds, type Project } from "./model";

/** Only trim/rate transactions call this. Resolve both anchors from the original
 * project, so every drag frame uses the same alignment, including across clips. */
export function followAlignedContent(before: Project, after: Project): void {
  if (before.segments.length !== after.segments.length ||
      before.segments.some((s, i) => s.id !== after.segments[i].id)) return;
  const oldBounds = bounds(before.segments), newBounds = bounds(after.segments);
  const tolerance = .5 / Math.max(1, before.fps) + 1e-9;
  const nearest = (time: number, edge: "start" | "end") => {
    let index = -1, distance = Infinity;
    oldBounds.forEach((range, i) => {
      const gap = Math.abs(range[edge] - time);
      if (gap <= tolerance && gap < distance) { index = i; distance = gap; }
    });
    return index;
  };
  for (const kind of ["subtitles", "stickers"] as const) {
    for (const item of after[kind] || []) {
      const original = before[kind]?.find(value => value.id === item.id);
      if (!original) continue;
      const first = nearest(original.start, "start");
      const last = nearest(original.start + original.duration, "end");
      if (first < 0 || last < first) continue;
      item.start = newBounds[first].start;
      item.duration = newBounds[last].end - item.start;
    }
  }
}

/** Select a retained output frame, never the following clip at an exclusive out point. */
export function trimPreviewTime(project: Project, id: string, edge: "start" | "end"): number {
  const index = project.segments.findIndex(s => s.id === id);
  if (index < 0) return 0;
  const range = bounds(project.segments)[index], fps = Math.max(1, Math.round(project.fps));
  const first = Math.round(range.start * fps), end = Math.round(range.end * fps);
  return (edge === "start" ? first : Math.max(first, end - 1)) / fps;
}
