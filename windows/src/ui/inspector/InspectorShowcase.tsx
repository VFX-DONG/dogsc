import { useState } from "react";
import {
  Camera,
  Crop,
  Expand,
  Film,
  Focus,
  Frame,
  Grid,
  Layers,
  Magnet,
  Monitor,
  Moon,
  MousePointer2,
  Move,
  Palette,
  PictureInPicture2,
  Plus,
  RotateCcw,
  Scan,
  Scissors,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { t } from "../../i18n";
import type { BezierCurve, Easing } from "../../model";
import { CURVES } from "../../motion";
import {
  ChoiceGrid,
  ColorField,
  CurveField,
  EmptyState,
  HintText,
  InspectorButton,
  InspectorDivider,
  InspectorHeader,
  InspectorRail,
  InspectorRow,
  InspectorSection,
  NumberField,
  OptionList,
  PresetGrid,
  ScopeBadge,
  SegmentedField,
  SelectField,
  SliderField,
  TextAreaField,
  TextField,
  ToggleField,
  ToolbarButton,
  ToolbarMenu,
  ToolbarSelect,
  Vec2Field,
  type RailItem,
  type Vec2Value,
} from "./index";

type DemoTab = "selection" | "canvas" | "cursor" | "camera" | "sound";

const DEMO_RAIL_ITEMS: readonly RailItem<DemoTab>[] = [
  { id: "selection", label: "当前选中", icon: SlidersHorizontal, badge: "●" },
  { id: "canvas", label: "舞台", icon: Palette, dividerBefore: true },
  { id: "cursor", label: "光标", icon: MousePointer2 },
  { id: "camera", label: "摄像头", icon: Video },
  { id: "sound", label: "声音", icon: Volume2 },
];

const TAB_META: Record<
  DemoTab,
  { title: string; scope: "project" | "clip" | "effect" | "layer" }
> = {
  selection: { title: "当前选中", scope: "effect" },
  canvas: { title: "舞台", scope: "project" },
  cursor: { title: "光标", scope: "project" },
  camera: { title: "摄像头", scope: "layer" },
  sound: { title: "声音", scope: "project" },
};

export default function InspectorShowcase() {
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  const [panelWidth, setPanelWidth] = useState(300);
  const [disabled, setDisabled] = useState(false);
  const [activeTab, setActiveTab] = useState<DemoTab>("selection");
  const [logs, setLogs] = useState<string[]>([]);

  // Scalar states
  const [unitFloatVal, setUnitFloatVal] = useState(0.5);
  const [floatVal, setFloatVal] = useState(1.5);
  const [intVal, setIntVal] = useState(30);
  const [percentVal, setPercentVal] = useState(0.85);
  const [secondsVal, setSecondsVal] = useState(2.8402519);
  const [pxVal, setPxVal] = useState(16);
  const [degVal, setDegVal] = useState(0);

  // Preset & toolbar demo states
  const [stagePreset, setStagePreset] = useState("aurora");
  const [focusPreset, setFocusPreset] = useState("cinema");
  const [speedVal, setSpeedVal] = useState("1");
  const [qualityVal, setQualityVal] = useState("1");
  const [trimInDemo, setTrimInDemo] = useState(1.25);
  const [trimOutDemo, setTrimOutDemo] = useState(9.6);
  const [workRangeDemo, setWorkRangeDemo] = useState<boolean>(true);
  const [frameBoxDemo, setFrameBoxDemo] = useState<boolean>(true);

  // Curve states
  const [curveEasing, setCurveEasing] = useState<Easing>("cubic");
  const [bezierCurve, setBezierCurve] = useState<BezierCurve>(CURVES.cubic);

  // Color & text states
  const [borderColor, setBorderColor] = useState("#6ea2f5");
  const [presetTitle, setPresetTitle] = useState("1080p 演示预设");
  const [subtitleText, setSubtitleText] = useState("用细腻的运镜讲好每个细节");

  // Vec2 states
  const [resolution, setResolution] = useState<Vec2Value>({ x: 1920, y: 1080 });
  const [offset, setOffset] = useState<Vec2Value>({ x: 0, y: 0 });
  const [focus, setFocus] = useState<Vec2Value>({ x: 0.5, y: 0.5 });

  // Choice / toggle / section states
  const [fitMode, setFitMode] = useState<"fit" | "fill" | "original">("fit");
  const [preset, setPreset] = useState("1080p");
  const [easing, setEasing] = useState("smooth");
  const [frameStyle, setFrameStyle] = useState("none");
  const [bgStyle, setBgStyle] = useState("slate");
  const [focusEnabled, setFocusEnabled] = useState(true);
  const [shadowEnabled, setShadowEnabled] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [blurPx, setBlurPx] = useState(18);
  const [dimming, setDimming] = useState(0.35);

  const pushLog = (kind: "live" | "commit", message: string) => {
    const stamp = new Date().toLocaleTimeString("en-GB", { hour12: false });
    setLogs((prev) => [`[${stamp}] ${kind.toUpperCase()} · ${message}`, ...prev].slice(0, 12));
  };

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
  };

  const resetAll = () => {
    setUnitFloatVal(0.5);
    setFloatVal(1.5);
    setIntVal(30);
    setPercentVal(0.85);
    setSecondsVal(2.84);
    setPxVal(16);
    setDegVal(0);
    setCurveEasing("cubic");
    setBezierCurve(CURVES.cubic);
    setResolution({ x: 1920, y: 1080 });
    setOffset({ x: 0, y: 0 });
    setFocus({ x: 0.5, y: 0.5 });
    setFitMode("fit");
    setPreset("1080p");
    setEasing("smooth");
    setFrameStyle("none");
    setBgStyle("slate");
    setFocusEnabled(true);
    setShadowEnabled(true);
    setSnapEnabled(true);
    setBlurPx(18);
    setDimming(0.35);
    pushLog("commit", "reset all");
  };

  return (
    <div className="uikit-page">
      <header className="uikit-topbar">
        <div className="uikit-brand">
          <Sliders size={16} />
          <strong>{t("控件体系验收台")}</strong>
          <ScopeBadge scope="project" label="Radix + DCC Kit" />
        </div>
        <div className="uikit-controls">
          <label className="uikit-width-control">
            <span>{t("面板宽度")}</span>
            <input
              type="range"
              min={220}
              max={380}
              step={2}
              value={panelWidth}
              onChange={(e) => setPanelWidth(Number(e.target.value))}
            />
            <output>{panelWidth}px</output>
          </label>
          <InspectorButton
            size="sm"
            variant="secondary"
            active={disabled}
            onClick={() => setDisabled((v) => !v)}
          >
            {disabled ? t("禁用态：开") : t("禁用态：关")}
          </InspectorButton>
          <InspectorButton
            size="sm"
            variant="secondary"
            icon={RotateCcw}
            onClick={resetAll}
          >
            {t("重置全部")}
          </InspectorButton>
          <InspectorButton
            size="sm"
            variant="secondary"
            icon={theme === "dark" ? Sun : Moon}
            onClick={toggleTheme}
          >
            {theme === "dark" ? t("浅色") : t("深色")}
          </InspectorButton>
        </div>
      </header>

      <main className="uikit-main">
        <div className="uikit-gallery">
          {/* Card 0A: One-click PresetGrid (Stage Themes & Effect Presets) */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("一键预设卡片")}</strong>
              <span>PresetGrid · Stage &amp; Effect</span>
            </div>
            <div className="uikit-card-body">
              <PresetGrid
                columns={2}
                ariaLabel={t("舞台主题预设")}
                activeId={stagePreset}
                disabled={disabled}
                onSelect={(id) => {
                  setStagePreset(id);
                  pushLog("commit", `stagePreset=${id}`);
                }}
                items={[
                  {
                    id: "aurora",
                    label: t("极光窗口"),
                    description: t("渐变光晕 + 浅色窗口"),
                    swatch: "linear-gradient(135deg, #2d4c7c 0%, #5c4382 55%, #1d354c 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "dark",
                    label: t("深色工作台"),
                    description: t("炭灰舞台 + 深色窗口"),
                    swatch: "linear-gradient(135deg, #242a30 0%, #15191e 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "warm",
                    label: t("暖色演示"),
                    description: t("暖沙渐变 + 柔和投影"),
                    swatch: "linear-gradient(135deg, #eed9bd 0%, #d9b8af 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "clean",
                    label: t("纯净无框"),
                    description: t("零边距原生直出"),
                    swatch: "#13171d",
                  },
                ]}
              />
              <InspectorDivider />
              <PresetGrid
                columns={2}
                compact
                ariaLabel={t("镜头聚焦预设")}
                activeId={focusPreset}
                disabled={disabled}
                onSelect={(id) => {
                  setFocusPreset(id);
                  pushLog("commit", `focusPreset=${id}`);
                }}
                items={[
                  { id: "gentle", label: t("轻度特写"), description: t("1.5× 平缓推进"), badge: "1.5×" },
                  { id: "standard", label: t("标准聚焦"), description: t("2.0× 清晰突出"), badge: "2.0×" },
                  { id: "cinema", label: t("影院景深"), description: t("2.2× 聚焦 + 虚化"), badge: t("景深") },
                  { id: "macro", label: t("强力微距"), description: t("2.8× 细节放大"), badge: "2.8×" },
                ]}
              />
            </div>
          </article>

          {/* Card 0B: Timeline & Preview ToolbarControls */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("时间轴与预览工具条控件")}</strong>
              <span>ToolbarButton · ToolbarMenu · ToolbarSelect · I/O</span>
            </div>
            <div className="uikit-card-body">
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                <ToolbarButton
                  icon={Scissors}
                  title={t("分割片段 S")}
                  disabled={disabled}
                  onClick={() => pushLog("commit", "split")}
                />
                <ToolbarButton
                  icon={Trash2}
                  variant="danger"
                  title={t("删除 Delete")}
                  disabled={disabled}
                  onClick={() => pushLog("commit", "delete")}
                />
                <ToolbarButton
                  icon={Sparkles}
                  label={t("自动聚焦")}
                  variant="accent"
                  disabled={disabled}
                  onClick={() => pushLog("commit", "autoFocus")}
                />
                <ToolbarMenu
                  icon={Plus}
                  label={t("添加效果")}
                  variant="subtle"
                  disabled={disabled}
                  groups={[
                    {
                      label: t("镜头轨"),
                      items: [
                        { id: "zoom", label: t("镜头聚焦"), icon: Focus, accent: "#6ea2f5", onSelect: () => pushLog("commit", "add=zoom") },
                        { id: "3d", label: t("3D 运镜"), icon: Expand, accent: "#7a9df2", onSelect: () => pushLog("commit", "add=3d") },
                        { id: "cam", label: t("摄像头镜头"), icon: Camera, accent: "#59b5c7", onSelect: () => pushLog("commit", "add=camera") },
                      ],
                    },
                    {
                      label: t("遮罩与强调"),
                      items: [
                        { id: "blur", label: t("景深虚化"), icon: Focus, accent: "#c8964e", onSelect: () => pushLog("commit", "add=blur") },
                        { id: "spot", label: t("聚光灯"), icon: Sun, accent: "#e2b254", onSelect: () => pushLog("commit", "add=spotlight") },
                        { id: "mosaic", label: t("隐私马赛克"), icon: Grid, accent: "#b582d6", onSelect: () => pushLog("commit", "add=mosaic") },
                      ],
                    },
                  ]}
                />
                <ToolbarButton
                  icon={Magnet}
                  label={t("吸附")}
                  active={snapEnabled}
                  disabled={disabled}
                  onClick={() => {
                    setSnapEnabled((v) => !v);
                    pushLog("commit", `snap=${!snapEnabled}`);
                  }}
                />
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <ToolbarSelect
                  ariaLabel={t("片段播放速度")}
                  value={speedVal}
                  disabled={disabled}
                  onChange={(v) => {
                    setSpeedVal(v);
                    pushLog("commit", `rate=${v}x`);
                  }}
                  options={[
                    { value: "0.5", label: "0.5×" },
                    { value: "1", label: "1×" },
                    { value: "1.5", label: "1.5×" },
                    { value: "2", label: "2×" },
                  ]}
                />
                <div className="timeline-trim-field">
                  <NumberField
                    prefix="["
                    ariaLabel={t("片段剪辑入点（秒）")}
                    format="seconds"
                    min={0}
                    max={trimOutDemo - 0.1}
                    step={0.05}
                    decimals={2}
                    value={trimInDemo}
                    disabled={disabled}
                    onChange={setTrimInDemo}
                    onCommit={(v) => pushLog("commit", `clipIn=${v}s`)}
                  />
                </div>
                <div className="timeline-trim-field">
                  <NumberField
                    prefix="]"
                    ariaLabel={t("片段剪辑出点（秒）")}
                    format="seconds"
                    min={trimInDemo + 0.1}
                    max={30}
                    step={0.05}
                    decimals={2}
                    value={trimOutDemo}
                    disabled={disabled}
                    onChange={setTrimOutDemo}
                    onCommit={(v) => pushLog("commit", `clipOut=${v}s`)}
                  />
                </div>
                {workRangeDemo ? (
                  <div className="timeline-work-pill">
                    <button
                      type="button"
                      className="timeline-work-pill-btn"
                      onClick={() => pushLog("commit", "workArea=00:02–00:08")}
                    >
                      I–O 00:02–00:08
                    </button>
                    <button
                      type="button"
                      className="timeline-work-pill-clear"
                      aria-label={t("清除工作区范围")}
                      onClick={() => {
                        setWorkRangeDemo(false);
                        pushLog("commit", "workArea=cleared");
                      }}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ) : (
                  <ToolbarButton
                    label="I / O"
                    variant="subtle"
                    disabled={disabled}
                    onClick={() => {
                      setWorkRangeDemo(true);
                      pushLog("commit", "workArea=00:02–00:08");
                    }}
                  />
                )}
              </div>

              <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                <ToolbarSelect
                  ariaLabel={t("预览画质")}
                  value={qualityVal}
                  disabled={disabled}
                  onChange={(v) => {
                    setQualityVal(v);
                    pushLog("commit", `quality=${v}`);
                  }}
                  options={[
                    { value: "1", label: t("原画") },
                    { value: "0.5", label: "1/2" },
                    { value: "0.25", label: "1/4" },
                  ]}
                />
                <ToolbarButton
                  icon={Frame}
                  label={t("画幅")}
                  active={frameBoxDemo}
                  disabled={disabled}
                  onClick={() => {
                    setFrameBoxDemo((v) => !v);
                    pushLog("commit", `frame=${!frameBoxDemo}`);
                  }}
                />
                <ToolbarButton
                  icon={PictureInPicture2}
                  title={t("监视器模式 Ctrl+U")}
                  disabled={disabled}
                  onClick={() => pushLog("commit", "monitor")}
                />
              </div>
            </div>
          </article>

          {/* Card 1: Scalar numbers & sliders */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("标量数值与滑块")}</strong>
              <span>NumberField · SliderField</span>
            </div>
            <div className="uikit-card-body">
              <SliderField
                label={t("柔化强度")}
                value={unitFloatVal}
                defaultValue={0.5}
                min={0}
                max={1}
                step={0.01}
                format="float"
                disabled={disabled}
                onChange={(v) => {
                  setUnitFloatVal(v);
                  pushLog("live", `strength=${v}`);
                }}
                onCommit={(v) => pushLog("commit", `strength=${v}`)}
              />
              <SliderField
                label={t("目标放大倍数")}
                value={floatVal}
                defaultValue={1.5}
                min={1}
                max={4}
                step={0.05}
                format="float"
                unit="×"
                disabled={disabled}
                onChange={(v) => {
                  setFloatVal(v);
                  pushLog("live", `scale=${v}`);
                }}
                onCommit={(v) => pushLog("commit", `scale=${v}`)}
              />
              <SliderField
                label={t("不透明度")}
                value={percentVal}
                defaultValue={1}
                min={0}
                max={1}
                step={0.01}
                format="percent"
                displayScale={100}
                disabled={disabled}
                onChange={(v) => {
                  setPercentVal(v);
                  pushLog("live", `opacity=${Math.round(v * 100)}%`);
                }}
                onCommit={(v) => pushLog("commit", `opacity=${Math.round(v * 100)}%`)}
              />
              <SliderField
                label={t("圆角半径")}
                value={pxVal}
                defaultValue={16}
                min={0}
                max={64}
                step={1}
                format="px"
                disabled={disabled}
                onChange={setPxVal}
                onCommit={(v) => pushLog("commit", `radius=${v}px`)}
              />
              <SliderField
                label={t("旋转角度")}
                value={degVal}
                defaultValue={0}
                min={-180}
                max={180}
                step={1}
                format="deg"
                disabled={disabled}
                onChange={setDegVal}
                onCommit={(v) => pushLog("commit", `rotation=${v}°`)}
              />
              <InspectorDivider />
              <InspectorRow label={t("帧率（整型）")} modified={intVal !== 30} onReset={() => setIntVal(30)}>
                <NumberField
                  ariaLabel={t("帧率")}
                  prefix="FPS"
                  format="int"
                  min={1}
                  max={120}
                  value={intVal}
                  defaultValue={30}
                  disabled={disabled}
                  onChange={setIntVal}
                  onCommit={(v) => pushLog("commit", `fps=${v}`)}
                />
              </InspectorRow>
              <InspectorRow label={t("入点（高精度收敛）")} modified={Math.abs(secondsVal - 2.84) > 0.005} onReset={() => setSecondsVal(2.84)}>
                <NumberField
                  ariaLabel={t("入点")}
                  prefix="IN"
                  format="seconds"
                  min={0}
                  max={600}
                  step={0.01}
                  value={secondsVal}
                  defaultValue={2.84}
                  disabled={disabled}
                  onChange={setSecondsVal}
                  onCommit={(v) => pushLog("commit", `in=${v}s`)}
                />
              </InspectorRow>
              <HintText tone="muted">
                {t("修饰键拖动：常规 0.01 · Shift 精细 0.001（青色）· Ctrl 粗调吸附 0.1 / 15°（琥珀色）。")}
              </HintText>
            </div>
          </article>

          {/* Card 5: Curve Presets & Bezier Editor */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("曲线预设与贝塞尔编辑")}</strong>
              <span>CurveField · Bezier · Preview</span>
            </div>
            <div className="uikit-card-body">
              <CurveField
                easing={curveEasing}
                curve={bezierCurve}
                defaultEasing="cubic"
                disabled={disabled}
                onChange={(nextEasing, nextCurve) => {
                  setCurveEasing(nextEasing);
                  setBezierCurve(nextCurve);
                  pushLog("live", `curve=${nextEasing}`);
                }}
                onCommit={(nextEasing, nextCurve) => {
                  pushLog(
                    "commit",
                    `curve=${nextEasing} (${nextCurve.x1},${nextCurve.y1},${nextCurve.x2},${nextCurve.y2})`,
                  );
                }}
              />
            </div>
          </article>

          {/* Card 2: 2D Vector + Interactive Pad */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("2D 向量与交互垫板")}</strong>
              <span>Vec2Field · Pad2D</span>
            </div>
            <div className="uikit-card-body">
              <Vec2Field
                label={t("画布尺寸")}
                prefixX="W"
                prefixY="H"
                format="int"
                unit="px"
                min={16}
                max={8192}
                value={resolution}
                defaultValue={{ x: 1920, y: 1080 }}
                lockable
                disabled={disabled}
                onChange={setResolution}
                onCommit={(v) => pushLog("commit", `size=${v.x}x${v.y}`)}
              />
              <Vec2Field
                label={t("位移偏移")}
                prefixX="X"
                prefixY="Y"
                format="px"
                min={-1000}
                max={1000}
                step={1}
                value={offset}
                defaultValue={{ x: 0, y: 0 }}
                disabled={disabled}
                onChange={setOffset}
                onCommit={(v) => pushLog("commit", `offset=(${v.x}, ${v.y})`)}
              />
              <Vec2Field
                label={t("缩放焦点")}
                prefixX="X"
                prefixY="Y"
                format="percent"
                displayScale={100}
                min={0}
                max={1}
                step={0.005}
                decimals={1}
                value={focus}
                defaultValue={{ x: 0.5, y: 0.5 }}
                showPad
                disabled={disabled}
                onChange={(v) => {
                  setFocus(v);
                  pushLog("live", `focus=(${(v.x * 100).toFixed(1)}%, ${(v.y * 100).toFixed(1)}%)`);
                }}
                onCommit={(v) =>
                  pushLog("commit", `focus=(${(v.x * 100).toFixed(1)}%, ${(v.y * 100).toFixed(1)}%)`)
                }
              >
                <InspectorButton
                  size="sm"
                  variant="secondary"
                  active={Math.abs(focus.x - 0.25) < 0.01 && Math.abs(focus.y - 0.5) < 0.01}
                  disabled={disabled}
                  onClick={() => setFocus({ x: 0.25, y: 0.5 })}
                >
                  {t("对准左屏")}
                </InspectorButton>
                <InspectorButton
                  size="sm"
                  variant="secondary"
                  active={Math.abs(focus.x - 0.75) < 0.01 && Math.abs(focus.y - 0.5) < 0.01}
                  disabled={disabled}
                  onClick={() => setFocus({ x: 0.75, y: 0.5 })}
                >
                  {t("对准右屏")}
                </InspectorButton>
              </Vec2Field>
            </div>
          </article>

          {/* Card 3: Dropdowns, Segmented, Switch, Choices, Lists */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("选择、开关与列表")}</strong>
              <span>Select · Segmented · Switch · Grid · List</span>
            </div>
            <div className="uikit-card-body">
              <SegmentedField
                label={t("摆放模式")}
                value={fitMode}
                defaultValue="fit"
                disabled={disabled}
                onChange={(v) => {
                  setFitMode(v);
                  pushLog("commit", `fitMode=${v}`);
                }}
                options={[
                  { value: "fit", label: t("适应") },
                  { value: "fill", label: t("填充") },
                  { value: "original", label: t("原始大小") },
                ]}
              />
              <SelectField
                label={t("格式预设")}
                value={preset}
                defaultValue="1080p"
                disabled={disabled}
                onChange={(v) => {
                  setPreset(v);
                  pushLog("commit", `preset=${v}`);
                }}
                options={[
                  { value: "1080p", label: "1080p", detail: "1920×1080", group: t("横屏") },
                  { value: "1440p", label: "2K QHD", detail: "2560×1440", group: t("横屏") },
                  { value: "4k", label: "4K UHD", detail: "3840×2160", group: t("横屏") },
                  { value: "vertical", label: "9:16", detail: "1080×1920", group: t("竖屏") },
                ]}
              />
              <ToggleField
                label={t("开启阴影")}
                checked={shadowEnabled}
                defaultValue={true}
                disabled={disabled}
                onChange={(v) => {
                  setShadowEnabled(v);
                  pushLog("commit", `shadow=${v}`);
                }}
              />
              <ToggleField
                label={t("边界吸附")}
                checked={snapEnabled}
                defaultValue={true}
                disabled={disabled}
                onChange={setSnapEnabled}
              />
              <ChoiceGrid
                label={t("背景色板")}
                variant="swatch"
                columns={4}
                value={bgStyle}
                disabled={disabled}
                onChange={setBgStyle}
                items={[
                  { value: "slate", label: t("石墨"), fill: "linear-gradient(135deg,#252a33,#3c4452)" },
                  { value: "ocean", label: t("海蓝"), fill: "linear-gradient(135deg,#244570,#5b8ee0)" },
                  { value: "warm", label: t("暖沙"), fill: "linear-gradient(135deg,#c9ae89,#e8d6bc)" },
                  { value: "none", label: t("透明"), transparentPattern: true },
                ]}
              />
              <OptionList
                label={t("缓动曲线")}
                value={easing}
                disabled={disabled}
                onChange={setEasing}
                items={[
                  { value: "smooth", title: t("柔和缓动"), detail: "Cubic-bezier (0.22, 1, 0.36, 1)", icon: Sparkles },
                  { value: "spring", title: t("弹性回弹"), detail: t("略微过冲后自然回稳"), icon: Scan },
                  { value: "linear", title: t("线性匀速"), detail: t("恒定速率，适合机械演示"), icon: Move },
                ]}
              />
            </div>
          </article>

          {/* Card 4: Buttons, Scope Badges & Hints */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("按钮、作用域与提示")}</strong>
              <span>Button · ScopeBadge · HintText</span>
            </div>
            <div className="uikit-card-body">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <ScopeBadge scope="project" />
                <ScopeBadge scope="clip" />
                <ScopeBadge scope="effect" />
                <ScopeBadge scope="layer" />
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <InspectorButton variant="primary" icon={Sparkles} disabled={disabled} onClick={() => pushLog("commit", "primary")}>
                  {t("主要操作")}
                </InspectorButton>
                <InspectorButton variant="secondary" icon={Crop} disabled={disabled} onClick={() => pushLog("commit", "secondary")}>
                  {t("次要按钮")}
                </InspectorButton>
                <InspectorButton variant="ghost" icon={RotateCcw} disabled={disabled} onClick={() => pushLog("commit", "ghost")}>
                  {t("轻量操作")}
                </InspectorButton>
                <InspectorButton variant="danger" icon={Trash2} disabled={disabled} onClick={() => pushLog("commit", "danger")}>
                  {t("删除")}
                </InspectorButton>
              </div>
              <HintText tone="muted">{t("普通辅助说明：输入框按住左键左右拖动即可调值（Shift 精细调节），单击输入，右侧小箭头一键复原。")}</HintText>
              <HintText tone="info">{t("当前仅作用于所选视频片段，不影响其他时间线片段。")}</HintText>
              <HintText tone="warning">{t("MP4 不保留透明，透明区域填充黑色；保留透明请选择 MOV。")}</HintText>
              <EmptyState
                icon={Scan}
                title={t("未选择缩放片段")}
                description={t("在时间轴中选中一个缩放片段，或点击下方按钮自动生成运镜。")}
                action={
                  <InspectorButton size="sm" variant="primary" icon={Sparkles} disabled={disabled} onClick={() => pushLog("commit", "autoZoom")}>
                    {t("生成自动运镜")}
                  </InspectorButton>
                }
              />
            </div>
          </article>

          {/* Card 6: Color Picker & Text Inputs */}
          <article className="uikit-card">
            <div className="uikit-card-head">
              <strong>{t("色彩选择与文本输入")}</strong>
              <span>ColorField · TextField · TextArea</span>
            </div>
            <div className="uikit-card-body">
              <ColorField
                label={t("边框颜色")}
                value={borderColor}
                defaultValue="#6ea2f5"
                disabled={disabled}
                onChange={(v) => {
                  setBorderColor(v);
                  pushLog("live", `color=${v}`);
                }}
                onCommit={(v) => pushLog("commit", `color=${v}`)}
              />
              <TextField
                label={t("预设名称")}
                value={presetTitle}
                disabled={disabled}
                onChange={setPresetTitle}
                onCommit={(v) => pushLog("commit", `title=${v}`)}
              />
              <TextAreaField
                label={t("字幕正文")}
                value={subtitleText}
                rows={3}
                disabled={disabled}
                onChange={setSubtitleText}
                onCommit={(v) => pushLog("commit", `subtitle=${v}`)}
              />
            </div>
          </article>
        </div>

        {/* Right live dock: Vertical Category Rail + Resizable Inspector */}
        <div className="uikit-live-dock">
          <InspectorRail
            ariaLabel={t("参数工具栏")}
            value={activeTab}
            disabled={disabled}
            items={DEMO_RAIL_ITEMS.map((item) => ({
              ...item,
              label: t(item.label),
            }))}
            onChange={(id) => {
              setActiveTab(id);
              pushLog("commit", `rail=${id}`);
            }}
          />
          <aside className="uikit-live-rail" style={{ width: panelWidth }}>
          <InspectorHeader
            title={t(TAB_META[activeTab].title)}
            scope={TAB_META[activeTab].scope}
            subtitle={t("拖上方滑块测试窄宽度与自适应隐藏滑块")}
          />
          <div className="uikit-inspector-scroll">
            <InspectorSection
              title={t("项目规格")}
              icon={Monitor}
              badge={`${resolution.x}×${resolution.y}`}
              modified={resolution.x !== 1920 || resolution.y !== 1080}
              onReset={() => setResolution({ x: 1920, y: 1080 })}
              defaultOpen={activeTab === "canvas"}
            >
              <InspectorButton fullWidth variant="secondary" disabled={disabled} onClick={() => setResolution({ x: 1920, y: 1080 })}>
                {t("匹配所选")} · 1920×1080
              </InspectorButton>
              <SelectField
                value={preset}
                disabled={disabled}
                onChange={setPreset}
                options={[
                  { value: "1080p", label: "1080p · 1920×1080" },
                  { value: "1440p", label: "2K · 2560×1440" },
                  { value: "4k", label: "4K · 3840×2160" },
                ]}
              />
              <Vec2Field
                label={t("分辨率")}
                prefixX="W"
                prefixY="H"
                format="int"
                min={16}
                max={8192}
                value={resolution}
                defaultValue={{ x: 1920, y: 1080 }}
                lockable
                disabled={disabled}
                onChange={setResolution}
              />
            </InspectorSection>

            <InspectorSection
              title={t("片段摆放与变换")}
              icon={Move}
              modified={fitMode !== "fit" || floatVal !== 1.5 || degVal !== 0}
              onReset={() => {
                setFitMode("fit");
                setFloatVal(1.5);
                setDegVal(0);
                setOffset({ x: 0, y: 0 });
              }}
              defaultOpen
            >
              <SegmentedField
                value={fitMode}
                disabled={disabled}
                onChange={setFitMode}
                options={[
                  { value: "fit", label: t("适应") },
                  { value: "fill", label: t("填充") },
                  { value: "original", label: t("原始大小") },
                ]}
              />
              <Vec2Field
                label={t("素材位置")}
                format="percent"
                displayScale={100}
                min={0}
                max={1}
                step={0.005}
                decimals={1}
                value={focus}
                defaultValue={{ x: 0.5, y: 0.5 }}
                showPad
                disabled={disabled}
                onChange={setFocus}
              />
              <SliderField
                label={t("素材缩放")}
                value={floatVal}
                defaultValue={1.5}
                min={0.5}
                max={3}
                step={0.05}
                format="float"
                unit="×"
                disabled={disabled}
                onChange={setFloatVal}
              />
              <Vec2Field
                label={t("位移")}
                format="px"
                min={-1000}
                max={1000}
                value={offset}
                defaultValue={{ x: 0, y: 0 }}
                disabled={disabled}
                onChange={setOffset}
              />
              <SliderField
                label={t("旋转")}
                value={degVal}
                defaultValue={0}
                min={-180}
                max={180}
                step={1}
                format="deg"
                disabled={disabled}
                onChange={setDegVal}
              />
            </InspectorSection>

            <InspectorSection
              title={t("聚焦柔化")}
              icon={Focus}
              enabled={focusEnabled}
              onEnabledChange={(v) => {
                setFocusEnabled(v);
                pushLog("commit", `focusEffect=${v}`);
              }}
              modified={blurPx !== 18 || dimming !== 0.35}
              onReset={() => {
                setBlurPx(18);
                setDimming(0.35);
              }}
              defaultOpen
            >
              <SliderField
                label={t("虚化强度")}
                value={blurPx}
                defaultValue={18}
                min={0}
                max={80}
                step={1}
                format="px"
                disabled={disabled}
                onChange={setBlurPx}
              />
              <SliderField
                label={t("背景压暗")}
                value={dimming}
                defaultValue={0.35}
                min={0}
                max={0.9}
                step={0.01}
                format="percent"
                displayScale={100}
                disabled={disabled}
                onChange={setDimming}
              />
            </InspectorSection>

            <InspectorSection
              title={t("缓动与节奏")}
              icon={Sparkles}
              badge={curveEasing}
              modified={curveEasing !== "cubic"}
              onReset={() => {
                setCurveEasing("cubic");
                setBezierCurve(CURVES.cubic);
              }}
              defaultOpen={activeTab === "selection"}
            >
              <CurveField
                easing={curveEasing}
                curve={bezierCurve}
                defaultEasing="cubic"
                disabled={disabled}
                onChange={(nextEasing, nextCurve) => {
                  setCurveEasing(nextEasing);
                  setBezierCurve(nextCurve);
                }}
                onCommit={(nextEasing) => pushLog("commit", `panelCurve=${nextEasing}`)}
              />
            </InspectorSection>

            <InspectorSection
              title={t("一键预设与工具条控件")}
              icon={Sparkles}
              badge={stagePreset}
              defaultOpen
            >
              <PresetGrid
                columns={2}
                activeId={stagePreset}
                disabled={disabled}
                onSelect={(id) => {
                  setStagePreset(id);
                  pushLog("commit", `preset=${id}`);
                }}
                items={[
                  {
                    id: "aurora",
                    label: t("极光窗口"),
                    description: t("柔光渐变 + 轻影"),
                    swatch: "linear-gradient(135deg, #2b4c7e 0%, #5c3d82 55%, #1f334a 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "minimal",
                    label: t("简洁画面"),
                    description: t("浅灰留白"),
                    swatch: "linear-gradient(135deg, #dce3ec 0%, #eef2f6 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "dark",
                    label: t("深色工作台"),
                    description: t("暗色聚焦"),
                    swatch: "linear-gradient(135deg, #1b2230 0%, #0f141c 100%)",
                    swatchFrame: true,
                  },
                  {
                    id: "clean",
                    label: t("纯净无框"),
                    description: t("零边距直出"),
                    swatch: "#13171f",
                  },
                ]}
              />
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <ToolbarButton
                  icon={Sparkles}
                  label={t("自动聚焦")}
                  variant="accent"
                  disabled={disabled}
                  onClick={() => pushLog("commit", "autoFocus")}
                />
                <ToolbarMenu
                  label={t("添加效果")}
                  variant="subtle"
                  disabled={disabled}
                  groups={[
                    {
                      label: t("镜头轨"),
                      items: [
                        { id: "zoom", label: t("镜头聚焦"), icon: Focus, onSelect: () => pushLog("commit", "add=zoom") },
                        { id: "3d", label: t("3D 运镜"), icon: Expand, onSelect: () => pushLog("commit", "add=3d") },
                      ],
                    },
                  ]}
                />
                <ToolbarSelect
                  ariaLabel={t("片段播放速度")}
                  value={speedVal}
                  disabled={disabled}
                  onChange={(v) => {
                    setSpeedVal(v);
                    pushLog("commit", `rate=${v}x`);
                  }}
                  options={[
                    { value: "0.5", label: "0.5×" },
                    { value: "1", label: "1×" },
                    { value: "1.5", label: "1.5×" },
                    { value: "2", label: "2×" },
                  ]}
                />
              </div>
            </InspectorSection>

            <InspectorSection
              title={t("外框与样机")}
              icon={Film}
              badge={frameStyle === "none" ? undefined : frameStyle}
              defaultOpen={false}
            >
              <ChoiceGrid
                columns={3}
                value={frameStyle}
                disabled={disabled}
                onChange={setFrameStyle}
                items={[
                  { value: "none", label: t("无外框"), icon: Expand },
                  { value: "mac", label: "macOS", icon: Monitor },
                  { value: "win", label: "Windows", icon: Layers },
                ]}
              />
            </InspectorSection>
          </div>
          <div className="uikit-event-log" aria-live="polite">
            <strong>{t("实时交互事件（Live / Commit）")}</strong>
            {logs.length ? (
              logs.map((line, i) => <span key={i}>{line}</span>)
            ) : (
              <span>{t("拖动任意滑块、擦洗标签或键入数值以查看事件流…")}</span>
            )}
          </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
