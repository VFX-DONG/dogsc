/**
 * Clean, Casual Hand-Drawn Marker Stickers (12 crisp vector stickers).
 *
 * Aesthetic benchmark: matches DogSC's Neon Marker crispness — expressive,
 * slightly imperfect hand-drawn marker outlines + clean flat fills, ZERO messy
 * grunge drips, ZERO over-rendered cartoon shading, razor-sharp at 4K.
 */

import { drawGalleryMiniGrid } from "./galleryPrimitives";
import { drawMarkerSwipe } from "./textures";

export type DoodleStickerId =
  | "cubePoint"
  | "cubeSkate"
  | "cubeThumbs"
  | "thumbsUp"
  | "pointHand"
  | "peaceHand"
  | "boltSmiley"
  | "lookEyes"
  | "burst"
  | "gift"
  | "flameHeart"
  | "waveLine";

export interface DoodleStickerDef {
  id: DoodleStickerId;
  label: string;
  description: string;
  defaultColor: string;
  group: "cube" | "gesture" | "reaction";
}

export const DOODLE_STICKERS: readonly DoodleStickerDef[] = [
  { id: "cubePoint", label: "指路小方块", description: "Gallery 极简手绘方块指向重点", defaultColor: "#FF7D43", group: "cube" },
  { id: "cubeSkate", label: "滑板小方块", description: "踩滑板冲刺的极简小方块", defaultColor: "#FF7D43", group: "cube" },
  { id: "cubeThumbs", label: "点赞小方块", description: "竖大拇指点赞的极简小方块", defaultColor: "#FF7D43", group: "cube" },
  { id: "thumbsUp", label: "大拇指点赞", description: "轻松手绘点赞手势", defaultColor: "#FFD84D", group: "gesture" },
  { id: "pointHand", label: "手指指向", description: "干净手绘白手套指路", defaultColor: "#FF7D43", group: "gesture" },
  { id: "peaceHand", label: "比耶手势", description: "轻松比耶庆祝", defaultColor: "#5AE082", group: "gesture" },
  { id: "boltSmiley", label: "闪电笑脸", description: "Gallery 珊瑚橙闪电眼笑脸", defaultColor: "#FF7D43", group: "reaction" },
  { id: "lookEyes", label: "看这里大眼", description: "手绘大眼睛锁定视线", defaultColor: "#C8FF3D", group: "reaction" },
  { id: "burst", label: "漫画爆炸", description: "高能强调星爆符号", defaultColor: "#FF7D43", group: "reaction" },
  { id: "gift", label: "惊喜礼物", description: "福利 / 彩蛋极简礼盒", defaultColor: "#35E3FF", group: "reaction" },
  { id: "flameHeart", label: "火焰爱心", description: "热爱 / 强推火焰心", defaultColor: "#FF7D43", group: "reaction" },
  { id: "waveLine", label: "涂鸦波浪线", description: "马克笔波浪强调装饰", defaultColor: "#C8FF3D", group: "reaction" },
];

type C = CanvasRenderingContext2D;

/** Helper: draw a crisp dark outer halo + bold ink outline so marker strokes stay legible on any UI. */
function sketchyRoundedSquare(ctx: C, x: number, y: number, w: number, h: number, r: number) {
  // Subtle organic asymmetry (not rigid CAD geometry, not messy grunge)
  ctx.beginPath();
  ctx.moveTo(x + r, y + 1.2);
  ctx.quadraticCurveTo(x + w * 0.5, y - 1.5, x + w - r, y + 0.8);
  ctx.quadraticCurveTo(x + w + 1.2, y + 0.8, x + w + 0.6, y + r);
  ctx.quadraticCurveTo(x + w + 1.8, y + h * 0.52, x + w - 0.8, y + h - r);
  ctx.quadraticCurveTo(x + w - 0.8, y + h + 1.2, x + w - r, y + h + 0.6);
  ctx.quadraticCurveTo(x + w * 0.48, y + h + 1.6, x + r, y + h - 0.8);
  ctx.quadraticCurveTo(x - 1.2, y + h - 0.8, x - 0.6, y + h - r);
  ctx.quadraticCurveTo(x - 1.6, y + h * 0.48, x + 0.8, y + r);
  ctx.quadraticCurveTo(x + 0.8, y - 0.8, x + r, y + 1.2);
  ctx.closePath();
}

/** Clean hand-drawn motion ticks (2 or 3 crisp lines). */
function ticks(ctx: C, pts: ReadonlyArray<[number, number, number, number]>, color: string, lw: number) {
  ctx.save();
  ctx.lineCap = "round";
  for (const [x1, y1, x2, y2] of pts) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = "#121216";
    ctx.lineWidth = lw + 3.2;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Clean, charming minimalist "Gallery Little Cube" body (NOT split across the face!).
 * Solid vibrant coral rounded-ish hand-drawn square + tiny 2x2 white brand mark in top-right corner.
 */
function drawCleanCubeBody(
  ctx: C,
  bw: number,
  bh: number,
  fill: string,
  lw: number,
  expression: "curious" | "happy" | "wink",
  lookX = 0.25,
) {
  const x = -bw / 2;
  const y = -bh / 2;
  const r = bw * 0.2;

  // Clean dark offset shadow + subtle white edge + crisp bold black marker outline
  ctx.save();
  ctx.translate(lw * 0.7, lw * 0.85);
  sketchyRoundedSquare(ctx, x, y, bw, bh, r);
  ctx.fillStyle = "#121216";
  ctx.fill();
  ctx.restore();

  sketchyRoundedSquare(ctx, x, y, bw, bh, r);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = lw * 2.5;
  ctx.stroke();

  sketchyRoundedSquare(ctx, x, y, bw, bh, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = "#121216";
  ctx.lineWidth = lw;
  ctx.stroke();

  // Tiny subtle Gallery 2x2 mini-grid watermark in top-right corner (keeps face 100% clean!)
  const gs = bw * 0.17;
  drawGalleryMiniGrid(ctx, x + bw - gs - bw * 0.11, y + bw * 0.11, gs, "#FFFFFF", "rgba(255,255,255,0.62)");

  // Simple expressive marker face — generous whitespace, clean strokes
  const ink = "#121216";
  const ex = bw * 0.19;
  const ey = -bh * 0.04;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (expression === "happy") {
    // Clean joyful ^ ^ arc eyes + crisp open D smile
    ctx.lineWidth = lw * 0.92;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * ex, ey + bh * 0.04, bw * 0.095, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, bh * 0.14, bw * 0.15, 0.08, Math.PI - 0.08);
    ctx.closePath();
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = lw * 0.82;
    ctx.stroke();
  } else if (expression === "wink") {
    // Left open dot eye, right wink arc + confident grin
    ctx.beginPath();
    ctx.ellipse(-ex, ey, bw * 0.08, bh * 0.11, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = lw * 0.78;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-ex + bw * 0.02, ey, bw * 0.042, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();

    ctx.lineWidth = lw * 0.92;
    ctx.beginPath();
    ctx.arc(ex, ey + bh * 0.03, bw * 0.09, Math.PI * 1.12, Math.PI * 1.88);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-bw * 0.14, bh * 0.17);
    ctx.quadraticCurveTo(0, bh * 0.3, bw * 0.16, bh * 0.15);
    ctx.stroke();
  } else {
    // Clean curious oval eyes looking in `lookX` direction + tiny smile
    const lx = Math.max(-1, Math.min(1, lookX)) * bw * 0.035;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * ex, ey, bw * 0.105, bh * 0.14, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.lineWidth = lw * 0.78;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(side * ex + lx, ey, bw * 0.052, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
    }
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.moveTo(-bw * 0.09, bh * 0.2);
    ctx.quadraticCurveTo(0, bh * 0.28, bw * 0.1, bh * 0.19);
    ctx.stroke();
  }
}

/**
 * Draw any of the 12 clean hand-drawn marker stickers centered at (cx, cy) within `size` px.
 * `phase` (0..∞) drives subtle lively bounce for animated playhead or reveal choreography.
 */
export function drawDoodleSticker(
  ctx: C,
  id: DoodleStickerId,
  cx: number,
  cy: number,
  size: number,
  opts: { color?: string; secondary?: string; phase?: number; rotation?: number } = {},
) {
  const def = DOODLE_STICKERS.find((d) => d.id === id) ?? DOODLE_STICKERS[0];
  const primary = opts.color || def.defaultColor;
  const secondary = opts.secondary || "#C8FF3D";
  const s = size;
  const lw = Math.max(2.2, s * 0.048);
  const ink = "#121216";

  ctx.save();
  ctx.translate(cx, cy);
  if (opts.rotation) ctx.rotate((opts.rotation * Math.PI) / 180);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (id) {
    case "cubePoint": {
      const bw = s * 0.56;
      const bh = s * 0.54;
      // Clean little rubber-hose pointing arm on the right
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 3.1;
      ctx.beginPath();
      ctx.moveTo(bw * 0.44, bh * 0.06);
      ctx.quadraticCurveTo(bw * 0.68, bh * 0.04, bw * 0.8, -bh * 0.04);
      ctx.stroke();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.45;
      ctx.stroke();

      // Tiny clean hand dot
      ctx.fillStyle = primary;
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 0.9;
      ctx.beginPath();
      ctx.arc(bw * 0.82, -bh * 0.05, s * 0.065, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Feet
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.4;
      ctx.beginPath();
      ctx.moveTo(-bw * 0.2, bh * 0.48);
      ctx.lineTo(-bw * 0.24, bh * 0.72);
      ctx.lineTo(-bw * 0.14, bh * 0.72);
      ctx.moveTo(bw * 0.18, bh * 0.48);
      ctx.lineTo(bw * 0.22, bh * 0.72);
      ctx.lineTo(bw * 0.32, bh * 0.72);
      ctx.stroke();

      ctx.save();
      ctx.rotate(-0.06);
      drawCleanCubeBody(ctx, bw, bh, primary, lw, "curious", 0.55);
      ctx.restore();

      ticks(ctx, [
        [bw * 0.78, -bh * 0.3, bw * 0.92, -bh * 0.42],
        [bw * 0.88, -bh * 0.14, bw * 1.04, -bh * 0.18],
      ], secondary, lw * 0.8);
      break;
    }

    case "cubeSkate": {
      const phase = opts.phase ?? 0;
      const bounce = Math.abs(Math.sin(phase * Math.PI * 2)) * s * 0.055;
      const tilt = Math.sin(phase * Math.PI * 2) * 0.06;
      ctx.translate(0, -bounce);
      ctx.rotate(tilt);

      const bw = s * 0.54;
      const bh = s * 0.5;
      const boardY = bh * 0.62;

      // 2 clean speed lines trailing behind the board
      ticks(ctx, [
        [-s * 0.42, boardY - s * 0.08, -s * 0.26, boardY - s * 0.08],
        [-s * 0.38, boardY + s * 0.03, -s * 0.24, boardY + s * 0.03],
      ], secondary, lw * 0.78);

      // Clean minimalist skateboard (3 crisp strokes)
      ctx.beginPath();
      ctx.moveTo(-s * 0.36, boardY - s * 0.04);
      ctx.quadraticCurveTo(-s * 0.26, boardY + s * 0.04, -s * 0.18, boardY + s * 0.03);
      ctx.lineTo(s * 0.2, boardY + s * 0.03);
      ctx.quadraticCurveTo(s * 0.3, boardY + s * 0.04, s * 0.38, boardY - s * 0.05);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 3.4;
      ctx.stroke();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 2.1;
      ctx.stroke();
      ctx.strokeStyle = secondary;
      ctx.lineWidth = lw * 0.9;
      ctx.stroke();

      // Two clean circles as wheels
      for (const wx of [-s * 0.17, s * 0.19]) {
        ctx.beginPath();
        ctx.arc(wx, boardY + s * 0.11, s * 0.06, 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw * 0.85;
        ctx.stroke();
      }

      // Simple playful noodle legs & raised balancing arms
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.35;
      ctx.beginPath();
      ctx.moveTo(-bw * 0.2, bh * 0.34);
      ctx.lineTo(-bw * 0.28, boardY);
      ctx.moveTo(bw * 0.2, bh * 0.34);
      ctx.lineTo(bw * 0.26, boardY);
      ctx.moveTo(-bw * 0.45, -bh * 0.04);
      ctx.quadraticCurveTo(-bw * 0.65, -bh * 0.12, -bw * 0.7, -bh * 0.26);
      ctx.moveTo(bw * 0.45, -bh * 0.08);
      ctx.quadraticCurveTo(bw * 0.66, -bh * 0.2, bw * 0.72, -bh * 0.34);
      ctx.stroke();

      ctx.save();
      ctx.translate(0, -bh * 0.14);
      ctx.rotate(0.05);
      drawCleanCubeBody(ctx, bw, bh, primary, lw, "happy");
      ctx.restore();
      break;
    }

    case "cubeThumbs": {
      const bw = s * 0.56;
      const bh = s * 0.54;
      // Legs
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.4;
      ctx.beginPath();
      ctx.moveTo(-bw * 0.2, bh * 0.46);
      ctx.lineTo(-bw * 0.22, bh * 0.72);
      ctx.lineTo(-bw * 0.12, bh * 0.72);
      ctx.moveTo(bw * 0.2, bh * 0.46);
      ctx.lineTo(bw * 0.22, bh * 0.72);
      ctx.lineTo(bw * 0.32, bh * 0.72);
      ctx.stroke();

      ctx.save();
      ctx.rotate(-0.04);
      drawCleanCubeBody(ctx, bw, bh, primary, lw, "wink");
      ctx.restore();

      // Raised chunky thumb on right
      ctx.save();
      ctx.translate(bw * 0.62, -bh * 0.06);
      ctx.fillStyle = "#FFD84D";
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 0.95;
      ctx.beginPath();
      ctx.roundRect(-s * 0.08, -s * 0.06, s * 0.18, s * 0.18, s * 0.06);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(-s * 0.05, -s * 0.22, s * 0.09, s * 0.2, s * 0.045);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ticks(ctx, [
        [bw * 0.54, -bh * 0.48, bw * 0.6, -bh * 0.64],
        [bw * 0.76, -bh * 0.42, bw * 0.9, -bh * 0.52],
      ], secondary, lw * 0.8);
      break;
    }

    case "thumbsUp": {
      // Casual clean hand-drawn thumbs-up icon
      const drawThumbShape = () => {
        ctx.beginPath();
        // Wrist + palm + raised thumb silhouette
        ctx.moveTo(-s * 0.32, s * 0.04);
        ctx.lineTo(-s * 0.14, s * 0.04);
        ctx.quadraticCurveTo(-s * 0.1, -s * 0.34, 0, -s * 0.38);
        ctx.quadraticCurveTo(s * 0.1, -s * 0.38, s * 0.08, -s * 0.1);
        ctx.lineTo(s * 0.28, -s * 0.1);
        ctx.quadraticCurveTo(s * 0.36, -s * 0.08, s * 0.34, s * 0.02);
        ctx.quadraticCurveTo(s * 0.38, s * 0.12, s * 0.3, s * 0.2);
        ctx.quadraticCurveTo(s * 0.3, s * 0.32, s * 0.18, s * 0.32);
        ctx.lineTo(-s * 0.16, s * 0.32);
        ctx.lineTo(-s * 0.32, s * 0.32);
        ctx.closePath();
      };
      drawThumbShape();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.8;
      ctx.stroke();
      drawThumbShape();
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.1;
      ctx.stroke();
      // Crisp finger divider ticks
      ctx.beginPath();
      ctx.moveTo(-s * 0.14, s * 0.04);
      ctx.lineTo(-s * 0.14, s * 0.32);
      ctx.moveTo(s * 0.12, s * 0.02);
      ctx.lineTo(s * 0.32, s * 0.02);
      ctx.moveTo(s * 0.12, s * 0.16);
      ctx.lineTo(s * 0.29, s * 0.16);
      ctx.stroke();
      ticks(ctx, [
        [s * 0.14, -s * 0.34, s * 0.24, -s * 0.44],
        [s * 0.26, -s * 0.2, s * 0.4, -s * 0.24],
      ], secondary, lw * 0.85);
      break;
    }

    case "pointHand": {
      // Crisp white-gloved comic pointing finger (aimed right)
      const drawHand = () => {
        ctx.beginPath();
        ctx.moveTo(-s * 0.36, -s * 0.14);
        ctx.lineTo(s * 0.3, -s * 0.14);
        ctx.quadraticCurveTo(s * 0.42, -s * 0.14, s * 0.42, -s * 0.03);
        ctx.quadraticCurveTo(s * 0.42, s * 0.07, s * 0.28, s * 0.07);
        ctx.lineTo(s * 0.08, s * 0.07);
        ctx.quadraticCurveTo(s * 0.14, s * 0.16, s * 0.04, s * 0.22);
        ctx.quadraticCurveTo(s * 0.04, s * 0.3, -s * 0.1, s * 0.3);
        ctx.lineTo(-s * 0.32, s * 0.24);
        ctx.quadraticCurveTo(-s * 0.42, s * 0.06, -s * 0.36, -s * 0.14);
        ctx.closePath();
      };
      drawHand();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.6;
      ctx.stroke();
      drawHand();
      ctx.fillStyle = "#FAF8F2";
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.1;
      ctx.stroke();
      // Classic glove knuckle stripes
      ctx.beginPath();
      ctx.moveTo(-s * 0.22, -s * 0.02);
      ctx.lineTo(-s * 0.14, s * 0.12);
      ctx.moveTo(-s * 0.12, -s * 0.02);
      ctx.lineTo(-s * 0.04, s * 0.12);
      ctx.stroke();
      ticks(ctx, [
        [s * 0.34, -s * 0.26, s * 0.44, -s * 0.34],
        [s * 0.36, s * 0.16, s * 0.46, s * 0.24],
      ], primary, lw * 0.9);
      break;
    }

    case "peaceHand": {
      // Clean hand-drawn peace sign V
      const drawV = () => {
        ctx.beginPath();
        ctx.moveTo(-s * 0.24, s * 0.04);
        ctx.lineTo(-s * 0.32, -s * 0.34);
        ctx.quadraticCurveTo(-s * 0.28, -s * 0.44, -s * 0.16, -s * 0.36);
        ctx.lineTo(-s * 0.02, -s * 0.04);
        ctx.lineTo(s * 0.1, -s * 0.38);
        ctx.quadraticCurveTo(s * 0.22, -s * 0.44, s * 0.26, -s * 0.32);
        ctx.lineTo(s * 0.18, s * 0.04);
        ctx.quadraticCurveTo(s * 0.26, s * 0.22, s * 0.1, s * 0.34);
        ctx.lineTo(-s * 0.14, s * 0.34);
        ctx.quadraticCurveTo(-s * 0.28, s * 0.24, -s * 0.24, s * 0.04);
        ctx.closePath();
      };
      drawV();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.6;
      ctx.stroke();
      drawV();
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.1;
      ctx.stroke();
      // Folded thumb curve
      ctx.beginPath();
      ctx.arc(0, s * 0.16, s * 0.12, Math.PI * 0.9, Math.PI * 2.1);
      ctx.stroke();
      break;
    }

    case "boltSmiley": {
      // Signature Gallery Blaze Coral lightning-eye smiley
      const r = s * 0.38;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.8;
      ctx.stroke();
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.1;
      ctx.stroke();

      // Two crisp lightning-bolt eyes
      ctx.fillStyle = ink;
      for (const ex of [-r * 0.34, r * 0.34]) {
        ctx.beginPath();
        ctx.moveTo(ex + r * 0.05, -r * 0.42);
        ctx.lineTo(ex - r * 0.14, -r * 0.08);
        ctx.lineTo(ex + r * 0.02, -r * 0.08);
        ctx.lineTo(ex - r * 0.08, r * 0.18);
        ctx.lineTo(ex + r * 0.16, -r * 0.16);
        ctx.lineTo(ex, -r * 0.16);
        ctx.closePath();
        ctx.fill();
      }
      // Big effortless curved smile
      ctx.beginPath();
      ctx.arc(0, r * 0.06, r * 0.52, 0.22 * Math.PI, 0.78 * Math.PI);
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.1;
      ctx.stroke();
      break;
    }

    case "lookEyes": {
      // Big expressive cartoon eyes looking sideways with neon emphasis ticks
      for (const [ex, rx, ry, rot] of [
        [-s * 0.16, s * 0.17, s * 0.24, -0.08],
        [s * 0.16, s * 0.17, s * 0.24, 0.06],
      ] as const) {
        ctx.save();
        ctx.translate(ex, 0);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = lw * 2.6;
        ctx.stroke();
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw * 1.15;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(rx * 0.36, 0, rx * 0.42, ry * 0.42, 0, 0, Math.PI * 2);
        ctx.fillStyle = ink;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(rx * 0.22, -ry * 0.16, rx * 0.14, 0, Math.PI * 2);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.restore();
      }
      ticks(ctx, [
        [s * 0.34, -s * 0.24, s * 0.46, -s * 0.34],
        [s * 0.38, -s * 0.06, s * 0.5, -s * 0.08],
        [s * 0.34, s * 0.14, s * 0.46, s * 0.22],
      ], primary, lw * 0.9);
      break;
    }

    case "burst": {
      // Crisp 2-tone comic emphasis starburst
      const spikes = 10;
      const traceBurst = (radOut: number, radIn: number) => {
        ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const a = -Math.PI / 2 + (i * Math.PI) / spikes;
          const r = i % 2 === 0 ? radOut * (0.9 + (i % 4 === 0 ? 0.14 : 0)) : radIn;
          const px = Math.cos(a) * r;
          const py = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      };
      traceBurst(s * 0.42, s * 0.2);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.6;
      ctx.stroke();
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.05;
      ctx.stroke();

      traceBurst(s * 0.22, s * 0.1);
      ctx.fillStyle = "#FFD84D";
      ctx.fill();
      break;
    }

    case "gift": {
      // Simple 6-stroke clean gift box with coral ribbon
      const w = s * 0.52;
      const h = s * 0.44;
      const y = -h * 0.32;
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.6;
      ctx.beginPath();
      ctx.roundRect(-w / 2, y, w, h, s * 0.06);
      ctx.stroke();

      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.roundRect(-w / 2, y, w, h, s * 0.06);
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.05;
      ctx.stroke();

      // Lid & vertical ribbon
      ctx.fillStyle = "#FF7D43";
      ctx.fillRect(-w * 0.11, y, w * 0.22, h);
      ctx.strokeRect(-w * 0.11, y, w * 0.22, h);
      ctx.fillStyle = "#FAF8F2";
      ctx.beginPath();
      ctx.roundRect(-w * 0.56, y - h * 0.26, w * 1.12, h * 0.28, s * 0.05);
      ctx.fill();
      ctx.stroke();

      // Bow loops on top
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * s * 0.12, y - h * 0.4, s * 0.12, s * 0.08, side * 0.35, 0, Math.PI * 2);
        ctx.fillStyle = "#FF7D43";
        ctx.fill();
        ctx.stroke();
      }
      break;
    }

    case "flameHeart": {
      // Flaming black-and-coral heart
      const traceFlame = () => {
        ctx.beginPath();
        ctx.moveTo(0, s * 0.4);
        ctx.bezierCurveTo(-s * 0.46, s * 0.12, -s * 0.36, -s * 0.26, -s * 0.14, -s * 0.18);
        ctx.quadraticCurveTo(-s * 0.12, -s * 0.42, 0, -s * 0.46);
        ctx.quadraticCurveTo(s * 0.12, -s * 0.38, s * 0.16, -s * 0.2);
        ctx.bezierCurveTo(s * 0.38, -s * 0.26, s * 0.46, s * 0.12, 0, s * 0.4);
        ctx.closePath();
      };
      traceFlame();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.6;
      ctx.stroke();
      traceFlame();
      ctx.fillStyle = primary;
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.05;
      ctx.stroke();

      // Dark inner heart silhouette
      ctx.beginPath();
      ctx.moveTo(0, s * 0.28);
      ctx.bezierCurveTo(-s * 0.28, s * 0.08, -s * 0.22, -s * 0.12, 0, s * 0.02);
      ctx.bezierCurveTo(s * 0.22, -s * 0.12, s * 0.28, s * 0.08, 0, s * 0.28);
      ctx.fillStyle = ink;
      ctx.fill();
      break;
    }

    case "waveLine": {
      // Clean chisel-tip neon marker zigzag emphasis ribbon
      drawMarkerSwipe(ctx, -s * 0.42, -s * 0.08, s * 0.84, s * 0.16, primary, {
        seed: 707,
        slant: -0.04,
        bristles: 8,
      });
      ctx.beginPath();
      ctx.moveTo(-s * 0.42, s * 0.08);
      ctx.quadraticCurveTo(-s * 0.28, -s * 0.22, -s * 0.14, s * 0.08);
      ctx.quadraticCurveTo(0, -s * 0.22, s * 0.14, s * 0.08);
      ctx.quadraticCurveTo(s * 0.28, -s * 0.22, s * 0.42, s * 0.06);
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = lw * 2.8;
      ctx.stroke();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.8;
      ctx.stroke();
      ctx.strokeStyle = primary;
      ctx.lineWidth = lw * 0.95;
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}
