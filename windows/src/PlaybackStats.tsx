// Playback diagnostics overlay (Ctrl+Shift+D): shows which GPU the WebView
// renders with and whether stutter comes from video decoding (dropped video
// frames) or from the page itself (slow UI frames / long tasks).
import { useEffect, useState, type RefObject } from "react";
import { t } from "./i18n";

export interface PlaybackSample {
  /** Video frames presented per second. */
  videoFps: number;
  /** Video frames the decoder dropped during the last second. */
  dropped: number;
  /** UI (requestAnimationFrame) frames per second. */
  uiFps: number;
  /** Slowest UI frame interval in the last second, in ms. */
  worstFrame: number;
  /** Main-thread tasks over 50 ms during the last second. */
  longTasks: number;
}

/** The GPU the page renders with, e.g. "NVIDIA GeForce RTX 4080 SUPER" or an integrated GPU. */
export function rendererName(): string {
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    if (!gl) return t("无硬件加速");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    // "ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 SUPER (0x...) Direct3D11 ...)" -> the adapter name.
    return name.match(/ANGLE \([^,]+, ([^(]+?)\s*(\(0x|Direct3D|$)/)?.[1]?.trim() || name;
  } catch {
    return t("未知");
  }
}

/** Plain-language verdict for a sample. */
export function playbackVerdict(sample: PlaybackSample, playing: boolean, expectedFps: number): string {
  if (!playing) return t("播放后开始统计");
  if (sample.dropped > 1 || sample.videoFps < expectedFps * 0.8) return t("视频解码跟不上：检查显卡是否为独显");
  if (sample.longTasks > 0 || sample.worstFrame > 50) return t("界面渲染卡顿：页面计算过重");
  if (sample.uiFps < 40) return t("界面刷新偏低：可能是合成负载过高");
  return t("播放流畅");
}

export function PlaybackStats({ video, playing, expectedFps, onClose }: {
  video: RefObject<HTMLVideoElement | null>;
  playing: boolean;
  expectedFps: number;
  onClose: () => void;
}) {
  const [gpu] = useState(rendererName);
  const [sample, setSample] = useState<PlaybackSample>({ videoFps: 0, dropped: 0, uiFps: 0, worstFrame: 0, longTasks: 0 });
  const [size, setSize] = useState("");
  useEffect(() => {
    let frames = 0, worst = 0, longTasks = 0, last = performance.now(), raf = 0;
    const tick = (now: number) => {
      frames++;
      worst = Math.max(worst, now - last);
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    let observer: PerformanceObserver | null = null;
    try {
      observer = new PerformanceObserver(list => { longTasks += list.getEntries().length; });
      observer.observe({ type: "longtask" });
    } catch { /* longtask unsupported */ }
    let previous = video.current?.getVideoPlaybackQuality?.();
    const timer = setInterval(() => {
      const v = video.current, quality = v?.getVideoPlaybackQuality?.();
      setSize(v?.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : "");
      setSample({
        videoFps: quality && previous ? quality.totalVideoFrames - previous.totalVideoFrames : 0,
        dropped: quality && previous ? quality.droppedVideoFrames - previous.droppedVideoFrames : 0,
        uiFps: frames, worstFrame: Math.round(worst), longTasks,
      });
      previous = quality;
      frames = 0; worst = 0; longTasks = 0;
    }, 1000);
    return () => { cancelAnimationFrame(raf); clearInterval(timer); observer?.disconnect(); };
  }, [video]);
  const rows: [string, string][] = [
    [t("显卡"), gpu],
    [t("素材"), size || "—"],
    [t("视频帧率"), `${sample.videoFps} fps`],
    [t("解码丢帧"), String(sample.dropped)],
    [t("界面帧率"), `${sample.uiFps} fps`],
    [t("最慢一帧"), `${sample.worstFrame} ms`],
    [t("长任务"), String(sample.longTasks)],
  ];
  return (
    <div className="playback-stats" role="status" onClick={onClose} title={t("点击关闭 · Ctrl+Shift+D")}>
      <strong>{playbackVerdict(sample, playing, expectedFps)}</strong>
      {rows.map(([label, value]) => <div key={label}><span>{label}</span><span>{value}</span></div>)}
    </div>
  );
}
