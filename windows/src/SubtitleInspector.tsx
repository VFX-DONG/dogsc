import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Download,
  List,
  Move,
  Palette,
  Plus,
  Sparkles,
  Square,
  Type,
  Upload,
} from "lucide-react";
import type { Project } from "./model";
import { getStylePack, listStylePacks } from "./packaging";
import {
  applySubtitleStyle,
  BUNDLED_FONTS,
  DEFAULT_SUBTITLE_STYLE,
  subtitleStyle,
  type Subtitle,
  type SubtitleMode,
  type SubtitleStyle,
} from "./subtitles";
import { t } from "./i18n";
import {
  ColorField,
  CurveField,
  ELEMENT_CURVE_PRESETS,
  HintText,
  InspectorButton,
  InspectorSection,
  PresetGrid,
  SegmentedField,
  SelectField,
  SliderField,
  TextAreaField,
  Vec2Field,
} from "./ui/inspector";

const SUBTITLE_PRESETS: readonly {
  id: string;
  label: string;
  description: string;
  patch: Partial<SubtitleStyle>;
}[] = [
  {
    id: "lyric-clean",
    label: "歌词流 · 左下",
    description: "网易云风渐隐滚动",
    patch: {
      mode: "lyric",
      align: "left",
      x: 0.27,
      y: 0.78,
      maxWidth: 0.46,
      size: 40,
      weight: 600,
      color: "#ffffff",
      background: false,
      shadow: true,
      shadowBlur: 10,
      lyricVisibleLines: 3,
      lyricGap: 18,
      lyricDimOpacity: 0.36,
      lyricActiveScale: 1.12,
      lyricFadeHeight: 0.65,
      lyricScrollDuration: 0.32,
      lyricCurve: "swift",
    },
  },
  {
    id: "lyric-card",
    label: "歌词流 · 卡片",
    description: "左下毛玻璃卡片滚动",
    patch: {
      mode: "lyric",
      align: "left",
      x: 0.27,
      y: 0.78,
      maxWidth: 0.46,
      size: 38,
      weight: 600,
      color: "#ffffff",
      background: true,
      backgroundColor: "#0c1018",
      backgroundOpacity: 0.52,
      padding: 18,
      radius: 14,
      shadow: false,
      lyricVisibleLines: 3,
      lyricGap: 16,
      lyricDimOpacity: 0.38,
      lyricActiveScale: 1.1,
      lyricFadeHeight: 0.6,
      lyricScrollDuration: 0.32,
      lyricCurve: "smooth",
    },
  },
  {
    id: "cinema",
    label: "电影白字",
    description: "底部居中纯字柔影",
    patch: {
      mode: "standard",
      align: "center",
      x: 0.5,
      y: 0.88,
      maxWidth: 0.8,
      size: 54,
      weight: 600,
      color: "#ffffff",
      background: false,
      shadow: true,
      shadowBlur: 12,
      strokeWidth: 0,
    },
  },
  {
    id: "capsule",
    label: "胶囊底板",
    description: "底部高对比圆角胶囊",
    patch: {
      mode: "standard",
      align: "center",
      x: 0.5,
      y: 0.88,
      maxWidth: 0.8,
      size: 52,
      weight: 600,
      color: "#ffffff",
      background: true,
      backgroundColor: "#000000",
      backgroundOpacity: 0.6,
      padding: 14,
      radius: 12,
      shadow: false,
    },
  },
];

let systemFonts: Promise<string[]> | null = null;
function loadSystemFonts(native: boolean) {
  if (!native) return Promise.resolve([]);
  systemFonts ||= invoke<string[]>("list_system_fonts").catch(() => {
    systemFonts = null;
    return [];
  });
  return systemFonts;
}

const POSITIONS: { id: "bottom" | "center" | "top"; label: string; x: number; y: number }[] = [
  { id: "bottom", label: "底部", x: 0.5, y: 0.88 },
  { id: "center", label: "居中", x: 0.5, y: 0.5 },
  { id: "top", label: "顶部", x: 0.5, y: 0.12 },
];

/** Text, timing and style of subtitles. Style edits apply to all subtitles or only the selected one. */
export default function SubtitleInspector({
  project,
  edit,
  editLive,
  selectedId,
  all,
  onScopeChange,
  native,
  onAdd,
  onImportSrt,
  onExportSrt,
  onEditText,
  onOpenText,
  cancelLive,selectedIds = [],
}: {
  project: Project | null;
  edit: (fn: (p: Project) => void) => void;
  /** Continuous edits without history; `commit` records one undo step. */
  editLive?: (fn: (p: Project) => void, commit: boolean) => void;
  selectedId?: string;
  all: boolean;
  onScopeChange: (all: boolean) => void;
  native: boolean;
  onAdd: () => void;
  onImportSrt: () => void;
  onExportSrt: () => void;
  onEditText: (id: string) => void;
  onOpenText?: () => void;
  cancelLive?:()=>void;selectedIds?: string[];
}) {
  const subtitles = (project?.subtitles || []) as Subtitle[];
  const selected = subtitles.find((item) => item.id === selectedId);
  const batch = selectedIds.length > 1 && selectedIds.includes(selectedId ?? "");
  const scope = selected && !all ? "one" : "all";
  const setScope = (next: "one" | "all") => onScopeChange(next === "all");
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    void loadSystemFonts(native).then(setFonts);
  }, [native]);

  const style = project ? subtitleStyle(project,scope==="one"?selected:undefined) : DEFAULT_SUBTITLE_STYLE;
  const targets=new Set(selectedIds);
  const styles=project && batch && scope==="one"?subtitles.filter(s=>targets.has(s.id)).map(s=>subtitleStyle(project,s)):[];
  const mixed=(key:keyof SubtitleStyle)=>styles.some(s=>s[key]!==style[key]);
  const setStyle = (patch: Partial<SubtitleStyle>, live?: "live" | "commit") => {
    if (!project) return;
    const id = selected?.id;
    const run =
      live && editLive
        ? (fn: (p: Project) => void) => editLive(fn, live === "commit")
        : edit;
    run(p => {
      if (batch && scope === "one") {
        for (const target of selectedIds) applySubtitleStyle(p, target, patch);
      } else applySubtitleStyle(p, scope === "one" ? id : undefined, patch);
    });
  };
  const updateSelected = (patch: Partial<Subtitle>, commit = true) => {
    const id = selected?.id;
    if (!id) return;
    const run = editLive ? (fn: (p: Project) => void) => editLive(fn, commit) : edit;
    run((p) => {
      const item = (p.subtitles as Subtitle[] | undefined)?.find(
        (value) => value.id === id,
      );
      if (item) Object.assign(item, patch);
    });
  };

  const fontOptions = [
    ...BUNDLED_FONTS.map((font) => ({
      value: font.family,
      label: t(font.label),
      group: t("内置字体"),
    })),
    ...fonts
      .filter((name) => !BUNDLED_FONTS.some((font) => font.family === name))
      .map((name) => ({ value: name, label: name, group: t("系统字体") })),
  ];
  if (!fontOptions.some((option) => option.value === style.font)) {
    fontOptions.unshift({
      value: style.font,
      label: style.font,
      group: t("当前字体"),
    });
  }

  const weightOptions = [
    [300, "细"],
    [400, "常规"],
    [500, "中等"],
    [600, "半粗"],
    [700, "粗"],
    [900, "特粗"],
  ].map(([value, label]) => ({ value: String(value), label: t(label as string) }));

  const activePresetPos =
    POSITIONS.find(
      (pos) =>
        Math.abs(style.y - pos.y) < 0.01 && Math.abs(style.x - pos.x) < 0.01,
    )?.id ?? "custom";

  const trackMode: SubtitleMode = (project ? subtitleStyle(project).mode : "standard") ?? "standard";
  const setTrackStyle = (patch: Partial<SubtitleStyle>, live?: "live" | "commit") => {
    if (!project) return;
    const run =
      live && editLive
        ? (fn: (p: Project) => void) => editLive(fn, live === "commit")
        : edit;
    run((p) => applySubtitleStyle(p, undefined, patch));
  };

  const activePresetId =
    SUBTITLE_PRESETS.find(
      (p) =>
        (p.patch.mode ?? "standard") === trackMode &&
        Boolean(p.patch.background) === Boolean(style.background),
    )?.id ?? null;

  return (
    <div className="insp-root">
      <div className="insp-panel-action-bar">
        {onOpenText && (
          <InspectorButton
            fullWidth
            size="md"
            variant="primary"
            icon={List}
            disabled={!project}
            onClick={onOpenText}
          >
            {subtitles.length
              ? t("返回字幕列表 ({count})", { count: subtitles.length })
              : t("打开文本面板中的字幕")}
          </InspectorButton>
        )}
        <div className="insp-inline-pair">
          <InspectorButton
            fullWidth
            size="md"
            variant={onOpenText ? "secondary" : "primary"}
            icon={Plus}
            disabled={!project}
            onClick={onAdd}
          >
            {t("新建字幕 T")}
          </InspectorButton>
          <InspectorButton
            size="md"
            variant="secondary"
            icon={Upload}
            disabled={!project || !native}
            title={t("导入 SRT")}
            onClick={onImportSrt}
          >
            SRT
          </InspectorButton>
          <InspectorButton
            size="md"
            variant="secondary"
            icon={Download}
            disabled={!subtitles.length || !native}
            title={t("导出 SRT")}
            onClick={onExportSrt}
          >
            SRT
          </InspectorButton>
        </div>
      </div>

      {/* 0. Mode & One-Click Subtitle Presets */}
      {(!batch || scope === "all") && <InspectorSection title={t("呈现模式与预设")} icon={Sparkles} defaultOpen>
        <SegmentedField
          label={t("字幕模式")}
          value={trackMode}
          onChange={(mode) => {
            if (mode === "lyric") {
              setTrackStyle({
                mode: "lyric",
                align: "left",
                x: 0.27,
                y: 0.78,
                maxWidth: 0.46,
                size: Math.min(style.size, 42),
              });
            } else {
              setTrackStyle({
                mode: "standard",
                align: "center",
                x: 0.5,
                y: 0.88,
                maxWidth: 0.8,
              });
            }
          }}
          options={[
            { value: "standard", label: t("标准字幕") },
            { value: "lyric", label: t("歌词流滚动") },
          ]}
        />
        <PresetGrid
          columns={2}
          compact
          ariaLabel={t("字幕风格预设")}
          activeId={activePresetId}
          disabled={!project}
          onSelect={(id) => {
            const preset = SUBTITLE_PRESETS.find((p) => p.id === id);
            if (preset) setTrackStyle({ ...preset.patch, packId: undefined, packAccent: undefined });
          }}
          items={SUBTITLE_PRESETS.map((preset) => ({
            id: preset.id,
            label: t(preset.label),
            description: t(preset.description),
          }))}
        />
        {(() => {
          const packs = listStylePacks();
          const activePack = style.packId ? getStylePack(style.packId) : undefined;
          return (
            <>
              <div className="pack-strip-bar is-wrap" aria-label={t("字幕包装风格")}>
                <button
                  type="button"
                  className={`pack-pill ${!style.packId ? "is-active" : ""}`}
                  disabled={!project}
                  onClick={() => setStyle({ packId: undefined, packAccent: undefined })}
                >
                  {t("基础")}
                </button>
                {packs.map((pack) => (
                  <button
                    key={pack.id}
                    type="button"
                    className={`pack-pill ${style.packId === pack.id ? "is-active" : ""}`}
                    disabled={!project}
                    onClick={() => setStyle({ packId: pack.id, packAccent: pack.palette.accent, font: pack.font })}
                  >
                    <i style={{ background: pack.palette.accent }} aria-hidden />
                    {t(pack.shortName)}
                  </button>
                ))}
              </div>
              {activePack && (
                <div className="pack-swatch-row" role="group" aria-label={t("重点词高亮色")}>
                  {activePack.swatches.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      title={t(sw.label)}
                      className={`pack-swatch-dot ${(style.packAccent || activePack.palette.accent).toLowerCase() === sw.color.toLowerCase() ? "is-active" : ""}`}
                      style={{ background: sw.color }}
                      onClick={() => setStyle({ packAccent: sw.color })}
                    />
                  ))}
                </div>
              )}
              <HintText tone="muted">
                {t("用 *重点词* 包裹单个短语即可触发招牌高亮效果（每句一个）。")}
              </HintText>
            </>
          );
        })()}
      </InspectorSection>}

      {/* 0B. NetEase-style Lyric Stream Controls */}
      {(!batch || scope === "all") && trackMode === "lyric" && (
        <InspectorSection title={t("歌词滚动设置")} icon={Sparkles} defaultOpen>
          <SliderField
            label={t("可见行数")}
            min={2}
            max={5}
            step={1}
            format="int"
            value={style.lyricVisibleLines ?? 3}
            defaultValue={3}
            disabled={!project}
            onChange={(lyricVisibleLines) => setTrackStyle({ lyricVisibleLines }, "live")}
            onCommit={(lyricVisibleLines) => setTrackStyle({ lyricVisibleLines }, "commit")}
          />
          <SliderField
            label={t("句间距")}
            min={4}
            max={48}
            step={1}
            format="px"
            value={style.lyricGap ?? 18}
            defaultValue={18}
            disabled={!project}
            onChange={(lyricGap) => setTrackStyle({ lyricGap }, "live")}
            onCommit={(lyricGap) => setTrackStyle({ lyricGap }, "commit")}
          />
          <SliderField
            label={t("当前句放大")}
            min={1}
            max={1.35}
            step={0.02}
            format="float"
            unit="×"
            value={style.lyricActiveScale ?? 1.12}
            defaultValue={1.12}
            disabled={!project}
            onChange={(lyricActiveScale) => setTrackStyle({ lyricActiveScale }, "live")}
            onCommit={(lyricActiveScale) => setTrackStyle({ lyricActiveScale }, "commit")}
          />
          <SliderField
            label={t("背景句透明")}
            min={0.1}
            max={0.8}
            step={0.02}
            format="percent"
            displayScale={100}
            value={style.lyricDimOpacity ?? 0.36}
            defaultValue={0.36}
            disabled={!project}
            onChange={(lyricDimOpacity) => setTrackStyle({ lyricDimOpacity }, "live")}
            onCommit={(lyricDimOpacity) => setTrackStyle({ lyricDimOpacity }, "commit")}
          />
          <SliderField
            label={t("边缘渐隐")}
            min={0}
            max={1}
            step={0.05}
            format="percent"
            displayScale={100}
            value={style.lyricFadeHeight ?? 0.65}
            defaultValue={0.65}
            disabled={!project}
            onChange={(lyricFadeHeight) => setTrackStyle({ lyricFadeHeight }, "live")}
            onCommit={(lyricFadeHeight) => setTrackStyle({ lyricFadeHeight }, "commit")}
          />
          <SliderField
            label={t("滚动时长")}
            min={0}
            max={1}
            step={0.02}
            format="seconds"
            value={style.lyricScrollDuration ?? 0.32}
            defaultValue={0.32}
            disabled={!project}
            onChange={(lyricScrollDuration) => setTrackStyle({ lyricScrollDuration }, "live")}
            onCommit={(lyricScrollDuration) => setTrackStyle({ lyricScrollDuration }, "commit")}
          />
          <CurveField
            label={t("滚动曲线")}
            presets={ELEMENT_CURVE_PRESETS}
            defaultEasing="swift"
            easing={style.lyricCurve ?? "swift"}
            curve={style.lyricCustomCurve}
            disabled={!project}
            onChange={(lyricCurve, lyricCustomCurve) =>
              setTrackStyle({ lyricCurve, lyricCustomCurve })
            }
          />
        </InspectorSection>
      )}

      {/* 1. Active Subtitle Content & Timing */}
      {!batch && <InspectorSection title={t("当前字幕")} icon={Type} defaultOpen>
        {selected ? (
          <>
            <TextAreaField
              value={selected.text}
              rows={3}
              placeholder={t("输入字幕")}
              onChange={(text) => updateSelected({ text }, false)}
              onCommit={(text) => updateSelected({ text }, true)}
            />
            <InspectorButton
              fullWidth
              size="sm"
              variant="secondary"
              onClick={() => onEditText(selected.id)}
            >
              {t("在画面上编辑")}
            </InspectorButton>
            <SliderField
              label={t("开始时间")}
              min={0}
              max={Math.max(0.1, selected.start + selected.duration + 30)}
              step={0.05}
              format="seconds"
              value={selected.start}
              onChange={(v) => updateSelected({ start: v }, false)}
              onCommit={(v) => updateSelected({ start: v }, true)}
            />
            <SliderField
              label={t("持续时长")}
              min={0.2}
              max={30}
              step={0.05}
              format="seconds"
              value={selected.duration}
              defaultValue={3}
              onChange={(v) => updateSelected({ duration: v }, false)}
              onCommit={(v) => updateSelected({ duration: v }, true)}
            />
          </>
        ) : (
          <HintText tone="muted">
            {subtitles.length
              ? t("在时间轴选择一条字幕后可编辑文字；下方样式应用于全部字幕。")
              : t("按 T 或点击「新建字幕」，在播放头位置添加字幕并直接在画面上输入。")}
          </HintText>
        )}
      </InspectorSection>}

      {/* 2. Typography */}
      <InspectorSection title={t("样式")} icon={Palette} defaultOpen>
        <SegmentedField
          value={scope}
          onChange={setScope}
          options={[
            { value: "all", label: t("全部字幕") },
            { value: "one", label: batch ? t("已选 {count} 条", { count: selectedIds.length }) : t("仅当前字幕") },
          ]}
          disabled={!selected && scope === "all"}
        />
        {!batch && scope === "one" && selected?.style && (
          <InspectorButton
            fullWidth
            size="sm"
            variant="ghost"
            onClick={() => {
              const id = selected.id;
              edit((p) => {
                const list = (p.subtitles as Subtitle[] | undefined) || [];
                const item = list.find((value) => value.id === id);
                p.subtitleStyle = { ...p.subtitleStyle, ...item?.style };
                for (const value of list) delete value.style;
              });
              setScope("all");
            }}
          >
            {t("将当前样式应用到全部字幕")}
          </InspectorButton>
        )}
        <SelectField
          label={t("字体")}
          value={style.font}
          options={fontOptions}
          disabled={!project}
          onChange={(font) => setStyle({ font })}
        />
        <SelectField
          label={t("字重")}
          value={String(style.weight)}
          options={weightOptions}
          disabled={!project}
          onChange={(weight) => setStyle({ weight: Number(weight) })}
        />
        <SliderField
          label={t("字号")}
          min={12}
          max={200}
          step={1}
          format="px"
          mixed={mixed("size")} onCancel={cancelLive} value={style.size}
          defaultValue={DEFAULT_SUBTITLE_STYLE.size}
          disabled={!project}
          onChange={(size) => setStyle({ size }, "live")}
          onCommit={(size) => setStyle({ size }, "commit")}
        />
        <SliderField
          label={t("字间距")}
          min={-10}
          max={40}
          step={0.5}
          format="px"
          mixed={mixed("letterSpacing")} onCancel={cancelLive} value={style.letterSpacing}
          defaultValue={0}
          disabled={!project}
          onChange={(letterSpacing) => setStyle({ letterSpacing }, "live")}
          onCommit={(letterSpacing) => setStyle({ letterSpacing }, "commit")}
        />
        <SliderField
          label={t("行高")}
          min={0.8}
          max={3}
          step={0.05}
          format="float"
          mixed={mixed("lineHeight")} onCancel={cancelLive} value={style.lineHeight}
          defaultValue={DEFAULT_SUBTITLE_STYLE.lineHeight}
          disabled={!project}
          onChange={(lineHeight) => setStyle({ lineHeight }, "live")}
          onCommit={(lineHeight) => setStyle({ lineHeight }, "commit")}
        />
        <SegmentedField
          label={t("对齐")}
          stacked={false}
          value={style.align}
          defaultValue={DEFAULT_SUBTITLE_STYLE.align}
          disabled={!project}
          onChange={(align) => setStyle({ align })}
          options={[
            { value: "left", label: "", icon: AlignLeft, title: t("左对齐") },
            { value: "center", label: "", icon: AlignCenter, title: t("居中") },
            { value: "right", label: "", icon: AlignRight, title: t("右对齐") },
          ]}
        />
        <ColorField
          label={t("文字颜色")}
          value={style.color}
          defaultValue={DEFAULT_SUBTITLE_STYLE.color}
          disabled={!project}
          onChange={(color) => setStyle({ color }, "live")}
          onCommit={(color) => setStyle({ color }, "commit")}
        />
      </InspectorSection>

      {/* 3. Stroke */}
      <InspectorSection
        title={t("描边")}
        icon={Sparkles}
        modified={style.strokeWidth > 0}
        onReset={() => setStyle({ strokeWidth: 0 })}
        defaultOpen={style.strokeWidth > 0}
      >
        <SliderField
          label={t("描边宽度")}
          min={0}
          max={20}
          step={0.5}
          format="px"
          mixed={mixed("strokeWidth")} onCancel={cancelLive} value={style.strokeWidth}
          defaultValue={0}
          disabled={!project}
          onChange={(strokeWidth) => setStyle({ strokeWidth }, "live")}
          onCommit={(strokeWidth) => setStyle({ strokeWidth }, "commit")}
        />
        {style.strokeWidth > 0 && (
          <ColorField
            label={t("描边颜色")}
            value={style.strokeColor}
            defaultValue={DEFAULT_SUBTITLE_STYLE.strokeColor}
            disabled={!project}
            onChange={(strokeColor) => setStyle({ strokeColor }, "live")}
            onCommit={(strokeColor) => setStyle({ strokeColor }, "commit")}
          />
        )}
      </InspectorSection>

      {/* 4. Background Plate */}
      <InspectorSection
        title={t("背景")}
        icon={Square}
        enabled={style.background}
        onEnabledChange={(background) => setStyle({ background })}
        defaultOpen={style.background}
      >
        <ColorField
          label={t("背景颜色")}
          value={style.backgroundColor}
          defaultValue={DEFAULT_SUBTITLE_STYLE.backgroundColor}
          disabled={!project}
          onChange={(backgroundColor) => setStyle({ backgroundColor }, "live")}
          onCommit={(backgroundColor) => setStyle({ backgroundColor }, "commit")}
        />
        <SliderField
          label={t("背景透明度")}
          min={0}
          max={1}
          step={0.01}
          format="percent"
          displayScale={100}
          mixed={mixed("backgroundOpacity")} onCancel={cancelLive} value={style.backgroundOpacity}
          defaultValue={0.55}
          disabled={!project}
          onChange={(backgroundOpacity) => setStyle({ backgroundOpacity }, "live")}
          onCommit={(backgroundOpacity) => setStyle({ backgroundOpacity }, "commit")}
        />
        <SliderField
          label={t("内边距")}
          min={0}
          max={80}
          step={1}
          format="px"
          mixed={mixed("padding")} onCancel={cancelLive} value={style.padding}
          defaultValue={DEFAULT_SUBTITLE_STYLE.padding}
          disabled={!project}
          onChange={(padding) => setStyle({ padding }, "live")}
          onCommit={(padding) => setStyle({ padding }, "commit")}
        />
        <SliderField
          label={t("圆角")}
          min={0}
          max={80}
          step={1}
          format="px"
          mixed={mixed("radius")} onCancel={cancelLive} value={style.radius}
          defaultValue={DEFAULT_SUBTITLE_STYLE.radius}
          disabled={!project}
          onChange={(radius) => setStyle({ radius }, "live")}
          onCommit={(radius) => setStyle({ radius }, "commit")}
        />
      </InspectorSection>

      {/* 5. Shadow */}
      <InspectorSection
        title={t("阴影")}
        icon={Sparkles}
        enabled={style.shadow}
        onEnabledChange={(shadow) => setStyle({ shadow })}
        defaultOpen={false}
      >
        <SliderField
          label={t("阴影模糊")}
          min={0}
          max={40}
          step={1}
          format="px"
          mixed={mixed("shadowBlur")} onCancel={cancelLive} value={style.shadowBlur}
          defaultValue={8}
          disabled={!project}
          onChange={(shadowBlur) => setStyle({ shadowBlur }, "live")}
          onCommit={(shadowBlur) => setStyle({ shadowBlur }, "commit")}
        />
      </InspectorSection>

      {/* 6. Position */}
      <InspectorSection title={t("位置")} sectionKey="subtitle-position" icon={Move} defaultOpen>
        <SegmentedField
          value={activePresetPos as "bottom" | "center" | "top" | "custom"}
          disabled={!project}
          onChange={(id) => {
            const target = POSITIONS.find((p) => p.id === id);
            if (target) setStyle({ x: target.x, y: target.y });
          }}
          options={[
            ...POSITIONS.map((pos) => ({
              value: pos.id as "bottom" | "center" | "top" | "custom",
              label: t(pos.label),
            })),
            { value: "custom" as const, label: t("自定义") },
          ]}
        />
        {styles.length ? (["x","y"] as const).map(axis=><SliderField key={axis} label={axis.toUpperCase()} value={style[axis]} mixed={mixed(axis)} min={0} max={1} step={.005} decimals={1} format="percent" displayScale={100} defaultValue={axis==="x"?.5:.88} onCancel={cancelLive} onChange={v=>setStyle({[axis]:v},"live")} onCommit={v=>setStyle({[axis]:v},"commit")}/>) : (
        <Vec2Field
          label={t("位置")}
          prefixX="X"
          prefixY="Y"
          format="percent"
          displayScale={100}
          min={0}
          max={1}
          step={0.005}
          decimals={1}
          value={{ x: style.x, y: style.y }}
          defaultValue={{ x: 0.5, y: 0.88 }}
          disabled={!project}
          onChange={(pt) => setStyle({ x: pt.x, y: pt.y }, "live")}
          onCommit={(pt) => setStyle({ x: pt.x, y: pt.y }, "commit")}
        />
        )}
        <SliderField
          label={t("最大宽度")}
          min={0.1}
          max={1}
          step={0.01}
          format="percent"
          displayScale={100}
          mixed={mixed("maxWidth")} onCancel={cancelLive} value={style.maxWidth}
          defaultValue={0.8}
          disabled={!project}
          onChange={(maxWidth) => setStyle({ maxWidth }, "live")}
          onCommit={(maxWidth) => setStyle({ maxWidth }, "commit")}
        />
        <HintText tone="muted">
          {t("拖动画面中的字幕可调整当前字幕的位置。蓝色虚线标出最大宽度，文字超过此宽度时自动换行。")}
        </HintText>
      </InspectorSection>
    </div>
  );
}
