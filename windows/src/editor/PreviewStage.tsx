import type { HTMLAttributes, RefObject } from "react";
import CanvasMediaEditor from "../CanvasMediaEditor";
import CanvasRegionEditor from "../CanvasRegionEditor";
import { t, translateMessage } from "../i18n";
import LiveMonitor, { captureTargetLabel } from "../LiveMonitor";
import type { CaptureSource, Project, Zoom } from "../model";
import { LowFrameRateBadge, PlaybackStats } from "../PlaybackStats";
import SubtitleLayer from "../SubtitleLayer";
import type { CaptureSettings } from "../useCaptureConfiguration";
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
  canvasSubtitles: boolean;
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
  onSelectMedia: (kind: "image" | "video", id: string) => void;
  onSelectSubtitle: (id: string) => void;
  onEditSubtitle: (id: string | null) => void;
  onChangeSubtitle: (
    id: string,
    patch: { text?: string; x?: number; y?: number },
    commit: boolean,
  ) => void;
}

export function PreviewStage({
  native,
  standalone,
  project,
  outputProject,
  showLive,
  pageVisible,
  showCanvasFrame,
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
  previewTime,
  selectionDomain,
  selected,
  selectedEffectId,
  selectedZoom,
  panel,
  zoom,
  canvasSubtitles,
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
  onSelectMedia,
  onSelectSubtitle,
  onEditSubtitle,
  onChangeSubtitle,
}: PreviewStageProps) {
  const regionKind =
    panel === "redaction"
      ? "redactions"
      : panel === "camera"
        ? project?.cameraMotions?.some((m) => m.id === selectedEffectId)
          ? "cameraMotions"
          : "camera"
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
          <div className="preview-drop-hint">{t("松开加入时间轴 · 自动适应项目")}</div>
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
                <CanvasMediaEditor
                  mode={viewportTool}
                  onExit={() => onViewportToolChange(null)}
                  project={outputProject || project}
                  time={time}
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
                <CanvasRegionEditor
                  project={outputProject || project}
                  time={time}
                  width={canvasWidth}
                  height={canvasHeight}
                  editLive={onEditLive}
                  id={panel === "motion" ? selectedZoom : selectedEffectId}
                  kind={regionKind}
                />
              )}
              {!playing && (
                <SubtitleLayer
                  project={outputProject || project}
                  time={previewTime}
                  width={canvasWidth}
                  height={canvasHeight}
                  drawText={!gpuEnabled || canvasSubtitles}
                  interactive={subtitleInteractive}
                  selectedId={selectedEffectId}
                  editingId={editingSubtitle}
                  showActive={panel === "subtitle"}
                  onSelect={onSelectSubtitle}
                  onEdit={onEditSubtitle}
                  onChange={onChangeSubtitle}
                />
              )}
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
