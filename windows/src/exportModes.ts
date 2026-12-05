import {
  exportFileName,
  SUFFIX_PARTS,
  loadExportPreferences,
  saveExportPreferences,
  type ExportQuality,
  type ExportSuffix,
} from "./exportTarget";

export type ExportMode = "current" | "batch";
const defaults = {
  projectPrefix: false,
  exportScale: 1,
  audioOnly: false,
  videoFormat: "mp4",
  gifStart: 0,
  gifEnd: 15,
  gifFps: 15,
  gifWidth: 720,
  gifLoop: true,
  quality: "balanced" as ExportQuality,
};
const key = (mode: ExportMode) => "dogsc.export.mode." + mode;

export function loadMode(mode: ExportMode) {
  const prefs = loadExportPreferences();
  const value = {
    ...defaults,
    quality: mode === "current" ? prefs.quality : defaults.quality,
    suffix: mode === "current" ? prefs.suffix : ({} as ExportSuffix),
  };
  try {
    const saved = JSON.parse(localStorage.getItem(key(mode)) || "{}");
    if (mode === "batch") {
      value.projectPrefix = saved.projectPrefix === true;
      for (const part of SUFFIX_PARTS) if (saved.suffix?.[part] === true) value.suffix[part] = true;
    }
    if ([1, 0.5, 0.25].includes(saved.exportScale)) value.exportScale = saved.exportScale;
    if (["mp4", "mov", "gif"].includes(saved.videoFormat)) value.videoFormat = saved.videoFormat;
    if (typeof saved.audioOnly === "boolean") value.audioOnly = saved.audioOnly;
    if (typeof saved.gifLoop === "boolean") value.gifLoop = saved.gifLoop;
    if (Number.isInteger(saved.gifFps) && saved.gifFps >= 1 && saved.gifFps <= 20)
      value.gifFps = saved.gifFps;
    if (Number.isInteger(saved.gifWidth) && saved.gifWidth >= 2 && saved.gifWidth <= 1280)
      value.gifWidth = saved.gifWidth;
    if (saved.quality === "balanced" || saved.quality === "compact") value.quality = saved.quality;
  } catch {}
  return value;
}
export type ExportSettings = ReturnType<typeof loadMode>;
export function saveMode(mode: ExportMode, settings: ExportSettings) {
  // GIF in/out points belong to the current editing session.
  const { gifStart, gifEnd, suffix, ...stored } = settings;
  if (mode === "current") saveExportPreferences({ suffix, quality: settings.quality });
  try {
    localStorage.setItem(key(mode), JSON.stringify({ ...stored, suffix }));
  } catch {}
}

export function batchFileName(
  projectName: string,
  trackName: string,
  settings: ExportSettings,
  facts: Parameters<typeof exportFileName>[2],
) {
  const base = settings.projectPrefix ? projectName + "_" + trackName : trackName;
  const suffix = settings.videoFormat === "mp4" ? settings.suffix : { ...settings.suffix, quality: false };
  return exportFileName(base, suffix, facts);
}
