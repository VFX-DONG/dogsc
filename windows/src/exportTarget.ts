// Export file name and folder remembered per project. The folder defaults to
// 渲染输出 in the project directory; the native `export_target` command adds
// `_v02`, `_v03`… when the name is taken.

export const OUTPUT_FOLDER = "渲染输出";

export interface ExportMemory {
  /** File name without extension, as typed. */
  name?: string;
  /** Custom folder; empty means the project's 渲染输出 folder. */
  folder?: string;
}

const key = (projectId: string) => `dogsc.export.${projectId}`;

export function loadExportMemory(projectId: string, storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): ExportMemory {
  try {
    const value = JSON.parse(storage?.getItem(key(projectId)) || "{}");
    const memory: ExportMemory = {};
    if (typeof value.name === "string" && value.name.trim()) memory.name = value.name;
    if (typeof value.folder === "string" && value.folder.trim()) memory.folder = value.folder;
    return memory;
  } catch {
    return {};
  }
}

/** Remember only what differs from the defaults, so a renamed project still suggests its new name. */
export function saveExportMemory(projectId: string, projectName: string, memory: ExportMemory, storage: Pick<Storage, "setItem" | "removeItem"> | undefined = globalThis.localStorage) {
  const value: ExportMemory = {};
  if (memory.name?.trim() && memory.name.trim() !== projectName) value.name = memory.name.trim();
  if (memory.folder?.trim()) value.folder = memory.folder.trim();
  try {
    if (value.name || value.folder) storage?.setItem(key(projectId), JSON.stringify(value));
    else storage?.removeItem(key(projectId));
  } catch {}
}

/** Directory holding the project: the workspace folder, else the folder around the project file. */
export function projectFolder(workspaceDirectory: string, projectPath: string) {
  if (workspaceDirectory) return workspaceDirectory;
  return projectPath ? projectPath.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, "") : "";
}

/** Folder shown before the native path is known. */
export function exportFolderLabel(folder: string | undefined, projectDirectory: string) {
  if (folder) return folder;
  return projectDirectory ? `${projectDirectory.replace(/[\\/]+$/, "")}\\${OUTPUT_FOLDER}` : OUTPUT_FOLDER;
}

export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() || path;
export const parentFolder = (path: string) => path.replace(/[\\/][^\\/]*$/, "");

/** How the picture is encoded (see ExportQuality on the native side). */
export type ExportQuality = "balanced" | "compact";

/** Facts of an export that may follow the file name. */
export interface ExportSuffix {
  resolution?: boolean;
  fps?: boolean;
  quality?: boolean;
  date?: boolean;
}
export const SUFFIX_PARTS = ["resolution", "fps", "quality", "date"] as const;

const suffixKey = "dogsc.export.suffix", qualityKey = "dogsc.export.quality";

/** The suffix choices and quality, remembered for every project. */
export function loadExportPreferences(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): { suffix: ExportSuffix; quality: ExportQuality } {
  let suffix: ExportSuffix = {};
  try {
    const value = JSON.parse(storage?.getItem(suffixKey) || "{}");
    for (const part of SUFFIX_PARTS) if (value[part] === true) suffix[part] = true;
  } catch { suffix = {}; }
  const quality = storage?.getItem(qualityKey) === "compact" ? "compact" : "balanced";
  return { suffix, quality };
}

export function saveExportPreferences(preferences: { suffix: ExportSuffix; quality: ExportQuality }, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(suffixKey, JSON.stringify(preferences.suffix));
    storage?.setItem(qualityKey, preferences.quality);
  } catch {}
}

/**
 * The file name (no extension) with the chosen facts after it, e.g.
 * `演示_2560x1440_60fps_小体积_20261013-1530`. Picture facts are left out of
 * a sound-only export; `qualityLabel` names the quality in the file name.
 */
export function exportFileName(name: string, suffix: ExportSuffix, facts: { width: number; height: number; fps: number; qualityLabel: string; audioOnly: boolean; date: Date }) {
  const parts = [name.trim()];
  if (!facts.audioOnly) {
    if (suffix.resolution) parts.push(`${facts.width}x${facts.height}`);
    if (suffix.fps) parts.push(`${facts.fps}fps`);
    if (suffix.quality) parts.push(facts.qualityLabel);
  }
  if (suffix.date) {
    const d = facts.date, two = (n: number) => String(n).padStart(2, "0");
    parts.push(`${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`);
  }
  return parts.filter(Boolean).join("_");
}
