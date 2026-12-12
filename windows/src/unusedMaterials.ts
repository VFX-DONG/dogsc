import type { Project } from "./model";
import { projectSources } from "./projectSources";

// Compare Windows paths without changing case-sensitive browser object URLs.
const pathKey = (path: string) => /^(blob:|data:|browser-media:)/.test(path)
  ? path : path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").toLowerCase();

/** Catalog membership and recording-package ownership do not constitute timeline use.
 * Disabled effects still count, as do path references without an assetId in old projects. */
export function unusedMaterialIds(project: Project, takes: readonly { id: string; projectPath?: string }[]): string[] {
  const ids = new Set(project.segments.map(segment => segment.sourceId || project.id));
  for (const content of [...(project.timelineLibrary?.objects.map(object => object.content) || []), project.timelineLibrary?.main]) {
    for (const segment of content?.segments || []) if (segment.sourceId) ids.add(segment.sourceId);
  }
  const paths = new Set<string>();
  function visit(value: unknown) {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if ((key === "assetId" || key === "mediaSourceId") && typeof child === "string") ids.add(child);
      else if (["sourcePath", "imagePath", "microphonePath"].includes(key) && typeof child === "string" && child) paths.add(pathKey(child));
      else if (key === "background" && typeof child === "string" && /^(image|video):/.test(child)) paths.add(pathKey(child.replace(/^(image|video):/, "")));
      else if (typeof child === "object") visit(child);
    }
  }
  // Inspect authored output, never the source catalog or legacy document cache.
  for (const key of ["stickers", "music", "subtitles", "canvas", "zooms", "intro"] as const) {
    visit(project[key]);
  }
  visit(project.timelineLibrary);
  const sources = projectSources(project);
  for (const source of sources) if (ids.has(source.id)) visit(source);
  // Named timeline objects are deliberately kept for reuse and batch export.
  const unusedSources = sources.filter(source => source.libraryKind !== "timeline" && !ids.has(source.id) && !paths.has(pathKey(source.sourcePath)));
  const unusedAssets = (project.mediaAssets || []).filter(asset => !ids.has(asset.id) && !paths.has(pathKey(asset.sourcePath)));
  const sourceIds = new Set(sources.map(source => source.id));
  return [...unusedSources.map(source => source.id), ...unusedAssets.map(asset => asset.id),
    ...takes.filter(take => !sourceIds.has(take.id) && !ids.has(take.id)
      && !(take.projectPath && [...paths].some(path => path.startsWith(`${pathKey(take.projectPath || "").replace(/\/$/, "")}/`))))
      .map(take => take.id)];
}
