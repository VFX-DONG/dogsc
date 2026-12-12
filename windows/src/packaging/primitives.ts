/**
 * Graphic Design Primitives Library shared across built-in and custom style packs:
 *   - Acid Street: chamfered industrial frames, barcodes, checkerboards, wireframe globe,
 *     diagonal slash bars, stacked chevrons.
 *   - Retro Zine: vintage star ribbon, round vermilion stamps, crosshair icon, DogSC mascot silhouette.
 *   - Doodle Pop: parametric expressive cartoon character with 6 moods + eye tracking,
 *     skateboard playhead mascot, motion impact lines, checkered finish flag.
 *   - Neon Marker: expressive hand-drawn arrows, doodle stars, accent exclamation slashes.
 */

import type { DoodleMood } from "./types";
import { mulberry32 } from "./textures";

type C = CanvasRenderingContext2D;

/** Chamfered octagonal industrial frame (Acid Street signature). */
export function chamferRectPath(
  ctx: C,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
) {
  const c = Math.max(0, Math.min(cut, w / 3, h / 3));
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

/** Deterministic industrial barcode strip. */
export function drawBarcode(
  ctx: C,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  seed = 101,
) {
  const rng = mulberry32(seed);
  ctx.save();
  ctx.fillStyle = color;
  let cur = x;
  while (cur < x + w - 2) {
    const barW = Math.max(1.2, (1 + Math.floor(rng() * 3.8)) * (h / 26));
    const gap = Math.max(1.2, (0.9 + Math.floor(rng() * 2.4)) * (h / 26));
    if (cur + barW <= x + w) ctx.fillRect(cur, y, barW, h);
    cur += barW + gap;
  }
  ctx.restore();
}

/** Crisp 2-tone streetwear checkerboard grid. */
export function drawCheckerboard(
  ctx: C,
  x: number,
  y: number,
  w: number,
  h: number,
  cols: number,
  rows: number,
  colorA: string,
  colorB: string,
) {
  const cw = w / cols;
  const ch = h / rows;
  ctx.save();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? colorA : colorB;
      ctx.fillRect(x + c * cw, y + r * ch, cw + 0.3, ch + 0.3);
    }
  }
  ctx.restore();
}

/** Minimalist streetwear wireframe globe emblem. */
export function drawWireframeGlobe(
  ctx: C,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  lineWidth = 1.6,
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  // Outer ellipse
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Meridians
  for (const ratio of [0.34, 0.7]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * ratio, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Vertical & horizontal center lines
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx, cy + ry);
  ctx.moveTo(cx - rx, cy);
  ctx.lineTo(cx + rx, cy);
  // Latitude bands
  const latY = ry * 0.48;
  const latW = rx * Math.sqrt(1 - 0.48 * 0.48);
  ctx.moveTo(cx - latW, cy - latY);
  ctx.lineTo(cx + latW, cy - latY);
  ctx.moveTo(cx - latW, cy + latY);
  ctx.lineTo(cx + latW, cy + latY);
  ctx.stroke();
  ctx.restore();
}

/** Slanted diagonal speed stripes (/////). */
export function drawSlashBar(
  ctx: C,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  opts: { count?: number; slant?: number; gapRatio?: number; fillRatio?: number; bgColor?: string } = {},
) {
  const count = Math.max(2, opts.count ?? Math.max(3, Math.round(w / (h * 0.72))));
  const slant = opts.slant ?? h * 0.42;
  const pitch = w / count;
  const barW = pitch * (1 - (opts.gapRatio ?? 0.42));
  const fillCount = opts.fillRatio !== undefined ? opts.fillRatio * count : count;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  for (let i = 0; i < count; i++) {
    const sx = x + i * pitch;
    ctx.fillStyle = i < fillCount ? color : (opts.bgColor ?? "rgba(255,255,255,0.16)");
    ctx.beginPath();
    ctx.moveTo(sx + slant, y);
    ctx.lineTo(sx + slant + barW, y);
    ctx.lineTo(sx + barW, y + h);
    ctx.lineTo(sx, y + h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Stacked streetwear chevrons (>>>). */
export function drawChevrons(
  ctx: C,
  x: number,
  y: number,
  count: number,
  size: number,
  color: string,
  outline?: string,
) {
  const pitch = size * 0.74;
  ctx.save();
  for (let i = 0; i < count; i++) {
    const cx = x + i * pitch;
    ctx.beginPath();
    ctx.moveTo(cx, y - size * 0.5);
    ctx.lineTo(cx + size * 0.38, y - size * 0.5);
    ctx.lineTo(cx + size * 0.78, y);
    ctx.lineTo(cx + size * 0.38, y + size * 0.5);
    ctx.lineTo(cx, y + size * 0.5);
    ctx.lineTo(cx + size * 0.4, y);
    ctx.closePath();
    if (outline) {
      ctx.strokeStyle = outline;
      ctx.lineWidth = Math.max(2, size * 0.14);
      ctx.lineJoin = "miter";
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
}

/** 4-point sharp sparkle star (Retro Zine & highlight accents). */
export function drawSparkle(ctx: C, x: number, y: number, r: number, color: string, outline?: string) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r * 0.85, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r * 0.85, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(1.8, r * 0.22);
    ctx.stroke();
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** Retro Zine vertical vintage bookmark ribbon with stacked stars. */
export function drawStarRibbon(
  ctx: C,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  starColor: string,
  stars = 5,
) {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w / 2, y + h - w * 0.42);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();

  const usableH = h - w * 0.65;
  const r = Math.min(w * 0.32, usableH / (stars * 2.2));
  for (let i = 0; i < stars; i++) {
    const sy = y + w * 0.38 + (i + 0.5) * (usableH / stars);
    drawFiveStar(ctx, x + w / 2, sy, r, starColor);
  }
  ctx.restore();
}

export function drawFiveStar(ctx: C, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : r * 0.44;
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/** Retro Zine round vermilion stamp ("重点" / "进行中" / "TIP"). */
export function drawZineStamp(
  ctx: C,
  cx: number,
  cy: number,
  r: number,
  label: string,
  color = "#C94030",
  fontFamily = '"Source Han Sans SC", sans-serif',
  tilt = -0.14,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#F3EFE4";
  ctx.lineWidth = Math.max(1.5, r * 0.1);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(243,239,228,0.65)";
  ctx.lineWidth = Math.max(1, r * 0.055);
  ctx.stroke();

  ctx.fillStyle = "#FFFDF6";
  ctx.font = `800 ${Math.round(r * (label.length >= 3 ? 0.56 : 0.72))}px ${fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 0, r * 0.04);
  ctx.restore();
}

/** Retro Zine small crosshair mark beside chapter title. */
export function drawCrosshairBadge(ctx: C, cx: number, cy: number, r: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, r * 0.14);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - r * 1.2, cy);
  ctx.lineTo(cx + r * 1.2, cy);
  ctx.moveTo(cx, cy - r * 1.2);
  ctx.lineTo(cx, cy + r * 1.2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Original DogSC miniature mascot silhouette for Retro Zine editorial flair.
 * Friendly floppy-eared pup silhouette with glowing green eyes — 100% original to DogSC.
 */
export function drawDogSilhouette(
  ctx: C,
  cx: number,
  cy: number,
  size: number,
  eyeColor = "#A8F04D",
  bodyColor = "#181B1D",
) {
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);
  // Crisp white sticker halo
  ctx.fillStyle = "#F3EFE4";
  ctx.beginPath();
  ctx.ellipse(0, s * 0.08, s * 0.44, s * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = bodyColor;
  // Floppy ears
  ctx.beginPath();
  ctx.ellipse(-s * 0.34, -s * 0.14, s * 0.16, s * 0.32, 0.32, 0, Math.PI * 2);
  ctx.ellipse(s * 0.34, -s * 0.14, s * 0.16, s * 0.32, -0.32, 0, Math.PI * 2);
  ctx.fill();
  // Head & chubby body
  ctx.beginPath();
  ctx.ellipse(0, -s * 0.14, s * 0.33, s * 0.3, 0, 0, Math.PI * 2);
  ctx.roundRect(-s * 0.31, -s * 0.04, s * 0.62, s * 0.56, s * 0.24);
  ctx.fill();
  // Cute stubby paws
  ctx.beginPath();
  ctx.ellipse(-s * 0.14, s * 0.5, s * 0.1, s * 0.09, 0, 0, Math.PI * 2);
  ctx.ellipse(s * 0.14, s * 0.5, s * 0.1, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();

  // Glowing mischievous eyes
  ctx.fillStyle = eyeColor;
  ctx.beginPath();
  ctx.ellipse(-s * 0.11, -s * 0.15, s * 0.075, s * 0.055, 0.12, 0, Math.PI * 2);
  ctx.ellipse(s * 0.11, -s * 0.15, s * 0.075, s * 0.055, -0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Doodle Pop expressive face engine (6 core moods inspired by the 35-expression sheet).
 * Supports directional pupil look-at (`lookX`, `lookY` in -1..1).
 */
export function drawDoodleFace(
  ctx: C,
  cx: number,
  cy: number,
  r: number,
  mood: DoodleMood = "happy",
  lookX = 0,
  lookY = 0,
  ink = "#141418",
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const ex = r * 0.34;
  const ey = -r * 0.08;
  const eyeW = r * 0.28;
  const eyeH = mood === "smug" ? r * 0.2 : mood === "shocked" ? r * 0.36 : r * 0.32;
  const px = Math.max(-1, Math.min(1, lookX)) * eyeW * 0.38;
  const py = Math.max(-1, Math.min(1, lookY)) * eyeH * 0.34;

  // Big comic white eyes with thick black outline
  for (const side of [-1, 1]) {
    const x = side * ex;
    ctx.beginPath();
    ctx.ellipse(x, ey, eyeW, eyeH, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.11);
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Pupil
    const pr = mood === "shocked" ? r * 0.08 : r * 0.125;
    ctx.beginPath();
    ctx.ellipse(x + px, ey + py, pr, pr * 1.15, 0, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
    // Crisp eye catchlight
    ctx.beginPath();
    ctx.arc(x + px - pr * 0.35, ey + py - pr * 0.35, pr * 0.35, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }

  // Eyebrows & mouth per mood
  ctx.lineWidth = Math.max(2, r * 0.105);
  ctx.strokeStyle = ink;
  if (mood === "happy") {
    // Cheerful arched brows + open D smile
    ctx.beginPath();
    ctx.arc(-ex, ey - eyeH * 1.25, r * 0.16, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey - eyeH * 1.25, r * 0.16, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, r * 0.28, r * 0.22, 0.05, Math.PI - 0.05);
    ctx.closePath();
    ctx.fillStyle = "#FF6B63";
    ctx.fill();
    ctx.stroke();
  } else if (mood === "shocked") {
    // Raised surprised brows + tall O mouth
    ctx.beginPath();
    ctx.arc(-ex, ey - eyeH * 1.35, r * 0.17, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ex, ey - eyeH * 1.35, r * 0.17, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, r * 0.42, r * 0.14, r * 0.21, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#FF6B63";
    ctx.fill();
    ctx.stroke();
  } else if (mood === "warning") {
    // Furrowed angry/alert V-brows + shouting mouth
    ctx.beginPath();
    ctx.moveTo(-ex - eyeW, ey - eyeH * 1.15);
    ctx.lineTo(-ex + eyeW * 0.85, ey - eyeH * 0.65);
    ctx.moveTo(ex + eyeW, ey - eyeH * 1.15);
    ctx.lineTo(ex - eyeW * 0.85, ey - eyeH * 0.65);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(-r * 0.24, r * 0.28, r * 0.48, r * 0.24, r * 0.08);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.stroke();
  } else if (mood === "curious") {
    // One brow up, one flat + tiny "o" mouth
    ctx.beginPath();
    ctx.arc(-ex, ey - eyeH * 1.3, r * 0.16, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ex - eyeW * 0.7, ey - eyeH * 1.1);
    ctx.lineTo(ex + eyeW * 0.7, ey - eyeH * 1.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(r * 0.05, r * 0.36, r * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = "#FF6B63";
    ctx.fill();
    ctx.stroke();
  } else if (mood === "sweat") {
    // Worried tilted brows + squiggly mouth + blue sweat drop
    ctx.beginPath();
    ctx.moveTo(-ex - eyeW * 0.7, ey - eyeH * 0.9);
    ctx.lineTo(-ex + eyeW * 0.6, ey - eyeH * 1.3);
    ctx.moveTo(ex + eyeW * 0.7, ey - eyeH * 0.9);
    ctx.lineTo(ex - eyeW * 0.6, ey - eyeH * 1.3);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.22, r * 0.38);
    ctx.quadraticCurveTo(-r * 0.08, r * 0.28, 0, r * 0.38);
    ctx.quadraticCurveTo(r * 0.08, r * 0.48, r * 0.22, r * 0.36);
    ctx.stroke();
    // Sweat drop
    ctx.beginPath();
    ctx.moveTo(r * 0.76, -r * 0.42);
    ctx.quadraticCurveTo(r * 0.92, -r * 0.15, r * 0.76, -r * 0.1);
    ctx.quadraticCurveTo(r * 0.6, -r * 0.15, r * 0.76, -r * 0.42);
    ctx.fillStyle = "#4CC4FF";
    ctx.fill();
    ctx.lineWidth = Math.max(1.6, r * 0.08);
    ctx.stroke();
  } else {
    // smug: half-lidded brows + cheeky smirk
    ctx.beginPath();
    ctx.moveTo(-ex - eyeW, ey - eyeH * 0.5);
    ctx.lineTo(-ex + eyeW, ey - eyeH * 0.5);
    ctx.moveTo(ex - eyeW, ey - eyeH * 0.5);
    ctx.lineTo(ex + eyeW, ey - eyeH * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.22, r * 0.36);
    ctx.quadraticCurveTo(r * 0.06, r * 0.48, r * 0.28, r * 0.26);
    ctx.stroke();
  }
  ctx.restore();
}

/** Cute round Doodle Pop mascot character (peeking, pointing, or riding a skateboard). */
export function drawDoodleMascot(
  ctx: C,
  cx: number,
  cy: number,
  size: number,
  opts: {
    color?: string;
    mood?: DoodleMood;
    pose?: "peek" | "point" | "skateboard";
    lookX?: number;
    lookY?: number;
    phase?: number;
  } = {},
) {
  const s = size;
  const color = opts.color ?? "#5AE082";
  const ink = "#141418";
  const lw = Math.max(2.4, s * 0.075);
  const pose = opts.pose ?? "point";
  const phase = opts.phase ?? 0;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (pose === "peek") {
    // Cute round blue/colored buddy peeking over top edge of a chapter card
    const r = s * 0.42;
    // White sticker outline
    ctx.beginPath();
    ctx.arc(0, 0, r + lw * 1.15, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fillStyle = "#fffdf6";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, r, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = ink;
    ctx.stroke();

    // Two little gripping paws on the rim
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * r * 0.82, 0, r * 0.24, r * 0.16, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.stroke();
    }
    drawDoodleFace(ctx, 0, -r * 0.35, r * 0.62, opts.mood ?? "curious", opts.lookX ?? 0, opts.lookY ?? 0.4, ink);
    ctx.restore();
    return;
  }

  if (pose === "skateboard") {
    // Bouncing green doodle character riding a tiny skateboard along the progress bar!
    const bounce = Math.abs(Math.sin(phase * Math.PI * 2)) * s * 0.08;
    const tilt = Math.sin(phase * Math.PI * 2) * 0.08;
    ctx.translate(0, -bounce);
    ctx.rotate(tilt);

    // White die-cut sticker halo behind whole character + board
    ctx.save();
    ctx.fillStyle = "#fffdf6";
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.38, s * 0.46, s * 0.48, 0, 0, Math.PI * 2);
    ctx.roundRect(-s * 0.62, -s * 0.05, s * 1.24, s * 0.34, s * 0.16);
    ctx.fill();
    ctx.restore();

    // Skateboard deck
    ctx.beginPath();
    ctx.moveTo(-s * 0.54, s * 0.02);
    ctx.quadraticCurveTo(-s * 0.42, s * 0.1, -s * 0.32, s * 0.09);
    ctx.lineTo(s * 0.32, s * 0.09);
    ctx.quadraticCurveTo(s * 0.42, s * 0.1, s * 0.54, s * 0.02);
    ctx.strokeStyle = "#FF6358";
    ctx.lineWidth = lw * 2.1;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.9;
    ctx.stroke();

    // Two spinning skateboard wheels
    for (const wx of [-s * 0.28, s * 0.28]) {
      ctx.beginPath();
      ctx.arc(wx, s * 0.2, s * 0.095, 0, Math.PI * 2);
      ctx.fillStyle = "#FFD84D";
      ctx.fill();
      ctx.lineWidth = lw * 0.8;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }

    // Arms raised joyfully + sturdy little legs on deck
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 1.9;
    ctx.beginPath();
    ctx.moveTo(-s * 0.16, -s * 0.16);
    ctx.lineTo(-s * 0.22, s * 0.04);
    ctx.moveTo(s * 0.16, -s * 0.16);
    ctx.lineTo(s * 0.24, s * 0.04);
    ctx.moveTo(-s * 0.24, -s * 0.42);
    ctx.lineTo(-s * 0.46, -s * 0.46);
    ctx.moveTo(s * 0.24, -s * 0.44);
    ctx.lineTo(s * 0.48, -s * 0.64);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw * 1.1;
    ctx.stroke();

    // Chubby bean body
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.44, s * 0.32, s * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = lw;
    ctx.strokeStyle = ink;
    ctx.stroke();

    drawDoodleFace(ctx, s * 0.04, -s * 0.46, s * 0.28, opts.mood ?? "happy", 0.5, -0.1, ink);

    // Little speed puffs behind the skateboard
    ctx.strokeStyle = "#fffdf6";
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.moveTo(-s * 0.72, -s * 0.14);
    ctx.lineTo(-s * 0.94, -s * 0.14);
    ctx.moveTo(-s * 0.68, -s * 0.02);
    ctx.lineTo(-s * 0.86, -s * 0.02);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Default "point" pose: energetic round character with expressive eyes and pointing arm
  const r = s * 0.4;
  // White sticker halo
  ctx.fillStyle = "#fffdf6";
  ctx.beginPath();
  ctx.arc(0, 0, r + lw * 1.6, 0, Math.PI * 2);
  ctx.fill();

  // Legs
  ctx.lineWidth = lw * 1.8;
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.moveTo(-r * 0.38, r * 0.75);
  ctx.lineTo(-r * 0.52, r * 1.18);
  ctx.moveTo(r * 0.36, r * 0.75);
  ctx.lineTo(r * 0.48, r * 1.18);
  ctx.stroke();
  ctx.lineWidth = lw * 1.05;
  ctx.strokeStyle = color;
  ctx.stroke();

  // Body
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * 0.96, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = lw;
  ctx.strokeStyle = ink;
  ctx.stroke();

  drawDoodleFace(ctx, 0, -r * 0.04, r * 0.72, opts.mood ?? "shocked", opts.lookX ?? -0.5, opts.lookY ?? -0.1, ink);
  ctx.restore();
}

/** Expressive hand-drawn dry-brush marker arrow from (x0,y0) to (x1,y1). */
export function drawMarkerArrow(
  ctx: C,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  opts: { unit?: number; reveal?: number; lineWidth?: number } = {},
) {
  const reveal = Math.max(0, Math.min(1, opts.reveal ?? 1));
  if (reveal <= 0.01) return;
  const u = opts.unit ?? 1;
  const lw = (opts.lineWidth ?? 6.5) * u;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 12 * u) return;

  // Slightly bowed quadratic curve for hand-drawn energy
  const mx = (x0 + x1) / 2 - dy * 0.14;
  const my = (y0 + y1) / 2 + dx * 0.14;
  const ex = (1 - reveal) * (1 - reveal) * x0 + 2 * (1 - reveal) * reveal * mx + reveal * reveal * x1;
  const ey = (1 - reveal) * (1 - reveal) * y0 + 2 * (1 - reveal) * reveal * my + reveal * reveal * y1;
  const tangentX = 2 * (1 - reveal) * (mx - x0) + 2 * reveal * (x1 - mx);
  const tangentY = 2 * (1 - reveal) * (my - y0) + 2 * reveal * (y1 - my);
  const angle = Math.atan2(tangentY, tangentX);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const drawShape = () => {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    // Subdivide to current reveal
    const steps = 16;
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * reveal;
      const px = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * mx + t * t * x1;
      const py = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * my + t * t * y1;
      ctx.lineTo(px, py);
    }
    if (reveal > 0.65) {
      const head = Math.min(26 * u, len * 0.28) * ((reveal - 0.65) / 0.35);
      ctx.moveTo(ex - head * Math.cos(angle - 0.55), ey - head * Math.sin(angle - 0.55));
      ctx.lineTo(ex, ey);
      ctx.lineTo(ex - head * Math.cos(angle + 0.52), ey - head * Math.sin(angle + 0.52));
    }
  };

  drawShape();
  ctx.strokeStyle = "rgba(10,12,16,0.88)";
  ctx.lineWidth = lw + 5 * u;
  ctx.stroke();

  drawShape();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();
}

/** Hand-drawn scribble 5-point star (Neon Marker playhead & highlight accent). */
export function drawMarkerStar(
  ctx: C,
  cx: number,
  cy: number,
  r: number,
  color: string,
  lineWidth = 3.5,
) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Classic 5-stroke star drawn in one continuous hand gesture (0 -> 2 -> 4 -> 1 -> 3 -> 0)
  const order = [0, 2, 4, 1, 3, 0];
  const trace = () => {
    ctx.beginPath();
    order.forEach((idx, i) => {
      const a = -Math.PI / 2 + (idx * Math.PI * 2) / 5 + (idx % 2 === 0 ? 0.04 : -0.05);
      const rad = r * (i === 5 ? 1.06 : 0.96 + (idx % 2) * 0.08);
      const px = cx + Math.cos(a) * rad;
      const py = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
  };
  trace();
  ctx.strokeStyle = "rgba(10,12,16,0.9)";
  ctx.lineWidth = lineWidth + 4;
  ctx.stroke();
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

/** Two energetic comic exclamation / impact accent ticks (// or !!). */
export function drawImpactTicks(
  ctx: C,
  x: number,
  y: number,
  size: number,
  color: string,
  angle = -0.35,
  outline = "#141418",
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.lineCap = "round";
  const draw = () => {
    ctx.beginPath();
    ctx.moveTo(-size * 0.35, -size * 0.55);
    ctx.lineTo(-size * 0.1, size * 0.45);
    ctx.moveTo(size * 0.25, -size * 0.65);
    ctx.lineTo(size * 0.5, size * 0.35);
  };
  draw();
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(3, size * 0.32);
  ctx.stroke();
  draw();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, size * 0.18);
  ctx.stroke();
  ctx.restore();
}

/** Checkered finish flag at the end of Doodle Pop chapter progress bar. */
export function drawFinishFlag(ctx: C, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(0.12);
  // Pole
  ctx.strokeStyle = "#fffdf6";
  ctx.lineWidth = size * 0.22;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(0, size * 0.55);
  ctx.lineTo(0, -size * 0.55);
  ctx.stroke();
  ctx.strokeStyle = "#141418";
  ctx.lineWidth = size * 0.12;
  ctx.stroke();
  // Flag cloth
  const fw = size * 0.72;
  const fh = size * 0.5;
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, -size * 0.54, fw + 3, fh + 3);
  drawCheckerboard(ctx, size * 0.04, -size * 0.5, fw, fh, 4, 3, "#141418", "#fffdf6");
  ctx.strokeStyle = "#141418";
  ctx.lineWidth = Math.max(1.8, size * 0.075);
  ctx.strokeRect(size * 0.04, -size * 0.5, fw, fh);
  ctx.restore();
}
