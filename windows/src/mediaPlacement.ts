import { resolveCanvasRatio } from "./canvasRatio";
import { clipRanges, defaults, uid, type Project, type Segment, type Sticker } from "./model";
import { promote, segmentLayout } from "./projectSources";
import { makeSticker } from "./effectFactory";
import { deleteClips, insertBlock } from "./timelineGaps";
import { isTrackLocked } from "./trackLayout";
import { assertTimelineInsertion, timelineSource } from "./timelineObjects";
import { pruneLinks } from "./clipLinks";
import { t } from "./i18n";
import { transitionJoins } from "./videoTransitions";

const sharedFields = [
  "opacity",
  "flipX",
  "flipY",
  "animation",
  "exitAnimation",
  "animationCurve",
  "customCurve",
  "enterDuration",
  "exitDuration",
  "holdMotion",
  "motionAmount",
  "motionSpeed",
  "cornerRadius",
  "borderWidth",
  "borderColor",
  "shadowOpacity",
  "shadowRadius",
  "shadowOffsetX",
  "shadowOffsetY",
] as const;

export function sharedStyle(s: Partial<Sticker>): Partial<Sticker> {
  return Object.fromEntries(
    sharedFields.filter((k) => s[k] !== undefined).map((k) => [k, structuredClone(s[k])]),
  );
}

export function sourceHasSound(p: Project, id?: string | null, seen = new Set<string>()): boolean {
  if (id && seen.has(id)) return false;
  const obj = p.timelineLibrary?.objects.find((o) => o.id === id);
  if (obj) {
    const visited = new Set(seen).add(obj.id),
      content = obj.content;
    return !!(
      content.music?.length ||
      content.segments?.some((s) => !s.freeze && sourceHasSound(p, s.sourceId, visited)) ||
      content.stickers?.some(
        (s) => s.mediaSourceId && !s.mediaFrozen && sourceHasSound(p, s.mediaSourceId, visited),
      )
    );
  }
  const source = id ? p.sources?.find((a) => a.id === id) : p;
  return !!source && (source.hasAudio !== false || !!source.audio?.microphonePath);
}

export function mediaImpact(before: Project, after: Project) {
  const beforeRanges = clipRanges(before.segments);
  const afterRanges = clipRanges(after.segments);
  const moved = afterRanges.filter((r) =>
    beforeRanges.some((b) => b.segment.id === r.segment.id && Math.abs(b.start - r.start) > 0.001),
  ).length;
  const active = transitionJoins(after).filter((j) => j.transition);
  const transitions = transitionJoins(before).filter(
    (j) =>
      j.transition &&
      !active.some(
        (k) =>
          k.leftId === j.leftId &&
          k.rightId === j.rightId &&
          Math.abs(k.transition!.duration - j.transition!.duration) < 1e-6,
      ),
  ).length;
  const links = (before.clipLinks || []).filter((link) => {
    const current = after.clipLinks?.find((l) => l.kind === link.kind && l.id === link.id);
    const a = before[link.kind]?.find((e) => e.id === link.id),
      b = after[link.kind]?.find((e) => e.id === link.id);
    return (
      !current ||
      current.clip !== link.clip ||
      current.review ||
      a?.start !== b?.start ||
      a?.duration !== b?.duration
    );
  });
  return {
    moved,
    transitions,
    links: links.length,
    masks: links.filter((l) => l.kind === "redactions").length,
  };
}

export function reconcileMediaJoins(p: Project) {
  const joins = transitionJoins(p);
  for (const s of p.segments)
    if (s.transition) {
      const kept = joins.find((j) => j.leftId === s.id)?.transition;
      if (kept) s.transition = kept;
      else delete s.transition;
    }
}

export function overlayLayout(p: Project, s: Sticker, mode: string) {
  const source = s.mediaSourceId
    ? p.sources?.find((a) => a.id === s.mediaSourceId)
    : p.mediaAssets?.find((a) => a.sourcePath === s.sourcePath);
  const aspect =
    ((source?.height || p.height) / (source?.width || p.width)) *
    resolveCanvasRatio(p.canvas, p.width, p.height);
  const half = mode === "left" || mode === "right",
    corner = mode.startsWith("corner");
  const width = Math.min(corner ? 0.3 : half ? 0.45 : 0.92, (corner ? 0.32 : 0.9) / aspect);
  const x = half
    ? mode === "left"
      ? 0.25
      : 0.75
    : corner
      ? mode.endsWith("Left")
        ? 0.04 + width / 2
        : 0.96 - width / 2
      : 0.5;
  const y = corner ? 0.95 - (width * aspect) / 2 : 0.5;
  Object.assign(s, { x, y, width, rotation: 0 });
}

export type MediaTarget = { kind: "main" | "overlay"; id: string };
export function imageSource(p: Project, path: string) {
  const existing = p.sources?.find((a) => a.imageAssetId && a.sourcePath === path);
  if (existing) return existing;
  const asset = p.mediaAssets?.find((a) => a.kind === "image" && a.sourcePath === path);
  if (!asset?.width || !asset.height) throw Error(t("请先将图片导入素材库"));
  if (!p.sources?.length) Object.assign(p, promote(p));
  const source = {
    id: uid(),
    imageAssetId: asset.id,
    name: asset.name,
    sourcePath: path,
    width: asset.width,
    height: asset.height,
    duration: 5,
    fps: p.fps,
    hasAudio: false,
    pointerEvents: [],
    camera: { ...defaults.camera, enabled: false },
    audio: { ...defaults.audio },
  };
  (p.sources ||= []).push(source);
  delete p.libraryEmpty;
  return source;
}
export function insertImage(p: Project, path: string, at: number, ripple: boolean, duration = 5) {
  const source = imageSource(p, path),
    id = uid();
  insertBlock(
    p,
    [{ id, sourceId: source.id, sourceStart: 0, sourceDuration: duration, playbackRate: 1, freeze: true }],
    at,
    ripple,
  );
  return id;
}
export function transferMedia(
  p: Project,
  target: MediaTarget,
  copy: boolean,
  ripple: boolean,
  at?: number,
): MediaTarget {
  const destination = target.kind === "main" ? "stickers" : "video";
  const sourceTrack = target.kind === "main" ? "video" : "stickers";
  if (isTrackLocked(p, destination) || (!copy && isTrackLocked(p, sourceTrack)))
    throw Error(t("该轨道已锁定，点击左侧锁图标解锁后可编辑"));
  if (!p.sources?.length) Object.assign(p, promote(p));
  const id = uid();
  if (target.kind === "main") {
    const range = clipRanges(p.segments).find((r) => r.segment.id === target.id);
    if (!range) throw Error(t("片段不存在"));
    const { segment: s, start, end } = range,
      source = p.sources!.find((a) => a.id === s.sourceId)!;
    const rect = segmentLayout(p, s);
    const item: Sticker = {
      ...makeSticker(source.imageAssetId ? source.sourcePath : "", at ?? start, end, 0),
      id,
      duration: end - start,
      layer: Math.max(-1, ...(p.stickers || []).map((a) => a.layer)) + 1,
      x: (rect.left + rect.width / 2) / p.width,
      y: (rect.top + rect.height / 2) / p.height,
      width: rect.width / p.width,
      rotation: s.placement?.rotation || 0,
      crop: s.crop && { ...s.crop },
      animation: "none",
      cornerRadius: 0,
      shadowOpacity: 0,
      backdropBlur: 0,
      enterDuration: 0.7,
      exitDuration: 0.22,
      ...sharedStyle(s.mediaStyle || {}),
      ...(source.imageAssetId
        ? {}
        : {
            mediaSourceId: source.id,
            mediaSourceStart: s.sourceStart,
            mediaRate: s.playbackRate,
            mediaFrozen: s.freeze,
            mediaMuted: copy || !!s.mediaMuted,
            mediaVolume: s.mediaVolume ?? 1,
          }),
    };
    if (!copy) {
      deleteClips(p, [s.id], false);
      reconcileMediaJoins(p);
    }
    (p.stickers ||= []).push(item);
    return { kind: "overlay", id };
  }
  const s = p.stickers?.find((a) => a.id === target.id);
  if (!s) throw Error(t("片段不存在"));
  const source = s.mediaSourceId
    ? p.sources!.find((a) => a.id === s.mediaSourceId)
    : imageSource(p, s.sourcePath);
  if (!source) throw Error(t("素材已移除"));
  const freeze = !!source.imageAssetId || s.mediaFrozen,
    rate = freeze ? 1 : s.mediaRate || 1;
  const start = s.mediaSourceStart || 0,
    length = freeze ? s.duration : Math.min(s.duration * rate, source.duration - start);
  if (length <= 0) throw Error(t("素材剩余时长不足"));
  const fit = Math.min(1, (p.height * source.width) / (p.width * source.height));
  const segment: Segment = {
    id,
    sourceId: source.id,
    sourceStart: start,
    sourceDuration: length,
    playbackRate: rate,
    freeze,
    crop: s.crop && { ...s.crop },
    mediaStyle: sharedStyle(s),
    mediaMuted: copy || s.mediaMuted !== false,
    mediaVolume: s.mediaVolume ?? 1,
    placement: {
      mode: "fit",
      scale: Math.max(0.01, Math.min(10, s.width / fit)),
      positionX: 0.5,
      positionY: 0.5,
      offsetX: s.x - 0.5,
      offsetY: s.y - 0.5,
      rotation: s.rotation,
    },
  };
  if (!copy) {
    p.stickers = p.stickers!.filter((a) => a.id !== s.id);
    pruneLinks(p);
  }
  insertBlock(p, [segment], at ?? s.start, ripple);
  reconcileMediaJoins(p);
  return { kind: "main", id };
}
export function independentMedia(p: Project, target: MediaTarget) {
  const clip = target.kind === "main" ? p.segments.find((s) => s.id === target.id) : undefined;
  const item = target.kind === "overlay" ? p.stickers?.find((s) => s.id === target.id) : undefined;
  const original = p.timelineLibrary?.objects.find((o) => o.id === (clip?.sourceId ?? item?.mediaSourceId));
  if (!original) throw Error(t("未找到可复用片段"));
  const object = { ...structuredClone(original), id: uid(), name: original.name + t(" 副本"), revision: 1 };
  p.timelineLibrary!.objects.push(object);
  (p.sources ||= []).push(timelineSource(p, object));
  if (clip) clip.sourceId = object.id;
  if (item) item.mediaSourceId = object.id;
}
export function replaceMedia(p: Project, target: MediaTarget, id: string) {
  if (!p.sources?.length) Object.assign(p, promote(p));
  const image = p.mediaAssets?.find((a) => a.id === id && a.kind === "image");
  if (!image) assertTimelineInsertion(p, id);
  const source = image ? imageSource(p, image.sourcePath) : p.sources?.find((a) => a.id === id);
  if (!source) throw Error(t("素材已移除"));
  if (target.kind === "overlay") {
    const s = p.stickers!.find((a) => a.id === target.id)!;
    s.sourcePath = image?.sourcePath || "";
    s.mediaSourceId = image ? undefined : source.id;
    s.mediaSourceStart = 0;
    s.mediaFrozen = !!s.mediaFrozen && !image;
    if (!image && !s.mediaFrozen) s.duration = Math.min(s.duration, source.duration / (s.mediaRate || 1));
  } else {
    const ranges = clipRanges(p.segments);
    for (const r of ranges) r.segment.start = r.start;
    const s = p.segments.find((a) => a.id === target.id)!;
    const wasFreeze = !!s.freeze && !p.sources?.find((a) => a.id === s.sourceId)?.imageAssetId;
    s.sourceId = source.id;
    s.sourceStart = 0;
    s.freeze = !!image || wasFreeze;
    for (const link of p.clipLinks || []) if (link.clip === s.id) link.review = true;
    if (image) {
      s.sourceDuration /= s.playbackRate;
      s.playbackRate = 1;
    } else if (!s.freeze) s.sourceDuration = Math.min(s.sourceDuration, source.duration);
    reconcileMediaJoins(p);
  }
}
