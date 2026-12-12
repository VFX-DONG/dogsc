// Project format: output resolution and frame rate. It replaces the older
// project size, canvas ratio and export resolution layers. Clips are fitted
// into this plane, padding reveals the background, and export renders exactly
// this size (optionally scaled down for quick drafts).
import type { Project } from "./model";
import { promote } from "./projectSources";
import { cloneProject } from "./projectClone";
import { canvasExportDimensions } from "./canvasRatio";

export interface ProjectFormat { width: number; height: number; fps: number }
export interface FormatPreset extends ProjectFormat { id: string; name: string; group: string; custom?: boolean }

export const FORMAT_LIMITS = { min: 16, max: 8192 } as const;
export const DEFAULT_FORMAT: ProjectFormat = { width: 2560, height: 1440, fps: 30 };
export const FPS_OPTIONS = [24, 25, 30, 50, 60] as const;
export const EXPORT_SCALES = [1, 0.5, 0.25] as const;
const PRESET_STORAGE = "dogsc-format-presets";

export const FORMAT_PRESETS: FormatPreset[] = [
  { id: "uhd", name: "4K UHD", group: "横屏 16:9", width: 3840, height: 2160, fps: 30 },
  { id: "qhd", name: "2K QHD", group: "横屏 16:9", width: 2560, height: 1440, fps: 30 },
  { id: "fhd", name: "1080p", group: "横屏 16:9", width: 1920, height: 1080, fps: 30 },
  { id: "hd", name: "720p", group: "横屏 16:9", width: 1280, height: 720, fps: 30 },
  { id: "vertical-fhd", name: "1080p 竖屏", group: "竖屏 9:16", width: 1080, height: 1920, fps: 30 },
  { id: "vertical-qhd", name: "2K 竖屏", group: "竖屏 9:16", width: 1440, height: 2560, fps: 30 },
  { id: "square", name: "方形 1:1", group: "方形与社交", width: 1080, height: 1080, fps: 30 },
  { id: "portrait-45", name: "竖版 4:5", group: "方形与社交", width: 1080, height: 1350, fps: 30 },
  { id: "classic", name: "4:3", group: "其他", width: 1440, height: 1080, fps: 30 },
  { id: "ultrawide", name: "21:9", group: "其他", width: 2560, height: 1080, fps: 30 },
];

const even = (value: number) => Math.round(Math.max(FORMAT_LIMITS.min, Math.min(FORMAT_LIMITS.max, value)) / 2) * 2;

/** Even pixel sizes within encoder limits and a sane frame rate; invalid input yields null. */
export function normalizeFormat(value: Partial<ProjectFormat> | null | undefined): ProjectFormat | null {
  if (!value) return null;
  const { width, height, fps } = value;
  if (!Number.isFinite(width) || !Number.isFinite(height) || !(width! > 0) || !(height! > 0)) return null;
  const rate = Number.isFinite(fps) && fps! > 0 ? Math.min(120, Math.max(1, Math.round(fps!))) : DEFAULT_FORMAT.fps;
  return { width: even(width!), height: even(height!), fps: rate };
}

/** The stored format, or one derived from a pre-format project so its output stays the same. */
export function projectFormat(project: Project): ProjectFormat {
  const stored = normalizeFormat(project.canvas.format);
  if (stored) return stored;
  const legacy = canvasExportDimensions({ ...project, canvas: { ...project.canvas, crop: undefined } }, 0);
  return normalizeFormat({ ...legacy, fps: project.fps || DEFAULT_FORMAT.fps }) || DEFAULT_FORMAT;
}

/**
 * Make the project plane equal to its format. Returns the same object when
 * nothing changes. A legacy single-source project keeps its media size on the
 * project itself, so it is promoted into the source list before resizing.
 */
export function applyProjectFormat(project: Project): Project {
  const format = projectFormat(project);
  const c = project.canvas;
  const settled = c.format && c.format.width === format.width && c.format.height === format.height && c.format.fps === format.fps
    && project.width === format.width && project.height === format.height && project.fps === format.fps
    && c.aspectRatio === "custom" && c.customAspectRatio?.width === format.width && c.customAspectRatio?.height === format.height
    && c.sizeMode === undefined;
  if (settled) return project;
  const legacy = project.libraryEmpty !== true && (!project.sources?.length
    || project.segments.some(segment => segment.sourceId == null) || project.markers.some(marker => marker.outputTime == null && marker.sourceId == null));
  const next = legacy && (project.width !== format.width || project.height !== format.height) ? promote(project) : cloneProject(project);
  next.width = format.width;
  next.height = format.height;
  next.fps = format.fps;
  const { sizeMode: _mode, sizeSourceId: _source, customSize: _size, ...canvas } = next.canvas;
  next.canvas = { ...canvas, aspectRatio: "custom", customAspectRatio: { width: format.width, height: format.height }, format };
  return next;
}

/** Change the format in place (inside an edit callback). */
export function setProjectFormat(project: Project, value: Partial<ProjectFormat>) {
  const format = normalizeFormat({ ...projectFormat(project), ...value });
  if (format) project.canvas = { ...project.canvas, format };
}

/** Export pixels: the format, scaled for drafts, kept even. */
export function exportDimensions(format: ProjectFormat, scale = 1) {
  const factor = EXPORT_SCALES.includes(scale as typeof EXPORT_SCALES[number]) ? scale : 1;
  return { width: Math.max(2, Math.round(format.width * factor / 2) * 2), height: Math.max(2, Math.round(format.height * factor / 2) * 2) };
}

export function formatRatioLabel(format: Pick<ProjectFormat, "width" | "height">) {
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
  const divisor = gcd(format.width, format.height);
  const w = format.width / divisor, h = format.height / divisor;
  return w <= 64 && h <= 64 ? `${w}:${h}` : (format.width / format.height).toFixed(2);
}

export function formatLabel(format: ProjectFormat) {
  return `${format.width} × ${format.height} · ${format.fps} fps`;
}

export function matchPreset(format: ProjectFormat, presets: FormatPreset[]) {
  return presets.find(preset => preset.width === format.width && preset.height === format.height && preset.fps === format.fps)
    || presets.find(preset => preset.width === format.width && preset.height === format.height);
}

export function loadCustomPresets(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): FormatPreset[] {
  try {
    const parsed = JSON.parse(storage?.getItem(PRESET_STORAGE) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): FormatPreset[] => {
      const format = normalizeFormat(item);
      return format && typeof item.name === "string" && item.name.trim()
        ? [{ ...format, id: String(item.id || `custom-${format.width}x${format.height}-${format.fps}`), name: item.name.trim().slice(0, 40), group: "自定义预设", custom: true }]
        : [];
    });
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: FormatPreset[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  storage?.setItem(PRESET_STORAGE, JSON.stringify(presets.filter(preset => preset.custom)
    .map(({ id, name, width, height, fps }) => ({ id, name, width, height, fps }))));
}
