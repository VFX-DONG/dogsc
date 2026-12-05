import ClipContextMenu from "../ClipContextMenu";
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
import type { Panel } from "./constants";

export interface ClipMenuState {
  x: number;
  y: number;
  ids: string[];
  effects?: EffectSelection[];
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
}: ClipContextMenuHostProps) {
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
    const anchors = new Set(items.map((e) => containingClip(project, e)));
    const anchor =
      ids.length === 1
        ? ids[0]
        : !ids.length && anchors.size === 1
          ? [...anchors][0]
          : undefined;
    const detach = items.length
      ? items.filter((e) => owner(project, e))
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
  if (clipMenu.ids.length) {
    actions.push({
      label: t("删除并留空  Delete"),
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
      showPlacement={clipMenu.ids.length > 0}
      mode={mode}
      actions={actions}
      onClose={onClose}
      onSelect={(nextMode) => {
        if (!project) return;
        onEdit((p) => applyClipPlacementMode(p, clipMenu.ids, nextMode));
        onPauseAndPanel("canvas");
      }}
    />
  );
}
