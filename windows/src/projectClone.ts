import type { Project } from "./model";

type SourceAsset = NonNullable<Project["sources"]>[number];

/**
 * Deep copy of a project for editing. Pointer recordings are never mutated in
 * place (every edit replaces the array), so the copy shares them: a ten-minute
 * take holds tens of thousands of events and cloning them cost more than the
 * edit itself, on every slider tick, drag frame and undo step.
 */
export function cloneProject<T extends Project>(project: T): T {
  const { pointerEvents, sources, ...rest } = project;
  const copy = structuredClone(rest) as T;
  if ("pointerEvents" in project) copy.pointerEvents = pointerEvents;
  if ("sources" in project) copy.sources = sources?.map(cloneSource);
  return copy;
}

function cloneSource(source: SourceAsset): SourceAsset {
  const { pointerEvents, ...rest } = source;
  const copy = structuredClone(rest) as SourceAsset;
  if ("pointerEvents" in source) copy.pointerEvents = pointerEvents;
  return copy;
}
