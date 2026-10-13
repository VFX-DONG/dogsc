import { Fragment, useRef } from "react";
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Expand,
  Image,
  Scan,
  ZoomIn,
  type LucideIcon, Plus, Music, Type, Eye, EyeOff, Volume2, VolumeX } from "lucide-react";
import { totalDuration, type Project } from "./model";
import { ADJACENCY, motionOf, resolveZooms } from "./motion";
import type { MotionSettings } from "./model";
import { effectPreviewCurve, type EffectPreviewItem, type EffectPreviewCurve } from "./effectPreviewCurve";
import { t } from "./i18n";
/** Shared vertical geometry for the editor, labels, and scroll contents. */
export const TIMELINE_LAYOUT = {
  rulerHeight: 36,
  videoTrackHeight: 96,
  effectLaneHeight: 64,
  effectInset: 6,
  effectItemHeight: 56,
  collapsedTrackHeight: 32,
  markerTrackHeight: 36,
  toolbarHeight: 56,
  statusHeight: 36,
  minimumPanelHeight: 330,
  defaultViewportFraction: 0.44,
  reservedWorkspaceHeight: 336,
} as const;
export type EffectKind =
  | "zooms"
  | "screenMotions"
  | "cameraMotions"
  | "stickers"
  | "redactions"
  | "music"
  | "subtitles";
export interface TrackEffect extends EffectPreviewItem {
  id: string;
  start: number;
  duration: number;
  scale?: number;
  origin?: string;
  transition?: number;
}
/** Read-only visualization: dragging and trimming remain owned by the clip. */
function EffectCurve({ curve }: { curve: Pick<EffectPreviewCurve, "points" | "boundaries"> }) {
  const points = curve.points.map(point => `${point.x * 100},${22 - point.y * 20}`).join(" ");
  return (
    <svg className="effect-preview-curve" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <path className="effect-curve-baseline" d="M 0 22 H 100" />
      {curve.boundaries.filter(boundary => boundary.x > 0 && boundary.x < 1).map(boundary => (
        <line key={boundary.time} className="effect-curve-phase" x1={boundary.x * 100} x2={boundary.x * 100} y1="1" y2="23" />
      ))}
      {!!curve.points.length && <polygon className="effect-curve-fill" points={`0,24 ${points} 100,24`} />}
      <polyline className="effect-curve-line" points={points} />
    </svg>
  );
}
export interface EffectTrack {
  kind: EffectKind;
  label: string;
  icon: LucideIcon;
  /** `shown` carries the evaluated return (none into a touching clip). */
  items: { item: TrackEffect; lane: number; shown: TrackEffect }[];
  /** The project's spring and default easing, for the curves. */
  motion: MotionSettings;
  height: number;
  collapsed: boolean;
  className: string;
  /** Kept in the project but left out of preview and export. */
  disabled?: boolean;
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
  if (project) for (const clip of resolveZooms(project.zooms, totalDuration(project))) zoomExits.set(project.zooms[clip.index].id, clip.exit);
  return definitions.map((track) => {
    const ends: number[] = [],
      sorted = ([...(project?.[track.kind] || [])] as TrackEffect[]).sort((a, b) => a.start - b.start),
      items = sorted.map((item, index) => {
          let lane = ends.findIndex((end) => end <= item.start + 0.001);
          if (lane < 0) lane = ends.length;
          let shown = item;
          if (track.kind === "zooms") shown = { ...item, exitDuration: zoomExits.get(item.id) ?? 0 } as TrackEffect;
          else if (track.kind === "screenMotions" || track.kind === "cameraMotions") {
            const next = sorted[index + 1];
            if (next && Math.abs(next.start - (item.start + item.duration)) <= ADJACENCY) shown = { ...item, returnDuration: 0 } as TrackEffect;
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
        : Math.max(1, ends.length) * TIMELINE_LAYOUT.effectLaneHeight +
          TIMELINE_LAYOUT.effectInset * 2,
    };
  });
}
export function EffectTrackLabels({
  tracks,
  onToggle,
  onAdd,
  onToggleDisabled,
  onReorder,
  addDisabled,
}: {
  tracks: EffectTrack[];
  onToggle: (kind: EffectKind) => void;
  /** Quick-add a default item at the playhead. */
  onAdd?: (kind: EffectKind) => void;
  onToggleDisabled?: (kind: EffectKind) => void;
  addDisabled?: boolean;
  /** Drag a track header onto another to reorder. */
  onReorder?: (kind: EffectKind, target: EffectKind) => void;
}) {
  const drag = useRef<{ kind: EffectKind; y: number; moved: boolean; over: HTMLElement | null } | null>(null);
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
  return (
    <>
      {tracks.map(({ kind, label, icon: Icon, height, collapsed, items, disabled }) => (
        <div
          key={kind}
          data-track-kind={kind}
          className={`effect-label ${collapsed ? "collapsed" : ""} ${disabled ? "disabled" : ""}`}
          style={{ height }}
          title={t("拖动调整轨道顺序")}
          onPointerDown={event => {
            if (!onReorder || event.button !== 0 || (event.target as Element).closest("button")) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { kind, y: event.clientY, moved: false, over: null };
          }}
          onPointerMove={event => {
            const g = drag.current;
            if (!g) return;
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
            if (g?.moved && target && target !== kind) onReorder?.(kind, target);
          }}
        >
          <Icon size={14} />
          <span>{t(label)}</span>
          <button
            title={collapsed ? t("展开轨道") : t("折叠轨道")}
            aria-label={collapsed ? t("展开{track}轨道", { track: t(label) }) : t("折叠{track}轨道", { track: t(label) })}
            onClick={() => onToggle(kind)}
          >
            {collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
          </button>
          {!!items.length && <small>{items.length}</small>}
          {onToggleDisabled && (
            <button
              className={`track-power ${disabled ? "off" : ""}`} onPointerDown={event => event.preventDefault()}
              title={kind === "music" ? (disabled ? t("取消音乐静音") : t("音乐静音")) : disabled ? t("启用轨道") : t("停用轨道（保留内容，预览与导出不生效）")}
              aria-label={kind === "music" ? (disabled ? t("取消音乐静音") : t("音乐静音")) : disabled ? t("启用{track}轨道", { track: t(label) }) : t("停用{track}轨道", { track: t(label) })}
              aria-pressed={!disabled}
              onClick={() => onToggleDisabled(kind)}
            >
              {kind === "music" ? (disabled ? <VolumeX size={12} /> : <Volume2 size={12} />) : disabled ? <EyeOff size={12} /> : <Eye size={12} />}
            </button>
          )}
          {onAdd && (
            <button
              className="track-add" onPointerDown={event => event.preventDefault()} disabled={addDisabled}
              title={t("在播放头添加{track}", { track: t(label) })}
              aria-label={t("在播放头添加{track}", { track: t(label) })}
              onClick={() => onAdd(kind)}
            >
              <Plus size={12} />
            </button>
          )}
        </div>
      ))}
    </>
  );
}
export function EffectTrackRows({
  tracks,
  duration,
  selectedZoom,
  selectedEffect,
  selectedEffects,
  gesture,
  onSelect,
  onDrag,
  onSeek,
}: {
  tracks: EffectTrack[];
  duration: number;
  selectedZoom: string;
  selectedEffect: string;
  selectedEffects?: Array<{ kind: EffectKind; id: string }>;
  gesture?: { items: Array<{ kind: EffectKind; id: string }>; edge: "move" | "start" | "end" } | null;
  onSelect: (kind: EffectKind, item: TrackEffect, event: React.MouseEvent<HTMLElement>) => void;
  onDrag: (
    e: React.PointerEvent,
    kind: EffectKind,
    id: string,
    edge?: "move" | "start" | "end",
  ) => void;
  onSeek: (e: React.MouseEvent<HTMLElement>) => void;
}) {
  return (
    <>
      {tracks.map((track) => (
        <div
          key={track.kind}
          data-track-kind={track.kind}
          className={`effect-track track-${track.className} ${track.collapsed ? "collapsed" : ""} ${track.disabled ? "disabled" : ""}`}
          style={{ height: track.height }}
          onClick={onSeek}
        >
          {track.collapsed ? (
            <span className="collapsed-track-note">
              {track.items.length ? t("{count} 个片段", { count: track.items.length }) : t("空轨道")}
            </span>
          ) : (
            track.items.map(({ item, lane, shown }) => {
              const curve = effectPreviewCurve(track.kind, shown, undefined, track.motion);
              const selected = selectedEffects !== undefined
                ? selectedEffects.some(value => value.kind === track.kind && value.id === item.id)
                : (track.kind === "zooms" ? selectedZoom : selectedEffect) === item.id;
              const moving = gesture?.items.some(value => value.kind === track.kind && value.id === item.id);
              const Icon = track.icon;
              const caption = track.kind === "zooms"
                ? t("缩放 {scale}× · {origin}", { scale: String(item.scale?.toFixed(1)), origin: item.origin === "automatic" ? t("自动") : t("手动") })
                : track.kind === "subtitles" ? ((item as { text?: string }).text?.trim().replace(/\s+/g, " ") || t("空字幕"))
                : track.kind === "music" ? String((item as { name?: string }).name || t(track.label))
                : t(track.label);
              return (
              <Fragment key={item.id}>
              <button
                key={item.id}
                data-effect-kind={track.kind}
                data-effect-id={item.id}
                className={`${track.className} ${selected ? "selected" : ""} ${moving ? "effect-manipulating" : ""}`}
                data-gesture={moving ? gesture?.edge : undefined}
                aria-pressed={selected}
                aria-label={t("{caption}，{start} 至 {end} 秒", { caption, start: item.start.toFixed(2), end: (item.start + item.duration).toFixed(2) })}
                style={{
                  left: `${duration ? (item.start / duration) * 100 : 0}%`,
                  width: `${duration ? (item.duration / duration) * 100 : 0}%`,
                  top:
                    lane * TIMELINE_LAYOUT.effectLaneHeight +
                    TIMELINE_LAYOUT.effectInset,
                  height: TIMELINE_LAYOUT.effectItemHeight,
                }}
                onPointerDown={(e) => onDrag(e, track.kind, item.id)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect(track.kind, item, e);
                }}
                title={`${caption} · ${item.start.toFixed(1)}–${(item.start + item.duration).toFixed(1)}s`}
              >
                <span
                  className="effect-resize start"
                  onPointerDown={(e) => onDrag(e, track.kind, item.id, "start")}
                />
                <span className="effect-clip-caption"><Icon size={12} /><b>{caption}</b><span className="effect-clip-duration">{Number(item.duration.toFixed(2))}s</span></span>
                <EffectCurve curve={curve} />
                <span
                  className="effect-resize end"
                  onPointerDown={(e) => onDrag(e, track.kind, item.id, "end")}
                />
              </button>
              {curve.tail && duration > 0 && (
                <span
                  className={`effect-return-tail ${track.className}`}
                  aria-hidden="true"
                  style={{
                    left: `${(item.start + item.duration) / duration * 100}%`,
                    width: `${curve.tail.duration / duration * 100}%`,
                    top: lane * TIMELINE_LAYOUT.effectLaneHeight + TIMELINE_LAYOUT.effectInset,
                    height: TIMELINE_LAYOUT.effectItemHeight,
                  }}
                >
                  <span className="effect-return-caption">{t("回落")}</span>
                  <EffectCurve curve={curve.tail} />
                </span>
              )}
              </Fragment>
            );})
          )}
        </div>
      ))}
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
