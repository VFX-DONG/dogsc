import { useEffect, useState } from "react";
import { ArrowRightLeft, Sparkles, Trash2 } from "lucide-react";
import { t } from "../../i18n";
import type { Project } from "../../model";
import {
  applyVideoTransitions,
  DEFAULT_TRANSITION_DURATION,
  setVideoTransition,
  transitionTargets,
  type PushDirection,
  type TransitionSettings,
  type VideoTransitionKind,
} from "../../videoTransitions";
import {
  CurveField,
  HintText,
  InspectorButton,
  InspectorHeader,
  InspectorSection,
  SegmentedField,
  SelectField,
  SliderField,
  TRANSITION_CURVE_PRESETS,
  useInspectorScroll,
} from "../../ui/inspector";

const TRANSITION_KINDS: [VideoTransitionKind, string][] = [
  ["dissolve", "交叉溶解"],
  ["fadeBlack", "淡入黑场"],
  ["push", "推拉"],
];

export interface TransitionPanelProps {
  project: Project | null;
  leftId?: string;
  selectedIds?: string[];
  edit: (change: (p: Project) => void) => void;
  batchEdit?: (change: (p: Project) => void) => void;
  onPreview?: (leftId: string) => void;
}

export function TransitionPanel({
  project,
  leftId = "",
  selectedIds = [],
  edit,
  batchEdit = edit,
  onPreview,
}: TransitionPanelProps) {
  const joins = project ? transitionTargets(project, "all") : [];
  const selected = joins.filter((join) => selectedIds.includes(join.leftId));
  const focused = joins.find((join) => join.leftId === (leftId || selectedIds[0]));
  const saved =
    focused && selectedIds.includes(focused.leftId)
      ? focused.transition
      : undefined;

  const [draft, setDraft] = useState<TransitionSettings>({
    kind: saved?.kind || "dissolve",
    duration: saved?.duration ?? DEFAULT_TRANSITION_DURATION,
    direction: saved?.direction || "left",
    easing: saved?.easing || "linear",
    customCurve: saved?.customCurve,
  });
  const [message, setMessage] = useState("");
  const selectionKey = selectedIds.join("|");

  useEffect(() => {
    if (saved) {
      setDraft({
        kind: saved.kind,
        duration: saved.duration,
        direction: saved.direction,
        easing: saved.easing || "linear",
        customCurve: saved.customCurve,
      });
    }
  }, [
    project?.id,
    leftId,
    selectionKey,
    saved?.kind,
    saved?.duration,
    saved?.direction,
    saved?.easing,
    saved?.customCurve,
  ]);

  useEffect(() => setMessage(""), [project?.id, leftId, selectionKey]);

  const update = (patch: Partial<TransitionSettings>) => {
    setDraft((value) => ({ ...value, ...patch }));
    setMessage("");
    if (saved && focused) {
      edit((p) => setVideoTransition(p, focused.leftId, patch));
      onPreview?.(focused.leftId);
    }
  };

  const apply = (scope: "selected" | "all", remove = false) => {
    if (!project) return;
    const targets = scope === "all" ? joins : selected;
    const changed = remove ? targets.filter((join) => join.transition) : targets;
    if (!changed.length) return;
    batchEdit((p) =>
      applyVideoTransitions(
        p,
        scope === "all" ? "all" : selectedIds,
        remove ? null : draft,
      ),
    );
    const clamped = remove
      ? 0
      : targets.filter((join) => draft.duration > join.max).length;
    setMessage(
      remove
        ? t("已移除 {count} 个转场", { count: changed.length })
        : t("已应用 {count} 个转场", { count: changed.length }) +
            (clamped
              ? t("；{count} 个短片段已自动限制时长", { count: clamped })
              : ""),
    );
  };

  const scroll = useInspectorScroll("transition");
  const max =
    saved && focused
      ? focused.max
      : Math.max(DEFAULT_TRANSITION_DURATION, ...joins.map((join) => join.max));

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        title={t("转场")}
        scope="effect"
        scopeLabel={saved ? t("正在编辑所选转场") : t("视频转场")}
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        <InspectorSection title={t("转场类型")} icon={ArrowRightLeft} defaultOpen>
          <SegmentedField
            value={draft.kind}
            onChange={(kind) => update({ kind })}
            options={TRANSITION_KINDS.map(([id, name]) => ({
              value: id,
              label: t(name),
            }))}
          />
          <SliderField
            label={t("转场时长")}
            value={draft.duration}
            min={Math.min(0.01, max)}
            max={max}
            step={0.01}
            format="seconds"
            defaultValue={Math.min(DEFAULT_TRANSITION_DURATION, max)}
            onChange={(duration) => update({ duration })}
          />
          {draft.kind === "push" && (
            <SelectField
              label={t("推拉方向")}
              value={draft.direction}
              onChange={(direction) =>
                update({ direction: direction as PushDirection })
              }
              options={[
                { value: "left", label: t("向左") },
                { value: "right", label: t("向右") },
                { value: "up", label: t("向上") },
                { value: "down", label: t("向下") },
              ]}
            />
          )}
        </InspectorSection>

        <InspectorSection title={t("动画曲线")} icon={Sparkles} defaultOpen>
          <CurveField
            label={t("动画曲线")}
            presets={TRANSITION_CURVE_PRESETS}
            defaultEasing="linear"
            easing={draft.easing || "linear"}
            curve={draft.customCurve}
            onChange={(easing, customCurve) => update({ easing, customCurve })}
          />
        </InspectorSection>

        <div className="insp-panel-footer-action" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <HintText tone={saved ? "info" : "muted"}>
            {saved
              ? t("正在编辑所选转场")
              : !selected.length
                ? t("请选择有后续视频的片段")
                : t("选择参数后添加转场")}
          </HintText>
          <div className="insp-inline-pair">
            <InspectorButton
              fullWidth
              size="md"
              variant="primary"
              disabled={!selected.length}
              onClick={() => apply("selected")}
            >
              {t("应用到所选")}
            </InspectorButton>
            <InspectorButton
              fullWidth
              size="md"
              variant="secondary"
              disabled={!joins.length}
              onClick={() => apply("all")}
            >
              {t("应用到全部")}
            </InspectorButton>
          </div>
          <div className="insp-inline-pair">
            <InspectorButton
              fullWidth
              size="sm"
              variant="danger"
              icon={Trash2}
              disabled={!selected.some((join) => join.transition)}
              onClick={() => apply("selected", true)}
            >
              {t("移除所选转场")}
            </InspectorButton>
            <InspectorButton
              fullWidth
              size="sm"
              variant="danger"
              icon={Trash2}
              disabled={!joins.some((join) => join.transition)}
              onClick={() => apply("all", true)}
            >
              {t("移除全部转场")}
            </InspectorButton>
          </div>
          {message && <HintText tone="info">{message}</HintText>}
        </div>
      </div>
    </div>
  );
}
