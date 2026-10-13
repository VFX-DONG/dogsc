// The camera picture-in-picture. Mirrors dogsc-core/src/camera.rs;
// tests/scene-parity.mjs compares the two.
import { defaults, type CameraMotion, type CameraStyle, type Project } from "./model";
import { mix, motionOf, sampleTrack, sortedTimings } from "./motion";
import { openingSample } from "./intro";

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

interface CameraState { x: number; y: number; size: number; roundness: number; opacity: number; shape: string }
interface CameraSample { x: number; y: number; size: number; aspect: number; corner: number; fullscreen: number; opacity: number }
export interface CameraGeometry {
  rect: [number, number, number, number];
  radius: number;
  border: number;
  opacity: number;
  shadow: [number, number, number] | null;
  content: [number, number, number, number];
  mirrored: boolean;
  fullscreen: number;
}

export const isPlaced = (camera: Pick<CameraStyle, "placement">) => camera.placement === "fraction";

function resolve(s: CameraState, cameraAspect: number, canvasAspect: number): CameraSample {
  const r = clamp(s.roundness, 0, 1);
  let aspect = 1, corner = 0.5 * r, fullscreen = 0;
  switch (s.shape) {
    case "fullscreen": aspect = Math.max(canvasAspect, 0.01); corner = 0; fullscreen = 1; break;
    case "circle": corner = 0.5; break;
    case "horizontal": aspect = 1.5; break;
    case "vertical": aspect = 0.72; break;
    case "original": aspect = Math.max(cameraAspect, 0.01); break;
  }
  return { x: s.x, y: s.y, size: s.size, aspect, corner, fullscreen, opacity: s.opacity };
}
function transition(from: CameraSample, to: CameraSample, progress: number): CameraSample {
  const t = clamp(progress, 0, 1);
  if (to.opacity < 0.01) return { ...from, opacity: mix(from.opacity, 0, t) };
  if (from.opacity < 0.01) return { ...to, opacity: mix(0, to.opacity, t) };
  return {
    x: mix(from.x, to.x, t), y: mix(from.y, to.y, t), size: mix(from.size, to.size, t),
    aspect: mix(from.aspect, to.aspect, t), corner: mix(from.corner, to.corner, t),
    fullscreen: mix(from.fullscreen, to.fullscreen, t), opacity: mix(from.opacity, to.opacity, t),
  };
}
/** An older Windows layout (centre, side of the canvas width) as the macOS one. */
export function fromLegacy(s: CameraState, width: number, height: number): CameraState {
  const base = Math.max(Math.min(width, height), 1);
  const side = width * s.size;
  const place = (centre: number, extent: number) => (Math.abs(extent - side) > 1e-9 ? (centre * extent - side / 2) / (extent - side) : 0.5);
  let shape = "square", roundness = 0;
  if (s.shape === "circle") [shape, roundness] = ["circle", s.roundness];
  else if (s.shape === "rounded") roundness = Math.min(clamp(s.roundness, 0, 0.5) * 2, 1);
  else if (s.shape === "fullscreen") shape = "fullscreen";
  return { x: place(s.x, width), y: place(s.y, height), size: side / base, roundness, opacity: s.opacity, shape };
}
/** Converts an older Windows camera (and its motions) to the macOS layout
 * for the project's canvas, so editing uses one meaning. In place. */
export function placeCamera(project: Project, canvasAspect: number) {
  const camera: CameraStyle = { ...defaults.camera, ...project.camera };
  if (isPlaced(camera)) return;
  const [w, h] = canvasAspect >= 1 ? [1080 * canvasAspect, 1080] : [1080, 1080 / canvasAspect];
  const base = fromLegacy({ x: camera.x, y: camera.y, size: camera.size, roundness: camera.roundness, opacity: 1, shape: camera.shape }, w, h);
  project.camera = { ...camera, x: base.x, y: base.y, size: base.size, roundness: base.roundness, shape: base.shape, placement: "fraction" };
  for (const m of project.cameraMotions || []) {
    const placed = fromLegacy({ x: m.x, y: m.y, size: m.size, roundness: m.roundness, opacity: m.opacity, shape: m.shape }, w, h);
    Object.assign(m, { x: placed.x, y: placed.y, size: placed.size, roundness: placed.roundness, shape: placed.shape });
  }
}
export function cameraContent(aspect: number, w: number, h: number, focus: [number, number], scale: number): [number, number, number, number] {
  const sw = Math.max(aspect, 0.01), sh = 1;
  const zoom = Number.isFinite(scale) ? clamp(scale, 1, 4) : 1;
  const k = Math.max(w / sw, h / sh) * 1.01 * zoom;
  const vw = w / k, vh = h / k;
  const fx = Number.isFinite(focus[0]) ? clamp(focus[0], 0, 1) : 0.5, fy = Number.isFinite(focus[1]) ? clamp(focus[1], 0, 1) : 0.5;
  return [((sw - vw) * fx) / sw, ((sh - vh) * fy) / sh, vw / sw, vh / sh];
}

export function cameraGeometry(project: Project, time: number, width: number, height: number, zoomScale: number, cameraAspect: number): CameraGeometry {
  const c: CameraStyle = { ...defaults.camera, ...project.camera };
  const w = Math.max(width, 2), h = Math.max(height, 2);
  const style = Math.max(Math.min(w, h), 1) / 1080;
  const { clips, timings } = sortedTimings((project.cameraMotions || []) as CameraMotion[]);
  const state = (index: number | null): CameraState => {
    const s: CameraState = index === null
      ? { x: c.x, y: c.y, size: c.size, roundness: c.roundness, opacity: 1, shape: c.shape }
      : { x: clips[index].x, y: clips[index].y, size: clips[index].size, roundness: clips[index].roundness, opacity: clips[index].opacity, shape: clips[index].shape };
    return isPlaced(c) ? s : fromLegacy(s, w, h);
  };
  const resolved = (index: number | null) => resolve(state(index), cameraAspect, w / h);
  const track = sampleTrack(timings, time, motionOf(project));
  const sample = track.kind === "state" ? resolved(track.index) : transition(resolved(track.from), resolved(track.to), track.progress);
  const base = Math.min(w, h);
  const zoomProgress = clamp((zoomScale - 1) / 0.565, 0, 1);
  const zoom = 1 + (c.scaleDuringZoom - 1) * zoomProgress;
  const preferredH = Math.min(Math.max(base * sample.size * zoom, 72 * style), base * 1.2);
  const preferredW = preferredH * Math.max(sample.aspect, 0.01);
  const fit = Math.min(1, (w * 1.2) / Math.max(preferredW, 0.0001), (h * 1.2) / Math.max(preferredH, 0.0001));
  const cw = preferredW * fit, ch = preferredH * fit;
  const px = clamp(sample.x, 0, 1), py = clamp(sample.y, 0, 1);
  const fs = clamp(sample.fullscreen, 0, 1);
  let rect: [number, number, number, number] = [mix(px * (w - cw), 0, fs), mix(py * (h - ch), 0, fs), mix(cw, w, fs), mix(ch, h, fs)];
  const radius = Math.min(rect[2], rect[3]) * clamp(sample.corner, 0, 0.5);
  const border = clamp(c.borderWidth ?? 0, 0, 18) * style * (1 - fs);
  const opening = openingSample(project, "camera", time);
  const ow = rect[2] * opening.scale, oh = rect[3] * opening.scale;
  rect = [rect[0] + rect[2] / 2 - ow / 2 + opening.offset[0] * w, rect[1] + rect[3] / 2 - oh / 2 + opening.offset[1] * h, ow, oh];
  const contentX = c.contentX ?? 0.5;
  return {
    rect,
    radius: radius * opening.scale,
    border: border * opening.scale,
    opacity: clamp(sample.opacity, 0, 1) * opening.opacity * clamp(c.opacity, 0, 1),
    shadow: (c.shadowStrength ?? 0) > 0 ? [Math.min(c.shadowStrength ?? 0, 1), 14 * style, 8 * style] : null,
    content: cameraContent(cameraAspect, rect[2], rect[3], [c.mirrored ? 1 - contentX : contentX, c.contentY ?? 0.5], c.contentScale ?? 1),
    mirrored: c.mirrored,
    fullscreen: fs,
  };
}
