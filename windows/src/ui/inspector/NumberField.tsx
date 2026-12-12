import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import {
  defaultUnitFor,
  formatNumeric,
  isModifiedValue,
  normalizeNumeric,
  parseNumeric,
  resolveStepLadder,
  type NumericSpec,
  type ScrubPrecision,
} from "./format";

export interface NumberFieldProps extends NumericSpec {
  mixed?: boolean;
  onCancel?:()=>void;
  value: number;
  onChange: (value: number) => void;
  /** Optional commit hook invoked on blur, Enter, keyboard step or drag release. */
  onCommit?: (value: number) => void;
  ariaLabel: string;
  /** Compact leading token inside the box (e.g. "X", "Y", "W", "H"). */
  prefix?: string;
  defaultValue?: number;
  disabled?: boolean;
  /** Optional custom snapper invoked during dragging/nudging (e.g. integer tile count snapping). Typed input bypasses this. */
  onSnap?: (raw: number, precision: ScrubPrecision) => number;
  className?: string;
}

function precisionFromModifiers(shiftKey: boolean, ctrlKey: boolean, metaKey: boolean): ScrubPrecision {
  if (shiftKey) return "fine";
  if (ctrlKey || metaKey) return "coarse";
  return "normal";
}

/**
 * DCC numeric input with 3-tier scrubbing:
 * - LMB drag: normal precision step
 * - Shift + LMB drag: fine precision (1/10x, e.g. 0.001 for 0..1 floats)
 * - Ctrl + LMB drag: coarse snapped step (10x, or 15° for angles)
 * Incremental per-frame accumulation ensures smooth gear-shifting mid-drag with zero jumps.
 */
export function NumberField({
  value, mixed=false, onCancel,
  onChange,
  onCommit,
  ariaLabel,
  prefix,
  format = "float",
  min,
  max,
  step,
  fineStep,
  coarseStep,
  decimals,
  displayScale = 1,
  unit,
  defaultValue,
  disabled = false,
  onSnap,
  className = "",
}: NumberFieldProps) {
  const spec: NumericSpec = {
    format,
    min,
    max,
    step,
    fineStep,
    coarseStep,
    decimals,
    displayScale,
    unit,
  };
  const ladder = resolveStepLadder(spec);
  const resolvedUnit = unit ?? defaultUnitFor(format);
  const current = Number.isFinite(value) ? value : min ?? 0;
  const shown = mixed ? "" : formatNumeric(current, spec);
  const modified = isModifiedValue(current, defaultValue);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(shown);
  const [scrubMode, setScrubMode] = useState<ScrubPrecision | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipBlur = useRef(false);
  const scrub = useRef<{
    startX: number;
    lastX: number;
    accumulated: number;
    lastCommitted: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!editing) setDraft(shown);
  }, [shown, editing]);

  const original = useRef(current);
  const changed = useRef(false);
  const previewDraft = (text: string) => {
    setDraft(text);
    const parsed = parseNumeric(text, spec);
    if (parsed !== null && (mixed || parsed !== current)) {
      changed.current = true;
      onChange(parsed);
    }
  };
  const commitDraft = (cancel = false) => {
    const parsed = cancel ? null : parseNumeric(draft, spec);
    const next = parsed ?? original.current;
    setEditing(false);
    if(changed.current && parsed===null && onCancel){onCancel();changed.current=false;return}
    if (changed.current) {
      if (next !== current) onChange(next);
      onCommit?.(next);
    }
    changed.current = false;
  };

  const enterEditing = () => {
    if (disabled) return;
    skipBlur.current = false;
    original.current = current;
    changed.current = false;
    setDraft(shown);
    setEditing(true);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  };

  const nudge = (direction: number, precision: ScrubPrecision) => {
    if (disabled) return;
    const stepSize = ladder[precision];
    const base = normalizeNumeric(current + direction * stepSize, spec, precision);
    if (base === null) return;
    const next = onSnap ? onSnap(base, precision) : base;
    setDraft(formatNumeric(next, spec));
    if (next !== current) onChange(next);
    if (editing) changed.current = true;
    else onCommit?.(next);
  };

  const fillRatio =
    min !== undefined && max !== undefined && Number.isFinite(max - min) && max > min
      ? Math.max(0, Math.min(1, (current - min) / (max - min)))
      : null;

  /** Pixels of mouse travel per 1 step for each precision tier. */
  const pixelsPerStep = (mode: ScrubPrecision): number => {
    if (format === "int" && mode === "fine") return 18;
    if (mode === "fine") return 8;
    if (mode === "coarse") return 14;
    if (min !== undefined && max !== undefined && max > min) {
      const totalSteps = (max - min) / ladder.normal;
      if (totalSteps > 0) return Math.max(1.5, Math.min(10, 220 / totalSteps));
    }
    return 4;
  };

  const scrubbing = scrubMode !== null;
  const cancelScrub=()=>{
    if(!scrub.current)return;
    const moved=scrub.current.moved;
    scrub.current=null;setScrubMode(null);
    if(!moved)return;
    if(onCancel)onCancel();
    else {onChange(original.current);onCommit?.(original.current)}
  };
  useEffect(()=>{
    if(!scrubbing)return;
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=="Escape")return;
      event.preventDefault();event.stopImmediatePropagation();cancelScrub();
    };
    window.addEventListener("keydown",escape,true);
    return ()=>window.removeEventListener("keydown",escape,true);
  });

  return (
    <div
      className={`insp-number-field ${modified ? "is-modified" : ""} ${editing ? "is-editing" : ""} ${scrubbing ? `is-scrubbing is-tier-${scrubMode}` : ""} ${disabled ? "is-disabled" : ""} ${className}`}
      title={
        !editing && !disabled
          ? t("左键拖动调值（Shift 精细 · Ctrl 粗调），单击输入")
          : undefined
      }
      onPointerDown={(event) => {
        if (disabled || event.button !== 0) return;
        if (editing && event.target === inputRef.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        original.current=current;
        scrub.current = {
          startX: event.clientX,
          lastX: event.clientX,
          accumulated: current,
          lastCommitted: current,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const state = scrub.current;
        if (!state || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        if (!state.moved && Math.abs(event.clientX - state.startX) < 3) return;
        const mode = precisionFromModifiers(event.shiftKey, event.ctrlKey, event.metaKey);
        if (!state.moved) {
          state.moved = true;
          state.lastX = event.clientX;
          setScrubMode(mode);
          return;
        }
        if (scrubMode !== mode) setScrubMode(mode);
        const dx = event.clientX - state.lastX;
        state.lastX = event.clientX;
        if (dx === 0) return;

        const delta = (dx / pixelsPerStep(mode)) * ladder[mode];
        state.accumulated =
          min !== undefined && max !== undefined
            ? Math.max(min, Math.min(max, state.accumulated + delta))
            : state.accumulated + delta;

        const base = normalizeNumeric(state.accumulated, spec, mode);
        const next = base !== null && onSnap ? onSnap(base, mode) : base;
        if (next !== null && next !== state.lastCommitted) {
          state.lastCommitted = next;
          onChange(next);
        }
      }}
      onPointerUp={(event) => {
        const state = scrub.current;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        scrub.current = null;
        setScrubMode(null);
        if (!state) return;
        if (state.moved) {
          onCommit?.(state.lastCommitted);
        } else {
          enterEditing();
        }
      }}
      onPointerCancel={cancelScrub}
      onLostPointerCapture={cancelScrub}
    >
      {!mixed && fillRatio !== null && (
        <span
          className="insp-number-meter"
          style={{ transform: `scaleX(${fillRatio})` }}
          aria-hidden
        />
      )}
      {prefix && <span className="insp-number-prefix">{prefix}</span>}
      {editing ? (
        <input
          ref={inputRef}
          className="insp-number-input"
          type="text"
          inputMode={format === "int" ? "numeric" : "decimal"}
          aria-label={ariaLabel}
          disabled={disabled}
          data-escape-cancels-edit
          placeholder={mixed?"—":undefined}
          value={draft}
          onChange={(event) => previewDraft(event.target.value)}
          onBlur={() => {
            if (!skipBlur.current) commitDraft();
            skipBlur.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              skipBlur.current = true;
              commitDraft();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              skipBlur.current = true;
              commitDraft(true);
              event.currentTarget.blur();
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              nudge(
                event.key === "ArrowUp" ? 1 : -1,
                precisionFromModifiers(event.shiftKey, event.ctrlKey, event.metaKey),
              );
            }
          }}
          onWheel={(event) => {
            if (document.activeElement === event.currentTarget) {
              event.preventDefault();
              nudge(
                event.deltaY < 0 ? 1 : -1,
                precisionFromModifiers(event.shiftKey, event.ctrlKey, event.metaKey),
              );
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="insp-number-display"
          aria-label={ariaLabel}
          disabled={disabled}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              enterEditing();
            } else if (event.key === "ArrowUp" || event.key === "ArrowRight") {
              event.preventDefault();
              nudge(1, precisionFromModifiers(event.shiftKey, event.ctrlKey, event.metaKey));
            } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
              event.preventDefault();
              nudge(-1, precisionFromModifiers(event.shiftKey, event.ctrlKey, event.metaKey));
            } else if (/^[0-9.\-]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
              event.preventDefault();
              skipBlur.current = false;
              original.current = current;
              changed.current = false;
              previewDraft(event.key);
              setEditing(true);
              requestAnimationFrame(() => {
                const el = inputRef.current;
                if (!el) return;
                el.focus();
                el.setSelectionRange(1, 1);
              });
            }
          }}
        >
          {mixed?"—":shown}
        </button>
      )}
      {resolvedUnit && <span className="insp-number-unit">{resolvedUnit}</span>}
    </div>
  );
}
