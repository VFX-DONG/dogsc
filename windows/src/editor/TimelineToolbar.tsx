import {
  Bookmark,
  ListPlus,
  ListVideo,
  Magnet,
  Minus,
  MousePointer2,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  Save,
  Scissors,
  SkipBack,
  SkipForward,
  Trash2,
} from "lucide-react";
import { t } from "../i18n";
import type { Project, Segment } from "../model";
import type { PlaybackClock } from "../playbackClock";
import { PlaybackTime } from "../PlaybackPosition";
import { IconButton } from "../ui/primitives";

const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 10] as const;

export interface TimelineToolbarProps {
  native: boolean;
  project: Project | null;
  duration: number;
  exporting: boolean;
  recording: boolean;
  libraryBusy: boolean;
  selectedGap: boolean;
  selectionDomain: "clips" | "effects" | "mixed";
  selectedEffectsCount: number;
  selected: string;
  selectedClipIds: string[];
  currentSegment: Segment | undefined;
  markersPanelOpen: boolean;
  showLive: boolean;
  playing: boolean;
  gpuEnabled: boolean;
  playbackClock: PlaybackClock;
  previewQuality: number;
  showCanvasFrame: boolean;
  monitorOpen: boolean;
  hoverPreviewEnabled: boolean;
  rippleInsert: boolean;
  snap: boolean;
  timelineScale: number;
  onOpenSaveTimeline: () => void;
  onSplit: () => void;
  onDelete: () => void;
  onAddMarker: () => void;
  onToggleMarkersPanel: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onTrimIn: (value: number) => void;
  onTrimOut: (value: number) => void;
  onToggleLive: () => void;
  onSeekStart: () => void;
  onTogglePlay: () => void;
  onNextClip: () => void;
  onPreviewQualityChange: (quality: number) => void;
  onToggleCanvasFrame: () => void;
  onToggleMonitor: () => void;
  onToggleHoverPreview: () => void;
  onToggleRippleInsert: () => void;
  onToggleSnap: () => void;
  onZoomTimeline: (scale: number) => void;
}

export function TimelineToolbar({
  native,
  project,
  duration,
  exporting,
  recording,
  libraryBusy,
  selectedGap,
  selectionDomain,
  selectedEffectsCount,
  selected,
  selectedClipIds,
  currentSegment,
  markersPanelOpen,
  showLive,
  playing,
  gpuEnabled,
  playbackClock,
  previewQuality,
  showCanvasFrame,
  monitorOpen,
  hoverPreviewEnabled,
  rippleInsert,
  snap,
  timelineScale,
  onOpenSaveTimeline,
  onSplit,
  onDelete,
  onAddMarker,
  onToggleMarkersPanel,
  onChangePlaybackRate,
  onTrimIn,
  onTrimOut,
  onToggleLive,
  onSeekStart,
  onTogglePlay,
  onNextClip,
  onPreviewQualityChange,
  onToggleCanvasFrame,
  onToggleMonitor,
  onToggleHoverPreview,
  onToggleRippleInsert,
  onToggleSnap,
  onZoomTimeline,
}: TimelineToolbarProps) {
  const hasMixedRates = selectedClipIds.some(
    (id) =>
      project?.segments.find((s) => s.id === id)?.playbackRate !==
      currentSegment?.playbackRate,
  );

  return (
    <div className="timeline-toolbar">
      <div className="timeline-tools">
        <button
          className="button timeline-save-button"
          disabled={
            !native || !project || duration <= 0 || exporting || recording || libraryBusy
          }
          onClick={onOpenSaveTimeline}
        >
          <Save size={15} />
          {t("保存为时间轨道对象")}
        </button>

        <span className="divider" />
        <IconButton
          icon={Scissors}
          label={t("分割片段 S")}
          disabled={duration <= 0}
          onClick={onSplit}
        />
        <IconButton
          icon={Trash2}
          label={
            selectedGap
              ? t("闭合空隙 Delete")
              : t("删除并留空 Delete · 波纹删除 Shift+Delete")
          }
          disabled={
            !selectedGap &&
            (selectionDomain === "effects" ? !selectedEffectsCount : !selected)
          }
          onClick={onDelete}
        />
        <IconButton
          icon={Bookmark}
          label={t("添加书签 M")}
          disabled={duration <= 0}
          onClick={onAddMarker}
        />
        <IconButton
          icon={ListVideo}
          label={t("录制标记列表")}
          active={markersPanelOpen}
          onClick={onToggleMarkersPanel}
        />
        <span className="divider" />
        <div
          className="timeline-clip-fields"
          role="group"
          aria-label={t("片段属性")}
          aria-disabled={!currentSegment || undefined}
        >
          <label>
            {t("播放速度")}
            <select
              aria-label={t("片段播放速度")}
              disabled={!currentSegment}
              title={
                selectedClipIds.length > 1
                  ? t("应用到所有选中视频")
                  : t("片段播放速度")
              }
              value={hasMixedRates ? "mixed" : currentSegment?.playbackRate ?? 1}
              onChange={(e) => onChangePlaybackRate(+e.target.value)}
            >
              <option value="mixed" disabled>
                {t("多种速度")}
              </option>
              {PLAYBACK_RATES.map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("入点")}
            <input
              aria-label={t("片段入点（秒）")}
              type="number"
              step="0.01"
              disabled={!currentSegment}
              key={`in-${selected}-${currentSegment?.sourceStart}`}
              defaultValue={currentSegment ? String(currentSegment.sourceStart) : ""}
              onBlur={(e) => {
                if (currentSegment && +e.target.value !== currentSegment.sourceStart) {
                  onTrimIn(+e.target.value);
                }
              }}
            />
          </label>
          <label>
            {t("出点")}
            <input
              aria-label={t("片段出点（秒）")}
              type="number"
              step="0.01"
              disabled={!currentSegment}
              key={`out-${selected}-${currentSegment?.sourceDuration}`}
              defaultValue={
                currentSegment
                  ? String(currentSegment.sourceStart + currentSegment.sourceDuration)
                  : ""
              }
              onBlur={(e) => {
                if (
                  currentSegment &&
                  Math.abs(
                    +e.target.value -
                      currentSegment.sourceStart -
                      currentSegment.sourceDuration,
                  ) > 0.009
                ) {
                  onTrimOut(+e.target.value);
                }
              }}
            />
          </label>
        </div>
      </div>

      <div className="transport">
        <IconButton
          icon={Radio}
          label={showLive ? t("关闭实时查看") : t("开启实时查看")}
          className="live-view-toggle"
          active={showLive}
          onClick={onToggleLive}
        />
        <IconButton
          icon={SkipBack}
          label={t("回到开头")}
          disabled={duration <= 0}
          onClick={onSeekStart}
        />
        <IconButton
          icon={playing ? Pause : Play}
          label={playing ? t("暂停 Space") : t("播放 Space")}
          className="play-button"
          disabled={duration <= 0 || !gpuEnabled}
          onClick={onTogglePlay}
        />
        <IconButton
          icon={SkipForward}
          label={t("下一片段")}
          disabled={duration <= 0}
          onClick={onNextClip}
        />
        <PlaybackTime clock={playbackClock} duration={duration} />
      </div>

      <div className="timeline-tools right">
        <div className="view-controls" role="group" aria-label={t("视图")}>
          <select
            className="preview-quality"
            aria-label={t("预览画质")}
            title={t("预览画质")}
            value={previewQuality}
            onChange={(e) => onPreviewQualityChange(Number(e.target.value))}
          >
            <option value={1}>{t("原画")}</option>
            <option value={0.5}>1/2</option>
            <option value={0.25}>1/4</option>
          </select>
          <button
            type="button"
            className={`small-button ${showCanvasFrame ? "selected" : ""}`}
            aria-pressed={showCanvasFrame}
            title={t("显示或隐藏预览画幅虚线框")}
            onClick={onToggleCanvasFrame}
          >
            {t("画幅")}
          </button>
          <IconButton
            icon={PictureInPicture2}
            label={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")}
            active={monitorOpen}
            disabled={!project}
            onClick={onToggleMonitor}
          />
        </div>

        <IconButton
          icon={MousePointer2}
          label={hoverPreviewEnabled ? t("关闭悬停预览") : t("开启悬停预览")}
          active={hoverPreviewEnabled}
          onClick={onToggleHoverPreview}
        />
        <button
          className={`small-button ${rippleInsert ? "selected" : ""}`}
          aria-pressed={rippleInsert}
          title={t("插入视频时，所有轨道从插入点起整体后移")}
          onClick={onToggleRippleInsert}
        >
          <ListPlus size={14} />
          {t("波纹插入")}
        </button>
        <button
          className={`small-button ${snap ? "selected" : ""}`}
          onClick={onToggleSnap}
          aria-pressed={snap}
          title={t("吸附到播放头、各轨道片段边缘、书签和时间刻度")}
        >
          <Magnet size={13} />
          {t("吸附")}
        </button>
        <IconButton
          icon={Minus}
          label={t("缩小时间线")}
          onClick={() => onZoomTimeline(timelineScale / 1.5)}
        />
        <input
          aria-label={t("时间线缩放")}
          type="range"
          min="0.125"
          max="8"
          step=".125"
          value={timelineScale}
          onChange={(e) => onZoomTimeline(+e.target.value)}
        />
        <IconButton
          icon={Plus}
          label={t("放大时间线")}
          onClick={() => onZoomTimeline(timelineScale * 1.5)}
        />
      </div>
    </div>
  );
}
