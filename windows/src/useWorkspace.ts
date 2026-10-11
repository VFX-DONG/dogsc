import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface WorkspaceProject { id: string; name: string; directory: string; temporary: boolean; lastOpenedAt: number; format?: { width: number; height: number; fps: number } | null }
export interface WorkspaceState { defaultDirectory: string; current: WorkspaceProject | null; recent: WorkspaceProject[] }
export interface WorkspaceRecording { id: string; name: string; projectPath: string; modifiedAt: number }
export default function useWorkspace(native: boolean, report: (error: unknown) => void) {
  const [snapshot, setSnapshot] = useState<{ state: WorkspaceState; recordings: WorkspaceRecording[] }>({
    state: { defaultDirectory: "", current: null, recent: [] }, recordings: [],
  });
  const snapshotRef = useRef(snapshot);
  const generation = useRef(0);
  const mounted = useRef(true);
  const reportRef = useRef(report);
  reportRef.current = report;
  const latestRequest = useRef<{ generation: number; promise: Promise<WorkspaceState> } | null>(null);
  const refresh = useCallback((): Promise<WorkspaceState> => {
    if (!native) return Promise.resolve(snapshotRef.current.state);
    const requestGeneration = ++generation.current;
    const newerResult = () => {
      const newest = latestRequest.current;
      return mounted.current && newest && newest.generation > requestGeneration
        ? newest.promise : Promise.resolve(snapshotRef.current.state);
    };
    const promise = (async () => {
      try {
        const next = await invoke<WorkspaceState>("get_workspace_state");
        const recordings = next.current
          ? await invoke<WorkspaceRecording[]>("list_workspace_recordings", { directory: next.current.directory }) : [];
        if (!mounted.current || generation.current !== requestGeneration) return newerResult();
        // Commit identity and its takes together, never a new title with an old list.
        const complete = { state: next, recordings };
        snapshotRef.current = complete;
        setSnapshot(complete);
        return next;
      } catch (error) {
        if (!mounted.current || generation.current !== requestGeneration) return newerResult();
        throw error;
      }
    })();
    latestRequest.current = { generation: requestGeneration, promise };
    return promise;
  }, [native]);
  useEffect(() => {
    mounted.current = true;
    if (!native) return;
    let disposed = false;
    const subscriptions: (() => void)[] = [];
    const handleChange = () => { if (!disposed) void refresh().catch(error => reportRef.current(error)); };
    void (async () => {
      // Subscribe before the initial read, closing the startup change-event gap.
      for (const name of ["workspace-project-changed", "workspace-state-changed", "recording-complete"]) {
        const unlisten = await listen(name, handleChange);
        if (disposed) { unlisten(); return; }
        subscriptions.push(unlisten);
      }
      if (!disposed) await refresh();
    })().catch(error => { if (!disposed) reportRef.current(error); });
    return () => {
      disposed = true;
      mounted.current = false;
      generation.current++;
      subscriptions.forEach(unlisten => unlisten());
    };
  }, [native, refresh]);
  return { ...snapshot, refresh };
}
