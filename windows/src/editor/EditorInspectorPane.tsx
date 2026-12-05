import { memo } from "react";
import CanvasInspector from "../CanvasInspector";
import EffectInspector from "../EffectInspector";
import { t } from "../i18n";
import type { Project, Zoom } from "../model";
import SubtitleInspector from "../SubtitleInspector";
import type { Subtitle } from "../subtitles";
import { VideoTransitionInspector } from "../VideoTransitionControls";
import { EDITOR_TOOLS, type Panel } from "./constants";
import { MotionInspector, type ZoomScreenTarget } from "./MotionInspector";

const MemoEffectInspector = memo(EffectInspector);
const MemoCanvasInspector = memo(CanvasInspector);

const EFFECT_PANELS: Panel[] = [
  "intro",
  "camera",
  "cursor",
  "sound",
  "screen3d",
  "sticker",
  "redaction",
];

export interface EditorInspectorPaneProps {
  native: boolean;
  panel: Panel;
  title: string;
  project: Project | null;
  zoom: Zoom | undefined;
  selectedZoomCount: number;
  zoomScreens: ZoomScreenTarget[];
  autoZoomBusy: boolean;
  selected: string;
  selectedClipIds: string[];
  selectedTransition: string;
  selectionDomain: "clips" | "effects" | "mixed";
  selectedEffectId: string;
  formatSourceId: string | null;
  sceneSourceId: string | null;
  allSubtitleStyles: boolean;
  getTime: () => number;
  onPanelChange: (panel: Panel) => void;
  onFocusTimelineMode: () => void;
  onEdit: (fn: (p: Project) => void) => void;
  onEditLive: (fn: (p: Project) => void, commit: boolean) => void;
  onBatchEdit: (fn: (p: Project) => void) => void;
  onPreviewTransition: (leftId: string) => void;
  onRequestAutoZoom: () => void;
  onEditSelectedZooms: (change: (zoom: Zoom) => void) => void;
  onZoomEdit: (key: string, value: number | string) => void;
  onPreviewZoomTarget: () => void;
  onSelectedZoomIds: () => string[];
  onDeleteSelectedZooms: () => void;
  onError: (error: unknown) => void;
  onOpenRecorder: () => void;
  onSubtitleScopeChange: (all: boolean) => void;
  onAddSubtitle: () => void;
  onImportSrt: () => void;
  onExportSrt: () => void;
  onEditSubtitleText: (id: string) => void;
}

export function EditorInspectorPane({
  native,
  panel,
  title,
  project,
  zoom,
  selectedZoomCount,
  zoomScreens,
  autoZoomBusy,
  selected,
  selectedClipIds,
  selectedTransition,
  selectionDomain,
  selectedEffectId,
  formatSourceId,
  sceneSourceId,
  allSubtitleStyles,
  getTime,
  onPanelChange,
  onFocusTimelineMode,
  onEdit,
  onEditLive,
  onBatchEdit,
  onPreviewTransition,
  onRequestAutoZoom,
  onEditSelectedZooms,
  onZoomEdit,
  onPreviewZoomTarget,
  onSelectedZoomIds,
  onDeleteSelectedZooms,
  onError,
  onOpenRecorder,
  onSubtitleScopeChange,
  onAddSubtitle,
  onImportSrt,
  onExportSrt,
  onEditSubtitleText,
}: EditorInspectorPaneProps) {
  return (
    <>
      <nav className="tool-rail" data-tour="tools" aria-label={t("参数工具栏")}>
        {EDITOR_TOOLS.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            className={panel === id ? "active" : ""}
            onClick={() => onPanelChange(id)}
            title={t(name)}
          >
            <Icon size={22} />
            <span>{t(name)}</span>
          </button>
        ))}
      </nav>
      <aside
        className="inspector"
        data-tour="inspector"
        onPointerDownCapture={onFocusTimelineMode}
      >
        <div className="inspector-title">
          <strong>{t(title)}</strong>
          {panel === "motion" && (
            <span>
              {zoom
                ? t("已选 {count} 个片段", { count: selectedZoomCount || 1 })
                : t("未选择片段")}
            </span>
          )}
        </div>
        {panel === "transition" && (
          <VideoTransitionInspector
            key={project?.id}
            project={project}
            leftId={selectedTransition || selected}
            selectedIds={selectionDomain !== "effects" ? selectedClipIds : []}
            edit={onEdit}
            batchEdit={onBatchEdit}
            onPreview={onPreviewTransition}
          />
        )}
        {panel === "canvas" && (
          <MemoCanvasInspector
            editLive={onEditLive}
            project={project}
            matchSourceId={formatSourceId}
            matchStickerId={
              selectionDomain === "effects" ? selectedEffectId : null
            }
            selectedSegmentId={selected}
            selectedSegmentIds={selectedClipIds}
            edit={onEdit}
            onPanel={onPanelChange}
            onError={onError}
          />
        )}
        {panel === "motion" && (
          <MotionInspector
            project={project}
            zoom={zoom}
            selectedZoomCount={selectedZoomCount}
            zoomScreens={zoomScreens}
            autoZoomBusy={autoZoomBusy}
            onSwitchScreen3d={() => onPanelChange("screen3d")}
            onRequestAutoZoom={onRequestAutoZoom}
            onEditSelectedZooms={onEditSelectedZooms}
            onZoomEdit={onZoomEdit}
            onPreviewZoomTarget={onPreviewZoomTarget}
            onEditProject={onEdit}
            onSelectedZoomIds={onSelectedZoomIds}
            onDeleteSelectedZooms={onDeleteSelectedZooms}
          />
        )}
        {EFFECT_PANELS.includes(panel) && (
          <MemoEffectInspector
            editLive={onEditLive}
            panel={panel}
            project={project}
            edit={onEdit}
            sourceId={sceneSourceId}
            getTime={getTime}
            onError={onError}
            onOpenRecorder={onOpenRecorder}
            selection={selectedEffectId}
          />
        )}
        {panel === "subtitle" && (
          <SubtitleInspector
            project={project}
            edit={onEdit}
            editLive={onEditLive}
            native={native}
            all={allSubtitleStyles}
            onScopeChange={onSubtitleScopeChange}
            selectedId={
              (project?.subtitles as Subtitle[] | undefined)?.some(
                (item) => item.id === selectedEffectId,
              )
                ? selectedEffectId
                : undefined
            }
            onAdd={onAddSubtitle}
            onImportSrt={onImportSrt}
            onExportSrt={onExportSrt}
            onEditText={onEditSubtitleText}
          />
        )}
      </aside>
    </>
  );
}
