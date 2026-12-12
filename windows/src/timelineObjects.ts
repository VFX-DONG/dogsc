import { clipRanges, defaults, totalDuration, uid, type Project, type SourceAsset } from "./model";
import { cloneProject } from "./projectClone";
import { projectSources, promote, trimTimelineSegment, setTimelinePlaybackRates } from "./projectSources";
import { t } from "./i18n";
import { applyProjectFormat, projectFormat } from "./projectFormat";

// Documents share the source catalog; only authored timeline state is nested.
const CONTENT_KEYS = ["segments", "clipLinks", "orphanedLinks", "width", "height", "fps", "canvas", "zooms", "markers", "camera", "cursor", "intro", "audio", "screenMotions", "cameraMotions", "stickers", "redactions", "motion", "music", "subtitles", "subtitleStyle", "overlays", "chapterBar", "keystrokeHud", "activePackId", "presentationTheme", "disabledTracks", "lockedTracks"] as const;
export type TimelineContent = Partial<Pick<Project, typeof CONTENT_KEYS[number]>>;
export interface TimelineObject { id: string; name: string; content: TimelineContent; revision: number }
export interface TimelineView {
  time: number;
  scale: number;
  left: number;
  top: number;
  clip: string;
  overlay?: string;
  range?: { start:number; end:number } | null;
}
export interface TimelineLibrary {
  objects: TimelineObject[];
  activeId?: string;
  main?: TimelineContent;
  // One object can have many callers. Follow the actual visit, including library opens.
  parents?: {id:string; view?:TimelineView}[];
  views?: {id: string | null; view: TimelineView}[];
}
function liveParents(library?: TimelineLibrary) {
  if (!library?.activeId || !Array.isArray(library.parents)) return [];
  const ids = new Set(library.objects.map(o => o.id));
  return library.parents.filter(entry => ids.has(entry?.id));
}
export function timelineParent(project: Project | null) {
  const library = project?.timelineLibrary;
  const path = liveParents(library);
  return library?.objects.find(o => o.id === path[path.length - 1]?.id);
}
export function timelineView(project: Project) {
  const library = project.timelineLibrary;
  return library?.views?.find(v => v.id === (library.activeId ?? null))?.view;
}
export function rememberTimelineView(project: Project, view: TimelineView): Project {
  const library = project.timelineLibrary;
  if (!library) return project;
  const id = library.activeId ?? null;
  const live = new Set(library.objects.map(o => o.id));
  const views = (library.views || []).filter(v => v.id !== id && (v.id === null || live.has(v.id)));
  views.push({id, view: structuredClone(view)});
  return {...project, timelineLibrary:{...library,views}};
}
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
      time=clip.sourceStart+(clip.freeze ? 0 : Math.max(0,time-range.start)*clip.playbackRate);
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
export function openTimelineObject(project: Project, id: string | null, leaving?: TimelineView, returning = false): Project {
  const next = commitActiveTimeline(normalizeTimelineProject(project));
  next.timelineLibrary ||= { objects: [] };
  const library = next.timelineLibrary;
  const current = library.activeId ?? null;
  if (leaving) library.views = rememberTimelineView(next, leaving).timelineLibrary!.views;
  if (current === id) return next;
  const path = liveParents(library);
  if (returning && id !== null) {
    const caller = path.pop();
    if (caller?.id !== id) throw Error(t("时间轨道已移除，请重新选择"));
    if (caller.view) {
      library.views = (library.views || []).filter(v => v.id !== id);
      library.views.push({id, view:caller.view});
    }
  } else if (current) {
    // Opening a previous caller from the library is a new visit. Its own back
    // button must return to this exact instance, even in A → B → A.
    path.push({id:current, view:leaving && structuredClone(leaving)});
  }
  library.parents = id === null ? [] : path;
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
    for (const s of objects.get(id)!.content.stickers || []) if (s.mediaSourceId && objects.has(s.mediaSourceId)) visit(s.mediaSourceId);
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
/** Count authored instances once, including references through intermediate
 * sequences. The active timeline is an editing view, not another reference. */
export function timelineUpdateImpact(project:Project, changedId:string){
  const affected=new Set(affectedTimelines(project,changedId));
  const main=project.timelineLibrary?.activeId ? project.timelineLibrary.main : project;
  let direct=0,indirect=0,timelines=0;
  for(const content of [main,...timelineObjects(project).filter(o=>o.id!==changedId).map(o=>o.content)]){
    const refs=[...(content?.segments||[]).map(s=>s.sourceId),...(content?.stickers||[]).map(s=>s.mediaSourceId)]
      .filter((id):id is string=>!!id&&affected.has(id));
    if(refs.length)timelines++;
    for(const id of refs)if(id===changedId)direct++;else indirect++;
  }
  return {direct,indirect,timelines};
}
export function affectedTimelines(project: Project, changedId: string): string[] {
  const affected = new Set([changedId]);
  return timelineDependencyOrder(project).filter(id => {
    const object = timelineObjects(project).find(item => item.id === id)!;
    if (object.content.stickers?.some(s=>s.mediaSourceId && affected.has(s.mediaSourceId))) affected.add(id);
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
    // A held sample uses one source instant. Its display length belongs to the parent.
    const fps = source.fps || doc.fps || 30;
    const lastSample = Math.max(0, (Math.ceil(source.duration * fps - 1e-8) - 1) / fps);
    for (let i = 0; i < doc.segments.length; i++) {
      // A preceding trim may have replaced the document and its segment objects.
      let segment = doc.segments[i];
      if (segment.sourceId !== source.id) continue;
      if (segment.freeze) {
        segment.sourceStart = Math.min(segment.sourceStart, lastSample);
        continue;
      }
      // When even the entire shortened child cannot supply one output frame,
      // reduce only this instance's rate, keeping the normal timing remap.
      const maxRate = Math.max(.1, source.duration * doc.fps);
      if (segment.playbackRate > maxRate && source.duration < old.duration) {
        doc = setTimelinePlaybackRates(doc, [segment.id], maxRate);
        segment = doc.segments[i];
      }
      const full = segment.sourceStart === 0 && Math.abs(segment.sourceDuration - old.duration) < 0.04;
      // Leave one output frame at the instance's actual playback rate. A fixed
      // 50 ms tail is too short for a 4× clip on a 30 fps timeline.
      const minimum = Math.min(segment.sourceDuration, segment.playbackRate / doc.fps);
      const start = full ? 0 : Math.min(segment.sourceStart, Math.max(0, source.duration - minimum));
      const end = full ? source.duration : Math.min(source.duration, start + segment.sourceDuration);
      if (start !== segment.sourceStart || Math.abs(end - start - segment.sourceDuration) > 1e-6) doc = trimTimelineSegment(doc, segment.id, start, end);
    }
    for (const s of doc.stickers||[]) {
      if (s.mediaSourceId!==source.id) continue;
      if (s.mediaFrozen) {
        s.mediaSourceStart = Math.min(s.mediaSourceStart || 0, lastSample);
        continue;
      }
      const previousRate=s.mediaRate||1, start=s.mediaSourceStart||0;
      const full=start===0 && Math.abs(s.duration*previousRate-old.duration)<0.04;
      const rate=source.duration<old.duration ? Math.min(previousRate,Math.max(.1,source.duration*doc.fps)) : previousRate;
      if(rate!==previousRate){
        s.mediaRate=rate;
        s.duration*=previousRate/rate;
      }
      const minimum=Math.min(s.duration*rate,rate/doc.fps);
      s.mediaSourceStart=Math.min(start,Math.max(0,source.duration-minimum));
      const available=Math.max(0.01,(source.duration-s.mediaSourceStart)/rate);
      s.duration=full ? available : Math.min(s.duration,available);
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
