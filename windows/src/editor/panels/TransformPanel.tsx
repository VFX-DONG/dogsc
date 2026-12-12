import { useRef } from "react";
import {MediaStyleFields} from "./MediaStyleFields";
import {sourceHasSound} from "../../mediaPlacement";
import {resolveSource,setTimelinePlaybackRates} from "../../projectSources";
import {retainTracks} from "../../clipLinks";
import {ToggleField} from "../../ui/inspector";
import { InspectorViewportTools } from "../../ui/ViewportTools";
import { Crop, Move, Snowflake } from "lucide-react";
import {
  inspectorClipPlacement,
  updateSelectedClipPlacement,
} from "../../CanvasInspector";
import { t } from "../../i18n";
import type { MediaCrop, Project, SegmentPlacement } from "../../model";
import { setFreezeFrameDuration } from "../../projectSources";
import ScreenGroupPanel from "../../ScreenGroupPanel";
import { applyClipPlacementMode } from "../../timelineSelection";
import {
  EmptyState,
  HintText,
  InspectorHeader,
  InspectorSection,
  SegmentedField,
  SliderField,
  useInspectorScroll,
  Vec2Field,
} from "../../ui/inspector";

const FULL_CROP: MediaCrop = { x: 0, y: 0, width: 1, height: 1 };

export interface TransformPanelProps {
  project: Project | null;
  selectedSegmentId?: string;
  selectedSegmentIds?: string[];
  edit: (fn: (p: Project) => void) => void;
  editLive?: (fn: (p: Project) => void, commit: boolean) => void;
}

export function TransformPanel({
  project,
  selectedSegmentId,
  selectedSegmentIds,
  edit,
  editLive,
}: TransformPanelProps) {
  const ids =
    selectedSegmentIds ?? (selectedSegmentId ? [selectedSegmentId] : []);
  const selectedSegments =
    project?.segments.filter((segment) => ids.includes(segment.id)) || [];
  const primary =
    selectedSegments.find((segment) => segment.id === selectedSegmentId) ||
    selectedSegments[0];
  const placement = inspectorClipPlacement(primary);
  const source=project&&primary?resolveSource(project,primary):undefined;
  const updateSegment=(patch:Partial<import("../../model").Segment>,commit=true)=>{
    if(!primary)return;
    runEdit(p=>{const clip=p.segments.find(s=>s.id===primary.id);if(clip)Object.assign(clip,patch)},commit);
  };
  // Recompute ripple from the gesture start so dragging back restores gaps and links.
  const timing = useRef<{project:Project,id:string,last:Project}|null>(null);
  const setTiming=(v:number,commit:boolean)=>{
    if(!primary || !project)return;
    const previous=timing.current;
    const base=previous?.id===primary.id && previous.last===project ? previous.project : project;
    runEdit(p=>{
      if(p.id!==base.id)return;
      const updated=primary.freeze
        ? setFreezeFrameDuration(base,primary.id,v)
        : retainTracks(base,setTimelinePlaybackRates(base,[primary.id],v));
      Object.assign(p,updated);
      timing.current=commit?null:{project:base,id:primary.id,last:p};
    },commit);
  };

  const runEdit = (fn: (p: Project) => void, commit: boolean) => {
    if (editLive) editLive(fn, commit);
    else edit(fn);
  };

  const updatePlacement = (
    patch: Partial<
      Pick<
        SegmentPlacement,
        "scale" | "positionX" | "positionY" | "offsetX" | "offsetY" | "rotation"
      >
    >,
    commit = true,
  ) => {
    if (!project || !selectedSegments.length) return;
    const projectId = project.id;
    const targetIds = selectedSegments.map((segment) => segment.id);
    runEdit((p) => {
      if (p.id === projectId) updateSelectedClipPlacement(p, targetIds, patch);
    }, commit);
  };

  const crop = primary?.crop ?? FULL_CROP;
  const cropLeft = crop.x;
  const cropRight = Math.max(0, 1 - crop.x - crop.width);
  const cropTop = crop.y;
  const cropBottom = Math.max(0, 1 - crop.y - crop.height);

  const updateCrop = (next: MediaCrop, commit = true) => {
    if (!project || !selectedSegments.length) return;
    const targetIds = new Set(selectedSegments.map((s) => s.id));
    runEdit((p) => {
      for (const s of p.segments) {
        if (targetIds.has(s.id)) s.crop = { ...next };
      }
    }, commit);
  };

  const resetAllTransform = () => {
    if (!project || !selectedSegments.length) return;
    const targetIds = new Set(selectedSegments.map((s) => s.id));
    edit((p) => {
      for (const s of p.segments) {
        if (targetIds.has(s.id)) {
          s.placement = {
            mode: "fit",
            scale: 1,
            positionX: 0.5,
            positionY: 0.5,
            offsetX: 0,
            offsetY: 0,
            rotation: 0,
          };
          delete s.crop;
        }
      }
    });
  };

  const placementModified =
    placement.mode !== "fit" ||
    Math.abs(placement.scale - 1) > 1e-4 ||
    Math.abs(placement.positionX - 0.5) > 1e-4 ||
    Math.abs(placement.positionY - 0.5) > 1e-4 ||
    Math.abs(placement.offsetX || 0) > 1e-4 ||
    Math.abs(placement.offsetY || 0) > 1e-4 ||
    Math.abs(placement.rotation || 0) > 1e-4;

  const scroll = useInspectorScroll("transform");
  const cropModified =
    cropLeft > 1e-4 || cropRight > 1e-4 || cropTop > 1e-4 || cropBottom > 1e-4;

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        actions={<InspectorViewportTools crop />}
        title={t("变换")}
        scope="clip"
        scopeLabel={
          primary
            ? selectedSegments.length > 1
              ? t("已选 {count} 个片段", { count: selectedSegments.length })
              : t("所选片段")
            : t("未选择片段")
        }
        modified={!!primary && (placementModified || cropModified)}
        resetTitle={t("复位素材变换")}
        onReset={primary ? resetAllTransform : undefined}
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        {primary && project && !primary.freeze && <InspectorSection title={t("时间与声音")} defaultOpen>
          <SliderField label={t("播放速度")} min={.1} max={Math.min(100,Math.max(primary.playbackRate,primary.sourceDuration*project.fps))} step={.05} unit="×" defaultValue={1} value={primary.playbackRate}
            onChange={v=>setTiming(v,false)} onCommit={v=>setTiming(v,true)}/>
          {sourceHasSound(project,primary.sourceId)&&<>
            <ToggleField label={t("静音")} checked={!!primary.mediaMuted} onChange={mediaMuted=>updateSegment({mediaMuted})}/>
            {!primary.mediaMuted&&<SliderField label={t("音量")} min={0} max={2} step={.01} defaultValue={1} value={primary.mediaVolume??1}
              onChange={mediaVolume=>updateSegment({mediaVolume},false)} onCommit={mediaVolume=>updateSegment({mediaVolume})}/>}
          </>}
        </InspectorSection>}
        {primary?.freeze && (
          <InspectorSection
            title={source?.imageAssetId?t("图片"):t("冻结帧")}
            icon={Snowflake}
            badge={`${Number((primary.sourceDuration / primary.playbackRate).toFixed(2))}s`}
            defaultOpen
          >
            {source&&!source.imageAssetId&&<SliderField label={t("采样时间")} format="seconds" min={0}
              max={Math.max(0,source.duration-1/Math.max(1,source.fps))} step={1/Math.max(1,source.fps)} decimals={4}
              value={primary.sourceStart} onChange={sourceStart=>updateSegment({sourceStart},false)} onCommit={sourceStart=>updateSegment({sourceStart})}/>}
            <SliderField
              label={source?.imageAssetId?t("持续时长"):t("冻结时长")}
              min={0.1}
              max={120}
              step={0.05}
              format="seconds"
              value={primary.sourceDuration / primary.playbackRate}
              defaultValue={2}
              onChange={v=>setTiming(v,false)}
              onCommit={v=>setTiming(v,true)}
            />
            <HintText tone="muted">
              {t("调整冻结时长会自动平移后续片段与效果；也可直接在时间轴拖动右边缘。")}
            </HintText>
          </InspectorSection>
        )}
        {!primary ? (
          <div style={{ padding: 12 }}>
            <EmptyState
              icon={Move}
              title={t("未选择片段")}
              description={t("请先在时间轴选择需要调整的片段。")}
            />
          </div>
        ) : (
          <>
            <InspectorSection
              title={t("片段摆放与变换")}
              icon={Move}
              modified={placementModified}
              onReset={resetAllTransform}
              defaultOpen
            >
              <SegmentedField
                label={t("摆放模式")}
                value={placement.mode || "fit"}
                defaultValue="fit"
                onChange={(mode) => {
                  if (!project) return;
                  const projectId = project.id;
                  const targetIds = selectedSegments.map((s) => s.id);
                  edit((p) => {
                    if (p.id === projectId)
                      applyClipPlacementMode(p, targetIds, mode);
                  });
                }}
                options={[
                  { value: "fit", label: t("适应") },
                  { value: "fill", label: t("填充") },
                  { value: "original", label: t("原始大小") },
                ]}
              />

              <Vec2Field
                label={t("素材位置")}
                prefixX="X"
                prefixY="Y"
                format="percent"
                displayScale={100}
                min={0}
                max={1}
                step={0.01}
                decimals={1}
                value={{ x: placement.positionX, y: placement.positionY }}
                defaultValue={{ x: 0.5, y: 0.5 }}
                showPad
                onChange={(pt) =>
                  updatePlacement({ positionX: pt.x, positionY: pt.y }, false)
                }
                onCommit={(pt) =>
                  updatePlacement({ positionX: pt.x, positionY: pt.y }, true)
                }
              />

              <SliderField
                label={t("素材缩放")}
                min={0.01}
                max={10}
                step={0.01}
                format="float"
                unit="×"
                value={placement.scale}
                defaultValue={1}
                onChange={(v) => updatePlacement({ scale: v }, false)}
                onCommit={(v) => updatePlacement({ scale: v }, true)}
              />

              <Vec2Field
                label={t("位移")}
                prefixX="X"
                prefixY="Y"
                format="percent"
                displayScale={100}
                min={-2}
                max={2}
                step={0.01}
                value={{
                  x: placement.offsetX || 0,
                  y: placement.offsetY || 0,
                }}
                defaultValue={{ x: 0, y: 0 }}
                onChange={(pt) =>
                  updatePlacement({ offsetX: pt.x, offsetY: pt.y }, false)
                }
                onCommit={(pt) =>
                  updatePlacement({ offsetX: pt.x, offsetY: pt.y }, true)
                }
              />

              <SliderField
                label={t("素材旋转")}
                min={-180}
                max={180}
                step={1}
                format="deg"
                value={placement.rotation || 0}
                defaultValue={0}
                onChange={(v) => updatePlacement({ rotation: v }, false)}
                onCommit={(v) => updatePlacement({ rotation: v }, true)}
              />

              <HintText tone="muted">
                {placement.mode === "original"
                  ? t("原始大小：素材像素 1:1，超出项目画布部分裁切。")
                  : placement.mode === "fill"
                    ? t("填充：按比例铺满项目画布，超出部分裁切。")
                    : t("适应项目：按比例放入项目画布。")}
              </HintText>
            </InspectorSection>

            <InspectorSection
              title={t("素材裁剪")}
              icon={Crop}
              modified={cropModified}
              onReset={() => updateCrop(FULL_CROP, true)}
              defaultOpen={cropModified}
            >
              <SliderField
                label={t("左侧")}
                min={0}
                max={Math.max(0, 1 - cropRight - 0.05)}
                step={0.01}
                format="percent"
                displayScale={100}
                value={cropLeft}
                defaultValue={0}
                onChange={(v) =>
                  updateCrop(
                    { ...crop, x: v, width: Math.max(0.05, 1 - v - cropRight) },
                    false,
                  )
                }
                onCommit={(v) =>
                  updateCrop(
                    { ...crop, x: v, width: Math.max(0.05, 1 - v - cropRight) },
                    true,
                  )
                }
              />
              <SliderField
                label={t("右侧")}
                min={0}
                max={Math.max(0, 1 - cropLeft - 0.05)}
                step={0.01}
                format="percent"
                displayScale={100}
                value={cropRight}
                defaultValue={0}
                onChange={(v) =>
                  updateCrop(
                    { ...crop, width: Math.max(0.05, 1 - cropLeft - v) },
                    false,
                  )
                }
                onCommit={(v) =>
                  updateCrop(
                    { ...crop, width: Math.max(0.05, 1 - cropLeft - v) },
                    true,
                  )
                }
              />
              <SliderField
                label={t("顶部")}
                min={0}
                max={Math.max(0, 1 - cropBottom - 0.05)}
                step={0.01}
                format="percent"
                displayScale={100}
                value={cropTop}
                defaultValue={0}
                onChange={(v) =>
                  updateCrop(
                    { ...crop, y: v, height: Math.max(0.05, 1 - v - cropBottom) },
                    false,
                  )
                }
                onCommit={(v) =>
                  updateCrop(
                    { ...crop, y: v, height: Math.max(0.05, 1 - v - cropBottom) },
                    true,
                  )
                }
              />
              <SliderField
                label={t("底部")}
                min={0}
                max={Math.max(0, 1 - cropTop - 0.05)}
                step={0.01}
                format="percent"
                displayScale={100}
                value={cropBottom}
                defaultValue={0}
                onChange={(v) =>
                  updateCrop(
                    { ...crop, height: Math.max(0.05, 1 - cropTop - v) },
                    false,
                  )
                }
                onCommit={(v) =>
                  updateCrop(
                    { ...crop, height: Math.max(0.05, 1 - cropTop - v) },
                    true,
                  )
                }
              />
            </InspectorSection>

            <MediaStyleFields main value={primary.mediaStyle??{}} update={(patch,commit=true)=>runEdit(p=>{
              const clip=p.segments.find(s=>s.id===primary.id);
              if(clip)clip.mediaStyle={...clip.mediaStyle,...patch};
            },commit)}/>
            {project && (
              <div className="insp-legacy-embed">
                <ScreenGroupPanel
                  project={project}
                  segmentId={primary.id}
                  edit={edit}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
