import {followMask} from "./followGeometry";
// Shared equations with dogsc-core/effects.rs and timeline.rs. Changes to either
// evaluator must pass tests/scene-parity.mjs against the Rust fixture generator.
import { defaults, totalDuration, type Project, type Segment } from "./model";
import { resolveSource, sourcePoint } from "./projectSources";
import {
  activeZoom,
  focusProgress,
  mix,
  mixAngle,
  motionOf,
  sampleTrack,
  sortedTimings,
  viewportWindow,
  type Timing,
} from "./motion";
import { ZoomTrack } from "./autoZoom";
import { cursorSprite } from "./pointer";
import { decorationInsets, frameKind, screenDecoration } from "./frame";
import { cameraGeometry } from "./camera";
import { animatesStickers, introOf, openingSample } from "./intro";
import { redactionProgress, stickersAt, type StickerBackdrop, type StickerScene } from "./stickers";

export interface PointerSample {
  x: number;
  y: number;
  clicking: boolean;
  clickProgress: number;
}
export interface ScreenScene {
  x: number;
  y: number;
  scale: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  perspective: number;
  opacity: number;
  corners: number[][];
}
export interface CameraScene {
  sourcePath: string;
  sourceTime: number;
  /** Its rectangle on a 1920 × 1080 canvas, as fractions of it. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Corner radius and border there, pixels. */
  radius: number;
  border: number;
  opacity: number;
  mirrored: boolean;
  /** The visible part of the camera picture (fractions of it). */
  content: number[];
}
export type { StickerScene, StickerBackdrop } from "./stickers";
export interface RedactionScene {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Source pixels. */
  blurRadius: number;
  amount: number;
  style: string;
  cornerRadius: number;
  dimming: number;
}
export interface FocusScene {
  shape: string;
  centerX: number;
  centerY: number;
  size: number;
  blurRadius: number;
  softness: number;
  dimming: number;
  angle: number;
  amount: number;
}
interface FocusEffect {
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
interface CameraMotion {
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
/** The cursor of a frame: its hotspot on the project plane, its sprite
 * (null: hidden), lean (degrees, clockwise) and click effect progress. */
export interface CursorScene {
  x: number;
  y: number;
  sprite: string | null;
  rotation: number;
  click: number | null;
}
export interface EffectsScene {
  camera: CameraScene | null;
  screen: ScreenScene;
  stickers: StickerScene[];
  stickerBackdrop: StickerBackdrop;
  redactions: RedactionScene[];
  cursor: CursorScene | null;
  systemGain: number;
  microphoneGain: number;
  focus: FocusScene | null;
}
export interface FrameScene {
  outputTime: number;
  sourceTime: number;
  segmentId: string;
  sourceId: string | null;
  sourcePath: string;
  sourceWidth: number;
  sourceHeight: number;
  scale: number;
  focusX: number;
  focusY: number;
  pointer: PointerSample | null;
  effects: EffectsScene;
}
type PointerEvent = NonNullable<Project["pointerEvents"]>[number];
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
interface CanvasExtensions {
  crop?: { x: number; y: number; width: number; height: number };
  positionX?: number;
  positionY?: number;
  scale?: number;
  borderWidth?: number;
  borderColor?: string;
  frameStyle?: string;
}
export const cropOf = (project: Project) => ({
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  ...(project.canvas as CanvasExtensions).crop,
});
export function canvasLayout(
  project: Project,
  outputWidth: number,
  outputHeight: number,
) {
  const c = project.canvas as Project["canvas"] & CanvasExtensions,
    crop = cropOf(project),
    // Authored against a 1080-pixel short side (macOS styleScale).
    logical = Math.max(Math.min(outputWidth, outputHeight), 1) / 1080,
    padding = clamp(c.padding * logical, 0, Math.min(outputWidth, outputHeight) * 0.42),
    aspect = (project.width * crop.width) / (project.height * crop.height),
    width =
      Math.min(
        Math.max(outputWidth - 2 * padding, 2),
        Math.max(outputHeight - 2 * padding, 2) * aspect,
      ) * (c.scale ?? 1),
    height = width / aspect;
  return {
    sourceX: crop.x * project.width,
    sourceY: crop.y * project.height,
    sourceWidth: crop.width * project.width,
    sourceHeight: crop.height * project.height,
    left: (outputWidth - width) * (c.positionX ?? 0.5),
    top: (outputHeight - height) * (c.positionY ?? 0.5),
    width,
    height,
    padding,
    cornerRadius: c.cornerRadius * logical,
    shadow: c.shadow * logical,
    borderWidth: Math.min(c.borderWidth ?? 0, 60) * logical,
    borderColor: c.borderColor ?? "#FFFFFF",
    frameStyle: c.frameStyle ?? "none",
  };
}
/** Radius and stroke are both measured in source pixels, then uniformly scaled.
 * An outer CSS border-box diameter includes the centered stroke's outer half. */
export function clickRippleGeometry(radius: number, projectHeight: number, sourceScale = 1) {
  const logical = projectHeight / 1080;
  const halfStroke = Math.max(1.8 * logical, 0.7) * sourceScale;
  const scaledRadius = radius * logical * sourceScale;
  return { radius: scaledRadius, diameter: 2 * (scaledRadius + halfStroke), strokeWidth: 2 * halfStroke };
}
export const smoothstep = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};
export function envelope(
  time: number,
  start: number,
  duration: number,
  transition: number,
) {
  if (time < start || time >= start + duration) return 0;
  const ramp = Math.min(transition, duration / 2);
  return ramp <= 0
    ? 1
    : smoothstep(
        Math.min((time - start) / ramp, (start + duration - time) / ramp),
      );
}
export function motionAmount(
  time: number,
  start: number,
  duration: number,
  transition: number,
  returnDuration: number,
) {
  if (time < start) return 0;
  const enter = Math.min(transition, duration);
  return time < start + enter && enter > 0
    ? smoothstep((time - start) / enter)
    : time <= start + duration || returnDuration <= 0
      ? 1
      : 1 - smoothstep((time - start - duration) / returnDuration);
}
export function focusAt(
  project: Project,
  time: number,
  pointer: Pick<PointerSample, "x" | "y"> | null,
  zooms: ZoomTrack = new ZoomTrack(project),
): FocusScene | null {
  const motion = motionOf(project), crop = cropOf(project);
  // The active 3D clip's focus owns the effect; otherwise the active zoom's.
  const { clips, timings } = sortedTimings(project.screenMotions || []);
  let k = -1;
  for (let i = timings.length - 1; i >= 0; i--) if (timings[i].start <= time) { k = i; break; }
  if (k >= 0 && timings[k].returnDuration > 0 && time >= timings[k].start + timings[k].duration + timings[k].returnDuration) k = -1;
  const screen = k >= 0 && clips[k].focusEffect ? clips[k] : null;
  let effect: FocusEffect, anchor: { x: number; y: number }, timing: Timing, holds: boolean;
  if (screen) {
    effect = screen.focusEffect as FocusEffect;
    anchor = { x: crop.x + screen.x * crop.width, y: crop.y + screen.y * crop.height };
    timing = timings[k];
    holds = timing.returnDuration === 0;
  } else {
    const active = activeZoom(zooms.clips, time);
    if (active === null) return null;
    const z = zooms.clips[active];
    const selected = project.zooms[z.index].focusEffect as FocusEffect | undefined;
    if (!selected) return null;
    effect = selected;
    const [x, y] = zooms.sample(time).focus;
    anchor = { x, y };
    timing = { start: z.start, duration: Math.max(z.end - z.start, 0), leadIn: z.enter, leadInOffset: z.enterOffset, returnDuration: z.exit, returnOffset: z.exitOffset, easing: z.easing, curve: z.curve };
    holds = false;
  }
  if (!(effect.size >= 0.1 && effect.size <= 1) || (effect.blur <= 0 && effect.dimming <= 0)) return null;
  const amount = focusProgress(timing, time, holds, motion);
  if (amount <= 0) return null;
  const target =
      effect.target === "fixed"
        ? effect
        : effect.target === "pointer"
          ? pointer || anchor
          : anchor,
    center = { x: clamp(target.x, 0, 1), y: clamp(target.y, 0, 1) };
  // A centre cropped away shows no effect.
  const localX = (center.x - crop.x) / crop.width, localY = (center.y - crop.y) / crop.height;
  if (!(localX >= 0 && localX <= 1 && localY >= 0 && localY <= 1)) return null;
  return {
    shape: effect.shape,
    centerX: localX,
    centerY: localY,
    size: effect.size,
    // Gaussian radius at a 1080-pixel canvas short edge.
    blurRadius: effect.blur * 28,
    softness: effect.softness,
    dimming: effect.dimming,
    angle: effect.angle,
    amount,
  };
}
// Screen geometry in output pixels: mirrors dogsc-core/src/screen_geometry.rs.
interface ScreenState { x: number; y: number; scale: number; rotationX: number; rotationY: number; rotationZ: number; perspective: number }
type Framing = "placement" | "focus";
interface AnchorViewport { canvas: [number, number]; fitted: [number, number]; border: number; insets: [number, number, number, number] }
interface ScreenLayoutSample { state: ScreenState; offset: [number, number]; anchor: [number, number] }
function directOffset(s: ScreenState, v: AnchorViewport, framing: Framing): [number, number] {
  const w = v.fitted[0] * s.scale, h = v.fitted[1] * s.scale, border = v.border * s.scale;
  const [top, right, bottom, left] = v.insets.map((i) => border + i * s.scale);
  const [cw, ch] = v.canvas;
  let cx: number, cy: number;
  if (framing === "placement") {
    cx = s.x * (cw - (w + left + right)) + w / 2 + left;
    cy = s.y * (ch - (h + top + bottom)) + h / 2 + top;
  } else {
    const fx = clamp(s.x, 0, 1), fy = clamp(s.y, 0, 1);
    const recenter = clamp((s.scale - 1) / 2, 0, 1) * 0.62;
    const bx = left + fx * Math.max(cw - left - right, 0);
    const by = top + fy * Math.max(ch - top - bottom, 0);
    cx = mix(bx, (cw + left - right) / 2, recenter) + (0.5 - fx) * w;
    cy = mix(by, (ch + top - bottom) / 2, recenter) + (0.5 - fy) * h;
  }
  return [cx - cw / 2, cy - ch / 2];
}
function interpolateLayout(
  from: ScreenState, to: ScreenState, progress: number, v: AnchorViewport,
  fromFraming: Framing, toFraming: Framing, inherited: [number, number] | null, anchor: [number, number],
): ScreenLayoutSample {
  const t = clamp(progress, 0, 1);
  const axis = (fp: number, tp: number, fitted: number, canvas: number) => {
    const a = from.scale * fitted, b = to.scale * fitted;
    const size = mix(a, b, t);
    const u = mix(fp * (canvas - a), tp * (canvas - b), t);
    const denominator = canvas - size;
    return Math.abs(denominator) > 0.001 ? u / denominator : mix(fp, tp, t);
  };
  const a = directOffset(from, v, fromFraming), b = directOffset(to, v, toFraming);
  return {
    state: {
      x: axis(from.x, to.x, v.fitted[0], v.canvas[0]),
      y: axis(from.y, to.y, v.fitted[1], v.canvas[1]),
      scale: mix(from.scale, to.scale, t),
      rotationX: mixAngle(from.rotationX, to.rotationX, t),
      rotationY: mixAngle(from.rotationY, to.rotationY, t),
      rotationZ: mixAngle(from.rotationZ, to.rotationZ, t),
      perspective: mix(from.perspective, to.perspective, t),
    },
    offset: [mix(a[0], b[0], t), mix(a[1], b[1], t)],
    anchor: inherited ? [mix(inherited[0], anchor[0], t), mix(inherited[1], anchor[1], t)] : anchor,
  };
}
/** The card's corners rotated about `anchor` and seen from 2 × its longer side / perspective. */
export function projectCard(rect: number[], rotation: number[], perspective: number, anchor: [number, number], extent: [number, number] = [rect[2], rect[3]]): number[][] {
  const [x, y] = rect, w = Math.max(rect[2], 0), h = Math.max(rect[3], 0);
  const pivot = Number.isFinite(anchor[0]) && Number.isFinite(anchor[1]) ? anchor : [x + w / 2, y + h / 2];
  const depth = clamp(perspective, 0, 2);
  // The framed card's size sets the viewing distance.
  const distance = depth > 0 ? (Math.max(extent[0], extent[1], 0, 1) * 2) / Math.max(depth, 0.0001) : Infinity;
  const radians = Math.PI / 180;
  const sx = Math.sin(rotation[0] * radians), cx = Math.cos(rotation[0] * radians);
  const sy = Math.sin(rotation[1] * radians), cy = Math.cos(rotation[1] * radians);
  const sz = Math.sin(rotation[2] * radians), cz = Math.cos(rotation[2] * radians);
  const point = (px: number, py: number) => {
    const y1 = py * cx, z1 = py * sx;
    const x2 = px * cy + z1 * sy, z2 = -px * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz, y3 = x2 * sz + y1 * cz;
    const k = Number.isFinite(distance) ? distance / Math.max(distance - z2, distance * 0.12) : 1;
    return [pivot[0] + x3 * k, pivot[1] + y3 * k];
  };
  return [point(x - pivot[0], y - pivot[1]), point(x + w - pivot[0], y - pivot[1]), point(x + w - pivot[0], y + h - pivot[1]), point(x - pivot[0], y + h - pivot[1])];
}
function screenActive(project: Project, time: number) {
  const { timings } = sortedTimings(project.screenMotions || []);
  for (let k = timings.length - 1; k >= 0; k--)
    if (timings[k].start <= time) return !(timings[k].returnDuration > 0 && time >= timings[k].start + timings[k].duration + timings[k].returnDuration);
  return false;
}
/** Where the screen card is drawn at `time` on a `width` × `height` canvas. */
export function screenGeometry(project: Project, time: number, width: number, height: number, zooms: ZoomTrack) {
  const layout = canvasLayout(project, width, height);
  const crop = cropOf(project);
  const aspect = Math.max((project.width * crop.width) / (project.height * crop.height), 0.01);
  const aw = Math.max(width - 2 * layout.padding, 2), ah = Math.max(height - 2 * layout.padding, 2);
  const fw = Math.min(aw, ah * aspect), fh = fw / aspect;
  const fitted = [(width - fw) / 2, (height - fh) / 2, fw, fh];
  const c = project.canvas as Project["canvas"] & CanvasExtensions;
  const styleScale = Math.max(Math.min(width, height), 1) / 1080;
  const insets = decorationInsets(c.frameStyle, c.frameScale ?? 1, c.toolbarScale ?? 1, [fw, fh], styleScale);
  const viewport: AnchorViewport = { canvas: [width, height], fitted: [fw, fh], border: layout.borderWidth, insets };
  const base: ScreenState = { x: c.positionX ?? 0.5, y: c.positionY ?? 0.5, scale: c.scale ?? 1, rotationX: 0, rotationY: 0, rotationZ: 0, perspective: 0.65 };
  const { clips, timings } = sortedTimings(project.screenMotions || []);
  const state = (index: number | null): [ScreenState, Framing] => {
    if (index === null) return [base, "placement"];
    const m = clips[index];
    return [{ x: m.x, y: m.y, scale: m.scale, rotationX: m.rotationX, rotationY: m.rotationY, rotationZ: m.rotationZ, perspective: m.perspective }, "focus"];
  };
  const track = sampleTrack(timings, time, motionOf(project));
  let sample: ScreenLayoutSample;
  if (track.kind === "state") {
    const [st, framing] = state(track.index);
    sample = { state: st, offset: directOffset(st, viewport, framing), anchor: [st.x, st.y] };
  } else {
    const [a, af] = state(track.from), [b, bf] = state(track.to);
    const entering = track.to !== null;
    const inherited: [number, number] | null = entering && af === "focus" ? [a.x, a.y] : null;
    sample = interpolateLayout(a, b, track.progress, viewport, af, bf, inherited, entering ? [b.x, b.y] : [a.x, a.y]);
  }
  const manual = clamp(sample.state.scale, 0.2, 4);
  const w = fw * manual, h = fh * manual;
  const card0 = [fitted[0] + fw / 2 - w / 2 + sample.offset[0], fitted[1] + fh / 2 - h / 2 + sample.offset[1], w, h];
  const tolerance = layout.padding <= 1e-6 ? 2.0 : Math.max(width, height) * 1e-9;
  const covers = frameKind(layout.frameStyle) === null && !screenActive(project, time)
    && card0[0] <= tolerance && card0[1] <= tolerance && card0[0] + card0[2] >= width - tolerance && card0[1] + card0[3] >= height - tolerance;
  const covering: [number, number, number, number] | null = covers ? [-card0[0] / card0[2], -card0[1] / card0[3], width / card0[2], height / card0[3]] : null;
  const zoom = zooms.viewport(time, covering).viewport;
  const z = zoom.scale;
  // Magnified about the whole card's centre: a top toolbar does not push the content away.
  const growth = (manual * (z - 1)) / 2;
  let card = [
    card0[0] + card0[2] / 2 - (card0[2] * z) / 2 + zoom.translation[0] * card0[2] + (insets[3] - insets[1]) * growth,
    card0[1] + card0[3] / 2 - (card0[3] * z) / 2 + zoom.translation[1] * card0[3] + (insets[0] - insets[2]) * growth,
    card0[2] * z,
    card0[3] * z,
  ];
  const rotation = [sample.state.rotationX, sample.state.rotationY, sample.state.rotationZ];
  rotation[0] = clamp(rotation[0], -89, 89);
  rotation[1] = clamp(rotation[1], -89, 89);
  // The opening moves, scales, tilts and fades the card.
  const opening = openingSample(project, "screen", time);
  const ow = card[2] * opening.scale, oh = card[3] * opening.scale;
  card = [card[0] + card[2] / 2 - ow / 2 + opening.offset[0] * width, card[1] + card[3] / 2 - oh / 2 + opening.offset[1] * height, ow, oh];
  rotation[0] += opening.rotationX;
  rotation[1] += opening.rotationY;
  const perspective = clamp(clamp(sample.state.perspective, 0, 2) + opening.perspective, 0, 2);
  const opacity = opening.opacity;
  const anchor: [number, number] = [card[0] + card[2] * sample.anchor[0], card[1] + card[3] * sample.anchor[1]];
  const decoration = screenDecoration(project, card, [fw, fh], styleScale, manual * z * opening.scale);
  const extent: [number, number] = decoration ? [decoration.outer[2], decoration.outer[3]] : [card[2], card[3]];
  return { sample, card, covers, rotation, perspective, opacity, decoration, quad: projectCard(card, rotation, perspective, anchor, extent) };
}
export function effectsAt(
  project: Project,
  time: number,
  sourceTime: number,
  zoomScale: number,
  zooms: ZoomTrack = new ZoomTrack(project),
): EffectsScene {
  const segment = segmentAt(project, time)?.segment;
  const source = resolveSource(project, segment || {}),
    sourceCamera = { ...defaults.camera, ...source.camera };
  const camera = {
    ...defaults.camera,
    ...project.camera,
    sourcePath: sourceCamera.sourcePath,
    startOffset: sourceCamera.startOffset,
    sourceStartTime: sourceCamera.sourceStartTime,
    timeScale: sourceCamera.timeScale,
    sourceEndTime: sourceCamera.sourceEndTime,
    activeRanges: sourceCamera.activeRanges,
  };
  const cursor = { ...defaults.cursor, ...project.cursor },
    audio = { ...defaults.audio, ...project.audio };
  const geometry = screenGeometry(project, time, 1920, 1080, zooms);
  const screen: ScreenScene = {
    x: geometry.sample.state.x,
    y: geometry.sample.state.y,
    scale: geometry.sample.state.scale,
    rotationX: geometry.rotation[0],
    rotationY: geometry.rotation[1],
    rotationZ: geometry.rotation[2],
    perspective: geometry.perspective,
    opacity: geometry.opacity,
    corners: geometry.quad.map(([x, y]) => [x / 1920, y / 1080]),
  };
  const motion = motionOf(project);
  const cameraTime =
    (sourceTime - camera.startOffset) * camera.timeScale +
    camera.sourceStartTime;
  let cameraScene: CameraScene | null = null;
  if (
    camera.enabled &&
    camera.sourcePath &&
    sourceTime >= camera.startOffset &&
    (camera.sourceEndTime == null || cameraTime <= camera.sourceEndTime)
  ) {
    // On a 1920 × 1080 canvas, for a 16:9 picture.
    const g = cameraGeometry(project, time, 1920, 1080, zoomScale, 16 / 9);
    cameraScene = {
      sourcePath: camera.sourcePath,
      sourceTime: cameraTime,
      x: g.rect[0] / 1920,
      y: g.rect[1] / 1080,
      width: g.rect[2] / 1920,
      height: g.rect[3] / 1080,
      radius: g.radius,
      border: g.border,
      opacity: g.opacity,
      mirrored: g.mirrored,
      content: g.content,
    };
  }
  if (
    cameraScene &&
    camera.activeRanges &&
    !camera.activeRanges.some(
      (range) => sourceTime >= range.start && sourceTime < range.end,
    )
  )
    cameraScene.opacity = 0;
  const { stickers, backdrop: stickerBackdrop } = stickersAt(project, time, animatesStickers(introOf(project)));
  const stickerOpening = openingSample(project, "stickers", time);
  for (const s of stickers) {
    s.x += stickerOpening.offset[0];
    s.y += stickerOpening.offset[1];
    s.opacity *= stickerOpening.opacity;
    s.scale *= stickerOpening.scale;
  }
  const redactions: RedactionScene[] = [];
  for (const original of project.redactions || []) {
    const amount = redactionProgress(original,time);
    const r=amount>0?followMask(project,original,time):original;
    if (amount > 0)
      redactions.push({
        id: r.id,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        blurRadius: (4 + 44 * r.intensity) * amount,
        amount,
        style: r.style,
        cornerRadius: r.cornerRadius,
        dimming: r.style === "spotlight" ? r.spotlightDimming * amount : 0,
      });
  }
  const pointer = zooms.cursorAt(project, time);
  const c = pointer.cursor;
  return {
    camera: cameraScene,
    screen,
    stickers,
    stickerBackdrop,
    redactions,
    cursor: c ? { x: c.x, y: c.y, sprite: cursorSprite(cursor, c.asset), rotation: c.rotation, click: c.click } : null,
    systemGain: audio.systemMuted ? 0 : audio.systemVolume,
    microphoneGain: audio.microphoneMuted ? 0 : audio.microphoneVolume,
    focus: focusAt(project, time, pointer.position ? { x: pointer.position[0], y: pointer.position[1] } : null, zooms),
  };
}
function segmentAt(project: Project, time: number) {
  if (!Number.isFinite(time) || time < 0) return null;
  let start = 0;
  for (let i = 0; i < project.segments.length; i++) {
    const segment = project.segments[i];
    start = Math.max(start, segment.start ?? 0);
    if (time < start) return null;
    const end = start + segment.sourceDuration / segment.playbackRate;
    if (
      time < end ||
      (i === project.segments.length - 1 && Math.abs(time - end) < 1e-9)
    )
      return { segment, offset: time - start };
    start = end;
  }
  return null;
}
/** `zooms`: the project's prepared zooms (built from the complete project). */
export function sceneAt(project: Project, time: number, zooms: ZoomTrack = new ZoomTrack(project)): FrameScene | null {
  const located = segmentAt(project, time);
  if (!located) return null;
  const { segment, offset } = located;
  let source;
  try {
    source = resolveSource(project, segment);
  } catch {
    return null;
  }
  const sourceTime = segment.freeze ? segment.sourceStart : segment.sourceStart + offset * segment.playbackRate;
  const evaluated = zooms.cursorAt(project, time);
  const click = evaluated.cursor?.click ?? null;
  const pointer: PointerSample | null = evaluated.position
    ? { x: evaluated.position[0], y: evaluated.position[1], clicking: click !== null, clickProgress: click ?? 0 }
    : null;
  // The zoom's viewport, as the centre and scale of the part of the cropped
  // screen shown.
  const { viewport } = zooms.viewport(time);
  const [wx, wy, ww, wh] = viewportWindow(viewport);
  const scale = viewport.scale,
    focusX = wx + ww / 2,
    focusY = wy + wh / 2;
  return {
    outputTime: time,
    sourceTime,
    segmentId: segment.id,
    sourceId: segment.sourceId ?? null,
    sourcePath: source.sourcePath,
    sourceWidth: source.width,
    sourceHeight: source.height,
    scale,
    focusX,
    focusY,
    pointer,
    effects: effectsAt(project, time, sourceTime, scale, zooms),
  };
}

// Build once per immutable project edit: the zooms and the cursor are
// prepared once, so a frame costs O(log n). This mirrors Rust PreparedScene.
export function createSceneEvaluator(
  project: Project,
): (time: number) => FrameScene | null {
  const zooms = new ZoomTrack(project);
  return (time) => sceneAt(project, time, zooms);
}
