import type { Project } from "./model";

export type RatioCanvas = Pick<
  Project["canvas"],
  "aspectRatio" | "customAspectRatio" | "crop"
>;
export const isCustomRatio = (value: string) =>
  value === "custom" || value === "自定义";
export const isAdaptiveRatio = (value: string) =>
  ["source", "adaptive", "适应"].includes(value);
export function validCustomRatio(width: number, height: number) {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    width / height >= 0.1 &&
    width / height <= 10
  );
}
export function resolveCanvasRatio(
  canvas: RatioCanvas,
  width = 1920,
  height = 1080,
) {
  if (isAdaptiveRatio(canvas.aspectRatio)) {
    return (
      Math.max(2, width * (canvas.crop?.width ?? 1)) /
      Math.max(2, height * (canvas.crop?.height ?? 1))
    );
  }
  if (isCustomRatio(canvas.aspectRatio)) {
    const custom = canvas.customAspectRatio;
    if (
      !custom ||
      !Number.isFinite(custom.width) ||
      !Number.isFinite(custom.height) ||
      custom.width <= 0 ||
      custom.height <= 0
    )
      return 16 / 9;
    return Math.min(10, Math.max(0.1, custom.width / custom.height));
  }
  const parts = canvas.aspectRatio.split(":").map(Number);
  return parts.length === 2 && validCustomRatio(parts[0], parts[1])
    ? parts[0] / parts[1]
    : 16 / 9;
}
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** Match Swift CanvasStyle.dimensions: native pixel envelope for source;
 * preset short edge for 16:9/4:3/square, long edge for custom/cinema/adaptive. */
export function canvasExportDimensions(
  project: Pick<Project, "width" | "height" | "canvas">,
  resolution: number,
) {
  const { canvas } = project;
  const ratio = resolveCanvasRatio(canvas, project.width, project.height);
  if (!resolution) {
    const width = Math.max(2, project.width * (canvas.crop?.width ?? 1));
    const height = Math.max(2, project.height * (canvas.crop?.height ?? 1));
    return width / height >= ratio
      ? { width: even(height * ratio), height: even(height) }
      : { width: even(width), height: even(width / ratio) };
  }
  const short = resolution;
  const long = (resolution * 16) / 9;
  if (["16:9", "9:16", "4:3", "3:4", "1:1"].includes(canvas.aspectRatio)) {
    return ratio >= 1
      ? { width: even(short * ratio), height: even(short) }
      : { width: even(short), height: even(short / ratio) };
  }
  return ratio >= 1
    ? { width: even(long), height: even(long / ratio) }
    : { width: even(long * ratio), height: even(long) };
}
