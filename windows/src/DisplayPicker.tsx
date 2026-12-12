import { Check } from "lucide-react";
import { t } from "./i18n";
import type { CaptureSource } from "./model";

// Keep the recorder's IDs even when Windows enumerates the right screen first.
function layout(sources: CaptureSource[]) {
  const boxes = sources.map(({ x = NaN, y = NaN, width, height }) => ({ x, y, width, height }));
  const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y));
  const w = Math.max(...boxes.map(b => b.x + b.width)) - left;
  const h = Math.max(...boxes.map(b => b.y + b.height)) - top;
  const scale = Math.min(280 / w, 140 / h);
  // Mirrored, unknown or very small displays must remain individually selectable.
  if (!Number.isFinite(scale) || boxes.some((b, i) =>
    Math.min(b.width, b.height) * scale < 34 ||
    boxes.slice(0, i).some(a => a.x < b.x + b.width && b.x < a.x + a.width &&
      a.y < b.y + b.height && b.y < a.y + a.height))) return null;
  return {
    width: w * scale, aspectRatio: w / h,
    tiles: boxes.map(b => ({
      left: `${100 * (b.x - left) / w}%`, top: `${100 * (b.y - top) / h}%`,
      width: `${100 * b.width / w}%`, height: `${100 * b.height / h}%`,
    })),
  };
}

export default function DisplayPicker({ sources, selected, extras = [], region, disabled, onSelect, onToggle }: {
  sources: CaptureSource[];
  selected?: string;
  extras?: string[];
  region: boolean;
  disabled: boolean;
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}) {
  const map = layout(sources);
  const screens = sources.map((s, i) => {
    const nativeNumber = /^Display (\d+)(?: \(Primary\))?$/.exec(s.name)?.[1];
    const number = nativeNumber ?? String(i + 1);
    const primary = s.name.includes("(Primary)");
    const label = [t("屏幕 {number}", { number }), !nativeNumber && s.name, primary && t("系统主屏"),
      s.width && s.height && `${s.width} × ${s.height}`].filter(Boolean).join(" · ");
    return { id: s.id, number, primary, label };
  });
  const active = screens.find(s => s.id === selected);
  const hint = region ? t("点击屏幕框选区域") : t("点击屏幕选择录制目标");
  return <div className="display-picker">
    <div className="display-hint">{hint}{!map && ` · ${t("按编号显示")}`}</div>
    <div className={map ? "display-map" : "display-grid"} role="group" aria-label={hint}
      style={map ? { width: map.width, aspectRatio: map.aspectRatio } : undefined}>
      {screens.map((s, i) => <button key={s.id} type="button" role="menuitemradio"
        className="display-tile" style={map?.tiles[i]} disabled={disabled}
        aria-label={s.label} title={s.label} aria-checked={selected === s.id}
        data-extra={extras.includes(s.id)} onClick={() => { if (!disabled) onSelect(s.id); }}>
        <span>{s.number}</span>
        {s.primary && <i aria-hidden="true" />}
        {extras.includes(s.id) && <Check size={12} aria-hidden="true" />}
      </button>)}
    </div>
    {active && <div className="display-detail">{active.label}</div>}
    {!region && active && screens.length > 1 &&
      <div className="recorder-screen-group" role="group" aria-label={t("同时录制其他显示器")}>
        {t("同步录制")}
        {screens.filter(s => s.id !== selected).map(s => {
          const checked = extras.includes(s.id);
          const locked = disabled || (!checked && extras.length >= 3);
          return <button key={s.id} type="button" role="menuitemcheckbox" aria-checked={checked}
            aria-label={t("同时录制 {name}", { name: s.label })} title={s.label}
            disabled={locked} onClick={() => { if (!locked) onToggle(s.id); }}>
            {checked && <Check size={13} />} {s.number}
          </button>;
        })}
      </div>}
  </div>;
}
