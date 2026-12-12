import { convertFileSrc } from "@tauri-apps/api/core";
import { isNative } from "./model";
import { LENS_TRACK_KINDS, normalizeTrackOrder } from "./trackLayout";
export { LENS_TRACK_KINDS, lockedTracks, isTrackLocked } from "./trackLayout";
import { imageLayers } from "./imageLayers";
import { Fragment, useRef } from "react";
import {
  Link2, Camera,
  Expand,
  Focus,
  Image,
  Lock,
  LockOpen,
  MessageSquare,
  Scan,
  ZoomIn,
  type LucideIcon, Music, Type, Eye, EyeOff, Volume2, VolumeX } from "lucide-react";
import { videoDuration, type Project } from "./model";
import { ADJACENCY, motionOf, resolveZooms } from "./motion";
import type { MotionSettings } from "./model";
import { effectPreviewCurve, type EffectPreviewItem, type EffectPreviewCurve } from "./effectPreviewCurve";
import { t } from "./i18n";
/** Shared vertical geometry for the editor, labels, and scroll contents. */
export const TIMELINE_LAYOUT = {
  rulerHeight: 30,
  videoTrackHeight: 64,
  effectLaneHeight: 40,
  effectInset: 2,
  effectItemHeight: 36,
  collapsedTrackHeight: 24,
  markerTrackHeight: 36,
  toolbarHeight: 38,
  statusHeight: 24,
  minimumPanelHeight: 250,
  defaultViewportFraction: 0.35,
  reservedWorkspaceHeight: 336,
} as const;
export type EffectKind =
  | "zooms"
  | "screenMotions"
  | "cameraMotions"
  | "stickers"
  | "redactions"
  | "music"
  | "subtitles"
  | "overlays";
export interface TrackEffect extends EffectPreviewItem {
  id: string;
  start: number;
  duration: number;
  scale?: number;
  origin?: string;
  transition?: number;
  sourcePath?: string;
  mediaSourceId?: string;
  /** Set when this clip immediately follows another clip of the same kind (seamless pan/handoff). */
  chainedFrom?: boolean;
}
/** Read-only visualization: dragging and trimming remain owned by the clip. */
function EffectCurve({
  curve,
  chained = false,
}: {
  curve: Pick<EffectPreviewCurve, "points" | "boundaries">;
  chained?: boolean;
}) {
  const points = curve.points.map(point => `${point.x * 100},${22 - point.y * 20}`).join(" ");
  // When seamlessly chained from an adjacent clip:
  // - 1 continuous solid top line (sustained scale across the handoff + hold)
  // - 2 crossing dashed curves inside the transition (rising incoming + falling outgoing pan)
  const handoffEnd = chained
    ? curve.boundaries.find((b) => b.x > 0 && b.x < 1)?.x ?? 0
    : 0;
  const handoffSegment =
    chained && handoffEnd > 0
      ? curve.points.filter((p) => p.x <= handoffEnd + 1e-6)
      : [];
  const risingDashed = handoffSegment
    .map((p) => `${p.x * 100},${22 - p.y * 20}`)
    .join(" ");
  const fallingDashed = handoffSegment
    .map((p) => `${p.x * 100},${2 + p.y * 20}`)
    .join(" ");
  return (
    <svg className="effect-preview-curve" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <path className="effect-curve-baseline" d="M 0 22 H 100" />
      {curve.boundaries.filter(boundary => boundary.x > 0 && boundary.x < 1).map(boundary => (
        <line key={boundary.time} className="effect-curve-phase" x1={boundary.x * 100} x2={boundary.x * 100} y1="1" y2="23" />
      ))}
      {chained && handoffEnd > 0 ? (
        <>
          <polygon className="effect-curve-fill" points="0,24 0,2 100,2 100,24" />
          <line className="effect-curve-sustain" x1="0" y1="2" x2="100" y2="2" />
          {risingDashed && <polyline className="effect-curve-handoff" points={risingDashed} />}
          {fallingDashed && <polyline className="effect-curve-handoff" points={fallingDashed} />}
        </>
      ) : (
        <>
          {!!curve.points.length && <polygon className="effect-curve-fill" points={`0,24 ${points} 100,24`} />}
          <polyline className="effect-curve-line" points={points} />
        </>
      )}
    </svg>
  );
}
export interface EffectTrackItem {
  item: TrackEffect;
  lane: number;
  shown: TrackEffect;
  /** Real effect kind when multiple kinds share a merged track (e.g. Lens track). */
  itemKind?: EffectKind;
  itemClassName?: string;
}

export interface EffectTrack {
  kind: EffectKind;
  label: string;
  icon: LucideIcon;
  /** `shown` carries the evaluated return (none into a touching clip). */
  items: EffectTrackItem[];
  /** The project's spring and default easing, for the curves. */
  motion: MotionSettings;
  height: number;
  collapsed: boolean;
  className: string;
  /** Kept in the project but left out of preview and export. */
  disabled?: boolean;
  disabledKinds?: readonly EffectKind[];
  /** All underlying kinds represented by this visual track row. */
  mergedKinds?: readonly EffectKind[];
}


function itemTailSeconds(kind: EffectKind, shown: TrackEffect): number {
  const tail =
    kind === "zooms"
      ? (shown as { exitDuration?: number }).exitDuration
      : (kind === "screenMotions" || kind === "cameraMotions") && "returnDuration" in shown
        ? shown.returnDuration
        : 0;
  return typeof tail === "number" && Number.isFinite(tail) ? Math.max(0, tail) : 0;
}

function redactionStyleLabel(style?: string): string {
  if (style === "spotlight") return t("聚光灯");
  if (style === "magnifier") return t("局部放大镜");
  if (style === "mosaic" || style === "pixelate") return t("马赛克");
  if (style === "solid" || style === "black") return t("纯色遮挡");
  return t("景深虚化");
}

function effectBlockCaption(kind: EffectKind, item: TrackEffect, fallbackLabel: string): string {
  if (kind === "zooms") {
    return t("聚焦 {scale}× · {origin}", {
      scale: String((item.scale ?? 1.5).toFixed(1)),
      origin: item.origin === "automatic" ? t("自动") : t("手动"),
    });
  }
  if (kind === "screenMotions") return t("3D 运镜");
  if (kind === "cameraMotions") return t("摄像头镜头");
  if (kind === "redactions") return redactionStyleLabel((item as { style?: string }).style);
  if (kind === "subtitles") {
    return (item as { text?: string }).text?.trim().replace(/\s+/g, " ") || t("空字幕");
  }
  if (kind === "overlays") {
    const ov = item as { kind?: string; title?: string; text?: string; variant?: string; badgeNumber?: number };
    if (ov.kind === "titleCard") return `${t("标题")} · ${ov.title?.trim() || t("章节标题卡")}`;
    if (ov.variant === "badge") return `${ov.badgeNumber ?? 1}. ${ov.text?.trim() || t("徽章")}`;
    return ov.text?.trim() || t("画面标注");
  }
  if (kind === "music") return String((item as { name?: string }).name || t(fallbackLabel));
  return t(fallbackLabel);
}

/**
 * Editor-facing timeline tracks:
 * - Merges lens effects (zooms / screenMotions / cameraMotions) into a single
 *   multi-lane "镜头" track so overlaps automatically fan out into sub-lanes.
 * - Hides empty tracks by default so the timeline grows cleanly on demand.
 */
export function buildTimelineTracks(
  project: Project | null,
  collapsed: Partial<Record<EffectKind, boolean>>,
  order?: readonly EffectKind[],
  options: { hideEmpty?: boolean; mergeLensTrack?: boolean; disabled?: readonly EffectKind[] } = {},
): EffectTrack[] {
  const { hideEmpty = true, mergeLensTrack = true, disabled = [] } = options;
  const raw = buildEffectTracks(project, collapsed, order);
  const byKind = new Map(raw.map((track) => [track.kind, track]));
  const result: EffectTrack[] = [];
  let lensEmitted = false;

  for (const track of raw) {
    if (mergeLensTrack && LENS_TRACK_KINDS.includes(track.kind)) {
      if (lensEmitted) continue;
      lensEmitted = true;
      const combinedEntries: Array<{
        kind: EffectKind;
        className: string;
        item: TrackEffect;
        shown: TrackEffect;
      }> = [];
      for (const lensKind of LENS_TRACK_KINDS) {
        const sub = byKind.get(lensKind);
        if (!sub) continue;
        for (const entry of sub.items) {
          combinedEntries.push({
            kind: lensKind,
            className: sub.className,
            item: entry.item,
            shown: entry.shown,
          });
        }
      }
      combinedEntries.sort((a, b) => a.item.start - b.item.start);
      const ends: number[] = [];
      const items: EffectTrackItem[] = combinedEntries.map((entry) => {
        let lane = ends.findIndex((end) => end <= entry.item.start + 0.001);
        if (lane < 0) lane = ends.length;
        ends[lane] = entry.item.start + entry.item.duration + itemTailSeconds(entry.kind, entry.shown);
        return {
          item: entry.item,
          shown: entry.shown,
          lane,
          itemKind: entry.kind,
          itemClassName: entry.className,
        };
      });
      const isCollapsed = !!collapsed.zooms;
      const lensTrack: EffectTrack = {
        kind: "zooms",
        label: "镜头",
        icon: Focus,
        className: "zoom",
        items,
        motion: motionOf(project ?? {}),
        collapsed: isCollapsed,
        height: isCollapsed
          ? TIMELINE_LAYOUT.collapsedTrackHeight
          : Math.max(1, ends.length) * TIMELINE_LAYOUT.effectLaneHeight,
        disabled: LENS_TRACK_KINDS.every((k) => disabled.includes(k)),
        disabledKinds: LENS_TRACK_KINDS.filter(k => disabled.includes(k)),
        mergedKinds: LENS_TRACK_KINDS,
      };
      if (!hideEmpty || lensTrack.items.length > 0) result.push(lensTrack);
      continue;
    }

    const renamed: EffectTrack = {
      ...track,
      label: track.kind === "redactions" ? "区域效果" : track.kind === "stickers" ? "叠加" : track.kind === "music" ? "音频" : track.label,
      disabled: disabled.includes(track.kind),
    };
    if (!hideEmpty || renamed.items.length > 0) result.push(renamed);
  }

  // Dedicated first-class "图文" track for title cards & screen callouts (behaves identically to subtitles).
  const overlaySource = ([...(project?.overlays || [])] as unknown as TrackEffect[]).sort(
    (a, b) => a.start - b.start,
  );
  if (!hideEmpty || overlaySource.length > 0) {
    const ends: number[] = [];
    const items: EffectTrackItem[] = overlaySource.map((item) => {
      let lane = ends.findIndex((end) => end <= item.start + 0.001);
      if (lane < 0) lane = ends.length;
      ends[lane] = item.start + item.duration;
      return { item, lane, shown: item, itemKind: "overlays", itemClassName: "overlay" };
    });
    const isCollapsed = !!collapsed.overlays;
    const overlayTrack: EffectTrack = {
      kind: "overlays",
      label: "图文",
      icon: MessageSquare,
      className: "overlay",
      items,
      motion: motionOf(project ?? {}),
      collapsed: isCollapsed,
      height: isCollapsed
        ? TIMELINE_LAYOUT.collapsedTrackHeight
        : Math.max(1, ends.length) * TIMELINE_LAYOUT.effectLaneHeight,
      disabled: disabled.includes("overlays"),
    };
    result.push(overlayTrack);
  }
  const groups = normalizeTrackOrder(order);
  const position = (kind: EffectKind) => groups.indexOf(LENS_TRACK_KINDS.includes(kind) ? "zooms" : kind);
  return result.sort((a,b) => position(a.kind) - position(b.kind));
}

export function visibleEffectOrder(tracks: EffectTrack[]) {
  return tracks.flatMap(track => [...track.items]
    .sort((a,b) => a.item.start - b.item.start || a.lane - b.lane)
    .map(entry => ({kind: entry.itemKind ?? track.kind, id: entry.item.id})));
}

// Retain lane geometry during move/trim while still painting live times and labels.
export function stabilizeTrackLanes(tracks: EffectTrack[], baseline: EffectTrack[]) {
  return tracks.map(track => {
    const before = baseline.find(row => row.kind === track.kind);
    if (!before || before.collapsed !== track.collapsed) return track;
    const key = (entry: EffectTrack["items"][number]) => (entry.itemKind ?? track.kind) + ":" + entry.item.id;
    const lanes = new Map(before.items.map(entry => [key(entry), entry.lane]));
    // Alt-copy introduces temporary IDs. Keep every existing row stationary
    // and show the copies in provisional rows until the gesture commits.
    let added=0;
    const firstFree=before.items.reduce((m,i)=>Math.max(m,i.lane+1),0);
    const items=track.items.map(entry=>({...entry,lane:lanes.get(key(entry))??(firstFree+added++)}));
    return {...track,height:before.height+(track.collapsed?0:added*TIMELINE_LAYOUT.effectLaneHeight),items};
  });
}

export function buildEffectTracks(
  project: Project | null,
  collapsed: Partial<Record<EffectKind, boolean>>,
  order?: readonly EffectKind[],
): EffectTrack[] {
  const definitions: {
    kind: EffectKind;
    label: string;
    icon: LucideIcon;
    className: string;
  }[] = [
    { kind: "zooms", label: "缩放", icon: ZoomIn, className: "zoom" },
    {
      kind: "screenMotions",
      label: "屏幕 3D",
      icon: Expand,
      className: "screen",
    },
    {
      kind: "cameraMotions",
      label: "摄像头运镜",
      icon: Camera,
      className: "camera",
    },
    { kind: "stickers", label: "贴图", icon: Image, className: "sticker" },
    {
      kind: "redactions",
      label: "聚焦柔化",
      icon: Scan,
      className: "redaction",
    },
    { kind: "music", label: "音乐", icon: Music, className: "music" },
    { kind: "subtitles", label: "字幕", icon: Type, className: "subtitle" },
  ];
  if (order) definitions.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const zoomExits = new Map<string, number>();
  if (project) for (const clip of resolveZooms(project.zooms, videoDuration(project))) zoomExits.set(project.zooms[clip.index].id, clip.exit);
  return definitions.map((track) => {
    const layers: {item: TrackEffect; lane: number}[] = [];
    const ends: number[] = [],
      sorted = (track.kind === "stickers" ? imageLayers(project || {}) : ([...(project?.[track.kind] || [])] as TrackEffect[]).sort((a, b) => a.start - b.start)),
      items = sorted.map((item, index) => {
          let lane = ends.findIndex((end) => end <= item.start + 0.001);
          if (track.kind === "stickers") {
            // Frontmost first. Reuse space without reversing overlapping layers.
            lane = 0;
            for (const prior of layers) {
              if (prior.item.start < item.start + item.duration && item.start < prior.item.start + prior.item.duration)
                lane = Math.max(lane, prior.lane + 1);
            }
            layers.push({item, lane});
          }
          if (lane < 0) lane = ends.length;
          let shown = item;
          const prev = index > 0 ? sorted[index - 1] : undefined;
          const chainedFrom =
            !!prev &&
            (track.kind === "zooms" || track.kind === "screenMotions" || track.kind === "cameraMotions") &&
            Math.abs(item.start - (prev.start + prev.duration)) <= ADJACENCY;
          if (track.kind === "zooms") shown = { ...item, exitDuration: zoomExits.get(item.id) ?? 0, chainedFrom } as TrackEffect;
          else if (track.kind === "screenMotions" || track.kind === "cameraMotions") {
            const next = sorted[index + 1];
            const returnDuration =
              next && Math.abs(next.start - (item.start + item.duration)) <= ADJACENCY
                ? 0
                : (item as { returnDuration?: number }).returnDuration;
            shown = { ...item, returnDuration, chainedFrom } as TrackEffect;
          }
          const tail = track.kind === "zooms" ? (shown as { exitDuration?: number }).exitDuration
            : (track.kind === "screenMotions" || track.kind === "cameraMotions") && "returnDuration" in shown ? shown.returnDuration : 0;
          ends[lane] = item.start + item.duration + (Number.isFinite(tail) ? Math.max(0, tail as number) : 0);
          return { item, lane, shown };
        });
    return {
      ...track,
      items,
      motion: motionOf(project ?? {}),
      collapsed: !!collapsed[track.kind],
      height: collapsed[track.kind]
        ? TIMELINE_LAYOUT.collapsedTrackHeight
        : Math.max(1, ends.length) * TIMELINE_LAYOUT.effectLaneHeight + (track.kind === "stickers" && items.length ? 24 : 0),
    };
  });
}
type TrackMedia = readonly {id: string; name?: string; thumbnail?: string}[];

export function EffectTrackLabels({
  mediaItems,
  tracks,
  lockedKinds,
  onToggle,
  onSelectTrack,
  onToggleLocked,
  onToggleDisabled,
  onReorder,
  onImageOrder, selectedImage,
}: {
  tracks: EffectTrack[];
  mediaItems?: TrackMedia;
  lockedKinds?: readonly string[];
  onToggle: (kind: EffectKind) => void;
  /** Clicking the track header body selects all elements on this track. */
  onSelectTrack?: (kind: EffectKind) => void;
  /** Toggle lock state on a track (blocks all editing, selection, dragging, and transforms). */
  onToggleLocked?: (kind: EffectKind) => void;
  onToggleDisabled?: (kind: EffectKind) => void;
  selectedImage?: string;
  onImageOrder?: (id: string, target: string) => void;
  /** Drag a track header onto another to reorder. */
  onReorder?: (kind: EffectKind, target: EffectKind) => void;
}) {
  const drag = useRef<{ kind: EffectKind; y: number; moved: boolean; over: HTMLElement | null } | null>(null);
  const imageDrag=useRef<{id:string;y:number;moved:boolean;over:HTMLElement|null}|null>(null);
  // The dragged header follows the pointer and is painted above its neighbours,
  // so the topmost element under the pointer is the header itself; look past it.
  const targetAt = (x: number, y: number, dragged: EffectKind) => {
    for (const element of document.elementsFromPoint(x, y)) {
      const track = element.closest<HTMLElement>("[data-track-kind]");
      if (track && track.dataset.trackKind !== dragged) return track;
    }
    return null;
  };
  const order = tracks.map(track => track.kind);
  function layerLabels(items: EffectTrack["items"]) {
    const rows = new Map<number, EffectTrack["items"][number]>();
    for (const entry of items) {
      if (!rows.has(entry.lane) || entry.item.id === selectedImage) rows.set(entry.lane, entry);
    }
    return [...rows.values()];
  }
  return (
    <>
      {tracks.map(({ kind, label, icon: Icon, height, collapsed, items, disabled, disabledKinds }) => {
        const locked = Boolean(lockedKinds?.includes(kind));
        return (
        <div
          key={kind}
          data-track-kind={kind}
          className={`effect-label ${collapsed ? "collapsed" : ""} ${disabled ? "disabled" : ""} ${locked ? "is-locked" : ""}`}
          style={{ height }}
          title={locked ? t("轨道已锁定 · 点击右侧锁图标解锁") : t("点击头部选中轨道内全部元素 · 拖动调整顺序")}
          onPointerDown={event => {
            if (event.button !== 0 || !event.currentTarget.contains(event.target as Node) || (event.target as Element).closest('button, [role="menu"], [role="menuitem"], .image-layer-rows')) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { kind, y: event.clientY, moved: false, over: null };
          }}
          onPointerMove={event => {
            const g = drag.current;
            if (!g || !onReorder) return;
            if (!g.moved && Math.abs(event.clientY - g.y) < 4) return;
            g.moved = true;
            event.currentTarget.classList.add("dragging");
            // The header follows the pointer while dragging.
            event.currentTarget.style.transform = `translateY(${event.clientY - g.y}px)`;
            const over = targetAt(event.clientX, event.clientY, kind);
            if (over !== g.over) {
              g.over?.classList.remove("drop-target", "drop-after");
              // Moving down lands after the target, moving up lands before it.
              if (over) over.classList.add("drop-target", ...(order.indexOf(over.dataset.trackKind as EffectKind) > order.indexOf(kind) ? ["drop-after"] : []));
              g.over = over;
            }
          }}
          onPointerUp={event => {
            const g = drag.current;
            drag.current = null;
            event.currentTarget.classList.remove("dragging");
            event.currentTarget.style.transform = "";
            g?.over?.classList.remove("drop-target", "drop-after");
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            const target = g?.over?.dataset.trackKind as EffectKind | undefined;
            if (g?.moved && target && target !== kind) {
              onReorder?.(kind, target);
            } else if (g && !g.moved) {
              onSelectTrack?.(kind);
            }
          }}
        >
          {kind === "stickers" && !collapsed && !locked && <div className="image-layer-rows" onPointerDown={e=>e.stopPropagation()}>
            {layerLabels(items).map(({item,lane})=><div key={item.id} data-image-layer-id={item.id} className="image-layer-row" style={{top:24+lane*TIMELINE_LAYOUT.effectLaneHeight}} role="button" tabIndex={0}
              onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);imageDrag.current={id:item.id,y:e.clientY,moved:false,over:null};}}
              onPointerMove={e=>{const d=imageDrag.current;if(!d)return;e.stopPropagation();if(!d.moved&&Math.abs(e.clientY-d.y)<4)return;d.moved=true;e.currentTarget.classList.add('dragging');const over=document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest<HTMLElement>('[data-image-layer-id]')).find(el=>el&&el.dataset.imageLayerId!==d.id)||null;if(over!==d.over){d.over?.classList.remove('image-drop-target');over?.classList.add('image-drop-target');d.over=over;}}}
              onPointerUp={e=>{e.stopPropagation();const d=imageDrag.current;imageDrag.current=null;e.currentTarget.classList.remove('dragging');d?.over?.classList.remove('image-drop-target');if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);if(d?.moved&&d.over?.dataset.imageLayerId)onImageOrder?.(d.id,d.over.dataset.imageLayerId);}}
              onPointerCancel={e=>{e.stopPropagation();imageDrag.current?.over?.classList.remove('image-drop-target');imageDrag.current=null;e.currentTarget.classList.remove('dragging');}}
              onKeyDown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();e.stopPropagation();onImageOrder?.(item.id,e.key==='ArrowUp'?'up':'down');}}}
              title={t("拖动调整图片层级，上方显示在前方")} aria-label={t("拖动图片排序")}>
              <span className="image-layer-grip" aria-hidden>⋮⋮</span><span className="image-layer-name">{mediaItems?.find(source => source.id === item.mediaSourceId)?.name || item.sourcePath?.split(/[\\/]/).pop() || `${lane+1}`}</span>
            </div>)}
          </div>}
          <div className="track-heading">
            <button className="track-fold" aria-expanded={!collapsed} aria-label={collapsed ? t("展开轨道") : t("折叠轨道")}
              title={collapsed ? t("展开轨道") : t("折叠轨道")}
              onPointerDown={event => event.stopPropagation()}
              onClick={event => { event.stopPropagation(); onToggle(kind); }}>{collapsed ? "▸" : "▾"}</button>
            <Icon size={14} />
            <span title={items.length ? t("{count} 个片段", { count: items.length }) : undefined}>{t(label)}{collapsed && items.length>0 ? ` · ${items.length}` : ""}</span>
            {onToggleDisabled && (
              <button
                className={`track-power ${disabled ? "off" : ""}`} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
                title={kind === "music" ? (disabled ? t("取消音乐静音") : t("音乐静音")) : disabled ? t("启用轨道") : t("停用轨道（保留内容，预览与导出不生效）")}
                aria-label={kind === "music" ? (disabled ? t("取消音乐静音") : t("音乐静音")) : disabled ? t("启用{track}轨道", { track: t(label) }) : t("停用{track}轨道", { track: t(label) })}
                aria-pressed={!disabled && disabledKinds?.length ? "mixed" : !disabled}
                onClick={event => { event.stopPropagation(); onToggleDisabled(kind); }}
              >
                {kind === "music" ? (disabled ? <VolumeX size={12} /> : <Volume2 size={12} />) : disabled ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
            )}
            {onToggleLocked && (
              <button
                className={`track-lock ${locked ? "is-locked" : ""}`} onPointerDown={event => { event.preventDefault(); event.stopPropagation(); }}
                title={locked ? t("解锁{track}轨道", { track: t(label) }) : t("锁定{track}轨道（禁止选择、剪辑与变换）", { track: t(label) })}
                aria-label={locked ? t("解锁{track}轨道", { track: t(label) }) : t("锁定{track}轨道", { track: t(label) })}
                aria-pressed={locked}
                onClick={event => { event.stopPropagation(); onToggleLocked(kind); }}
              >
                {locked ? <Lock size={12} /> : <LockOpen size={12} />}
              </button>
            )}
          </div>
        </div>
        );
      })}
    </>
  );
}
export function EffectTrackRows({
  viewportLeft,viewportWidth,
  mediaItems,
  tracks,
  lockedKinds,
  pps,
  assetColors,
  links, linkedSelection, clipMove,
  selectedZoom,
  selectedEffect,
  selectedEffects,
  gesture,
  onSelect,
  onContextMenu,
  onDrag,
  onSeek,
}: {
  tracks: EffectTrack[];
  lockedKinds?: readonly string[];
  viewportLeft?:number;viewportWidth?:number;
  mediaItems?: TrackMedia;
  pps: number;
  assetColors?: ReadonlyMap<string,string | undefined>;
  links?: import("./clipLinks").ClipLink[];
  linkedSelection?: string[];
  clipMove?: { shifts:Record<string,number>; items: { kind:EffectKind; id:string }[]; dx:number };
  selectedZoom: string;
  selectedEffect: string;
  selectedEffects?: Array<{ kind: EffectKind; id: string }>;
  gesture?: { items: Array<{ kind: EffectKind; id: string }>; edge: "move" | "start" | "end" } | null;
  onSelect: (kind: EffectKind, item: TrackEffect, event: React.MouseEvent<HTMLElement>) => void;
  onContextMenu?: (kind: EffectKind, item: TrackEffect, event: React.MouseEvent<HTMLElement>) => void;
  onDrag: (
    e: React.PointerEvent,
    kind: EffectKind,
    id: string,
    edge?: "move" | "start" | "end",
  ) => void;
  onSeek: (e: React.MouseEvent<HTMLElement>) => void;
}) {
  // Dragging expands the scrollable area. Only the time scale controls widths.
  const media = new Map(mediaItems?.map(source => [source.id, source]));
  function stripe(item: TrackEffect) {
    const color = item.sourcePath && assetColors?.get(item.sourcePath);
    return color ? <i className="object-stripe" aria-hidden style={{background:color}}/> : null;
  }
  const selectedKeys=new Set(selectedEffects?.map(e=>e.kind+":"+e.id));
  const movingKeys=new Set(gesture?.items.map(e=>e.kind+":"+e.id));
  const copiedKeys=new Set(clipMove?.items.map(e=>e.kind+":"+e.id));
  const linked=new Map(links?.map(l=>[l.kind+":"+l.id,l.clip]));
  const anchor=(kind:EffectKind,item:TrackEffect)=>linked.get(kind+":"+item.id);
  const highlight=(kind:EffectKind,item:TrackEffect)=>linkedSelection?.includes(anchor(kind,item)||"")?"linked-highlight":"";
  function left(kind: EffectKind, item: TrackEffect) {
    const selected = copiedKeys.has(kind+":"+item.id);
    return Math.max(0,item.start * pps + (selected ? clipMove!.dx : clipMove?.shifts?.[anchor(kind,item)||""] ?? 0));
  }
  return (
    <>
      {tracks.map((track) => {
        // Keep short tracks and marquee selection fully mounted. For long
        // recordings, overscan a viewport on both sides and retain gestures.
        const visible=track.items.length<160 || viewportLeft===undefined || !viewportWidth ? track.items :
          track.items.filter(({item,itemKind,shown})=>{
            const kind=itemKind??track.kind,x=left(kind,item),key=kind+":"+item.id;
            return movingKeys.has(key) || (selectedKeys.size===1 && selectedKeys.has(key)) ||
              (x<=viewportLeft+2*viewportWidth && x+(item.duration+itemTailSeconds(kind,shown))*pps>=viewportLeft-viewportWidth);
          });
        const lanes = track.items.reduce((count, entry) => Math.max(count, entry.lane + 1), 1);
        const locked = Boolean(lockedKinds?.includes(track.kind));
        return (
        <div
          key={track.kind}
          data-track-kind={track.kind}
          data-track-locked={locked || undefined}
          className={`effect-track track-${track.className} ${track.collapsed ? "collapsed" : ""} ${track.disabled ? "disabled" : ""} ${locked ? "is-locked" : ""}`}
          style={{ height: track.height }}
          onClick={onSeek}
        >
          {track.collapsed ? (
            visible.map(({ item, lane, shown, itemKind, itemClassName }) => {
              const effKind = itemKind ?? track.kind;
              const effClass = itemClassName ?? track.className;
              const pitch = Math.min(7, (TIMELINE_LAYOUT.collapsedTrackHeight - 8) / lanes);
              const height = Math.max(1, pitch - 1);
              const tail = itemTailSeconds(effKind, shown);
              const span = item.duration + tail;
              const selected = selectedEffects !== undefined
                ? selectedKeys.has(effKind+":"+item.id)
                : (effKind === "zooms" ? selectedZoom : selectedEffect) === item.id;
              const source = item.mediaSourceId ? media.get(item.mediaSourceId) : undefined;
              const caption = source?.name || effectBlockCaption(effKind, item, track.label);
              const label = `${caption} · ${item.start.toFixed(2)}–${(item.start + span).toFixed(2)}s`;
              return <button key={`${effKind}:${item.id}`} type="button"
                data-effect-kind={effKind} data-effect-id={item.id}
                data-track-disabled={track.disabledKinds?.includes(effKind) || undefined}
                className={`${effClass} collapsed-effect ${highlight(effKind, item)} ${selected ? "selected" : ""}`}
                aria-label={label} aria-pressed={selected} title={label}
                style={{ left: left(effKind, item),
                  width: span * pps, height,
                  top: (TIMELINE_LAYOUT.collapsedTrackHeight - lanes * pitch) / 2 + lane * pitch }}
                onPointerDown={event => event.stopPropagation()}
                onContextMenu={event => onContextMenu?.(effKind, item, event)}
                onClick={event => { event.stopPropagation(); onSelect(effKind, item, event); }}>
                {anchor(effKind, item) && <Link2 className="clip-link-badge" aria-label={t("已关联")}/>}
                {stripe(item)}
                <span style={{ width: `${span > 0 ? item.duration / span * 100 : 100}%` }} />
              </button>;
            })
          ) : (
            visible.map(({ item, lane, shown, itemKind, itemClassName }) => {
              const effKind = itemKind ?? track.kind;
              const effClass = itemClassName ?? track.className;
              const curve =
                effKind === "subtitles" || effKind === "stickers" || effKind === "overlays"
                  ? null
                  : effectPreviewCurve(effKind, shown, undefined, track.motion);
              const selected = selectedEffects !== undefined
                ? selectedKeys.has(effKind+":"+item.id)
                : (effKind === "zooms" ? selectedZoom : selectedEffect) === item.id;
              const moving = movingKeys.has(effKind+":"+item.id);
              const source = item.mediaSourceId ? media.get(item.mediaSourceId) : undefined;
              const caption = source?.name || effectBlockCaption(effKind, item, track.label);
              const widthPx = item.duration * pps;
              const showChip =
                Boolean(track.mergedKinds || track.label === "区域效果") &&
                effKind !== "subtitles" &&
                effKind !== "stickers" &&
                effKind !== "overlays" &&
                widthPx >= 52;
              return (
              <Fragment key={`${effKind}:${item.id}`}>
              <button
                key={`${effKind}:${item.id}`}
                data-effect-kind={effKind}
                data-effect-id={item.id}
                className={`${effClass} ${highlight(effKind, item)} ${selected ? "selected" : ""} ${moving ? "effect-manipulating" : ""}`}
                data-track-disabled={track.disabledKinds?.includes(effKind) || undefined}
                data-gesture={moving ? gesture?.edge : undefined}
                aria-pressed={selected}
                aria-label={t("{caption}，{start} 至 {end} 秒", { caption, start: item.start.toFixed(2), end: (item.start + item.duration).toFixed(2) })}
                style={{
                  left: left(effKind, item),
                  width: widthPx,
                  top:
                    (track.kind === "stickers" ? 24 : 0) + lane * TIMELINE_LAYOUT.effectLaneHeight +
                    TIMELINE_LAYOUT.effectInset,
                  height: TIMELINE_LAYOUT.effectItemHeight,
                }}
                onPointerDown={(e) => onDrag(e, effKind, item.id)}
                onContextMenu={event => onContextMenu?.(effKind, item, event)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(effKind, item, e);
                }}
                title={`${caption} · ${item.start.toFixed(1)}–${(item.start + item.duration).toFixed(1)}s`}
              >
                <span
                  className="effect-resize start"
                  onPointerDown={(e) => onDrag(e, effKind, item.id, "start")}
                />
                {stripe(item)}
                {(effKind === "subtitles" || effKind === "overlays") && (
                  <span className="subtitle-clip-text">{caption}</span>
                )}
                {showChip && <span className="effect-chip-label">{caption}</span>}
                {effKind === "stickers" && source?.thumbnail && <span className="sticker-filmstrip" aria-hidden
                  style={{backgroundImage:`url(${JSON.stringify(source.thumbnail)})`}} />}
                {effKind === "stickers" && item.mediaSourceId && <span className="effect-chip-label">{caption}</span>}
                {effKind === "stickers" && !item.mediaSourceId && item.sourcePath && <span className="sticker-filmstrip" role="img" aria-label={t("图片内容预览")}
                  style={{backgroundImage:`url(${JSON.stringify(isNative()?convertFileSrc(item.sourcePath):item.sourcePath)})`}} />}
                {curve && <EffectCurve curve={curve} chained={Boolean(shown.chainedFrom)} />}
                <span
                  className="effect-resize end"
                  onPointerDown={(e) => onDrag(e, effKind, item.id, "end")}
                />
              </button>
              {curve?.tail && pps > 0 && (
                <span
                  className={`effect-return-tail ${effClass}`}
                  aria-hidden="true"
                  style={{
                    left: left(effKind, item) + widthPx,
                    width: curve.tail.duration * pps,
                    top: (track.kind === "stickers" ? 24 : 0) + lane * TIMELINE_LAYOUT.effectLaneHeight + TIMELINE_LAYOUT.effectInset,
                    height: TIMELINE_LAYOUT.effectItemHeight,
                  }}
                >
                  <EffectCurve curve={curve.tail} />
                </span>
              )}
              </Fragment>
            );})
          )}
        </div>
      ); })}
    </>
  );
}

/**
 * FLIP animation for track reordering: headers and rows slide from their old
 * positions to the new ones. Call after the order changes.
 */
export function animateTrackOrder(root: ParentNode, previous: Map<string, number>) {
  const next = new Map<string, number>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-track-kind]")) {
    const key = `${element.classList.contains("effect-label") ? "label" : "row"}:${element.dataset.trackKind}`;
    const top = element.getBoundingClientRect().top;
    next.set(key, top);
    const before = previous.get(key);
    if (before === undefined || Math.abs(before - top) < 1) continue;
    element.style.transition = "none";
    element.style.transform = `translateY(${before - top}px)`;
    void element.offsetHeight;
    element.style.transition = "transform 220ms cubic-bezier(.2,.8,.2,1)";
    element.style.transform = "";
    element.addEventListener("transitionend", () => { element.style.transition = ""; }, { once: true });
  }
  return next;
}
export function trackPositions(root: ParentNode) {
  const positions = new Map<string, number>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-track-kind]"))
    positions.set(`${element.classList.contains("effect-label") ? "label" : "row"}:${element.dataset.trackKind}`, element.getBoundingClientRect().top);
  return positions;
}
