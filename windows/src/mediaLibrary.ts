// Library-only operations: imported files, folders and placement. Nothing here
// touches the timeline; adding a video to the library does not add a clip.
import { uid, type LibraryFolder, type MediaAsset, type Project } from "./model";
import { appendSources } from "./projectSources";
import { cloneProject } from "./projectClone";

export const RECORDINGS_FOLDER = "system-screen-recordings";
export const TIMELINES_FOLDER = "system-timelines";
export const SYSTEM_FOLDERS = [
  { id: RECORDINGS_FOLDER, name: "屏幕录制", system: true },
  { id: TIMELINES_FOLDER, name: "时间轨道", system: true },
] as const;
export const isSystemFolder = (id: string) => SYSTEM_FOLDERS.some(folder => folder.id === id);
export function libraryFolders(project: Project | null) {
  return [...SYSTEM_FOLDERS, ...(project?.libraryFolders || []).filter(folder => !isSystemFolder(folder.id))];
}

/** Library item ids: workspace takes are listed as `take-<id>` but stored by `<id>`. */
export const libraryKey = (itemId: string) => itemId.replace(/^take-/, "");

/** Add a single-source video project to the library without creating clips. */
export function addLibraryVideo(project: Project | null, take: Project): Project {
  const clipless: Project = {
    ...cloneProject(take), segments: [], markers: [],
    zooms: [], screenMotions: [], cameraMotions: [], stickers: [], redactions: [],
  };
  if (!clipless.sources?.length) {
    const id = take.id || uid();
    clipless.sources = [{
      id, name: take.name, sourcePath: take.sourcePath, duration: take.duration, width: take.width, height: take.height,
      fps: take.fps, camera: take.camera, audio: take.audio, pointerEvents: take.pointerEvents,
      ...(take.screens?.length ? { screens: take.screens } : {}),
    } as NonNullable<Project["sources"]>[number]];
  }
  if (!project) {
    const next = cloneProject(clipless);
    delete next.libraryEmpty;
    next.version = 2;
    return next;
  }
  return appendSources(project, clipless);
}

export function addMediaAssets(project: Project, assets: Omit<MediaAsset, "id">[]): { project: Project; ids: string[] } {
  const next = cloneProject(project);
  const list = next.mediaAssets ||= [];
  const ids: string[] = [];
  for (const asset of assets) {
    const existing = list.find(item => item.sourcePath.toLowerCase() === asset.sourcePath.toLowerCase());
    if (existing) { ids.push(existing.id); continue; }
    const id = uid();
    list.push({ ...asset, id });
    ids.push(id);
  }
  return { project: next, ids };
}

export function removeMediaAsset(project: Project, id: string): Project {
  const next = cloneProject(project);
  next.mediaAssets = (next.mediaAssets || []).filter(item => item.id !== id);
  if (next.libraryPlacement) delete next.libraryPlacement[id];
  return next;
}

export function renameMediaAsset(project: Project, id: string, name: string): Project {
  const clean = name.trim();
  if (!clean) throw Error("Name cannot be empty");
  const next = cloneProject(project);
  const asset = next.mediaAssets?.find(item => item.id === id);
  if (!asset) throw Error(`Unknown media asset ${id}`);
  asset.name = clean;
  for (const source of next.sources||[]) if(source.imageAssetId===id)source.name=clean;
  return next;
}

export function createFolder(project: Project, name: string): { project: Project; folder: LibraryFolder } {
  const clean = name.trim().slice(0, 60);
  if (!clean) throw Error("Folder name cannot be empty");
  const next = cloneProject(project);
  const folder = { id: uid(), name: clean };
  next.libraryFolders = [...(next.libraryFolders || []), folder];
  return { project: next, folder };
}

export function renameFolder(project: Project, id: string, name: string): Project {
  if (isSystemFolder(id)) return project;
  const clean = name.trim().slice(0, 60);
  if (!clean) throw Error("Folder name cannot be empty");
  const next = cloneProject(project);
  const folder = next.libraryFolders?.find(item => item.id === id);
  if (!folder) throw Error(`Unknown folder ${id}`);
  folder.name = clean;
  return next;
}

/** Delete a folder; its items go back to the library root (nothing is deleted). */
export function deleteFolder(project: Project, id: string): Project {
  if (isSystemFolder(id)) return project;
  const next = cloneProject(project);
  next.libraryFolders = (next.libraryFolders || []).filter(item => item.id !== id);
  for (const [key, folder] of Object.entries(next.libraryPlacement || {})) if (folder === id) delete next.libraryPlacement![key];
  return next;
}

/** Move library items into a folder, or to the root with `null`. */
export function moveToFolder(project: Project, itemIds: readonly string[], folderId: string | null): Project {
  if (folderId && !libraryFolders(project).some(item => item.id === folderId)) throw Error(`Unknown folder ${folderId}`);
  const next = cloneProject(project);
  const placement = next.libraryPlacement ||= {};
  for (const id of itemIds) {
    if (folderId) placement[libraryKey(id)] = folderId;
    else placement[libraryKey(id)] = ""; // Explicit root overrides a source's default category.
  }
  return next;
}

export function folderOf(project: Project | null, itemId: string, fallback: string | null = null): string | null {
  const folder = project?.libraryPlacement?.[libraryKey(itemId)];
  if (folder === "") return null;
  return folder && libraryFolders(project).some(item => item.id === folder) ? folder : fallback;
}

/** Where a dropped file goes: library only, or library plus the timeline. */
export type DropZone = "library" | "timeline" | "preview" | null;
export function dropZoneAt(element: Element | null): { zone: DropZone; folderId: string | null } {
  if (!element) return { zone: null, folderId: null };
  const folder = element.closest("[data-library-folder]")?.getAttribute("data-library-folder") || null;
  if (element.closest('[data-region="library"]')) return { zone: "library", folderId: folder };
  if (element.closest('[data-region="timeline"]')) return { zone: "timeline", folderId: null };
  if (element.closest(".preview-stage")) return { zone: "preview", folderId: null };
  return { zone: null, folderId: null };
}

/** What a set of dragged files becomes on the timeline (by extension). */
export function fileDropKind(paths: readonly string[]): "video" | "image" | "audio" | "mixed" | null {
  const kinds = new Set(paths.map(path => {
    const ext = path.split(".").pop()?.toLowerCase() || "";
    return ["mp4", "mov", "mkv", "webm", "m4v", "avi"].includes(ext) ? "video"
      : ["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(ext) ? "image"
      : ["mp3", "wav", "m4a", "aac", "flac", "ogg", "opus"].includes(ext) ? "audio"
      // .m4s may hold audio or video; it is rewrapped on import.
      : ext === "m4s" ? "segment" : "other";
  }));
  kinds.delete("other");
  if (!kinds.size) return null;
  return kinds.size === 1 && !kinds.has("segment") ? [...kinds][0] as "video" | "image" | "audio" : "mixed";
}
