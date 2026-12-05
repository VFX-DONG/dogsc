// Cursor sprite library, shared with the Rust export rasterizer
// (crates/dogsc-media/src/cursor.rs). The cursor's motion, lean and click
// timing are src/pointer.ts (mirroring dogsc-core/src/pointer.rs).
import library from "../shared/cursor-styles.json";

export interface CursorGradient { cx: number; cy: number; radius: number; stops: { offset: number; color: string }[] }
export type CursorShape = (
  | { type: "polygon"; points: number[][]; fill: string; stroke: string; strokeWidth: number }
  | { type: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: string; stroke: string; strokeWidth: number }) & { fillGradient?: CursorGradient };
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
  { id: "ripple", name: "涟漪扩散" },
  { id: "glow", name: "柔和光晕" },
  { id: "pulse", name: "弹性双环" },
  { id: "burst", name: "聚焦微闪" },
];
/** Tilt strengths offered in the inspector; 0 disables tilt. Matches macOS 200–400%. */
export const TILT_LEVELS = [0, 2, 2.5, 3, 3.5, 4] as const;
/** Default click opacity, as macOS. */
export const DEFAULT_CLICK_ALPHA = 0.8;
/** The cursor style that follows the recorded system cursor. */
export const AUTOMATIC_CURSOR = "automatic";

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
