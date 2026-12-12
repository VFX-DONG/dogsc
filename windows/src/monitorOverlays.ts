import { useEffect, useRef } from "react";
import { emitTo } from "@tauri-apps/api/event";
import type { Project } from "./model";
import { createPreviewProjectTransport } from "./previewProjectTransport";
import { hasSubtitles } from "./subtitleTrack";

type Packet = ReturnType<ReturnType<typeof createPreviewProjectTransport>["prepare"]>["args"];
export type MonitorFrame = { time: number; playing: boolean };

// Reuse immutable pointer tracks between edits. Keyboard and attached overlays
// need the same source events as the editor, but scrubbing only sends the time.
export function monitorReceiver() {
  let tracks: Record<string, NonNullable<Project["pointerEvents"]>> = {};
  return (packet: Packet) => {
    const p = packet.project;
    const bindings = packet.pointerBindings;
    const next: typeof tracks = {};
    const read = (id: string) => next[id] = packet.pointerTracks?.[id] ?? tracks[id] ?? [];
    if (p && bindings) {
      if (bindings.root) p.pointerEvents = read(bindings.root);
      for (const source of p.sources ?? []) {
        const id = bindings.sources[source.id];
        if (id) source.pointerEvents = read(id);
      }
    }
    tracks = next;
    return p;
  };
}

export function useMonitorOverlays(open: boolean, generation: number, project: Project | null, time: number, playing: boolean) {
  const transport = useRef(createPreviewProjectTransport());
  const queue = useRef(Promise.resolve());
  useEffect(() => { transport.current.reset(); }, [open, generation]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    queue.current = queue.current.then(async () => {
      if (!current) return;
      const packet = transport.current.prepare(project && hasSubtitles(project)
        ? { ...project, timelineLibrary: undefined } : null);
      await emitTo("monitor", "monitor-overlays", packet.args);
      packet.commit();
    }).catch(error => { transport.current.reset(); console.error("Monitor overlays", error); });
    return () => { current = false; };
  }, [open, generation, project]);
  useEffect(() => {
    if (open) void emitTo("monitor", "monitor-frame", { time, playing });
  }, [open, generation, time, playing]);
}
