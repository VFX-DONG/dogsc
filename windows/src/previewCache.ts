import type { Project } from "./model";
import { resolveSource } from "./projectSources";

export type CacheRange = [number, number];
export interface CachedSourceRanges { path: string; sourceStart?: number | null; ranges: CacheRange[] }
const pathKey = (path: string) => path.replace(/^\\\\\?\\/, "").replaceAll("\\", "/").toLowerCase();

function merge(ranges: CacheRange[]): CacheRange[] {
  const result: CacheRange[] = [];
  for (const [start, end] of ranges.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((a, b) => a[0] - b[0])) {
    const last = result[result.length - 1];
    if (last && start <= last[1] + 1e-6) last[1] = Math.max(last[1], end);
    else result.push([start, end]);
  }
  return result;
}
function intersect(a: CacheRange[], b: CacheRange[]): CacheRange[] {
  const result: CacheRange[] = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const start = Math.max(a[i][0], b[j][0]), end = Math.min(a[i][1], b[j][1]);
    if (end > start) result.push([start, end]);
    if (a[i][1] < b[j][1]) i++; else j++;
  }
  return result;
}

/** Map source cache onto the current edit, including repeats, trims and speed. */
export function timelineCacheRanges(project: Project | null, sources: CachedSourceRanges[]): CacheRange[] {
  if (!project) return [];
  const indexed = new Map<string, CachedSourceRanges[]>();
  for (const source of sources) {
    const key = pathKey(source.path);
    indexed.set(key, [...(indexed.get(key) || []), source]);
  }
  const result: CacheRange[] = [];
  const fps = Math.max(1, Math.round(project.fps));
  let clock = 0;
  for (const segment of project.segments) {
    clock = Math.max(clock, segment.start ?? 0);
    const start = Math.round(clock * fps) / fps;
    clock += segment.sourceDuration / segment.playbackRate;
    const end = Math.round(clock * fps) / fps;
    if (end <= start) continue;
    const source = resolveSource(project, segment);
    const files = source.screens && source.screens.length > 1
      ? source.screens.map((screen, index) => index ? screen.sourcePath : source.sourcePath) : [source.sourcePath];
    let available: CacheRange[] = [[segment.sourceStart, segment.sourceStart + (end - start) * segment.playbackRate]];
    for (const file of files) {
      const cached = (indexed.get(pathKey(file)) || []).filter(item => item.sourceStart == null || Math.abs(item.sourceStart - segment.sourceStart) < 1e-6);
      available = intersect(available, merge(cached.flatMap(item => item.ranges)));
    }
    result.push(...available.map(([a, b]): CacheRange => [start + (a - segment.sourceStart) / segment.playbackRate, start + (b - segment.sourceStart) / segment.playbackRate]));
  }
  return merge(result);
}
