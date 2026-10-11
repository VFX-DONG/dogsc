// Cursor sprite library and click/tilt equations. The sprite data is shared with
// the Rust export rasterizer (crates/dogsc-media/src/cursor.rs); the equations
// below are mirrored there and in dogsc-core::cursor_tilt_degrees.
import library from "../shared/cursor-styles.json";

export type CursorShape =
  | { type: "polygon"; points: number[][]; fill: string; stroke: string; strokeWidth: number }
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: string; stroke: string; strokeWidth: number };
export interface CursorStyleDefinition {
  id: string;
  name: string;
  hotspot: number[];
  shadow: { dx: number; dy: number; blur: number; color: string } | null;
  shapes: CursorShape[];
}
export type ClickStyle = "ripple" | "glow" | "pulse" | "burst";

export const CURSOR_VIEWBOX: number = library.viewBox;
export const CURSOR_STYLES = library.styles as CursorStyleDefinition[];
export const DEFAULT_CURSOR_STYLE = "arrow";
export const CLICK_STYLES: { id: ClickStyle; name: string }[] = [
  { id: "ripple", name: "涟漪" },
  { id: "glow", name: "光晕" },
  { id: "pulse", name: "双环" },
  { id: "burst", name: "微闪" },
];
/** Tilt strengths offered in the inspector; 0 disables tilt. Matches macOS 200–400%. */
export const TILT_LEVELS = [0, 2, 3, 4] as const;
/** Default click alpha keeps the original Windows ripple (180/255). */
export const DEFAULT_CLICK_ALPHA = 180 / 255;

export function cursorStyleDefinition(id: string | undefined): CursorStyleDefinition {
  return CURSOR_STYLES.find(style => style.id === id) || CURSOR_STYLES.find(style => style.id === DEFAULT_CURSOR_STYLE)!;
}

/** `#RRGGBB` or `#RRGGBBAA` → CSS rgba(). */
export function cssColor(hex: string) {
  const value = hex.replace("#", "");
  const channel = (index: number) => Number.parseInt(value.slice(index, index + 2), 16);
  const alpha = value.length >= 8 ? channel(6) / 255 : 1;
  return `rgba(${channel(0)}, ${channel(2)}, ${channel(4)}, ${Number(alpha.toFixed(3))})`;
}

export const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

export type ClickPrimitive =
  | { kind: "ring"; radius: number; width: number; alpha: number }
  | { kind: "disc"; radius: number; alpha: number }
  | { kind: "glow"; radius: number; alpha: number }
  | { kind: "dot"; x: number; y: number; radius: number; alpha: number };

/**
 * Click feedback geometry around the hotspot, in output pixels.
 * `progress` runs 0→1 over the click window; `base` is the scaled cursor size;
 * `envelope` already includes the fade, cursor opacity and click alpha.
 * The ripple style is drawn by the original ring code and is not returned here.
 */
export function clickPrimitives(style: ClickStyle, progress: number, base: number, envelope: number): ClickPrimitive[] {
  const p = Math.max(0, Math.min(1, progress)), e = easeOutCubic(p), h = base;
  if (envelope <= 0 || p >= 1) return [];
  switch (style) {
    case "glow":
      return [{ kind: "glow", radius: h * (0.3 + 0.8 * e), alpha: envelope * Math.sqrt(1 - p) }];
    case "pulse": {
      const parts: ClickPrimitive[] = [{ kind: "ring", radius: h * (0.25 + 0.625 * e), width: Math.max(h * 0.07, 1), alpha: envelope }];
      if (p <= 0.55) parts.push({ kind: "disc", radius: h * 0.275 * Math.sin(Math.PI * Math.min(p / 0.55, 1)), alpha: envelope * 0.6 * (1 - p / 0.55) });
      return parts;
    }
    case "burst": {
      const d = h * (0.2 + 0.4 * e), r = h * 0.06 * (1 - p);
      return [
        { kind: "disc", radius: h * 0.25 * (1 - p), alpha: envelope },
        { kind: "ring", radius: h * (0.15 + 0.6 * e), width: Math.max(h * 0.04, 1), alpha: envelope * 0.8 },
        { kind: "dot", x: d, y: 0, radius: r, alpha: envelope },
        { kind: "dot", x: -d, y: 0, radius: r, alpha: envelope },
        { kind: "dot", x: 0, y: d, radius: r, alpha: envelope },
        { kind: "dot", x: 0, y: -d, radius: r, alpha: envelope },
      ];
    }
    default:
      return [];
  }
}

/** Click progress recovered from the evaluated ripple radius (radius = size × (0.5 + progress)). */
export function clickProgress(clickRadius: number, cursorSize: number) {
  return cursorSize > 0 ? Math.max(0, Math.min(1, clickRadius / cursorSize - 0.5)) : 1;
}

/** macOS "smooth" cursor motion profile. */
export const TILT_PROFILE = { window: 0.08, maxDegrees: 9, previousWeight: 0.38, span: 0.18 } as const;

const smoothstep = (value: number) => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };

/**
 * Cursor tilt while moving, from pointer positions now, one window earlier and
 * two windows earlier (normalized coordinates). Positive values rotate clockwise.
 */
export function cursorTiltDegrees(now: { x: number; y: number } | null | undefined, previous: { x: number; y: number } | null | undefined,
  earlier: { x: number; y: number } | null | undefined, strength: number, profile = TILT_PROFILE) {
  if (!strength || !now || !previous) return 0;
  const before = earlier || previous;
  const recent = { x: (now.x - previous.x) / profile.window, y: (now.y - previous.y) / profile.window };
  const prior = { x: (previous.x - before.x) / profile.window, y: (previous.y - before.y) / profile.window };
  const vx = recent.x + (prior.x - recent.x) * profile.previousWeight;
  const vy = recent.y + (prior.y - recent.y) * profile.previousWeight;
  const speed = Math.hypot(vx, vy);
  const s = Math.max(2, Math.min(4, strength));
  if (speed <= 1e-9) return 0;
  const threshold = 0.006 / s;
  const torque = Math.max(-1, Math.min(1, (vx - vy) / speed / Math.SQRT2));
  const response = smoothstep((speed - threshold) / (profile.span / s));
  const degrees = -profile.maxDegrees * (0.35 + 0.65 * s) * response * torque;
  return Object.is(degrees, -0) ? 0 : degrees;
}

/** Sprite box side in output pixels for a cursor size stored at 1080-pixel height. */
export function cursorBoxSize(size: number, projectHeight: number) {
  return size * projectHeight / 1080;
}
