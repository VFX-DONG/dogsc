import ClipContextMenu from "../ClipContextMenu";
import {calloutFollowPatch} from "../visualOverlays";
import {planeAt,setMaskFollow} from "../followGeometry";
import {
  containingClip,
  followers,
  linkGenerated,
  linkItems,
  owner,
} from "../clipLinks";
import type { EffectSelection } from "../effectSelection";
import { t } from "../i18n";
import type { LibraryItem } from "../MaterialLibrary";
import type { Project } from "../model";
import { ObjectColor } from "../ObjectColor";
import { timelineMaterialId } from "../timelineClipboard";
import { timelineObjects } from "../timelineObjects";
import { applyClipPlacementMode } from "../timelineSelection";
import { transitionJoins } from "../videoTransitions";
import { CURVES } from "../motion";
import {
  ELEMENT_CURVE_PRESETS,
  readCurveClipboard,
  writeCurveClipboard,
} from "../ui/inspector";
import type { Panel } from "./constants";

export interface ClipMenuState {
  x: number;
  y: number;
  ids: string[];
  effects?: EffectSelection[];
  special?:"gap"|"transition";
  targetClip?: string;
  targetEffect?: EffectSelection;
  time?: number;
}

export interface ClipContextMenuHostProps {
  clipMenu: ClipMenuState;
  project: Project | null;
  hasClipboard: boolean;
  libraryItems: LibraryItem[];
  libraryVisible: boolean;
  currentTime: number;
  onClose: () => void;
  onMarkObjects: (ids: string[], color: string) => void;
  onEditAtomic: (change: (project: Project) => void) => void;
  onEdit: (change: (project: Project) => void) => void;
  onToast: (message: string) => void;
  onSelectTransition: (leftId: string, time: number) => void;
  onEditTimelineObject: (id: string) => void;
  onRemoveSegment: (ripple?: boolean) => void;
  onCopySelection: (ids: string[], effects: EffectSelection[]) => void;
  onPasteSelection: (at: number) => void;
  onRevealInLibrary: (materialId: string) => void;
  onPauseAndPanel: (panel: Panel) => void;
  onInsertFreezeFrame?: () => void;
  onMediaAction?: (target:import("../mediaPlacement").MediaTarget,action:"move"|"copy"|"independent")=>void;
}

export function ClipContextMenuHost({
  clipMenu,
  project,
  hasClipboard,
  libraryItems,
  currentTime,
  onClose,
  onMarkObjects,
  onEditAtomic,
  onEdit,
  onToast,
  onSelectTransition,
  onEditTimelineObject,
  onRemoveSegment,
  onCopySelection,
  onPasteSelection,
  onRevealInLibrary,
  onPauseAndPanel,
  onInsertFreezeFrame,
  onMediaAction,
}: ClipContextMenuHostProps) {
  if(clipMenu.special)return <ClipContextMenu x={clipMenu.x} y={clipMenu.y} onClose={onClose}
    showPlacement={false} onSelect={()=>{}} actions={[{label:clipMenu.special==="gap"?t("闭合空隙"):t("删除转场"),onClick:()=>onRemoveSegment()}]}/>;
  const colors = project
    ? (() => {
        const ids = clipMenu.ids.length
          ? clipMenu.ids.map((id) => timelineMaterialId(project, id))
          : [timelineMaterialId(project, undefined, clipMenu.targetEffect)];
        const keys = ids.filter((id): id is string => !!id);
        return keys.length ? (
          <ObjectColor
            value={project.objectColors?.[keys[0]]}
            onChange={(color) => {
              onClose();
              onMarkObjects(keys, color);
            }}
          />
        ) : null;
      })()
    : null;

  const mode = (() => {
    if (!project) return undefined;
    const modes = project.segments
      .filter((s) => clipMenu.ids.includes(s.id))
      .map((s) => s.placement?.mode || "fit");
    return modes.every((item) => item === modes[0]) ? modes[0] : undefined;
  })();

  const actions: { label: string; onClick: () => void; disabled?: boolean }[] = [];
  const materialId = project
    ? timelineMaterialId(project, clipMenu.targetClip, clipMenu.targetEffect)
    : undefined;

  if (project) {
    const items = clipMenu.effects || [];
    const ids = clipMenu.ids;
    const target = ids.length===1 && !items.length ? {kind:"main" as const,id:ids[0]} :
      !ids.length && items.length===1 && items[0].kind==="stickers" ? {kind:"overlay" as const,id:items[0].id} : undefined;
    if(target && onMediaAction){
      actions.push({label:target.kind==="main"?t("移至叠加轨"):t("移至主轨"),onClick:()=>onMediaAction(target,"move")});
      actions.push({label:target.kind==="main"?t("复制到叠加轨"):t("复制到主轨"),onClick:()=>onMediaAction(target,"copy")});
      const source=target.kind==="main"?project.segments.find(s=>s.id===target.id)?.sourceId:project.stickers?.find(s=>s.id===target.id)?.mediaSourceId;
      if(timelineObjects(project).some(o=>o.id===source))actions.push({label:t("转为独立副本"),onClick:()=>onMediaAction(target,"independent")});
    }
    const anchors = new Set(items.map((e) => containingClip(project, e)));
    const anchor =
      ids.length === 1
        ? ids[0]
        : !ids.length && anchors.size === 1
          ? [...anchors][0]
          : undefined;
    const detach = items.length
      ? items.filter((e) => owner(project, e) || project.orphanedLinks?.some(l=>l.kind===e.kind && l.id===e.id))
      : followers(project, ids);
    const apply = (targets: EffectSelection[], clip?: string) => {
      onEditAtomic((p) => linkItems(p, targets, clip));
      onToast(clip ? t("已关联") : t("已解除关联"));
    };
    if (!ids.length && anchors.size > 1 && !anchors.has(undefined)) {
      actions.push({
        label: t("按起点分别关联视频"),
        onClick: () => {
          onEditAtomic((p) => {
            linkItems(p, items);
            linkGenerated(p, items);
          });
          onToast(t("已关联"));
        },
      });
    } else if (items.length) {
      actions.push({
        label:
          ids.length === 1
            ? t("关联到所选视频")
            : anchor
              ? t("关联到起点所在视频")
              : t("按 Ctrl 同时选择一个视频后关联"),
        disabled: !anchor,
        onClick: () => apply(items, anchor),
      });
    }
    if (detach.length) {
      actions.push({
        label: items.length ? t("解除关联") : t("解除此视频的全部关联"),
        onClick: () => apply(detach),
      });
    }
    const spatial=items.filter(e=>e.kind==="redactions" || (e.kind==="overlays" &&
      project.overlays?.some(item=>item.id===e.id && item.kind==="callout")));
    if(spatial.length){
      const switchFollow=(follow:boolean)=>{
        const at=(start:number,duration:number)=>currentTime>=start && currentTime<start+duration?currentTime:start;
        const targets=spatial.map(e=>project[e.kind]?.find(item=>item.id===e.id));
        if(follow && targets.some(item=>!item || !planeAt(project,at(item.start,item.duration)))){
          onToast(t("请将对象移到有效主画面后重新绑定"));
          return;
        }
        onEditAtomic(p=>{
          for(const e of spatial){
            if(e.kind==="redactions"){
              const r=p.redactions?.find(item=>item.id===e.id);
              if(r)setMaskFollow(p,r,at(r.start,r.duration),follow);
            }else{
              const item=p.overlays?.find(item=>item.id===e.id);
              if(item?.kind==="callout")Object.assign(item,calloutFollowPatch(p,item,at(item.start,item.duration),follow));
            }
          }
        });
      };
      actions.push({label:t("跟随主画面素材"),onClick:()=>switchFollow(true)},
        {label:t("解除素材跟随"),onClick:()=>switchFollow(false)});
    }
  }

  const targetEff = clipMenu.targetEffect;
  if (
    project &&
    targetEff &&
    (targetEff.kind === "zooms" ||
      targetEff.kind === "screenMotions" ||
      targetEff.kind === "cameraMotions" ||
      targetEff.kind === "stickers")
  ) {
    const curveByMotionEasing = (easing: string) =>
      (CURVES as Record<string, { x1: number; y1: number; x2: number; y2: number }>)[easing] ??
      CURVES.cubic;
    const readEffectCurve = () => {
      if (targetEff.kind === "zooms") {
        const z = project.zooms.find((x) => x.id === targetEff.id);
        if (!z) return null;
        const presetId = z.easing || "cubic";
        return { presetId, bezier: z.customCurve ?? curveByMotionEasing(presetId) };
      }
      if (targetEff.kind === "screenMotions") {
        const m = project.screenMotions?.find((x) => x.id === targetEff.id);
        if (!m) return null;
        const presetId = m.easing || "cubic";
        return { presetId, bezier: m.customCurve ?? curveByMotionEasing(presetId) };
      }
      if (targetEff.kind === "cameraMotions") {
        const m = project.cameraMotions?.find((x) => x.id === targetEff.id);
        if (!m) return null;
        const presetId = m.easing || "cubic";
        return { presetId, bezier: m.customCurve ?? curveByMotionEasing(presetId) };
      }
      const s = project.stickers?.find((x) => x.id === targetEff.id);
      if (!s) return null;
      const presetId = s.animationCurve || "swift";
      const preset = ELEMENT_CURVE_PRESETS.find((p) => p.id === presetId);
      return { presetId, bezier: s.customCurve ?? preset?.bezier ?? CURVES.cubic };
    };

    const existingCurve = readEffectCurve();
    if (existingCurve) {
      actions.push({
        label: t("复制曲线"),
        onClick: () => {
          writeCurveClipboard(existingCurve);
          onToast(t("已复制曲线"));
        },
      });
    }
    const clipCurve = readCurveClipboard();
    if (clipCurve) {
      const curveTargets = (clipMenu.effects?.length ? clipMenu.effects : [targetEff]).filter(
        (e) =>
          e.kind === "zooms" ||
          e.kind === "screenMotions" ||
          e.kind === "cameraMotions" ||
          e.kind === "stickers",
      );
      if (curveTargets.length) {
        actions.push({
          label: t("粘贴曲线")+" ("+curveTargets.length+")",
          onClick: () => {
            onEdit((p) => {
              const isMotionPreset =
                clipCurve.presetId === "spring" ||
                Object.prototype.hasOwnProperty.call(CURVES, clipCurve.presetId);
              for (const ref of curveTargets) {
                if (ref.kind === "zooms") {
                  const z = p.zooms.find((x) => x.id === ref.id);
                  if (z) {
                    z.easing = isMotionPreset ? (clipCurve.presetId as typeof z.easing) : "custom";
                    z.customCurve = { ...clipCurve.bezier };
                  }
                } else if (ref.kind === "screenMotions") {
                  const m = p.screenMotions?.find((x) => x.id === ref.id);
                  if (m) {
                    m.easing = isMotionPreset ? (clipCurve.presetId as typeof m.easing) : "custom";
                    m.customCurve = { ...clipCurve.bezier };
                  }
                } else if (ref.kind === "cameraMotions") {
                  const m = p.cameraMotions?.find((x) => x.id === ref.id);
                  if (m) {
                    m.easing = isMotionPreset ? (clipCurve.presetId as typeof m.easing) : "custom";
                    m.customCurve = { ...clipCurve.bezier };
                  }
                } else if (ref.kind === "stickers") {
                  const s = p.stickers?.find((x) => x.id === ref.id);
                  if (s) {
                    const matched = ELEMENT_CURVE_PRESETS.some(
                      (preset) => preset.id === clipCurve.presetId,
                    );
                    s.animationCurve = matched
                      ? (clipCurve.presetId as typeof s.animationCurve)
                      : "custom";
                    s.customCurve = { ...clipCurve.bezier };
                  }
                }
              }
            });
            onToast(t("已粘贴曲线"));
          },
        });
      }
    }
  }

  if (clipMenu.targetClip && onInsertFreezeFrame) {
    actions.push({
      label: t("在播放头插入定格帧 (F)"),
      onClick: onInsertFreezeFrame,
    });
  }
  const join =
    project && transitionJoins(project).find((j) => j.leftId === clipMenu.targetClip);
  if (join) {
    actions.push({
      label: t("片尾转场"),
      onClick: () => onSelectTransition(join.leftId, join.time),
    });
  }
  if (materialId && timelineObjects(project).some((item) => item.id === materialId)) {
    actions.push({
      label: t("进入子轨道编辑"),
      onClick: () => onEditTimelineObject(materialId),
    });
  }
  if (!clipMenu.ids.length && clipMenu.effects?.length && clipMenu.effects.every(item => item.kind === "subtitles")) {
    const count = clipMenu.effects.length;
    actions.push({
      label: t("删除字幕") + (count > 1 ? ` (${count})` : ""),
      onClick: () => onRemoveSegment(),
    });
  }
  if (!clipMenu.ids.length && clipMenu.effects?.some(item=>item.kind!=="subtitles")) {
    actions.push({label:t("删除")+" ("+clipMenu.effects.length+")",onClick:()=>onRemoveSegment()});
  }
  if (clipMenu.ids.length) {
    actions.push({
      label: t("删除并留空  Delete") + (clipMenu.effects?.length?" ("+(clipMenu.ids.length+clipMenu.effects.length)+")":""),
      onClick: () => onRemoveSegment(),
    });
    actions.push({
      label: t("波纹删除  Shift+Delete"),
      onClick: () => onRemoveSegment(true),
    });
  }
  if (clipMenu.ids.length || clipMenu.effects?.length) {
    actions.push({
      label: t("复制"),
      onClick: () => onCopySelection(clipMenu.ids, clipMenu.effects || []),
    });
  }
  actions.push({
    label: t("粘贴"),
    disabled: !hasClipboard,
    onClick: () => onPasteSelection(clipMenu.time ?? currentTime),
  });
  if (materialId && libraryItems.some((item) => item.id === materialId)) {
    actions.push({
      label: t("在素材库选中"),
      onClick: () => onRevealInLibrary(materialId),
    });
  }

  return (
    <ClipContextMenu
      x={clipMenu.x}
      y={clipMenu.y}
      selectedCount={clipMenu.ids.length}
      colors={colors}
      showPlacement={clipMenu.ids.length > 0 && !clipMenu.effects?.length}
      mode={mode}
      actions={actions}
      onClose={onClose}
      onSelect={(nextMode) => {
        if (!project) return;
        onEdit((p) => applyClipPlacementMode(p, clipMenu.ids, nextMode));
        onPauseAndPanel("transform");
      }}
    />
  );
}
