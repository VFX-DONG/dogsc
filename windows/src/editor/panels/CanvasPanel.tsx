import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookmarkPlus,
  Clapperboard,
  Crop,
  Film,
  Frame,
  Image,
  Monitor,
  Palette,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
} from "lucide-react";
import { STAGE_THEME_PRESETS } from "../constants";
import {
  BACKGROUND_PATTERNS,
  DYNAMIC_BACKGROUNDS,
  backgroundPreview,
  patternHorizontalColumns,
  snapPatternScaleToHorizontalGrid,
} from "../../backgroundPreview";
import EffectInspector from "../../EffectInspector";
import { frameDefaults, frameKind } from "../../frame";
import { t } from "../../i18n";
import { defaultCanvas, defaults as modelDefaults, isNative, type Project } from "../../model";
import {
  FORMAT_PRESETS,
  FPS_OPTIONS,
  formatRatioLabel,
  loadCustomPresets,
  matchPreset,
  normalizeFormat,
  projectFormat,
  saveCustomPresets,
  setProjectFormat,
  type FormatPreset,
} from "../../projectFormat";
import { projectSources } from "../../projectSources";
import WallpaperLibrary from "../../WallpaperLibrary";
import {
  ChoiceGrid,
  ColorField,
  HintText,
  InspectorButton,
  InspectorHeader,
  InspectorSection,
  SegmentedField,
  SelectField,
  SliderField,
  TextField,
  useInspectorScroll,
  Vec2Field,
} from "../../ui/inspector";

const SOLID_SWATCHES = [
  { value: "transparent", label: "透明", transparentPattern: true },
  { value: "#1f2428", label: "炭黑", fill: "#1f2428" },
  { value: "#344e63", label: "深蓝", fill: "#344e63" },
  { value: "#e8edea", label: "雾灰", fill: "#e8edea" },
  { value: "#f8f8f6", label: "暖白", fill: "#f8f8f6" },
  { value: "#a6c4e5", label: "晴蓝", fill: "#a6c4e5" },
  { value: "#bdd2bd", label: "青苔", fill: "#bdd2bd" },
  { value: "#e9d5ba", label: "暖沙", fill: "#e9d5ba" },
] as const;

const GRADIENT_SWATCHES = [
  {
    value: "linear-gradient(135deg, #cad7df, #eeddd1)",
    label: "晨雾",
    fill: "linear-gradient(135deg, #cad7df, #eeddd1)",
  },
  {
    value: "linear-gradient(135deg, #364858, #98b8ae)",
    label: "松青",
    fill: "linear-gradient(135deg, #364858, #98b8ae)",
  },
  {
    value: "linear-gradient(135deg, #d7cdf1, #ebd4c9)",
    label: "暮紫",
    fill: "linear-gradient(135deg, #d7cdf1, #ebd4c9)",
  },
  {
    value: "linear-gradient(135deg, #8fc5ae, #e1d9b7)",
    label: "浅柠",
    fill: "linear-gradient(135deg, #8fc5ae, #e1d9b7)",
  },
] as const;

const FRAME_STYLES = [
  { id: "none", name: "无边框" },
  { id: "windowLight", name: "浅色窗口" },
  { id: "windowDark", name: "深色窗口" },
  { id: "browserLight", name: "浅色浏览器" },
  { id: "browserDark", name: "深色浏览器" },
  { id: "devicePhone", name: "手机" },
  { id: "deviceTablet", name: "平板" },
] as const;

export interface CanvasPanelProps {
  project: Project | null;
  edit: (fn: (p: Project) => void) => void;
  editLive?: (fn: (p: Project) => void, commit: boolean) => void;
  selectedSegmentId?: string;
  matchSourceId?: string | null;
  matchStickerId?: string | null;
  sourceId: string | null;
  getTime: () => number;
  onError: (error: unknown) => void;
  onOpenRecorder: () => void;
  onApplyPreset?: (name: string) => void;
  defaultOpenIntro?: boolean;
}

export function CanvasPanel({
  project,
  edit,
  editLive,
  selectedSegmentId,
  matchSourceId,
  matchStickerId,
  sourceId,
  getTime,
  onError,
  onOpenRecorder,
  onApplyPreset,
  defaultOpenIntro = false,
}: CanvasPanelProps) {
  const format = project ? projectFormat(project) : null;
  const [customPresets, setCustomPresets] = useState<FormatPreset[]>(() =>
    loadCustomPresets(),
  );
  const [namingPreset, setNamingPreset] = useState<string | null>(null);
  const presets = useMemo(
    () => [...FORMAT_PRESETS, ...customPresets],
    [customPresets],
  );
  const matchedPreset = format ? matchPreset(format, presets) : undefined;

  const clip = project?.segments.find((s) => s.id === selectedSegmentId);
  const sticker = project?.stickers?.find((s) => s.id === matchStickerId);
  const matchCandidate = project
    ? matchSourceId
      ? [...projectSources(project), ...(project.mediaAssets || [])].find(
          (s) => s.id === matchSourceId,
        )
      : sticker
        ? sticker.mediaSourceId ? project.sources?.find(s=>s.id===sticker.mediaSourceId) : project.mediaAssets?.find((a) => a.sourcePath === sticker.sourcePath)
        : clip
          ? projectSources(project).find(
              (s) => s.id === (clip.sourceId || project.id),
            )
          : null
    : null;

  const applyFormat = (patch: Parameters<typeof setProjectFormat>[1]) =>
    edit((p) => setProjectFormat(p, patch));

  const savePreset = () => {
    const name = namingPreset?.trim();
    setNamingPreset(null);
    if (!format || !name) return;
    const next = [
      ...customPresets.filter((item) => item.name !== name),
      {
        ...format,
        id: `custom-${Date.now()}`,
        name,
        group: "自定义预设",
        custom: true,
      },
    ];
    setCustomPresets(next);
    saveCustomPresets(next);
  };

  const removePreset = (preset: FormatPreset) => {
    const next = customPresets.filter((item) => item.id !== preset.id);
    setCustomPresets(next);
    saveCustomPresets(next);
  };

  const c = project?.canvas;
  const update = (key: string, value: unknown) =>
    edit((p) => {
      p.canvas = { ...p.canvas, [key]: value };
    });
  const live = (key: string, value: unknown, commit: boolean) =>
    (editLive ? (fn: (p: Project) => void) => editLive(fn, commit) : edit)(
      (p) => {
        p.canvas = { ...p.canvas, [key]: value };
      },
    );

  const crop = c?.crop || { x: 0, y: 0, width: 1, height: 1 };
  const frameStyle = c?.frameStyle || "none";
  const kind = frameKind(frameStyle);
  const styleDefaults = frameDefaults(frameStyle);
  const usesPattern = !!c?.background?.match(/^(pattern|dynamic):/);
  const usesMedia = !!c?.background?.match(/^(image|video):/);

  const applyFrameStyle = (style: string) =>
    edit((p) => {
      const d = frameDefaults(style);
      p.canvas = {
        ...p.canvas,
        frameStyle: style,
        frameScale: d.frameScale,
        toolbarScale: d.toolbarScale,
        frameOuterRadius: d.outerRadius,
        frameContentRadius: d.contentRadius,
        cornerRadius: d.contentRadius,
        borderWidth: 0,
        shadow: d.shadowStrength * 80,
      };
    });

  async function importImageBg() {
    if (!isNative()) {
      onError(t("图片背景导入需要 Windows 桌面应用"));
      return;
    }
    try {
      const path = await open({
        multiple: false,
        filters: [
          { name: t("背景图片"), extensions: ["png", "jpg", "jpeg", "webp"] },
        ],
      });
      if (path) {
        update(
          "background",
          `image:${await invoke<string>("import_asset", { path })}`,
        );
      }
    } catch (e) {
      onError(e);
    }
  }

  async function importVideoBg() {
    if (!isNative()) {
      onError(t("视频背景导入需要 Windows 桌面应用"));
      return;
    }
    try {
      const path = await open({
        multiple: false,
        filters: [
          {
            name: t("背景视频"),
            extensions: ["mp4", "mov", "m4v", "webm", "mkv"],
          },
        ],
      });
      if (path) {
        update(
          "background",
          `video:${await invoke<string>("import_asset", { path })}`,
        );
      }
    } catch (e) {
      onError(e);
    }
  }

  const presetOptions = useMemo(() => {
    const base = presets.map((preset) => ({
      value: preset.id,
      group: t(preset.group),
      label: t(preset.name),
      detail: `${preset.width}×${preset.height}${preset.custom ? ` · ${preset.fps}fps` : ""}`,
    }));
    if (!matchedPreset) {
      base.push({
        value: "custom",
        group: t("自定义"),
        label: t("自定义"),
        detail: format ? `${format.width}×${format.height}` : "",
      });
    }
    return base;
  }, [presets, matchedPreset, format]);

  const fpsOptions = useMemo(
    () =>
      [...new Set([...FPS_OPTIONS, format?.fps ?? 30])]
        .sort((a, b) => a - b)
        .map((fps) => ({ value: String(fps), label: `${fps} fps` })),
    [format?.fps],
  );

  const appearanceModified =
    (c?.padding || 0) !== 0 ||
    (c?.cornerRadius || 0) !== 0 ||
    (c?.borderWidth || 0) !== 0 ||
    (c?.shadow || 0) !== 0;

  const cropModified =
    crop.x !== 0 || crop.y !== 0 || crop.width !== 1 || crop.height !== 1;

  const scroll = useInspectorScroll("canvas");
  const introEnabled = !!project?.intro?.enabled;
  const canvasModified =
    appearanceModified ||
    cropModified ||
    frameStyle !== "none" ||
    (!!c?.background && c.background !== defaultCanvas().background);
  const patternCols =
    usesPattern && format
      ? patternHorizontalColumns(
          c?.patternScale ?? 1,
          c?.background,
          format.width,
          format.height,
        )
      : null;

  const activeThemeId = useMemo(() => {
    if (!c) return null;
    return (
      STAGE_THEME_PRESETS.find(
        (preset) =>
          preset.canvas.background === c.background &&
          preset.canvas.frameStyle === (c.frameStyle ?? "none") &&
          preset.canvas.padding === (c.padding ?? 0),
      )?.id ?? null
    );
  }, [c]);

  const [bgTab, setBgTab] = useState<"solid" | "gradient" | "wallpaper" | "video">(() => {
    const bg = project?.canvas.background || "";
    if (bg.startsWith("video:")) return "video";
    if (bg.startsWith("image:") || bg.startsWith("wallpaper:")) return "wallpaper";
    if (bg.startsWith("linear-gradient") || bg.startsWith("pattern:") || bg.startsWith("dynamic:")) return "gradient";
    return "solid";
  });

  const applyStageTheme = (id: string) => {
    if (id === "__saved__") {
      onApplyPreset?.("saved");
      return;
    }
    if (onApplyPreset) {
      onApplyPreset(id);
      return;
    }
    const found = STAGE_THEME_PRESETS.find((item) => item.id === id);
    if (!found) return;
    edit((p) => {
      p.canvas = {
        ...p.canvas,
        ...found.canvas,
      };
    });
  };

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        title={t("舞台")}
        scope="project"
        modified={!!project && canvasModified}
        resetTitle={t("恢复舞台默认设置")}
        onReset={
          project
            ? () =>
                edit((p) => {
                  p.canvas = defaultCanvas();
                })
            : undefined
        }
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        {/* 0. Compact Single-Row Stage Preset Bar */}
        <div className="stage-preset-bar">
          <SelectField
            label={t("画布预设")}
            value={activeThemeId || ""}
            disabled={!project}
            placeholder={t("自定义舞台")}
            onChange={applyStageTheme}
            options={[
              ...STAGE_THEME_PRESETS.map((preset) => ({
                value: preset.id,
                label: t(preset.name),
                detail: t(preset.description),
              })),
              ...(onApplyPreset ? [{ value: "__saved__", label: t("应用我的预设") }] : []),
            ]}
          />
          {onApplyPreset && (
            <button
              type="button"
              className="stage-preset-icon"
              disabled={!project}
              title={t("保存当前舞台预设")}
              aria-label={t("保存当前舞台预设")}
              onClick={() => onApplyPreset("save")}
            >
              <Save size={13} />
            </button>
          )}
          <button
            type="button"
            className="stage-preset-icon"
            disabled={!project || !canvasModified}
            title={t("恢复舞台默认设置")}
            aria-label={t("恢复舞台默认设置")}
            onClick={() =>
              edit((p) => {
                p.canvas = defaultCanvas();
              })
            }
          >
            <RotateCcw size={13} />
          </button>
        </div>

        {/* 1. Project Format */}
        <InspectorSection
          title={t("项目规格")}
          icon={Monitor}
          badge={
            format ? `${formatRatioLabel(format)} · ${format.fps}fps` : undefined
          }
          defaultOpen={false}
        >
          {matchCandidate?.width && matchCandidate?.height && (
            <InspectorButton
              fullWidth
              size="sm"
              variant="secondary"
              disabled={!project}
              onClick={() =>
                applyFormat({
                  width: matchCandidate.width,
                  height: matchCandidate.height,
                })
              }
            >
              {t("匹配所选")} · {matchCandidate.width}×{matchCandidate.height}
            </InspectorButton>
          )}
          <div className="insp-inline-pair">
            <SelectField
              value={matchedPreset ? matchedPreset.id : "custom"}
              disabled={!project}
              options={presetOptions}
              onChange={(id) => {
                const target = presets.find((item) => item.id === id);
                if (target) {
                  applyFormat({
                    width: target.width,
                    height: target.height,
                    ...(target.custom ? { fps: target.fps } : {}),
                  });
                }
              }}
            />
            <InspectorButton
              size="sm"
              variant="secondary"
              icon={BookmarkPlus}
              disabled={!project || !format}
              title={t("保存为预设")}
              onClick={() =>
                format &&
                setNamingPreset(`${format.width}×${format.height} ${format.fps}fps`)
              }
            />
            {matchedPreset?.custom && (
              <InspectorButton
                size="sm"
                variant="danger"
                icon={Trash2}
                title={t("删除预设")}
                onClick={() => removePreset(matchedPreset)}
              />
            )}
          </div>
          {namingPreset !== null && (
            <div className="insp-inline-pair">
              <TextField
                value={namingPreset}
                placeholder={t("预设名称")}
                maxLength={40}
                onChange={setNamingPreset}
                onCommit={() => savePreset()}
              />
              <InspectorButton
                size="sm"
                variant="primary"
                disabled={!namingPreset.trim()}
                onClick={savePreset}
              >
                {t("保存")}
              </InspectorButton>
            </div>
          )}
          <Vec2Field
            label={t("分辨率")}
            prefixX="W"
            prefixY="H"
            format="int"
            step={2}
            min={16}
            max={8192}
            value={{ x: format?.width ?? 1920, y: format?.height ?? 1080 }}
            defaultValue={{ x: 2560, y: 1440 }}
            lockable
            disabled={!project}
            onChange={(next) => {
              const norm = normalizeFormat({
                width: next.x,
                height: next.y,
                fps: format?.fps,
              });
              if (norm) applyFormat({ width: norm.width, height: norm.height });
            }}
          />
          <SelectField
            label={t("帧率")}
            value={String(format?.fps ?? 30)}
            disabled={!project}
            options={fpsOptions}
            onChange={(v) => applyFormat({ fps: Number(v) })}
          />
        </InspectorSection>

        {/* 2. Background — Clean 4-Tab Switcher (Solid / Gradient / Wallpaper / Video) */}
        <InspectorSection
          title={t("背景")}
          icon={Palette}
          modified={!!c?.background && c.background !== defaultCanvas().background}
          onReset={() => update("background", defaultCanvas().background)}
          defaultOpen
        >
          <SegmentedField
            value={bgTab}
            disabled={!project}
            onChange={(v) => setBgTab(v as typeof bgTab)}
            options={[
              { value: "solid", label: t("纯色") },
              { value: "gradient", label: t("渐变") },
              { value: "wallpaper", label: t("壁纸") },
              { value: "video", label: t("视频") },
            ]}
          />

          {bgTab === "solid" && (
            <>
              <div className="stage-dot-row" role="group" aria-label={t("纯色背景")}>
                {SOLID_SWATCHES.map((item) => {
                  const active = c?.background === item.value;
                  const isTrans = "transparentPattern" in item && item.transparentPattern;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      disabled={!project}
                      title={t(item.label)}
                      aria-label={t(item.label)}
                      aria-pressed={active}
                      className={`stage-dot ${active ? "is-active" : ""} ${isTrans ? "is-transparent" : ""}`}
                      style={!isTrans && "fill" in item ? { background: item.fill } : undefined}
                      onClick={() => update("background", item.value)}
                    />
                  );
                })}
              </div>
              <ColorField
                label={t("自定义颜色")}
                disabled={!project}
                value={c?.background?.startsWith("#") ? c.background : "#e8edea"}
                defaultValue="#e8edea"
                onChange={(value) => live("background", value, false)}
                onCommit={(value) => live("background", value, true)}
              />
            </>
          )}

          {bgTab === "gradient" && (
            <>
              <div className="stage-grad-row" role="group" aria-label={t("渐变背景")}>
                {GRADIENT_SWATCHES.map((item) => {
                  const active = c?.background === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      disabled={!project}
                      title={t(item.label)}
                      aria-pressed={active}
                      className={`stage-grad-pill ${active ? "is-active" : ""}`}
                      style={{ background: item.fill }}
                      onClick={() => update("background", item.value)}
                    >
                      <span>{t(item.label)}</span>
                    </button>
                  );
                })}
              </div>
              {[
                { title: "图案背景", prefix: "pattern", items: BACKGROUND_PATTERNS },
                { title: "动态背景", prefix: "dynamic", items: DYNAMIC_BACKGROUNDS },
              ].map((group) => (
                <ChoiceGrid
                  key={group.prefix}
                  label={t(group.title)}
                  variant="swatch"
                  columns={4}
                  value={c?.background || ""}
                  disabled={!project}
                  onChange={(v) => update("background", v)}
                  items={group.items.map((item) => {
                    const value = `${group.prefix}:${item.id}`;
                    return {
                      value,
                      label: t(item.name),
                      fill: String(backgroundPreview(value) ?? ""),
                    };
                  })}
                />
              ))}
              {usesPattern && (
                <>
                  <SliderField
                    label={t("图案大小")}
                    min={0.5}
                    max={5}
                    step={0.05}
                    format="float"
                    unit="×"
                    value={c?.patternScale ?? 1}
                    defaultValue={1}
                    disabled={!project}
                    hint={
                      patternCols !== null
                        ? t("默认对齐左右整数格（当前约 {cols} 格）；按住 Shift 拖动或键入小数可自由调节", {
                            cols: Number(patternCols.toFixed(1)),
                          })
                        : undefined
                    }
                    onSnap={(raw, precision) => {
                      if (precision === "fine" || !format) return raw;
                      return snapPatternScaleToHorizontalGrid(
                        raw,
                        c?.background,
                        format.width,
                        format.height,
                        0.5,
                        5,
                      );
                    }}
                    onChange={(v) => live("patternScale", v, false)}
                    onCommit={(v) => live("patternScale", v, true)}
                  />
                  <SliderField
                    label={t("图案不透明度")}
                    min={0}
                    max={1}
                    step={0.01}
                    format="percent"
                    displayScale={100}
                    value={c?.patternOpacity ?? 1}
                    defaultValue={1}
                    disabled={!project}
                    onChange={(v) => live("patternOpacity", v, false)}
                    onCommit={(v) => live("patternOpacity", v, true)}
                  />
                </>
              )}
            </>
          )}

          {bgTab === "wallpaper" && (
            <>
              <InspectorButton
                fullWidth
                size="sm"
                variant="secondary"
                icon={Image}
                disabled={!project}
                onClick={importImageBg}
              >
                {t("导入自定义图片背景")}
              </InspectorButton>
              {usesMedia && (
                <SliderField
                  label={t("背景模糊")}
                  min={0}
                  max={80}
                  step={1}
                  format="px"
                  value={c?.backgroundBlur || 0}
                  defaultValue={0}
                  disabled={!project}
                  onChange={(v) => live("backgroundBlur", v, false)}
                  onCommit={(v) => live("backgroundBlur", v, true)}
                />
              )}
              <WallpaperLibrary
                native={isNative()}
                background={c?.background || ""}
                disabled={!project}
                onSelect={(value) => update("background", value)}
                onError={onError}
              />
            </>
          )}

          {bgTab === "video" && (
            <>
              <InspectorButton
                fullWidth
                size="sm"
                variant="secondary"
                icon={Film}
                disabled={!project}
                onClick={importVideoBg}
              >
                {t("导入视频背景")}
              </InspectorButton>
              {usesMedia && (
                <SliderField
                  label={t("背景模糊")}
                  min={0}
                  max={80}
                  step={1}
                  format="px"
                  value={c?.backgroundBlur || 0}
                  defaultValue={0}
                  disabled={!project}
                  onChange={(v) => live("backgroundBlur", v, false)}
                  onCommit={(v) => live("backgroundBlur", v, true)}
                />
              )}
            </>
          )}
        </InspectorSection>

        {/* 3. Padding, Corner Radius, Border & Shadow */}
        <InspectorSection
          title={t("留白与样式")}
          icon={Sliders}
          modified={appearanceModified}
          onReset={() =>
            edit((p) => {
              p.canvas = {
                ...p.canvas,
                padding: 0,
                cornerRadius: 0,
                borderWidth: 0,
                shadow: 0,
              };
            })
          }
          defaultOpen
        >
          <SliderField
            label={t("边距")}
            min={0}
            max={240}
            step={1}
            format="px"
            value={c?.padding || 0}
            defaultValue={0}
            disabled={!project}
            onChange={(v) => live("padding", v, false)}
            onCommit={(v) => live("padding", v, true)}
          />
          <SliderField
            label={t("内容圆角")}
            min={0}
            max={100}
            step={1}
            format="px"
            value={c?.cornerRadius || 0}
            defaultValue={0}
            disabled={!project}
            onChange={(v) => live("cornerRadius", v, false)}
            onCommit={(v) => live("cornerRadius", v, true)}
          />
          <SliderField
            label={t("外描边")}
            min={0}
            max={20}
            step={1}
            format="px"
            value={c?.borderWidth || 0}
            defaultValue={0}
            disabled={!project}
            onChange={(v) => live("borderWidth", v, false)}
            onCommit={(v) => live("borderWidth", v, true)}
          />
          {!!c?.borderWidth && (
            <ColorField
              label={t("描边颜色")}
              disabled={!project}
              value={c?.borderColor || "#ffffff"}
              defaultValue="#ffffff"
              onChange={(value) => live("borderColor", value, false)}
              onCommit={(value) => live("borderColor", value, true)}
            />
          )}
          <SliderField
            label={t("阴影")}
            min={0}
            max={80}
            step={1}
            format="px"
            value={c?.shadow || 0}
            defaultValue={0}
            disabled={!project}
            onChange={(v) => live("shadow", v, false)}
            onCommit={(v) => live("shadow", v, true)}
          />
        </InspectorSection>

        {/* 4. Frame & Mockup */}
        <InspectorSection
          title={t("外框与样机")}
          icon={Frame}
          badge={
            frameStyle === "none"
              ? undefined
              : t(FRAME_STYLES.find((f) => f.id === frameStyle)?.name || frameStyle)
          }
          modified={frameStyle !== "none"}
          onReset={() => applyFrameStyle("none")}
          defaultOpen={false}
        >
          <ChoiceGrid
            columns={3}
            value={frameStyle}
            disabled={!project}
            onChange={applyFrameStyle}
            items={FRAME_STYLES.map((f) => ({
              value: f.id,
              label: t(f.name),
              preview: (
                <span className={`mini-frame ${f.id}`}>
                  <i />
                  <i />
                  <i />
                </span>
              ),
            }))}
          />
          {kind && (
            <>
              <SliderField
                label={t("框体比例")}
                min={0.6}
                max={1.6}
                step={0.01}
                format="float"
                unit="×"
                value={c?.frameScale ?? 1}
                defaultValue={styleDefaults.frameScale}
                disabled={!project}
                onChange={(v) => live("frameScale", v, false)}
                onCommit={(v) => live("frameScale", v, true)}
              />
              {(kind === "window" || kind === "browser") && (
                <SliderField
                  label={t("顶栏高度")}
                  min={0.65}
                  max={1.6}
                  step={0.01}
                  format="float"
                  unit="×"
                  value={c?.toolbarScale ?? 1}
                  defaultValue={styleDefaults.toolbarScale}
                  disabled={!project}
                  onChange={(v) => live("toolbarScale", v, false)}
                  onCommit={(v) => live("toolbarScale", v, true)}
                />
              )}
              <SliderField
                label={t("框体外圆角")}
                min={0}
                max={160}
                step={1}
                format="px"
                value={c?.frameOuterRadius ?? styleDefaults.outerRadius}
                defaultValue={styleDefaults.outerRadius}
                disabled={!project}
                onChange={(v) => live("frameOuterRadius", v, false)}
                onCommit={(v) => live("frameOuterRadius", v, true)}
              />
              <SliderField
                label={t("内容圆角")}
                min={0}
                max={160}
                step={1}
                format="px"
                value={c?.frameContentRadius ?? styleDefaults.contentRadius}
                defaultValue={styleDefaults.contentRadius}
                disabled={!project}
                onChange={(v) => live("frameContentRadius", v, false)}
                onCommit={(v) => live("frameContentRadius", v, true)}
              />
              {kind === "window" && (
                <TextField
                  label={t("窗口标题")}
                  maxLength={120}
                  placeholder={t("可留空")}
                  value={c?.frameTitle ?? ""}
                  disabled={!project}
                  onChange={(v) => update("frameTitle", v)}
                />
              )}
              {kind === "browser" && (
                <TextField
                  label={t("网页地址")}
                  maxLength={240}
                  placeholder="example.com"
                  value={c?.frameAddress ?? ""}
                  disabled={!project}
                  onChange={(v) => update("frameAddress", v)}
                />
              )}
              <InspectorButton
                fullWidth
                size="sm"
                variant="secondary"
                disabled={!project}
                onClick={() => applyFrameStyle(frameStyle)}
              >
                {t("还原样式")}
              </InspectorButton>
            </>
          )}
          <HintText tone="muted">
            {t("样机包装保留原始素材比例。手机与平板样机建议搭配竖屏画面。")}
          </HintText>
        </InspectorSection>

        {/* 5. Global Canvas Crop */}
        <InspectorSection
          title={t("裁切素材")}
          icon={Crop}
          modified={cropModified}
          onReset={() => update("crop", { x: 0, y: 0, width: 1, height: 1 })}
          defaultOpen={false}
        >
          {(["x", "y", "width", "height"] as const).map((key, i) => (
            <SliderField
              key={key}
              label={t(["左侧", "顶部", "宽度", "高度"][i])}
              min={key === "width" || key === "height" ? 0.05 : 0}
              max={
                key === "x"
                  ? 1 - crop.width
                  : key === "y"
                    ? 1 - crop.height
                    : key === "width"
                      ? 1 - crop.x
                      : 1 - crop.y
              }
              step={0.01}
              format="percent"
              displayScale={100}
              value={crop[key]}
              defaultValue={key === "width" || key === "height" ? 1 : 0}
              disabled={!project}
              onChange={(v) => live("crop", { ...crop, [key]: v }, false)}
              onCommit={(v) => live("crop", { ...crop, [key]: v }, true)}
            />
          ))}
        </InspectorSection>

        {/* 6. Opening Intro (Project-level) */}
        <InspectorSection
          title={t("开场动效")}
          icon={Clapperboard}
          enabled={introEnabled}
          onEnabledChange={(next) =>
            edit((p) => {
              p.intro = { ...modelDefaults.intro, ...p.intro, enabled: next };
            })
          }
          defaultOpen={defaultOpenIntro || introEnabled}
        >
          <div className="insp-legacy-embed">
            <EffectInspector
              editLive={editLive}
              panel="intro"
              project={project}
              edit={edit}
              sourceId={sourceId}
              getTime={getTime}
              onError={onError}
              onOpenRecorder={onOpenRecorder}
            />
          </div>
        </InspectorSection>
      </div>
    </div>
  );
}
