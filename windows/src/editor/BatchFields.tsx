import { TitleAppearance } from "./panels/OverlayPanel";
import { FAMILIES } from "../graphicStyle";
import { getStylePack, resolveTitleCardContent } from "../packaging";
import { copyEffects, pasteEffectAttributes } from "../effectClipboard";
import { ColorField, CurveField, ELEMENT_CURVE_PRESETS, SelectField, SegmentedField } from "../ui/inspector";
import type { VisualOverlay } from "../visualOverlays";
import { SCREEN_3D_PRESETS, CAMERA_MOTION_PRESETS, REDACTION_PRESETS } from "../EffectInspector";
import { DEFAULT_FOCUS_EFFECT, FOCUS_MOTION_PRESETS } from "./panels/MotionPanel";
import { PresetGrid } from "../ui/inspector";
import type { Project } from "../model";
import type { EffectSelection } from "../effectSelection";
import { inspectorClipPlacement } from "../CanvasInspector";
import { placementAroundCrop } from "../projectSources";
import { NumberField, InspectorSection } from "../ui/inspector";
import { t } from "../i18n";
import { RotateCcw } from "lucide-react";

type Change = (p: Project) => void;
type Field = {
  name: string;
  min: number;
  max: number;
  initial: number;
  unit: string;
  read: (p: Project) => number[];
  write: (p: Project, value: number) => void;
};
type Numeric = { [key: string]: unknown };
const cropDefault = { x: 0, y: 0, width: 1, height: 1 };

export function batchFields(project: Project, clips: string[], effects: EffectSelection[]): Field[] {
  const fields: Field[] = [];
  const kind = effects[0]?.kind;
  if ((clips.length && effects.length) || effects.some((e) => e.kind !== kind)) return fields;
  const ids = new Set(clips.length ? clips : effects.map((e) => e.id));
  const segments = (p: Project) => p.segments.filter((s) => ids.has(s.id));
  const items = (p: Project) => (kind ? (p[kind] ?? []).filter((e) => ids.has(e.id)) : []);
  const targets = (p: Project): Numeric[] =>
    items(p).map((e) => (kind === "overlays" && "graphic" in e ? e.graphic : e)) as unknown as Numeric[];
  function numeric(
    key: string,
    name: string,
    initial: number,
    min: number,
    max: number,
    unit = "%",
    rows = targets,
  ) {
    const factor = unit === "%" ? 100 : 1;
    const read = (p: Project) => rows(p).map((e) => Number(e?.[key]) * factor);
    const values = read(project);
    if (values.length !== ids.size || !values.every(Number.isFinite)) return;
    fields.push({
      name,
      initial,
      min,
      max,
      unit,
      read,
      write(p, v) {
        for (const e of rows(p)) e[key] = v / factor;
      },
    });
  }
  if (clips.length) {
    const placement = (
      key: "scale" | "rotation" | "offsetX" | "offsetY" | "positionX" | "positionY",
      name: string,
      initial: number,
      min: number,
      max: number,
    ) => {
      const factor = key === "rotation" ? 1 : 100;
      fields.push({
        name,
        initial,
        min,
        max,
        unit: factor === 1 ? "°" : "%",
        read: (p) => segments(p).map((s) => (inspectorClipPlacement(s)[key] ?? 0) * factor),
        write(p, v) {
          for (const s of segments(p))
            s.placement = placementAroundCrop(p, s, { ...inspectorClipPlacement(s), [key]: v / factor });
        },
      });
    };
    placement("scale", t("缩放"), 100, 1, 1000);
    placement("rotation", t("旋转"), 0, -36000, 36000);
    placement("positionX", t("水平位置"), 50, 0, 100);
    placement("positionY", t("垂直位置"), 50, 0, 100);
    placement("offsetX", t("水平偏移"), 0, -200, 200);
    placement("offsetY", t("垂直偏移"), 0, -200, 200);
  }
  if (clips.length || kind === "stickers") {
    const media = (p: Project) =>
      clips.length ? segments(p) : (p.stickers ?? []).filter((s) => ids.has(s.id));
    for (const [side, name] of [
      ["left", t("左侧裁剪")],
      ["right", t("右侧裁剪")],
      ["top", t("顶部裁剪")],
      ["bottom", t("底部裁剪")],
    ] as const) {
      const axis = side === "left" || side === "right" ? "x" : "y",
        size = axis === "x" ? "width" : "height",
        near = side === "left" || side === "top";
      const read = (p: Project) =>
        media(p).map((s) => {
          const c = s.crop ?? cropDefault;
          return (near ? c[axis] : 1 - c[axis] - c[size]) * 100;
        });
      const max = Math.min(
        ...media(project).map((s) => {
          const c = s.crop ?? cropDefault;
          return 100 * ((near ? c[axis] + c[size] : 1 - c[axis]) - 0.01);
        }),
      );
      fields.push({
        name,
        initial: 0,
        min: 0,
        max: Math.max(0, max),
        unit: "%",
        read,
        write(p, v) {
          for (const s of media(p)) {
            const c = { ...(s.crop ?? cropDefault) };
            if (near) {
              c[size] += c[axis] - v / 100;
              c[axis] = v / 100;
            } else c[size] = 1 - c[axis] - v / 100;
            s.crop = c;
          }
        },
      });
    }
  }
  if (kind === "music") numeric("volume", t("音量"), 100, 0, 200);
  if (kind === "stickers" || kind === "cameraMotions" || kind === "overlays")
    numeric("opacity", t("不透明度"), 100, 0, 100);
  if (kind === "stickers" || kind === "overlays") numeric("rotation", t("旋转"), 0, -180, 180, "°");
  if (kind === "stickers") numeric("width", t("宽度"), 30, 1, 500);
  if (kind === "cameraMotions") numeric("size", t("大小"), 25, 1, 100);
  if (kind === "redactions") numeric("intensity", t("强度"), 50, 0, 100);
  if (kind === "overlays") {
    const rows = (p: Project) => items(p) as unknown as Numeric[];
    numeric("scale", t("缩放"), 100, 25, 300);
    numeric("x", t("水平位置"), 50, 0, 100, "%", rows);
    numeric("y", t("垂直位置"), 50, 0, 100, "%", rows);
    numeric("duration", t("持续时长"), 3, 0.3, 30, "s", rows);
    numeric("enterDuration", t("进入时长"), 0.35, 0, 2, "s", rows);
    numeric("exitDuration", t("退出时长"), 0.25, 0, 2, "s", rows);
  }
  if (kind === "zooms" || kind === "screenMotions")
    numeric(
      "scale",
      t("缩放"),
      kind === "zooms" ? 150 : 100,
      kind === "zooms" ? 100 : 5,
      kind === "zooms" ? 800 : 400,
    );
  if (kind && ["zooms", "screenMotions", "cameraMotions", "stickers", "redactions"].includes(kind)) {
    numeric("x", t("水平位置"), 50, 0, 100);
    numeric("y", t("垂直位置"), 50, 0, 100);
  }
  if (kind === "screenMotions")
    for (const axis of ["X", "Y", "Z"]) numeric("rotation" + axis, t("旋转") + " " + axis, 0, -90, 90, "°");
  if (kind === "music") {
    numeric("fadeIn", t("淡入"), 0, 0, Math.min(10, ...items(project).map((x) => x.duration)), "s");
    numeric("fadeOut", t("淡出"), 0, 0, Math.min(10, ...items(project).map((x) => x.duration)), "s");
  }
  return fields;
}

export function BatchFields({
  project,
  clips,
  effects,
  edit,
  live,
  cancel,
}: {
  project: Project;
  clips: string[];
  effects: EffectSelection[];
  edit: (fn: Change) => void;
  live: (fn: Change, commit: boolean) => void;
  cancel: () => void;
}) {
  const fields = batchFields(project, clips, effects);
  if (!fields.length) return null;
  const count = clips.length + effects.length;
  const kind = effects[0]?.kind;
  const presets =
    kind === "zooms"
      ? FOCUS_MOTION_PRESETS
      : kind === "screenMotions"
        ? SCREEN_3D_PRESETS
        : kind === "cameraMotions"
          ? CAMERA_MOTION_PRESETS
          : kind === "redactions"
            ? REDACTION_PRESETS
            : [];
  const apply = (id: string) =>
    edit((p) => {
      const chosen = presets.find((x) => x.id === id);
      if (!chosen) return;
      for (const e of effects) {
        const item = p[e.kind]?.find((x) => x.id === e.id);
        if (!item) continue;
        if ("values" in chosen) Object.assign(item, chosen.values);
        else if ("withDepth" in chosen) {
          const z = p.zooms.find((x) => x.id === e.id);
          if (!z) continue;
          z.scale = chosen.scale;
          z.easing = chosen.easing;
          z.focusEffect = chosen.withDepth
            ? (z.focusEffect ?? structuredClone(DEFAULT_FOCUS_EFFECT))
            : undefined;
        } else Object.assign(item, { style: chosen.id });
      }
    });
  return (
    <>
      {kind === "overlays" && <OverlayBatch {...{ project, effects, edit, live, cancel }} />}
      {!!presets.length && (
        <InspectorSection title={t("快捷预设")} defaultOpen>
          <PresetGrid
            columns={2}
            items={presets.map((x) => ({ ...x, label: t(x.label), description: t(x.description) }))}
            onSelect={apply}
          />
        </InspectorSection>
      )}
      <InspectorSection title={t("共同属性")} defaultOpen>
        {fields.map((f) => {
          const values = f.read(project),
            value = values[0];
          const mixed = values.some((v) => Math.abs(v - value) > 1e-6);
          const reset = t("复位 {count} 项的{field}", { count, field: f.name });
          return (
            <div
              key={f.name}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(64px,1fr) minmax(80px,1.4fr) 26px",
                alignItems: "center",
                gap: 6,
                padding: "4px 0",
              }}
            >
              <span>{f.name}</span>
              <NumberField
                ariaLabel={f.name}
                mixed={mixed}
                value={value}
                unit={f.unit}
                min={f.min}
                max={f.max}
                decimals={2}
                step={f.unit === "s" ? 0.05 : 1}
                defaultValue={f.initial}
                onChange={(v) => live((p) => f.write(p, v), false)}
                onCommit={() => live(() => {}, true)}
                onCancel={cancel}
              />
              <button
                type="button"
                aria-label={reset}
                title={reset}
                disabled={!mixed && Math.abs(value - f.initial) < 1e-6}
                onClick={() => edit((p) => f.write(p, f.initial))}
              >
                <RotateCcw size={13} />
              </button>
            </div>
          );
        })}
      </InspectorSection>
    </>
  );
}

function OverlayBatch({
  project,
  effects,
  edit,
  live,
  cancel,
}: Omit<Parameters<typeof BatchFields>[0], "clips">) {
  const ids = new Set(effects.map((e) => e.id));
  const selected = (p: Project) => (p.overlays ?? []).filter((o) => ids.has(o.id));
  const items = selected(project);
  if (!items.length || items.length !== ids.size) return null;
  const common = (get: (item: VisualOverlay) => string) => {
    const first = get(items[0]);
    return items.every((item) => get(item) === first) ? first : "";
  };
  const update = (change: (item: VisualOverlay) => void, commit = true) =>
    live((p) => selected(p).forEach(change), commit);
  const color = (o: VisualOverlay) =>
    (o.accentColor || (o.packId && getStylePack(o.packId)?.palette.accent) || "#D8FF1F").toUpperCase();
  const curve = common((o) => JSON.stringify([o.curve, o.customCurve]));
  return (
    <>
      {(items.every((o) => o.kind === "titleCard") ||
        items.every((o) => o.kind === "callout" && o.graphic?.purpose === "chapter")) && (
        <>
          <InspectorSection title={t("复用标题样式")} defaultOpen>
            <SelectField
              label={t("样式来源")}
              value=""
              placeholder={t("选择一个标题应用到所选项")}
              options={items.map((o, i) => ({
                value: o.id,
                label:
                  i +
                  1 +
                  " · " +
                  (o.kind === "titleCard" ? resolveTitleCardContent(project, o).title : o.text),
              }))}
              onChange={(id) =>
                edit((p) => {
                  const source: EffectSelection = { kind: "overlays", id };
                  const result = pasteEffectAttributes(
                    p,
                    copyEffects(p, [source]),
                    effects.filter((e) => e.id !== id),
                  );
                  p.overlays = result.project.overlays;
                })
              }
            />
          </InspectorSection>
          {items.every((o) => o.kind === "titleCard") && (
            <TitleAppearance
              items={items}
              update={(patch) =>
                update((o) => {
                  if (o.kind === "titleCard") Object.assign(o, patch(o));
                })
              }
            />
          )}
        </>
      )}
      <InspectorSection title={t("外观与动画")} defaultOpen>
        {items.every((o) => o.kind === "callout" && o.graphic) && (
          <>
            <SelectField
              label={t("系列")}
              value={common((o) => (o.kind === "callout" ? o.graphic!.family : ""))}
              placeholder="—"
              options={Object.entries(FAMILIES).map(([value, f]) => ({ value, label: t(f.label) }))}
              onChange={(family) =>
                update((o) => {
                  if (o.kind !== "callout" || !o.graphic) return;
                  const next = family as keyof typeof FAMILIES;
                  if (o.accentColor === FAMILIES[o.graphic.family].color)
                    o.accentColor = FAMILIES[next].color;
                  o.graphic.family = next;
                })
              }
            />
            <SegmentedField
              label={t("底色")}
              value={common((o) => (o.kind === "callout" ? o.graphic!.surface : ""))}
              options={[
                { value: "contrast", label: t("默认") },
                { value: "dark", label: t("深色") },
                { value: "light", label: t("浅色") },
              ]}
              onChange={(v) =>
                update((o) => {
                  if (o.kind === "callout" && o.graphic) o.graphic.surface = v as typeof o.graphic.surface;
                })
              }
            />
            <SegmentedField
              label={t("动画")}
              value={common((o) => (o.kind === "callout" ? o.graphic!.motion : ""))}
              options={[
                { value: "still", label: t("静止") },
                { value: "gentle", label: t("轻柔") },
                { value: "lively", label: t("活泼") },
              ]}
              onChange={(v) =>
                update((o) => {
                  if (o.kind === "callout" && o.graphic) o.graphic.motion = v as typeof o.graphic.motion;
                })
              }
            />
          </>
        )}
        <ColorField
          label={t("强调色")}
          value={color(items[0])}
          mixed={!common(color)}
          onCancel={cancel}
          onChange={(accentColor) =>
            update((o) => {
              o.accentColor = accentColor;
            }, false)
          }
          onCommit={() => live(() => {}, true)}
        />
        {curve ? (
          <CurveField
            label={t("动画曲线")}
            presets={ELEMENT_CURVE_PRESETS}
            defaultEasing="swift"
            easing={items[0].curve}
            curve={items[0].customCurve}
            onChange={(curve, customCurve) => update((o) => Object.assign(o, { curve, customCurve }), false)}
            onCommit={() => live(() => {}, true)}
            onCancel={cancel}
          />
        ) : (
          <SelectField
            label={t("动画曲线")}
            value=""
            placeholder="—"
            options={ELEMENT_CURVE_PRESETS.map((v) => ({ value: v.id, label: t(v.label) }))}
            onChange={(curve) =>
              update((o) => {
                o.curve = curve as VisualOverlay["curve"];
                delete o.customCurve;
              })
            }
          />
        )}
      </InspectorSection>
    </>
  );
}
