import { betweenPlanes, planeAt, followReference } from "./followGeometry";
import { resolveCanvasRatio } from "./canvasRatio";
import { clipRanges, videoDuration } from "./model";
import { ADJACENCY, motionOf, resolveZooms, sortedTimings } from "./motion";
import { overlaySpan, type OverlaySpan } from "./overlaySamples";
import type { GraphicStyle } from "./graphicStyle";
import { graphicContent, graphicEvents, showsProgress } from "./graphicBindings";
import { paintGraphic, graphicHit, type GraphicHit } from "./graphicPainter";
import { ZoomTrack } from "./autoZoom";
import { quadMap } from "./CanvasMediaEditor";
import { totalDuration, uid, type BezierCurve, type ElementCurve, type Project } from "./model";
import { drawPlayheadSticker, type BuiltinPlayheadStickerId } from "./playheadStickers";
import { cropOf, screenGeometry } from "./scene";
import { byLayerThenId, curveProgress, exitPreset } from "./stickers";
import { fontStack } from "./subtitles";
import { t } from "./i18n";
import {
  drawDoodleSticker,
  getStylePack,
  resolveTitleCardContent,
  type CalloutMode,
  type DoodleMood,
  type DoodleStickerId,
  type TitleVariant,
} from "./packaging";

export type TitleCardLayout =
  | "swiss"
  | "popBadge"
  | "peekSticker"
  | "retroPop"
  | "cinemaBand"
  | "journal"
  | "center"
  | "corner"
  | "card"
  | "hud";
export type CalloutVariant = "pill" | "arrow" | "badge";
export type OverlayTheme = "auto" | "dark" | "light" | "accent";

export interface TitleCardPresetDef {
  id: TitleCardLayout;
  label: string;
  description: string;
  category: "clean" | "cartoon" | "tech";
  swatch: string;
}

/** Extensible registry of Title & Chapter Card layouts across Clean, Cartoon, and Tech styles. */
export const TITLE_CARD_PRESETS: readonly TitleCardPresetDef[] = [
  { id: "swiss", label: "极简瑞士排版", description: "简洁 · 暖白纸卡大序号", category: "clean", swatch: "linear-gradient(135deg, #f6f3ec 0%, #ebe5d8 100%)" },
  { id: "cinemaBand", label: "电影感暖调宽幅", description: "简洁 · 琥珀竖线哑光底带", category: "clean", swatch: "linear-gradient(135deg, #221f1c 0%, #3b2f24 100%)" },
  { id: "popBadge", label: "撞色胶囊角标", description: "卡通 · 奶油黄粗描边徽章", category: "cartoon", swatch: "linear-gradient(135deg, #f8d448 0%, #f8f7f3 60%)" },
  { id: "peekSticker", label: "探头贴纸章节卡", description: "卡通 · 粗描边卡 + 探头萌宠", category: "cartoon", swatch: "linear-gradient(135deg, #fff5e2 0%, #f8d4a4 100%)" },
  { id: "retroPop", label: "复古波普对话标", description: "卡通 · 复古笑脸 + 珊瑚撞色", category: "cartoon", swatch: "linear-gradient(135deg, #f8cf46 0%, #eb796a 100%)" },
  { id: "journal", label: "杂志手账贴纸风", description: "卡通 · 米纸点阵 + 薄荷胶带", category: "cartoon", swatch: "linear-gradient(135deg, #efe8da 0%, #b7dfd1 100%)" },
  { id: "corner", label: "左下毛玻璃角标", description: "科技 · 发光蓝条章节提示", category: "tech", swatch: "linear-gradient(135deg, #1b2434 0%, #2b456d 100%)" },
  { id: "hud", label: "精密标尺 HUD", description: "科技 · 取景框 + 刻度标尺", category: "tech", swatch: "linear-gradient(135deg, #121822 0%, #1d3549 100%)" },
  { id: "center", label: "极简居中大片", description: "简洁 · 居中主副标题 + 细线", category: "clean", swatch: "linear-gradient(135deg, #1a1f2b 0%, #2a3242 100%)" },
  { id: "card", label: "全屏毛玻璃卡片", description: "科技 · 居中磨砂过场", category: "tech", swatch: "linear-gradient(135deg, #212838 0%, #303a52 100%)" },
];

export interface VisualOverlayBase {
  /** Paint immediately before this media object. Missing anchors fall back to the foreground. */
  beforeStickerId?: string;
  /** Unified style pack id ("acid" | "doodle" | "zine" | "marker" | custom). */
  packId?: string;
  id: string;
  start: number;
  duration: number;
  enterDuration: number;
  exitDuration: number;
  curve: ElementCurve;
  customCurve?: BezierCurve;
  theme: OverlayTheme;
  accentColor?: string;
}

export interface TitleCardOverlay extends VisualOverlayBase {
  kind: "titleCard";
  layout: TitleCardLayout;
  /** Unified pack layout variant: compact corner badge vs hero centered title. */
  packVariant?: TitleVariant;
  /** Distinguishes chapter transition cards from standalone titles. */
  isChapter?: boolean;
  /** Optional bookmark id; when set, dynamically syncs chapter number & title from bookmarks. */
  markerId?: string;
  badge?: string;
  title: string;
  subtitle?: string;
  /** Optional sticker for cartoon card presets (peekSticker / retroPop). */
  sticker?: BuiltinPlayheadStickerId;
  customSticker?: string;
}

export interface CalloutOverlay extends VisualOverlayBase {
  kind: "callout";
  graphic?: GraphicStyle;
  variant: CalloutVariant;
  /** Unified pack callout mode: pointer (circle+arrow), step (numbered), bubble (note), or standalone sticker. */
  packMode?: CalloutMode;
  /** Expressive face mood for Doodle Pop callouts. */
  doodleMood?: DoodleMood;
  /** Standalone hand-drawn doodle sticker id when packMode === "sticker". */
  doodleStickerId?: DoodleStickerId;
  /** Scale multiplier for standalone doodle stickers (0.4–3.0). */
  doodleStickerScale?: number;
  /** Rotation in degrees for standalone doodle stickers (-180..180). */
  doodleStickerRotation?: number;
  text: string;
  badgeNumber?: number;
  /** Bubble position (0–1 in screen space when attachToScreen=true, else canvas space). */
  x: number;
  y: number;
  /** Target pointer position for arrow callouts (0–1). */
  targetX: number;
  targetY: number;
  /** Automatically track screen zoom & 3D screen motion. */
  attachToScreen: boolean;
  followPlane?: number[][];
  followSourceId?:string;
}

export type VisualOverlay = TitleCardOverlay | CalloutOverlay;

export function graphicAnchor(project:Project, item:VisualOverlay):string|undefined {
  return item.beforeStickerId && project.stickers?.some(s=>s.id===item.beforeStickerId)
    ? item.beforeStickerId : undefined;
}

export function moveGraphic(project:Project,id:string,direction:1|-1) {
  const list=project.overlays ?? [];
  const index=list.findIndex(o=>o.id===id);
  if(index<0)return;
  const anchor=graphicAnchor(project,list[index]);
  for(let i=index+direction;i>=0 && i<list.length;i+=direction) {
    if(graphicAnchor(project,list[i])!==anchor)continue;
    [list[index],list[i]]=[list[i],list[index]];
    return;
  }
}

// Keep the foreground composite intact. Each object behind media has its own
// cache and animation samples so editing one does not rerasterize its neighbors.
// Preserve the full project end for chapter bindings in shortened passes.
export function graphicPasses(project:Project) {
  const overlays=project.overlays ?? [];
  const media=[...(project.stickers ?? [])].sort(byLayerThenId);
  const groups=new Map(media.map(s=>[s.id,[] as VisualOverlay[]]));
  const front:VisualOverlay[]=[];
  for(const item of overlays) (groups.get(item.beforeStickerId ?? "") ?? front).push(item);
  const renderDuration=totalDuration(project);
  const passes:{project:Project;beforeStickerId?:string}[]=[];
  for(const [beforeStickerId,items] of groups) {
    for(const item of items)passes.push({beforeStickerId,project:{...project,renderDuration,overlays:[item]}});
  }
  // Give each graphic its own sample boundaries and immutable bitmap keys.
  // An animated callout must not rerasterize a neighbouring held title.
  for(const item of front)passes.push({project:overlays.length===1?project:{...project,renderDuration,overlays:[item]}});
  return passes;
}

export function makeTitleCard(
  time: number,
  totalDur: number,
  layout: TitleCardLayout = "swiss",
): TitleCardOverlay {
  const room = totalDur > time ? totalDur - time : 3;
  return {
    id: `ov:${uid()}`,
    kind: "titleCard",
    start: Math.max(0, Number(time.toFixed(2))),
    duration: Math.max(0.8, Math.min(3.2, room || 3)),
    enterDuration: 0.45,
    exitDuration: 0.35,
    curve: "swift",
    theme: "auto",
    layout,
    badge: "01",
    title: t("核心功能演示"),
    subtitle: t("自动聚焦 · 丝滑呈现"),
    sticker: "shiba",
  };
}

export function makeCallout(
  time: number,
  totalDur: number,
  variant: CalloutVariant = "arrow",
  badgeNumber = 1,
): CalloutOverlay {
  const room = totalDur > time ? totalDur - time : 3.5;
  return {
    id: `ov:${uid()}`,
    kind: "callout",
    start: Math.max(0, Number(time.toFixed(2))),
    duration: Math.max(0.6, Math.min(3.5, room || 3.5)),
    enterDuration: 0.32,
    exitDuration: 0.25,
    curve: "swift",
    theme: "auto",
    variant,
    text: variant === "badge" ? t("点击此处开始") : t("关键操作入口"),
    badgeNumber,
    x: 0.62,
    y: 0.34,
    targetX: 0.44,
    targetY: 0.48,
    attachToScreen: true,
  };
}

export function hasVisualOverlays(project: Project | null): boolean {
  return Boolean(project?.overlays?.length);
}

/** Detect whether the stage canvas background is visually bright so "auto" theme adapts cleanly. */
function isLightStageBackground(bg?: string): boolean {
  if (!bg) return false;
  const hex = bg.match(/#([0-9a-f]{6})/i)?.[1];
  if (!hex) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b > 165;
}

function resolveOverlayPalette(project: Project, overlay: VisualOverlay) {
  const accent = overlay.accentColor || "#6ea2f5";
  const light =
    overlay.theme === "light" ||
    (overlay.theme === "auto" && isLightStageBackground(project.canvas?.background));
  if (overlay.theme === "accent") {
    return {
      bg: accent,
      border: "rgba(255, 255, 255, 0.32)",
      ink: "#ffffff",
      sub: "rgba(255, 255, 255, 0.85)",
      accent: "#ffffff",
      scrim: "rgba(12, 16, 26, 0.42)",
    };
  }
  if (light) {
    return {
      bg: "rgba(255, 255, 255, 0.86)",
      border: "rgba(25, 35, 51, 0.14)",
      ink: "#161d2b",
      sub: "rgba(22, 29, 43, 0.68)",
      accent,
      scrim: "rgba(242, 246, 252, 0.72)",
    };
  }
  return {
    bg: "rgba(18, 22, 30, 0.82)",
    border: "rgba(255, 255, 255, 0.16)",
    ink: "#f6f8fc",
    sub: "rgba(229, 234, 245, 0.74)",
    accent,
    scrim: "rgba(10, 13, 20, 0.58)",
  };
}

function overlayEnvelope(overlay: VisualOverlay, time: number): number {
  const elapsed = time - overlay.start;
  const remaining = overlay.start + overlay.duration - time;
  if (elapsed < 0 || remaining <= 0) return 0;
  if (overlay.kind === "callout" && overlay.graphic?.motion === "still") return 1;
  let enter = 1;
  if (overlay.enterDuration > 0.001 && elapsed < overlay.enterDuration) {
    enter = curveProgress(overlay.curve, elapsed / overlay.enterDuration, overlay.customCurve);
  }
  let exit = 1;
  if (overlay.exitDuration > 0.001 && remaining < overlay.exitDuration) {
    exit = curveProgress(overlay.curve, remaining / overlay.exitDuration, overlay.customCurve);
  }
  // The frame under the insertion playhead must already identify the target.
  // Start with a readable label, then draw the remaining emphasis and fade out.
  if (overlay.kind === "callout" && overlay.graphic) enter = .55 + .45 * enter;
  return Math.max(0, Math.min(1, enter * exit));
}

export function mapOverlayPoint(
  project: Project,
  time: number,
  width: number,
  height: number,
  x: number,
  y: number,
  attachToScreen: boolean,
  prepared?: ZoomTrack,
  reference?: number[][],
): [number, number] {
  if (!attachToScreen) return [x * width, y * height];
  if(reference)[x,y]=betweenPlanes(reference,planeAt(project,time),x,y);
  const zooms = prepared ?? new ZoomTrack(project);
  const geo = screenGeometry(project, time, width, height, zooms);
  const quad = quadMap(geo.quad);
  const crop = cropOf(project);
  return quad.map((x - crop.x) / crop.width, (y - crop.y) / crop.height);
}

export function unmapOverlayPoint(
  project: Project,
  time: number,
  width: number,
  height: number,
  px: number,
  py: number,
  attachToScreen: boolean,
  reference?: number[][],
): [number, number] {
  if (!attachToScreen) return [px / Math.max(1, width), py / Math.max(1, height)];
  const zooms = new ZoomTrack(project);
  const geo = screenGeometry(project, time, width, height, zooms);
  const quad = quadMap(geo.quad);
  const crop = cropOf(project);
  const [u, v] = quad.unmap([px, py]);
  const x=crop.x + u * crop.width,y=crop.y + v * crop.height;
  return reference?betweenPlanes(planeAt(project,time),reference,x,y):[x,y];
}

/** Preserve both visible endpoints when switching coordinate spaces. */
export function calloutFollowPatch(p:Project,item:CalloutOverlay,time:number,follow:boolean) {
  const h=1080,w=Math.max(2,2*Math.round(h*resolveCanvasRatio(p.canvas,p.width,p.height)/2));
  const ref=follow?followReference(p,time):{followPlane:undefined,followSourceId:undefined};
  const convert=(x:number,y:number)=>{
    const [px,py]=mapOverlayPoint(p,time,w,h,x,y,item.attachToScreen,undefined,item.followPlane);
    return unmapOverlayPoint(p,time,w,h,px,py,follow);
  };
  const [x,y]=convert(item.x,item.y),[targetX,targetY]=convert(item.targetX,item.targetY);
  return {x,y,targetX,targetY,attachToScreen:follow,...ref};
}

function drawTitleCard(
  ctx: CanvasRenderingContext2D,
  project: Project,
  item: TitleCardOverlay,
  progress: number,
  time: number,
  width: number,
  height: number,
  hits?: GraphicHit[],
) {
  const content = resolveTitleCardContent(project, item);
  const overlay = item.markerId ? { ...item, ...content } : item;
  const unit = height / 1080;
  if (overlay.packId) {
    const pack = getStylePack(overlay.packId);
    if (pack) {
      const elapsed = Math.max(0, time - overlay.start);
      const enterDur = Math.max(0.05, Math.min(overlay.enterDuration, overlay.duration * 0.5));
      const enter = Math.max(0, Math.min(1, elapsed / enterDur));
      const exiting = overlay.exitDuration > 0.01 && overlay.start + overlay.duration - time < overlay.exitDuration;
      const box = pack.renderTitle({
        ctx,
        width,
        height,
        unit,
        progress,
        enter,
        exiting,
        variant: overlay.packVariant ?? (overlay.layout === "center" || overlay.layout === "card" ? "hero" : "corner"),
        isChapter: overlay.isChapter ?? Boolean(overlay.markerId),
        badge: content.badge,
        title: content.title,
        subtitle: content.subtitle,
        accent: overlay.accentColor,
      });
      if (hits && box.width > 0 && box.height > 0) {
        ctx.save();
        ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
        graphicHit(hits, ctx, overlay, box.width, box.height);
        ctx.restore();
      }
      return;
    }
  }
  const pal = resolveOverlayPalette(project, overlay);
  const slideY = (1 - progress) * 24 * unit;
  const scale = 0.96 + 0.04 * progress;

  ctx.save();
  ctx.globalAlpha = progress;

  if (overlay.layout === "swiss") {
    // 01: Warm off-white Swiss editorial card with oversized numeral & terracotta dot
    const cardW = Math.min(width * 0.68, 860 * unit);
    const cardH = Math.min(height * 0.48, 370 * unit);
    ctx.translate(width / 2, height / 2 + slideY);
    ctx.scale(scale, scale);

    ctx.shadowColor = "rgba(0,0,0,0.28)";
    ctx.shadowBlur = 32 * unit;
    ctx.shadowOffsetY = 12 * unit;
    ctx.fillStyle = "#f5f2eb";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 16 * unit);
    ctx.fill();
    ctx.shadowColor = "transparent";

    const padX = 56 * unit;
    const leftX = -cardW / 2 + padX;
    // Terracotta accent dot at top-right
    ctx.fillStyle = overlay.accentColor || "#c85d3c";
    ctx.beginPath();
    ctx.arc(cardW / 2 - padX - 10 * unit, -cardH / 2 + 64 * unit, 18 * unit, 0, Math.PI * 2);
    ctx.fill();

    // Oversized serif numeral
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${116 * unit}px Georgia, "Times New Roman", serif`;
    ctx.fillStyle = "#1f2023";
    ctx.fillText(overlay.badge?.trim() || "01", leftX, -cardH / 2 + 102 * unit);

    // Bold title
    ctx.font = `700 ${54 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#1b1c1f";
    ctx.fillText(overlay.title || "", leftX, 24 * unit, cardW - padX * 2);

    // Thin hairline divider
    ctx.fillStyle = "rgba(30, 32, 36, 0.25)";
    ctx.fillRect(leftX, 74 * unit, (cardW - padX * 2) * progress, Math.max(1.5, 1.8 * unit));

    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(30, 32, 36, 0.68)";
      ctx.fillText(overlay.subtitle.trim(), leftX, 118 * unit, cardW - padX * 2);
    }
  } else if (overlay.layout === "popBadge") {
    // 02: Bold ink-outlined white card + bright butter-yellow overlapping pill badge
    const cardW = Math.min(width * 0.68, 840 * unit);
    const cardH = Math.min(height * 0.44, 330 * unit);
    const ink = "#18181b";
    ctx.translate(width / 2, height / 2 + slideY);
    ctx.scale(scale, scale);

    // Hard offset shadow
    ctx.fillStyle = "rgba(10, 12, 16, 0.45)";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2 + 10 * unit, -cardH / 2 + 10 * unit, cardW, cardH, 20 * unit);
    ctx.fill();

    ctx.fillStyle = "#f9f8f4";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 20 * unit);
    ctx.fill();
    ctx.lineWidth = Math.max(3, 4.5 * unit);
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Main title & subtitle centered-right
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${58 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = ink;
    ctx.fillText(overlay.title || "", 26 * unit, -16 * unit, cardW - 120 * unit);
    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(24, 24, 27, 0.68)";
      ctx.fillText(overlay.subtitle.trim(), 26 * unit, 44 * unit, cardW - 140 * unit);
    }

    // Overlapping bright yellow pill badge at bottom-left
    const bw = 220 * unit;
    const bh = 88 * unit;
    const bx = -cardW / 2 - 22 * unit;
    const by = cardH / 2 - bh - 16 * unit;
    ctx.fillStyle = overlay.accentColor || "#f8d448";
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, bh / 2);
    ctx.fill();
    ctx.lineWidth = Math.max(3, 4.5 * unit);
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.font = `800 ${42 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.fillText(overlay.badge?.trim() || "02", bx + bw * 0.42, by + bh / 2 + 2 * unit);
  } else if (overlay.layout === "peekSticker") {
    // 03: Warm cream ink-outlined card with peeking cartoon sticker resting on top edge
    const cardW = Math.min(width * 0.66, 820 * unit);
    const cardH = Math.min(height * 0.42, 310 * unit);
    const ink = "#18181b";
    ctx.translate(width / 2, height / 2 + slideY + 18 * unit);
    ctx.scale(scale, scale);

    // Offset comic drop shadow
    ctx.fillStyle = "rgba(10, 12, 16, 0.42)";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2 + 8 * unit, -cardH / 2 + 10 * unit, cardW, cardH, 24 * unit);
    ctx.fill();

    // Card surface
    ctx.fillStyle = "#fbf6ea";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 24 * unit);
    ctx.fill();
    ctx.lineWidth = Math.max(3, 4.5 * unit);
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Soft highlighter swipe behind headline
    ctx.fillStyle = "rgba(247, 200, 148, 0.45)";
    ctx.beginPath();
    ctx.roundRect(-cardW * 0.34, 6 * unit, cardW * 0.68 * progress, 30 * unit, 15 * unit);
    ctx.fill();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${62 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = ink;
    ctx.fillText(overlay.title || "", 0, -6 * unit, cardW - 96 * unit);
    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${25 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(24, 24, 27, 0.7)";
      ctx.fillText(overlay.subtitle.trim(), 0, 68 * unit, cardW - 110 * unit);
    }

    // Peeking sticker resting on top-left of the card
    const stickerId = overlay.sticker && overlay.sticker !== "none" ? overlay.sticker : "shiba";
    drawPlayheadSticker(
      ctx,
      stickerId,
      overlay.customSticker,
      -cardW * 0.2,
      -cardH / 2 - 22 * unit,
      138 * unit,
    );
  } else if (overlay.layout === "retroPop") {
    // 04: Vintage rubber-hose smiley + coral & cream comic speech tag
    const ink = "#18181b";
    const cardW = Math.min(width * 0.64, 760 * unit);
    const cardH = 196 * unit;
    ctx.translate(width / 2, height / 2 + slideY);
    ctx.rotate(-0.04);
    ctx.scale(scale, scale);

    // Outer white comic sticker backing
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2 - 14 * unit, -cardH / 2 - 14 * unit, cardW + 28 * unit, cardH + 28 * unit, 32 * unit);
    ctx.fill();

    // Coral upper banner
    ctx.fillStyle = overlay.accentColor || "#eb796a";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH * 0.66, 20 * unit);
    ctx.fill();
    ctx.lineWidth = Math.max(3, 4.5 * unit);
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Cream subtitle speech pill below
    if (overlay.subtitle?.trim()) {
      const subW = cardW * 0.72;
      const subH = 56 * unit;
      ctx.fillStyle = "#fbf6ea";
      ctx.beginPath();
      ctx.roundRect(-cardW / 2 + 52 * unit, cardH * 0.14, subW, subH, 16 * unit);
      ctx.fill();
      ctx.lineWidth = Math.max(2.5, 4 * unit);
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.font = `700 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(overlay.subtitle.trim(), -cardW / 2 + 52 * unit + subW / 2, cardH * 0.14 + subH / 2, subW - 36 * unit);
    }

    // Text on coral banner
    const textLeft = -cardW / 2 + 162 * unit;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    if (overlay.badge?.trim()) {
      ctx.font = `800 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = ink;
      ctx.fillText(`PART ${overlay.badge.trim()}`, textLeft, -cardH * 0.27);
    }
    ctx.font = `800 ${52 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = ink;
    ctx.fillText(overlay.title || "", textLeft, -cardH * 0.02, cardW - 190 * unit);

    // Vintage smiley sticker on left
    const stickerId = overlay.sticker && overlay.sticker !== "none" ? overlay.sticker : "smiley";
    drawPlayheadSticker(ctx, stickerId, overlay.customSticker, -cardW / 2 + 64 * unit, -cardH * 0.1, 164 * unit);
  } else if (overlay.layout === "cinemaBand") {
    // 05: Warm cinematic matte lower-third band with amber vertical stripe
    const bandH = 156 * unit;
    const bandY = height - bandH - 64 * unit + slideY * 0.5;
    const grad = ctx.createLinearGradient(0, bandY, width, bandY);
    grad.addColorStop(0, "rgba(18, 17, 16, 0.88)");
    grad.addColorStop(0.68, "rgba(18, 17, 16, 0.72)");
    grad.addColorStop(1, "rgba(18, 17, 16, 0.12)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, bandY, width, bandH);

    // Warm amber accent stripe
    const barX = 76 * unit;
    ctx.fillStyle = overlay.accentColor || "#e5b24d";
    ctx.beginPath();
    ctx.roundRect(barX, bandY + 34 * unit, 8 * unit, (bandH - 68 * unit) * progress, 4 * unit);
    ctx.fill();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${52 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(overlay.title || "", barX + 30 * unit, bandY + (overlay.subtitle?.trim() ? 58 * unit : bandH / 2), width * 0.72);
    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(232, 224, 210, 0.8)";
      ctx.fillText(overlay.subtitle.trim(), barX + 30 * unit, bandY + 108 * unit, width * 0.72);
    }
  } else if (overlay.layout === "journal") {
    // 06: Warm paper journal note with pastel mint masking tape & dot grid
    const cardW = Math.min(width * 0.64, 780 * unit);
    const cardH = Math.min(height * 0.44, 340 * unit);
    ctx.translate(width / 2, height / 2 + slideY);
    ctx.scale(scale, scale);

    ctx.shadowColor = "rgba(0,0,0,0.3)";
    ctx.shadowBlur = 24 * unit;
    ctx.shadowOffsetY = 10 * unit;
    ctx.fillStyle = "#efe8da";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 10 * unit);
    ctx.fill();
    ctx.shadowColor = "transparent";

    // Subtle dot grid on right third
    ctx.fillStyle = "rgba(90, 80, 68, 0.16)";
    for (let gx = 100 * unit; gx < cardW / 2 - 28 * unit; gx += 22 * unit) {
      for (let gy = -cardH / 2 + 48 * unit; gy < cardH / 2 - 28 * unit; gy += 22 * unit) {
        ctx.beginPath();
        ctx.arc(gx, gy, 2 * unit, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pastel mint angled masking tapes at top corners
    for (const [tx, rot] of [[-cardW / 2 + 54 * unit, -0.45], [cardW / 2 - 54 * unit, 0.48]] as const) {
      ctx.save();
      ctx.translate(tx, -cardH / 2 + 6 * unit);
      ctx.rotate(rot);
      ctx.fillStyle = "rgba(148, 210, 189, 0.85)";
      ctx.fillRect(-52 * unit, -14 * unit, 104 * unit, 28 * unit);
      ctx.restore();
    }

    const leftX = -cardW / 2 + 54 * unit;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${78 * unit}px Georgia, serif`;
    ctx.fillStyle = "#2b2824";
    ctx.fillText(overlay.badge?.trim() || "06", leftX, -cardH / 2 + 96 * unit);

    ctx.font = `700 ${52 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#24211d";
    ctx.fillText(overlay.title || "", leftX, 22 * unit, cardW - 110 * unit);

    ctx.fillStyle = "rgba(43, 40, 36, 0.28)";
    ctx.fillRect(leftX, 68 * unit, (cardW * 0.56) * progress, Math.max(1.5, 1.8 * unit));

    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(43, 40, 36, 0.72)";
      ctx.fillText(overlay.subtitle.trim(), leftX, 108 * unit, cardW - 110 * unit);
    }
  } else if (overlay.layout === "hud") {
    // Tech precision HUD frame with corner brackets & ruler ticks
    const cardW = Math.min(width * 0.76, 960 * unit);
    const cardH = Math.min(height * 0.56, 460 * unit);
    const accent = overlay.accentColor || "#4cc9f0";
    ctx.translate(width / 2, height / 2 + slideY * 0.5);
    ctx.scale(scale, scale);

    ctx.fillStyle = "rgba(10, 16, 24, 0.78)";
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 8 * unit);
    ctx.fill();

    // Precision corner brackets
    const bLen = 28 * unit;
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(2, 2.5 * unit);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const cx = sx * (cardW / 2 - 12 * unit);
      const cy = sy * (cardH / 2 - 12 * unit);
      ctx.beginPath();
      ctx.moveTo(cx - sx * bLen, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy - sy * bLen);
      ctx.stroke();
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${22 * unit}px Consolas, monospace`;
    ctx.fillStyle = accent;
    ctx.fillText(`CH.${overlay.badge?.trim() || "01"}`, 0, -cardH / 2 + 64 * unit);

    ctx.font = `700 ${58 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#f4f8ff";
    ctx.fillText(overlay.title || "", 0, -14 * unit, cardW - 100 * unit);

    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${24 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "rgba(200, 224, 244, 0.78)";
      ctx.fillText(overlay.subtitle.trim(), 0, 48 * unit, cardW - 120 * unit);
    }

    // Precision ruler ticks at bottom
    const tickY = cardH / 2 - 54 * unit;
    ctx.strokeStyle = "rgba(148, 210, 240, 0.45)";
    ctx.lineWidth = Math.max(1, 1.3 * unit);
    for (let k = -12; k <= 12; k++) {
      const tx = k * 18 * unit;
      const tall = k % 4 === 0 ? 14 * unit : 7 * unit;
      ctx.beginPath();
      ctx.moveTo(tx, tickY - tall / 2);
      ctx.lineTo(tx, tickY + tall / 2);
      ctx.stroke();
    }
  } else if (overlay.layout === "card") {
    // Full-frame frosted transition card
    ctx.fillStyle = pal.scrim;
    ctx.fillRect(0, 0, width, height);

    const cardW = Math.min(width * 0.72, 860 * unit);
    const cardH = Math.min(height * 0.44, 320 * unit);
    const cx = width / 2;
    const cy = height / 2 + slideY;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    ctx.fillStyle = pal.bg;
    ctx.beginPath();
    ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 22 * unit);
    ctx.fill();
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = Math.max(1, 1.5 * unit);
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (overlay.badge?.trim()) {
      ctx.font = `700 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      const bw = Math.max(54 * unit, ctx.measureText(overlay.badge.trim()).width + 24 * unit);
      const bh = 32 * unit;
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -cardH / 2 + 38 * unit, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(overlay.badge.trim(), 0, -cardH / 2 + 38 * unit + bh / 2);
    }
    ctx.font = `700 ${58 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = pal.ink;
    ctx.fillText(overlay.title || "", 0, overlay.subtitle?.trim() ? -6 * unit : 8 * unit, cardW - 80 * unit);
    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${26 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.sub;
      ctx.fillText(overlay.subtitle.trim(), 0, 56 * unit, cardW - 96 * unit);
    }
  } else if (overlay.layout === "corner") {
    // Bottom-left Keynote-style frosted corner chapter badge
    const marginX = 48 * unit;
    const marginY = 54 * unit;
    const padX = 24 * unit;
    const padY = 18 * unit;
    ctx.font = `700 ${34 * unit}px ${fontStack("Source Han Sans SC")}`;
    const titleW = ctx.measureText(overlay.title || "").width;
    ctx.font = `500 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
    const subW = overlay.subtitle?.trim() ? ctx.measureText(overlay.subtitle.trim()).width : 0;
    const badgeW = overlay.badge?.trim() ? 48 * unit : 0;
    const boxW = Math.min(width * 0.62, Math.max(titleW, subW) + padX * 2 + badgeW + (badgeW ? 14 * unit : 0));
    const boxH = (overlay.subtitle?.trim() ? 94 : 68) * unit;
    const left = marginX - (1 - progress) * 28 * unit;
    const top = height - marginY - boxH;

    ctx.fillStyle = pal.bg;
    ctx.beginPath();
    ctx.roundRect(left, top, boxW, boxH, 16 * unit);
    ctx.fill();
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = Math.max(1, 1.3 * unit);
    ctx.stroke();

    // Accent bar on the left edge
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.roundRect(left + 8 * unit, top + 14 * unit, 4.5 * unit, boxH - 28 * unit, 3 * unit);
    ctx.fill();

    let textX = left + padX;
    if (overlay.badge?.trim()) {
      ctx.font = `700 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.accent;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(overlay.badge.trim(), textX, top + boxH / 2);
      textX += badgeW + 6 * unit;
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${34 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = pal.ink;
    ctx.fillText(
      overlay.title || "",
      textX,
      overlay.subtitle?.trim() ? top + padY + 18 * unit : top + boxH / 2,
      boxW - (textX - left) - padX,
    );
    if (overlay.subtitle?.trim()) {
      ctx.font = `500 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.sub;
      ctx.fillText(
        overlay.subtitle.trim(),
        textX,
        top + boxH - padY - 10 * unit,
        boxW - (textX - left) - padX,
      );
    }
  } else {
    // "center": Minimal cinematic centered headline
    const cx = width / 2;
    const cy = height / 2 + slideY;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 18 * unit;
    ctx.shadowOffsetY = 4 * unit;

    if (overlay.badge?.trim()) {
      ctx.font = `700 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.accent;
      ctx.fillText(overlay.badge.trim(), 0, -68 * unit);
    }
    ctx.font = `700 ${68 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = pal.ink;
    ctx.fillText(overlay.title || "", 0, -6 * unit, width * 0.84);

    // Subtle accent underline bar
    ctx.shadowColor = "transparent";
    const lineW = 84 * unit * progress;
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.roundRect(-lineW / 2, 42 * unit, lineW, 4 * unit, 2 * unit);
    ctx.fill();

    if (overlay.subtitle?.trim()) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
      ctx.shadowBlur = 10 * unit;
      ctx.font = `500 ${28 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.sub;
      ctx.fillText(overlay.subtitle.trim(), 0, 76 * unit, width * 0.78);
    }
  }
  ctx.restore();
  if (hits && progress > 0.01) {
    // Register clickable canvas hit region for classic title card layouts too.
    const isCorner = overlay.layout === "corner" || overlay.layout === "cinemaBand";
    const hw = isCorner ? Math.min(width * 0.45, 560 * unit) : Math.min(width * 0.66, 820 * unit);
    const hh = isCorner ? 140 * unit : Math.min(height * 0.42, 340 * unit);
    const cx = isCorner ? 56 * unit + hw / 2 : width / 2;
    const cy = isCorner ? height - 116 * unit - hh / 2 : height / 2;
    ctx.save();
    ctx.translate(cx, cy);
    graphicHit(hits, ctx, overlay, hw, hh);
    ctx.restore();
  }
}

function drawCallout(
  ctx: CanvasRenderingContext2D,
  project: Project,
  overlay: CalloutOverlay,
  progress: number,
  time: number,
  width: number,
  height: number,
  zooms?: ZoomTrack,
  hits?: GraphicHit[],
) {
  const unit = height / 1080;
  const pal = resolveOverlayPalette(project, overlay);
  const [bx, by] = mapOverlayPoint(project, time, width, height, overlay.x, overlay.y, overlay.attachToScreen, zooms, overlay.followPlane);
  const [tx, ty] = mapOverlayPoint(project, time, width, height, overlay.targetX, overlay.targetY, overlay.attachToScreen, zooms, overlay.followPlane);
  if (overlay.packMode === "sticker" && overlay.doodleStickerId) {
    const elapsed = Math.max(0, time - overlay.start);
    const enterDur = Math.max(0.05, Math.min(overlay.enterDuration, overlay.duration * 0.5));
    const enter = Math.max(0, Math.min(1, elapsed / enterDur));
    const c1 = 1.70158;
    const pop = enter < 1 ? 1 + (c1 + 1) * Math.pow(enter - 1, 3) + c1 * Math.pow(enter - 1, 2) : 1;
    const baseSize = 180 * unit * Math.max(0.35, Math.min(3.5, overlay.doodleStickerScale ?? 1));
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, progress));
    drawDoodleSticker(ctx, overlay.doodleStickerId, bx, by, baseSize * (0.35 + 0.65 * pop), {
      color: overlay.accentColor,
      rotation: overlay.doodleStickerRotation ?? 0,
      phase: elapsed * 1.4,
    });
    if (hits) {
      ctx.translate(bx, by);
      graphicHit(hits, ctx, overlay, baseSize * 0.92, baseSize * 0.92);
    }
    ctx.restore();
    return;
  }
  if (overlay.packId) {
    const pack = getStylePack(overlay.packId);
    if (pack) {
      const elapsed = Math.max(0, time - overlay.start);
      const enterDur = Math.max(0.05, Math.min(overlay.enterDuration, overlay.duration * 0.5));
      const enter = Math.max(0, Math.min(1, elapsed / enterDur));
      const mode = overlay.packMode ?? (overlay.variant === "badge" ? "step" : overlay.variant === "pill" ? "bubble" : "pointer");
      const hitBox = pack.renderCallout({
        ctx,
        width,
        height,
        unit,
        progress,
        enter,
        mode,
        text: overlay.text,
        badgeNumber: overlay.badgeNumber ?? 1,
        bx,
        by,
        tx,
        ty,
        accent: overlay.accentColor,
        mood: overlay.doodleMood,
      });
      if (hits) {
        ctx.save();
        ctx.translate(hitBox.centerX, hitBox.centerY);
        graphicHit(hits, ctx, overlay, hitBox.width, hitBox.height);
        ctx.restore();
      }
      return;
    }
  }
  if (overlay.graphic) {
    paintGraphic(ctx, overlay, graphicContent(project, overlay, time), progress, width, height, bx, by, tx, ty, hits);
    return;
  }

  ctx.save();
  ctx.globalAlpha = progress;

  // Arrow connector from bubble to target point
  if (overlay.variant === "arrow") {
    const dx = tx - bx;
    const dy = ty - by;
    const dist = Math.hypot(dx, dy);
    if (dist > 14 * unit) {
      const endX = bx + dx * progress;
      const endY = by + dy * progress;
      const ctrlX = (bx + endX) / 2;
      const ctrlY = by + (endY - by) * 0.18;

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6 * unit;
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = Math.max(2, 3 * unit);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
      ctx.stroke();

      // Target dot + subtle halo ring
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(endX, endY, 6 * unit, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = Math.max(1.5, 2 * unit);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Callout bubble / badge body
  const fontSize = 24 * unit;
  ctx.font = `600 ${fontSize}px ${fontStack("Source Han Sans SC")}`;
  const label = overlay.text.trim();
  const textW = label ? ctx.measureText(label).width : 0;
  const scale = 0.88 + 0.12 * progress;

  ctx.translate(bx, by);
  ctx.scale(scale, scale);

  if (overlay.variant === "badge") {
    const num = String(overlay.badgeNumber ?? 1);
    const circleR = 20 * unit;
    graphicHit(hits,ctx,overlay,label ? textW + 64*unit : 40*unit,46*unit);
    if (!label) {
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 12 * unit;
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(0, 0, circleR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1.5, 2.2 * unit);
      ctx.stroke();
      ctx.shadowColor = "transparent";
      ctx.font = `700 ${22 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(num, 0, 1 * unit);
    } else {
      const padX = 16 * unit;
      const pillH = circleR * 2 + 6 * unit;
      const pillW = circleR * 2 + textW + padX * 1.5;
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 14 * unit;
      ctx.fillStyle = pal.bg;
      ctx.beginPath();
      ctx.roundRect(-pillW / 2, -pillH / 2, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = Math.max(1, 1.3 * unit);
      ctx.stroke();
      ctx.shadowColor = "transparent";

      const badgeCx = -pillW / 2 + circleR + 3 * unit;
      ctx.fillStyle = pal.accent;
      ctx.beginPath();
      ctx.arc(badgeCx, 0, circleR - 2 * unit, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `700 ${20 * unit}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(num, badgeCx, 0.5 * unit);

      ctx.font = `600 ${fontSize}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = pal.ink;
      ctx.textAlign = "left";
      ctx.fillText(label, badgeCx + circleR + 8 * unit, 0.5 * unit);
    }
  } else {
    // "pill" or "arrow" bubble
    const padX = 18 * unit;
    const padY = 12 * unit;
    const pillW = Math.max(68 * unit, textW + padX * 2);
    const pillH = fontSize * 1.35 + padY * 2;
    graphicHit(hits,ctx,overlay,pillW,pillH);
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 14 * unit;
    ctx.shadowOffsetY = 3 * unit;
    ctx.fillStyle = pal.bg;
    ctx.beginPath();
    ctx.roundRect(-pillW / 2, -pillH / 2, pillW, pillH, overlay.variant === "pill" ? pillH / 2 : 12 * unit);
    ctx.fill();
    ctx.strokeStyle = overlay.variant === "arrow" ? pal.accent : pal.border;
    ctx.lineWidth = Math.max(1.2, 1.6 * unit);
    ctx.stroke();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = pal.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label || t("标注"), 0, 0.5 * unit);
  }

  ctx.restore();
}

/** Draw all active visual overlays (title cards & callouts) at `time`. */
export function drawVisualOverlays(
  ctx: CanvasRenderingContext2D,
  project: Project,
  time: number,
  width: number,
  height: number,
  zooms?: ZoomTrack,
  hits?: GraphicHit[],
): boolean {
  const list = project.overlays || [];
  let painted = false;
  for (const overlay of list) {
    const progress = overlayEnvelope(overlay, time);
    if (progress <= 0.002) continue;
    painted = true;
    if (overlay.kind === "titleCard") {
      drawTitleCard(ctx, project, overlay, progress, time, width, height, hits);
    } else {
      drawCallout(ctx, project, overlay, progress, time, width, height, zooms, hits);
    }
  }
  return painted;
}

/** Store movement windows, never an array proportional to recording length.
 * A two-second camera move inside an hour-long annotation must not turn its
 * entire hold into a video-sized sequence of transparent pictures. */
export function visualOverlaySpans(project: Project, total: number): OverlaySpan[] {
  const list = (project.overlays || []).filter(o => o.duration > 0 && o.start < total);
  if (!list.length || total <= 0) return [];

  const cuts = new Set<number>();
  const movement = new Map<number, number>();
  const cut = (time: number) => { if (time >= 0 && time <= total) cuts.add(time); };
  function animate(start: number, end: number) {
    start = Math.max(0, start);
    end = Math.min(total, end);
    cut(start);
    cut(end);
    if (!(end > start)) return;
    movement.set(start, (movement.get(start) ?? 0) + 1);
    movement.set(end, (movement.get(end) ?? 0) - 1);
  }

  if (list.some(o => o.kind === "callout" && o.attachToScreen)) {
    if (project.intro?.enabled) animate(0, project.intro.duration + 1);
    const zooms = resolveZooms(project.zooms, videoDuration(project));
    zooms.forEach((z,i) => {
      const adjacent = i>0 && Math.abs(zooms[i-1].end - z.start) <= ADJACENCY;
      const enter = adjacent && z.enter<=0.001 ? motionOf(project).defaultZoomTransitionDuration : z.enter;
      animate(z.start, z.automatic ? z.end : Math.min(z.end,z.start+enter));
      animate(z.end,z.end+z.exit);
    });
    for (const camera of sortedTimings(project.screenMotions || []).timings) {
      const end = camera.start + camera.duration;
      animate(camera.start, Math.min(end, camera.start + camera.leadIn));
      animate(end, end + camera.returnDuration);
    }
    if (list.some(o => o.kind === "callout" && o.followPlane)) {
      for (const {start,end,segment} of clipRanges(project.segments)) {
        cut(start);
        cut(end);
        const style = segment.mediaStyle;
        if (!style) continue;
        if (style.holdMotion && style.holdMotion !== "none") animate(start,end);
        const animation = style.animation ?? "none";
        if (animation !== "none") animate(start, Math.min(end,start+(style.enterDuration ?? .7)));
        if (exitPreset({animation,exitAnimation:style.exitAnimation}) !== "none")
          animate(Math.max(start,end-(style.exitDuration ?? .22)),end);
      }
    }
  }

  for (const o of list) {
    const start = Math.max(0, o.start);
    const end = Math.min(total, o.start + o.duration);
    if (end <= start) continue;
    cut(start);
    cut(end);
    if (o.kind === "callout" && o.graphic) {
      const { binding, motion, component } = o.graphic;
      if (showsProgress(o)) {
        if (binding==="progress") {
          for (let i=1; i<100; i++) {
            const at=total*i/100;
            if (at>start && at<end) cut(at);
          }
        }
        if (component?.elements.some(e=>e.kind==="progress")) animate(start,end);
      }
      if (binding==="cursor") {
        // Cursor recordings may contain thousands of samples per second.
        // Merge adjacent activity into ranges, holding through idle stretches.
        let from=Infinity, until=-Infinity;
        for (const event of graphicEvents(project,binding)) {
          if (event.time>=end) break;
          if (event.end!==undefined && event.end>start && event.end<end) cut(event.end);
          const tail=event.time+Math.max(.24,1/project.fps);
          if (tail<=start) continue;
          if (event.time>until+.24) {
            if (until>from) animate(from,until);
            from=Math.max(start,event.time);
          }
          until=Math.min(end,tail);
        }
        if (until>from) animate(from,until);
      } else {
        for (const {time} of graphicEvents(project,binding)) {
          if (time>=end) break;
          if (time>start) cut(time);
          if (motion!=="still" && time+.24>start) animate(Math.max(start,time),Math.min(end,time+.24));
          if ((binding==="shortcut" || binding==="click") && time+1.6>start && time+1.6<end) cut(time+1.6);
        }
      }
      if (motion==="still") continue;
    }
    if (o.kind==="callout" && o.packMode==="sticker" && o.doodleStickerId==="cubeSkate") animate(start,end);
    if (o.enterDuration>.001) animate(start,Math.min(end,o.start+o.enterDuration));
    if (o.exitDuration>.001) animate(Math.max(start,o.start+o.duration-o.exitDuration),end);
  }

  const sorted=[...cuts].sort((a,b)=>a-b);
  const spans: OverlaySpan[]=[];
  let moving=0;
  for(let i=1;i<sorted.length;i++) {
    const start=sorted[i-1],end=sorted[i];
    moving+=movement.get(start)??0;
    if(list.some(o=>start>=o.start && start<o.start+o.duration))
      spans.push(overlaySpan(start,end,moving ? project.fps : undefined));
  }
  return spans;
}
