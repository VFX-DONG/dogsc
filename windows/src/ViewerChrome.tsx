import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Pause, Play, PictureInPicture2, X } from "lucide-react";
import { t } from "./i18n";

export interface MonitorRect { x: number; y: number; width: number; height: number }

/** Default floating monitor: a 16:9 window in the lower-right of the screen area. */
export function defaultMonitorRect(view: { width: number; height: number }, ratio = 16 / 9): MonitorRect {
  const width = Math.round(Math.min(720, view.width * 0.45));
  const height = Math.round(width / Math.max(0.2, ratio));
  return clampMonitorRect({ x: view.width - width - 24, y: view.height - height - 24, width, height }, view);
}

/** Keep at least part of the monitor on screen and a usable minimum size. */
export function clampMonitorRect(rect: MonitorRect, view: { width: number; height: number }): MonitorRect {
  const width = Math.max(200, Math.min(view.width, rect.width));
  const height = Math.max(120, Math.min(view.height, rect.height));
  const keep = 60;
  return {
    width, height,
    x: Math.round(Math.min(view.width - keep, Math.max(keep - width, rect.x))),
    y: Math.round(Math.min(view.height - keep, Math.max(0, rect.y))),
  };
}

function clock(seconds: number) {
  const value = Math.max(0, seconds), m = Math.floor(value / 60), s = Math.floor(value % 60), f = Math.floor((value % 1) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(f).padStart(2, "0")}`;
}

/**
 * Controls for the fullscreen viewer and the floating monitor. There is no
 * title bar: controls appear while the pointer moves and hide after 2 s; the
 * monitor moves by its hover grip and resizes from the corner.
 */
export default function ViewerChrome({ monitor, fullscreen, playing, time, duration, onTogglePlay, onSeek, onToggleFullscreen, onToggleMonitor, onMonitorChange }: {
  monitor: MonitorRect | null;
  fullscreen: boolean;
  playing: boolean;
  time: number;
  duration: number;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleFullscreen: () => void;
  onToggleMonitor: () => void;
  onMonitorChange: (rect: MonitorRect) => void;
}) {
  const [active, setActive] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gesture = useRef<{ kind: "move" | "resize"; x: number; y: number; rect: MonitorRect } | null>(null);
  const wake = () => {
    setActive(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setActive(false), 2000);
  };
  const root = useRef<HTMLDivElement>(null);
  const shown = monitor !== null || fullscreen;
  // The chrome lets pointer events through to the preview; listen on the stage instead.
  useEffect(() => {
    if (!shown) return;
    wake();
    const stage = root.current?.parentElement;
    stage?.addEventListener("pointermove", wake);
    stage?.addEventListener("pointerdown", wake);
    return () => {
      stage?.removeEventListener("pointermove", wake);
      stage?.removeEventListener("pointerdown", wake);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [shown]);
  const view = () => ({ width: window.innerWidth, height: window.innerHeight });
  const begin = (kind: "move" | "resize") => (event: React.PointerEvent<HTMLElement>) => {
    if (!monitor || fullscreen || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, x: event.clientX, y: event.clientY, rect: monitor };
  };
  const move = (event: React.PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = event.clientX - g.x, dy = event.clientY - g.y;
    onMonitorChange(clampMonitorRect(g.kind === "move"
      ? { ...g.rect, x: g.rect.x + dx, y: g.rect.y + dy }
      : { ...g.rect, width: g.rect.width + dx, height: g.rect.height + dy }, view()));
  };
  const end = (event: React.PointerEvent<HTMLElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    gesture.current = null;
  };
  if (!monitor && !fullscreen) return null;
  return (
    <div ref={root} className={`viewer-chrome ${active ? "is-active" : ""} ${monitor && !fullscreen ? "is-monitor" : ""}`}>
      {monitor && !fullscreen && (
        <>
          <span className="viewer-grip" title={t("拖动移动监视器，双击全屏")} onPointerDown={begin("move")} onPointerMove={move} onPointerUp={end}
            onDoubleClick={onToggleFullscreen} />
          <span className="viewer-resize" title={t("拖动调整大小")} onPointerDown={begin("resize")} onPointerMove={move} onPointerUp={end} />
        </>
      )}
      <div className="viewer-controls" onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        <button type="button" aria-label={playing ? t("暂停") : t("播放")} onClick={onTogglePlay}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        <span className="viewer-time">{clock(time)} / {clock(duration)}</span>
        <input type="range" aria-label={t("播放位置")} min={0} max={Math.max(duration, 0.01)} step={0.01} value={Math.min(time, duration)}
          onChange={event => onSeek(Number(event.target.value))} />
        <button type="button" aria-label={fullscreen ? t("退出全屏 Esc") : t("全屏 Ctrl+F")} title={fullscreen ? t("退出全屏 Esc") : t("全屏 Ctrl+F")} onClick={onToggleFullscreen}>
          {fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        </button>
        <button type="button" aria-label={monitor ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")} title={monitor ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")} onClick={onToggleMonitor}>
          {monitor ? <X size={15} /> : <PictureInPicture2 size={15} />}
        </button>
      </div>
    </div>
  );
}
