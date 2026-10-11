import { useEffect, useRef, useState, type ReactNode } from "react";
import { clampMonitorRect, type MonitorRect } from "./ViewerChrome";
import { t } from "./i18n";

/** Height follows width at the picture ratio, shrinking both to fit the screen. */
export function lockRatio(rect: MonitorRect, ratio: number, view: { width: number; height: number }): MonitorRect {
  let width = Math.max(200, rect.width), height = width / ratio;
  const maxW = view.width - 16, maxH = view.height - 16;
  if (width > maxW) { width = maxW; height = width / ratio; }
  if (height > maxH) { height = maxH; width = height * ratio; }
  if (height < 112) { height = 112; width = height * ratio; }
  const clamped = clampMonitorRect({ ...rect, width: Math.round(width), height: Math.round(height) }, view);
  return { ...clamped, width: Math.round(width), height: Math.round(height) };
}
/** Pointer travel (px) below which a press counts as a click, not a drag. */
const CLICK_SLOP = 4;

/**
 * Floating monitor: a copy of the viewer for immersive watching. No title bar
 * and no timeline. Left click plays or pauses, left drag moves the window,
 * double-click enters or leaves fullscreen; the corner resizes.
 */
export default function MonitorWindow({ rect, contentWidth, contentHeight, onRectChange, onTogglePlay, children }: {
  rect: MonitorRect;
  /** Natural size of the composite, scaled to fit the monitor. */
  contentWidth: number;
  contentHeight: number;
  onRectChange: (rect: MonitorRect) => void;
  onTogglePlay: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ kind: "move" | "resize"; x: number; y: number; rect: MonitorRect; moved: boolean } | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [box, setBox] = useState({ width: rect.width, height: rect.height });
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const view = () => ({ width: window.innerWidth, height: window.innerHeight });
  const begin = (kind: "move" | "resize") => (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, x: event.clientX, y: event.clientY, rect, moved: false };
  };
  const move = (event: React.PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    if (!g.moved && Math.hypot(dx, dy) < CLICK_SLOP) return;
    g.moved = true;
    if (fullscreen && g.kind === "move") return;
    if (g.kind === "move") { onRectChange(clampMonitorRect({ ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy }, view())); return; }
    // Resizing keeps the picture's aspect ratio: the window never shows bars.
    const width = Math.max(200, g.rect.width + Math.max(dx, dy * ratio));
    onRectChange(lockRatio({ ...g.rect, width }, ratio, view()));
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    gesture.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (g && g.kind === "move" && !g.moved) onTogglePlay();
  };
  const ratio = Math.max(0.1, contentWidth / Math.max(1, contentHeight));
  // Keep the stored window at the picture's ratio (e.g. after the format changes).
  useEffect(() => {
    if (Math.abs(rect.width / rect.height - ratio) > 0.01) onRectChange(lockRatio(rect, ratio, view()));
  }, [ratio]);
  const scale = Math.min(box.width / Math.max(1, contentWidth), box.height / Math.max(1, contentHeight));
  return (
    <div ref={root} className={`monitor-window ${fullscreen ? "is-fullscreen" : ""}`} role="region" aria-label={t("监视器")}
      title={t("单击播放或暂停，拖动移动，双击全屏")}
      style={fullscreen ? undefined : { left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      onPointerDown={begin("move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onDoubleClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        else void root.current?.requestFullscreen().catch(() => {});
      }}
      onContextMenu={event => event.preventDefault()}>
      <div className="monitor-content" style={{ width: contentWidth, height: contentHeight, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {children}
      </div>
      {!fullscreen && <span className="monitor-resize" aria-hidden onPointerDown={begin("resize")} onPointerMove={move} onPointerUp={end} />}
    </div>
  );
}
