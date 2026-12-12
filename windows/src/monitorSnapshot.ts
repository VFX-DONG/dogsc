import { totalDuration, type Project } from "./model";
import { resolveCanvasRatio } from "./canvasRatio";
export interface MonitorSnapshot { ratio: number; duration: number }
/** Window sizing only. Overlay data travels separately through monitorOverlays. */
export function monitorSnapshot(project: Project | null): MonitorSnapshot | null {
  return project ? { ratio: resolveCanvasRatio(project.canvas, project.width, project.height), duration: totalDuration(project) } : null;
}
