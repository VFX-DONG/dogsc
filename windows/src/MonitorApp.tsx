import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import type { Project } from "./model";
import { resolveCanvasRatio } from "./canvasRatio";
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
  const [project, setProject] = useState<Project | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [hint, setHint] = useState(true);
  const press = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const ratio = project ? resolveCanvasRatio(project.canvas, project.width, project.height) : 16 / 9;
  const ratioRef = useRef(ratio);
  ratioRef.current = ratio;
  // The editor's GPU preview draws this window's picture: the very frame the
  // viewer shows.
  const [gpu, setGpu] = useState(false);
  useEffect(() => {
    const physical = () => ({ width: Math.round(window.innerWidth * devicePixelRatio), height: Math.round(window.innerHeight * devicePixelRatio) });
    let attached = false;
    invoke("gpu_preview_monitor", physical()).then(() => { attached = true; setGpu(true); }).catch(() => setGpu(false));
    const resized = () => { if (attached) void invoke("gpu_preview_monitor_size", physical()).catch(() => {}); };
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  useEffect(() => { document.documentElement.classList.toggle("gpu-monitor", gpu); }, [gpu]);
  useEffect(() => {
    document.documentElement.classList.add("monitor-view");
    const subscriptions = [
      listen<Project | null>("monitor-project", event => setProject(event.payload)),
    ];
    void Promise.all(subscriptions).then(() => emitTo("main", "monitor-ready", {}));
    const timer = setTimeout(() => setHint(false), 3500);
    const closing = getCurrentWindow().onCloseRequested(() => { void emitTo("main", "monitor-closed", {}); });
    return () => { clearTimeout(timer); subscriptions.forEach(p => void p.then(stop => stop())); void closing.then(stop => stop()); };
  }, []);
  // Window size follows the picture ratio (never letterboxed) unless fullscreen.
  useEffect(() => {
    const win = getCurrentWindow();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = async () => {
      const full = await win.isFullscreen();
      setFullscreen(full);
      if (full) return;
      const w = window.innerWidth, h = window.innerHeight, wanted = Math.round(w / ratioRef.current);
      if (Math.abs(wanted - h) > 2) await win.setSize(new LogicalSize(w, wanted));
    };
    const unlisten = win.onResized(() => { if (timer) clearTimeout(timer); timer = setTimeout(() => void settle(), 120); });
    void settle();
    return () => { if (timer) clearTimeout(timer); void unlisten.then(stop => stop()); };
  }, [ratio]);
  const closeMonitor = async () => {
    await emitTo("main", "monitor-closed", {});
    await getCurrentWindow().destroy();
  };
  const toggleFullscreen = async () => {
    const win = getCurrentWindow();
    const next = !(await win.isFullscreen());
    await win.setFullscreen(next);
    setFullscreen(next);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (fullscreen) void getCurrentWindow().setFullscreen(false).then(() => setFullscreen(false));
        else void closeMonitor();
      }
      if (event.code === "Space") { event.preventDefault(); void emitTo("main", "monitor-toggle-play", {}); }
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
        if (event.button !== 0 || (event.target as Element).closest(".monitor-resize, .monitor-close")) return;
        press.current = { x: event.clientX, y: event.clientY, dragged: false };
      }}
      onPointerMove={event => {
        const p = press.current;
        if (!p || p.dragged || fullscreen) return;
        if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < CLICK_SLOP) return;
        p.dragged = true;
        void getCurrentWindow().startDragging();
      }}
      onPointerUp={() => {
        const p = press.current;
        press.current = null;
        if (p && !p.dragged) void emitTo("main", "monitor-toggle-play", {});
      }}
      onDoubleClick={() => void toggleFullscreen()}>
      {gpu && project?.segments.length ? null
        : <p className="monitor-waiting">{!project ? t("正在连接编辑器…") : project.segments.length ? t("正在连接 GPU 预览…") : t("暂无可播放的画面")}</p>}
      <button type="button" className="monitor-close" aria-label={t("关闭监视器 Ctrl+U")} title={t("关闭监视器 Ctrl+U")}
        onPointerDown={event => event.stopPropagation()} onPointerUp={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); void closeMonitor(); }}>×</button>
      {hint && <div className="monitor-hint">{t("单击播放/暂停 · 拖动移动到任意屏幕 · 双击全屏 · Ctrl+U 关闭")}</div>}
      {!fullscreen && <span className="monitor-resize" aria-hidden
        onPointerDown={event => { event.stopPropagation(); void getCurrentWindow().startResizeDragging("SouthEast"); }} />}
    </div>
  );
}
