// Default timeline objects created at the playhead, shared by the inspector
// buttons and the timeline track "+" buttons.
import { uid, type CameraMotion, type MediaAsset, type MusicClip, type Redaction, type ScreenMotion, type Sticker } from "./model";

const remaining = (time: number, duration: number, min = 0.2) => Math.max(min, duration - time);

export function makeScreenMotion(time: number, duration: number): ScreenMotion {
  return {
    id: uid(), start: time, duration: Math.min(3, remaining(time, duration)),
    transition: 0.7, returnDuration: 0.7, x: 0.5, y: 0.5, scale: 0.94,
    rotationX: 0, rotationY: -12, rotationZ: -3, perspective: 0.65,
  };
}

export function makeRedaction(time: number, duration: number): Redaction {
  return {
    id: uid(), start: time, duration: remaining(time, duration),
    x: 0.35, y: 0.39, width: 0.3, height: 0.22, intensity: 0.55, style: "blur", transition: 0,
  };
}

export function makeSticker(sourcePath: string, time: number, duration: number, layer: number): Sticker {
  return {
    id: uid(), sourcePath, start: time, duration: remaining(time, duration),
    x: 0.5, y: 0.5, width: 0.3, rotation: 0, opacity: 1, animation: "pop", transition: 0.35, layer,
  };
}

export function makeCameraMotion(time: number, duration: number,
  camera: Pick<CameraMotion, "x" | "y" | "roundness" | "opacity" | "shape">): CameraMotion {
  return {
    id: uid(), start: time, duration: Math.min(3, remaining(time, duration, 0.1)),
    transition: 0.7, returnDuration: 0.7, x: Math.min(camera.x, 0.8), y: Math.min(camera.y, 0.65),
    size: 0.35, roundness: camera.roundness, opacity: camera.opacity, shape: camera.shape,
  };
}

/** A music clip from a library audio asset, cut to the timeline end. */
export function makeMusicClip(asset: Pick<MediaAsset, "id" | "name" | "sourcePath" | "duration">, start: number, timelineDuration: number): MusicClip {
  const length = Math.max(0.1, asset.duration || 0);
  const room = timelineDuration > start ? timelineDuration - start : length;
  return {
    id: uid(), assetId: asset.id, sourcePath: asset.sourcePath, name: asset.name,
    start, duration: Math.max(0.1, Math.min(length, room)), sourceStart: 0, sourceDuration: length,
    volume: 1, fadeIn: 0, fadeOut: 0, muted: false, transition: 0,
  };
}
