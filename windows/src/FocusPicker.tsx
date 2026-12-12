// A 2D position pad (zoom focus, clip position) with exact numbers, reset,
// Shift to lock dragging to one axis and snapping to the centre and thirds.
import { useRef, useState, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { t } from "./i18n";

export interface FocusPoint { x: number; y: number }

/** Lines the point snaps to, as fractions. */
export const SNAP_LINES = [1 / 3, 0.5, 2 / 3];
/** Snap distance in pad pixels. */
const SNAP_PX = 6;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Snap one coordinate to the nearest guide within `threshold` (a fraction). */
export function snapValue(value: number, threshold: number): { value: number; line: number | null } {
  let best: number | null = null;
  for (const line of SNAP_LINES)
    if (Math.abs(value - line) <= threshold && (best === null || Math.abs(value - line) < Math.abs(value - best))) best = line;
  return best === null ? { value, line: null } : { value: best, line: best };
}

/**
 * The point for a pointer position while dragging. `start` is where the drag
 * began; with `lock` the move follows only its dominant axis.
 */
export function dragPoint(
  pointer: FocusPoint, start: FocusPoint | null,
  options: { lock: boolean; snap: boolean; size: { width: number; height: number } },
): { point: FocusPoint; guides: { x: number | null; y: number | null } } {
  let x = clamp01(pointer.x), y = clamp01(pointer.y);
  if (options.lock && start) {
    const horizontal = Math.abs(x - start.x) * options.size.width >= Math.abs(y - start.y) * options.size.height;
    if (horizontal) y = start.y; else x = start.x;
  }
  const guides = { x: null as number | null, y: null as number | null };
  if (options.snap) {
    const sx = snapValue(x, SNAP_PX / Math.max(1, options.size.width));
    const sy = snapValue(y, SNAP_PX / Math.max(1, options.size.height));
    x = sx.value; y = sy.value; guides.x = sx.line; guides.y = sy.line;
  }
  return { point: { x, y }, guides };
}

/** Percent shown in the number fields: one decimal. */
const percent = (value: number) => value * 100;

export default function FocusPicker({ value, onChange, className = "", label, disabled = false, children }: {
  value: FocusPoint;
  onChange: (point: FocusPoint) => void;
  className?: string;
  label: string;
  disabled?: boolean;
  /** Extra actions under the pad (e.g. aim at one screen). */
  children?: ReactNode;
}) {
  const start = useRef<FocusPoint | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const apply = (event: React.PointerEvent<HTMLDivElement>, first: boolean) => {
    const r = event.currentTarget.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const pointer = { x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height };
    if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return;
    const result = dragPoint(pointer, first ? null : start.current, { lock: event.shiftKey, snap: !event.altKey, size: r });
    if (first) start.current = result.point;
    setGuides(result.guides);
    onChange({x:Number(result.point.x.toFixed(4)),y:Number(result.point.y.toFixed(4))});
  };
  const original = useRef(0);
  const [draft, setDraft] = useState<{ axis: "x" | "y"; text: string } | null>(null);
  const set = (axis: "x" | "y", fraction: number) => {
    if (Number.isFinite(fraction)) onChange({ ...value, [axis]: clamp01(fraction) });
  };
  const skipBlur=useRef(false);
  const commit = () => { if (draft?.text.trim()) set(draft.axis, Number(draft.text.replace(",", ".")) / 100); setDraft(null); };
  const field = (axis: "x" | "y") => {
    const shown = String(percent(value[axis]));
    return (
      <label className="focus-picker-field">
        <span>{axis.toUpperCase()}</span>
        <input className="range-number" type="text" inputMode="decimal" disabled={disabled}
          aria-label={t("{axis} 位置（%）", { axis: axis.toUpperCase() })}
          value={draft?.axis === axis ? draft.text : shown}
          onFocus={event => { skipBlur.current=false; original.current=value[axis]; setDraft({ axis, text: shown }); event.currentTarget.select(); }}
          onChange={event => {
            const text = event.target.value;
            setDraft({ axis, text });
            if (text.trim()) set(axis, Number(text.replace(",", ".")) / 100);
          }}
          onBlur={()=>{if(!skipBlur.current)commit();skipBlur.current=false;}}
          onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); skipBlur.current=true; commit(); event.currentTarget.blur(); }
            else if (event.key === "Escape") { event.preventDefault(); skipBlur.current=true; set(axis, original.current); setDraft(null); event.currentTarget.blur(); }
            else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault(); setDraft(null);
              set(axis, value[axis] + (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 0.1 : 0.01));
            }
          }} />
        <small>%</small>
      </label>
    );
  };
  const centred = Math.abs(value.x - 0.5) < 5e-4 && Math.abs(value.y - 0.5) < 5e-4;
  return (
    <div className={`focus-picker-control ${className}`}>
      <div
        className={`focus-picker ${className}`}
        aria-label={label}
        aria-disabled={disabled}
        title={t("拖动定位；按住 Shift 锁定水平或垂直，按住 Alt 关闭吸附")}
        onPointerDown={event => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          apply(event, true);
        }}
        onPointerMove={event => {
          if (disabled || !event.buttons || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          apply(event, false);
        }}
        onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          start.current = null; setGuides({ x: null, y: null });
        }}
        onPointerCancel={() => { start.current = null; setGuides({ x: null, y: null }); }}
      >
        {guides.x !== null && <i className="focus-guide vertical" style={{ left: `${guides.x * 100}%` }} />}
        {guides.y !== null && <i className="focus-guide horizontal" style={{ top: `${guides.y * 100}%` }} />}
        <span style={{ left: `${value.x * 100}%`, top: `${value.y * 100}%` }} />
      </div>
      <div className="focus-picker-values">
        {/* Like the sliders: shown only when changed, in front of the values. */}
        <button type="button" className="range-reset" style={{ visibility: centred || disabled ? "hidden" : undefined }}
          title={t("复位到画面中心")} aria-label={t("复位到画面中心")} onClick={() => onChange({ x: 0.5, y: 0.5 })}>
          <RotateCcw size={11} />
        </button>
        {field("x")}
        {field("y")}
      </div>
      {children}
    </div>
  );
}
