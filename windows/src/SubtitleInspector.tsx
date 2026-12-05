import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlignCenter, AlignLeft, AlignRight, Download, Plus, Type, Upload } from "lucide-react";
import type { Project } from "./model";
import { Slider } from "./EffectInspector";
import { Dropdown } from "./ui/Dropdown";
import { ColorField } from "./ui/ColorField";
import { applySubtitleStyle, BUNDLED_FONTS, DEFAULT_SUBTITLE_STYLE, subtitleStyle, type Subtitle, type SubtitleStyle } from "./subtitles";
import { t } from "./i18n";

let systemFonts: Promise<string[]> | null = null;
function loadSystemFonts(native: boolean) {
  if (!native) return Promise.resolve([]);
  systemFonts ||= invoke<string[]>("list_system_fonts").catch(() => { systemFonts = null; return []; });
  return systemFonts;
}

const POSITIONS: { label: string; x: number; y: number }[] = [
  { label: "底部", x: 0.5, y: 0.88 },
  { label: "居中", x: 0.5, y: 0.5 },
  { label: "顶部", x: 0.5, y: 0.12 },
];

/** Text, timing and style of subtitles. Style edits apply to all subtitles or only the selected one. */
export default function SubtitleInspector({ project, edit, editLive, selectedId, all, onScopeChange, native, onAdd, onImportSrt, onExportSrt, onEditText }: {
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
}) {
  const subtitles = (project?.subtitles || []) as Subtitle[];
  const selected = subtitles.find(item => item.id === selectedId);
  const scope = selected && !all ? "one" : "all";
  const setScope = (next: "one" | "all") => onScopeChange(next === "all");
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => { void loadSystemFonts(native).then(setFonts); }, [native]);
  // Scope chooses which subtitles to update. The controls describe the selection.
  const style = project ? subtitleStyle(project, selected) : DEFAULT_SUBTITLE_STYLE;
  const setStyle = (patch: Partial<SubtitleStyle>, live?: "live" | "commit") => {
    if (!project) return;
    const id = selected?.id;
    const run = live && editLive ? (fn: (p: Project) => void) => editLive(fn, live === "commit") : edit;
    run(p => applySubtitleStyle(p, scope === "one" ? id : undefined, patch));
  };
  const updateSelected = (patch: Partial<Subtitle>) => {
    const id = selected?.id;
    if (!id) return;
    edit(p => { const item = (p.subtitles as Subtitle[] | undefined)?.find(value => value.id === id); if (item) Object.assign(item, patch); });
  };
  const fontOptions = [
    ...BUNDLED_FONTS.map(font => ({ value: font.family, label: t(font.label), group: t("内置字体") })),
    ...fonts.filter(name => !BUNDLED_FONTS.some(font => font.family === name)).map(name => ({ value: name, label: name, group: t("系统字体") })),
  ];
  if (!fontOptions.some(option => option.value === style.font)) fontOptions.unshift({ value: style.font, label: style.font, group: t("当前字体") });
  return (
    <div className="inspector-body subtitle-inspector">
      <div className="subtitle-actions">
        <button className="button primary" disabled={!project} onClick={onAdd}><Plus size={14} />{t("新建字幕 T")}</button>
        <button className="button" disabled={!project || !native} onClick={onImportSrt} title={t("导入 SRT")}><Upload size={14} />SRT</button>
        <button className="button" disabled={!subtitles.length || !native} onClick={onExportSrt} title={t("导出 SRT")}><Download size={14} />SRT</button>
      </div>
      {selected ? (
        <>
          <h3><Type size={14} />{t("当前字幕")}</h3>
          <textarea className="subtitle-text" aria-label={t("字幕文字")} value={selected.text} rows={3} placeholder={t("输入字幕")}
            onChange={event => updateSelected({ text: event.target.value })} />
          <button className="text-button" onClick={() => onEditText(selected.id)}>{t("在画面上编辑")}</button>
          <Slider label={t("开始时间")} min={0} max={Math.max(0.1, selected.start + selected.duration + 30)} step={0.05} unit="s" value={selected.start}
            onChange={v => updateSelected({ start: v })} />
          <Slider label={t("持续时长")} min={0.2} max={30} step={0.05} unit="s" value={selected.duration} defaultValue={3}
            onChange={v => updateSelected({ duration: v })} />
        </>
      ) : (
        <p className="fine-print">{subtitles.length ? t("在时间轴选择一条字幕后可编辑文字；下方样式应用于全部字幕。") : t("按 T 或点击「新建字幕」，在播放头位置添加字幕并直接在画面上输入。")}</p>
      )}
      <h3>{t("样式")}</h3>
      <div className="segmented subtitle-scope" role="radiogroup" aria-label={t("样式范围")}>
        <button role="radio" aria-checked={scope === "all"} className={scope === "all" ? "selected" : ""} onClick={() => setScope("all")}>{t("全部字幕")}</button>
        <button role="radio" aria-checked={scope === "one"} disabled={!selected} className={scope === "one" ? "selected" : ""} onClick={() => setScope("one")}>{t("仅当前字幕")}</button>
      </div>
      {scope === "one" && selected?.style && (
        <button className="text-button" onClick={() => {
          const id = selected.id;
          edit(p => {
            const list = (p.subtitles as Subtitle[] | undefined) || [];
            const item = list.find(value => value.id === id);
            p.subtitleStyle = { ...p.subtitleStyle, ...item?.style };
            for (const value of list) delete value.style;
          });
          setScope("all");
        }}>{t("将当前样式应用到全部字幕")}</button>
      )}
      <label className="property-row">{t("字体")}
        <Dropdown label={t("字体")} value={style.font} options={fontOptions} disabled={!project} className="grow" onChange={font => setStyle({ font })} />
      </label>
      <label className="property-row">{t("字重")}
        <Dropdown label={t("字重")} value={style.weight} disabled={!project} className="grow"
          options={[[300, "细"], [400, "常规"], [500, "中等"], [600, "半粗"], [700, "粗"], [900, "特粗"]].map(([value, label]) => ({ value: value as number, label: t(label as string) }))}
          onChange={weight => setStyle({ weight })} />
      </label>
      <Slider label={t("字号")} min={12} max={200} step={1} unit="px" value={style.size} defaultValue={DEFAULT_SUBTITLE_STYLE.size} onChange={size => setStyle({ size })} />
      <Slider label={t("字间距")} min={-10} max={40} step={0.5} unit="px" value={style.letterSpacing} defaultValue={0} onChange={letterSpacing => setStyle({ letterSpacing })} />
      <Slider label={t("行高")} min={0.8} max={3} step={0.05} value={style.lineHeight} defaultValue={DEFAULT_SUBTITLE_STYLE.lineHeight} onChange={lineHeight => setStyle({ lineHeight })} />
      <div className="segmented subtitle-align" role="radiogroup" aria-label={t("对齐")}>
        {([["left", AlignLeft, "左对齐"], ["center", AlignCenter, "居中"], ["right", AlignRight, "右对齐"]] as const).map(([value, Icon, label]) => (
          <button key={value} role="radio" aria-checked={style.align === value} aria-label={t(label)} title={t(label)}
            className={style.align === value ? "selected" : ""} onClick={() => setStyle({ align: value })}><Icon size={14} /></button>
        ))}
      </div>
      <label className="color-row">{t("文字颜色")}<ColorField label={t("文字颜色")} value={style.color} onLive={color => setStyle({ color }, "live")} onCommit={color => setStyle({ color }, "commit")} /></label>
      <h3>{t("描边")}</h3>
      <Slider label={t("描边宽度")} min={0} max={20} step={0.5} unit="px" value={style.strokeWidth} defaultValue={0} onChange={strokeWidth => setStyle({ strokeWidth })} />
      {style.strokeWidth > 0 && <label className="color-row">{t("描边颜色")}<ColorField label={t("描边颜色")} value={style.strokeColor} onLive={strokeColor => setStyle({ strokeColor }, "live")} onCommit={strokeColor => setStyle({ strokeColor }, "commit")} /></label>}
      <h3>{t("背景")}</h3>
      <label className="toggle-row"><span>{t("显示背景")}</span><input type="checkbox" checked={style.background} onChange={event => setStyle({ background: event.target.checked })} /><span className="toggle-track" /></label>
      {style.background && (
        <>
          <label className="color-row">{t("背景颜色")}<ColorField label={t("背景颜色")} value={style.backgroundColor} onLive={backgroundColor => setStyle({ backgroundColor }, "live")} onCommit={backgroundColor => setStyle({ backgroundColor }, "commit")} /></label>
          <Slider label={t("背景透明度")} min={0} max={100} step={1} unit="%" value={Math.round(style.backgroundOpacity * 100)} defaultValue={55} onChange={v => setStyle({ backgroundOpacity: v / 100 })} />
          <Slider label={t("内边距")} min={0} max={80} step={1} unit="px" value={style.padding} defaultValue={DEFAULT_SUBTITLE_STYLE.padding} onChange={padding => setStyle({ padding })} />
          <Slider label={t("圆角")} min={0} max={80} step={1} unit="px" value={style.radius} defaultValue={DEFAULT_SUBTITLE_STYLE.radius} onChange={radius => setStyle({ radius })} />
        </>
      )}
      <h3>{t("阴影")}</h3>
      <label className="toggle-row"><span>{t("显示阴影")}</span><input type="checkbox" checked={style.shadow} onChange={event => setStyle({ shadow: event.target.checked })} /><span className="toggle-track" /></label>
      {style.shadow && <Slider label={t("阴影模糊")} min={0} max={40} step={1} unit="px" value={style.shadowBlur} defaultValue={8} onChange={shadowBlur => setStyle({ shadowBlur })} />}
      <h3>{t("位置")}</h3>
      <div className="segmented subtitle-positions">
        {POSITIONS.map(position => (
          <button key={position.label} className={Math.abs(style.y - position.y) < 0.01 && Math.abs(style.x - position.x) < 0.01 ? "selected" : ""}
            onClick={() => setStyle({ x: position.x, y: position.y })}>{t(position.label)}</button>
        ))}
      </div>
      <Slider label={t("水平位置")} min={0} max={100} step={0.5} unit="%" value={Number((style.x * 100).toFixed(2))} defaultValue={50} onChange={v => setStyle({ x: v / 100 })} />
      <Slider label={t("垂直位置")} min={0} max={100} step={0.5} unit="%" value={Number((style.y * 100).toFixed(2))} defaultValue={88} onChange={v => setStyle({ y: v / 100 })} />
      <Slider label={t("最大宽度")} min={10} max={100} step={1} unit="%" value={Number((style.maxWidth * 100).toFixed(2))} defaultValue={80} onChange={v => setStyle({ maxWidth: v / 100 })} />
      <p className="fine-print">{t("拖动画面中的字幕可调整当前字幕的位置。蓝色虚线标出最大宽度，文字超过此宽度时自动换行。")}</p>
    </div>
  );
}
