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
    x: 0.35, y: 0.39, width: 0.3, height: 0.22, intensity: 0.55, style: "blur",
    cornerRadius: 0.08, spotlightDimming: 0.22, transitionStyle: "none", transitionIn: 0.3, transitionOut: 0.3,
  };
}

export function makeSticker(sourcePath: string, time: number, duration: number, layer: number): Sticker {
  return {
    id: uid(), sourcePath, start: time, duration: remaining(time, duration),
    x: 0.5, y: 0.5, width: 0.38, rotation: 0, opacity: 1, layer,
    // As macOS creates a sticker.
    animation: "pop", animationCurve: "swift", enterDuration: 0.7, exitDuration: 0.22,
    cornerRadius: 18, borderWidth: 0, borderColor: "#FFFFFF",
    shadowOpacity: 0.28, shadowRadius: 24, shadowOffsetX: 0, shadowOffsetY: 10,
    backdropBlur: 20, backdropBlurIncludesCamera: false, hidesScreen: false, hidesCamera: false,
  };
}

export function makeCameraMotion(time: number, duration: number,
  camera: Pick<CameraMotion, "x" | "y" | "roundness" | "opacity" | "shape">): CameraMotion {
  return {
    id: uid(), start: time, duration: Math.min(3, remaining(time, duration, 0.1)),
    transition: 0.7, returnDuration: 0.7, x: 0.86, y: 0.82,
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
