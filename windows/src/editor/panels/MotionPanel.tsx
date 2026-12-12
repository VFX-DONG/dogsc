import { InspectorViewportTools } from "../../ui/ViewportTools";
import { Expand, Focus, Scan, Sparkles, Trash2 } from "lucide-react";
import EffectInspector from "../../EffectInspector";
import { t } from "../../i18n";
import {
  videoDuration,
  type FocusEffect,
  type Project,
  type Zoom,
} from "../../model";
import { motionOf, resolveZooms } from "../../motion";
import { AutoZoomButton } from "../../ui/AutoZoomControls";
import {
  CurveField,
  EmptyState,
  HintText,
  InspectorButton,
  InspectorHeader,
  InspectorSection,
  NumberField,
  PresetGrid,
  SegmentedField,
  SelectField,
  SliderField,
  useInspectorScroll,
  Vec2Field,
} from "../../ui/inspector";
import { changeZoomPhase, zoomPhaseValues, type ZoomPhase } from "../../ui/ZoomPhases";
import type { ZoomScreenTarget } from "../MotionInspector";

export const DEFAULT_FOCUS_EFFECT: FocusEffect = {
  shape: "radial",
  target: "animation",
  x: 0.5,
  y: 0.5,
  size: 0.45,
  blur: 0.35,
  softness: 0.5,
  dimming: 0.18,
  angle: 0,
};

export const FOCUS_MOTION_PRESETS = [
  {
    id: "gentle",
    label: "轻度特写",
    description: "1.5× 平缓推进",
    badge: "1.5×",
    scale: 1.5,
    easing: "cubic" as const,
    withDepth: false,
  },
  {
    id: "standard",
    label: "标准聚焦",
    description: "2.0× 清晰突出",
    badge: "2.0×",
    scale: 2.0,
    easing: "quintic" as const,
    withDepth: false,
  },
  {
    id: "cinema",
    label: "影院景深",
    description: "2.2× 聚焦 + 虚化",
    badge: "景深",
    scale: 2.2,
    easing: "quintic" as const,
    withDepth: true,
  },
  {
    id: "macro",
    label: "强力微距",
    description: "2.8× 细节放大",
    badge: "2.8×",
    scale: 2.8,
    easing: "spring" as const,
    withDepth: false,
  },
] as const;

export interface MotionPanelProps {
  mode: "zoom" | "screen3d";
  onModeChange: (mode: "zoom" | "screen3d") => void;
  project: Project | null;
  zoom: Zoom | undefined;
  selectedZoomCount: number;
  zoomScreens: ZoomScreenTarget[];
  autoZoomBusy: boolean;
  sourceId: string | null;
  onPick?: (kind: import("../../TimelineEffectTracks").EffectKind,id:string)=>void;
  cancelLive?:()=>void;
  selectedEffectId: string;
  getTime: () => number;
  onRequestAutoZoom: () => void;
  onEditSelectedZooms: (change: (zoom: Zoom) => void) => void;
  onZoomEdit: (key: string, value: number | string) => void;
  onPreviewZoomTarget: () => void;
  onEditProject: (change: (project: Project) => void) => void;
  onEditLive: (change: (project: Project) => void, commit: boolean) => void;
  onSelectedZoomIds: () => string[];
  onDeleteSelectedZooms: () => void;
  onError: (error: unknown) => void;
  onOpenRecorder: () => void;
}

export function MotionPanel({
  mode,
  onModeChange,
  project,
  zoom,
  selectedZoomCount,
  zoomScreens,
  autoZoomBusy,
  sourceId,
  cancelLive,selectedEffectId, onPick,
  getTime,
  onRequestAutoZoom,
  onEditSelectedZooms,
  onZoomEdit,
  onPreviewZoomTarget,
  onEditProject,
  onEditLive,
  onSelectedZoomIds,
  onDeleteSelectedZooms,
  onError,
  onOpenRecorder,
}: MotionPanelProps) {
  const actualExit =
    zoom && project
      ? resolveZooms(project.zooms, videoDuration(project)).find(
          (item) => item.index === project.zooms.indexOf(zoom),
        )
      : undefined;

  const scroll = useInspectorScroll(`motion-${mode}`);
  const focusEffect = zoom?.focusEffect;
  const phases =
    zoom && project
      ? zoomPhaseValues(project, zoom.id, videoDuration(project))
      : null;
  const updatePhase = (phase: ZoomPhase, value: number, commit: boolean) => {
    const apply = commit ? onEditProject : (fn: (p: Project) => void) => onEditLive(fn, false);
    apply((p) =>
      onSelectedZoomIds().forEach((id) =>
        changeZoomPhase(p, id, phase, value, videoDuration(p)),
      ),
    );
    onPreviewZoomTarget();
  };
  const updateFocus = (patch: Partial<FocusEffect>) => {
    onEditSelectedZooms((z) => {
      if (!z.focusEffect) z.focusEffect = structuredClone(DEFAULT_FOCUS_EFFECT);
      Object.assign(z.focusEffect, patch);
    });
  };

  const activeFocusPreset = zoom
    ? FOCUS_MOTION_PRESETS.find(
        (preset) =>
          Math.abs(zoom.scale - preset.scale) < 0.03 &&
          Boolean(zoom.focusEffect) === preset.withDepth,
      )?.id ?? null
    : null;

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        actions={<InspectorViewportTools />}
        title={mode === "screen3d" ? t("3D 运镜") : t("镜头聚焦")}
        scope="effect"
        scopeLabel={
          mode === "zoom"
            ? zoom
              ? t("已选 {count} 个片段", { count: selectedZoomCount || 1 })
              : t("未选择片段")
            : t("镜头轨")
        }
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        {mode === "screen3d" ? (
          <div className="insp-legacy-embed">
            <EffectInspector cancelLive={cancelLive}
              editLive={onEditLive}
              panel="screen3d"
              project={project}
              edit={onEditProject}
              sourceId={sourceId}
              getTime={getTime}
              onError={onError}
              onOpenRecorder={onOpenRecorder}
              selection={selectedEffectId} onPick={onPick}
            />
          </div>
        ) : (
          <>
            <div className="insp-panel-action-bar">
              <AutoZoomButton busy={autoZoomBusy} onClick={onRequestAutoZoom} />
            </div>

            {zoom && project ? (
              <>
                <InspectorSection
                  title={t("快捷预设")}
                  icon={Sparkles}
                  defaultOpen
                >
                  <PresetGrid
                    columns={2}
                    compact
                    ariaLabel={t("镜头聚焦预设")}
                    activeId={activeFocusPreset}
                    onSelect={(presetId) => {
                      const preset = FOCUS_MOTION_PRESETS.find((p) => p.id === presetId);
                      if (!preset) return;
                      onEditSelectedZooms((z) => {
                        z.scale = preset.scale;
                        z.easing = preset.easing;
                        z.focusEffect = preset.withDepth
                          ? z.focusEffect ?? structuredClone(DEFAULT_FOCUS_EFFECT)
                          : undefined;
                      });
                      onPreviewZoomTarget();
                    }}
                    items={FOCUS_MOTION_PRESETS.map((preset) => ({
                      id: preset.id,
                      label: t(preset.label),
                      description: t(preset.description),
                      badge: t(preset.badge),
                    }))}
                  />
                </InspectorSection>

                <InspectorSection
                  title={t("构图")}
                  icon={Scan}
                  modified={
                    Math.abs(zoom.scale - 1.5) > 1e-4 ||
                    Math.abs(zoom.x - 0.5) > 1e-4 ||
                    Math.abs(zoom.y - 0.5) > 1e-4
                  }
                  onReset={() => {
                    onEditSelectedZooms((z) => {
                      z.x = 0.5;
                      z.y = 0.5;
                      z.scale = 1.5;
                    });
                    onPreviewZoomTarget();
                  }}
                  defaultOpen
                >
                  {selectedZoomCount > 1 && (
                    <HintText tone="info">
                      {t("显示当前片段参数；调整将应用于所选聚焦片段。")}
                    </HintText>
                  )}

                  <Vec2Field
                    label={t("聚焦中心")}
                    prefixX="X"
                    prefixY="Y"
                    format="percent"
                    displayScale={100}
                    min={0}
                    max={1}
                    step={0.01}
                    decimals={1}
                    value={{ x: zoom.x, y: zoom.y }}
                    defaultValue={{ x: 0.5, y: 0.5 }}
                    showPad
                    onChange={(point) => {
                      onEditSelectedZooms((z) => Object.assign(z, point));
                      onPreviewZoomTarget();
                    }}
                  >
                    {zoomScreens.length > 1 &&
                      zoomScreens.map(({ tile, index, target }, position) => {
                        const active =
                          Math.abs(zoom.x - target.x) < 1e-3 &&
                          Math.abs(zoom.y - target.y) < 1e-3 &&
                          Math.abs(zoom.scale - target.scale) < 1e-3;
                        const name =
                          zoomScreens.length === 2
                            ? t(position === 0 ? "左屏" : "右屏")
                            : tile.name || t("屏幕 {n}", { n: index + 1 });
                        return (
                          <InspectorButton
                            key={index}
                            size="sm"
                            variant="secondary"
                            active={active}
                            title={t("把焦点放到 {name} 中心，放大到刚好铺满", {
                              name,
                            })}
                            onClick={() => {
                              onEditSelectedZooms((z) => Object.assign(z, target));
                              onPreviewZoomTarget();
                            }}
                          >
                            {t("对准{name}", { name })}
                          </InspectorButton>
                        );
                      })}
                  </Vec2Field>

                  <SliderField
                    label={t("目标放大倍数")}
                    min={1}
                    max={3}
                    step={0.05}
                    format="float"
                    unit="×"
                    value={zoom.scale}
                    defaultValue={1.5}
                    onChange={(v) => onZoomEdit("scale", v)}
                  />
                </InspectorSection>

                <InspectorSection
                  title={t("缓动与节奏")}
                  icon={Sparkles}
                  defaultOpen
                >
                  {phases && (
                    <div className="insp-phase-grid" role="group" aria-label={t("缩放阶段")}>
                      {(
                        [
                          ["enter", "进入", phases.enter, 5],
                          ["hold", "保持", phases.hold, Math.max(0.1, videoDuration(project))],
                          ["exit", "缩回", phases.exit, 5],
                        ] as const
                      ).map(([phase, phaseLabel, val, maxVal]) => (
                        <NumberField
                          key={phase}
                          prefix={t(phaseLabel)}
                          ariaLabel={t("{phase}时长（秒）", { phase: t(phaseLabel) })}
                          format="seconds"
                          min={0}
                          max={maxVal}
                          step={0.05}
                          value={val}
                          onChange={(next) => updatePhase(phase, next, false)}
                          onCommit={(next) => updatePhase(phase, next, true)}
                        />
                      ))}
                    </div>
                  )}
                  {actualExit &&
                    Math.abs(actualExit.exit - zoom.exitDuration) > 0.001 && (
                      <HintText tone="muted">
                        {actualExit.exit === 0
                          ? t("衔接下一段，不缩回")
                          : t("可用缩回时长：{seconds} 秒", {
                              seconds: actualExit.exit.toFixed(2),
                            })}
                      </HintText>
                    )}

                  <CurveField
                    easing={zoom.easing}
                    curve={zoom.customCurve}
                    motion={motionOf(project)}
                    onChange={(easing, customCurve) =>
                      onEditSelectedZooms((z) =>
                        Object.assign(z, { easing, customCurve }),
                      )
                    }
                  />
                </InspectorSection>

                <InspectorSection
                  title={t("随行景深虚化")}
                  icon={Focus}
                  enabled={!!focusEffect}
                  onEnabledChange={(next) =>
                    onEditSelectedZooms((z) => {
                      z.focusEffect = next
                        ? structuredClone(DEFAULT_FOCUS_EFFECT)
                        : undefined;
                    })
                  }
                  defaultOpen={!!focusEffect}
                >
                  {focusEffect && (
                    <>
                      <SegmentedField
                        value={focusEffect.shape}
                        onChange={(shape) =>
                          updateFocus({ shape: shape as FocusEffect["shape"] })
                        }
                        options={[
                          { value: "radial", label: t("圆形") },
                          { value: "ellipse", label: t("椭圆") },
                          { value: "rect", label: t("矩形") },
                          { value: "pill", label: t("胶囊") },
                          { value: "linear", label: t("条带") },
                        ]}
                      />
                      <SelectField
                        label={t("焦点跟随")}
                        value={focusEffect.target}
                        onChange={(target) =>
                          updateFocus({ target: target as FocusEffect["target"] })
                        }
                        options={[
                          { value: "animation", label: t("运镜焦点") },
                          { value: "pointer", label: t("鼠标光标") },
                          { value: "fixed", label: t("固定位置") },
                        ]}
                      />
                      {focusEffect.target === "fixed" && (
                        <Vec2Field
                          label={t("焦点位置")}
                          prefixX="X"
                          prefixY="Y"
                          format="percent"
                          displayScale={100}
                          min={0}
                          max={1}
                          step={0.01}
                          decimals={1}
                          value={{ x: focusEffect.x, y: focusEffect.y }}
                          defaultValue={{ x: 0.5, y: 0.5 }}
                          showPad
                          onChange={(pt) => updateFocus({ x: pt.x, y: pt.y })}
                        />
                      )}
                      <SliderField
                        label={t("清晰范围")}
                        min={0.1}
                        max={1}
                        step={0.01}
                        format="percent"
                        displayScale={100}
                        value={focusEffect.size}
                        defaultValue={0.45}
                        onChange={(size) => updateFocus({ size })}
                      />
                      <SliderField
                        label={t("虚化强度")}
                        min={0}
                        max={1}
                        step={0.01}
                        format="percent"
                        displayScale={100}
                        value={focusEffect.blur}
                        defaultValue={0.35}
                        onChange={(blur) => updateFocus({ blur })}
                      />
                      <SliderField
                        label={t("过渡柔和")}
                        min={0.05}
                        max={1}
                        step={0.01}
                        format="percent"
                        displayScale={100}
                        value={focusEffect.softness}
                        defaultValue={0.5}
                        onChange={(softness) => updateFocus({ softness })}
                      />
                      <SliderField
                        label={t("背景压暗")}
                        min={0}
                        max={0.85}
                        step={0.01}
                        format="percent"
                        displayScale={100}
                        value={focusEffect.dimming}
                        defaultValue={0.18}
                        onChange={(dimming) => updateFocus({ dimming })}
                      />
                      {focusEffect.shape !== "radial" && (
                        <SliderField
                          label={t("角度")}
                          min={-180}
                          max={180}
                          step={1}
                          format="deg"
                          value={focusEffect.angle}
                          defaultValue={0}
                          onChange={(angle) => updateFocus({ angle })}
                        />
                      )}
                    </>
                  )}
                </InspectorSection>

                <div className="insp-panel-footer-action">
                  <InspectorButton
                    fullWidth
                    size="sm"
                    variant="danger"
                    icon={Trash2}
                    onClick={onDeleteSelectedZooms}
                  >
                    {t("删除聚焦片段")}
                  </InspectorButton>
                </div>
              </>
            ) : (
              <div style={{ padding: 12 }}>
                <EmptyState
                  icon={Focus}
                  title={t("选择一个镜头聚焦片段")}
                  description={t(
                    "点击上方「自动聚焦」一键生成镜头聚焦，或在时间轴中选择聚焦片段调整参数。",
                  )}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
