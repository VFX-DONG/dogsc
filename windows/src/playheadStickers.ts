import { convertFileSrc } from "@tauri-apps/api/core";
import { isNative } from "./model";

export type BuiltinPlayheadStickerId =
  | "none"
  | "shiba"
  | "smiley"
  | "monster"
  | "cat"
  | "star";

export interface PlayheadStickerDefinition {
  id: BuiltinPlayheadStickerId;
  label: string;
  /** Whether the sticker naturally rests on top of a bar/card edge ("peek") or rides centered ("center"). */
  defaultAnchor: "peek" | "center";
  /** Preview accent color for UI cards. */
  accent: string;
  draw?: (ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) => void;
}

const customImageCache = new Map<string, HTMLImageElement | Promise<HTMLImageElement | null> | "error">();

function imageUrlFor(src: string): string {
  if (!src) return "";
  if (src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("http")) return src;
  return isNative() ? convertFileSrc(src) : src;
}

/** Preload a user-uploaded sticker image so both live preview and GPU export draw it crisply. */
export async function preloadPlayheadSticker(src?: string): Promise<HTMLImageElement | null> {
  if (!src || typeof Image === "undefined") return null;
  const cached = customImageCache.get(src);
  if (cached instanceof Promise) return cached;
  if (cached instanceof HTMLImageElement && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  const url = imageUrlFor(src);
  if (!url) return null;
  const loading = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      customImageCache.set(src, img);
      window.dispatchEvent(new Event("dogsc-sticker-ready"));
      resolve(img);
    };
    img.onerror = () => {
      customImageCache.set(src, "error");
      resolve(null);
    };
    img.src = url;
  });
  customImageCache.set(src, loading);
  return loading;
}

function getCachedCustomImage(src?: string): HTMLImageElement | null {
  if (!src) return null;
  const cached = customImageCache.get(src);
  if (cached instanceof HTMLImageElement && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  if (!cached && typeof Image !== "undefined") {
    void preloadPlayheadSticker(src);
  }
  return null;
}

function drawShiba(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const ink = "#1a1816";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Ears
  const drawEar = (dir: number) => {
    ctx.beginPath();
    ctx.moveTo(dir * 10, -14);
    ctx.quadraticCurveTo(dir * 21, -30, dir * 23, -12);
    ctx.quadraticCurveTo(dir * 23, -5, dir * 16, -3);
    ctx.closePath();
    ctx.fillStyle = "#e8984c";
    ctx.fill();
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = ink;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(dir * 13, -14);
    ctx.quadraticCurveTo(dir * 18.5, -22, dir * 19.5, -12);
    ctx.closePath();
    ctx.fillStyle = "#ffd7be";
    ctx.fill();
  };
  drawEar(-1);
  drawEar(1);

  // Head base (warm Shiba orange)
  ctx.beginPath();
  ctx.ellipse(0, 1, 23, 18, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(23, 11);
  ctx.quadraticCurveTo(0, 15, -23, 11);
  ctx.closePath();
  ctx.fillStyle = "#eb9b4e";
  ctx.fill();

  // White cheeks / snout mask
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "#fff9f0";
  ctx.beginPath();
  ctx.ellipse(-10, 8, 13, 11, 0, 0, Math.PI * 2);
  ctx.ellipse(10, 8, 13, 11, 0, 0, Math.PI * 2);
  ctx.ellipse(0, 11, 16, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Head outline
  ctx.beginPath();
  ctx.ellipse(0, 1, 23, 18, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(23, 11);
  ctx.quadraticCurveTo(0, 15, -23, 11);
  ctx.closePath();
  ctx.lineWidth = 3.8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Eyebrows (cream dots)
  ctx.fillStyle = "#fff4df";
  ctx.beginPath();
  ctx.ellipse(-8.5, -8, 3.2, 2, -0.2, 0, Math.PI * 2);
  ctx.ellipse(8.5, -8, 3.2, 2, 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Eyes & cheeks
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(-8.5, -1, 2.7, 0, Math.PI * 2);
  ctx.arc(8.5, -1, 2.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ff9f87";
  ctx.beginPath();
  ctx.ellipse(-15, 3, 3.4, 2, 0, 0, Math.PI * 2);
  ctx.ellipse(15, 3, 3.4, 2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Nose & happy tongue
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.ellipse(0, 2.2, 3.5, 2.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f26d7d";
  ctx.beginPath();
  ctx.arc(0, 8.5, 4.2, 0, Math.PI);
  ctx.fill();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-6, 6.2);
  ctx.quadraticCurveTo(-3, 9.2, 0, 6.2);
  ctx.quadraticCurveTo(3, 9.2, 6, 6.2);
  ctx.stroke();

  // Peeking paws resting on bottom edge
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(dir * 19, 12, 7.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#fff9f0";
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }

  // Playful spark ticks
  ctx.strokeStyle = "#ffd966";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(27, -14);
  ctx.lineTo(32, -19);
  ctx.moveTo(29, -8);
  ctx.lineTo(35, -9);
  ctx.stroke();
  ctx.restore();
}

function drawSmiley(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const ink = "#1a1816";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Vintage rubber-hose yellow circle
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.fillStyle = "#f8cf46";
  ctx.fill();
  ctx.lineWidth = 4.2;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Tall vintage oval eyes (slightly tilted)
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.ellipse(-6.5, -5.5, 2.8, 6.5, 0.16, 0, Math.PI * 2);
  ctx.ellipse(6.5, -5.5, 2.8, 6.5, 0.16, 0, Math.PI * 2);
  ctx.fill();

  // Big cheerful curved smile with cheek dimples
  ctx.beginPath();
  ctx.arc(0, -1, 14, 0.22 * Math.PI, 0.82 * Math.PI);
  ctx.lineWidth = 3.8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Cheerful spark lines
  ctx.strokeStyle = "#f8cf46";
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(26, -16);
  ctx.lineTo(31, -21);
  ctx.moveTo(28, -9);
  ctx.lineTo(34, -10);
  ctx.stroke();
  ctx.restore();
}

function drawMonster(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const ink = "#1a1816";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Little cream horns
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(dir * 12, -11);
    ctx.quadraticCurveTo(dir * 19, -25, dir * 21, -12);
    ctx.closePath();
    ctx.fillStyle = "#f5d76e";
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }

  // Mint dome body
  ctx.beginPath();
  ctx.ellipse(0, 4, 23, 19, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(23, 12);
  ctx.quadraticCurveTo(0, 14, -23, 12);
  ctx.closePath();
  ctx.fillStyle = "#79d89c";
  ctx.fill();
  ctx.lineWidth = 3.8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Cute dot eyes & wavy smile
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(-8, -1, 2.8, 0, Math.PI * 2);
  ctx.arc(8, -1, 2.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-7, 5);
  ctx.quadraticCurveTo(-3.5, 8.5, 0, 5);
  ctx.quadraticCurveTo(3.5, 8.5, 7, 5);
  ctx.lineWidth = 2.8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Peeking mint paws
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(dir * 18, 12, 7.5, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#79d89c";
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}

function drawCat(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const ink = "#1a1816";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Pointed calico ears
  for (const [dir, fill] of [[-1, "#4e4742"], [1, "#eb9d56"]] as const) {
    ctx.beginPath();
    ctx.moveTo(dir * 8, -13);
    ctx.lineTo(dir * 20, -26);
    ctx.lineTo(dir * 22, -7);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }

  // Cream face
  ctx.beginPath();
  ctx.ellipse(0, 2, 22, 17, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(22, 11);
  ctx.quadraticCurveTo(0, 14, -22, 11);
  ctx.closePath();
  ctx.fillStyle = "#fffaf2";
  ctx.fill();

  // Calico spot on right forehead
  ctx.save();
  ctx.clip();
  ctx.fillStyle = "#eb9d56";
  ctx.beginPath();
  ctx.arc(14, -10, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#5c534d";
  ctx.beginPath();
  ctx.arc(-15, -9, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Face outline
  ctx.beginPath();
  ctx.ellipse(0, 2, 22, 17, 0, Math.PI, Math.PI * 2);
  ctx.lineTo(22, 11);
  ctx.quadraticCurveTo(0, 14, -22, 11);
  ctx.closePath();
  ctx.lineWidth = 3.8;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Eyes, tiny pink nose & whiskers
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(-8, 0, 2.6, 0, Math.PI * 2);
  ctx.arc(8, 0, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#f28c99";
  ctx.beginPath();
  ctx.arc(0, 3.5, 2.3, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 2.2;
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-25, 2);
  ctx.lineTo(-17, 3);
  ctx.moveTo(-25, 7);
  ctx.lineTo(-17, 6.5);
  ctx.moveTo(25, 2);
  ctx.lineTo(17, 3);
  ctx.moveTo(25, 7);
  ctx.lineTo(17, 6.5);
  ctx.stroke();

  // White peeking paws
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(dir * 18, 12, 7.2, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#fffaf2";
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number) {
  const s = size / 64;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  const ink = "#1a1816";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Rounded chubby 5-point star
  const pts = 5;
  ctx.beginPath();
  for (let i = 0; i < pts * 2; i++) {
    const r = i % 2 === 0 ? 25 : 13.5;
    const angle = (i * Math.PI) / pts - Math.PI / 2;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = "#ffd954";
  ctx.fill();
  ctx.lineWidth = 4.0;
  ctx.strokeStyle = ink;
  ctx.stroke();

  // Cute face
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(-5.5, -1, 2.3, 0, Math.PI * 2);
  ctx.arc(5.5, -1, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 2, 4.2, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.restore();
}

/** Extensible playhead & card sticker registry. */
export const PLAYHEAD_STICKERS: readonly PlayheadStickerDefinition[] = [
  { id: "none", label: "无贴纸", defaultAnchor: "center", accent: "#6b7280" },
  { id: "shiba", label: "柴犬探头", defaultAnchor: "peek", accent: "#eb9b4e", draw: drawShiba },
  { id: "smiley", label: "复古笑脸", defaultAnchor: "center", accent: "#f8cf46", draw: drawSmiley },
  { id: "monster", label: "小怪兽", defaultAnchor: "peek", accent: "#79d89c", draw: drawMonster },
  { id: "cat", label: "小猫探头", defaultAnchor: "peek", accent: "#f2a970", draw: drawCat },
  { id: "star", label: "开心星星", defaultAnchor: "center", accent: "#ffd954", draw: drawStar },
];

/** Draw either a built-in vector sticker or a user-uploaded custom PNG sticker. */
export function drawPlayheadSticker(
  ctx: CanvasRenderingContext2D,
  stickerId: string | undefined,
  customSrc: string | undefined,
  cx: number,
  cy: number,
  size: number,
): boolean {
  if (customSrc) {
    const img = getCachedCustomImage(customSrc);
    if (img) {
      const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const w = aspect >= 1 ? size : size * aspect;
      const h = aspect >= 1 ? size / aspect : size;
      ctx.save();
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      ctx.restore();
      return true;
    }
  }
  const id = (stickerId || "none") as BuiltinPlayheadStickerId;
  if (id === "none") return false;
  const def = PLAYHEAD_STICKERS.find((item) => item.id === id);
  if (!def?.draw) return false;
  def.draw(ctx, cx, cy, size);
  return true;
}
