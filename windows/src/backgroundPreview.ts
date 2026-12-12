// macOS canvas backgrounds as the inspector lists them, with CSS previews
// (the editor's picture itself is drawn by the GPU compositor).
import type { CSSProperties } from "react";

export const BACKGROUND_PATTERNS = [
  { id: "obsidianGrid", name: "黑曜石网格" },
  { id: "engineeringWhiteGrid", name: "工程白网格" },
  { id: "midnightDots", name: "暗夜星阵" },
  { id: "architecturalDots", name: "建筑极简点" },
  { id: "isometricMesh", name: "立体等角网" },
] as const;
export const DYNAMIC_BACKGROUNDS = [
  { id: "cyberDriftGrid", name: "流金缓移网格" },
  { id: "starfieldDots", name: "暖星漫步点阵" },
  { id: "auroraFluid", name: "蓝白流体云幕" },
] as const;

/** Tile size fraction of the canvas short side, mirroring crates/dogsc-media/src/background.rs. */
export const PATTERN_FRACTIONS: Record<string, number> = {
  obsidianGrid: 0.0425,
  engineeringWhiteGrid: 0.04,
  midnightDots: 0.032,
  architecturalDots: 0.03,
  isometricMesh: 0.05,
  cyberDriftGrid: 0.0425,
  starfieldDots: 0.032,
};

/**
 * Snap patternScale so the canvas width holds an integer number of horizontal tiles
 * (preventing half-clipped left/right edges). Returns the nearest snapped scale within [min, max].
 */
export function snapPatternScaleToHorizontalGrid(
  scale: number,
  background: string | undefined,
  canvasWidth: number,
  canvasHeight: number,
  min = 0.5,
  max = 5,
): number {
  if (!background || !Number.isFinite(scale) || scale <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return scale;
  }
  const [, id] = background.split(":", 2);
  const fraction = PATTERN_FRACTIONS[id];
  if (!fraction) return scale;
  const shortSide = Math.min(canvasWidth, canvasHeight);
  const baseTile = shortSide * fraction;
  if (baseTile <= 0) return scale;

  const exactCols = canvasWidth / (baseTile * scale);
  const minCols = Math.max(1, Math.ceil(canvasWidth / (baseTile * max)));
  const maxCols = Math.max(minCols, Math.floor(canvasWidth / (baseTile * min)));
  const cols = Math.max(minCols, Math.min(maxCols, Math.round(exactCols)));
  const snapped = canvasWidth / (cols * baseTile);
  return Number(Math.max(min, Math.min(max, snapped)).toFixed(4));
}

export function patternHorizontalColumns(
  scale: number,
  background: string | undefined,
  canvasWidth: number,
  canvasHeight: number,
): number | null {
  if (!background || !Number.isFinite(scale) || scale <= 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }
  const [, id] = background.split(":", 2);
  const fraction = PATTERN_FRACTIONS[id];
  if (!fraction) return null;
  const shortSide = Math.min(canvasWidth, canvasHeight);
  const tile = shortSide * fraction * scale;
  return tile > 0 ? canvasWidth / tile : null;
}

const grid = (base: string, line: string, size = 14) =>
  `linear-gradient(${line} 1px, transparent 1px) 0 0 / ${size}px ${size}px, linear-gradient(90deg, ${line} 1px, transparent 1px) 0 0 / ${size}px ${size}px, ${base}`;
const dots = (base: string, dot: string, size = 11) =>
  `radial-gradient(circle, ${dot} 1px, transparent 1.5px) 0 0 / ${size}px ${size}px, ${base}`;

/** A CSS background approximating `background` (a pattern, an animated
 * background, a colour, gradient or image URL), or undefined. */
export function backgroundPreview(background: string | undefined): CSSProperties["background"] {
  if (!background) return undefined;
  const [kind, id] = background.split(":", 2);
  if (kind === "pattern" || kind === "dynamic") {
    switch (id) {
      case "engineeringWhiteGrid":
        return grid("#f5f6f8", "rgba(128, 136, 148, 0.2)");
      case "midnightDots":
      case "starfieldDots":
        return dots("#111216", "rgba(194, 173, 138, 0.34)");
      case "architecturalDots":
        return dots("#f7f8fa", "rgba(118, 126, 138, 0.28)");
      case "isometricMesh":
        return "repeating-linear-gradient(45deg, rgba(130, 122, 112, 0.22) 0 1px, transparent 1px 12px), repeating-linear-gradient(-45deg, rgba(130, 122, 112, 0.22) 0 1px, transparent 1px 12px), #131417";
      case "auroraFluid":
        return "radial-gradient(circle at 30% 35%, rgba(20, 107, 245, 0.7), transparent 55%), radial-gradient(circle at 70% 60%, rgba(20, 212, 245, 0.45), transparent 45%), radial-gradient(circle at 55% 25%, rgba(230, 247, 255, 0.4), transparent 35%), linear-gradient(45deg, #06163a, #04071a)";
      default:
        return grid("#101114", "rgba(125, 132, 146, 0.22)");
    }
  }
  if (kind === "video") return "#2D3342";
  return background;
}
