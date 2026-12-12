import {
  clipRanges,
  placeMarker,
  defaults,
  videoDuration,
  uid,
  type Project,
  type Segment,
  type SegmentPlacement,
  type SourceAsset,
  type ScreenMotion,
  type Zoom,
  type Redaction,
} from "./model";
import { reorderClipGroup } from "./clipReorderGeometry";
import { motionOf, requestedEnter, requestedExit } from "./motion";
import { cloneProject } from "./projectClone";
import { t } from "./i18n";
import { followAlignedContent } from "./linkedContent";
import { remapCopiedTransitions } from "./videoTransitions";

/** Copy a legacy source without embedding its timeline or workspace identity. */
function legacySource(project: Project): SourceAsset {
  const {
    sources: _sources,
    segments: _segments,
    canvas: _canvas,
    zooms: _zooms,
    markers: _markers,
    cursor: _cursor,
    intro: _intro,
    screenMotions: _screenMotions,
    cameraMotions: _cameraMotions,
    stickers: _stickers,
    redactions: _redactions,
    version: _version,
    workspaceProjectPath: _workspacePath,
    workspaceMain: _workspaceMain,
    packageRoot: _packageRoot,
    timelineLibrary: _timelineLibrary,
    ...source
  } = project;
  return {
    ...source,
    hasAudio: typeof project.hasAudio === "boolean" ? project.hasAudio : true,
    pointerEvents: project.pointerEvents || [],
    camera: { ...defaults.camera, ...project.camera },
    audio: { ...defaults.audio, ...project.audio },
  };
}

/** Explicit source ids must resolve; silently falling back could play the wrong recording. */
export function resolveSource(
  project: Project,
  segment: Pick<Segment, "sourceId">,
): SourceAsset {
  if (segment.sourceId == null) return legacySource(project);
  const source = project.sources?.find((item) => item.id === segment.sourceId);
  if (!source) throw new Error(`Unknown recording source ${segment.sourceId}`);
  return source;
}

/** Available sources, including an unpromoted legacy source when still referenced. */
export function projectSources(project: Project): SourceAsset[] {
  const sources = project.sources || [];
  if (project.libraryEmpty === true) return sources;
  if (
    sources.length &&
    !project.segments.some((segment) => segment.sourceId == null) &&
    !project.markers.some((marker) => marker.outputTime == null && marker.sourceId == null)
  )
    return sources;
  return [legacySource(project), ...sources];
}

export interface SegmentLayout { left: number; top: number; width: number; height: number }
function layoutForSource(
  project: Pick<Project, "width" | "height">,
  source: Pick<SourceAsset, "width" | "height">,
  segment?: Pick<Segment, "placement">,
): SegmentLayout {
  const placement = segment?.placement;
  const mode = placement?.mode ?? "fit", scale = placement?.scale ?? 1,
    positionX = placement?.positionX ?? .5, positionY = placement?.positionY ?? .5;
  if (![project.width, project.height, source.width, source.height].every(n => Number.isFinite(n) && n > 0)
    || !["fit", "fill", "original"].includes(mode) || !Number.isFinite(scale) || scale < .01 || scale > 10
    || ![positionX, positionY].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
    throw Error("Invalid segment placement");
  const fitX = project.width / source.width, fitY = project.height / source.height;
  const base = mode === "original" ? 1 : mode === "fill" ? Math.max(fitX, fitY) : Math.min(fitX, fitY);
  const width = source.width * base * scale, height = source.height * base * scale;
  return { left: (project.width - width) * positionX + (segment?.placement?.offsetX || 0)*project.width, top: (project.height - height) * positionY + (segment?.placement?.offsetY || 0)*project.height, width, height };
}
/** Source pixels placed in the fixed project pixel plane before global crop. */
export function segmentLayout(project: Project, segment: Pick<Segment, "sourceId" | "placement">): SegmentLayout {
  return layoutForSource(project, resolveSource(project, segment), segment);
}

/** The four-argument legacy helper keeps its centered contain behavior. */
export function sourcePoint(
  project: Pick<Project, "width" | "height">,
  source: Pick<SourceAsset, "width" | "height">,
  x: number,
  y: number,
  segment?: Pick<Segment, "placement">,
) {
  const { left, top, width, height } = layoutForSource(project, source, segment);
  const angle=(segment?.placement?.rotation||0)*Math.PI/180,dx=(x-.5)*width,dy=(y-.5)*height;
  return { x:(left+width/2+dx*Math.cos(angle)-dy*Math.sin(angle))/project.width,
    y:(top+height/2+dx*Math.sin(angle)+dy*Math.cos(angle))/project.height };
}

/** Keep the visible crop centre fixed in the project plane when changing the
 * transform. The saved offsets are used by both the GPU preview and export. */
export function placementAroundCrop(project: Project, segment: Segment, next: SegmentPlacement): SegmentPlacement {
  const crop = segment.crop;
  if (!crop || (crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1)) return next;
  const scale = segment.placement?.scale ?? 1;
  const rotation = segment.placement?.rotation ?? 0;
  if (scale === next.scale && rotation === (next.rotation ?? 0)) return next;
  const source = resolveSource(project, segment);
  const x = crop.x + crop.width / 2, y = crop.y + crop.height / 2;
  const before = sourcePoint(project, source, x, y, { placement: { ...next, scale, rotation } });
  const after = sourcePoint(project, source, x, y, { placement: next });
  return { ...next, offsetX: (next.offsetX ?? 0) + (before.x - after.x),
    offsetY: (next.offsetY ?? 0) + (before.y - after.y) };
}

type MappedEvents = NonNullable<Project["pointerEvents"]>;
// The mapped copy of a take's pointer recording only depends on the composition
// size, the take size and the clip placement; recordings are shared by reference
// across edits, so a small per-recording cache avoids remapping tens of
// thousands of events on every edit or playhead move into another clip.
const mappedPointerCache = new WeakMap<MappedEvents, Map<string, MappedEvents>>();
function mappedPointerEvents(
  project: Pick<Project, "width" | "height">,
  source: Pick<SourceAsset, "width" | "height" | "pointerEvents">,
  segment?: Pick<Segment, "placement">,
): MappedEvents {
  const raw = source.pointerEvents || [];
  const key = JSON.stringify([project.width, project.height, source.width, source.height, segment?.placement ?? null]);
  let entries = mappedPointerCache.get(raw);
  const hit = entries?.get(key);
  if (hit) return hit;
  const mapped = raw.map((event) => ({ ...event, ...sourcePoint(project, source, event.x, event.y, segment) }));
  if (!entries) { entries = new Map(); mappedPointerCache.set(raw, entries); }
  if (entries.size >= 8) entries.delete(entries.keys().next().value!);
  entries.set(key, mapped);
  return mapped;
}

/** Asset-local clocks and media with the shared composition and style preserved.
 * Pointer events here are mapped for UI use. Scene evaluation must interpolate
 * raw asset events first, then call sourcePoint to preserve smoothing thresholds.
 */
export function sourceProject(
  project: Project,
  segment: Pick<Segment, "sourceId" | "placement">,
): Project {
  const source = resolveSource(project, segment);
  const camera = { ...defaults.camera, ...source.camera };
  const audio = { ...defaults.audio, ...source.audio };
  return {
    ...project,
    sourcePath: source.sourcePath,
    duration: source.duration,
    fps: source.fps,
    hasAudio: source.hasAudio ?? true,
    pointerEvents: mappedPointerEvents(project, source, segment),
    camera: {
      ...defaults.camera,
      ...project.camera,
      sourcePath: camera.sourcePath,
      startOffset: camera.startOffset,
      sourceStartTime: camera.sourceStartTime,
      timeScale: camera.timeScale,
      sourceEndTime: camera.sourceEndTime,
      activeRanges: camera.activeRanges,
    },
    audio: {
      ...defaults.audio,
      ...project.audio,
      microphonePath: audio.microphonePath,
      microphoneOffset: audio.microphoneOffset,
    },
  };
}

export function promote(project: Project): Project {
  const next = cloneProject(project);
  next.sources ||= [];
  if (next.libraryEmpty === true) return next;
  if (
    !next.sources.length ||
    next.segments.some((segment) => segment.sourceId == null) ||
    next.markers.some((marker) => marker.outputTime == null && marker.sourceId == null)
  ) {
    const source = legacySource(next);
    if (next.sources.some((item) => item.id === source.id)) source.id = uid();
    next.sources.unshift(source);
    next.segments.forEach((segment) => {
      if (segment.sourceId == null) segment.sourceId = source.id;
    });
    next.markers.forEach((marker) => {
      if (marker.outputTime == null && marker.sourceId == null) marker.sourceId = source.id;
    });
  }
  // The screen group now lives on its source; the project plane becomes the output format.
  delete next.screens;
  next.version = 2;
  return next;
}

/** Browser counterpart of Rust append_recording: metadata only, no media rewrite. */
export function appendSources(
  project: Project | null,
  recording: Project,
): Project {
  for (const value of project ? [project, recording] : [recording]) {
    for (const segment of value.segments) resolveSource(value, segment);
    for (const marker of value.markers) if (marker.outputTime == null) resolveSource(value, marker);
  }
  if (!project) return promote(recording);
  if (recording.workspaceMain === true && recording.id === project.id)
    throw new Error("Cannot append the main timeline to itself");
  const next = promote(project),
    take = promote(recording);
  const sources = next.sources!,
    offset = videoDuration(next),
    mapping = new Map<string, string>();
  const hadCamera = sources.some((source) => !!source.camera?.sourcePath);
  for (const source of take.sources!) {
    const previousId = source.id;
    const existing = sources.find(
      (item) => item.id === source.id && item.sourcePath === source.sourcePath,
    );
    if (existing) {
      mapping.set(previousId, existing.id);
      continue;
    }
    if (sources.some((item) => item.id === source.id)) source.id = uid();
    mapping.set(previousId, source.id);
    sources.push(source);
  }
  if (sources.length) delete next.libraryEmpty;
  // A project created empty (drop or import into a new project) has no primary
  // media yet; saving resolves the primary path, so adopt the first source.
  if (!next.sourcePath && sources.length) next.sourcePath = sources[0].sourcePath;
  if (!hadCamera && sources.some((source) => !!source.camera?.sourcePath))
    next.camera = { ...defaults.camera, ...next.camera, enabled: true };
  const appendedClips = take.segments.map((segment) => ({
      ...structuredClone(segment),
      ...(segment.start == null ? {} : {start:offset+segment.start}),
      id: uid(),
      sourceId: mapping.get(segment.sourceId!)!,
    }));
  for (const s of take.stickers||[]) if (s.mediaSourceId) s.mediaSourceId=mapping.get(s.mediaSourceId)??s.mediaSourceId;
  remapCopiedTransitions(take.segments, appendedClips);
  next.segments.push(...appendedClips);
  next.markers.push(
    ...take.markers.map((marker) => ({
      ...marker,
      id: uid(),
      ...(marker.outputTime == null ? { sourceId: mapping.get(marker.sourceId!)! }
        : { outputTime: offset + marker.outputTime, sourceTime: offset + marker.outputTime }),
    })),
  );
  for (const kind of [
    "zooms",
    "screenMotions",
    "cameraMotions",
    "stickers",
    "redactions",
    "music",
    "subtitles",
  ] as const) {
    const additions = (take[kind] || []).map((effect) => ({
      ...effect,
      id: uid(),
      start: effect.start + offset,
    }));
    (next[kind] as { id: string; start: number }[] | undefined) ||= [];
    (next[kind] as { id: string; start: number }[]).push(...additions);
  }
  return next;
}

/** Move the contiguous new tail returned by native/browser append into an edit.
 * existingSegmentIds is the exact baseline order passed to append. A stale drop
 * anchor or changed prefix is rejected rather than silently inserting elsewhere.
 * Source clocks, asset metadata and segment identities are never rewritten.
 */
export function moveAppendedSegments(
  appended: Project,
  existingSegmentIds: readonly string[],
  beforeSegmentId?: string,
  existingMarkerCount?: number,
): Project {
  if (new Set(existingSegmentIds).size !== existingSegmentIds.length ||
      existingSegmentIds.some((id, index) => appended.segments[index]?.id !== id))
    throw new Error("Timeline changed before insertion; retry the drop");
  const existingCount = existingSegmentIds.length;
  if (appended.segments.slice(existingCount).some(segment => existingSegmentIds.includes(segment.id)))
    throw new Error("Appended segments must have new identities");
  const at = beforeSegmentId === undefined ? existingCount : existingSegmentIds.indexOf(beforeSegmentId);
  if (at < 0) throw new Error("Insertion segment no longer exists; retry the drop");
  const next = cloneProject(appended);
  if (at === existingCount || existingCount === appended.segments.length) return next;
  const prefix = next.segments.slice(0, at);
  const suffix = next.segments.slice(at, existingCount);
  const incoming = next.segments.slice(existingCount);
  const length = (segments: Segment[]) => segments.reduce((sum, segment) => sum + segment.sourceDuration / segment.playbackRate, 0);
  const insertion = length(prefix), oldDuration = insertion + length(suffix), addedDuration = length(incoming);
  // The old end can hold both an existing end bookmark and a new opening
  // bookmark. Use append order, never timestamp, to distinguish the two.
  if (existingMarkerCount != null) next.markers.forEach((marker, index) => {
    const time = marker.outputTime;
    if (time == null) return;
    if (index >= existingMarkerCount) placeMarker(marker, time - oldDuration + insertion);
    else if (time >= insertion - 1e-9) placeMarker(marker, time + addedDuration);
  });
  // Keep contiguous runs intact: an animation spanning several clips should
  // not acquire a new transition at every unchanged clip boundary.
  remapEffectTracks(next, [
    { oldStart: 0, oldEnd: insertion, newStart: 0 },
    { oldStart: oldDuration, oldEnd: oldDuration + addedDuration, newStart: insertion },
    { oldStart: insertion, oldEnd: oldDuration, newStart: insertion + addedDuration },
  ], false);
  next.segments = [...prefix, ...incoming, ...suffix];
  return next;
}

/** Browser convenience wrapper; native callers append using their scoped IPC
 * first, then use moveAppendedSegments on the returned project.
 */
export function insertSources(
  base: Project | null,
  incoming: Project,
  beforeSegmentId?: string,
): Project {
  return moveAppendedSegments(appendSources(base, incoming), base?.segments.map(segment => segment.id) || [], beforeSegmentId, base?.markers.length ?? 0);
}

/** Browser counterpart of RemoveSource. Only references are removed; source files stay intact. */
export function removeSource(project: Project, sourceId: string): Project {
  const next = promote(project);
  if (!next.sources!.some((source) => source.id === sourceId))
    throw new Error(`Unknown recording source ${sourceId}`);
  if (next.stickers?.some(s=>s.mediaSourceId===sourceId)) throw Error("Source is still used by an overlay");
  retainTimelineSegments(next, (segment) => segment.sourceId !== sourceId);
  next.markers = next.markers.filter((marker) => marker.outputTime != null || marker.sourceId !== sourceId);
  next.sources = next.sources!.filter((source) => source.id !== sourceId);
  if (!next.sources.length) next.libraryEmpty = true;
  return next;
}

/** Delete an edit while preserving the library and its source-clock bookmarks. */
export function removeTimelineSegment(
  project: Project,
  segmentId: string,
): Project {
  if (!project.segments.some((segment) => segment.id === segmentId))
    throw new Error(`Unknown timeline segment ${segmentId}`);
  const next = cloneProject(project);
  retainTimelineSegments(next, (segment) => segment.id !== segmentId);
  return next;
}

/** Non-destructive trim in source time, including restoring previously cut media.
 * Only effects belonging to the retained part of each old edit travel with it.
 */
export function trimTimelineSegment(
  project: Project,
  segmentId: string,
  start: number,
  end: number,
  anchorEnd = false,
): Project {
  const segment = project.segments.find(item => item.id === segmentId);
  if (!segment) throw new Error(`Unknown timeline segment ${segmentId}`);
  const limit = segment.freeze ? segment.sourceStart + 3600 : resolveSource(project, segment).duration;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < (segment.freeze && anchorEnd ? end - 3600 : 0) || end > limit + 1e-9 || end <= start || end-start+1e-9 < Math.min(segment.sourceDuration,segment.playbackRate/project.fps))
    throw new Error(t("裁剪范围必须在原始素材内，且至少保留一段有效内容"));
  const next = cloneProject(project), intervals: TimelineInterval[] = [];
  let oldStart = 0, newStart = 0;
  for (let idx = 0; idx < next.segments.length; idx++) {
    const item = next.segments[idx];
    const minStart = newStart;
    oldStart = Math.max(oldStart, item.start ?? 0);
    const oldDuration = item.sourceDuration / item.playbackRate;
    let effectiveStart = start;
    if (item.id === segmentId && anchorEnd) {
      const delta = (start - item.sourceStart) / item.playbackRate;
      const anchored = Math.max(minStart, oldStart + delta);
      effectiveStart = Math.max(item.freeze ? end - 3600 : 0, Math.min(end - 1e-6, item.sourceStart + (anchored - oldStart) * item.playbackRate));
      item.start = anchored <= minStart + 1e-9 && idx === 0 ? undefined : anchored;
    }
    newStart = Math.max(newStart, item.start ?? 0);
    const begin = item.id === segmentId ? oldStart + (effectiveStart - item.sourceStart) / item.playbackRate : oldStart;
    const finish = item.id === segmentId ? oldStart + (end - item.sourceStart) / item.playbackRate : oldStart + oldDuration;
    const retainedStart = Math.max(oldStart, begin), retainedEnd = Math.min(oldStart + oldDuration, finish);
    intervals.push({ oldStart: retainedStart, oldEnd: retainedEnd, newStart: newStart + retainedStart - begin });
    if (item.id === segmentId) { if (!item.freeze) item.sourceStart = effectiveStart; item.sourceDuration = end - effectiveStart; }
    newStart += item.sourceDuration / item.playbackRate;
    oldStart += oldDuration;
  }
  remapEffectTracks(next, intervals);
  followAlignedContent(project, next);
  return next;
}

/**
 * Insert a freeze-frame segment at `outputTime`, holding that single frame for
 * `freezeDuration` seconds and rippling subsequent clips and timeline effects.
 */
export function insertFreezeFrame(project: Project, outputTime: number, freezeDuration = 2.0): Project {
  if (!Number.isFinite(outputTime) || !Number.isFinite(freezeDuration) || freezeDuration < 0.1 || freezeDuration > 120) {
    throw new Error(t("定格时长需在 0.1 至 120 秒之间"));
  }
  const ranges = clipRanges(project.segments);
  const idx = ranges.findIndex((r, i) => outputTime >= r.start &&
    (outputTime < r.end || (i === ranges.length - 1 && Math.abs(outputTime - r.end) < 1e-9)));
  if (idx < 0) throw new Error(t("请将播放头置于视频片段上再插入定格帧"));

  const next = cloneProject(project);
  const orig = next.segments[idx];
  const segStart = ranges[idx].start;
  const segEnd = ranges[idx].end;
  const local = Math.max(0, Math.min(segEnd - segStart, outputTime - segStart));
  const sourceLimit = resolveSource(next, orig).duration;
  const freezeAt = orig.freeze
    ? orig.sourceStart
    : Math.max(0, Math.min(Math.max(0, sourceLimit - 1e-4), orig.sourceStart + local * orig.playbackRate));

  const freezeSeg: Segment = {
    ...structuredClone(orig),
    id: uid(),
    sourceStart: freezeAt,
    sourceDuration: freezeDuration,
    playbackRate: 1,
    freeze: true,
  };
  delete freezeSeg.start;

  const minPiece = 1 / Math.max(1, next.fps || 30);
  const replacement: Segment[] = [];
  if (local + 1e-9 >= minPiece) {
    replacement.push({
      ...orig,
      sourceDuration: orig.freeze ? local : local * orig.playbackRate,
    });
  } else if (orig.start !== undefined) {
    freezeSeg.start = orig.start;
  }
  replacement.push(freezeSeg);
  let rightSegId: string | undefined;
  if (segEnd - (segStart + local) + 1e-9 >= minPiece) {
    const right: Segment = { ...structuredClone(orig), id: uid() };
    delete right.start;
    if (orig.freeze) {
      right.sourceDuration = segEnd - (segStart + local);
    } else {
      const consumed = local * orig.playbackRate;
      right.sourceStart = orig.sourceStart + consumed;
      right.sourceDuration = Math.max(minPiece * orig.playbackRate, orig.sourceDuration - consumed);
    }
    rightSegId = right.id;
    replacement.push(right);
  }

  for (let i = idx + 1; i < next.segments.length; i++) {
    if (typeof next.segments[i].start === "number") {
      next.segments[i].start = next.segments[i].start! + freezeDuration;
    }
  }
  next.segments.splice(idx, 1, ...replacement);

  const splitAtTime = segStart + local;
  const links = next.clipLinks || [];
  const isLinkedToOrig = (kind: string, id: string) =>
    links.some((l) => l.kind === kind && l.id === id && l.clip === orig.id);
  const newLinks: NonNullable<Project["clipLinks"]> = [];

  const processTrack = <T extends { id: string; start: number; duration: number }>(
    kind: NonNullable<Project["clipLinks"]>[number]["kind"],
    arr?: T[],
    resume?: (clone: T, elapsed: number) => void,
  ) => {
    if (!arr) return;
    const additions: T[] = [];
    for (const item of arr) {
      const linked = isLinkedToOrig(kind, item.id);
      if (kind === "redactions" && item.start <= splitAtTime && item.start + item.duration > splitAtTime) {
        item.duration += freezeDuration;
        if (linked && local <= minPiece && rightSegId) {
          for (const l of links) {
            if (l.kind === kind && l.id === item.id) l.clip = rightSegId;
          }
        }
      } else if (item.start >= splitAtTime - 1e-6) {
        item.start += freezeDuration;
        if (linked && rightSegId) {
          for (const l of links) {
            if (l.kind === kind && l.id === item.id) l.clip = rightSegId;
          }
        }
      } else if (linked && item.start + item.duration > splitAtTime + 1e-4) {
        const origEnd = item.start + item.duration;
        item.duration = Math.max(0.05, splitAtTime - item.start);
        const clone = structuredClone(item);
        clone.id = uid();
        clone.start = splitAtTime + freezeDuration;
        clone.duration = Math.max(0.05, origEnd - splitAtTime);
        resume?.(clone, splitAtTime - item.start);
        if (rightSegId) newLinks.push({ kind, id: clone.id, clip: rightSegId });
        additions.push(clone);
      }
    }
    arr.push(...additions);
  };

  processTrack("zooms", next.zooms);
  processTrack("screenMotions", next.screenMotions);
  processTrack("cameraMotions", next.cameraMotions);
  processTrack("redactions", next.redactions);
  processTrack("stickers", next.stickers, (s, elapsed) => {
    if (s.mediaSourceId && !s.mediaFrozen)
      s.mediaSourceStart = (s.mediaSourceStart ?? 0) + elapsed * (s.mediaRate ?? 1);
  });
  processTrack("subtitles", next.subtitles);
  processTrack("music", next.music, (clip, elapsed) => {
    clip.sourceStart = (clip.sourceStart ?? 0) + elapsed;
  });
  processTrack("overlays", next.overlays);

  if (newLinks.length) {
    next.clipLinks = [...links, ...newLinks];
  }
  return next;
}

/** Update an existing freeze-frame segment's duration, rippling later clips and effects. */
export function setFreezeFrameDuration(
  project: Project,
  segmentId: string,
  newDuration: number,
): Project {
  if (!Number.isFinite(newDuration) || newDuration < 0.1 || newDuration > 120) {
    throw new Error(t("定格时长需在 0.1 至 120 秒之间"));
  }
  const ranges = clipRanges(project.segments);
  const idx = ranges.findIndex((r) => r.segment.id === segmentId);
  if (idx < 0 || !project.segments[idx].freeze) return project;
  const oldEnd = ranges[idx].end;
  const oldDur = ranges[idx].end - ranges[idx].start;
  const delta = newDuration - oldDur;
  if (Math.abs(delta) < 1e-6) return project;

  const next = cloneProject(project);
  next.segments[idx].sourceDuration = newDuration * next.segments[idx].playbackRate;
  for (let i = idx + 1; i < next.segments.length; i++) {
    if (typeof next.segments[i].start === "number") {
      next.segments[i].start = Math.max(0, next.segments[i].start! + delta);
    }
  }
  const shiftItems = (arr?: { start: number }[]) => {
    for (const item of arr || []) {
      if (item.start >= oldEnd - 1e-6) item.start = Math.max(0, item.start + delta);
    }
  };
  shiftItems(next.zooms);
  shiftItems(next.screenMotions);
  shiftItems(next.cameraMotions);
  for (const mask of next.redactions || []) {
    if (mask.start <= ranges[idx].start && mask.start + mask.duration >= oldEnd - 1e-6) {
      mask.duration += delta;
    } else if (mask.start >= oldEnd - 1e-6) {
      mask.start = Math.max(0, mask.start + delta);
    }
  }
  shiftItems(next.stickers);
  shiftItems(next.subtitles as { start: number }[] | undefined);
  shiftItems(next.music as { start: number }[] | undefined);
  shiftItems(next.overlays as { start: number }[] | undefined);
  return next;
}

/** Remap effects through retained output intervals, matching Rust apply_sequence. */
function retainTimelineSegments(
  next: Project,
  keep: (segment: Segment) => boolean,
): void {
  const retained: Segment[] = [], intervals: TimelineInterval[] = [];
  let oldStart = 0, newStart = 0;
  for (const segment of next.segments) {
    oldStart = Math.max(oldStart, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
    if (keep(segment)) {
      intervals.push({ oldStart, oldEnd: oldStart + duration, newStart });
      newStart = Math.max(newStart, segment.start ?? 0);
      retained.push(segment);
      newStart += duration;
    }
    oldStart += duration;
  }
  remapEffectTracks(next, intervals);
  next.segments = retained;
}

interface TimelineInterval { oldStart: number; oldEnd: number; newStart: number; factor?: number }

/** One edit for a stable group move, including all output-clock effect tracks.
 * Source-clock markers, source assets and placement metadata stay unchanged.
 */
export function reorderTimelineSegments(project: Project, ids: readonly string[], toIndex: number): Project {
  const next = cloneProject(project);
  const ordered = reorderClipGroup(next.segments, ids, toIndex);
  if (ordered.every((segment, index) => segment.id === next.segments[index].id)) return next;
  const oldStarts = new Map<string, number>();
  let clock = 0;
  for (const segment of next.segments) {
    clock = Math.max(clock,segment.start ?? 0);
    oldStarts.set(segment.id, clock);
    clock += segment.sourceDuration / segment.playbackRate;
  }
  const intervals: TimelineInterval[] = [];
  let previousEnd = 0;
  const spaces = next.segments.map(s => {
    const start = oldStarts.get(s.id)!;
    const gap = start-previousEnd;
    previousEnd = start+s.sourceDuration/s.playbackRate;
    return gap;
  });
  clock = 0;
  for (const [index,segment] of ordered.entries()) {
    clock += spaces[index];
    if (spaces[index] > 0) segment.start = clock;
    else delete segment.start;
    const oldStart = oldStarts.get(segment.id)!;
    const duration = segment.sourceDuration / segment.playbackRate;
    const previous = intervals.at(-1);
    if (!spaces[index] && previous && Math.abs(previous.oldEnd - oldStart) < 1e-9)
      previous.oldEnd = oldStart + duration;
    else intervals.push({ oldStart, oldEnd: oldStart + duration, newStart: clock });
    clock += duration;
  }
  remapEffectTracks(next, intervals, false);
  next.segments = ordered;
  return next;
}

/** Preserve whole animations on unchanged intervals. Splitting at an actual
 * edit boundary follows core apply_sequence semantics: new fragment IDs, the
 * authored transition lengths kept as preferred durations, an enter limited
 * to the retained clip, and a cut-away start or end entering or returning
 * afresh (its progress offset reset).
 */
function remapEffectTracks(next: Project, intervals: TimelineInterval[], clampWholeZoom = true): void {
  const tracks = [
    "zooms",
    "screenMotions",
    "cameraMotions",
    "redactions",
  ] as const;
  const originalTracks = {
    zooms: next.zooms,
    screenMotions: next.screenMotions || [],
    cameraMotions: next.cameraMotions || [],
    redactions: next.redactions || [],
  };
  for (const kind of tracks) next[kind] = [];
  const usedIds = new Set<string>();
  for (const { oldStart, oldEnd, newStart, factor = 1 } of intervals) {
    if (oldEnd > oldStart) {
      for (const kind of tracks) {
        for (const original of originalTracks[kind]) {
          const begin = Math.max(original.start, oldStart),
            end = Math.min(original.start + original.duration, oldEnd);
          if (end <= begin + 1e-9) continue;
          const effect = {
            ...original,
            start: newStart + (begin - oldStart) * factor,
            duration: (end - begin) * factor,
          };
          if (usedIds.has(effect.id)) effect.id = uid();
          usedIds.add(effect.id);
          const cutStart = begin > original.start + 1e-9, cutEnd = end < original.start + original.duration - 1e-9;
          if (kind === "zooms" && (clampWholeZoom || cutStart || cutEnd)) {
            const z = effect as unknown as Zoom;
            const enter = requestedEnter(z) * factor, exit = requestedExit(z, motionOf(next).defaultZoomTransitionDuration) * factor;
            Object.assign(z, { preferredEnterDuration: enter, preferredExitDuration: exit, transition: Math.min(enter, z.duration), exitDuration: exit });
            if (cutStart) z.enterProgressOffset = 0;
            if (cutEnd) z.exitProgressOffset = 0;
          }
          if ((kind === "screenMotions" || kind === "cameraMotions") && (cutStart || cutEnd || factor !== 1)) {
            const m = effect as unknown as ScreenMotion;
            const leadIn = (m.preferredLeadInDuration ?? m.transition) * factor, ret = (m.preferredReturnDuration ?? m.returnDuration) * factor;
            Object.assign(m, { preferredLeadInDuration: leadIn, preferredReturnDuration: ret, transition: Math.min(leadIn, m.duration), returnDuration: ret });
            if (cutStart) m.leadInProgressOffset = 0;
            if (cutEnd) m.returnProgressOffset = 0;
          }
          if (kind === "redactions") {
            const r = effect as unknown as Redaction;
            r.transitionIn = (r.transitionIn ?? 0) * factor; r.transitionOut = (r.transitionOut ?? 0) * factor;
          }
          (next[kind] as (typeof effect)[]).push(effect);
        }
      }
    }
  }
  next.zooms.sort((a, b) => a.start - b.start);
}

/** Change a selection as one transaction; independent content keeps its clock. */
export function setTimelinePlaybackRates(project: Project, ids: readonly string[], rate: number): Project {
  if (!Number.isFinite(rate) || rate < .1 || rate > 100 || ids.some(id => !project.segments.some(s => s.id === id)))
    throw Error("Invalid clip selection or playback rate");
  const next = cloneProject(project), intervals: TimelineInterval[] = [];
  let oldStart = 0, newStart = 0;
  for (const segment of next.segments) {
    oldStart = Math.max(oldStart, segment.start ?? 0);
    newStart = Math.max(newStart, segment.start ?? 0);
    const oldRate = segment.playbackRate, oldDuration = segment.sourceDuration / oldRate;
    if (ids.includes(segment.id)) {
      if (segment.sourceDuration/rate+1e-9 < Math.min(oldDuration,1/project.fps)) throw Error(t("变速后片段不能短于一帧"));
      segment.playbackRate = rate;
    }
    intervals.push({ oldStart, oldEnd: oldStart + oldDuration, newStart, factor: oldRate / segment.playbackRate });
    oldStart += oldDuration; newStart += segment.sourceDuration / segment.playbackRate;
  }
  remapEffectTracks(next, intervals);
  followAlignedContent(project, next);
  return next;
}
