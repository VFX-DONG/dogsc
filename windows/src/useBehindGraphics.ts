import { graphicAnchor } from "./visualOverlays";
import { useStylePackRevision } from "./packaging/useStylePackRevision";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "./model";
import { behindGraphicsKey, hasBehindGraphics, renderBehindGraphics } from "./subtitleTrack";

type Track = { key: string; scope: string; path: string | null; time?: number };

/** Only graphics explicitly placed behind media need native compositing.
 * A quick paused sample and the complete playback track have independent
 * cancellation, so scrubbing cannot starve preparation of the full track. */
export function useBehindGraphics(
  project: Project | null,
  enabled: boolean,
  ratio: number,
  time: number,
  playing: boolean,
  onError: (e: unknown) => void,
) {
  const width = Math.max(2, Math.round((1080 * ratio) / 2) * 2);
  const packRevision = useStylePackRevision();
  const key = useMemo(
    () => (enabled && project && hasBehindGraphics(project) ? width + "/" + behindGraphicsKey(project) : ""),
    [enabled, project, width, packRevision],
  );
  const latest = useRef(project);
  latest.current = project;
  const report = useRef(onError);
  report.current = onError;
  const [complete, setComplete] = useState<Track | null>(null);
  const [sample, setSample] = useState<Track | null>(null);
  const scope = JSON.stringify([
    project?.id,
    project?.timelineLibrary?.activeId,
    width,
    key && project?.overlays?.map((o) => [o.id, graphicAnchor(project, o)]),
  ]);
  const [attempt, retry] = useState(0);
  const [failure, setFailure] = useState("");
  const ready = !!key && complete?.key === key && complete.scope === scope;
  useEffect(() => {
    const p = latest.current;
    if (!key || !p) {
      setComplete(null);
      setSample(null);
      return;
    }
    setFailure("");
    let current = true;
    const timer = setTimeout(() => {
      renderBehindGraphics(p, width, 1080, () => current)
        .then((path) => {
          if (current) setComplete({ key, scope, path });
        })
        .catch((error) => {
          if (current) {
            setFailure(key);
            report.current(error);
          }
        });
    }, 100);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, width, scope, attempt]);
  const at = playing || ready ? null : time;
  const pending = useRef<null | (() => Promise<void>)>(null);
  const busy = useRef(false);
  const activeScope = useRef("");
  activeScope.current = key && !ready ? scope : "";
  useEffect(() => {
    const p = latest.current;
    if (!key || !p || at === null) return;
    // Coalesce rapid drag events. Let one in-flight sample finish so a long
    // drag still paints intermediate frames. Only the newest pending edit runs.
    const frame = requestAnimationFrame(() => {
      pending.current = async () => {
        try {
          const valid = () => activeScope.current === scope;
          const path = await renderBehindGraphics(p, width, 1080, valid, at);
          if (valid()) setSample({ key, scope, path, time: at });
        } catch (error) {
          if (activeScope.current === scope) report.current(error);
        }
      };
      if (busy.current) return;
      busy.current = true;
      void (async () => {
        try {
          while (pending.current) {
            const task = pending.current;
            pending.current = null;
            await task();
          }
        } finally {
          busy.current = false;
        }
      })();
    });
    return () => {
      cancelAnimationFrame(frame);
      pending.current = null;
    };
  }, [key, width, scope, at]);
  const fallback =
    sample?.scope === scope && sample.time === at ? sample : complete?.scope === scope ? complete : null;
  const path = ready ? complete.path : key ? (fallback?.path ?? null) : null;
  return {
    path,
    retry: () => {
      setFailure("");
      retry((x) => x + 1);
    },
    required: !!key,
    ready: !key || ready,
    failed: !!key && failure === key,
  };
}
