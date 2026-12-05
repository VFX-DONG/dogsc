import type { Project } from "./model";

type Track = NonNullable<Project["pointerEvents"]>;
let transportSequence = 0;

/** Recording events are immutable across edits. Upload each track once, then
 * refer to it until the next project replaces it. Commit only after native ACK. */
export function createPreviewProjectTransport() {
  const prefix = `preview-${++transportSequence}-`;
  let sequence = 0, generation = 0;
  let ids = new WeakMap<Track, string>();
  let known = new Set<string>();
  return {
    reset() { generation++; known = new Set(); ids = new WeakMap(); },
    prepare(project: Project | null) {
      const preparedGeneration = generation;
      const used = new Set<string>();
      const pointerTracks: Record<string, Track> = Object.create(null);
      const bind = (events: Track | undefined) => {
        if (!events?.length) return undefined;
        let id = ids.get(events);
        if (!id) { id = prefix + ++sequence; ids.set(events, id); }
        if (!known.has(id)) pointerTracks[id] = events;
        used.add(id);
        return id;
      };
      const root = bind(project?.pointerEvents);
      const sources: Record<string, string> = Object.create(null);
      for (const source of project?.sources ?? []) {
        const id = bind(source.pointerEvents);
        if (id) sources[source.id] = id;
      }
      const args = used.size && project ? {
        project: {
          ...project,
          pointerEvents: [],
          ...(project.sources ? { sources: project.sources.map(source => ({ ...source, pointerEvents: [] })) } : {}),
        },
        pointerBindings: { root, sources },
        pointerTracks,
      } : { project };
      return { args, commit() { if (preparedGeneration === generation) known = used; } };
    },
  };
}
