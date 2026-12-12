/**
 * Unified Style Packaging Engine — Types & Extensible Registry Contracts.
 *
 * Design principle:
 *   Content (subtitles, bookmarks, titles, callouts, keystrokes) is completely
 *   decoupled from visual packaging. Switching a style pack swaps only the
 *   skin/motion renderer while preserving text, timing, targets, and bindings.
 *
 * Extension tiers:
 *   L1: Custom variants (recolored / sticker-swapped derivatives of any pack)
 *   L2: Declarative JSON style packs referencing built-in primitives & textures
 *   L3: Full programmatic TypeScript packs registered into PACK_REGISTRY
 */

export type BuiltinPackId = "acid" | "doodle" | "zine" | "marker" | "gallery" | "galleryPop";
export type PackId = BuiltinPackId | (string & {});

export type PackSlot =
  | "pack"
  | "title"
  | "chapter"
  | "chapterBar"
  | "subtitle"
  | "callout"
  | "sticker"
  | "keystroke";

export type TitleVariant = "corner" | "hero";
export type CalloutMode = "pointer" | "step" | "bubble" | "sticker";
export type DoodleMood = "happy" | "shocked" | "curious" | "warning" | "sweat" | "smug";

export interface PackSwatch {
  id: string;
  label: string;
  color: string;
}

export interface PackPalette {
  /** Primary punchy accent (acid lime, butter yellow, vintage pine, neon highlighter). */
  accent: string;
  /** Secondary accent (vermilion stamp, coral keycap, etc.). */
  secondary: string;
  /** Primary card / bar surface. */
  surface: string;
  /** High-contrast ink on surface. */
  ink: string;
  /** Ink on accent highlight blocks. */
  accentInk: string;
  /** Subtle track / muted tone. */
  muted: string;
}

export interface PackRenderTitleArgs {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  unit: number;
  /** 0..1 overall envelope progress (enter/exit). */
  progress: number;
  /** 0..1 enter progress for staggered sub-element choreography. */
  enter: number;
  /** Is exiting phase. */
  exiting: boolean;
  /** Layout variant: compact corner badge vs full-width hero. */
  variant: TitleVariant;
  /** Is this rendered as a chapter transition card vs standalone title. */
  isChapter: boolean;
  badge: string;
  title: string;
  subtitle: string;
  accent?: string;
  mood?: DoodleMood;
}

export interface PackRenderChapterBarArgs {
  pass?: import("../chapterBar").ChapterPass;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  unit: number;
  position: "top" | "bottom";
  time: number;
  totalDuration: number;
  chapters: readonly { index: number; start: number; end: number; title: string }[];
  opacity: number;
  fontSize: number;
  accent?: string;
  customSticker?: string;
}

export interface PackRenderSubtitleArgs {
  ctx: CanvasRenderingContext2D;
  text: string;
  width: number;
  height: number;
  unit: number;
  x: number;
  y: number;
  maxWidth: number;
  size: number;
  weight: number;
  align: "left" | "center" | "right";
  lineHeight: number;
  accent?: string;
  /** Only measure layout box when true (avoids drawing during bounds pass). */
  measureOnly?: boolean;
}

export interface PackSubtitleLayout {
  box: { left: number; top: number; width: number; height: number };
  draw: () => void;
}

export interface PackRenderCalloutArgs {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  unit: number;
  progress: number;
  enter: number;
  mode: CalloutMode;
  text: string;
  badgeNumber: number;
  bx: number;
  by: number;
  tx: number;
  ty: number;
  accent?: string;
  mood?: DoodleMood;
  /** Optional keystroke chips if rendered as a static shortcut card. */
  keys?: string[];
}

export interface PackRenderKeystrokeArgs {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  unit: number;
  position: "bottom-left" | "bottom-right" | "top-left" | "top-right" | "bottom-center";
  scale: number;
  opacity: number;
  accent?: string;
  items: readonly {
    label: string;
    kind: "key" | "shortcut" | "mouse";
    mouseButton?: "left" | "right" | "middle";
    alpha: number;
    age: number;
  }[];
  showMouse: boolean;
}

export interface StylePack {
  id: PackId;
  /** Display name (Chinese source key for i18n). */
  name: string;
  /** Short 2–4 char pill label. */
  shortName: string;
  /** One-line design tagline. */
  tagline: string;
  /** Primary font family bundled in DogSC. */
  font: string;
  /** Curated accent palette options so users cannot accidentally break contrast. */
  swatches: readonly PackSwatch[];
  palette: PackPalette;
  /** Optional custom pack metadata (L1/L2 extensions). */
  custom?: boolean;
  basePackId?: BuiltinPackId;
  renderTitle: (args: PackRenderTitleArgs) => {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  renderChapterBar: (args: PackRenderChapterBarArgs) => {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  measureChapterBar: (
    width: number,
    height: number,
    position: "top" | "bottom",
    fontSize: number,
  ) => { left: number; top: number; width: number; height: number };
  layoutSubtitle: (args: PackRenderSubtitleArgs) => PackSubtitleLayout;
  renderCallout: (args: PackRenderCalloutArgs) => {
    centerX: number;
    centerY: number;
    width: number;
    height: number;
  };
  renderKeystroke: (args: PackRenderKeystrokeArgs) => void;
  measureKeystroke: (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => { left: number; top: number; width: number; height: number };
}

/** Declarative L1/L2 custom pack JSON schema (safe, local, portable). */
export interface CustomPackSpec {
  version: 1;
  id: string;
  name: string;
  shortName?: string;
  tagline?: string;
  basePack: BuiltinPackId;
  accent: string;
  secondary?: string;
  surface?: string;
  ink?: string;
  font?: string;
  customSticker?: string;
}
