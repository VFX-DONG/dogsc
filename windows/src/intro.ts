// The opening. Mirrors dogsc-core/src/intro.rs; tests/scene-parity.mjs
// compares the two.
import { defaults, type IntroStyle, type Project } from "./model";
import { resolveSource } from "./projectSources";
import { curveProgress } from "./stickers";

export const MINIMUM_ELEMENT_DURATION = 0.18;
export const OPENING_ELEMENTS = ["screen", "camera", "stickers"] as const;
export type OpeningElement = (typeof OPENING_ELEMENTS)[number];

/** `offset` in fractions of the canvas. */
export interface OpeningSample { opacity: number; scale: number; offset: [number, number]; rotationX: number; rotationY: number; perspective: number }
export const IDENTITY: OpeningSample = { opacity: 1, scale: 1, offset: [0, 0], rotationX: 0, rotationY: 0, perspective: 0 };

export const introOf = (project: Pick<Project, "intro">): IntroStyle => ({ ...defaults.intro, ...project.intro });
const clampedDuration = (intro: IntroStyle) => (Number.isFinite(intro.duration) ? Math.min(Math.max(intro.duration, 0.4), 8) : 2.2);
function maximumStagger(intro: IntroStyle, count: number) {
  if (count <= 1) return 1.2;
  return Math.min(Math.max(clampedDuration(intro) - MINIMUM_ELEMENT_DURATION, 0) / (count - 1), 1.2);
}
export const animatesStickers = (intro: IntroStyle) => intro.enabled && (intro.includedElements ?? []).includes("stickers");

export function openingElements(project: Project): OpeningElement[] {
  const intro = introOf(project);
  let hasCamera = false;
  try {
    const camera = { ...defaults.camera, ...project.camera };
    hasCamera = !!camera.enabled && !!resolveSource(project, project.segments[0] ?? {}).camera?.sourcePath;
  } catch {
    hasCamera = false;
  }
  const hasSticker = (project.stickers || []).some((s) => s.start <= 0.0001 && s.start + s.duration > 0.0001);
  const order: OpeningElement[] = [];
  for (const e of intro.elementOrder ?? []) {
    const known = OPENING_ELEMENTS.find((k) => k === e);
    if (known && !order.includes(known)) order.push(known);
  }
  for (const e of OPENING_ELEMENTS) if (!order.includes(e)) order.push(e);
  return order
    .filter((e) => (intro.includedElements ?? []).includes(e))
    .filter((e) => (e === "camera" ? hasCamera : e === "stickers" ? hasSticker : true));
}

export function openingSample(project: Project, element: OpeningElement, time: number): OpeningSample {
  const intro = introOf(project);
  const duration = clampedDuration(intro);
  if (!intro.enabled || !(time < duration)) return IDENTITY;
  const active = openingElements(project);
  const index = active.indexOf(element);
  if (index < 0) return IDENTITY;
  const included = (intro.includedElements ?? []).filter((e) => (OPENING_ELEMENTS as readonly string[]).includes(e)).length;
  let stagger = Math.min(Math.max(intro.stagger !== undefined && Number.isFinite(intro.stagger) ? intro.stagger : 0.16, 0), maximumStagger(intro, included));
  stagger = Math.min(stagger, maximumStagger(intro, active.length));
  const lastDelay = stagger * Math.max(active.length - 1, 0);
  const item = Math.max(duration - lastDelay, MINIMUM_ELEMENT_DURATION);
  const linear = Math.min(Math.max((time - stagger * index) / item, 0), 1);
  const eased = curveProgress(intro.motionCurve, linear, intro.customCurve);
  const opacity = curveProgress(intro.motionCurve, Math.min(linear * 1.65, 1), intro.customCurve);
  const remaining = 1 - eased;
  const rotationRemaining = (1 - linear) ** 1.5;
  const overshoot = 1 + 1.35 * (linear - 1) ** 3 + 0.35 * (linear - 1) ** 2;
  let start: number, offset: [number, number], rx = 0, ry = 0, perspective = 0;
  const preset = intro.preset;
  if (preset === "converge") {
    [start, offset] = element === "screen" ? [0.72, [-1.05, -0.62]] : element === "camera" ? [0.58, [1.12, 0.72]] : [0.62, [-1.3, -0.7]];
  } else if (preset === "sideSlide") {
    [start, offset] = element === "screen" ? [0.94, [-1.12, 0]] : element === "camera" ? [0.88, [1.15, 0]] : [0.9, [-1.35, 0]];
  } else if (element === "screen") {
    [start, offset] = [0.8, [-1.05, 0.08]];
    rx = 9 * rotationRemaining;
    ry = -22 * rotationRemaining;
    perspective = 0.72 * rotationRemaining;
  } else [start, offset] = element === "camera" ? [0.72, [1.1, 0.16]] : [0.76, [-1.3, -0.12]];
  const settled = Math.min(Math.max(overshoot, 0), 1.04);
  return {
    opacity,
    scale: start + (settled - start) * eased,
    offset: [offset[0] * remaining, offset[1] * remaining],
    rotationX: rx,
    rotationY: ry,
    perspective,
  };
}
