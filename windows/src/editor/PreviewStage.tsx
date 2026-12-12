import type { HTMLAttributes, RefObject } from "react";
import { Frame, MousePointer2, PictureInPicture2 } from "lucide-react";
import CanvasMediaEditor from "../CanvasMediaEditor";
import CanvasRegionEditor from "../CanvasRegionEditor";
import { t, translateMessage } from "../i18n";
import LiveMonitor, { captureTargetLabel } from "../LiveMonitor";
import type { CaptureSource, Project, Zoom } from "../model";
import { LowFrameRateBadge, PlaybackStats } from "../PlaybackStats";
import SubtitleLayer from "../SubtitleLayer";
import type { CaptureSettings } from "../useCaptureConfiguration";
import { ToolbarButton, ToolbarSelect } from "../ui/inspector";
import type { ViewportTool } from "../ui/ViewportTools";
import ViewportTools from "../ui/ViewportTools";
import type { Panel } from "./constants";
import { EmptyPreview } from "./EmptyPreview";

export interface PreviewStageProps {
  native: boolean;
  standalone: string | null;
  project: Project | null;
  outputProject: Project | null;
  showLive: boolean;
  pageVisible: boolean;
  showCanvasFrame: boolean;
  previewQuality: number;
  monitorOpen: boolean;
  hoverPreviewEnabled: boolean;
  playbackClock: import("../playbackClock").PlaybackClock;
  playing: boolean;
  recording: boolean;
  gpuEnabled: boolean;
  gpuPreviewActive: boolean;
  gpuPreviewError: string | null;
  gpuPreviewStats: Parameters<typeof PlaybackStats>[0]["stats"];
  showStats: boolean;
  previewStageRef: RefObject<HTMLDivElement | null>;
  previewDropActive: boolean;
  previewDropHandlers: HTMLAttributes<HTMLDivElement>;
  captureConfig: CaptureSettings;
  captureSources: CaptureSource[];
  viewportTool: ViewportTool;
  ratio: number;
  canvasWidth: number;
  canvasHeight: number;
  canvasBackground: string | number | undefined;
  time: number;
  previewTime: number;
  selectionDomain: "clips" | "effects" | "mixed";
  selected: string;
  selectedEffectId: string;
  selectedZoom: string;
  panel: Panel;
  zoom: Zoom | undefined;
  subtitleInteractive: boolean;
  editingSubtitle: string | null;
  onViewportToolChange: (tool: ViewportTool) => void;
  onCloseStats: () => void;
  onCaptureSourceChange: (id: string) => void;
  onOpenRecorder: () => void;
  onImportVideo: () => void;
  onSetGpuCanvas: (el: HTMLDivElement | null) => void;
  onEdit: (fn: (p: Project) => void) => void;
  onEditLive: (fn: (p: Project) => void, commit: boolean) => void;
  mediaGroup?:string[];snapMedia?:boolean;cancelLive?:()=>void;
  onSelectMedia: (kind: "image" | "video", id: string) => void;
  onSelectSubtitle: (id: string) => void;
  onEditSubtitle: (id: string | null) => void;
  onChangeSubtitle: (
    id: string,
    patch: { text?: string; x?: number; y?: number },
    commit: boolean,
  ) => void;
  onSelectOverlay?: (id:string)=>void;
  onSelectChapterBar?: () => void;
  onSelectKeystrokes?: () => void;
  onChangeCallout?: (
    id: string,
    patch: { x?: number; y?: number; targetX?: number; targetY?: number },
    commit: boolean,
  ) => void;
  onPreviewQualityChange: (quality: number) => void;
  onToggleCanvasFrame: () => void;
  onToggleMonitor: () => void;
  onToggleHoverPreview: () => void;
}

export function PreviewStage({
  native,
  standalone,
  project,
  outputProject,
  showLive,
  pageVisible,
  showCanvasFrame,
  previewQuality,
  monitorOpen,
  hoverPreviewEnabled,
  playing,
  recording,
  gpuEnabled,
  gpuPreviewActive,
  gpuPreviewError,
  gpuPreviewStats,
  showStats,
  previewStageRef,
  previewDropActive,
  previewDropHandlers,
  captureConfig,
  captureSources,
  viewportTool,
  ratio,
  canvasWidth,
  canvasHeight,
  canvasBackground,
  time,
  playbackClock,
  previewTime,
  selectionDomain,
  selected,
  selectedEffectId,
  selectedZoom,
  panel,
  zoom,
  subtitleInteractive,
  editingSubtitle,
  onViewportToolChange,
  onCloseStats,
  onCaptureSourceChange,
  onOpenRecorder,
  onImportVideo,
  onSetGpuCanvas,
  onEdit,
  onEditLive,
  mediaGroup,snapMedia,cancelLive,onSelectMedia,
  onSelectSubtitle,
  onEditSubtitle,
  onChangeSubtitle,
  onSelectOverlay,
  onSelectChapterBar,
  onSelectKeystrokes,
  onChangeCallout,
  onPreviewQualityChange,
  onToggleCanvasFrame,
  onToggleMonitor,
  onToggleHoverPreview,
}: PreviewStageProps) {
  const regionKind =
    panel === "redaction"
      ? "redactions"
      : panel === "cameraMotion" ? "cameraMotions" : panel === "camera" ? "camera"
        : panel === "screen3d"
          ? "screenMotions"
          : panel === "motion" && zoom
            ? "zooms"
            : null;

  return (
    <section className={`preview-area ${showLive ? "showing-live" : ""}`}>
      <div
        className={`preview-stage ${showCanvasFrame ? "" : "hide-canvas-frame"} ${previewDropActive ? "library-drop-active" : ""}`}
        ref={previewStageRef}
        {...previewDropHandlers}
      >
        {project && !showLive && (
          <ViewportTools
            value={viewportTool}
            onChange={onViewportToolChange}
            disabled={playing}
          />
        )}
        {project && !standalone && (
          <div className="preview-view-bar insp-modern" role="toolbar" aria-label={t("视图")}>
            <ToolbarSelect
              ariaLabel={t("预览画质")}
              title={t("预览画质")}
              value={String(previewQuality)}
              onChange={(v) => onPreviewQualityChange(Number(v))}
              options={[
                { value: "1", label: t("原画") },
                { value: "0.5", label: "1/2" },
                { value: "0.25", label: "1/4" },
              ]}
            />
            <ToolbarButton
              icon={Frame}
              label={t("画幅")}
              title={t("显示或隐藏预览画幅虚线框")}
              active={showCanvasFrame}
              onClick={onToggleCanvasFrame}
            />
            <ToolbarButton
              icon={MousePointer2}
              title={hoverPreviewEnabled ? t("关闭悬停预览") : t("开启悬停预览")}
              ariaLabel={hoverPreviewEnabled ? t("关闭悬停预览") : t("开启悬停预览")}
              active={hoverPreviewEnabled}
              onClick={onToggleHoverPreview}
            />
            <ToolbarButton
              icon={PictureInPicture2}
              title={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")}
              ariaLabel={monitorOpen ? t("收回监视器 Ctrl+U") : t("监视器模式 Ctrl+U")}
              active={monitorOpen}
              onClick={onToggleMonitor}
            />
          </div>
        )}
        {showStats && (
          <PlaybackStats
            stats={gpuPreviewStats}
            playing={playing}
            expectedFps={project?.fps || 30}
            onClose={onCloseStats}
          />
        )}
        {playing && !showLive && (
          <LowFrameRateBadge
            stats={gpuPreviewStats}
            expectedFps={project?.fps || 30}
          />
        )}
        {previewDropActive && (
          <div className="preview-drop-hint">{t("松开叠加到当前画面")}</div>
        )}
        <LiveMonitor
          native={native}
          config={captureConfig}
          visible={!standalone && showLive && pageVisible}
          sourceName={captureTargetLabel(captureConfig, captureSources)}
          sources={captureSources}
          locked={recording}
          onSourceChange={onCaptureSourceChange}
          onSelect={onOpenRecorder}
        />
        {project ? (
          <div
            className="canvas-fit"
            style={{ aspectRatio: ratio, width: canvasWidth, height: canvasHeight }}
          >
            <div
              className={`video-canvas ${gpuPreviewActive ? "gpu-active" : ""}`}
              ref={onSetGpuCanvas}
              style={{ background: gpuPreviewActive ? undefined : canvasBackground }}
            >
              {!gpuEnabled ? (
                <div className="preview-notice">
                  {t("预览需要 DogSC 桌面版与 NVIDIA 显卡")}
                </div>
              ) : (
                gpuPreviewError && (
                  <div className="preview-notice is-error" role="alert">
                    {t("GPU 预览出错：{error}", {
                      error: translateMessage(gpuPreviewError),
                    })}
                  </div>
                )
              )}
              {!playing && !showLive && viewportTool && (
                <CanvasMediaEditor group={mediaGroup} snap={snapMedia} cancelLive={cancelLive}
                  mode={viewportTool}
                  onExit={() => onViewportToolChange(null)}
                  project={outputProject || project}
                  time={previewTime}
                  width={canvasWidth}
                  height={canvasHeight}
                  selected={
                    selectionDomain === "effects" ? selectedEffectId : selected
                  }
                  edit={onEdit}
                  editLive={onEditLive}
                  onSelect={onSelectMedia}
                />
              )}
              {!playing && !showLive && viewportTool === "transform" && (
                <CanvasRegionEditor cancelLive={cancelLive}
                  project={outputProject || project}
                  time={previewTime}
                  width={canvasWidth}
                  height={canvasHeight}
                  editLive={onEditLive}
                  id={panel === "motion" ? selectedZoom : selectedEffectId}
                  kind={regionKind}
                />
              )}
              <SubtitleLayer hideBehindGraphics={gpuPreviewActive && !!outputProject?.exportSubtitleTrack}
                  clock={playbackClock}
                  project={outputProject || project}
                  time={previewTime}
                  width={canvasWidth}
                  height={canvasHeight}
                  playing={playing}
                  interactive={!playing && !showLive && subtitleInteractive}
                  selectedId={selectedEffectId}
                  editingId={editingSubtitle}
                  showActive={panel === "subtitle"}
                  onSelect={onSelectSubtitle}
                  onEdit={onEditSubtitle}
                  onChange={onChangeSubtitle}
                  onSelectOverlay={playing || showLive || (viewportTool && viewportTool !== "transform") ? undefined : onSelectOverlay}
                  onSelectChapterBar={playing || showLive || (viewportTool && viewportTool !== "transform") ? undefined : onSelectChapterBar}
                  onSelectKeystrokes={playing || showLive || (viewportTool && viewportTool !== "transform") ? undefined : onSelectKeystrokes}
                  lockedSubtitles={Boolean(project.lockedTracks?.includes("subtitles"))}
                  lockedOverlays={Boolean(project.lockedTracks?.includes("overlays"))}
                  onChangeCallout={playing || showLive || (viewportTool && viewportTool !== "transform") ? undefined : onChangeCallout}
                />
            </div>
          </div>
        ) : (
          <EmptyPreview
            onOpenRecorder={onOpenRecorder}
            onImportVideo={onImportVideo}
          />
        )}
      </div>
    </section>
  );
}
