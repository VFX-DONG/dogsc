import { useEffect, useMemo, useRef, useState } from "react";
import { ContextMenu } from "radix-ui";
import { ClipboardPaste, Copy, Play, RotateCcw } from "lucide-react";
import { t } from "../../i18n";
import type { BezierCurve, Easing, ElementCurve, MotionSettings } from "../../model";
import { bezierValue, CURVES, defaultMotion, eased } from "../../motion";
import { curveProgress } from "../../stickers";
import { transitionEase, type TransitionEasing } from "../../videoTransitions";
import { normalizeNumeric } from "./format";

export interface CurvePresetOption<T extends string = string> {
  id: T;
  label: string;
  sample: (x: number, customCurve: BezierCurve) => number;
  /** Cubic-bezier representation used when dragging handles from this preset or pasting cross-panel. */
  bezier?: BezierCurve;
  /** True for physics-based curves (like spring) that don't expose Bezier handles. */
  nonBezier?: boolean;
}

export interface CurveClipboardEntry {
  presetId: string;
  bezier: BezierCurve;
}

const LAST_CUSTOM_KEY = "dogsc-last-custom-curve-v1";
const CLIPBOARD_KEY = "dogsc-curve-clipboard-v1";

let memoryLastCustom: BezierCurve | null = null;
let memoryClipboard: CurveClipboardEntry | null = null;
const clipboardListeners = new Set<() => void>();

function validBezier(raw: unknown): BezierCurve | null {
  if (!raw || typeof raw !== "object") return null;
  const { x1, y1, x2, y2 } = raw as Record<string, unknown>;
  if (![x1, y1, x2, y2].every((v) => typeof v === "number" && Number.isFinite(v))) {
    return null;
  }
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  return {
    x1: clamp01(x1 as number),
    y1: clamp01(y1 as number),
    x2: clamp01(x2 as number),
    y2: clamp01(y2 as number),
  };
}

export function readLastCustomCurve(): BezierCurve {
  if (memoryLastCustom) return memoryLastCustom;
  try {
    const raw = globalThis.localStorage?.getItem(LAST_CUSTOM_KEY);
    if (raw) {
      const parsed = validBezier(JSON.parse(raw));
      if (parsed) {
        memoryLastCustom = parsed;
        return parsed;
      }
    }
  } catch {
    // Ignore storage errors.
  }
  return CURVES.cubic;
}

export function writeLastCustomCurve(curve: BezierCurve) {
  const safe = validBezier(curve);
  if (!safe) return;
  memoryLastCustom = safe;
  try {
    globalThis.localStorage?.setItem(LAST_CUSTOM_KEY, JSON.stringify(safe));
  } catch {
    // Ignore storage errors.
  }
}

export function readCurveClipboard(): CurveClipboardEntry | null {
  if (memoryClipboard) return memoryClipboard;
  try {
    const raw = globalThis.localStorage?.getItem(CLIPBOARD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { presetId?: unknown; bezier?: unknown };
      const bezier = validBezier(parsed?.bezier);
      if (typeof parsed?.presetId === "string" && bezier) {
        memoryClipboard = { presetId: parsed.presetId, bezier };
        return memoryClipboard;
      }
    }
  } catch {
    // Ignore storage errors.
  }
  return null;
}

export function writeCurveClipboard(entry: CurveClipboardEntry) {
  const bezier = validBezier(entry.bezier);
  if (!bezier) return;
  memoryClipboard = { presetId: entry.presetId, bezier };
  try {
    globalThis.localStorage?.setItem(CLIPBOARD_KEY, JSON.stringify(memoryClipboard));
  } catch {
    // Ignore storage errors.
  }
  try {
    const css = `cubic-bezier(${bezier.x1}, ${bezier.y1}, ${bezier.x2}, ${bezier.y2})`;
    void globalThis.navigator?.clipboard?.writeText?.(css);
  } catch {
    // Clipboard write is best-effort.
  }
  for (const listener of clipboardListeners) listener();
}

export function clearCurveClipboard() {
  memoryClipboard = null;
  try {
    globalThis.localStorage?.removeItem(CLIPBOARD_KEY);
  } catch {}
  for (const listener of clipboardListeners) listener();
}

/** Standard presets for Zoom, Screen 3D and Camera Motion. */
export function motionCurvePresets(
  motion: MotionSettings = defaultMotion,
): CurvePresetOption<Easing>[] {
  return [
    {
      id: "linear",
      label: "线性",
      sample: (x) => eased(x, "linear", CURVES.linear, motion),
      bezier: CURVES.linear,
    },
    {
      id: "quadratic",
      label: "二次平滑",
      sample: (x) => eased(x, "quadratic", CURVES.quadratic, motion),
      bezier: CURVES.quadratic,
    },
    {
      id: "cubic",
      label: "三次平滑",
      sample: (x) => eased(x, "cubic", CURVES.cubic, motion),
      bezier: CURVES.cubic,
    },
    {
      id: "quintic",
      label: "五次平滑",
      sample: (x) => eased(x, "quintic", CURVES.quintic, motion),
      bezier: CURVES.quintic,
    },
    {
      id: "spring",
      label: "弹簧",
      sample: (x) => eased(x, "spring", CURVES.cubic, motion),
      bezier: { x1: 0.22, y1: 1, x2: 0.36, y2: 1 },
      nonBezier: true,
    },
    {
      id: "custom",
      label: "自定义",
      sample: (x, custom) => bezierValue(custom, x),
    },
  ];
}

/** Standard presets for Opening Intro & Sticker animations. */
export const ELEMENT_CURVE_PRESETS: readonly CurvePresetOption<ElementCurve>[] = [
  {
    id: "swift",
    label: "迅捷",
    sample: (x) => curveProgress("swift", x),
    bezier: { x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
  },
  {
    id: "smooth",
    label: "平滑",
    sample: (x) => curveProgress("smooth", x),
    bezier: { x1: 0.45, y1: 0, x2: 0.55, y2: 1 },
  },
  {
    id: "gentle",
    label: "轻柔",
    sample: (x) => curveProgress("gentle", x),
    bezier: { x1: 0.25, y1: 1, x2: 0.5, y2: 1 },
  },
  {
    id: "custom",
    label: "自定义",
    sample: (x, custom) => bezierValue(custom, x),
  },
];

/** Standard presets for Video Transitions. */
export const TRANSITION_CURVE_PRESETS: readonly CurvePresetOption<TransitionEasing>[] = [
  {
    id: "linear",
    label: "线性",
    sample: (x) => transitionEase(x, "linear"),
    bezier: CURVES.linear,
  },
  {
    id: "easeIn",
    label: "缓入",
    sample: (x) => transitionEase(x, "easeIn"),
    bezier: { x1: 0.42, y1: 0, x2: 1, y2: 1 },
  },
  {
    id: "easeOut",
    label: "缓出",
    sample: (x) => transitionEase(x, "easeOut"),
    bezier: { x1: 0, y1: 0, x2: 0.58, y2: 1 },
  },
  {
    id: "easeInOut",
    label: "缓入缓出",
    sample: (x) => transitionEase(x, "easeInOut"),
    bezier: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
  },
  {
    id: "smoothstep",
    label: "柔和",
    sample: (x) => transitionEase(x, "smoothstep"),
    bezier: { x1: 0.37, y1: 0, x2: 0.63, y2: 1 },
  },
  {
    id: "custom",
    label: "自定义",
    sample: (x, custom) => bezierValue(custom, x),
  },
];

const GRAPH_W = 200;
const GRAPH_H = 112;
const PAD_X = 14;
const PAD_Y = 12;
const INNER_W = GRAPH_W - PAD_X * 2;
const INNER_H = GRAPH_H - PAD_Y * 2;

const toSvgX = (u: number) => PAD_X + u * INNER_W;
const toSvgY = (v: number) => PAD_Y + (1 - v) * INNER_H;

function sampleCurvePath(
  sampler: (x: number) => number,
  width: number,
  height: number,
  padX: number,
  padY: number,
  steps = 40,
): string {
  const iw = width - padX * 2;
  const ih = height - padY * 2;
  let d = "";
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const v = sampler(u);
    const x = padX + u * iw;
    const y = padY + (1 - v) * ih;
    d += i === 0 ? `M ${x.toFixed(2)} ${y.toFixed(2)}` : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return d;
}

export interface CurveFieldProps<T extends string = Easing> {
  label?: string;
  easing?: T;
  curve?: BezierCurve;
  defaultEasing?: T;
  presets?: readonly CurvePresetOption<T>[];
  motion?: MotionSettings;
  disabled?: boolean;
  /** Invoked whenever preset or custom curve changes; note `customCurve` preserves the user's last edited custom curve across preset switches. */
  onChange: (easing: T, customCurve: BezierCurve) => void;
  onCommit?: (easing: T, customCurve: BezierCurve) => void;
  onCancel?: () => void;
}

/**
 * Global unified animation curve editor:
 * - Preset thumbnails + interactive Bezier handles + bottom rhythm preview bar
 * - Preserves the user's last edited custom curve when toggling presets back and forth
 * - Right-click anywhere on the panel to Copy / Paste curves across any module
 */
export function CurveField<T extends string = Easing>({
  label = t("缓动曲线"),
  easing,
  curve,
  defaultEasing,
  presets,
  motion = defaultMotion,
  disabled = false,
  onChange,
  onCommit, onCancel,
}: CurveFieldProps<T>) {
  const presetList = useMemo(
    () =>
      (presets ??
        (motionCurvePresets(motion) as unknown as CurvePresetOption<T>[])) as readonly CurvePresetOption<T>[],
    [presets, motion],
  );
  const fallbackPreset = (defaultEasing ?? presetList[0]?.id ?? ("cubic" as T)) as T;
  const currentEasing = (easing ?? fallbackPreset) as T;
  const activePreset =
    presetList.find((item) => item.id === currentEasing) ?? presetList[0];

  // Remember the user's last authored custom curve on this field (persisted across preset toggles).
  const [savedCustom, setSavedCustom] = useState<BezierCurve>(
    () => validBezier(curve) ?? readLastCustomCurve(),
  );
  useEffect(() => {
    const valid = validBezier(curve);
    if (valid && currentEasing === "custom") {
      setSavedCustom(valid);
    }
  }, [curve?.x1, curve?.y1, curve?.x2, curve?.y2, currentEasing]);

  // Displayed handles on the graph: custom uses savedCustom; presets show their Bezier equivalent.
  const displayHandles: BezierCurve =
    currentEasing === "custom"
      ? savedCustom
      : activePreset?.bezier ?? savedCustom;

  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<null | "p1" | "p2">(null);
  const [previewPhase, setPreviewPhase] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [, setClipboardVersion] = useState(0);
  const previewRaf = useRef(0);
  const noticeTimer = useRef(0);
  const lastCurveRef = useRef(displayHandles);
  lastCurveRef.current = displayHandles;

  useEffect(() => {
    const bump = () => setClipboardVersion((v) => v + 1);
    clipboardListeners.add(bump);
    return () => {
      clipboardListeners.delete(bump);
    };
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => {
      setNotice("");
      noticeTimer.current = 0;
    }, 1400);
  };

  const playPreview = () => {
    if (previewRaf.current) {
      cancelAnimationFrame(previewRaf.current);
      clearTimeout(previewRaf.current);
    }
    const durationMs = 780;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      setPreviewPhase(p);
      if (p < 1) {
        previewRaf.current = requestAnimationFrame(tick);
      } else {
        previewRaf.current = window.setTimeout(() => {
          setPreviewPhase(null);
          previewRaf.current = 0;
        }, 240);
      }
    };
    previewRaf.current = requestAnimationFrame(tick);
  };

  useEffect(
    () => () => {
      if (previewRaf.current) {
        cancelAnimationFrame(previewRaf.current);
        clearTimeout(previewRaf.current);
      }
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const modified = currentEasing !== fallbackPreset;

  const mainPath = useMemo(
    () =>
      sampleCurvePath(
        (x) => activePreset.sample(x, savedCustom),
        GRAPH_W,
        GRAPH_H,
        PAD_X,
        PAD_Y,
        48,
      ),
    [activePreset, savedCustom],
  );

  const areaPath = `${mainPath} L ${toSvgX(1).toFixed(2)} ${toSvgY(0).toFixed(2)} L ${toSvgX(0).toFixed(2)} ${toSvgY(0).toFixed(2)} Z`;

  const applyHandlePointer = (
    which: "p1" | "p2",
    clientX: number,
    clientY: number,
    shiftKey: boolean,
    ctrlKey: boolean,
    metaKey: boolean,
  ) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const svgX = ((clientX - rect.left) / Math.max(1, rect.width)) * GRAPH_W;
    const svgY = ((clientY - rect.top) / Math.max(1, rect.height)) * GRAPH_H;
    const rawU = Math.max(0, Math.min(1, (svgX - PAD_X) / INNER_W));
    const rawV = Math.max(0, Math.min(1, 1 - (svgY - PAD_Y) / INNER_H));
    const precision = shiftKey ? "fine" : ctrlKey || metaKey ? "coarse" : "normal";
    const spec = { format: "float" as const, min: 0, max: 1, step: 0.01 };
    const u = normalizeNumeric(rawU, spec, precision) ?? rawU;
    const v = normalizeNumeric(rawV, spec, precision) ?? rawV;
    const next: BezierCurve =
      which === "p1"
        ? { ...lastCurveRef.current, x1: u, y1: v }
        : { ...lastCurveRef.current, x2: u, y2: v };
    lastCurveRef.current = next;
    setSavedCustom(next);
    writeLastCustomCurve(next);
    onChange("custom" as T, next);
  };

  const reset = () => {
    if (disabled) return;
    onChange(fallbackPreset, savedCustom);
    onCommit?.(fallbackPreset, savedCustom);
    playPreview();
  };

  const copyCurrentCurve = () => {
    writeCurveClipboard({
      presetId: currentEasing,
      bezier: displayHandles,
    });
    flashNotice(t("已复制曲线"));
  };

  const pasteCopiedCurve = () => {
    if (disabled) return;
    const copied = readCurveClipboard();
    if (!copied) return;
    const matchedPreset =
      copied.presetId !== "custom"
        ? presetList.find((item) => item.id === copied.presetId)
        : undefined;
    if (matchedPreset) {
      onChange(matchedPreset.id, savedCustom);
      onCommit?.(matchedPreset.id, savedCustom);
    } else {
      setSavedCustom(copied.bezier);
      writeLastCustomCurve(copied.bezier);
      onChange("custom" as T, copied.bezier);
      onCommit?.("custom" as T, copied.bezier);
    }
    playPreview();
    flashNotice(t("已粘贴曲线"));
  };

  const clipboardEntry = readCurveClipboard();
  const previewVal =
    previewPhase !== null ? activePreset.sample(previewPhase, savedCustom) : null;
  const showHandles = !activePreset?.nonBezier;
  const columns = presetList.length <= 4 ? 2 : 3;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className={`insp-curve-field ${modified ? "is-modified" : ""} ${disabled ? "is-disabled" : ""}`}
          role="group"
          aria-label={label}
        >
          <div className="insp-vec2-head">
            <span
              className="insp-vec2-label"
              onDoubleClick={reset}
              title={t("双击恢复默认 · 右键复制或粘贴曲线")}
            >
              {label}
            </span>
            <div className="insp-curve-head-tools">
              <button
                type="button"
                className="insp-curve-play"
                disabled={disabled}
                title={t("预览缓动节奏")}
                aria-label={t("预览缓动节奏")}
                onClick={playPreview}
              >
                <Play size={10} fill="currentColor" />
                <span>{t("预览")}</span>
              </button>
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
            </div>
          </div>

          {/* Preset Grid: custom tile always displays the user's last edited custom curve */}
          <div
            className={`insp-curve-presets cols-${columns}`}
            role="radiogroup"
            aria-label={label}
          >
            {presetList.map((preset) => {
              const active = preset.id === currentEasing;
              const miniPath = sampleCurvePath(
                (x) => preset.sample(x, savedCustom),
                40,
                24,
                5,
                4,
                20,
              );
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled}
                  className={`insp-curve-preset ${active ? "is-selected" : ""}`}
                  onClick={() => {
                    // Always preserve savedCustom so toggling away and back restores it intact.
                    onChange(preset.id, savedCustom);
                    onCommit?.(preset.id, savedCustom);
                    playPreview();
                  }}
                >
                  <svg viewBox="0 0 40 24" className="insp-curve-mini" aria-hidden>
                    <line x1="5" y1="20" x2="35" y2="4" className="insp-curve-mini-ref" />
                    <path d={miniPath} className="insp-curve-mini-stroke" />
                  </svg>
                  <span>{t(preset.label)}</span>
                </button>
              );
            })}
          </div>

          {/* Interactive Bezier Graph + Bottom Rhythm Preview Bar */}
          <div
            className="insp-curve-stage"
            title={t("拖动手柄自定义曲线（Shift 精细 · Ctrl 粗调），右键复制或粘贴")}
          >
            <svg
              ref={svgRef}
              viewBox={`0 0 ${GRAPH_W} ${GRAPH_H}`}
              className={`insp-curve-svg ${dragging ? "is-dragging" : ""}`}
              onPointerMove={(event) => {
                if (!dragging || !event.currentTarget.hasPointerCapture(event.pointerId))
                  return;
                applyHandlePointer(
                  dragging,
                  event.clientX,
                  event.clientY,
                  event.shiftKey,
                  event.ctrlKey,
                  event.metaKey,
                );
              }}
              onPointerUp={(event) => {
                if (!dragging) return;
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
                setDragging(null);
                onCommit?.("custom" as T, lastCurveRef.current);
                playPreview();
              }}
              onPointerCancel={() => { if (dragging) { if (onCancel) onCancel(); else onCommit?.("custom" as T,lastCurveRef.current); } setDragging(null); }}
            >
              <defs>
                <linearGradient id="inspCurveFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--insp-accent)" stopOpacity="0.26" />
                  <stop offset="100%" stopColor="var(--insp-accent)" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[0.25, 0.5, 0.75].map((f) => (
                <g key={f}>
                  <line
                    x1={toSvgX(f)}
                    y1={toSvgY(0)}
                    x2={toSvgX(f)}
                    y2={toSvgY(1)}
                    className="insp-curve-grid"
                  />
                  <line
                    x1={toSvgX(0)}
                    y1={toSvgY(f)}
                    x2={toSvgX(1)}
                    y2={toSvgY(f)}
                    className="insp-curve-grid"
                  />
                </g>
              ))}
              <rect
                x={PAD_X}
                y={PAD_Y}
                width={INNER_W}
                height={INNER_H}
                className="insp-curve-frame"
              />
              <line
                x1={toSvgX(0)}
                y1={toSvgY(0)}
                x2={toSvgX(1)}
                y2={toSvgY(1)}
                className="insp-curve-diagonal"
              />

              <path d={areaPath} fill="url(#inspCurveFill)" />
              <path d={mainPath} className="insp-curve-stroke" />

              <circle cx={toSvgX(0)} cy={toSvgY(0)} r={2.6} className="insp-curve-anchor" />
              <circle cx={toSvgX(1)} cy={toSvgY(1)} r={2.6} className="insp-curve-anchor" />

              {showHandles && (
                <>
                  <line
                    x1={toSvgX(0)}
                    y1={toSvgY(0)}
                    x2={toSvgX(displayHandles.x1)}
                    y2={toSvgY(displayHandles.y1)}
                    className="insp-curve-arm"
                  />
                  <line
                    x1={toSvgX(1)}
                    y1={toSvgY(1)}
                    x2={toSvgX(displayHandles.x2)}
                    y2={toSvgY(displayHandles.y2)}
                    className="insp-curve-arm"
                  />
                  <circle
                    cx={toSvgX(displayHandles.x1)}
                    cy={toSvgY(displayHandles.y1)}
                    r={dragging === "p1" ? 6 : 4.8}
                    className={`insp-curve-handle ${dragging === "p1" ? "is-active" : ""}`}
                    onPointerDown={(event) => {
                      if (disabled || event.button !== 0) return;
                      event.preventDefault();
                      event.stopPropagation();
                      svgRef.current?.setPointerCapture(event.pointerId);
                      setDragging("p1");
                      applyHandlePointer(
                        "p1",
                        event.clientX,
                        event.clientY,
                        event.shiftKey,
                        event.ctrlKey,
                        event.metaKey,
                      );
                    }}
                  />
                  <circle
                    cx={toSvgX(displayHandles.x2)}
                    cy={toSvgY(displayHandles.y2)}
                    r={dragging === "p2" ? 6 : 4.8}
                    className={`insp-curve-handle ${dragging === "p2" ? "is-active" : ""}`}
                    onPointerDown={(event) => {
                      if (disabled || event.button !== 0) return;
                      event.preventDefault();
                      event.stopPropagation();
                      svgRef.current?.setPointerCapture(event.pointerId);
                      setDragging("p2");
                      applyHandlePointer(
                        "p2",
                        event.clientX,
                        event.clientY,
                        event.shiftKey,
                        event.ctrlKey,
                        event.metaKey,
                      );
                    }}
                  />
                </>
              )}
            </svg>

            {dragging && (
              <span className="insp-pad-readout" aria-hidden>
                {dragging === "p1"
                  ? `P1 (${displayHandles.x1.toFixed(2)}, ${displayHandles.y1.toFixed(2)})`
                  : `P2 (${displayHandles.x2.toFixed(2)}, ${displayHandles.y2.toFixed(2)})`}
              </span>
            )}
            {!dragging && notice && (
              <span className="insp-pad-readout" role="status">
                {notice}
              </span>
            )}

            <div className="insp-curve-motion-bar" aria-hidden>
              <span
                className={`insp-curve-motion-dot ${previewVal !== null ? "is-active" : ""}`}
                style={{ left: `${(previewVal ?? 0) * 100}%` }}
              />
            </div>
          </div>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="insp-context-menu" collisionPadding={8}>
          <ContextMenu.Item
            className="insp-context-item"
            onSelect={copyCurrentCurve}
          >
            <Copy size={12} />
            <span>{t("复制曲线")}</span>
          </ContextMenu.Item>
          <ContextMenu.Item
            className="insp-context-item"
            disabled={disabled || !clipboardEntry}
            onSelect={pasteCopiedCurve}
          >
            <ClipboardPaste size={12} />
            <span>{t("粘贴曲线")}</span>
          </ContextMenu.Item>
          <ContextMenu.Separator className="insp-select-sep" />
          <ContextMenu.Item
            className="insp-context-item"
            disabled={disabled || !modified}
            onSelect={reset}
          >
            <RotateCcw size={12} />
            <span>{t("恢复默认")}</span>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
