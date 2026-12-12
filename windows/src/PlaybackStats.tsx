// Playback diagnostics overlay (Ctrl+Shift+D): the GPU preview renderer's
// timings over its last second, and whether it keeps up with the project.
import { t } from "./i18n";
import { useEffect, useRef, useState } from "react";
import type { GpuPreviewStats } from "./useGpuPreview";

/** Frames drawn per second in a stats sample. */
export function statsFps(stats: GpuPreviewStats) {
  return stats.seconds > 0 ? stats.frames / stats.seconds : 0;
}

export function previewTarget(stats: GpuPreviewStats, projectFps: number) {
  const hz = stats.desktopHz;
  return hz && Number.isFinite(hz) && hz > 0 ? Math.min(projectFps, hz) : projectFps;
}

// Sample browser callbacks only while the diagnostic panel is visible.
// This measures WebView scheduling, independently of native submissions.
function useRefreshRate(playing: boolean) {
  const [rate, setRate] = useState<number | null>(null);
  useEffect(() => {
    setRate(null);
    if (!playing) return;
    let start = 0,
      count = 0,
      id = 0;
    const tick = (now: number) => {
      if (!start) start = now;
      else count++;
      if (now - start >= 1000) {
        setRate((1000 * count) / (now - start));
        start = now;
        count = 0;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);
  return rate;
}

/** Mounted only during playback; ignore the sample left over from before play. */
export function LowFrameRateBadge({
  stats,
  expectedFps,
}: {
  stats: GpuPreviewStats | null;
  expectedFps: number;
}) {
  const beforePlayback = useRef(stats);
  if (!stats || stats === beforePlayback.current || stats.playing === false || stats.seconds < 0.5)
    return null;
  const fps = statsFps(stats);
  const target = previewTarget(stats, expectedFps);
  // Half-frame tolerance avoids flickering from the one-second sample boundary.
  if (!Number.isFinite(fps) || fps >= target - 0.5) return null;
  return (
    <div className="preview-fps-badge" title={t("预览帧率")} role="status">
      {fps.toFixed(1)} / {+target.toFixed(1)} fps
    </div>
  );
}

/** Plain-language verdict for a sample. */
export function playbackVerdict(
  stats: GpuPreviewStats | null,
  playing: boolean,
  expectedFps: number,
): string {
  if (!playing) return t("播放后开始统计");
  if (!stats) return t("等待 GPU 统计…");
  const target = previewTarget(stats, expectedFps);
  const budget = 1000 / Math.max(1, target);
  if (statsFps(stats) < target * 0.8) {
    if ((stats.renderAverageMs ?? stats.averageMs) > budget) return t("画面渲染超过帧预算");
    if ((stats.presentAverageMs ?? 0) > budget) return t("画面呈现等待较长");
    return t("出帧不足，请检查解码和调度");
  }
  if ((stats.intervalMaxMs ?? stats.maxMs) > budget * 2) return t("偶有慢帧：个别帧耗时过长");
  if (target < expectedFps - 0.5)
    return stats.remoteSession ? t("预览受远程桌面刷新率限制") : t("预览受桌面刷新率限制");
  return t("播放流畅");
}

export function PlaybackStats({
  stats,
  playing,
  expectedFps,
  onClose,
}: {
  stats: GpuPreviewStats | null;
  playing: boolean;
  expectedFps: number;
  onClose: () => void;
}) {
  const refresh = useRefreshRate(playing);
  const ms = (v?: number | null) => (v == null ? "—" : v.toFixed(1) + " ms");
  const rows: [string, string][] = [
    [t("项目帧率"), expectedFps + " fps"],
    [t("桌面合成刷新率"), stats?.desktopHz ? stats.desktopHz.toFixed(1) + " Hz" : "—"],
    [t("窗口刷新回调"), refresh ? refresh.toFixed(1) + " Hz" : "—"],
    [t("原生提交帧率"), stats ? statsFps(stats).toFixed(1) + " fps" : "—"],
    [t("首帧提交"), ms(stats?.firstPresentMs)],
    [t("平均渲染"), ms(stats?.renderAverageMs)],
    [t("平均呈现等待"), ms(stats?.presentAverageMs)],
    [t("帧间隔 P95"), ms(stats?.intervalP95Ms)],
    [t("最大帧间隔"), ms(stats?.intervalMaxMs)],
  ];
  return (
    <div className="playback-stats" role="status" onClick={onClose} title={t("点击关闭 · Ctrl+Shift+D")}>
      <strong>{playbackVerdict(stats, playing, expectedFps)}</strong>
      {rows.map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}
