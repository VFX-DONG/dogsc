import { invoke } from "@tauri-apps/api/core";
import type { ProjectSummary } from "./ProjectHub";

type Cover = { cover: string; video: string; duration: number } | null;
let active = 0;
const queue: (() => void)[] = [];
const pending = new Map<string, Promise<Cover>>();

/** Limit ffprobe/thumbnail work so covers cannot flood startup with processes. */
export function loadProjectCover(project: ProjectSummary): Promise<Cover> {
  const key = `${project.directory}:${project.modifiedAt}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const result = new Promise<Cover>((resolve, reject) => {
    const run = () => {
      active++;
      void invoke<Cover>("project_cover", { directory: project.directory }).then(resolve, reject).finally(() => {
        active--; pending.delete(key); queue.shift()?.();
      });
    };
    if (active < 2) run(); else queue.push(run);
  });
  pending.set(key, result);
  return result;
}
