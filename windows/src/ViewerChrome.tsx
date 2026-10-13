import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Pause, Play, PictureInPicture2, X } from "lucide-react";
import { t } from "./i18n";

function clock(seconds: number) {
  const value = Math.max(0, seconds), m = Math.floor(value / 60), s = Math.floor(value % 60), f = Math.floor((value % 1) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(f).padStart(2, "0")}`;
}

/**
 * Controls for the fullscreen viewer. There is no title bar: controls appear
 * while the pointer moves and hide after 2 s.
 */
export default function ViewerChrome({ monitorOpen, fullscreen, playing, time, duration, onTogglePlay, onSeek, onToggleFullscreen, onToggleMonitor }: {
  /** The separate monitor window is open. */
  monitorOpen: boolean;
  fullscreen: boolean;
  playing: boolean;
  time: number;
  duration: number;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleFullscreen: () => void;
  onToggleMonitor: () => void;
}) {
  const [active, setActive] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wake = () => {
    setActive(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setActive(false), 2000);
  };
  const root = useRef<HTMLDivElement>(null);
  // The chrome lets pointer events through to the preview; listen on the stage instead.
  useEffect(() => {
    if (!fullscreen) return;
    wake();
    const stage = root.current?.parentElement;
    stage?.addEventListener("pointermove", wake);
    stage?.addEventListener("pointerdown", wake);
    return () => {
      stage?.removeEventListener("pointermove", wake);
      stage?.removeEventListener("pointerdown", wake);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [fullscreen]);
  if (!fullscreen) return null;
  return (
    <div ref={root} className={`viewer-chrome ${active ? "is-active" : ""}`}>
      <div className="viewer-controls" onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
        <button type="button" aria-label={playing ? t("暂停") : t("播放")} onClick={onTogglePlay}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        <span className="viewer-time">{clock(time)} / {clock(duration)}</span>
        <input type="range" aria-label={t("播放位置")} min={0} max={Math.max(duration, 0.01)} step={0.01} value={Math.min(time, duration)}
          onChange={event => onSeek(Number(event.target.value))} />
        <button type="button" aria-label={fullscreen ? t("退出全屏 Esc") : t("全屏 Ctrl+F")} title={fullscreen ? t("退出全屏 Esc") : t("全屏 Ctrl+F")} onClick={onToggleFullscreen}>
          {fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        </button>
        <button type="button" aria-label={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")} title={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")} onClick={onToggleMonitor}>
          {monitorOpen ? <X size={15} /> : <PictureInPicture2 size={15} />}
        </button>
      </div>
    </div>
  );
}
