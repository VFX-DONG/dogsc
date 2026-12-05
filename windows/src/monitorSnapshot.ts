import { totalDuration, type Project } from "./model";
import { resolveCanvasRatio } from "./canvasRatio";
export interface MonitorSnapshot { ratio: number; duration: number }
/** The monitor needs geometry and presence only, never media or pointer tracks. */
export function monitorSnapshot(project: Project | null): MonitorSnapshot | null {
  return project ? { ratio: resolveCanvasRatio(project.canvas, project.width, project.height), duration: totalDuration(project) } : null;
}
