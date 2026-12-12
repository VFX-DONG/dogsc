/**
 * Gallery Brand Primitives — Shared across both:
 *   1. Gallery Official (正式版): Authentic 2x2 coral/rust rounded grid + white "G" path,
 *      stepped modular grid cluster, isometric wireframe cube, precision crosshair ticks.
 *   2. Gallery Graffiti (涂鸦版): Sticker-cutout G mark with Risograph offset & street crown,
 *      original street mascot "Spray-G Kid" (2x2 Gallery cube character wearing bucket hat &
 *      holding spray can), spiky comic bursts, lightning bolts, paint splatters & halftone dots.
 */

import type { DoodleMood } from "./types";
import { mulberry32 } from "./textures";

type C = CanvasRenderingContext2D;

// Exact brand SVG path geometry extracted from gallery-brand-system-official.html (viewBox 590.08 x 590.09)
const G_TILE_PATHS = [
  { color: "a", d: "M288,52.05v183.91c0,28.74-23.3,52.04-52.05,52.04H52.04c-28.74,0-52.04-23.3-52.04-52.04V52.05C0,23.3,23.3,0,52.04,0h183.91c28.75,0,52.05,23.3,52.05,52.05Z" },
  { color: "b", d: "M590.08,52.05v183.91c0,28.74-23.3,52.04-52.04,52.04h-183.91c-28.75,0-52.05-23.3-52.05-52.04V52.05c0-28.75,23.3-52.05,52.05-52.05h183.91c28.74,0,52.04,23.3,52.04,52.05Z" },
  { color: "b", d: "M288,354.13v183.92c0,28.74-23.3,52.04-52.05,52.04H52.04c-28.74,0-52.04-23.3-52.04-52.04v-183.92c0-28.74,23.3-52.04,52.04-52.04h183.91c28.75,0,52.05,23.3,52.05,52.04Z" },
  { color: "a", d: "M590.08,354.13v183.92c0,28.74-23.3,52.04-52.04,52.04h-183.91c-28.75,0-52.05-23.3-52.05-52.04v-183.92c0-28.36,22.7-51.43,50.93-52.02.37-.02.74-.02,1.12-.02h183.91c28.74,0,52.04,23.3,52.04,52.04Z" },
] as const;

const G_LETTER_PATHS = [
  "M210.58,68.25h77.42v120h-77.42c-16.66,0-30.22,13.55-30.22,30.21v69.54H60.36v-69.54c0-82.82,67.39-150.21,150.22-150.21Z",
  "M529.72,218.46h-120c0-16.66-13.56-30.21-30.22-30.21h-77.42v-120h77.42c82.83,0,150.22,67.39,150.22,150.21Z",
  "M288,417.6v120h-77.42c-82.83,0-150.22-67.38-150.22-150.21v-85.3h120v85.3c0,16.66,13.56,30.21,30.22,30.21h77.42Z",
  "M529.72,302.09v85.3c0,82.83-67.39,150.21-150.22,150.21h-77.42v-120h77.42c16.66,0,30.22-13.55,30.22-30.21v-6.5h-56.71v-78.8h176.71Z",
] as const;

let cachedTileP2D: Array<{ color: "a" | "b"; path: Path2D }> | null = null;
let cachedLetterP2D: Path2D[] | null = null;

function ensureBrandPaths() {
  if (typeof Path2D === "undefined") return null;
  if (!cachedTileP2D) {
    cachedTileP2D = G_TILE_PATHS.map((t) => ({ color: t.color, path: new Path2D(t.d) }));
    cachedLetterP2D = G_LETTER_PATHS.map((d) => new Path2D(d));
  }
  return { tiles: cachedTileP2D, letters: cachedLetterP2D! };
}

/**
 * Draw the authentic Gallery 2x2 G brand mark centered at (cx, cy) with size `size`.
 * Falls back gracefully to geometric rounded tiles + bold G in Node test mocks without Path2D.
 */
export function drawGalleryMark(
  ctx: C,
  cx: number,
  cy: number,
  size: number,
  opts: {
    coral?: string;
    rust?: string;
    sticker?: boolean;
    risograph?: boolean;
    tilt?: number;
  } = {},
) {
  const coral = opts.coral ?? "#FF7D43";
  const rust = opts.rust ?? "#BC452A";
  const s = size / 590.09;

  ctx.save();
  ctx.translate(cx, cy);
  if (opts.tilt) ctx.rotate(opts.tilt);

  const paths = ensureBrandPaths();
  if (paths) {
    ctx.scale(s, s);
    ctx.translate(-295.04, -295.04);

    if (opts.risograph) {
      // Cyan & lime offset print echo behind the sticker mark
      ctx.save();
      ctx.translate(-24, 18);
      ctx.fillStyle = "rgba(53, 227, 255, 0.85)";
      for (const tile of paths.tiles) ctx.fill(tile.path);
      ctx.restore();
      ctx.save();
      ctx.translate(22, -16);
      ctx.fillStyle = "rgba(200, 255, 61, 0.85)";
      for (const tile of paths.tiles) ctx.fill(tile.path);
      ctx.restore();
    }

    if (opts.sticker) {
      // Hard offset shadow + thick white die-cut sticker border + chunky black ink outline
      ctx.save();
      ctx.translate(26, 28);
      ctx.fillStyle = "#121214";
      for (const tile of paths.tiles) ctx.fill(tile.path);
      ctx.restore();

      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 68;
      for (const tile of paths.tiles) ctx.stroke(tile.path);

      ctx.strokeStyle = "#121214";
      ctx.lineWidth = 24;
      for (const tile of paths.tiles) ctx.stroke(tile.path);
    }

    for (const tile of paths.tiles) {
      ctx.fillStyle = tile.color === "a" ? coral : rust;
      ctx.fill(tile.path);
    }
    ctx.fillStyle = "#FFFFFF";
    for (const letter of paths.letters) {
      ctx.fill(letter);
    }
  } else {
    // Pure Canvas fallback (used in headless Node unit tests where Path2D is absent)
    const half = size / 2;
    const gap = size * 0.04;
    const cell = (size - gap) / 2;
    const r = cell * 0.2;
    const cells: Array<[number, number, string]> = [
      [-half, -half, coral],
      [gap / 2, -half, rust],
      [-half, gap / 2, rust],
      [gap / 2, gap / 2, coral],
    ];
    for (const [x, y, col] of cells) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(x, y, cell, cell, r);
      ctx.fill();
    }
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `900 ${Math.round(size * 0.62)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("G", 0, size * 0.03);
  }

  ctx.restore();
}

/** Mini 2x2 Gallery rounded square accent icon (coral & rust diagonal checkerboard). */
export function drawGalleryMiniGrid(
  ctx: C,
  x: number,
  y: number,
  size: number,
  coral = "#FF7D43",
  rust = "#BC452A",
) {
  const gap = Math.max(1.5, size * 0.11);
  const cell = (size - gap) / 2;
  const r = Math.max(1.5, cell * 0.24);
  ctx.save();
  const tiles: Array<[number, number, string]> = [
    [x, y, coral],
    [x + cell + gap, y, rust],
    [x, y + cell + gap, rust],
    [x + cell + gap, y + cell + gap, coral],
  ];
  for (const [tx, ty, col] of tiles) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.roundRect(tx, ty, cell, cell, r);
    ctx.fill();
  }
  ctx.restore();
}

/** Stepped corner modular grid cluster from 03-corner-grid-cluster.svg. */
export function drawSteppedGridCluster(
  ctx: C,
  x: number,
  y: number,
  cellSize: number,
  coral = "#FF7D43",
  rust = "#BC452A",
  reveal = 1,
) {
  const step = cellSize * 1.18;
  const r = cellSize * 0.22;
  const layout: Array<[number, number, "coral" | "rust" | "dark" | "wire" | "wireCoral"]> = [
    [1, 0, "wire"],
    [2, 0, "dark"],
    [3, 0, "coral"],
    [4, 0, "rust"],
    [2, 1, "rust"],
    [3, 1, "dark"],
    [4, 1, "coral"],
    [3, 2, "wireCoral"],
    [4, 2, "coral"],
    [4, 3, "rust"],
  ];

  ctx.save();
  layout.forEach(([col, row, kind], idx) => {
    const f = Math.max(0, Math.min(1, reveal * 1.4 - idx * 0.06));
    if (f <= 0.02) return;
    const cx = x + col * step;
    const cy = y + row * step;
    ctx.save();
    ctx.globalAlpha *= f;
    ctx.beginPath();
    ctx.roundRect(cx, cy, cellSize, cellSize, r);
    if (kind === "coral") {
      ctx.fillStyle = coral;
      ctx.fill();
    } else if (kind === "rust") {
      ctx.fillStyle = rust;
      ctx.fill();
    } else if (kind === "dark") {
      ctx.fillStyle = "#262626";
      ctx.fill();
    } else if (kind === "wireCoral") {
      ctx.strokeStyle = coral;
      ctx.lineWidth = Math.max(1, cellSize * 0.065);
      ctx.stroke();
    } else {
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = Math.max(1, cellSize * 0.06);
      ctx.stroke();
    }
    ctx.restore();
  });
  ctx.restore();
}

/** Precision isometric wireframe cube accent (from 07-isometric-wireframe-cube.svg). */
export function drawIsometricCube(
  ctx: C,
  cx: number,
  cy: number,
  r: number,
  color = "rgba(255,255,255,0.34)",
  lineWidth = 1.4,
) {
  const dx = r * 0.866;
  const dy = r * 0.5;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + dx, cy - dy);
  ctx.lineTo(cx + dx, cy + dy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - dx, cy + dy);
  ctx.lineTo(cx - dx, cy - dy);
  ctx.closePath();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx - dx, cy - dy);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + dx, cy - dy);
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.restore();
}

/** Precision technical crosshair (+) marker. */
export function drawTechPlus(ctx: C, cx: number, cy: number, size: number, color = "#FF7D43", lineWidth = 1.6) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(cx - size, cy);
  ctx.lineTo(cx + size, cy);
  ctx.moveTo(cx, cy - size);
  ctx.lineTo(cx, cy + size);
  ctx.stroke();
  ctx.restore();
}

// ============================================================================
// GALLERY GRAFFITI — BOLD STREET COMIC & STICKER BOMB PRIMITIVES
// ============================================================================

/** Halftone pop-art dot cluster (for graffiti corners & comic punch). */
export function drawHalftoneCluster(
  ctx: C,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  spacing = 10,
) {
  ctx.save();
  ctx.fillStyle = color;
  const steps = Math.ceil(radius / spacing);
  for (let gx = -steps; gx <= steps; gx++) {
    for (let gy = -steps; gy <= steps; gy++) {
      const px = cx + gx * spacing;
      const py = cy + gy * spacing;
      const dist = Math.hypot(px - cx, py - cy);
      if (dist > radius) continue;
      const dotR = Math.max(0.8, (1 - dist / radius) * spacing * 0.34);
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Spiky comic explosion burst ("KAPOW!" / "BOOM!" starburst with die-cut sticker halo). */
export function drawComicBurst(
  ctx: C,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  opts: {
    spikes?: number;
    seed?: number;
    unit?: number;
    stickerBorder?: boolean;
    shadowOffset?: number;
    outline?: string;
  } = {},
) {
  const spikes = opts.spikes ?? 14;
  const u = opts.unit ?? 1;
  const rng = mulberry32(opts.seed ?? 505);
  const ink = opts.outline ?? "#121214";
  const lw = 4.2 * u;

  const pts: [number, number][] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const isOuter = i % 2 === 0;
    const jitter = isOuter ? 0.92 + rng() * 0.22 : 0.62 + rng() * 0.14;
    pts.push([cx + Math.cos(a) * rx * jitter, cy + Math.sin(a) * ry * jitter]);
  }

  const trace = (ox = 0, oy = 0) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x + ox, y + oy) : ctx.moveTo(x + ox, y + oy)));
    ctx.closePath();
  };

  ctx.save();
  ctx.lineJoin = "miter";
  if (opts.stickerBorder !== false) {
    trace(0, 0);
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = lw + 10 * u;
    ctx.stroke();
  }
  const sh = (opts.shadowOffset ?? 6) * u;
  if (sh > 0.5) {
    trace(sh * 0.7, sh);
    ctx.fillStyle = ink;
    ctx.fill();
  }
  trace(0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();
}

/** Bold comic lightning bolt (yellow / lime / coral electric accent). */
export function drawComicBolt(
  ctx: C,
  cx: number,
  cy: number,
  size: number,
  fill = "#FFD84D",
  angle = 0.25,
  stickerBorder = true,
) {
  const s = size;
  const pts: [number, number][] = [
    [-0.12, -0.58],
    [0.32, -0.58],
    [0.06, -0.06],
    [0.36, -0.06],
    [-0.24, 0.62],
    [-0.08, 0.08],
    [-0.38, 0.08],
  ];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
  ctx.closePath();
  ctx.lineJoin = "round";
  if (stickerBorder) {
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = Math.max(4, s * 0.24);
    ctx.stroke();
  }
  ctx.strokeStyle = "#121214";
  ctx.lineWidth = Math.max(2.5, s * 0.12);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Street graffiti 3-point crown perched on badges or characters. */
export function drawGraffitiCrown(ctx: C, cx: number, cy: number, size: number, color = "#FFD84D", tilt = -0.18) {
  const s = size;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-s * 0.52, s * 0.3);
  ctx.lineTo(-s * 0.62, -s * 0.25);
  ctx.lineTo(-s * 0.18, s * 0.05);
  ctx.lineTo(0, -s * 0.44);
  ctx.lineTo(s * 0.18, s * 0.05);
  ctx.lineTo(s * 0.62, -s * 0.25);
  ctx.lineTo(s * 0.52, s * 0.3);
  ctx.closePath();
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = Math.max(3, s * 0.22);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#121214";
  ctx.lineWidth = Math.max(2, s * 0.11);
  ctx.stroke();
  ctx.restore();
}

/** Expressive street paint splatter cluster (spray-can drips & dots). */
export function drawPaintSplatter(
  ctx: C,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  seed = 909,
) {
  const rng = mulberry32(seed);
  ctx.save();
  ctx.fillStyle = color;
  // Main irregular blob
  ctx.beginPath();
  const lobes = 9;
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const rad = radius * (0.42 + rng() * 0.42);
    const px = cx + Math.cos(a) * rad;
    const py = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.quadraticCurveTo(cx + Math.cos(a - 0.3) * radius * 0.35, cy + Math.sin(a - 0.3) * radius * 0.35, px, py);
  }
  ctx.closePath();
  ctx.fill();

  // Flying droplets
  for (let d = 0; d < 8; d++) {
    const a = rng() * Math.PI * 2;
    const dist = radius * (0.75 + rng() * 0.85);
    const dr = Math.max(1.5, radius * (0.06 + rng() * 0.12));
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, dr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Original Gallery Street Mascot: "Spray-G Kid" (涂鸦 G 仔)
 * A bold street-art cube character whose body is the 2x2 Gallery grid, wearing a
 * street bucket hat, expressive bold comic eyes, and holding a neon spray can!
 * Wrapped in a thick white die-cut sticker border so it pops wildly on dark UIs.
 */
export function drawGallerySprayMascot(
  ctx: C,
  cx: number,
  cy: number,
  size: number,
  opts: {
    coral?: string;
    rust?: string;
    neon?: string;
    mood?: DoodleMood;
    pose?: "tagger" | "skater" | "peek";
    lookX?: number;
    lookY?: number;
    phase?: number;
  } = {},
) {
  const s = size;
  const coral = opts.coral ?? "#FF7D43";
  const rust = opts.rust ?? "#BC452A";
  const neon = opts.neon ?? "#C8FF3D";
  const ink = "#121214";
  const lw = Math.max(2.4, s * 0.068);
  const pose = opts.pose ?? "tagger";
  const phase = opts.phase ?? 0;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (pose === "skater") {
    const bounce = Math.abs(Math.sin(phase * Math.PI * 2)) * s * 0.09;
    const tilt = Math.sin(phase * Math.PI * 2) * 0.09;
    ctx.translate(0, -bounce);
    ctx.rotate(tilt);

    // Spray trail droplets shooting behind the skater!
    drawPaintSplatter(ctx, -s * 0.68, -s * 0.1, s * 0.24, neon, 311);
    drawPaintSplatter(ctx, -s * 0.88, -s * 0.26, s * 0.16, coral, 419);

    // Die-cut white sticker halo behind whole character + board
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.roundRect(-s * 0.44, -s * 0.92, s * 0.88, s * 0.86, s * 0.2);
    ctx.roundRect(-s * 0.64, -s * 0.08, s * 1.28, s * 0.36, s * 0.16);
    ctx.fill();

    // Street skateboard deck (charcoal + neon grip stripe)
    ctx.beginPath();
    ctx.moveTo(-s * 0.56, s * 0.02);
    ctx.quadraticCurveTo(-s * 0.44, s * 0.12, -s * 0.34, s * 0.1);
    ctx.lineTo(s * 0.34, s * 0.1);
    ctx.quadraticCurveTo(s * 0.44, s * 0.12, s * 0.56, s * 0.02);
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 2.5;
    ctx.stroke();
    ctx.strokeStyle = neon;
    ctx.lineWidth = lw * 1.1;
    ctx.stroke();

    // Two bright coral street wheels
    for (const wx of [-s * 0.28, s * 0.28]) {
      ctx.beginPath();
      ctx.arc(wx, s * 0.2, s * 0.095, 0, Math.PI * 2);
      ctx.fillStyle = coral;
      ctx.fill();
      ctx.lineWidth = lw * 0.85;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }

    // Chunky sneakers planted on deck
    for (const sx of [-s * 0.18, s * 0.16]) {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.roundRect(sx - s * 0.12, -s * 0.12, s * 0.24, s * 0.18, s * 0.07);
      ctx.fill();
      ctx.fillStyle = coral;
      ctx.fillRect(sx - s * 0.09, s * 0.01, s * 0.18, s * 0.04);
    }

    // 2x2 Gallery cube torso!
    const bw = s * 0.62;
    const bh = s * 0.62;
    const bx = -bw / 2;
    const by = -s * 0.72;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, s * 0.14);
    ctx.fill();
    drawGalleryMiniGrid(ctx, bx + lw * 0.7, by + lw * 0.7, bw - lw * 1.4, coral, rust);
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, s * 0.14);
    ctx.stroke();

    // Cool street bucket hat tilted on top
    ctx.save();
    ctx.translate(0, by + s * 0.02);
    ctx.rotate(-0.1);
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.ellipse(0, 0, bw * 0.68, s * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-bw * 0.42, -s * 0.22, bw * 0.84, s * 0.24, [s * 0.1, s * 0.1, 2, 2]);
    ctx.fill();
    ctx.fillStyle = neon;
    ctx.fillRect(-bw * 0.4, -s * 0.06, bw * 0.8, s * 0.06);
    ctx.restore();

    // Confident comic eyes
    for (const ex of [-s * 0.12, s * 0.14]) {
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.ellipse(ex, by + bh * 0.48, s * 0.1, s * 0.11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = lw * 0.75;
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(ex + s * 0.035, by + bh * 0.48, s * 0.045, 0, Math.PI * 2);
      ctx.fill();
    }

    // Spray can held forward in right hand
    ctx.save();
    ctx.translate(bw * 0.56, by + bh * 0.45);
    ctx.rotate(0.28);
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.8;
    ctx.beginPath();
    ctx.roundRect(-s * 0.09, -s * 0.16, s * 0.18, s * 0.3, s * 0.04);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = neon;
    ctx.fillRect(-s * 0.08, -s * 0.05, s * 0.16, s * 0.12);
    ctx.fillStyle = coral;
    ctx.fillRect(-s * 0.04, -s * 0.22, s * 0.08, s * 0.06);
    ctx.restore();

    ctx.restore();
    return;
  }

  // "tagger" or "peek" pose — bold die-cut street sticker character
  const bw = s * 0.68;
  const bh = pose === "peek" ? s * 0.46 : s * 0.68;
  const bx = -bw / 2;
  const by = pose === "peek" ? -bh : -bh / 2;

  // White die-cut sticker halo + offset hard shadow
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.roundRect(bx + lw * 1.1, by + lw * 1.2, bw, bh, s * 0.16);
  ctx.fill();

  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = lw * 3.1;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, s * 0.16);
  ctx.stroke();

  // 2x2 Gallery cube body
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, s * 0.16);
  ctx.fill();
  drawGalleryMiniGrid(ctx, bx + lw * 0.8, by + lw * 0.8, Math.min(bw, bh) - lw * 1.6, coral, rust);
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, s * 0.16);
  ctx.stroke();

  // Street bucket hat + neon band on top
  ctx.save();
  ctx.translate(0, by + s * 0.02);
  ctx.rotate(-0.12);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = lw * 2.2;
  ctx.beginPath();
  ctx.ellipse(0, 0, bw * 0.68, s * 0.1, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.ellipse(0, 0, bw * 0.68, s * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(-bw * 0.42, -s * 0.24, bw * 0.84, s * 0.26, [s * 0.11, s * 0.11, 2, 2]);
  ctx.fill();
  ctx.fillStyle = neon;
  ctx.fillRect(-bw * 0.4, -s * 0.07, bw * 0.8, s * 0.065);
  ctx.restore();

  // Bold expressive comic eyes looking toward target
  const lx = Math.max(-1, Math.min(1, opts.lookX ?? -0.4)) * s * 0.038;
  const ly = Math.max(-1, Math.min(1, opts.lookY ?? 0.1)) * s * 0.032;
  const eyeY = by + bh * 0.48;
  for (const ex of [-bw * 0.2, bw * 0.2]) {
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, s * 0.12, s * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = lw * 0.85;
    ctx.strokeStyle = ink;
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(ex + lx, eyeY + ly, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(ex + lx - s * 0.018, eyeY + ly - s * 0.02, s * 0.02, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cheeky street grin / surprised mouth
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw * 0.85;
  if (opts.mood === "shocked" || opts.mood === "warning") {
    ctx.fillStyle = neon;
    ctx.beginPath();
    ctx.ellipse(0, by + bh * 0.78, s * 0.09, s * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(0, by + bh * 0.72, s * 0.14, 0.05, Math.PI - 0.05);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (pose === "tagger") {
    // Little gripping hands + tilted spray can tagging the air!
    ctx.save();
    ctx.translate(bw * 0.56, by + bh * 0.46);
    ctx.rotate(0.24);
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = lw * 2;
    ctx.beginPath();
    ctx.roundRect(-s * 0.1, -s * 0.18, s * 0.2, s * 0.34, s * 0.05);
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.85;
    ctx.stroke();
    ctx.fillStyle = neon;
    ctx.fillRect(-s * 0.09, -s * 0.06, s * 0.18, s * 0.14);
    ctx.fillStyle = coral;
    ctx.fillRect(-s * 0.045, -s * 0.25, s * 0.09, s * 0.07);
    ctx.restore();
  }

  ctx.restore();
}
