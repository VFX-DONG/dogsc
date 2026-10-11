import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { t } from "../i18n";

export interface NumberSliderProps {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** When set, a changed value shows a dot and a reset button; double-clicking the label also resets. */
  defaultValue?: number;
}

export function sliderDecimals(step: number) {
  return step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
}

/** Clamp to the range and snap to the step, without float noise. */
export function sliderValue(raw: number, min: number, max: number, step: number) {
  if (!Number.isFinite(raw)) return null;
  const clamped = Math.min(max, Math.max(min, raw));
  const snapped = step > 0 ? min + Math.round((clamped - min) / step) * step : clamped;
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(sliderDecimals(step)));
}

/** Slider with a typed value field, label scrubbing and reset-to-default. */
export function NumberSlider({ label, value, onChange, min = 0, max = 1, step = 0.01, unit = "", defaultValue }: NumberSliderProps) {
  const current = Number.isFinite(value) ? value : min;
  const [draft, setDraft] = useState<string | null>(null);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const frame = useRef(0);
  const pendingValue = useRef<number | null>(null);
  useEffect(() => () => { if (frame.current > 0) cancelAnimationFrame(frame.current); }, []);
  const scrub = useRef<{ x: number; value: number; moved: boolean } | null>(null);
  const decimals = sliderDecimals(step);
  const shown = Number(current.toFixed(decimals)).toString();
  const modified = defaultValue !== undefined && Math.abs(current - defaultValue) > step / 2;
  const set = (raw: number) => { const next = sliderValue(raw, min, max, step); if (next !== null && next !== current) onChange(next); };
  const commit = () => { if (draft !== null) set(Number(draft.replace(",", "."))); setDraft(null); };
  const nudge = (direction: number, large: boolean) => set(current + direction * step * (large ? 10 : 1));
  return (
    <div className={`range-control ${modified ? "is-modified" : ""}`} role="group" aria-label={label}>
      <span>
        <em className="range-label" title={defaultValue !== undefined ? t("左右拖动调整，双击恢复默认") : t("左右拖动调整")}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            scrub.current = { x: event.clientX, value: current, moved: false };
          }}
          onPointerMove={event => {
            const start = scrub.current;
            if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const dx = event.clientX - start.x;
            if (!start.moved && Math.abs(dx) < 3) return;
            start.moved = true;
            set(start.value + dx * (max - min) / (event.shiftKey ? 2000 : 200));
          }}
          onPointerUp={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            scrub.current = null;
          }}
          onDoubleClick={event => { event.preventDefault(); if (defaultValue !== undefined) set(defaultValue); }}>
          {label}
          {modified && <i className="range-modified" aria-hidden />}
        </em>
        <span className="range-value">
          {modified && (
            <button type="button" className="range-reset" title={t("恢复默认")} aria-label={t("{label}恢复默认", { label })}
              onClick={event => { event.preventDefault(); set(defaultValue!); }}>
              <RotateCcw size={11} />
            </button>
          )}
          <input className="range-number" type="text" inputMode="decimal" aria-label={t("{label}数值", { label })}
            value={draft ?? shown}
            onFocus={event => { setDraft(shown); event.currentTarget.select(); }}
            onChange={event => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={event => {
              if (event.key === "Enter") { event.preventDefault(); commit(); event.currentTarget.blur(); }
              else if (event.key === "Escape") { event.preventDefault(); setDraft(null); event.currentTarget.blur(); }
              else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault(); setDraft(null); nudge(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
              }
            }}
            onWheel={event => { if (document.activeElement === event.currentTarget) { setDraft(null); nudge(event.deltaY < 0 ? 1 : -1, event.shiftKey); } }} />
          {unit && <small>{unit}</small>}
        </span>
      </span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={dragValue ?? current}
        onChange={event => {
          // While dragging, apply at most once per frame; the thumb follows immediately.
          const next = +event.target.value;
          setDragValue(next);
          pendingValue.current = next;
          if (frame.current) return;
          frame.current = -1;
          const id = requestAnimationFrame(() => {
            frame.current = 0;
            setDragValue(null);
            if (pendingValue.current !== null) onChange(pendingValue.current);
            pendingValue.current = null;
          });
          if (frame.current) frame.current = id;
        }}
        onDoubleClick={() => { if (defaultValue !== undefined) set(defaultValue); }} />
    </div>
  );
}
