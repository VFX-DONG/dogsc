import { useRef, useState, type ReactNode } from "react";
import { Link2, RotateCcw, Unlink2 } from "lucide-react";
import { t } from "../../i18n";
import { isModifiedValue, normalizeNumeric, type NumberFormat } from "./format";
import { NumberField } from "./NumberField";

export interface Vec2Value {
  x: number;
  y: number;
}

const PAD_SNAP_GUIDES = [0, 1 / 3, 0.5, 2 / 3, 1];
const PAD_SNAP_PX = 6;

function snapCoordinate(value: number, size: number) {
  const threshold = PAD_SNAP_PX / Math.max(size, 1);
  let best = value;
  let guide: number | null = null;
  let bestDist = threshold;
  for (const target of PAD_SNAP_GUIDES) {
    const dist = Math.abs(value - target);
    if (dist <= bestDist) {
      bestDist = dist;
      best = target;
      guide = target;
    }
  }
  return { value: best, guide };
}

export interface Vec2FieldProps {
  label: string;
  value: Vec2Value;
  onChange: (value: Vec2Value) => void;
  onCommit?: (value: Vec2Value) => void;
  defaultValue?: Vec2Value;
  format?: NumberFormat;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  displayScale?: number;
  unit?: string;
  prefixX?: string;
  prefixY?: string;
  /** Render a link/unlink toggle directly between X and Y inputs. */
  lockable?: boolean;
  defaultLocked?: boolean;
  /** Render an interactive 2D positioning pad beneath the X/Y inputs. */
  showPad?: boolean;
  padMin?: number;
  padMax?: number;
  disabled?: boolean;
  children?: ReactNode;
}

export function Vec2Field({
  label,
  value,
  onChange,
  onCommit,
  defaultValue,
  format = "float",
  min,
  max,
  step,
  decimals,
  displayScale = 1,
  unit,
  prefixX = "X",
  prefixY = "Y",
  lockable = false,
  defaultLocked = false,
  showPad = false,
  padMin = 0,
  padMax = 1,
  disabled = false,
  children,
}: Vec2FieldProps) {
  const [locked, setLocked] = useState(defaultLocked);
  const [padDragging, setPadDragging] = useState(false);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const padRef = useRef<HTMLDivElement>(null);
  const dragOrigin = useRef<Vec2Value | null>(null);
  const lastPadValue = useRef<Vec2Value>(value);

  const spec = { format, min, max, step, decimals, displayScale, unit };
  const modified =
    defaultValue !== undefined &&
    (isModifiedValue(value.x, defaultValue.x) ||
      isModifiedValue(value.y, defaultValue.y));

  const updateAxis = (axis: "x" | "y", nextAxisValue: number, commit: boolean) => {
    if (!locked) {
      const next = { ...value, [axis]: nextAxisValue };
      onChange(next);
      if (commit) onCommit?.(next);
      return;
    }
    const prevAxis = value[axis];
    const otherAxis = axis === "x" ? "y" : "x";
    const delta = nextAxisValue - prevAxis;
    const linked =
      normalizeNumeric(value[otherAxis] + delta, spec) ?? value[otherAxis];
    const next =
      axis === "x"
        ? { x: nextAxisValue, y: linked }
        : { x: linked, y: nextAxisValue };
    onChange(next);
    if (commit) onCommit?.(next);
  };

  const reset = () => {
    if (disabled || !defaultValue) return;
    onChange({ ...defaultValue });
    onCommit?.({ ...defaultValue });
  };

  const span = Math.max(1e-6, padMax - padMin);
  const padPercentX = Math.max(0, Math.min(100, ((value.x - padMin) / span) * 100));
  const padPercentY = Math.max(0, Math.min(100, ((value.y - padMin) / span) * 100));

  const applyPadPointer = (
    clientX: number,
    clientY: number,
    shiftKey: boolean,
    altKey: boolean,
  ) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    let nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    let ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    if (shiftKey && dragOrigin.current) {
      const ox = (dragOrigin.current.x - padMin) / span;
      const oy = (dragOrigin.current.y - padMin) / span;
      if (Math.abs(nx - ox) >= Math.abs(ny - oy)) ny = oy;
      else nx = ox;
    }
    let gx: number | null = null;
    let gy: number | null = null;
    if (!altKey) {
      const sx = snapCoordinate(nx, rect.width);
      const sy = snapCoordinate(ny, rect.height);
      nx = sx.value;
      ny = sy.value;
      gx = sx.guide;
      gy = sy.guide;
    }
    setGuides({ x: gx, y: gy });
    const mappedX = normalizeNumeric(padMin + nx * span, spec) ?? value.x;
    const mappedY = normalizeNumeric(padMin + ny * span, spec) ?? value.y;
    const next = { x: mappedX, y: mappedY };
    lastPadValue.current = next;
    onChange(next);
  };

  return (
    <div
      className={`insp-vec2-field ${modified ? "is-modified" : ""} ${disabled ? "is-disabled" : ""}`}
      role="group"
      aria-label={label}
    >
      <div className="insp-vec2-head">
        <span
          className="insp-vec2-label"
          onDoubleClick={defaultValue ? reset : undefined}
          title={defaultValue ? t("双击恢复默认") : undefined}
        >
          {label}
        </span>
        {defaultValue && (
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

      <div className={`insp-vec2-inputs ${lockable ? "has-link" : ""}`}>
        <NumberField
          prefix={prefixX}
          ariaLabel={`${label} ${prefixX}`}
          value={value.x}
          onChange={(x) => updateAxis("x", x, false)}
          onCommit={(x) => updateAxis("x", x, true)}
          defaultValue={defaultValue?.x}
          format={format}
          min={min}
          max={max}
          step={step}
          decimals={decimals}
          displayScale={displayScale}
          unit={unit}
          disabled={disabled}
        />
        {lockable && (
          <button
            type="button"
            className={`insp-vec2-link ${locked ? "is-linked" : ""}`}
            disabled={disabled}
            aria-pressed={locked}
            title={locked ? t("取消等比锁定") : t("等比锁定")}
            aria-label={locked ? t("取消等比锁定") : t("等比锁定")}
            onClick={() => setLocked((v) => !v)}
          >
            {locked ? <Link2 size={13} /> : <Unlink2 size={13} />}
          </button>
        )}
        <NumberField
          prefix={prefixY}
          ariaLabel={`${label} ${prefixY}`}
          value={value.y}
          onChange={(y) => updateAxis("y", y, false)}
          onCommit={(y) => updateAxis("y", y, true)}
          defaultValue={defaultValue?.y}
          format={format}
          min={min}
          max={max}
          step={step}
          decimals={decimals}
          displayScale={displayScale}
          unit={unit}
          disabled={disabled}
        />
      </div>

      {showPad && (
        <div className="insp-pad-wrap">
          <div
            ref={padRef}
            className="insp-pad"
            role="application"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-disabled={disabled || undefined}
            title={t("拖动定位；按住 Shift 锁定水平或垂直，按住 Alt 关闭吸附")}
            onPointerDown={(event) => {
              if (disabled || event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              dragOrigin.current = { ...value };
              setPadDragging(true);
              applyPadPointer(
                event.clientX,
                event.clientY,
                event.shiftKey,
                event.altKey,
              );
            }}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              applyPadPointer(
                event.clientX,
                event.clientY,
                event.shiftKey,
                event.altKey,
              );
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
              if (dragOrigin.current) {
                onCommit?.(lastPadValue.current);
                dragOrigin.current = null;
              }
              setPadDragging(false);
              setGuides({ x: null, y: null });
            }}
            onLostPointerCapture={() => {
              dragOrigin.current = null;
              setPadDragging(false);
              setGuides({ x: null, y: null });
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              const delta = (event.shiftKey ? 0.05 : 0.01) * span;
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                updateAxis("x", normalizeNumeric(value.x - delta, spec) ?? value.x, true);
              } else if (event.key === "ArrowRight") {
                event.preventDefault();
                updateAxis("x", normalizeNumeric(value.x + delta, spec) ?? value.x, true);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                updateAxis("y", normalizeNumeric(value.y - delta, spec) ?? value.y, true);
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                updateAxis("y", normalizeNumeric(value.y + delta, spec) ?? value.y, true);
              } else if (event.key === "Home" && defaultValue) {
                event.preventDefault();
                reset();
              }
            }}
          >
            {guides.x !== null && (
              <span
                className="insp-pad-guide is-v"
                style={{ left: `${guides.x * 100}%` }}
                aria-hidden
              />
            )}
            {guides.y !== null && (
              <span
                className="insp-pad-guide is-h"
                style={{ top: `${guides.y * 100}%` }}
                aria-hidden
              />
            )}
            <span
              className={`insp-pad-dot ${padDragging ? "is-dragging" : ""}`}
              style={{ left: `${padPercentX}%`, top: `${padPercentY}%` }}
            />
            {padDragging && (
              <span className="insp-pad-readout" aria-hidden>
                {prefixX} {Math.round(padPercentX)}% · {prefixY} {Math.round(padPercentY)}%
              </span>
            )}
          </div>
          {children && <div className="insp-pad-extra">{children}</div>}
        </div>
      )}
    </div>
  );
}
