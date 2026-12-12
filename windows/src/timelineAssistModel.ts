import { placeMarker, totalDuration, uid, type Marker, type Project, type Zoom } from "./model";
import type { EffectKind } from "./TimelineEffectTracks";
import { t } from "./i18n";

export interface RecordingMarkerRow {
  key: string; markerId: string; segmentId: string; number: number;
  outputTime: number; sourceTime: number; sourceName: string; label: string; timestamp: string;
}
export function timelineTimeLabel(time: number): string {
  const value = Math.floor(Math.max(0, Number.isFinite(time) ? time : 0) * 100 + 1e-8);
  return `${Math.floor(value / 6000).toString().padStart(2, "0")}:${Math.floor(value / 100 % 60).toString().padStart(2, "0")}.${(value % 100).toString().padStart(2, "0")}`;
}
export function timelineMarker(project: Project, at: number, options: Partial<Pick<Marker,"id"|"name"|"color">> = {}): Marker {
  const number = project.markers.reduce((max, m) => Math.max(max, m.number), 0) + 1;
  const marker: Marker = { ...options, id: options.id ?? uid(), number, sourceTime: 0 };
  placeMarker(marker, Number.isFinite(at) ? at : 0);
  return marker;
}

/** Materialize visible legacy occurrences once, before edits can change their
 * positions. Preserve trimmed source records for a later restore. */
export function migrateMarkers(project: Project) {
  const library = project.timelineLibrary;
  for (const content of [library?.main, ...(library?.objects ?? []).map(o => o.content)]) {
    if (!content?.markers?.some(m => m.outputTime == null)) continue;
    const child = { ...project, ...content, segments: content.segments ?? [], markers: content.markers, overlays: content.overlays };
    migrateVisibleMarkers(child);
    content.markers = child.markers;
  }
  migrateVisibleMarkers(project);
}

export function migrateVisibleMarkers(project: Project) {
  if (!project.markers.some(m => m.outputTime == null)) return;
  const occurrences = new Map<string, RecordingMarkerRow[]>();
  for (const row of recordingMarkerRows(project)) {
    let rows = occurrences.get(row.markerId);
    if (!rows) occurrences.set(row.markerId, rows = []);
    rows.push(row);
  }
  const used = new Set(project.markers.map(m => m.id));
  project.markers = project.markers.flatMap(marker => {
    const rows = occurrences.get(marker.id);
    if (marker.outputTime != null || !rows) return [marker];
    const copies = rows.map((row, index) => {
      const copy = { ...marker };
      if (index) {
        copy.id = marker.id + "-" + row.segmentId;
        while (used.has(copy.id)) copy.id += "-";
        used.add(copy.id);
      }
      placeMarker(copy, row.outputTime);
      return copy;
    });
    // A title attached to the second use of a recording must keep that
    // occurrence when the formerly shared marker becomes independent.
    if (copies.length > 1) for (const card of project.overlays ?? []) {
      if (card.kind !== "titleCard" || card.markerId !== marker.id) continue;
      const nearest = rows.reduce((best, row, i) =>
        Math.abs(row.outputTime - card.start) < Math.abs(rows[best].outputTime - card.start) ? i : best, 0);
      card.markerId = copies[nearest].id;
    }
    return copies;
  });
}

export function recordingMarkerRows(project: Project | null): RecordingMarkerRow[] {
  if (!project) return [];
  const rows: RecordingMarkerRow[] = [];
  const end = totalDuration(project);
  for (const marker of project.markers) {
    const outputTime = marker.outputTime;
    if (outputTime == null || !Number.isFinite(outputTime) || outputTime < 0 || outputTime > end + 1e-9) continue;
    rows.push({ key: JSON.stringify([marker.id, null]), markerId: marker.id, segmentId: "",
      number: marker.number, outputTime, sourceTime: outputTime, sourceName: project.name,
      label: t("标记 {number}", { number: marker.number }), timestamp: timelineTimeLabel(outputTime) });
  }
  if (project.markers.every(m => m.outputTime != null)) return rows.sort((a,b) => a.outputTime - b.outputTime);
  // Older multi-source documents left the primary recording's marker/segment
  // IDs implicit; retain the editor's established first-source interpretation.
  const primaryId = project.sources?.[0]?.id ?? null;
  let offset = 0;
  for (const segment of project.segments) {
    offset = Math.max(offset, segment.start ?? 0);
    const source = segment.sourceId == null ? project : project.sources?.find(s => s.id === segment.sourceId);
    // A freeze holds one sample. Its display duration does not traverse source events.
    if (!segment.freeze && source && segment.playbackRate > 0 && Number.isFinite(segment.playbackRate)) {
      for (const marker of project.markers) {
        if (marker.outputTime != null || (marker.sourceId ?? primaryId) !== (segment.sourceId ?? primaryId)
          || !Number.isFinite(marker.sourceTime)
          || marker.sourceTime < segment.sourceStart
          || marker.sourceTime >= segment.sourceStart + segment.sourceDuration) continue;
        const outputTime = offset + (marker.sourceTime - segment.sourceStart) / segment.playbackRate;
        rows.push({ key: JSON.stringify([marker.id, segment.id]), markerId: marker.id, segmentId: segment.id,
          number: marker.number, outputTime, sourceTime: marker.sourceTime, sourceName: source.name,
          label: t("标记 {number}", { number: marker.number }), timestamp: timelineTimeLabel(outputTime) });
      }
    }
    const length = segment.sourceDuration / segment.playbackRate;
    if (Number.isFinite(length) && length > 0) offset += length;
  }
  // Stable sort preserves creation order for coincident source bookmarks.
  return rows.sort((a, b) => a.outputTime - b.outputTime);
}
export type HiddenTimelineTracks = Partial<Record<EffectKind, boolean>>;
const tracks: Array<{ kind: EffectKind; label: string }> = [
  {kind:"zooms",label:"缩放"},{kind:"screenMotions",label:"屏幕 3D"},
  {kind:"cameraMotions",label:"摄像头运镜"},{kind:"stickers",label:"贴图"},{kind:"redactions",label:"聚焦柔化"},{kind:"music",label:"音乐"},{kind:"subtitles",label:"字幕"},
];
export function timelineTrackItems(project: Project | null, hidden: HiddenTimelineTracks, order?: readonly EffectKind[]) {
  const sorted = order ? [...tracks].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)) : tracks;
  return sorted.map(track => ({...track, count: project?.[track.kind]?.length || 0, visible: !hidden[track.kind]}));
}
export interface ZoomPhaseSegment { kind:"enter"|"hold"|"exit"; label:string; start:number; duration:number; fraction:number }
/** Enter and hold fill the clip; the return follows it (macOS semantics). */
export function zoomPhaseSegments(zoom: Pick<Zoom,"duration"|"transition"|"scale"|"exitDuration">): ZoomPhaseSegment[] {
  const duration = zoom.duration;
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const finite = (v: number | undefined) => Number.isFinite(v) ? Math.max(0, v as number) : 0;
  const enter = zoom.scale === 1 ? 0 : Math.min(finite(zoom.transition), duration);
  const exit = zoom.scale === 1 ? 0 : finite(zoom.exitDuration);
  const total = duration + exit;
  const phases: Array<[ZoomPhaseSegment["kind"],string,number,number]> = [["enter",t("进入"),0,enter],["hold",t("保持"),enter,duration-enter],["exit",t("退出"),duration,exit]];
  return phases.filter(([, , , length])=>length>0).map(([kind,label,start,length])=>({kind,label,start,duration:length,fraction:length/total}));
}
export function timelineHoverTime(clientX:number, viewportLeft:number, scrollLeft:number, pixelsPerSecond:number, duration:number): number | null {
  if (![clientX,viewportLeft,scrollLeft,pixelsPerSecond,duration].every(Number.isFinite) || pixelsPerSecond<=0 || duration<=0) return null;
  return Math.max(0,Math.min(duration,(clientX-viewportLeft+scrollLeft)/pixelsPerSecond));
}
