/**
 * Numeric formatting, parsing and 3-tier scrubbing math (Normal / Shift=Fine / Ctrl=Coarse)
 * for DogSC Inspector controls.
 */

export type NumberFormat = "float" | "int" | "percent" | "seconds" | "px" | "deg";
export type ScrubPrecision = "fine" | "normal" | "coarse";

export interface StepLadder {
  fine: number;
  normal: number;
  coarse: number;
}

export interface NumericSpec {
  format?: NumberFormat;
  min?: number;
  max?: number;
  step?: number;
  fineStep?: number;
  coarseStep?: number;
  decimals?: number;
  /** Multiplier between stored value and displayed number (e.g. 100 when storing 0..1 as 0..100%). */
  displayScale?: number;
  unit?: string;
}

export function defaultUnitFor(format: NumberFormat): string {
  switch (format) {
    case "percent":
      return "%";
    case "seconds":
      return "s";
    case "px":
      return "px";
    case "deg":
      return "°";
    default:
      return "";
  }
}

function stepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0 || step >= 1) return 0;
  return Math.min(4, Math.ceil(-Math.log10(step) - 1e-9));
}

/**
 * Derive 3-tier step ladder for scrubbing and keyboard nudging:
 * - float 0..1   -> fine 0.001, normal 0.01, coarse 0.1
 * - percent 0..1 -> fine 0.001 (0.1%), normal 0.01 (1%), coarse 0.1 (10%)
 * - deg          -> fine 0.1, normal 1, coarse 15
 * - px           -> fine 0.1, normal 1, coarse 10
 * - int          -> fine 1, normal step (1 or 2), coarse 10 (or 16 for even dimensions)
 */
export function resolveStepLadder(spec: NumericSpec): StepLadder {
  const format = spec.format ?? "float";
  const scale = spec.displayScale ?? 1;

  let normal: number;
  let fine: number;
  let coarse: number;

  if (format === "int") {
    normal = spec.step && spec.step >= 1 ? Math.round(spec.step) : 1;
    fine = normal;
    coarse = normal === 2 ? 16 : normal * 10;
  } else if (format === "deg") {
    normal = spec.step ?? 1;
    fine = Number((normal / 10).toFixed(4));
    coarse = 15;
  } else if (format === "px") {
    normal = spec.step ?? 1;
    fine = Number((normal / 10).toFixed(4));
    coarse = Number((normal * 10).toFixed(4));
  } else if (format === "percent") {
    normal = spec.step ?? (scale === 100 ? 0.01 : 1);
    fine = Number((normal / 10).toFixed(5));
    coarse = Number((normal * 10).toFixed(5));
  } else if (format === "seconds") {
    normal = spec.step ?? 0.01;
    fine = Number(Math.max(0.001, normal / 10).toFixed(4));
    coarse = Number((normal * 10).toFixed(4));
  } else {
    normal = spec.step ?? 0.01;
    fine = Number(Math.max(0.0001, normal / 10).toFixed(5));
    coarse = Number((normal * 10).toFixed(5));
  }

  return {
    fine: spec.fineStep && spec.fineStep > 0 ? spec.fineStep : fine,
    normal: normal > 0 ? normal : 0.01,
    coarse: spec.coarseStep && spec.coarseStep > 0 ? spec.coarseStep : coarse,
  };
}

export function resolveDecimals(
  spec: Pick<NumericSpec, "format" | "step" | "fineStep" | "decimals" | "displayScale">,
  includeFine = false,
): number {
  const format = spec.format ?? "float";
  if (format === "int") return 0;
  const scale = spec.displayScale ?? 1;
  const ladder = resolveStepLadder(spec);
  const baseDecimals =
    spec.decimals !== undefined && Number.isFinite(spec.decimals)
      ? Math.max(0, Math.min(4, Math.round(spec.decimals)))
      : stepDecimals(ladder.normal * scale);
  if (!includeFine) return baseDecimals;
  return Math.max(baseDecimals, stepDecimals(ladder.fine * scale));
}

export function clampNumeric(value: number, min?: number, max?: number): number {
  let next = value;
  if (min !== undefined && Number.isFinite(min)) next = Math.max(min, next);
  if (max !== undefined && Number.isFinite(max)) next = Math.min(max, next);
  return next;
}

/** Snap a raw stored value to the chosen precision tier and remove float noise. */
export function normalizeNumeric(
  raw: number,
  spec: NumericSpec,
  precision: ScrubPrecision = "normal",
): number | null {
  if (!Number.isFinite(raw)) return null;
  const min = spec.min;
  const max = spec.max;
  if (min !== undefined && max !== undefined && max < min) return null;
  let clamped = clampNumeric(raw, min, max);
  const format = spec.format ?? "float";
  const ladder = resolveStepLadder(spec);
  const step = ladder[precision];

  if (format === "int") {
    clamped = Math.round(clamped / step) * step;
  } else if (Number.isFinite(step) && step > 0) {
    // Coarse mode snaps cleanly to multiples of coarseStep (e.g. 0.1, 15°, 10px).
    const anchor =
      precision === "coarse"
        ? 0
        : min !== undefined && Number.isFinite(min)
          ? min
          : 0;
    clamped = anchor + Math.round((clamped - anchor) / step) * step;
  }
  clamped = clampNumeric(clamped, min, max);

  const scale = spec.displayScale ?? 1;
  const maxDecimals = resolveDecimals(spec, true);
  const roundedDisplay = Number((clamped * scale).toFixed(maxDecimals));
  const stored = Number(
    (roundedDisplay / scale).toFixed(
      Math.min(6, maxDecimals + Math.ceil(Math.log10(Math.max(1, scale))) + 1),
    ),
  );
  return Object.is(stored, -0) ? 0 : stored;
}

/**
 * Format a stored value for display inside an input:
 * - Never prints trailing zeroes (0.5 -> "0.5", not "0.500")
 * - Preserves fine-tier precision when user actually scrubbed/typed it (0.512 -> "0.512")
 */
export function formatNumeric(value: number, spec: NumericSpec): string {
  if (!Number.isFinite(value)) return "0";
  const format = spec.format ?? "float";
  if (format === "int") return String(Math.round(value));
  const scale = spec.displayScale ?? 1;
  const maxDecimals = resolveDecimals(spec, true);
  const scaled = value * scale;
  const rounded = Number(scaled.toFixed(maxDecimals));
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return String(safe);
}

/** Parse user-typed text (tolerant of commas and trailing units like %, px, s, °). */
export function parseNumeric(text: string, spec: NumericSpec): number | null {
  const cleaned = text
    .trim()
    .replace(",", ".")
    .replace(/(px|fps|ms|°|%|×|x|s)$/i, "")
    .trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return null;
  const scale = spec.displayScale ?? 1;
  const stored = parsed / scale;
  const clamped = clampNumeric(stored, spec.min, spec.max);
  if ((spec.format ?? "float") === "int") return Math.round(clamped);
  const safe = Object.is(clamped, -0) ? 0 : clamped;
  return safe;
}

export function isModifiedValue(value: number, defaultValue: number | undefined): boolean {
  if (defaultValue === undefined || !Number.isFinite(value) || !Number.isFinite(defaultValue)) return false;
  return Math.abs(value - defaultValue) > 1e-6 * Math.max(1, Math.abs(value), Math.abs(defaultValue));
}
