export interface MediaCrop { x:number; y:number; width:number; height:number }
export interface SegmentPlacement {
  offsetX?:number; offsetY?:number; rotation?:number;
  mode: "fit" | "fill" | "original";
  scale: number;
  positionX: number;
  positionY: number;
}
export interface Segment {
  mediaStyle?: Partial<Sticker>;
  mediaMuted?: boolean;
  mediaVolume?: number;
  /** Output seconds. Absent in contiguous legacy timelines. */
  start?: number;
  transition?: import("./videoTransitions").VideoTransition;
  crop?: MediaCrop;
  id: string;
  sourceId?: string | null;
  sourceStart: number;
  sourceDuration: number;
  playbackRate: number;
  placement?: SegmentPlacement;
  /** When true, holds the single frame at `sourceStart` for `sourceDuration` seconds (muted). */
  freeze?: boolean;
}
export type Easing = "linear" | "quadratic" | "cubic" | "quintic" | "spring" | "custom";
export interface BezierCurve { x1: number; y1: number; x2: number; y2: number }
/** Project motion settings (macOS MotionStyle). */
export interface MotionSettings {
  screenSpringMass: number;
  screenSpringStiffness: number;
  screenSpringDamping: number;
  defaultZoomEasing: Easing;
  defaultZoomTransitionDuration: number;
  /** How the cursor follows the pointer: smooth (a spring), medium, rapid or none (linear). */
  cursor?: "smooth" | "medium" | "rapid" | "none";
  cursorSpringMass?: number;
  cursorSpringStiffness?: number;
  cursorSpringDamping?: number;
}
/** Timing fields shared by zoom, screen 3D and camera motions. */
interface TransitionFields {
  easing?: Easing;
  customCurve?: BezierCurve;
}
/** Enters over `transition` from `start`, holds until `start + duration`,
 * then returns over `exitDuration`. */
export interface Zoom extends TransitionFields {
  /** Generated screen framing; legacy zooms retain their click-focus placement. */
  framing?: "screen";
  id: string;
  start: number;
  /** Enter and hold; the return follows. */
  duration: number;
  scale: number;
  x: number;
  y: number;
  /** Enter duration. */
  transition: number;
  exitDuration: number;
  enterProgressOffset?: number;
  exitProgressOffset?: number;
  preferredEnterDuration?: number;
  preferredExitDuration?: number;
  origin: string;
  focusEffect?: FocusEffect;
}
export interface Marker {
  /** Absolute project seconds. Absent only on legacy recording markers. */
  outputTime?: number;
  id: string;
  sourceId?: string | null;
  sourceTime: number;
  number: number;
  name?: string;
  color?: string;
}
/** Keep the legacy numeric field readable without assigning a media owner. */
export function placeMarker(marker: Marker, seconds: number) {
  if (!Number.isFinite(seconds)) return;
  marker.outputTime = marker.sourceTime = Math.max(0, seconds);
  delete marker.sourceId;
}
export interface SourceAsset {
  /** Recorded take or a live editable timeline reference (no media file). */
  libraryKind?: "recording" | "timeline";
  savedAt?: number;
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
  /** Active unified visual style pack ("acid" | "doodle" | "zine" | "marker" | custom id). */
  activePackId?: string;
  presentationTheme?: import("./presentationThemes").ThemeBaseline;
  clipLinks?: import("./clipLinks").ClipLink[];
  orphanedLinks?: import("./effectSelection").EffectSelection[];
  timelineLibrary?: import("./timelineObjects").TimelineLibrary;
  /** Render-only duration retained when tracks are disabled; never an edit bound. */
  objectColors?: Record<string, string>;
  renderDuration?: number;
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
    /** Size and opacity of a pattern background's lines or dots. */
    patternScale?: number;
    patternOpacity?: number;
    /** The frame's size (0.6–1.6) and toolbar height (0.65–1.6). */
    frameScale?: number;
    toolbarScale?: number;
    /** Corner radii of the frame and its content (0–160); absent: the style's. */
    frameOuterRadius?: number;
    frameContentRadius?: number;
    /** A window frame's title and a browser frame's address. */
    frameTitle?: string;
    frameAddress?: string;
    /** Output resolution and frame rate; the project plane always equals it. */
    format?: { width: number; height: number; fps: number };
    /** Pre-format sizing fields, removed when a project is opened. */
    sizeMode?: "auto" | "source" | "custom";
    sizeSourceId?: string;
    customSize?: { width: number; height: number };
  };
  zooms: Zoom[];
  markers: Marker[];
  motion?: MotionSettings;
  camera?: CameraStyle;
  cursor?: CursorStyle;
  intro?: IntroStyle;
  audio?: AudioStyle;
  screenMotions?: ScreenMotion[];
  cameraMotions?: CameraMotion[];
  stickers?: Sticker[];
  redactions?: Redaction[];
  pointerEvents?: { time: number; x: number; y: number; kind: string; label?: string; shortcut?: boolean; modifiers?: string[] }[];
  /** Imported audio and image files shown in the library (videos are sources). */
  mediaAssets?: MediaAsset[];
  /** Library folders and which folder each library item sits in (by item id). */
  libraryFolders?: LibraryFolder[];
  libraryPlacement?: Record<string, string>;
  music?: MusicClip[];
  subtitles?: import("./subtitles").Subtitle[];
  subtitleStyle?: Partial<import("./subtitles").SubtitleStyle>;
  chapterBar?: Partial<import("./chapterBar").ChapterBarSettings>;
  keystrokeHud?: Partial<import("./keystrokeHud").KeystrokeHudSettings>;
  overlays?: import("./visualOverlays").VisualOverlay[];
  /** Tracks whose items are kept but left out of preview and export. */
  /** Tracks temporarily muted/hidden from preview & export. */
  disabledTracks?: string[];
  /** Tracks locked against any editing, trimming, selection, or canvas transform ("video" or EffectKind). */
  lockedTracks?: string[];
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
export const clipStart = (s: Segment, previousEnd: number) => Math.max(previousEnd, s.start ?? 0);
export const clipEnd = (previousEnd: number, s: Segment) => clipStart(s, previousEnd) + s.sourceDuration / s.playbackRate;
export function clipRanges(segments: readonly Segment[]) {
  let end = 0;
  return segments.map(segment => {
    const previous = end, start = clipStart(segment, previous);
    end = clipEnd(previous, segment);
    return { segment, previous, start, end };
  });
}
export const videoDuration = (p: Project | null) => p?.segments.reduce(clipEnd, 0) || 0;
/** A timeline bookmark pins its instant only. It never adds a trailing frame. */
export const totalDuration = (p: Project | null) => {
  let end = videoDuration(p);
  for (const items of [p?.subtitles, p?.stickers, p?.music, p?.overlays])
    for (const item of items || []) end = Math.max(end, item.start + item.duration);
  for (const m of p?.markers ?? []) if (m.outputTime != null && Number.isFinite(m.outputTime)) end = Math.max(end, m.outputTime);
  return Math.max(end, p?.renderDuration ?? 0);
};
export const isContentTrack = (kind: string) => ["subtitles", "stickers", "music", "overlays"].includes(kind);
export function locate(p: Project, t: number) {
  if (t < 0 || t >= videoDuration(p)) return null;
  let offset = 0;
  for (let i = 0; i < p.segments.length; i++) {
    const s = p.segments[i],
      d = s.sourceDuration / s.playbackRate;
    offset = clipStart(s, offset);
    if (t < offset) return null;
    if (t < offset + d)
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
export const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export interface CameraStyle {
  sourceEndTime?: number | null;
  activeRanges?: { start: number; end: number }[];
  enabled: boolean;
  sourcePath: string;
  startOffset: number;
  sourceStartTime: number;
  timeScale: number;
  /** Placement across the free canvas (0...1); older projects
   * (`placement` empty): the centre. */
  x: number;
  y: number;
  /** Height, fraction of the canvas' shorter side (older: side, of its width). */
  size: number;
  /** square, circle, horizontal, vertical or original. */
  shape: string;
  roundness: number;
  mirrored: boolean;
  opacity: number;
  scaleDuringZoom: number;
  borderWidth?: number;
  shadowStrength?: number;
  /** Visual focus and zoom of the picture inside its shape. */
  contentX?: number;
  contentY?: number;
  contentScale?: number;
  /** "fraction": the macOS layout; empty: an older Windows centre. */
  placement?: string;
}
export interface CursorStyle {
  color?: string; opacity?: number; frost?: number;
  visible: boolean;
  size: number;
  hideWhenIdle: boolean;
  idleDelay: number;
  clickEffect: boolean;
  clickColor: string;
  timeOffset: number;
  smoothing: boolean;
  /** Sprite id from shared/cursor-styles.json, or "automatic": the
   * cursor shape recorded at each moment. */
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
  /** converge, sideSlide or light3D. */
  preset: string;
  duration: number;
  motionCurve?: ElementCurve;
  customCurve?: BezierCurve;
  stagger?: number;
  /** Which of screen, camera and stickers enter, and in what order. */
  includedElements?: string[];
  elementOrder?: string[];
}
export interface AudioStyle {
  systemVolume: number;
  microphoneVolume: number;
  systemMuted: boolean;
  microphoneMuted: boolean;
  microphonePath: string;
  microphoneOffset: number;
}
export interface ScreenMotion extends TransitionFields {
  id: string;
  start: number;
  duration: number;
  transition: number;
  returnDuration: number;
  leadInProgressOffset?: number;
  returnProgressOffset?: number;
  preferredLeadInDuration?: number;
  preferredReturnDuration?: number;
  x: number;
  y: number;
  scale: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  perspective: number;
  focusEffect?: FocusEffect;
}
export interface CameraMotion extends TransitionFields {
  id: string;
  start: number;
  duration: number;
  transition: number;
  returnDuration: number;
  leadInProgressOffset?: number;
  returnProgressOffset?: number;
  preferredLeadInDuration?: number;
  preferredReturnDuration?: number;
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
export type ElementCurve = "smooth" | "swift" | "gentle" | "custom";
export interface Sticker {
  flipX?:boolean;
  flipY?:boolean;
  holdMotion?:"none"|"push"|"pull"|"breathe";
  motionAmount?:number;
  motionSpeed?:number;
  mediaSourceId?: string;
  mediaFrozen?: boolean;
  mediaSourceStart?: number;
  mediaRate?: number;
  mediaMuted?: boolean;
  mediaVolume?: number;
  crop?: MediaCrop;
  id: string;
  start: number;
  duration: number;
  sourcePath: string;
  x: number;
  y: number;
  width: number;
  rotation: number;
  opacity: number;
  /** Entrance preset (none, fade, pop, slide…, diagonal slides). */
  animation: string;
  /** Exit preset; absent mirrors the entrance. */
  exitAnimation?: string;
  animationCurve: ElementCurve;
  customCurve?: BezierCurve;
  enterDuration: number;
  exitDuration: number;
  /** Card styling in pixels of a 1920-wide canvas. */
  cornerRadius: number;
  borderWidth: number;
  borderColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  /** Blur of the picture behind, pixels; hide the screen or camera behind. */
  backdropBlur: number;
  /** Darken the composed backdrop, independently of blur. Zero preserves old projects. */
  backdropDimming?: number;
  backdropBlurIncludesCamera: boolean;
  hidesScreen: boolean;
  hidesCamera: boolean;
  layer: number;
}
export interface Redaction {
  followSourceId?:string;
  followPlane?: number[][];
  id: string;
  start: number;
  duration: number;
  x: number;
  y: number;
  width: number;
  height: number;
  intensity: number;
  /** blur, spotlight, magnifier, pixelate or black. */
  style: string;
  /** Optional mask shape: rect (default), circle, ellipse or pill. */
  shape?: "rect" | "circle" | "ellipse" | "pill";
  /** Optional anchor mode: fixed (default) or pointer (follows cursor). */
  target?: "fixed" | "pointer";
  /** Fraction of the area's shorter side. */
  cornerRadius: number;
  spotlightDimming: number;
  /** none, linear or smooth. */
  transitionStyle: string;
  transitionIn: number;
  transitionOut: number;
}
export const defaults = {
  camera: {
    enabled: false,
    sourcePath: "",
    startOffset: 0,
    sourceStartTime: 0,
    timeScale: 1,
    // As macOS places a new camera.
    x: 0.96,
    y: 0.47,
    size: 0.29,
    shape: "square",
    roundness: 0.5,
    mirrored: true,
    opacity: 1,
    scaleDuringZoom: 0.7,
    borderWidth: 3,
    shadowStrength: 0.25,
    contentX: 0.5,
    contentY: 0.5,
    contentScale: 1,
    placement: "fraction",
  } as CameraStyle,
  cursor: {
    visible: true,
    // As macOS starts: 1.25x its 44-pixel arrow (26.5 of 32 sprite units).
    size: (1.25 * 44 * 32) / 26.5,
    hideWhenIdle: false,
    idleDelay: 1.2,
    clickEffect: true,
    clickColor: "#EDA647",
    timeOffset: 0,
    smoothing: true,
    style: "automatic",
    clickStyle: "ripple",
    clickAlpha: 0.8,
    clickScale: 1,
    tilt: 2,
  } as CursorStyle,
  intro: {
    enabled: false, preset: "light3D", duration: 2.2, motionCurve: "swift", stagger: 0.16,
    includedElements: ["screen", "camera", "stickers"], elementOrder: ["screen", "camera", "stickers"],
  } as IntroStyle,
  audio: {
    systemVolume: 0.82,
    microphoneVolume: 0.9,
    systemMuted: false,
    microphoneMuted: false,
    microphonePath: "",
    microphoneOffset: 0,
  } as AudioStyle,
};
