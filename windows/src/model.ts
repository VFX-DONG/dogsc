export interface SegmentPlacement {
  mode: "fit" | "fill" | "original";
  scale: number;
  positionX: number;
  positionY: number;
}
export interface Segment {
  id: string;
  sourceId?: string | null;
  sourceStart: number;
  sourceDuration: number;
  playbackRate: number;
  placement?: SegmentPlacement | null;
}
export interface Zoom {
  id: string;
  start: number;
  duration: number;
  scale: number;
  x: number;
  y: number;
  transition: number;
  origin: string;
  focusEffect?: FocusEffect;
}
export interface Marker {
  id: string;
  sourceId?: string | null;
  sourceTime: number;
  number: number;
  name?: string;
  color?: string;
}
export interface SourceAsset {
  id: string;
  name: string;
  sourcePath: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  pointerEvents: NonNullable<Project["pointerEvents"]>;
  camera: CameraStyle;
  audio: AudioStyle;
  /** Displays recorded together (screen group); absent for one screen. */
  screens?: import("./screenGroup").ScreenTile[];
  [key: string]: unknown;
}
export interface Project {
  id: string;
  name: string;
  version: number;
  sourcePath: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  segments: Segment[];
  sources?: SourceAsset[];
  /** Displays recorded together with this media (screen group). */
  screens?: import("./screenGroup").ScreenTile[];
  canvas: {
    aspectRatio: string;
    customAspectRatio?: { width: number; height: number };
    background: string;
    /** Blur for image backgrounds, in pixels at a 1080-pixel short edge. */
    backgroundBlur?: number;
    padding: number;
    cornerRadius: number;
    shadow: number;
    crop?: { x: number; y: number; width: number; height: number };
    positionX?: number;
    positionY?: number;
    scale?: number;
    borderWidth?: number;
    borderColor?: string;
    frameStyle?: string;
    /** Output resolution and frame rate; the project plane always equals it. */
    format?: { width: number; height: number; fps: number };
    /** Pre-format sizing fields, removed when a project is opened. */
    sizeMode?: "auto" | "source" | "custom";
    sizeSourceId?: string;
    customSize?: { width: number; height: number };
  };
  zooms: Zoom[];
  markers: Marker[];
  camera?: CameraStyle;
  cursor?: CursorStyle;
  intro?: IntroStyle;
  audio?: AudioStyle;
  screenMotions?: ScreenMotion[];
  cameraMotions?: CameraMotion[];
  stickers?: Sticker[];
  redactions?: Redaction[];
  pointerEvents?: { time: number; x: number; y: number; kind: string }[];
  /** Imported audio and image files shown in the library (videos are sources). */
  mediaAssets?: MediaAsset[];
  /** Library folders and which folder each library item sits in (by item id). */
  libraryFolders?: LibraryFolder[];
  libraryPlacement?: Record<string, string>;
  music?: MusicClip[];
  subtitles?: import("./subtitles").Subtitle[];
  subtitleStyle?: Partial<import("./subtitles").SubtitleStyle>;
  /** Tracks whose items are kept but left out of preview and export. */
  disabledTracks?: string[];
  [key: string]: unknown;
}
export interface MediaAsset {
  id: string;
  kind: "audio" | "image";
  name: string;
  sourcePath: string;
  duration?: number;
  width?: number;
  height?: number;
}
export interface LibraryFolder { id: string; name: string }
/** A clip on the music track: output-clock start, source offset into the file. */
export interface MusicClip {
  id: string;
  assetId: string;
  sourcePath: string;
  name: string;
  start: number;
  duration: number;
  sourceStart: number;
  /** Full length of the file, which bounds trimming. */
  sourceDuration: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  muted: boolean;
  /** Always 0; keeps the shape shared by timeline effect items. */
  transition: number;
}
export interface CaptureSource {
  id: string;
  name: string;
  kind: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
}
export interface Device {
  id: string;
  name: string;
  kind: string;
}
export interface Capabilities {
  ffmpegAvailable?: boolean;
  captureAvailable?: boolean;
  systemAudio?: boolean;
  microphone?: boolean;
  camera?: boolean;
  pauseSupported?: boolean;
  ffmpegPath?: string;
  [key: string]: unknown;
}
export const uid = () => crypto.randomUUID();
export const totalDuration = (p: Project | null) =>
  p?.segments.reduce((t, s) => t + s.sourceDuration / s.playbackRate, 0) || 0;
export function locate(p: Project, t: number) {
  let offset = 0;
  for (let i = 0; i < p.segments.length; i++) {
    const s = p.segments[i],
      d = s.sourceDuration / s.playbackRate;
    if (t < offset + d - 0.0001 || i === p.segments.length - 1)
      return {
        segment: s,
        index: i,
        offset,
        source:
          s.sourceStart + Math.max(0, Math.min(d, t - offset)) * s.playbackRate,
      };
    offset += d;
  }
  return null;
}
export const timecode = (t: number) =>
  `${Math.floor(Math.max(0, t) / 60)
    .toString()
    .padStart(2, "0")}:${(Math.max(0, t) % 60).toFixed(2).padStart(5, "0")}`;
/** New-project canvas: 2K 16:9 at 30 fps, clips filling the frame. */
export function defaultCanvas(format = { width: 2560, height: 1440, fps: 30 }): Project["canvas"] {
  return {
    aspectRatio: "custom",
    customAspectRatio: { width: format.width, height: format.height },
    format: { ...format },
    background: "#e8edea",
    padding: 0,
    cornerRadius: 0,
    shadow: 0,
    scale: 1,
  };
}
export function newProject(
  name: string,
  sourcePath: string,
  duration: number,
  width: number,
  height: number,
): Project {
  return {
    id: uid(),
    name,
    version: 1,
    sourcePath,
    duration,
    width,
    height,
    fps: 30,
    segments: [
      { id: uid(), sourceStart: 0, sourceDuration: duration, playbackRate: 1 },
    ],
    canvas: defaultCanvas(),
    zooms: [],
    markers: [],
    pointerEvents: [],
  };
}
export const isNative = () => "__TAURI_INTERNALS__" in window;
export interface CameraStyle {
  sourceEndTime?: number | null;
  activeRanges?: { start: number; end: number }[];
  enabled: boolean;
  sourcePath: string;
  startOffset: number;
  sourceStartTime: number;
  timeScale: number;
  x: number;
  y: number;
  size: number;
  shape: string;
  roundness: number;
  mirrored: boolean;
  opacity: number;
  scaleDuringZoom: number;
}
export interface CursorStyle {
  visible: boolean;
  size: number;
  hideWhenIdle: boolean;
  idleDelay: number;
  clickEffect: boolean;
  clickColor: string;
  timeOffset: number;
  smoothing: boolean;
  /** Sprite id from shared/cursor-styles.json. */
  style?: string;
  clickStyle?: "ripple" | "glow" | "pulse" | "burst";
  /** Click feedback alpha (0–1). */
  clickAlpha?: number;
  /** Click feedback size multiplier. */
  clickScale?: number;
  /** Tilt-while-moving strength: 0 off, 2–4 as in macOS (200–400%). */
  tilt?: number;
}
export interface IntroStyle {
  enabled: boolean;
  preset: string;
  duration: number;
}
export interface AudioStyle {
  systemVolume: number;
  microphoneVolume: number;
  systemMuted: boolean;
  microphoneMuted: boolean;
  microphonePath: string;
  microphoneOffset: number;
}
export interface ScreenMotion {
  id: string;
  start: number;
  duration: number;
  transition: number;
  returnDuration: number;
  x: number;
  y: number;
  scale: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  perspective: number;
  focusEffect?: FocusEffect;
}
export interface CameraMotion {
  id: string;
  start: number;
  duration: number;
  transition: number;
  returnDuration: number;
  x: number;
  y: number;
  size: number;
  roundness: number;
  opacity: number;
  shape: string;
}
export interface FocusEffect {
  shape: string;
  target: string;
  x: number;
  y: number;
  size: number;
  blur: number;
  softness: number;
  dimming: number;
  angle: number;
}
export interface Sticker {
  id: string;
  start: number;
  duration: number;
  sourcePath: string;
  x: number;
  y: number;
  width: number;
  rotation: number;
  opacity: number;
  animation: string;
  transition: number;
  layer: number;
}
export interface Redaction {
  id: string;
  start: number;
  duration: number;
  x: number;
  y: number;
  width: number;
  height: number;
  intensity: number;
  style: string;
  transition: number;
}
export const defaults = {
  camera: {
    enabled: false,
    sourcePath: "",
    startOffset: 0,
    sourceStartTime: 0,
    timeScale: 1,
    x: 0.86,
    y: 0.72,
    size: 0.25,
    shape: "circle",
    roundness: 0.5,
    mirrored: true,
    opacity: 1,
    scaleDuringZoom: 0.7,
  } as CameraStyle,
  cursor: {
    visible: true,
    size: 24,
    hideWhenIdle: false,
    idleDelay: 2,
    clickEffect: true,
    clickColor: "#FFD54A",
    timeOffset: 0,
    smoothing: true,
    style: "arrow",
    clickStyle: "ripple",
    clickAlpha: 180 / 255,
    clickScale: 1,
    tilt: 0,
  } as CursorStyle,
  intro: { enabled: false, preset: "converge", duration: 1.2 } as IntroStyle,
  audio: {
    systemVolume: 0.82,
    microphoneVolume: 0.9,
    systemMuted: false,
    microphoneMuted: false,
    microphonePath: "",
    microphoneOffset: 0,
  } as AudioStyle,
};
