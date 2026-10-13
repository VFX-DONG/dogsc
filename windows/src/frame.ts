// Screen frames. Mirrors dogsc-core/src/frame.rs.
import type { Project } from "./model";

export type FrameKind = "window" | "browser" | "phone" | "tablet";
export interface FrameDefaults { frameScale: number; toolbarScale: number; outerRadius: number; contentRadius: number; shadowStrength: number }

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The chrome of `style`, null for none. */
export function frameKind(style: string | undefined): FrameKind | null {
  if (!style || style === "none") return null;
  if (style.startsWith("browser")) return "browser";
  if (style.startsWith("devicePhone")) return "phone";
  if (style.startsWith("deviceTablet")) return "tablet";
  return "window";
}
export const frameIsDark = (style: string) =>
  style.endsWith("Dark") || style.startsWith("device") || style === "window" || style === "browser";

/** What choosing a style sets (macOS `ScreenFrameDefaults`). */
export function frameDefaults(style: string): FrameDefaults {
  const dark = frameIsDark(style);
  const d = (frameScale: number, toolbarScale: number, outerRadius: number, contentRadius: number, shadowStrength: number) =>
    ({ frameScale, toolbarScale, outerRadius, contentRadius, shadowStrength });
  switch (frameKind(style)) {
    case null: return d(1, 1, 24, 24, 0.28);
    case "window": return d(1, 0.9, 18, 0, dark ? 0.3 : 0.22);
    case "browser": return d(1, 1.08, 22, 0, dark ? 0.3 : 0.22);
    case "phone": return d(0.9, 1, 64, 40, 0.24);
    case "tablet": return d(1, 1, 48, 24, 0.24);
  }
}

/** The chrome's insets (top, right, bottom, left) at card scale 1. */
export function decorationInsets(style: string | undefined, frameScale: number, toolbarScale: number, fitted: [number, number], styleScale: number): [number, number, number, number] {
  const kind = frameKind(style);
  if (!kind) return [0, 0, 0, 0];
  const s = Math.max(styleScale, 0.0001);
  const frame = clamp(frameScale, 0.6, 1.6), toolbar = clamp(toolbarScale, 0.65, 1.6);
  const short = Math.max(Math.min(fitted[0], fitted[1]), 1);
  const bezel = (fraction: number, maximum: number) => Math.min(Math.max(short * fraction * frame, 2 * s), short * maximum);
  switch (kind) {
    case "window":
    case "browser": {
      const ideal = 46 * s * frame * toolbar;
      return [Math.min(Math.max(ideal, 4 * s), Math.max(Math.max(fitted[1], 0) * 0.25, 4 * s)), 0, 0, 0];
    }
    case "phone": { const b = bezel(0.026, 0.07); return [b, b, b, b]; }
    case "tablet": { const b = bezel(0.035, 0.08); return [b, b, b, b]; }
  }
}

/** The framed card around `content` (output pixels) and its corner radii. */
export function screenDecoration(project: Project, content: number[], fitted: [number, number], styleScale: number, motionScale: number) {
  const c = project.canvas;
  const style = c.frameStyle ?? "none";
  const kind = frameKind(style);
  if (!kind) return null;
  const frame = clamp(c.frameScale ?? 1, 0.6, 1.6);
  const motion = Math.max(motionScale, 0.0001);
  const scale = Math.max(styleScale * motion * frame, 0.0001);
  const [top, right, bottom, left] = decorationInsets(style, c.frameScale ?? 1, c.toolbarScale ?? 1, fitted, styleScale).map((v) => v * motion);
  const outer = [content[0] - left, content[1] - top, content[2] + left + right, content[3] + top + bottom];
  const device = kind === "phone" || kind === "tablet";
  const defaults = frameDefaults(style);
  const shortOuter = Math.min(outer[2], outer[3]);
  const authoredOuter = clamp(c.frameOuterRadius ?? (device ? (shortOuter * (kind === "phone" ? 0.11 : 0.065)) / scale : defaults.outerRadius), 0, 160);
  const outerRadius = Math.min(authoredOuter * scale, shortOuter / 2);
  const authoredContent = clamp(c.frameContentRadius ?? (device ? Math.max(outerRadius - Math.min(top, left), 0) / scale : defaults.contentRadius), 0, 160);
  const contentRadius = Math.min(authoredContent * scale, Math.min(content[2], content[3]) / 2);
  return { kind, outer, outerRadius, contentRadius, scale };
}
