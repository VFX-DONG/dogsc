// Playback diagnostics overlay (Ctrl+Shift+D): the GPU preview renderer's
// timings over its last second, and whether it keeps up with the project.
import { t } from "./i18n";
import { useRef } from "react";
import type { GpuPreviewStats } from "./useGpuPreview";

/** Frames drawn per second in a stats sample. */
export function statsFps(stats: GpuPreviewStats) {
  return stats.seconds > 0 ? stats.frames / stats.seconds : 0;
}

/** Mounted only during playback; ignore the sample left over from before play. */
export function LowFrameRateBadge({ stats, expectedFps }: { stats: GpuPreviewStats | null; expectedFps: number }) {
  const beforePlayback = useRef(stats);
  if (!stats || stats === beforePlayback.current || stats.playing === false || stats.seconds < 0.5) return null;
  const fps = statsFps(stats);
  // Half-frame tolerance avoids flickering from the one-second sample boundary.
  if (!Number.isFinite(fps) || fps >= expectedFps - 0.5) return null;
  return <div className="preview-fps-badge" title={t("预览帧率")} role="status">{fps.toFixed(1)} / {expectedFps} fps</div>;
}

/** Plain-language verdict for a sample. */
export function playbackVerdict(stats: GpuPreviewStats | null, playing: boolean, expectedFps: number): string {
  if (!playing) return t("播放后开始统计");
  if (!stats) return t("等待 GPU 统计…");
  const budget = 1000 / Math.max(1, expectedFps);
  if (statsFps(stats) < expectedFps * 0.8)
    return stats.averageMs > budget ? t("GPU 合成跟不上：每帧耗时超过帧间隔") : t("出帧不足：解码或素材读取跟不上");
  if (stats.maxMs > budget * 2) return t("偶有慢帧：个别帧耗时过长");
  return t("播放流畅");
}

export function PlaybackStats({ stats, playing, expectedFps, onClose }: {
  stats: GpuPreviewStats | null;
  playing: boolean;
  expectedFps: number;
  onClose: () => void;
}) {
  const rows: [string, string][] = [
    [t("预览帧率"), stats ? `${statsFps(stats).toFixed(1)} / ${expectedFps} fps` : "—"],
    [t("平均每帧"), stats ? `${stats.averageMs.toFixed(1)} ms` : "—"],
    [t("最慢一帧"), stats ? `${stats.maxMs.toFixed(1)} ms` : "—"],
  ];
  return (
    <div className="playback-stats" role="status" onClick={onClose} title={t("点击关闭 · Ctrl+Shift+D")}>
      <strong>{playbackVerdict(stats, playing, expectedFps)}</strong>
      {rows.map(([label, value]) => <div key={label}><span>{label}</span><span>{value}</span></div>)}
    </div>
  );
}
