import {BatchFields} from "./BatchFields";
import { SegmentedField } from "../ui/inspector";
import type { EffectSelection } from "../effectSelection";
import { InspectorViewportTools } from "../ui/ViewportTools";
import { memo, useState } from "react";
import { Palette, Sparkles } from "lucide-react";
import EffectInspector from "../EffectInspector";
import { t } from "../i18n";
import type { Project, Zoom } from "../model";
import SubtitleInspector from "../SubtitleInspector";
import type { Subtitle } from "../subtitles";
import {
  EmptyState,
  InspectorButton,
  InspectorHeader,
  InspectorRail,
  useInspectorScroll,
} from "../ui/inspector";
import { EDITOR_TOOLS, type Panel } from "./constants";
import type { ZoomScreenTarget } from "./MotionInspector";
import { CanvasPanel } from "./panels/CanvasPanel";
import { LayerPanel } from "./panels/LayerPanel";
import { MotionPanel } from "./panels/MotionPanel";
import { OverlayPanel } from "./panels/OverlayPanel";
import { TextPanel } from "./panels/TextPanel";
import { TransformPanel } from "./panels/TransformPanel";
import { TransitionPanel } from "./panels/TransitionPanel";

const MemoEffectInspector = memo(EffectInspector);
const MemoCanvasPanel = memo(CanvasPanel);
const MemoTransformPanel = memo(TransformPanel);

const LEGACY_EFFECT_PANELS: Panel[] = ["camera", "cameraMotion", "cursor", "sound", "music", "keys"];
function railPanelOf(panel: Panel): Panel {
  if (panel === "intro") return "canvas";
  if (panel === "keys") return "text";
  return EDITOR_TOOLS.some((item) => item.id === panel) ? panel : "selection";
}

export interface EditorInspectorPaneProps {
  effects: EffectSelection[];
  onPick: (kind: EffectSelection["kind"], id: string) => void;
  onRemove: () => void;
  onCopy: () => void;
  gapLength: number;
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
  textTools: import("./panels/TextPanel").TextTools;
  getTime: () => number;
  onPanelChange: (panel: Panel) => void;
  onFocusTimelineMode: () => void;
  onEdit: (fn: (p: Project) => void) => void;
  onEditLive: (fn: (p: Project) => void, commit: boolean) => void;
  onCancelLive:()=>void;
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
  onOpenTextSubtitles?: () => void;
  onOpenKeyDisplay?: () => void;
  onSelectOverlay?: (id: string, seekTime?: number) => void;
  onAddMarker?: () => void;
  onSeek?: (time: number) => void;
  onToast?: (message: string) => void;
  markerColors?: readonly string[];
  onApplyPreset?: (name: string) => void;
  /** Resolve which focus panel matches the active timeline selection when clicking "当前选中". */
  focusPanel?: Panel;
  hasSelection?: boolean;
}

export function EditorInspectorPane({
  native,
  panel,
  title,
  project,
  zoom,
  effects,
  onPick,
  onRemove,
  onCopy,
  gapLength,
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
  textTools,
  getTime,
  onPanelChange,
  onFocusTimelineMode,
  onEdit,
  onEditLive,
  onCancelLive,onBatchEdit,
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
  onOpenTextSubtitles,
  onOpenKeyDisplay,
  onSelectOverlay,
  onAddMarker,
  onSeek,
  onToast,
  markerColors = [],
  onApplyPreset,
  focusPanel,
  hasSelection = false,
}: EditorInspectorPaneProps) {
  const sources = project?.sources ?? [];
  const ids = new Set(project?.segments.filter((s) => selectedClipIds.includes(s.id)).map((s) => s.sourceId));
  const scopeKey = JSON.stringify([project?.id, project?.timelineLibrary?.activeId, selectedClipIds, effects, panel]);
  const [override, setOverride] = useState({ key: "", id: "" });
  const sourcePanel = panel === "camera" || panel === "sound";
  const explicit =
    override.key === scopeKey && sources.some((x) => x.id === override.id) ? override.id : null;
  for(const item of effects)if(item.kind==="stickers"){
    const id=project?.stickers?.find(x=>x.id===item.id)?.mediaSourceId;
    if(id)ids.add(id);
  }
  const source = explicit ?? (ids.size>1 ? null : [...ids][0]??sceneSourceId);
  const needsSource = sourcePanel && sources.length > 0;
  const railValue = railPanelOf(panel);
  const legacyScroll = useInspectorScroll(`panel-${panel}`);

  const handleRailChange = (next: Panel) => {
    if (next === "selection") {
      onPanelChange(focusPanel ?? "selection");
      return;
    }
    onPanelChange(next);
  };

  return (
    <>
      <div className="insp-rail-host" data-tour="tools">
        <InspectorRail
          ariaLabel={t("参数工具栏")}
          value={railValue}
          onChange={handleRailChange}
          items={EDITOR_TOOLS.map(({ id, name, icon, dividerBefore }) => ({
            id,
            label: t(name),
            icon,
            dividerBefore,
            badge:
              id === "selection" && hasSelection
                ? selectedZoomCount > 1
                  ? selectedZoomCount
                  : selectedClipIds.length > 1 && selectionDomain === "clips"
                    ? selectedClipIds.length
                    : "●"
                : undefined,
          }))}
        />
      </div>
      <aside
        className="inspector insp-modern"
        data-tour="inspector"
        onPointerDownCapture={onFocusTimelineMode}
      >
        {(panel === "gap" || panel === "batch") && (
          <div className="insp-root insp-panel-shell">
            <InspectorHeader
              title={title}
              scope="clip"
              scopeLabel={
                panel === "gap"
                  ? gapLength.toFixed(2) + " s"
                  : t("已选 {count} 个对象",{count:selectedClipIds.length + effects.length})
              }
            />
            <div className="insp-panel-body insp-scroll">
              {panel === "batch" && (
                <>
                  {!!selectedClipIds.length && <p>{t("视频片段")} × {selectedClipIds.length}</p>}
                  {Array.from(new Set(effects.map((x) => x.kind))).map((k) => (
                    <p key={k}>
                      {t(
                        {
                          zooms: "镜头聚焦",
                          screenMotions: "3D 运镜",
                          cameraMotions: "摄像头运镜",
                          stickers: "叠加",
                          redactions: "遮罩与强调",
                          music: "背景音乐",
                          subtitles: "字幕",
                          overlays: "图文",
                        }[k],
                      )}{" "}
                      × {effects.filter((x) => x.kind === k).length}
                    </p>
                  ))}
                  {project && <BatchFields key={JSON.stringify([project.id,project.timelineLibrary?.activeId,selectedClipIds,effects])} project={project} clips={selectedClipIds} effects={effects} edit={onBatchEdit} live={onEditLive} cancel={onCancelLive}/>}
                  <button className="button full" onClick={onCopy}>
                    {t("复制")}
                  </button>
                </>
              )}
              <button className="button full" onClick={onRemove}>
                {t(panel === "gap" ? "闭合空隙" : "删除")}
              </button>
            </div>
          </div>
        )}
        {panel === "selection" && (
          <div className="insp-root insp-panel-shell">
            <InspectorHeader title={t("当前选中")} scope="clip" scopeLabel={t("未选中片段")} />
            <div className="insp-panel-body insp-scroll">
              <EmptyState
                icon={Sparkles}
                title={t("在时间轴上点选任意片段或效果")}
                description={t(
                  "选中视频片段、镜头聚焦、3D 运镜、遮罩强调、贴图、字幕或转场后，这里会自动展示专属预设与参数。",
                )}
                action={
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
                    <InspectorButton
                      size="sm"
                      variant="primary"
                      icon={Sparkles}
                      disabled={!project || autoZoomBusy}
                      onClick={onRequestAutoZoom}
                    >
                      {t("自动聚焦")}
                    </InspectorButton>
                    <InspectorButton
                      size="sm"
                      variant="secondary"
                      icon={Palette}
                      onClick={() => onPanelChange("canvas")}
                    >
                      {t("前往舞台设置")}
                    </InspectorButton>
                  </div>
                }
              />
            </div>
          </div>
        )}

        {(panel === "canvas" || panel === "intro") && (
          <MemoCanvasPanel
            project={project}
            edit={onEdit}
            editLive={onEditLive}
            selectedSegmentId={selected}
            matchSourceId={formatSourceId}
            matchStickerId={selectionDomain === "effects" ? selectedEffectId : null}
            sourceId={sceneSourceId}
            getTime={getTime}
            onError={onError}
            onOpenRecorder={onOpenRecorder}
            onApplyPreset={onApplyPreset}
            defaultOpenIntro={panel === "intro"}
          />
        )}

        {panel === "transform" && (
          <MemoTransformPanel
            project={project}
            selectedSegmentId={selected}
            selectedSegmentIds={selectedClipIds}
            edit={onEdit}
            editLive={onEditLive}
          />
        )}

        {(panel === "motion" || panel === "screen3d") && (
          <MotionPanel cancelLive={onCancelLive}
            onPick={onPick}
            mode={panel === "screen3d" ? "screen3d" : "zoom"}
            onModeChange={(next) => onPanelChange(next === "screen3d" ? "screen3d" : "motion")}
            project={project}
            zoom={zoom}
            selectedZoomCount={selectedZoomCount}
            zoomScreens={zoomScreens}
            autoZoomBusy={autoZoomBusy}
            sourceId={sceneSourceId}
            selectedEffectId={selectedEffectId}
            getTime={getTime}
            onRequestAutoZoom={onRequestAutoZoom}
            onEditSelectedZooms={onEditSelectedZooms}
            onZoomEdit={onZoomEdit}
            onPreviewZoomTarget={onPreviewZoomTarget}
            onEditProject={onEdit}
            onEditLive={onEditLive}
            onSelectedZoomIds={onSelectedZoomIds}
            onDeleteSelectedZooms={onDeleteSelectedZooms}
            onError={onError}
            onOpenRecorder={onOpenRecorder}
          />
        )}

        {(panel === "sticker" || panel === "redaction") && (
          <LayerPanel cancelLive={onCancelLive}
            onPick={onPick}
            mode={panel === "redaction" ? "redaction" : "sticker"}
            onModeChange={(next) => onPanelChange(next)}
            project={project}
            edit={onEdit}
            editLive={onEditLive}
            sourceId={sceneSourceId}
            selectedEffectId={selectedEffectId}
            getTime={getTime}
            onError={onError}
            onOpenRecorder={onOpenRecorder}
          />
        )}

        {panel === "transition" && (
          <TransitionPanel
            key={project?.id}
            project={project}
            leftId={selectedTransition || selected}
            selectedIds={selectionDomain !== "effects" ? selectedClipIds : []}
            edit={onEdit}
            batchEdit={onBatchEdit}
            onPreview={onPreviewTransition}
          />
        )}

        {panel === "overlay" && (
          <OverlayPanel
            project={project}
            selectedOverlayId={selectedEffectId}
            getTime={getTime}
            edit={onEdit}
            editLive={onEditLive}
            onSelectOverlay={(id, seekTime) => onSelectOverlay?.(id, seekTime)}
          />
        )}

        {panel === "text" && (
          <TextPanel
            onKeys={onOpenKeyDisplay}
            tools={textTools}
            project={project}
            native={native}
            markerColors={markerColors}
            edit={onEdit}
            editLive={onEditLive}
            onSeek={(targetTime) => onSeek?.(targetTime)}
            onAddSubtitle={onAddSubtitle}
            onAddMarker={() => onAddMarker?.()}
            onImportSrt={onImportSrt}
            onExportSrt={onExportSrt}
            onToast={(msg) => onToast?.(msg)}
          />
        )}

        {LEGACY_EFFECT_PANELS.includes(panel) && (
          <div className="insp-root insp-panel-shell">
            <InspectorHeader
              title={t(title)}
              actions={panel === "camera" ? <InspectorViewportTools /> : undefined}
              scope={panel==="music"||panel==="cameraMotion"?"effect":"project"}
            />
            <div className="insp-panel-body insp-scroll" {...legacyScroll}>
              {panel === "keys" && (
                <>
                  <div className="insp-panel-switch">
                    <SegmentedField
                      value="keys"
                      options={[
                        { value: "subtitles", label: t("字幕") },
                        { value: "bookmarks", label: t("书签") },
                        { value: "keys", label: t("按键") },
                      ]}
                      onChange={(v) => {
                        if (v === "subtitles" || v === "bookmarks") textTools.openTab(v);
                      }}
                    />
                  </div>
                </>
              )}
              {needsSource && (
                <label className="source-scope">
                  {t("编辑源素材")}
                  <select
                    value={source ?? ""}
                    onChange={(e) => setOverride({ key: scopeKey, id: e.target.value })}
                  >
                    <option value="" disabled>
                      {t("选择源素材")}
                    </option>
                    {sources.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name || x.sourcePath}
                      </option>
                    ))}
                  </select>
                  <small>{t("素材文件和偏移影响同源引用，其他显示和混音设置作用于项目。")}</small>
                </label>
              )}
              {(
                <MemoEffectInspector cancelLive={onCancelLive} key={scopeKey+":"+explicit}
                  onPick={onPick}
                  editLive={onEditLive}
                  panel={panel}
                  project={project}
                  edit={onEdit}
                  sourceId={sourcePanel ? source : sceneSourceId}
                  getTime={getTime}
                  onError={onError}
                  onOpenRecorder={onOpenRecorder}
                  onOpenKeyDisplay={onOpenKeyDisplay}
                  selection={selectedEffectId}
                />
              )}
            </div>
          </div>
        )}

        {panel === "subtitle" && (
          <div className="insp-root insp-panel-shell">
            <InspectorHeader title={t(title)} scope="layer" />
            <div className="insp-panel-body insp-scroll" {...legacyScroll}>
              <SubtitleInspector cancelLive={onCancelLive}
                project={project}
                edit={onEdit}
                editLive={onEditLive}
                native={native}
                all={allSubtitleStyles}
                onScopeChange={onSubtitleScopeChange}
                selectedId={
                  (project?.subtitles as Subtitle[] | undefined)?.some((item) => item.id === selectedEffectId)
                    ? selectedEffectId
                    : undefined
                }
                onAdd={onAddSubtitle}
                onImportSrt={onImportSrt}
                onExportSrt={onExportSrt}
                onEditText={onEditSubtitleText}
                onOpenText={onOpenTextSubtitles}
                selectedIds={textTools.subtitleIds}
              />
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
