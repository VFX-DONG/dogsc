// Shared equations with dogsc-core/effects.rs and timeline.rs. Changes to either
// evaluator must pass tests/scene-parity.mjs against the Rust fixture generator.
import { defaults, type Project, type Segment } from "./model";
import { resolveSource, sourcePoint } from "./projectSources";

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
  x: number;
  y: number;
  size: number;
  opacity: number;
  shape: string;
  roundness: number;
  mirrored: boolean;
}
export interface StickerScene {
  id: string;
  sourcePath: string;
  x: number;
  y: number;
  width: number;
  rotation: number;
  opacity: number;
  scale: number;
  layer: number;
}
export interface RedactionScene {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  blurRadius: number;
  amount: number;
  style: string;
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
export interface EffectsScene {
  camera: CameraScene | null;
  screen: ScreenScene;
  stickers: StickerScene[];
  redactions: RedactionScene[];
  cursorOpacity: number;
  cursorSize: number;
  clickRadius: number;
  clickOpacity: number;
  clickColor: string;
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
const cameraRoundness = (shape: string, r: number) =>
  shape === "circle" ? 0.5 : shape === "square" ? 0 : clamp(r, 0, 0.5);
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
    logical = outputHeight / 1080,
    padding = c.padding * logical,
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
    borderWidth: (c.borderWidth ?? 0) * logical,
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
  pointer: PointerSample | null,
): FocusScene | null {
  const motions = (project.screenMotions || []) as (NonNullable<
      Project["screenMotions"]
    >[number] & { focusEffect?: FocusEffect | null })[],
    zooms = project.zooms as (Project["zooms"][number] & {
      focusEffect?: FocusEffect | null;
    })[];
  const screen = motions
      .filter(
        (m) =>
          m.start <= time &&
          m.focusEffect &&
          motionAmount(
            time,
            m.start,
            m.duration,
            m.transition,
            m.returnDuration,
          ) > 0,
      )
      .sort((a, b) => a.start - b.start)
      .at(-1),
    zoom = zooms
      .filter(
        (z) => time >= z.start && time < z.start + z.duration && z.focusEffect,
      )
      .sort((a, b) => a.start - b.start)
      .at(-1);
  const effect = screen?.focusEffect || zoom?.focusEffect;
  if (!effect) return null;
  const anchor = screen
      ? { x: screen.x, y: screen.y }
      : zoom
        ? { x: zoom.x, y: zoom.y }
        : { x: 0.5, y: 0.5 },
    amount = screen
      ? motionAmount(
          time,
          screen.start,
          screen.duration,
          screen.transition,
          screen.returnDuration,
        )
      : zoom
        ? envelope(time, zoom.start, zoom.duration, zoom.transition)
        : 0;
  if (amount <= 0) return null;
  const center =
      effect.target === "fixed"
        ? effect
        : effect.target === "pointer"
          ? pointer || anchor
          : anchor,
    crop = cropOf(project);
  return {
    shape: effect.shape,
    centerX: clamp((center.x - crop.x) / crop.width, 0, 1),
    centerY: clamp((center.y - crop.y) / crop.height, 0, 1),
    size: effect.size,
    blurRadius: effect.blur * 40,
    softness: effect.softness,
    dimming: effect.dimming,
    angle: effect.angle,
    amount,
  };
}
function latest(
  events: PointerEvent[],
  time: number,
  filter: (e: PointerEvent) => boolean = () => true,
) {
  let result: PointerEvent | undefined;
  for (const e of events)
    if (e.time <= time && filter(e) && (!result || e.time >= result.time))
      result = e;
  return result;
}
function lastActivity(events: PointerEvent[], time: number) {
  let previous: PointerEvent | undefined, result: number | undefined;
  for (const e of [...events].sort((a, b) => a.time - b.time)) {
    if (e.time > time) break;
    if (
      !previous ||
      previous.x !== e.x ||
      previous.y !== e.y ||
      (previous.kind === "hidden" && e.kind !== "hidden") ||
      e.kind.endsWith("Click")
    )
      result = e.time;
    previous = e;
  }
  return result;
}
export function pointerSample(
  events: PointerEvent[],
  time: number,
): PointerSample | null {
  if (!Number.isFinite(time)) return null;
  const before = latest(events, time);
  if (!before) return null;
  let after: PointerEvent | undefined;
  for (const e of events)
    if (e.time > time && (!after || e.time < after.time)) after = e;
  let { x, y } = before;
  if (after) {
    const gap = after.time - before.time;
    if (
      gap <= 0.12 ||
      (gap <= 0.5 && Math.hypot(after.x - before.x, after.y - before.y) <= 0.03)
    ) {
      const t = (time - before.time) / gap;
      x += (after.x - x) * t;
      y += (after.y - y) * t;
    }
  }
  const click = latest(
    events,
    time,
    (e) => e.kind.endsWith("Click") && time - e.time <= 0.18,
  );
  return {
    x,
    y,
    clicking: !!click,
    clickProgress: click ? (time - click.time) / 0.18 : 0,
  };
}
export function projectCorners(s: ScreenScene, aspect: number): number[][] {
  const radians = Math.PI / 180,
    sx = Math.sin(s.rotationX * radians),
    cx = Math.cos(s.rotationX * radians),
    sy = Math.sin(s.rotationY * radians),
    cy = Math.cos(s.rotationY * radians),
    sz = Math.sin(s.rotationZ * radians),
    cz = Math.cos(s.rotationZ * radians),
    d = 2 / Math.max(s.perspective, 0.01);
  return [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ].map(([u, v]) => {
    let x = u * aspect * s.scale,
      y = v * s.scale;
    let z = y * sx;
    y *= cx;
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    const perspective = d / Math.max(d - z, 0.1);
    return [s.x + (x * perspective) / aspect, s.y + y * perspective];
  });
}
export function effectsAt(
  project: Project,
  time: number,
  sourceTime: number,
  zoomScale: number,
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
    intro = { ...defaults.intro, ...project.intro },
    audio = { ...defaults.audio, ...project.audio };
  const screen: ScreenScene = {
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotationX: 0,
    rotationY: 0,
    rotationZ: 0,
    perspective: 0.65,
    opacity: 1,
    corners: [],
  };
  for (const m of [...(project.screenMotions || [])].sort(
    (a, b) => a.start - b.start,
  )) {
    if (time < m.start) break;
    const enter = Math.min(m.transition, m.duration);
    const amount =
      time < m.start + enter && enter > 0
        ? smoothstep((time - m.start) / enter)
        : time <= m.start + m.duration || m.returnDuration <= 0
          ? 1
          : 1 - smoothstep((time - m.start - m.duration) / m.returnDuration);
    if (amount > 0) {
      screen.x += (m.x - screen.x) * amount;
      screen.y += (m.y - screen.y) * amount;
      screen.scale += (m.scale - screen.scale) * amount;
      screen.rotationX += (m.rotationX - screen.rotationX) * amount;
      screen.rotationY += (m.rotationY - screen.rotationY) * amount;
      screen.rotationZ += (m.rotationZ - screen.rotationZ) * amount;
      screen.perspective = m.perspective;
    }
  }
  if (intro.enabled && intro.duration > 0 && time < intro.duration) {
    const progress = smoothstep(time / intro.duration);
    screen.opacity = progress;
    if (intro.preset === "sideSlide") screen.x += (1 - progress) * 0.3;
    else if (intro.preset === "light3D") {
      screen.rotationY += (1 - progress) * 28;
      screen.scale *= 0.85 + 0.15 * progress;
    } else screen.scale *= 0.75 + 0.25 * progress;
  }
  const crop = cropOf(project);
  screen.corners = projectCorners(
    screen,
    (project.width * crop.width) / (project.height * crop.height),
  );
  const cameraTime =
    (sourceTime - camera.startOffset) * camera.timeScale +
    camera.sourceStartTime;
  const cameraScene: CameraScene | null =
    camera.enabled &&
    camera.sourcePath &&
    sourceTime >= camera.startOffset &&
    (camera.sourceEndTime == null || cameraTime <= camera.sourceEndTime)
      ? {
          sourcePath: camera.sourcePath,
          sourceTime: cameraTime,
          x: camera.x,
          y: camera.y,
          size:
            camera.size *
            (1 + (camera.scaleDuringZoom - 1) * clamp(zoomScale - 1, 0, 1)),
          opacity: camera.opacity,
          shape: camera.shape,
          roundness: cameraRoundness(camera.shape, camera.roundness),
          mirrored: camera.mirrored,
        }
      : null;
  if (cameraScene) {
    for (const m of [...((project.cameraMotions || []) as CameraMotion[])].sort(
      (a, b) => a.start - b.start,
    )) {
      const amount = motionAmount(
        time,
        m.start,
        m.duration,
        m.transition,
        m.returnDuration,
      );
      if (amount > 0) {
        cameraScene.x += (m.x - cameraScene.x) * amount;
        cameraScene.y += (m.y - cameraScene.y) * amount;
        cameraScene.size += (m.size - cameraScene.size) * amount;
        cameraScene.roundness +=
          (cameraRoundness(m.shape, m.roundness) - cameraScene.roundness) *
          amount;
        cameraScene.opacity += (m.opacity - cameraScene.opacity) * amount;
        if (amount >= 0.5) cameraScene.shape = m.shape;
      }
    }
  }
  if (
    cameraScene &&
    camera.activeRanges &&
    !camera.activeRanges.some(
      (range) => sourceTime >= range.start && sourceTime < range.end,
    )
  )
    cameraScene.opacity = 0;
  const stickers: StickerScene[] = [];
  for (const s of project.stickers || []) {
    const amount = envelope(time, s.start, s.duration, s.transition);
    if (amount <= 0) continue;
    let { x, y, opacity } = s,
      scale = 1;
    switch (s.animation) {
      case "none":
        break;
      case "pop":
        scale = 0.75 + 0.25 * amount;
        opacity *= amount;
        break;
      case "slideLeft":
        x -= 0.2 * (1 - amount);
        opacity *= amount;
        break;
      case "slideRight":
        x += 0.2 * (1 - amount);
        opacity *= amount;
        break;
      case "slideUp":
        y -= 0.2 * (1 - amount);
        opacity *= amount;
        break;
      case "slideDown":
        y += 0.2 * (1 - amount);
        opacity *= amount;
        break;
      default:
        opacity *= amount;
    }
    stickers.push({
      id: s.id,
      sourcePath: s.sourcePath,
      x,
      y,
      width: s.width,
      rotation: s.rotation,
      opacity,
      scale,
      layer: s.layer,
    });
  }
  stickers.sort((a, b) => a.layer - b.layer);
  const redactions: RedactionScene[] = [];
  for (const r of project.redactions || []) {
    const amount = envelope(time, r.start, r.duration, r.transition);
    if (amount > 0)
      redactions.push({
        id: r.id,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        blurRadius: r.intensity * 40,
        amount,
        style: r.style,
      });
  }
  const events = source.pointerEvents || [],
    pointerTime = sourceTime - cursor.timeOffset,
    last = lastActivity(events, pointerTime),
    hidden = latest(events, pointerTime)?.kind === "hidden";
  const cursorOpacity =
    cursor.visible && !hidden && last !== undefined
      ? cursor.hideWhenIdle
        ? 1 - smoothstep((pointerTime - last - cursor.idleDelay) / 0.2)
        : 1
      : 0;
  const click = latest(
      events,
      pointerTime,
      (e) => pointerTime - e.time < 0.35 && e.kind.endsWith("Click"),
    ),
    progress = click ? (pointerTime - click.time) / 0.35 : 1;
  return {
    camera: cameraScene,
    screen,
    stickers,
    redactions,
    cursorOpacity,
    cursorSize: cursor.size,
    clickRadius: cursor.size * (0.5 + progress),
    clickOpacity: cursor.clickEffect && !hidden ? 1 - progress : 0,
    clickColor: cursor.clickColor,
    systemGain: audio.systemMuted ? 0 : audio.systemVolume,
    microphoneGain: audio.microphoneMuted ? 0 : audio.microphoneVolume,
    focus: focusAt(
      project,
      time,
      mapPointer(project, source, pointerSample(events, pointerTime), segment),
    ),
  };
}
function segmentAt(project: Project, time: number) {
  if (!Number.isFinite(time) || time < 0) return null;
  let start = 0;
  for (let i = 0; i < project.segments.length; i++) {
    const segment = project.segments[i],
      end = start + segment.sourceDuration / segment.playbackRate;
    if (
      time < end ||
      (i === project.segments.length - 1 && Math.abs(time - end) < 1e-9)
    )
      return { segment, offset: time - start };
    start = end;
  }
  return null;
}
function mapPointer(
  project: Project,
  source: { width: number; height: number },
  pointer: PointerSample | null,
  segment?: Pick<Segment,"placement">,
): PointerSample | null {
  return pointer
    ? { ...pointer, ...sourcePoint(project, source, pointer.x, pointer.y, segment) }
    : null;
}
export function sceneAt(project: Project, time: number): FrameScene | null {
  const located = segmentAt(project, time);
  if (!located) return null;
  const { segment, offset } = located;
  let source;
  try {
    source = resolveSource(project, segment);
  } catch {
    return null;
  }
  const sourceTime = segment.sourceStart + offset * segment.playbackRate,
    cursor = { ...defaults.cursor, ...project.cursor };
  const events = source.pointerEvents || [];
  const pointer = pointerSample(events, sourceTime - cursor.timeOffset);
  let scale = 1,
    focusX = 0.5,
    focusY = 0.5,
    zoom: Project["zooms"][number] | undefined;
  for (const z of project.zooms)
    if (
      time >= z.start &&
      time <= z.start + z.duration &&
      (!zoom || z.start >= zoom.start)
    )
      zoom = z;
  if (zoom) {
    const ramp = Math.min(zoom.transition, zoom.duration / 2),
      progress =
        ramp <= 1e-9
          ? 1
          : clamp(
              Math.min(
                (time - zoom.start) / ramp,
                (zoom.start + zoom.duration - time) / ramp,
              ),
              0,
              1,
            ),
      eased = progress * progress * (3 - 2 * progress);
    scale = 1 + (zoom.scale - 1) * eased;
    const inset = 0.5 / scale,
      crop = cropOf(project);
    focusX = clamp(
      0.5 + ((zoom.x - crop.x) / crop.width - 0.5) * eased,
      inset,
      1 - inset,
    );
    focusY = clamp(
      0.5 + ((zoom.y - crop.y) / crop.height - 0.5) * eased,
      inset,
      1 - inset,
    );
  }
  if (pointer && !cursor.smoothing) {
    const e = latest(events, sourceTime - cursor.timeOffset);
    if (e) {
      pointer.x = e.x;
      pointer.y = e.y;
    }
  }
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
    pointer: mapPointer(project, source, pointer, segment),
    effects: effectsAt(project, time, sourceTime, scale),
  };
}

// Build once per immutable project edit, then sample without scanning/sorting a
// long pointer recording. This mirrors Rust PreparedScene.
type PointerIndex = { events: PointerEvent[]; clicks: PointerEvent[]; activity: number[] };
// Pointer recordings are shared by reference across edits (see projectClone.ts),
// so the sorted index of a take survives every edit that leaves the take alone.
const pointerIndices = new WeakMap<PointerEvent[], PointerIndex>();

export function createSceneEvaluator(
  project: Project,
): (time: number) => FrameScene | null {
  const makeIndex = (raw: PointerEvent[]): PointerIndex => {
    const cached = pointerIndices.get(raw);
    if (cached) return cached;
    const index = buildIndex(raw);
    pointerIndices.set(raw, index);
    return index;
  };
  const buildIndex = (raw: PointerEvent[]): PointerIndex => {
    const events = [...raw].sort((a, b) => a.time - b.time),
      clicks = events.filter((e) => e.kind.endsWith("Click")),
      activity: number[] = [];
    let previous: PointerEvent | undefined;
    for (const e of events) {
      if (
        !previous ||
        previous.x !== e.x ||
        previous.y !== e.y ||
        (previous.kind === "hidden" && e.kind !== "hidden") ||
        e.kind.endsWith("Click")
      )
        activity.push(e.time);
      previous = e;
    }
    return { events, clicks, activity };
  };
  const indices = new Map<string | null, ReturnType<typeof makeIndex>>();
  indices.set(null, makeIndex(project.pointerEvents || []));
  for (const source of project.sources || [])
    indices.set(source.id, makeIndex(source.pointerEvents || []));
  const bare = {
      ...project,
      pointerEvents: [],
      sources: project.sources?.map((source) => ({
        ...source,
        pointerEvents: [],
      })),
    },
    cursor = { ...defaults.cursor, ...project.cursor };
  const upper = (length: number, get: (i: number) => number, time: number) => {
    let lo = 0,
      hi = length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (get(mid) <= time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (time) => {
    const scene = sceneAt(bare, time);
    if (!scene) return null;
    const indexed = indices.get(scene.sourceId);
    if (!indexed) return null;
    const { events, clicks, activity } = indexed;
    const t = scene.sourceTime - cursor.timeOffset,
      index = upper(events.length, (i) => events[i].time, t),
      clickIndex = upper(clicks.length, (i) => clicks[i].time, t),
      click = clicks[clickIndex - 1],
      lastIndex = upper(activity.length, (i) => activity[i], t),
      last = activity[lastIndex - 1];
    if (index > 0) {
      const e = events[index - 1],
        next = events[index];
      let { x, y } = e;
      if (cursor.smoothing && next) {
        const gap = next.time - e.time;
        if (
          gap <= 0.12 ||
          (gap <= 0.5 && Math.hypot(next.x - e.x, next.y - e.y) <= 0.03)
        ) {
          const progress = (t - e.time) / gap;
          x += (next.x - x) * progress;
          y += (next.y - y) * progress;
        }
      }
      const clicking = !!click && t - click.time <= 0.18;
      scene.pointer = {
        x,
        y,
        clicking,
        clickProgress: clicking ? (t - click.time) / 0.18 : 0,
      };
    }
    const hidden = events[index - 1]?.kind === "hidden";
    scene.effects.cursorOpacity =
      cursor.visible && !hidden && last !== undefined
        ? cursor.hideWhenIdle
          ? 1 - smoothstep((t - last - cursor.idleDelay) / 0.2)
          : 1
        : 0;
    const progress =
      click && t - click.time < 0.35 ? (t - click.time) / 0.35 : 1;
    scene.effects.clickRadius = cursor.size * (0.5 + progress);
    scene.effects.clickOpacity =
      cursor.clickEffect && !hidden ? 1 - progress : 0;
    const segment = project.segments.find(segment => segment.id === scene.segmentId);
    if (!segment) return null;
    const source = resolveSource(project, segment);
    scene.pointer = mapPointer(project, source, scene.pointer, segment);
    scene.effects.focus = focusAt(
      project,
      time,
      mapPointer(
        project,
        source,
        index > 0 ? pointerSample(events.slice(index - 1, index + 1), t) : null,
        segment,
      ),
    );
    return scene;
  };
}
