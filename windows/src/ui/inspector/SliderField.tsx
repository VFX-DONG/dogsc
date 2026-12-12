import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Slider } from "radix-ui";
import { t } from "../../i18n";
import {
  isModifiedValue,
  normalizeNumeric,
  type NumberFormat,
  type ScrubPrecision,
} from "./format";
import { NumberField } from "./NumberField";

export interface SliderFieldProps {
  mixed?:boolean;onCancel?:()=>void;
  label: string;
  value: number;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  fineStep?: number;
  coarseStep?: number;
  format?: NumberFormat;
  decimals?: number;
  displayScale?: number;
  unit?: string;
  defaultValue?: number;
  disabled?: boolean;
  hint?: string;
  onSnap?: (raw: number, precision: ScrubPrecision) => number;
}

/**
 * Single-row DCC slider:
 * [Label] [────●── Slider] [Compact Scrubbable NumberField] [Fixed Reset Slot]
 */
export function SliderField({
  label,mixed=false,onCancel,
  value,
  onChange,
  onCommit,
  min,
  max,
  step,
  fineStep,
  coarseStep,
  format = "float",
  decimals,
  displayScale = 1,
  unit,
  defaultValue,
  disabled = false,
  hint,
  onSnap,
}: SliderFieldProps) {
  const effectiveStep =
    step ??
    (format === "int"
      ? 1
      : format === "percent" && displayScale === 1
        ? 1
        : format === "px" || format === "deg"
          ? 1
          : 0.01);
  const validRange =
    [min, max, effectiveStep].every(Number.isFinite) &&
    max > min &&
    effectiveStep > 0;
  const current = Number.isFinite(value) ? value : min;
  const modified = mixed || isModifiedValue(current, defaultValue);
  const spec = { format, min, max, step: effectiveStep, decimals, displayScale, unit };

  const [dragValue, setDragValue] = useState<number | null>(null);
  const frame = useRef(0);
  const pending = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (frame.current > 0) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const reset = () => {
    if (disabled || defaultValue === undefined) return;
    const next = normalizeNumeric(defaultValue, spec);
    if (next === null) return;
    if (mixed || next !== current) onChange(next);
    onCommit?.(next);
  };

  const defaultPercent =
    validRange && defaultValue !== undefined && defaultValue >= min && defaultValue <= max
      ? ((defaultValue - min) / (max - min)) * 100
      : null;

  const displayed = validRange
    ? Math.min(max, Math.max(min, dragValue ?? current))
    : 0;

  return (
    <div
      className={`insp-slider-row ${modified ? "is-modified" : ""} ${disabled ? "is-disabled" : ""}`}
      role="group"
      aria-label={label}
    >
      <span
        className="insp-slider-label"
        title={hint || (defaultValue !== undefined ? t("双击恢复默认") : label)}
        onDoubleClick={defaultValue !== undefined ? reset : undefined}
      >
        {label}
      </span>

      <Slider.Root
        className="insp-slider"
        disabled={disabled || !validRange}
        min={validRange ? min : 0}
        max={validRange ? max : 1}
        step={validRange ? effectiveStep : 1}
        value={[displayed]}
        onValueChange={([next]) => {
          if (!validRange) return;
          const base = normalizeNumeric(next, spec);
          if (base === null) return;
          const safe = onSnap ? onSnap(base, "normal") : base;
          setDragValue(safe);
          pending.current = safe;
          if (frame.current) return;
          frame.current = -1;
          const id = requestAnimationFrame(() => {
            frame.current = 0;
            setDragValue(null);
            if (pending.current !== null && pending.current !== current) {
              onChange(pending.current);
            }
            pending.current = null;
          });
          if (frame.current) frame.current = id;
        }}
        onPointerCancel={()=>{
          if(frame.current>0)cancelAnimationFrame(frame.current);
          frame.current=0;pending.current=null;setDragValue(null);onCancel?.();
        }}
        onValueCommit={([next]) => {
          if (!validRange) return;
          const base = normalizeNumeric(next, spec);
          if(base===null)return;
          const value=onSnap ? onSnap(base,"normal") : base;
          // Flush the last sample before committing. A later RAF would reopen the edit.
          if(frame.current>0)cancelAnimationFrame(frame.current);
          if(pending.current!==null && (mixed||value!==current))onChange(value);
          frame.current=0;pending.current=null;setDragValue(null);
          onCommit?.(value);
        }}
        onDoubleClick={reset}
      >
        <Slider.Track className="insp-slider-track">
          <Slider.Range className="insp-slider-range" />
          {defaultPercent !== null && (
            <span
              className="insp-slider-default-tick"
              style={{ left: `${defaultPercent}%` }}
              aria-hidden
            />
          )}
        </Slider.Track>
        <Slider.Thumb className="insp-slider-thumb" aria-label={label} />
      </Slider.Root>

      <NumberField mixed={mixed} onCancel={onCancel}
        value={dragValue ?? current}
        onChange={onChange}
        onCommit={onCommit}
        ariaLabel={t("{label}数值", { label })}
        format={format}
        min={min}
        max={max}
        step={effectiveStep}
        fineStep={fineStep}
        coarseStep={coarseStep}
        decimals={decimals}
        displayScale={displayScale}
        unit={unit}
        defaultValue={defaultValue}
        disabled={disabled}
        onSnap={onSnap}
        className="is-compact"
      />

      {defaultValue !== undefined && (
        <span className="insp-reset-slot">
          <button
            type="button"
            className={`insp-reset-btn ${modified ? "is-visible" : ""}`}
            disabled={disabled || !modified}
            tabIndex={modified && !disabled ? 0 : -1}
            title={t("恢复默认")}
            aria-label={t("{label}恢复默认", { label })}
            onClick={reset}
          >
            <RotateCcw size={11} />
          </button>
        </span>
      )}
    </div>
  );
}
