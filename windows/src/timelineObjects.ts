import { clipRanges, defaults, totalDuration, uid, type Project, type SourceAsset } from "./model";
import { cloneProject } from "./projectClone";
import { projectSources, promote, trimTimelineSegment } from "./projectSources";
import { t } from "./i18n";
import { applyProjectFormat, projectFormat } from "./projectFormat";

// Documents share the source catalog; only authored timeline state is nested.
const CONTENT_KEYS = ["segments", "clipLinks", "width", "height", "fps", "canvas", "zooms", "markers", "camera", "cursor", "intro", "audio", "screenMotions", "cameraMotions", "stickers", "redactions", "motion", "music", "subtitles", "subtitleStyle", "disabledTracks"] as const;
export type TimelineContent = Partial<Pick<Project, typeof CONTENT_KEYS[number]>>;
export interface TimelineObject { id: string; name: string; content: TimelineContent; revision: number }
export interface TimelineLibrary { objects: TimelineObject[]; activeId?: string; main?: TimelineContent }
export function sameTimelineContent(a: TimelineContent | undefined, b: TimelineContent): boolean {
  // Native JSON objects may reorder keys; order alone is not an edit.
  const stable = (value: unknown) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  return stable(a) === stable(b);
}
export function timelineObjects(project: Project | null): TimelineObject[] { return project?.timelineLibrary?.objects || []; }

/** Resolve filmstrip cells on the child clock, including nested cuts and speed.
 * Index the ranges once per document, not once per visible thumbnail. */
export function timelineFrames(project: Project, previews: Record<string,{thumbnails:string[]}>, covers: Record<string,string> = {}) {
  const sources = new Map(project.sources?.map(source => [source.id,source]));
  const objects = new Map(timelineObjects(project).map(o => [o.id,clipRanges(o.content.segments ?? [])]));
  return (id: string, time: number, poster = false): string | undefined => {
    const fallback = covers[id];
    for (let depth=0; depth<=objects.size; depth++) {
      const ranges = objects.get(id);
      if (!ranges?.length) return covers[id] ?? fallback;
      let lo=0, hi=ranges.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (ranges[mid].end<=time) lo=mid+1; else hi=mid;
      }
      const range=ranges[lo];
      if (!range || (!poster && time<range.start)) return undefined;
      const clip=range.segment;
      time=clip.sourceStart+Math.max(0,time-range.start)*clip.playbackRate;
      const source=clip.sourceId ? sources.get(clip.sourceId) : project;
      if (!source) return fallback;
      if (objects.has(source.id)) { id=source.id; continue; }
      const frames=previews[source.sourcePath]?.thumbnails;
      if (!frames?.length) return covers[id] ?? fallback;
      return frames[Math.min(frames.length-1,Math.max(0,Math.floor(time/source.duration*frames.length)))];
    }
    return fallback;
  };
}

export function timelinePoster(project: Project, id: string, previews: Record<string,{thumbnails:string[]}>) {
  return timelineFrames(project,previews)(id,0,true);
}
export function timelineContent(project: Project): TimelineContent {
  const content: Record<string, unknown> = {};
  for (const key of CONTENT_KEYS) if (project[key] !== undefined) content[key] = structuredClone(project[key]);
  return content as TimelineContent;
}
export function withTimelineContent(project: Project, content: TimelineContent): Project {
  const next = { ...project };
  for (const key of CONTENT_KEYS) delete next[key];
  Object.assign(next, structuredClone(content));
  delete next.renderDuration; delete next.exportSubtitleTrack;
  return next;
}
export function objectProject(project: Project, id: string): Project {
  const object = timelineObjects(project).find(item => item.id === id);
  if (!object) throw Error(t("时间轨道已移除，请重新选择"));
  return withTimelineContent(project, object.content);
}
export function timelineObjectName(project: Project, input: string, exceptId?: string): string {
  const name = input.trim();
  if (!name || name.length > 100 || /[\\/:*?"<>|\x00-\x1f]/.test(name) || /[. ]$/.test(name))
    throw Error(t("轨道名称须为 1–100 个字符，不能包含文件名特殊字符或以句点结尾"));
  if (timelineObjects(project).some(source => source.id !== exceptId && source.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
    throw Error(t("已存在同名时间轨道，请使用其他名称"));
  return name;
}
export function normalizeTimelineProject(project: Project): Project { return syncTimelineSources(promote(project)); }
export function newTimelineObject(project: Project, name: string): TimelineObject {
  if (totalDuration(project) <= 0) throw Error(t("时间轨道没有可保存的内容"));
  return { id: uid(), name: timelineObjectName(project, name), content: timelineContent(project), revision: 1 };
}
/** Move authored content into a live sequence and leave one identity instance.
 * Parent effects must be cleared, otherwise they are applied a second time. */
export function nestCurrentTimeline(project: Project, name: string): Project {
  let next = commitActiveTimeline(normalizeTimelineProject(applyProjectFormat(project)));
  const object = newTimelineObject(next, name), format = projectFormat(next);
  next.timelineLibrary ||= { objects: [] };
  next.timelineLibrary.objects.push(object);
  next = withTimelineContent(next, {
    ...format,
    segments: [{ id: uid(), sourceId: object.id, sourceStart: 0, sourceDuration: totalDuration(next), playbackRate: 1 }],
    canvas: { aspectRatio: "custom", customAspectRatio: { width: format.width, height: format.height }, format,
      background: "transparent", padding: 0, cornerRadius: 0, shadow: 0, frameStyle: "none" },
    zooms: [], markers: [], stickers: [], music: [], subtitles: [], redactions: [], screenMotions: [], cameraMotions: [],
    camera: { ...defaults.camera, enabled: false }, cursor: { ...defaults.cursor, visible: false, clickEffect: false },
    intro: { ...defaults.intro, enabled: false },
    audio: { ...defaults.audio, systemVolume: 1, microphoneVolume: 0, microphoneMuted: true },
  });
  return syncTimelineSources(commitActiveTimeline(next));
}
export function commitActiveTimeline(project: Project): Project {
  const next = cloneProject(project), library = next.timelineLibrary;
  if (library?.activeId) {
    const object = library.objects.find(item => item.id === library.activeId);
    if (!object) throw Error(t("时间轨道已移除，请重新选择"));
    const content = timelineContent(next);
    if (!sameTimelineContent(object.content, content)) { object.content = content; object.revision++; }
  }
  return next;
}
export function openTimelineObject(project: Project, id: string | null): Project {
  const next = commitActiveTimeline(normalizeTimelineProject(project));
  next.timelineLibrary ||= { objects: [] };
  const library = next.timelineLibrary;
  if (id === null) {
    if (!library.main) return next;
    const restored = withTimelineContent(next, library.main);
    delete library.activeId; delete library.main;
    return restored;
  }
  if (!library.activeId) library.main = timelineContent(next);
  const opened = objectProject(next, id);
  library.activeId = id;
  return opened;
}
export function timelineDependencyOrder(project: Project): string[] {
  const objects = new Map(timelineObjects(project).map(item => [item.id, item]));
  const seen = new Set<string>(), visiting = new Set<string>(), order: string[] = [];
  function visit(id: string) {
    if (visiting.has(id)) throw Error(t("时间轨道不能循环引用自身"));
    if (seen.has(id)) return;
    visiting.add(id);
    for (const segment of objects.get(id)!.content.segments || []) if (segment.sourceId && objects.has(segment.sourceId)) visit(segment.sourceId);
    visiting.delete(id); seen.add(id); order.push(id);
  }
  for (const id of objects.keys()) visit(id);
  return order;
}
export function assertTimelineInsertion(project: Project, sourceId: string) {
  if (!project.timelineLibrary?.activeId) return;
  const probe = commitActiveTimeline(project);
  const active = probe.timelineLibrary!.objects.find(item => item.id === probe.timelineLibrary!.activeId)!;
  active.content.segments = [...(active.content.segments || []), { id: "cycle-check", sourceId, sourceStart: 0, sourceDuration: 1, playbackRate: 1 }];
  timelineDependencyOrder(probe);
}
export function affectedTimelines(project: Project, changedId: string): string[] {
  const affected = new Set([changedId]);
  return timelineDependencyOrder(project).filter(id => {
    const object = timelineObjects(project).find(item => item.id === id)!;
    if ((object.content.segments || []).some(segment => segment.sourceId && affected.has(segment.sourceId))) affected.add(id);
    return affected.has(id);
  });
}
/** A sequence source has no media file: its source ID resolves to editable content. */
export function timelineSource(project: Project, object: TimelineObject): SourceAsset {
  const doc = objectProject(project, object.id);
  return { id: object.id, name: object.name, sourcePath: "", libraryKind: "timeline", savedAt: Date.now(),
    duration: totalDuration(doc), width: doc.width, height: doc.height, fps: doc.fps, hasAudio: true,
    audio: { ...defaults.audio, systemVolume: 1, microphoneVolume: 0, microphoneMuted: true, microphonePath: "" },
    pointerEvents: [], camera: { ...defaults.camera, enabled: false, sourcePath: "" } };
}
export function syncTimelineSources(project: Project): Project {
  let next = project;
  for (const id of timelineDependencyOrder(next)) {
    const object = timelineObjects(next).find(item => item.id === id)!;
    next = replaceTimelineRender(next, timelineSource(next, object));
  }
  return next;
}
// Legacy cache metadata is accepted when reading older projects.
export function renderedTimelineSource(imported: Project, object: TimelineObject): SourceAsset {
  const source = projectSources(promote(imported))[0];
  return { ...source, id: object.id, name: object.name, libraryKind: "timeline", savedAt: Date.now(),
    audio: { ...defaults.audio, systemVolume: 1, microphoneVolume: 0, microphoneMuted: true, microphonePath: "" },
    pointerEvents: [], camera: { ...defaults.camera, enabled: false, sourcePath: "" } };
}
export function replaceTimelineRender(project: Project, source: SourceAsset): Project {
  let next = cloneProject(project);
  const old = next.sources?.find(item => item.id === source.id);
  next.sources = [...(next.sources || []).filter(item => item.id !== source.id), source];
  if (!old) return next;
  const resize = (content: TimelineContent) => {
    let doc = withTimelineContent(next, content);
    for (const segment of doc.segments.filter(item => item.sourceId === source.id)) {
      const full = segment.sourceStart === 0 && Math.abs(segment.sourceDuration - old.duration) < 0.04;
      const start = full ? 0 : Math.min(segment.sourceStart, Math.max(0, source.duration - 0.05));
      const end = full ? source.duration : Math.min(source.duration, start + segment.sourceDuration);
      if (start !== segment.sourceStart || Math.abs(end - start - segment.sourceDuration) > 1e-6) doc = trimTimelineSegment(doc, segment.id, start, end);
    }
    return timelineContent(doc);
  };
  const current = resize(timelineContent(next));
  if (next.timelineLibrary) {
    next.timelineLibrary.objects.forEach(item => { item.content = resize(item.content); });
    if (next.timelineLibrary.main) next.timelineLibrary.main = resize(next.timelineLibrary.main);
  }
  next = withTimelineContent(next, current);
  return next;
}
export interface ExportTask { id: string; name: string; project: Project }
export function timelineExportTasks(project: Project, ids: readonly string[]): ExportTask[] {
  return [...new Set(ids)].map(id => {
    const object = timelineObjects(project).find(item => item.id === id);
    if (!object) throw Error(t("时间轨道已移除，请重新选择"));
    return { id, name: object.name, project: objectProject(project, id) };
  });
}
