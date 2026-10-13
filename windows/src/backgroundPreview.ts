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

const grid = (base: string, line: string, size = 12) =>
  `linear-gradient(${line} 1px, transparent 1px) 0 0 / ${size}px ${size}px, linear-gradient(90deg, ${line} 1px, transparent 1px) 0 0 / ${size}px ${size}px, ${base}`;
const dots = (base: string, dot: string, size = 9) =>
  `radial-gradient(circle, ${dot} 1px, transparent 1.6px) 0 0 / ${size}px ${size}px, ${base}`;

/** A CSS background approximating `background` (a pattern, an animated
 * background, a colour, gradient or image URL), or undefined. */
export function backgroundPreview(background: string | undefined): CSSProperties["background"] {
  if (!background) return undefined;
  const [kind, id] = background.split(":", 2);
  if (kind === "pattern" || kind === "dynamic") {
    switch (id) {
      case "engineeringWhiteGrid": return grid("#f7f7f7", "#c9c9c9");
      case "midnightDots": case "starfieldDots": return dots("#111111", "rgba(194, 173, 138, 0.9)");
      case "architecturalDots": return dots("#f9f9f9", "rgba(148, 148, 148, 0.75)");
      case "isometricMesh":
        return "repeating-linear-gradient(45deg, #4f4a42 0 1px, transparent 1px 10px), repeating-linear-gradient(-45deg, #4f4a42 0 1px, transparent 1px 10px), #131313";
      case "auroraFluid":
        return "radial-gradient(circle at 30% 35%, rgba(20, 107, 245, 0.75), transparent 55%), radial-gradient(circle at 70% 60%, rgba(20, 212, 245, 0.5), transparent 45%), radial-gradient(circle at 55% 25%, rgba(230, 247, 255, 0.45), transparent 35%), linear-gradient(45deg, #06163a, #04071a)";
      default: return grid("#0f0f0f", "#3d3d3d");
    }
  }
  if (kind === "video") return "#2D3342";
  return background;
}
