import {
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
    !project.markers.some((marker) => marker.sourceId == null)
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
    next.markers.some((marker) => marker.sourceId == null)
  ) {
    const source = legacySource(next);
    if (next.sources.some((item) => item.id === source.id)) source.id = uid();
    next.sources.unshift(source);
    next.segments.forEach((segment) => {
      if (segment.sourceId == null) segment.sourceId = source.id;
    });
    next.markers.forEach((marker) => {
      if (marker.sourceId == null) marker.sourceId = source.id;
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
    for (const marker of value.markers) resolveSource(value, marker);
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
  remapCopiedTransitions(take.segments, appendedClips);
  next.segments.push(...appendedClips);
  next.markers.push(
    ...take.markers.map((marker) => ({
      ...marker,
      id: uid(),
      sourceId: mapping.get(marker.sourceId!)!,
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
    // All effect tracks use the output clock, while markers keep the source clock.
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
  return moveAppendedSegments(appendSources(base, incoming), base?.segments.map(segment => segment.id) || [], beforeSegmentId);
}

/** Browser counterpart of RemoveSource. Only references are removed; source files stay intact. */
export function removeSource(project: Project, sourceId: string): Project {
  const next = promote(project);
  if (!next.sources!.some((source) => source.id === sourceId))
    throw new Error(`Unknown recording source ${sourceId}`);
  retainTimelineSegments(next, (segment) => segment.sourceId !== sourceId);
  next.markers = next.markers.filter((marker) => marker.sourceId !== sourceId);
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
export function trimTimelineSegment(project: Project, segmentId: string, start: number, end: number): Project {
  const segment = project.segments.find(item => item.id === segmentId);
  if (!segment) throw new Error(`Unknown timeline segment ${segmentId}`);
  const limit = resolveSource(project, segment).duration;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > limit + 1e-9 || end <= start || end-start+1e-9 < Math.min(segment.sourceDuration,segment.playbackRate/project.fps))
    throw new Error(t("裁剪范围必须在原始素材内，且至少保留一段有效内容"));
  const next = cloneProject(project), intervals: TimelineInterval[] = [];
  let oldStart = 0, newStart = 0;
  for (const item of next.segments) {
    oldStart = Math.max(oldStart, item.start ?? 0);
    newStart = Math.max(newStart, item.start ?? 0);
    const oldDuration = item.sourceDuration / item.playbackRate;
    const begin = item.id === segmentId ? oldStart + (start - item.sourceStart) / item.playbackRate : oldStart;
    const finish = item.id === segmentId ? oldStart + (end - item.sourceStart) / item.playbackRate : oldStart + oldDuration;
    const retainedStart = Math.max(oldStart, begin), retainedEnd = Math.min(oldStart + oldDuration, finish);
    intervals.push({ oldStart: retainedStart, oldEnd: retainedEnd, newStart: newStart + retainedStart - begin });
    if (item.id === segmentId) { item.sourceStart = start; item.sourceDuration = end - start; }
    newStart += item.sourceDuration / item.playbackRate;
    oldStart += oldDuration;
  }
  remapEffectTracks(next, intervals);
  followAlignedContent(project, next);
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
