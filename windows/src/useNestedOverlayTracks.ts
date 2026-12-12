import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "./model";
import { objectProject, timelineObjects } from "./timelineObjects";
import { withoutDisabledTracks } from "./trackLayout";
import { hasSubtitles, previewOverlayInputs, renderSubtitleTrack } from "./subtitleTrack";

type Track = { key: string; path: string | null };
type Batch = { scope: string; tracks: Map<string, Track> };

// A child ID belongs to the document, even when the user enters or leaves
// that sequence. Keep its last complete manifest while replacing its pixels.
export function useNestedOverlayTracks(
  project: Project | null,
  path: string,
  revision: number,
  report: (error: unknown) => void,
  render = renderSubtitleTrack,
) {
  const scope = JSON.stringify([path, project?.id]);
  const jobs = useMemo(
    () =>
      project
        ? timelineObjects(project).flatMap((object) => {
            const child = withoutDisabledTracks(objectProject(project, object.id));
            return hasSubtitles(child)
              ? [{ id: object.id, child, key: JSON.stringify(previewOverlayInputs(child)) }]
              : [];
          })
        : [],
    [project, revision],
  );
  const signature = JSON.stringify(jobs.map(({ id, key }) => [id, key]));
  const [batch, setBatch] = useState<Batch>(() => ({ scope, tracks: new Map() }));
  const [failure, setFailure] = useState("");
  const [attempt, retry] = useState(0);
  const previous = batch.scope === scope ? batch.tracks : undefined;
  const ready = jobs.every((job) => previous?.get(job.id)?.key === job.key);
  // Removing the final visible item clears immediately. Other children keep
  // their own last valid path. No partially prepared batch reaches the GPU.
  const tracks = useMemo(
    () =>
      Object.fromEntries(
        jobs.flatMap(({ id }) => {
          const path = previous?.get(id)?.path;
          return path ? [[id, path]] : [];
        }),
      ) as Record<string, string>,
    [previous, signature],
  );
  const latest = useRef({ jobs, previous, report });
  latest.current = { jobs, previous, report };
  useEffect(() => {
    setFailure("");
    const { jobs, previous } = latest.current;
    if (ready) {
      if (!previous || previous.size !== jobs.length)
        setBatch({ scope, tracks: new Map(jobs.map(({ id }) => [id, previous!.get(id)!])) });
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        const next = new Map<string, Track>();
        for (const { id, key, child } of jobs) {
          if (!active) return;
          const old = previous?.get(id);
          const path =
            old?.key === key ? old.path : await render(child, child.width, child.height, () => active);
          next.set(id, { key, path });
        }
        if (active) setBatch({ scope, tracks: next });
      })().catch((error) => {
        if (active) {
          setFailure(signature);
          latest.current.report(error);
        }
      });
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [scope, signature, attempt, ready, render]);
  return {
    tracks,
    ready,
    required: jobs.length > 0,
    failed: failure === signature,
    retry: () => {
      setFailure("");
      retry((n) => n + 1);
    },
  };
}
