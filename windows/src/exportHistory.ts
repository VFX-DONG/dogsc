// Exported files, newest first, remembered across projects and sessions: the
// export dialog lists them to play or show in their folder.
import type { ExportQuality } from "./exportTarget";

export interface ExportRecord {
  path: string;
  /** When it finished, ms since 1970. */
  at: number;
  project: string;
  audioOnly: boolean;
  width?: number;
  height?: number;
  fps?: number;
  quality?: ExportQuality;
  /** Seconds. */
  duration?: number;
}

const key = "dogsc.export.history";
export const HISTORY_LIMIT = 50;

export function loadExportHistory(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): ExportRecord[] {
  try {
    const value = JSON.parse(storage?.getItem(key) || "[]");
    return Array.isArray(value) ? value.filter(r => r && typeof r.path === "string" && typeof r.at === "number") : [];
  } catch {
    return [];
  }
}

function save(records: ExportRecord[], storage: Pick<Storage, "setItem"> | undefined) {
  try { storage?.setItem(key, JSON.stringify(records)); } catch {}
}

/** Add a finished export at the top (an earlier record of the same file goes). */
export function addExportRecord(record: ExportRecord, storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage) {
  const same = (path: string) => path.toLowerCase() === record.path.toLowerCase();
  const records = [record, ...loadExportHistory(storage).filter(r => !same(r.path))].slice(0, HISTORY_LIMIT);
  save(records, storage);
  return records;
}

export function removeExportRecord(path: string, storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage) {
  const records = loadExportHistory(storage).filter(r => r.path !== path);
  save(records, storage);
  return records;
}

/** A file size for people: 834 KB, 20.3 MB, 1.2 GB. */
export function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
