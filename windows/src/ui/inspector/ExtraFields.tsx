import { useEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Pipette, type LucideIcon } from "lucide-react";
import { t } from "../../i18n";
import { InspectorRow } from "./InspectorLayout";

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

function getEyeDropper(): EyeDropperCtor | null {
  const ctor = (globalThis as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
  return typeof ctor === "function" ? ctor : null;
}

function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const [r, g, b] = cleaned;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return `#${cleaned}`.toLowerCase();
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const DEFAULT_SWATCHES = [
  "#ffffff",
  "#e5e8f0",
  "#96999f",
  "#1e2025",
  "#6ea2f5",
  "#3dc7d6",
  "#44b37e",
  "#e6a944",
  "#e55b5b",
  "#a87be8",
] as const;

export interface ColorFieldProps {
  mixed?: boolean;
  onCancel?: () => void;
  label: string;
  value: string;
  onChange: (hex: string) => void;
  onCommit?: (hex: string) => void;
  defaultValue?: string;
  swatches?: readonly string[];
  disabled?: boolean;
  hint?: string;
}

/**
 * Built-in Pro DCC color picker:
 * - Inline row: color swatch trigger + editable Hex input + fixed reset slot
 * - Popover: interactive HSV saturation/value pad + Hue rainbow bar + quick swatches + RGB readout
 */
export function ColorField({
  mixed = false, onCancel,
  label,
  value,
  onChange,
  onCommit,
  defaultValue,
  swatches = DEFAULT_SWATCHES,
  disabled = false,
  hint,
}: ColorFieldProps) {
  const current = normalizeHex(value) ?? "#ffffff";
  const [r, g, b] = hexToRgb(current);
  const [parsedH, parsedS, parsedV] = rgbToHsv(r, g, b);

  // Preserve hue when color is desaturated/black so dragging Hue doesn't snap back to 0.
  const [hue, setHue] = useState(parsedH);
  const lastHexRef = useRef(current);
  lastHexRef.current = current;

  useEffect(() => {
    if (parsedS > 0.01 && parsedV > 0.01) setHue(parsedH);
  }, [parsedH, parsedS, parsedV]);

  const shown = mixed ? "" : current.toUpperCase();
  const [draft, setDraft] = useState(shown);
  const typingHex = useRef<string | null>(null);
  const [picking, setPicking] = useState(false);
  const skipBlur = useRef(false);
  const svRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const canEyeDrop = getEyeDropper() !== null;

  const pickFromScreen = async () => {
    const EyeDropperApi = getEyeDropper();
    if (!EyeDropperApi || disabled || picking) return;
    setPicking(true);
    try {
      const result = await new EyeDropperApi().open();
      const hex = normalizeHex(result?.sRGBHex || "");
      if (hex) {
        onChange(hex);
        onCommit?.(hex);
      }
    } catch {
      // User pressed Esc or cancelled picking.
    } finally {
      setPicking(false);
    }
  };

  useEffect(() => {
    if (typingHex.current === null) setDraft(shown);
  }, [shown]);

  const modified =
    defaultValue !== undefined &&
    (normalizeHex(defaultValue) ?? defaultValue.toLowerCase()) !== current;

  const emitHsv = (nextH: number, nextS: number, nextV: number, commit = false) => {
    const [nr, ng, nb] = hsvToRgb(nextH, nextS, nextV);
    const hex = rgbToHex(nr, ng, nb);
    lastHexRef.current = hex;
    if (mixed || hex !== current) onChange(hex);
    if (commit) onCommit?.(hex);
  };

  const updateSvPointer = (clientX: number, clientY: number) => {
    const box = svRef.current?.getBoundingClientRect();
    if (!box) return;
    const s = Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
    const v = Math.max(0, Math.min(1, 1 - (clientY - box.top) / Math.max(1, box.height)));
    emitHsv(hue, s, v, false);
  };

  const updateHuePointer = (clientX: number) => {
    const box = hueRef.current?.getBoundingClientRect();
    if (!box) return;
    const ratio = Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
    const nextH = ratio * 360;
    setHue(nextH);
    emitHsv(nextH, parsedS, parsedV, false);
  };

  const commitHex = (cancel = false) => {
    const original = typingHex.current ?? current;
    const next = cancel ? original : normalizeHex(draft) ?? original;
    typingHex.current = null;
    if ((cancel || !normalizeHex(draft)) && onCancel) {
      onCancel();
      setDraft(shown);
      return;
    }
    if (mixed || next !== current) onChange(next);
    onCommit?.(next);
    setDraft(next.toUpperCase());
  };

  return (
    <InspectorRow
      label={label}
      hint={hint}
      modified={modified}
      onReset={
        defaultValue !== undefined && !disabled
          ? () => {
              const target = normalizeHex(defaultValue) ?? defaultValue;
              onChange(target);
              onCommit?.(target);
            }
          : undefined
      }
    >
      <div className={`insp-color-field ${disabled ? "is-disabled" : ""}`}>
        <Popover.Root>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="insp-color-swatch"
              style={{ background: mixed ? "linear-gradient(135deg,#888 50%,#ddd 50%)" : current }}
              disabled={disabled}
              aria-label={t("选择{label}", { label })}
              title={t("选择颜色")}
            />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              className="insp-color-popover"
              side="left"
              align="start"
              sideOffset={8}
              collisionPadding={10}
            >
              {/* HSV Saturation / Value Pad */}
              <div
                ref={svRef}
                className="insp-color-sv"
                style={{ backgroundColor: `hsl(${hue}, 100%, 50%)` }}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  updateSvPointer(event.clientX, event.clientY);
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                  updateSvPointer(event.clientX, event.clientY);
                }}
                onPointerCancel={onCancel}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  onCommit?.(lastHexRef.current);
                }}
              >
                <span
                  className="insp-color-sv-cursor"
                  style={{
                    left: `${parsedS * 100}%`,
                    top: `${(1 - parsedV) * 100}%`,
                    background: current,
                  }}
                />
              </div>

              {/* Rainbow Hue Bar */}
              <div
                ref={hueRef}
                className="insp-color-hue"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  updateHuePointer(event.clientX);
                }}
                onPointerMove={(event) => {
                  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                  updateHuePointer(event.clientX);
                }}
                onPointerCancel={onCancel}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  onCommit?.(lastHexRef.current);
                }}
              >
                <span
                  className="insp-color-hue-thumb"
                  style={{ left: `${(hue / 360) * 100}%` }}
                />
              </div>

              {/* RGB + Hex Readout + Screen Eyedropper */}
              <div className="insp-color-meta">
                <span className="insp-color-preview-chip" style={{ background: current }} />
                <span className="insp-color-rgb">
                  RGB {r}, {g}, {b}
                </span>
                <span className="insp-color-code">{current.toUpperCase()}</span>
                <button
                  type="button"
                  className={`insp-color-pipette ${picking ? "is-active" : ""}`}
                  disabled={disabled || !canEyeDrop}
                  title={canEyeDrop ? t("屏幕吸色") : t("当前环境不支持屏幕吸色")}
                  aria-label={t("屏幕吸色")}
                  onClick={() => void pickFromScreen()}
                >
                  <Pipette size={12} />
                </button>
              </div>

              {/* Quick Swatches */}
              <div className="insp-color-swatches">
                {swatches.map((swatch) => {
                  const norm = normalizeHex(swatch) ?? swatch;
                  return (
                    <button
                      key={norm}
                      type="button"
                      className={`insp-color-dot ${!mixed && norm === current ? "is-selected" : ""}`}
                      style={{ background: norm }}
                      aria-label={norm}
                      onClick={() => {
                        onChange(norm);
                        onCommit?.(norm);
                      }}
                    />
                  );
                })}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        <input
          type="text"
          className="insp-color-hex"
          aria-label={`${label} Hex`}
          disabled={disabled}
          maxLength={7}
          data-escape-cancels-edit
          value={draft}
          placeholder={mixed ? "—" : undefined}
          onFocus={() => { typingHex.current = current; }}
          onChange={event => {
            const text = event.target.value;
            setDraft(text);
            const color = normalizeHex(text);
            if (color && (mixed || color !== current)) onChange(color);
          }}
          onBlur={() => {
            if (!skipBlur.current) commitHex();
            skipBlur.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              skipBlur.current = true;
              commitHex();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              skipBlur.current = true;
              commitHex(true);
              event.currentTarget.blur();
            }
          }}
        />
        <button
          type="button"
          className={`insp-color-pipette ${picking ? "is-active" : ""}`}
          disabled={disabled || !canEyeDrop}
          title={canEyeDrop ? t("屏幕吸色") : t("当前环境不支持屏幕吸色")}
          aria-label={t("屏幕吸色")}
          onClick={() => void pickFromScreen()}
        >
          <Pipette size={12} />
        </button>
      </div>
    </InspectorRow>
  );
}

export function TextField({
  label,
  value,
  onChange,
  onCommit,
  placeholder,
  maxLength,
  disabled = false,
  stacked = false,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
  disabled?: boolean;
  stacked?: boolean;
}) {
  const input = (
    <input
      type="text"
      className="insp-text-input"
      aria-label={label || placeholder}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      disabled={disabled}
      data-escape-cancels-edit
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => onCommit?.(value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          onCommit?.(value);
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );

  if (!label) return input;
  return (
    <InspectorRow label={label} stacked={stacked}>
      {input}
    </InspectorRow>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  onCommit,
  placeholder,
  rows = 3,
  disabled = false,
}: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
}) {
  const area = (
    <textarea
      className="insp-textarea"
      aria-label={label || placeholder}
      value={value}
      placeholder={placeholder}
      rows={rows}
      disabled={disabled}
      data-escape-cancels-edit
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => onCommit?.(value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );

  if (!label) return area;
  return (
    <InspectorRow label={label} stacked>
      {area}
    </InspectorRow>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="insp-empty">
      <div className="insp-empty-icon">
        <Icon size={20} strokeWidth={1.6} />
      </div>
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action && <div className="insp-empty-action">{action}</div>}
    </div>
  );
}
