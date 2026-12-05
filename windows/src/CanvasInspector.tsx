import { MediaCropControls } from "./ui/MediaCropControls";
import { SegmentedControl } from "./ui/primitives";
import FocusPicker from "./FocusPicker";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { defaultCanvas, isNative } from "./model";
import { t } from "./i18n";
import {
  Copy,
  Image,
  Monitor,
  Move,
  Scan,
  Check,
  Film,
} from "lucide-react";
import { Slider } from "./EffectInspector";
import { applyClipPlacementMode } from "./timelineSelection";
import { placementAroundCrop } from "./projectSources";
import WallpaperLibrary from "./WallpaperLibrary";
import ProjectFormatControl from "./ProjectFormatControl";
import ScreenGroupPanel from "./ScreenGroupPanel";
import { ColorField } from "./ui/ColorField";
import { BACKGROUND_PATTERNS, DYNAMIC_BACKGROUNDS, backgroundPreview } from "./backgroundPreview";
import { frameDefaults, frameKind } from "./frame";
import type {
  Project,
  Segment,
  SegmentPlacement as InspectorClipPlacement,
} from "./model";
export function inspectorClipPlacement(
  segment?: Segment,
): InspectorClipPlacement {
  return {
    mode: "fit",
    scale: 1,
    positionX: 0.5,
    positionY: 0.5,
    ...segment?.placement,
  };
}
export function updateSelectedClipPlacement(
  project: Project,
  ids: string[],
  patch: Partial<
    Pick<InspectorClipPlacement, "scale" | "positionX" | "positionY" | "offsetX" | "offsetY" | "rotation">
  >,
) {
  const selected = new Set(ids);
  for (const segment of project.segments) {
    if (!selected.has(segment.id)) continue;
    const placement = inspectorClipPlacement(segment);
    for (const key of ["scale", "positionX", "positionY", "offsetX", "offsetY", "rotation"] as const) {
      const value = patch[key];
      if (value === undefined || !Number.isFinite(value)) continue;
      placement[key] = Math.max(
        key === "scale" ? 0.01 : key === "rotation" ? -180 : key.startsWith("offset") ? -2 : 0,
        Math.min(key === "scale" ? 10 : key === "rotation" ? 180 : key.startsWith("offset") ? 2 : 1, value),
      );
    }
    segment.placement = placementAroundCrop(project, segment, placement);
  }
}
const colors = [
  "#e8edea",
  "#f8f8f6",
  "#1f2428",
  "#a6c4e5",
  "#bdd2bd",
  "#e9d5ba",
  "#d8c9e5",
  "#e6b9b9",
  "#344e63",
  "#e7ebf0",
  "#eec76d",
  "#c0c9db",
];
export default function CanvasInspector({
  project,
  edit,
  onPanel,
  onError,
  selectedSegmentId,
  selectedSegmentIds, matchSourceId, matchStickerId,
  editLive,
}: {
  project: Project | null;
  edit: (fn: (p: Project) => void) => void;
  editLive?: (fn: (p: Project) => void, commit: boolean) => void;
  onPanel: (panel: "sticker" | "redaction") => void;
  onError: (e: unknown) => void;
  selectedSegmentId?: string;
  selectedSegmentIds?: string[];
  matchSourceId?: string | null; matchStickerId?: string | null;
}) {
  const [tab, setTab] = useState("layout");
  const ids =
    selectedSegmentIds ?? (selectedSegmentId ? [selectedSegmentId] : []);
  const selectedSegments =
    project?.segments.filter((segment) => ids.includes(segment.id)) || [];
  const primary =
    selectedSegments.find((segment) => segment.id === selectedSegmentId) ||
    selectedSegments[0];
  const placement = inspectorClipPlacement(primary);
  const updatePlacement = (
    patch: Partial<
      Pick<InspectorClipPlacement, "scale" | "positionX" | "positionY" | "offsetX" | "offsetY" | "rotation">
    >,
  ) => {
    if (!project || !selectedSegments.length) return;
    const projectId = project.id,
      targetIds = selectedSegments.map((segment) => segment.id);
    edit((p) => {
      if (p.id === projectId) updateSelectedClipPlacement(p, targetIds, patch);
    });
  };
  const c = project?.canvas,
    update = (key: string, value: unknown) =>
      edit((p) => {
        p.canvas = { ...p.canvas, [key]: value };
      }),
    live = (key: string, value: unknown, commit: boolean) =>
      (editLive ? (fn: (p: Project) => void) => editLive(fn, commit) : edit)((p) => {
        p.canvas = { ...p.canvas, [key]: value };
      }),
    crop = c?.crop || { x: 0, y: 0, width: 1, height: 1 };
  // Choosing a frame style sets its macOS defaults (as 还原样式 does).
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
  const frameStyle = c?.frameStyle || "none",
    kind = frameKind(frameStyle),
    styleDefaults = frameDefaults(frameStyle);
  const usesPattern = !!c?.background?.match(/^(pattern|dynamic):/),
    usesMedia = !!c?.background?.match(/^(image|video):/);
  async function videoBackground() {
    if (!isNative()) {
      onError(t("视频背景导入需要 Windows 桌面应用"));
      return;
    }
    try {
      const path = await open({ multiple: false, filters: [{ name: t("背景视频"), extensions: ["mp4", "mov", "m4v", "webm", "mkv"] }] });
      if (path) update("background", `video:${await invoke<string>("import_asset", { path })}`);
    } catch (e) {
      onError(e);
    }
  }
  async function imageBackground() {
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
      if (path)
        update(
          "background",
          `image:${await invoke<string>("import_asset", { path })}`,
        );
    } catch (e) {
      onError(e);
    }
  }
  return (
    <>
      <ProjectFormatControl project={project} edit={edit} sourceId={matchSourceId} stickerId={matchStickerId} segmentId={selectedSegments.length === 1 ? primary?.id : undefined} />
      <SegmentedControl className="inspector-tabs" label={t("画面设置")} value={tab} onChange={setTab}
        options={[
          { value: "layout", label: t("布局") },
          { value: "background", label: t("背景") },
          { value: "frame", label: t("样机") },
        ]} />
      <div className="inspector-body">
        {tab === "background" ? (
          <>
            <button className={`button transparent-swatch ${c?.background === "transparent" ? "selected" : ""}`} disabled={!project} onClick={() => update("background", "transparent")}>{t("透明背景")}</button>
            <WallpaperLibrary native={isNative()} background={c?.background || ""} disabled={!project}
              onSelect={value => update("background", value)} onError={onError} />
            {usesMedia && (
              <Slider label={t("背景模糊")} min={0} max={80} step={1} unit="px" value={c?.backgroundBlur || 0} defaultValue={0}
                onChange={(v) => update("backgroundBlur", v)} />
            )}
            {[
              { title: "图案背景", prefix: "pattern", items: BACKGROUND_PATTERNS },
              { title: "动态背景", prefix: "dynamic", items: DYNAMIC_BACKGROUNDS },
            ].map((group) => (
              <div key={group.prefix}>
                <h3>{t(group.title)}</h3>
                <div className="swatches pattern-swatches">
                  {group.items.map((item) => {
                    const value = `${group.prefix}:${item.id}`;
                    return (
                      <button key={item.id} disabled={!project} style={{ background: backgroundPreview(value) }}
                        className={c?.background === value ? "selected" : ""} title={t(item.name)} aria-label={t(item.name)}
                        onClick={() => update("background", value)}>
                        {c?.background === value && <Check size={16} />}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {usesPattern && (
              <>
                <Slider label={t("图案大小")} min={0.5} max={5} step={0.05} unit="×" value={c?.patternScale ?? 1} defaultValue={1}
                  onChange={(v) => update("patternScale", v)} />
                <Slider label={t("图案不透明度")} min={0} max={100} step={1} unit="%" value={(c?.patternOpacity ?? 1) * 100} defaultValue={100}
                  onChange={(v) => update("patternOpacity", v / 100)} />
              </>
            )}
            <h3>{t("背景颜色")}</h3>
            <div className="swatches">
              {colors.map((color) => (
                <button
                  key={color}
                  style={{ background: color }}
                  className={c?.background === color ? "selected" : ""}
                  disabled={!project}
                  onClick={() => update("background", color)}
                  aria-label={t("背景 {color}", { color })}
                >
                  {c?.background === color && <Check size={16} />}
                </button>
              ))}
            </div>
            <label className="color-row">
              {t("自定义颜色")}
              <ColorField label={t("自定义颜色")} disabled={!project}
                value={c?.background?.startsWith("#") ? c.background : "#e8edea"}
                onLive={(value) => live("background", value, false)}
                onCommit={(value) => live("background", value, true)} />
            </label>
            <h3>{t("渐变")}</h3>
            <div className="swatches">
              {[
                ["#cad7df", "#eeddd1"],
                ["#364858", "#98b8ae"],
                ["#d7cdf1", "#ebd4c9"],
                ["#8fc5ae", "#e1d9b7"],
              ].map(([a, b]) => {
                const gradient = `linear-gradient(135deg, ${a}, ${b})`;
                return (
                  <button
                    key={a}
                    disabled={!project}
                    style={{ background: gradient }}
                    aria-label={t("渐变背景")}
                    onClick={() => update("background", gradient)}
                  />
                );
              })}
            </div>
            <button
              className="button full"
              style={{ marginTop: 20 }}
              disabled={!project}
              onClick={imageBackground}
            >
              <Image size={15} />
              {t("导入图片背景")}
            </button>
            <button className="button full" style={{ marginTop: 8 }} disabled={!project} onClick={videoBackground}>
              <Film size={15} />
              {t("导入视频背景")}
            </button>
            <p className="fine-print">{t("背景同步应用于预览与成片导出。")}</p>
          </>
        ) : tab === "frame" ? (
          <>
            <h3>{t("画面样机")}</h3>
            <div className="frame-presets">
              {[
                { id: "none", name: "无边框" },
                { id: "windowLight", name: "浅色窗口" },
                { id: "windowDark", name: "深色窗口" },
                { id: "browserLight", name: "浅色浏览器" },
                { id: "browserDark", name: "深色浏览器" },
                { id: "devicePhone", name: "手机" },
                { id: "deviceTablet", name: "平板" },
              ].map((f) => (
                <button
                  key={f.id}
                  disabled={!project}
                  className={
                    (c?.frameStyle || "none") === f.id ? "selected" : ""
                  }
                  onClick={() => applyFrameStyle(f.id)}
                >
                  <span className={`mini-frame ${f.id}`}>
                    <i />
                    <i />
                    <i />
                  </span>
                  <strong>{t(f.name)}</strong>
                </button>
              ))}
            </div>
            {kind && (
              <>
                <Slider label={t("框体比例")} min={0.6} max={1.6} step={0.01} unit="×" value={c?.frameScale ?? 1} defaultValue={styleDefaults.frameScale}
                  onChange={(v) => update("frameScale", v)} />
                {(kind === "window" || kind === "browser") && (
                  <Slider label={t("顶栏高度")} min={0.65} max={1.6} step={0.01} unit="×" value={c?.toolbarScale ?? 1} defaultValue={styleDefaults.toolbarScale}
                    onChange={(v) => update("toolbarScale", v)} />
                )}
                <Slider label={t("框体外圆角")} min={0} max={160} step={1} unit="px" value={c?.frameOuterRadius ?? styleDefaults.outerRadius} defaultValue={styleDefaults.outerRadius}
                  onChange={(v) => update("frameOuterRadius", v)} />
                <Slider label={t("内容圆角")} min={0} max={160} step={1} unit="px" value={c?.frameContentRadius ?? styleDefaults.contentRadius} defaultValue={styleDefaults.contentRadius}
                  onChange={(v) => update("frameContentRadius", v)} />
                {kind === "window" && (
                  <label className="text-row">
                    {t("窗口标题")}
                    <input type="text" maxLength={120} placeholder={t("可留空")} value={c?.frameTitle ?? ""}
                      onChange={(e) => update("frameTitle", e.target.value)} />
                  </label>
                )}
                {kind === "browser" && (
                  <label className="text-row">
                    {t("网页地址")}
                    <input type="text" maxLength={240} placeholder="example.com" value={c?.frameAddress ?? ""}
                      onChange={(e) => update("frameAddress", e.target.value)} />
                  </label>
                )}
                <button className="button full" style={{ marginTop: 12 }} disabled={!project} onClick={() => applyFrameStyle(frameStyle)}>
                  {t("还原样式")}
                </button>
              </>
            )}
            <p className="fine-print">
              {t("样机包装保留原始素材比例。手机与平板样机建议搭配竖屏画面。")}
            </p>
          </>
        ) : (
          <>
            <h3>{t("片段摆放")}</h3>
            <p className="inspector-scope">{primary ? t("仅影响所选片段。") : t("请先在时间轴选择需要调整的片段。")}</p>
            <fieldset
              disabled={!primary}
              style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
            >
              <div className="segmented placement-modes" role="radiogroup" aria-label={t("片段缩放方式")}>
                {([["fit", "适应"], ["fill", "填充"], ["original", "原始大小"]] as const).map(([mode, label]) => (
                  <button key={mode} type="button" role="radio" aria-checked={placement.mode === mode}
                    className={placement.mode === mode ? "selected" : ""}
                    onClick={() => {
                      if (!project) return;
                      const projectId = project.id, targetIds = selectedSegments.map((segment) => segment.id);
                      edit((p) => { if (p.id === projectId) applyClipPlacementMode(p, targetIds, mode); });
                    }}>
                    {t(label)}
                  </button>
                ))}
              </div>
              <div className="property-label">
                {t("素材位置")}
                <span>
                  <Move size={12} />
                  {primary
                    ? t("已选 {count} 个片段", { count: selectedSegments.length })
                    : t("未选择片段")}
                </span>
              </div>
              <FocusPicker className="compact" label={t("所选片段位置")} disabled={!primary}
                value={{ x: placement.positionX, y: placement.positionY }}
                onChange={point => updatePlacement({ positionX: point.x, positionY: point.y })} />
              <Slider
                label={t("素材缩放")}
                min={0.01}
                max={10}
                step={0.01}
                unit="×"
                value={placement.scale}
                defaultValue={1}
                onChange={(v) => updatePlacement({ scale: v })}
              />
              <Slider label={t("水平位移")} min={-200} max={200} step={0.01} unit="%" value={(placement.offsetX||0)*100} defaultValue={0} onChange={v=>updatePlacement({offsetX:v/100})}/>
              <Slider label={t("垂直位移")} min={-200} max={200} step={0.01} unit="%" value={(placement.offsetY||0)*100} defaultValue={0} onChange={v=>updatePlacement({offsetY:v/100})}/>
              <Slider label={t("素材旋转")} min={-180} max={180} step={0.01} unit="°" value={placement.rotation||0} defaultValue={0} onChange={v=>updatePlacement({rotation:v})}/>
              {primary && <MediaCropControls value={primary.crop} onChange={crop=>edit(p=>{for(const s of p.segments)if(selectedSegments.some(v=>v.id===s.id))s.crop={...crop};})}/>}
              <button className="button full" onClick={()=>edit(p=>{for(const s of p.segments)if(selectedSegments.some(v=>v.id===s.id)){s.placement={mode:'fit',scale:1,positionX:.5,positionY:.5,offsetX:0,offsetY:0,rotation:0};delete s.crop;}})}>{t("复位素材变换")}</button>
            </fieldset>
            <p className="fine-print">
              {primary
                ? `${placement.mode === "original" ? t("原始大小：素材像素 1:1，超出项目画布部分裁切。") : placement.mode === "fill" ? t("填充：按比例铺满项目画布，超出部分裁切。") : t("适应项目：按比例放入项目画布。")} ${selectedSegments.length > 1 ? t("数值显示主选片段，调整会应用到全部选中片段。") : t("仅影响所选片段。")}`
                : t("请先在时间轴选择需要调整的片段。")}
            </p>
            {project && primary && <ScreenGroupPanel project={project} segmentId={primary.id} edit={edit} />}
            <h3>{t("画面留白")}</h3>
            <p className="inspector-scope">{t("作用于整个项目")}</p>
            <Slider
              label={t("边距")}
              max={240}
              step={1}
              value={c?.padding || 0}
              defaultValue={0}
              onChange={(v) => update("padding", v)}
            />
            <details className="graphite-disclosure"><summary>{t("圆角、描边与阴影")}</summary>
            <Slider
              label={t("内容圆角")}
              max={100}
              step={1}
              value={c?.cornerRadius || 0}
              defaultValue={0}
              onChange={(v) => update("cornerRadius", v)}
            />
            <Slider
              label={t("外描边")}
              max={20}
              step={1}
              value={c?.borderWidth || 0}
              defaultValue={0}
              onChange={(v) => update("borderWidth", v)}
            />
            {!!c?.borderWidth && (
              <label className="color-row">
                {t("描边颜色")}
                <ColorField label={t("描边颜色")} value={c?.borderColor || "#ffffff"}
                  onLive={(value) => live("borderColor", value, false)}
                  onCommit={(value) => live("borderColor", value, true)} />
              </label>
            )}
            <Slider
              label={t("阴影")}
              max={80}
              step={1}
              value={c?.shadow || 0}
              defaultValue={0}
              onChange={(v) => update("shadow", v)}
            />
            </details>
            <details className="crop-details">
              <summary>{t("裁切素材")}</summary>
              {(["x", "y", "width", "height"] as const).map((key, i) => (
                <Slider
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
                  value={crop[key]}
                  defaultValue={key === "width" || key === "height" ? 1 : 0}
                  onChange={(v) => update("crop", { ...crop, [key]: v })}
                />
              ))}
              <button
                className="text-button"
                onClick={() =>
                  update("crop", { x: 0, y: 0, width: 1, height: 1 })
                }
              >
                {t("恢复完整画面")}
              </button>
            </details>
            <button
              className="text-button reset-layout"
              disabled={!project}
              onClick={() =>
                edit((p) => {
                  const { format, customAspectRatio, aspectRatio, background, backgroundBlur } = p.canvas;
                  p.canvas = { ...defaultCanvas(), format, customAspectRatio, aspectRatio, background, backgroundBlur };
                })
              }
            >
              {t("恢复默认布局")}
            </button>
          </>
        )}
        <details className="graphite-disclosure"><summary>{t("图层与效果 · 贴图 / 柔化")}</summary>
        <div className="layer-actions">
          <button className="button" onClick={() => onPanel("sticker")}>
            <Image size={14} />
            {t("贴图")}
          </button>
          <button className="button" onClick={() => onPanel("redaction")}>
            <Scan size={14} />
            {t("柔化")}
          </button>
        </div>
        </details>
        {!project && <p className="fine-print">{t("导入视频后即可调整画面。")}</p>}
      </div>
    </>
  );
}
