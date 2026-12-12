import { videoDuration, isContentTrack, uid, type Project } from "./model";
import { EFFECT_KINDS, effectSelectionOrder, type EffectSelection } from "./effectSelection";
import type { EffectKind } from "./TimelineEffectTracks";
import { t } from "./i18n";
import { timelineSnapPoints } from "./timelineSnap";
import { assertTimelineInsertion } from "./timelineObjects";
import { cloneProject } from "./projectClone";

type EffectItem = { id: string; start: number; duration: number; [key: string]: unknown };
export interface EffectClipboard { items: { kind: EffectKind; effect: EffectItem }[] }
const key = (value: EffectSelection) => JSON.stringify([value.kind, value.id]);
const tracks = (project: Project) => project as unknown as Record<EffectKind, EffectItem[] | undefined>;
const exclusive = (kind: EffectKind) => kind === "zooms" || kind === "screenMotions" || kind === "cameraMotions";
const overlaps = (a: EffectItem, b: EffectItem) => a.start < b.start + b.duration - 1e-6 && a.start + a.duration > b.start + 1e-6;

/** Swift fits only the affected return tail into a successor gap, preserving
 * authored intent for later attribute transfer. Windows zoom's single ramp is
 * inside its own clip; only screen/camera have a separate trailing return.
 */
function fitReturns(project: Project, selected: readonly EffectSelection[], includePredecessor: boolean) {
  for (const kind of ["screenMotions", "cameraMotions"] as const) {
    const items = [...(tracks(project)[kind] || [])].sort((a,b) => a.start-b.start);
    const indices = new Set<number>();
    for (const value of selected.filter(item => item.kind === kind)) {
      const index = items.findIndex(item => item.id === value.id);
      if (index >= 0) { indices.add(index); if (includePredecessor && index > 0) indices.add(index-1); }
    }
    for (const index of indices) {
      const item = items[index], successor = items[index+1];
      if (!successor || typeof item.returnDuration !== "number") continue;
      const gap = successor.start - item.start - item.duration;
      if (gap > 1e-6 && gap < item.returnDuration) {
        item.preferredReturnDuration ??= item.returnDuration;
        item.returnDuration = gap;
      }
    }
  }
}

export function copyEffects(project: Project, selection: readonly EffectSelection[]): EffectClipboard {
  const selected = new Set(selection.map(key));
  const items = effectSelectionOrder(project).filter(value => selected.has(key(value))).map(value => ({
    kind: value.kind,
    effect: structuredClone(tracks(project)[value.kind]!.find(item => item.id === value.id)!),
  }));
  if (!items.length) throw Error(t("请先选择要复制的效果片段。"));
  return { items };
}

function validClipboard(clipboard: EffectClipboard) {
  if (!clipboard.items.length || clipboard.items.some(({kind, effect}) => !EFFECT_KINDS.includes(kind)
    || !Number.isFinite(effect.start) || !Number.isFinite(effect.duration) || effect.duration <= 0))
    throw Error(t("复制的效果片段时间范围无效。"));
}

/** Native Swift only transfers attributes between identical kinds. One copied
 * item broadcasts; multiple same-kind items pair in track order, without
 * inventing cross-kind attributes or changing a target's time/media identity.
 */
export function pasteEffectAttributes(project: Project, clipboard: EffectClipboard, selection: readonly EffectSelection[]) {
  validClipboard(clipboard);
  const next = cloneProject(project), affected: EffectSelection[] = [];
  const selected = new Set(selection.map(key));
  for (const kind of EFFECT_KINDS) {
    const copies = clipboard.items.filter(item => item.kind === kind);
    const targets = effectSelectionOrder(project).filter(item => item.kind === kind && selected.has(key(item)));
    targets.forEach((selected, index) => {
      const copy = copies.length === 1 ? copies[0] : copies[index];
      if (!copy) return;
      const targetIndex = tracks(next)[kind]!.findIndex(item => item.id === selected.id);
      const target = tracks(next)[kind]![targetIndex];
      const replacement: EffectItem = kind === "subtitles"
        ? { ...target }
        : { ...structuredClone(copy.effect), id: target.id, start: target.start, duration: target.duration };
      if(kind==="overlays" || kind==="music"){
        const preserve=kind==="music"
          ? ["sourcePath","relativePath","name","sourceStart","sourceDuration","assetId"]
          : ["beforeStickerId","markerId","isChapter","followPlane","followSourceId","text","title","subtitle","badge","badgeNumber","attachToScreen","targetX","targetY"];
        if(kind==="overlays"){
          if(target.kind!==replacement.kind || Boolean(target.graphic)!==Boolean(replacement.graphic))return;
          if(target.graphic && replacement.graphic){
            const original=target.graphic as Record<string,unknown>;
            Object.assign(replacement.graphic,{purpose:original.purpose,binding:original.binding});
            replacement.variant=target.variant;
          }
        }
        for(const field of preserve){
          delete replacement[field];
          if(field in target)replacement[field]=target[field];
        }
      }
      if (kind === "subtitles") {
        // Style paste must preserve the target's text, timing and other content.
        delete replacement.style;
        if (copy.effect.style !== undefined) replacement.style = structuredClone(copy.effect.style);
      }
      if (kind === "screenMotions" || kind === "cameraMotions") {
        delete replacement.groupID; delete replacement.groupId;
        for (const field of ["groupID", "groupId"]) if (field in target) replacement[field] = target[field];
        if (typeof replacement.preferredReturnDuration === "number") replacement.returnDuration = replacement.preferredReturnDuration;
      }
      if (kind === "stickers") {
        replacement.sourcePath = target.sourcePath;
        replacement.layer = target.layer;
        for (const field of ["relativePath", "layerIndex","mediaSourceId","mediaSourceStart","mediaRate","mediaMuted","mediaVolume","mediaFrozen"]) {
          delete replacement[field];
          if (field in target) replacement[field] = target[field];
        }
      }
      tracks(next)[kind]![targetIndex] = replacement;
      affected.push(selected);
    });
  }
  if (!affected.length) throw Error(t("请选择与已复制效果同类型的目标片段。"));
  fitReturns(next, affected, false);
  return { project: next, selection: affected };
}

/** Preserve a complete authored group: exact durations and relative starts.
 * Like Swift, reject truncation/occupied exclusive lanes instead of silently
 * replacing an animation. Overlay and redaction layers may overlap.
 */
export function pasteEffects(project: Project, clipboard: EffectClipboard, proposedTime: number, edgeTolerance = 0, exactTime = false) {
  validClipboard(clipboard);
  if (!Number.isFinite(proposedTime)) throw Error(t("粘贴时间无效。"));
  const duration = videoDuration(project), fps = project.fps > 0 ? project.fps : 30;
  const first = Math.min(...clipboard.items.map(item => item.effect.start));
  const span = Math.max(...clipboard.items.map(item => item.effect.start + item.effect.duration)) - first;
  const placed = (at: number): EffectClipboard["items"] => clipboard.items.map(({kind, effect}) => ({kind, effect: {...effect, start: at + effect.start - first}}));
  const withinBounds = (at: number) => at >= 0 && placed(at).every(({kind, effect}) => isContentTrack(kind) || effect.start + effect.duration <= duration + 1e-6);
  const hasSpace = (at: number) => {
    if (!withinBounds(at)) return false;
    const additions = placed(at);
    return additions.every(({kind, effect}, index) => !exclusive(kind) ||
      !(tracks(project)[kind] || []).some(existing => overlaps(effect, existing)) &&
      !additions.slice(0, index).some(previous => previous.kind === kind && overlaps(effect, previous.effect)));
  };
  const candidates = [0, duration - span];
  if (edgeTolerance > 0) for (const point of timelineSnapPoints(project))
    for (const { effect } of clipboard.items) candidates.push(point - (effect.start-first), point - (effect.start-first) - effect.duration);
  for (const {kind, effect} of clipboard.items) for (const existing of tracks(project)[kind] || []) {
    candidates.push(existing.start + existing.duration - (effect.start - first), existing.start - effect.duration - (effect.start - first));
  }
  const tolerance = Math.max(Number.isFinite(edgeTolerance) ? edgeTolerance : 0, .5 / fps);
  const near = candidates.filter(at => Number.isFinite(at) && Math.abs(at - proposedTime) <= tolerance && hasSpace(at))
    .sort((a, b) => Math.abs(a - proposedTime) - Math.abs(b - proposedTime));
  const at = exactTime ? proposedTime : near[0] ?? Math.round(proposedTime * fps) / fps;
  if (!withinBounds(at)) throw Error(t("此位置到片尾的时长不足，无法粘贴完整片段。请选择更靠前的位置。"));
  if (!hasSpace(at)) throw Error(t("此处已有同轨道动画，无法粘贴完整片段。请在足够长的空白处粘贴。"));
  if (clipboard.items.some(item => item.kind === "cameraMotions") &&
    !(project.sources?.length ? project.sources.some(source => !!source.camera.sourcePath) : project.camera?.sourcePath))
    throw Error(t("当前项目没有摄像头素材，无法粘贴摄像运动片段。"));
  const next = cloneProject(project), selection: EffectSelection[] = [];
  let layer = Math.max(-1, ...(next.stickers || []).map(item => item.layer)) + 1;
  const items=placed(at);
  const mediaIds=new Map(items.filter(x=>x.kind==="stickers").map(x=>[x.effect.id,uid()]));
  for (const {kind, effect} of items) {
    const copy = structuredClone(effect);
    copy.id = kind==="stickers" ? mediaIds.get(effect.id)! : uid();
    if(kind==="overlays" && typeof copy.beforeStickerId==="string")
      copy.beforeStickerId=mediaIds.get(copy.beforeStickerId) ?? copy.beforeStickerId;
    if (kind === "screenMotions" || kind === "cameraMotions") { delete copy.groupID; delete copy.groupId; }
    if (kind === "stickers") {
      if (typeof copy.mediaSourceId==="string") assertTimelineInsertion(next,copy.mediaSourceId);
      if (copy.mediaSourceId && !next.sources?.some(s=>s.id===copy.mediaSourceId)) throw Error(t("当前项目没有引用的素材，请先导入。"));
      if (!copy.mediaSourceId && (typeof copy.sourcePath !== "string" || !copy.sourcePath)) throw Error(t("复制的贴图源文件已不可用，请重新复制该贴图。"));
      copy.layer = layer++;
    }
    (tracks(next)[kind] ||= []).push(copy);
    selection.push({kind, id: copy.id});
  }
  for (const kind of EFFECT_KINDS) if (exclusive(kind)) tracks(next)[kind]?.sort((a,b) => a.start - b.start);
  fitReturns(next, selection, true);
  return { project: next, selection, time: at };
}

export interface ClipboardPointer { x: number; y: number }
/** Re-read current viewport/content rectangles at paste time: scrolling and
 * timeline zoom must not reuse a stale cached timeline second value.
 */
export function clipboardInsertionTime(pointer: ClipboardPointer | null, viewport: {left:number;right:number;top:number;bottom:number} | null, contentLeft: number, pps: number, _duration: number, playhead: number): number {
  if (!pointer || !viewport || !Number.isFinite(pointer.x) || !Number.isFinite(pointer.y) || !Number.isFinite(contentLeft) || !Number.isFinite(pps) || pps <= 0
    || pointer.x < viewport.left || pointer.x > viewport.right || pointer.y < viewport.top || pointer.y > viewport.bottom) return playhead;
  return Math.max(0, (pointer.x - contentLeft) / pps);
}
