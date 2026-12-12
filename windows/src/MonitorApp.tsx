import SubtitleLayer from "./SubtitleLayer";
import { monitorReceiver, type MonitorFrame } from "./monitorOverlays";
import type { Project } from "./model";
import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, PhysicalSize } from "@tauri-apps/api/window";
import type { MonitorSnapshot } from "./monitorSnapshot";
import { createMonitorSizer } from "./monitorSizing";
import { t } from "./i18n";
import "./monitor.css";

const CLICK_SLOP = 4;

/**
 * Independent floating monitor window (Ctrl+U). It mirrors the editor viewer:
 * no border or controls; click plays/pauses, drag moves the window to any
 * screen, double-click toggles fullscreen there, the corner resizes at the
 * picture's ratio.
 */
export default function MonitorApp() {
  const [project, setProject] = useState<MonitorSnapshot | null>(null);
  const [overlay, setOverlay] = useState<Project | null>(null);
  const [frame, setFrame] = useState<MonitorFrame>({ time: 0, playing: false });
  const [fullscreen, setFullscreen] = useState(false);
  const [hint, setHint] = useState(true);
  const press = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const clickMs = useRef(500);
  const clickTimer = useRef<number | undefined>(undefined);
  const cancelClick = () => {
    window.clearTimeout(clickTimer.current);
    clickTimer.current = undefined;
  };
  useEffect(() => {
    void invoke<number>("monitor_double_click_ms").then(ms => { clickMs.current = ms; }).catch(() => {});
    window.addEventListener("blur", cancelClick);
    return () => {
      window.removeEventListener("blur", cancelClick);
      cancelClick();
    };
  }, []);
  // An explicit transport change in the editor supersedes a pending click.
  useEffect(() => cancelClick, [frame.playing]);
  const ratio = project?.ratio || 16 / 9;
  const ratioRef = useRef(ratio);
  ratioRef.current = ratio;
  // The editor's GPU preview draws this window's picture: the very frame the
  // viewer shows.
  const [gpu, setGpu] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setGpu(false); setError("");
    const failed = (error: unknown) => { if (alive) { setGpu(false); setError(String(error)); } };
    const connect = () => { if (alive) void invoke("gpu_preview_monitor").catch(failed); };
    // Register first: an already paused frame can be presented immediately.
    const subscriptions = [
      listen("gpu-monitor-ready", () => { if (alive) { setGpu(true); setError(""); } }),
      listen<string>("gpu-monitor-error", event => failed(event.payload)),
      listen<string>("gpu-preview-error", event => failed(event.payload)),
      listen("gpu-preview-ready", connect),
    ];
    void Promise.all(subscriptions).then(connect).catch(failed);
    return () => { alive = false; subscriptions.forEach(p => void p.then(stop => stop()).catch(() => {})); };
  }, [retry]);
  // Empty/closed projects have no native surface; keep their waiting view black.
  const hasPicture = gpu && (project?.duration || 0) > 0;
  useEffect(() => {
    document.documentElement.classList.toggle("gpu-monitor", hasPicture);
    return () => document.documentElement.classList.remove("gpu-monitor");
  }, [hasPicture]);
  useEffect(() => {
    document.documentElement.classList.add("monitor-view");
    const receive = monitorReceiver();
    const subscriptions = [
      listen<Parameters<typeof receive>[0]>("monitor-overlays", event => setOverlay(receive(event.payload))),
      listen<MonitorFrame>("monitor-frame", event => setFrame(event.payload)),
      listen<MonitorSnapshot | null>("monitor-project", event => setProject(event.payload)),
    ];
    void Promise.all(subscriptions).then(() => emitTo("main", "monitor-ready", {}));
    const timer = setTimeout(() => setHint(false), 3500);
    const closing = getCurrentWindow().onCloseRequested(() => { void emitTo("main", "monitor-closed", {}); });
    return () => { document.documentElement.classList.remove("monitor-view"); clearTimeout(timer); subscriptions.forEach(p => void p.then(stop => stop()).catch(() => {})); void closing.then(stop => stop()).catch(() => {}); };
  }, []);
  // Window size follows the picture ratio (never letterboxed) unless fullscreen.
  useEffect(() => {
    const win = getCurrentWindow();
    const sizer = createMonitorSizer({
      read: async () => {
        const [size, scale, fullscreen] = await Promise.all([win.innerSize(), win.scaleFactor(), win.isFullscreen()]);
        return { width: size.width, height: size.height, scale, fullscreen };
      },
      resize: (width, height) => win.setSize(new PhysicalSize(width, height)),
      ratio: () => ratioRef.current,
      fullscreen: setFullscreen,
      error: error => console.warn("Monitor size:", error),
    });
    const subscriptions = [win.onResized(sizer.request), win.onMoved(sizer.request)];
    void Promise.all(subscriptions).then(sizer.request).catch(error => console.warn("Monitor size:", error));
    return () => { sizer.dispose(); subscriptions.forEach(p => void p.then(stop => stop()).catch(() => {})); };
  }, [ratio]);
  const closeMonitor = async () => {
    cancelClick();
    await emitTo("main", "monitor-closed", {});
    await getCurrentWindow().destroy();
  };
  const toggleFullscreen = async () => {
    cancelClick();
    const win = getCurrentWindow();
    const next = !(await win.isFullscreen());
    await win.setFullscreen(next);
    setFullscreen(next);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelClick();
        event.preventDefault();
        if (fullscreen) void getCurrentWindow().setFullscreen(false).then(() => setFullscreen(false));
        else void closeMonitor();
      }
      if (event.code === "Space") { event.preventDefault(); cancelClick(); if (!event.repeat) void emitTo("main", "monitor-toggle-play", {}); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "u") { event.preventDefault(); void closeMonitor(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") { event.preventDefault(); void toggleFullscreen(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [fullscreen]);
  return (
    <div className={`monitor-app ${fullscreen ? "is-fullscreen" : ""}`}
      onContextMenu={event => event.preventDefault()}
      onPointerDown={event => {
        // Cancel on the second press, even if that button stays down until
        // after the original single-click deadline.
        cancelClick();
        if (event.button !== 0 || (event.target as Element).closest(".monitor-resize, .monitor-close, .monitor-connection")) return;
        press.current = { x: event.clientX, y: event.clientY, dragged: false };
      }}
      onPointerMove={event => {
        const p = press.current;
        if (!p || p.dragged || !(event.buttons & 1)) return;
        if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < CLICK_SLOP) return;
        p.dragged = true;
        if (!fullscreen) void getCurrentWindow().startDragging();
      }}
      onPointerCancel={() => { press.current = null; cancelClick(); }}
      onPointerUp={() => {
        const p = press.current;
        press.current = null;
        if (p && !p.dragged) clickTimer.current = window.setTimeout(() => {
          clickTimer.current = undefined;
          void emitTo("main", "monitor-toggle-play", {});
        }, clickMs.current);
      }}
      onDoubleClick={() => void toggleFullscreen()}>
      {hasPicture && overlay && (
        <div className="monitor-overlays" style={{ width: `min(100vw, ${ratio * 100}vh)`, aspectRatio: ratio }}>
          <SubtitleLayer hideBehindGraphics={!!overlay.exportSubtitleTrack} project={overlay} time={frame.time} playing={frame.playing}
            width={1080 * ratio} height={1080} interactive={false}
            onSelect={() => {}} onEdit={() => {}} onChange={() => {}} />
        </div>
      )}
      {!hasPicture && <div className="monitor-connection" role={error ? "alert" : "status"}>
        <p>{error ? t("监视器连接失败") : !project ? t("正在连接编辑器…") : project.duration > 0 ? t("正在连接 GPU 预览…") : t("暂无可播放的画面")}</p>
        {error && <p>{error}</p>}
        {(error || !gpu) && <button type="button" onClick={() => { setRetry(value => value + 1); void emitTo("main", "monitor-ready", {}); }}>{t("重新连接")}</button>}
      </div>}
      <button type="button" className="monitor-close" aria-label={t("关闭监视器 Ctrl+U")} title={t("关闭监视器 Ctrl+U")}
        onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); void closeMonitor(); }}>×</button>
      {hint && <div className="monitor-hint">{t("单击播放/暂停 · 拖动移动到任意屏幕 · 双击全屏 · Ctrl+U 关闭")}</div>}
      {!fullscreen && <span className="monitor-resize" aria-hidden
        onPointerDown={event => { event.stopPropagation(); void getCurrentWindow().startResizeDragging("SouthEast"); }} />}
    </div>
  );
}
