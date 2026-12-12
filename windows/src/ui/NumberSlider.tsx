import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Slider } from "radix-ui";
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
  return !Number.isFinite(step) || step <= 0 || step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
}

/** Clamp to the range and snap to the step, without float noise. */
export function sliderValue(raw: number, min: number, max: number, step: number) {
  if (![raw, min, max, step].every(Number.isFinite) || max < min || step <= 0) return null;
  const clamped = Math.min(max, Math.max(min, raw));
  const snapped = step > 0 ? min + Math.round((clamped - min) / step) * step : clamped;
  const next = Number(Math.min(max, Math.max(min, snapped)).toFixed(sliderDecimals(step)));
  return Number.isFinite(next) ? next : null;
}

/** Typed decimals are clamped but never quantized to the drag step. */
export function typedSliderValue(text: string, min: number, max: number, integer = false) {
  if (!text.trim()) return null;
  const value = Number(text.trim().replace(",", "."));
  if (![value, min, max].every(Number.isFinite) || max < min) return null;
  const clamped = Math.min(max, Math.max(min, value));
  return integer ? Math.round(clamped) : clamped;
}

/** Slider with a typed value field, label scrubbing and reset-to-default. */
export function NumberSlider({ label, value, onChange, min = 0, max = 1, step = 0.01, unit = "", defaultValue }: NumberSliderProps) {
  const validRange = [min, max, step].every(Number.isFinite) && max > min && step > 0;
  const current = Number.isFinite(value) ? value : Number.isFinite(min) ? min : 0;
  const [draft, setDraft] = useState<string | null>(null);
  const skipBlur = useRef(false);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const frame = useRef(0);
  const pendingValue = useRef<number | null>(null);
  useEffect(() => () => { if (frame.current > 0) cancelAnimationFrame(frame.current); }, []);
  const scrub = useRef<{ x: number; value: number; moved: boolean } | null>(null);
  const shown = String(current);
  const modified = defaultValue !== undefined && Math.abs(current - defaultValue) > Number.EPSILON * Math.max(1, Math.abs(current), Math.abs(defaultValue));
  const set = (raw: number) => { const next = sliderValue(raw, min, max, step); if (next !== null && next !== current) onChange(next); };
  const original = useRef(current);
  const commit = (cancel = false) => {
    const next = cancel ? original.current : draft === null ? current : typedSliderValue(draft, min, max) ?? original.current;
    if (next !== current) onChange(next);
    setDraft(null);
  };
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
            onFocus={event => { skipBlur.current = false; original.current = current; setDraft(shown); event.currentTarget.select(); }}
            onChange={event => {
              setDraft(event.target.value);
              const next = typedSliderValue(event.target.value, min, max);
              if (next !== null && next !== current) onChange(next);
            }}
            onBlur={() => { if (!skipBlur.current) commit(); skipBlur.current = false; }}
            onKeyDown={event => {
              if (event.key === "Enter") { event.preventDefault(); skipBlur.current = true; commit(); event.currentTarget.blur(); }
              else if (event.key === "Escape") { event.preventDefault(); skipBlur.current = true; commit(true); event.currentTarget.blur(); }
              else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault(); setDraft(null); nudge(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
              }
            }}
            onWheel={event => { if (document.activeElement === event.currentTarget) { setDraft(null); nudge(event.deltaY < 0 ? 1 : -1, event.shiftKey); } }} />
          {unit && <small>{unit}</small>}
        </span>
      </span>
      <Slider.Root className="graphite-slider" disabled={!validRange}
        min={validRange ? min : 0} max={validRange ? max : 1} step={validRange ? step : 1}
        value={[validRange ? Math.min(max, Math.max(min, dragValue ?? current)) : 0]}
        onValueChange={([next]) => {
          if (!validRange) return;
          const safe = sliderValue(next, min, max, step);
          if (safe === null) return;
          // While dragging, apply at most once per frame; the thumb follows immediately.
          setDragValue(safe);
          pendingValue.current = safe;
          if (frame.current) return;
          frame.current = -1;
          const id = requestAnimationFrame(() => {
            frame.current = 0;
            setDragValue(null);
            if (pendingValue.current !== null) set(pendingValue.current);
            pendingValue.current = null;
          });
          if (frame.current) frame.current = id;
        }}
        onDoubleClick={() => { if (defaultValue !== undefined) set(defaultValue); }}>
        <Slider.Track className="graphite-slider-track"><Slider.Range className="graphite-slider-range" /></Slider.Track>
        <Slider.Thumb className="graphite-slider-thumb" aria-label={label} />
      </Slider.Root>
    </div>
  );
}
