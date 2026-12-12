import { uid, type Project, type Segment } from "./model";
import { cloneProject } from "./projectClone";
import { promote, resolveSource } from "./projectSources";
import { assertTimelineInsertion } from "./timelineObjects";
import { copyEffects, pasteEffects, type EffectClipboard } from "./effectClipboard";
import { followers, owner, type ClipLink } from "./clipLinks";
import { insertBlock } from "./timelineGaps";
import { type EffectSelection } from "./effectSelection";
import { t } from "./i18n";
import { remapCopiedTransitions } from "./videoTransitions";

export interface TimelineClipboard {
  links?: ClipLink[];
  projectId: string;
  segments: Segment[];
  effects: EffectClipboard | null;
}

/** Video selection is packed in timeline order; effect clips retain their
 * authored lengths and follow the selected video interval containing them. */
export function copyTimeline(
  project: Project,
  ids: readonly string[],
  selection: readonly EffectSelection[],
): TimelineClipboard {
  const p = promote(project),
    intervals: { start: number; end: number; packed: number }[] = [];
  let clock = 0,
    packed = 0;
  const segments = p.segments.filter((s) => {
    clock = Math.max(clock, s.start ?? 0);
    const length = s.sourceDuration / s.playbackRate,
      keep = ids.includes(s.id);
    if (keep) {
      intervals.push({ start: clock, end: clock + length, packed });
      packed += length;
    }
    clock += length;
    return keep;
  });
  const all = followers(p, ids, selection);
  const effects = all.length ? copyEffects(p, all) : null;
  const links = p.clipLinks?.filter((l) => ids.includes(l.clip));
  if (!segments.length && !effects) throw Error(t("请先选择要复制的片段"));
  if (segments.length && effects) {
    for (const item of effects.items) {
      const linked = owner(p, { kind: item.kind, id: item.effect.id });
      const interval =
        intervals[segments.findIndex((s) => s.id === linked)] ??
        intervals.find((i) => item.effect.start >= i.start && item.effect.start < i.end);
      item.effect.start = interval
        ? interval.packed + item.effect.start - interval.start
        : item.effect.start - intervals[0].start;
    }
  }
  return structuredClone({ projectId: p.id, segments, effects, links });
}

export function pasteTimeline(
  project: Project,
  clipboard: TimelineClipboard,
  proposedTime: number,
  ripple = false,
) {
  if (project.id !== clipboard.projectId) throw Error(t("请在同一项目的主轨道或子轨道中粘贴"));
  if (!Number.isFinite(proposedTime)) throw Error(t("粘贴时间无效。"));
  if (!clipboard.segments.length) {
    const result = pasteEffects(project, clipboard.effects!, proposedTime);
    return { ...result, clips: [] as string[] };
  }
  let next = promote(project);
  for (const clip of clipboard.segments) {
    resolveSource(next, clip);
    assertTimelineInsertion(next, clip.sourceId!);
  }
  let at = Math.max(0, proposedTime);
  const copies = structuredClone(clipboard.segments).map((s) => ({ ...s, id: uid() }));
  for (const copy of copies) delete copy.start;
  remapCopiedTransitions(clipboard.segments, copies);
  at = insertBlock(next, copies, at, ripple);
  let selection: EffectSelection[] = [];
  if (clipboard.effects) {
    const first = Math.min(...clipboard.effects.items.map((item) => item.effect.start));
    const result = pasteEffects(next, clipboard.effects, at + first, 0, true);
    next = result.project;
    selection = result.selection;
    clipboard.effects.items.forEach(({ kind, effect }, i) => {
      const link = clipboard.links?.find((l) => l.kind === kind && l.id === effect.id);
      const clip = copies[clipboard.segments.findIndex((s) => s.id === link?.clip)];
      if (clip) (next.clipLinks ??= []).push({ ...selection[i], clip: clip.id });
    });
  }
  return { project: cloneProject(next), clips: copies.map((s) => s.id), selection, time: at };
}

/** Resolve the library identity rather than opening its backing file. */
export function timelineMaterialId(
  project: Project,
  clipId?: string,
  effect?: EffectSelection,
): string | undefined {
  if (clipId) {
    const clip = project.segments.find((s) => s.id === clipId);
    if (!clip) return undefined;
    const source=resolveSource(project,clip);
    return typeof source.imageAssetId==="string" ? source.imageAssetId : source.id;
  }
  if (effect?.kind !== "stickers" && effect?.kind !== "music") return undefined;
  const item = project[effect.kind]?.find((s) => s.id === effect.id) as
    | { assetId?: string; sourcePath?: string; mediaSourceId?:string }
    | undefined;
  const path = (s: string | undefined) => s?.replace(/\\/g, "/").toLocaleLowerCase();
  if (item?.mediaSourceId) return item.mediaSourceId;
  return project.mediaAssets?.find(
    (asset) =>
      asset.id === item?.assetId || (!!item?.sourcePath && path(asset.sourcePath) === path(item.sourcePath)),
  )?.id;
}
