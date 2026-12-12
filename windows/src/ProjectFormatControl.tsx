import { useEffect, useMemo, useState } from "react";
import { BookmarkPlus, Trash2 } from "lucide-react";
import { projectSources } from "./projectSources";
import type { Project } from "./model";
import {
  FORMAT_PRESETS, FPS_OPTIONS, formatRatioLabel, loadCustomPresets, matchPreset, normalizeFormat,
  projectFormat, saveCustomPresets, setProjectFormat, type FormatPreset,
} from "./projectFormat";
import { t } from "./i18n";
import { Dropdown } from "./ui/Dropdown";

/** Project format (resolution and frame rate), shown above the Canvas tabs. */
export default function ProjectFormatControl({ project, edit, sourceId, stickerId, segmentId }: { project: Project | null; edit: (fn: (p: Project) => void) => void; sourceId?: string | null; stickerId?: string | null; segmentId?: string }) {
  const clip = project?.segments.find(s => s.id === segmentId);
  const sticker = project?.stickers?.find(s => s.id === stickerId);
  const selected = project ? sourceId ? [...projectSources(project), ...(project.mediaAssets || [])].find(s => s.id === sourceId)
    : sticker?.mediaSourceId ? project.sources?.find(s=>s.id===sticker.mediaSourceId) : sticker ? project.mediaAssets?.find(a => a.sourcePath === sticker.sourcePath)
    : clip ? projectSources(project).find(s => s.id === (clip.sourceId || project.id)) : null : null;
  const format = project ? projectFormat(project) : null;
  const [custom, setCustom] = useState<FormatPreset[]>(() => loadCustomPresets());
  const presets = useMemo(() => [...FORMAT_PRESETS, ...custom], [custom]);
  const [width, setWidth] = useState(String(format?.width ?? ""));
  const [height, setHeight] = useState(String(format?.height ?? ""));
  useEffect(() => { setWidth(String(format?.width ?? "")); setHeight(String(format?.height ?? "")); }, [format?.width, format?.height]);
  const match = format ? matchPreset(format, presets) : undefined;
  const groups = useMemo(() => {
    const result: { group: string; items: FormatPreset[] }[] = [];
    for (const preset of presets) {
      const entry = result.find(item => item.group === preset.group);
      if (entry) entry.items.push(preset); else result.push({ group: preset.group, items: [preset] });
    }
    return result;
  }, [presets]);
  const apply = (value: Parameters<typeof setProjectFormat>[1]) => edit(p => setProjectFormat(p, value));
  const previewSize = (w: string, h: string) => {
    if (!/^\d+$/.test(w) || !/^\d+$/.test(h)) return;
    const next = normalizeFormat({ width: Number(w), height: Number(h), fps: format?.fps });
    // Keep partial or odd dimensions editable until blur normalizes the pair.
    if (next && next.width === Number(w) && next.height === Number(h) &&
        (next.width !== format?.width || next.height !== format?.height)) apply(next);
  };
  const commitSize = () => {
    const next = normalizeFormat({ width: Number(width), height: Number(height), fps: format?.fps });
    if (next && format && (next.width !== format.width || next.height !== format.height)) apply({ width: next.width, height: next.height });
    else { setWidth(String(format?.width ?? "")); setHeight(String(format?.height ?? "")); }
  };
  const [naming, setNaming] = useState<string | null>(null);
  const savePreset = () => {
    const name = naming?.trim();
    setNaming(null);
    if (!format || !name) return;
    const next = [...custom.filter(item => item.name !== name), { ...format, id: `custom-${Date.now()}`, name, group: "自定义预设", custom: true }];
    setCustom(next); saveCustomPresets(next);
  };
  const removePreset = (preset: FormatPreset) => {
    const next = custom.filter(item => item.id !== preset.id);
    setCustom(next); saveCustomPresets(next);
  };
  return (
    <section className="project-format" aria-label={t("项目规格")}>
      <p className="inspector-scope">{t("作用于整个项目")}</p>
      <div className="property-label">{t("项目规格")}<span>{format ? `${formatRatioLabel(format)} · ${format.fps} fps` : "—"}</span></div>
      <button className="button match-selected" disabled={!selected?.width || !selected?.height} onClick={() => { if (selected?.width && selected.height) apply({ width: selected.width, height: selected.height }); }}>{t("匹配所选")}{selected?.width && selected.height ? ` · ${selected.width}×${selected.height}` : ""}</button>
      <div className="project-format-row">
        <Dropdown label={t("格式预设")} disabled={!project} value={match ? match.id : "custom"} className="grow"
          options={[
            ...groups.flatMap(({ group, items }) => items.map(preset => ({ value: preset.id, group: t(group),
              label: `${t(preset.name)} · ${preset.width}×${preset.height}${preset.custom ? ` · ${preset.fps}fps` : ""}` }))),
            ...(match ? [] : [{ value: "custom", label: format ? `${t("自定义")} · ${format.width}×${format.height}` : t("自定义") }]),
          ]}
          onChange={id => { const preset = presets.find(item => item.id === id); if (preset) apply({ width: preset.width, height: preset.height, ...(preset.custom ? { fps: preset.fps } : {}) }); }} />
        <button type="button" className="icon-button" disabled={!project} title={t("保存为预设")} aria-label={t("保存为预设")} onClick={() => format && setNaming(`${format.width}×${format.height} ${format.fps}fps`)}><BookmarkPlus size={14} /></button>
        {match?.custom && <button type="button" className="icon-button" title={t("删除预设")} aria-label={t("删除预设")} onClick={() => removePreset(match)}><Trash2 size={14} /></button>}
      </div>
      {naming !== null && (
        <form className="project-format-row" onSubmit={event => { event.preventDefault(); savePreset(); }}>
          <input aria-label={t("预设名称")} autoFocus value={naming} maxLength={40} onChange={event => setNaming(event.target.value)}
            onKeyDown={event => { if (event.key === "Escape") setNaming(null); }} />
          <button type="submit" className="button" disabled={!naming.trim()}>{t("保存")}</button>
          <button type="button" className="text-button" onClick={() => setNaming(null)}>{t("取消")}</button>
        </form>
      )}
      <form className="project-format-row" onSubmit={event => { event.preventDefault(); commitSize(); }}>
        <input aria-label={t("项目宽度")} inputMode="numeric" disabled={!project} value={width} onChange={event => { setWidth(event.target.value); previewSize(event.target.value, height); }} onBlur={commitSize} />
        <span>×</span>
        <input aria-label={t("项目高度")} inputMode="numeric" disabled={!project} value={height} onChange={event => { setHeight(event.target.value); previewSize(width, event.target.value); }} onBlur={commitSize} />
        <Dropdown label={t("帧率")} disabled={!project} value={format?.fps ?? 30} className="fps"
          options={[...new Set([...FPS_OPTIONS, format?.fps ?? 30])].sort((a, b) => a - b).map(fps => ({ value: fps, label: `${fps} fps` }))}
          onChange={fps => apply({ fps })} />
      </form>
    </section>
  );
}
