/**
 * Procedural high-craft textures and organic stroke helpers.
 *
 * Uses deterministic PRNG seeds so playback, scrubbing, and 4K GPU export
 * produce bit-identical frames with zero flicker and zero external asset load delay.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Draw an authentic dry-brush chisel-tip highlighter / paint marker swipe.
 * Builds layered bristle ribbons with jagged dry-ink ends and slight diagonal energy.
 * Scales seamlessly from 1080p to 4K with crisp bristle texture.
 */
export function drawMarkerSwipe(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  opts: {
    seed?: number;
    slant?: number;
    reveal?: number;
    alpha?: number;
    bristles?: number;
    roughEnds?: boolean;
  } = {},
) {
  const reveal = Math.max(0, Math.min(1, opts.reveal ?? 1));
  if (reveal <= 0.005 || w <= 1 || h <= 1) return;

  const rng = mulberry32(opts.seed ?? 1337);
  const slant = opts.slant ?? -0.025;
  const alpha = opts.alpha ?? 1;
  const bristles = opts.bristles ?? 14;
  const activeW = w * reveal;

  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(slant);
  ctx.translate(-w / 2, -h / 2);

  // Clip horizontally to reveal length with a slanted chisel edge
  if (reveal < 0.999) {
    ctx.beginPath();
    const skew = h * 0.22;
    ctx.moveTo(-h * 0.4, -h * 0.5);
    ctx.lineTo(activeW + skew, -h * 0.5);
    ctx.lineTo(activeW - skew, h * 1.5);
    ctx.lineTo(-h * 0.4, h * 1.5);
    ctx.closePath();
    ctx.clip();
  }

  // Core solid body polygon with organic uneven top/bottom & frayed ends
  const steps = Math.max(8, Math.min(28, Math.round(w / 26)));
  const topPts: [number, number][] = [];
  const botPts: [number, number][] = [];
  const leftSkew = h * 0.16;
  const rightSkew = -h * 0.14;
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const wobbleTop = (rng() - 0.5) * h * 0.14 + Math.sin(f * Math.PI * 2.5) * h * 0.04;
    const wobbleBot = (rng() - 0.5) * h * 0.14 - Math.cos(f * Math.PI * 2.1) * h * 0.04;
    topPts.push([f * w + leftSkew * (1 - f) + rightSkew * f, wobbleTop]);
    botPts.push([f * w - leftSkew * (1 - f) - rightSkew * f, h + wobbleBot]);
  }

  ctx.fillStyle = color;
  ctx.globalAlpha = alpha * 0.94;
  ctx.beginPath();
  ctx.moveTo(topPts[0][0], topPts[0][1]);
  for (let i = 1; i < topPts.length; i++) ctx.lineTo(topPts[i][0], topPts[i][1]);
  // Right frayed dry-brush tail notches
  if (opts.roughEnds !== false) {
    const teeth = 5;
    for (let t = 1; t < teeth; t++) {
      const f = t / teeth;
      const jut = (rng() - 0.35) * h * 0.42;
      ctx.lineTo(w + rightSkew * (1 - 2 * f) + jut, f * h);
    }
  }
  for (let i = botPts.length - 1; i >= 0; i--) ctx.lineTo(botPts[i][0], botPts[i][1]);
  if (opts.roughEnds !== false) {
    const teeth = 5;
    for (let t = teeth - 1; t >= 1; t--) {
      const f = t / teeth;
      const jut = (rng() - 0.65) * h * 0.42;
      ctx.lineTo(leftSkew * (1 - 2 * f) + jut, f * h);
    }
  }
  ctx.closePath();
  ctx.fill();

  // Layered dry-brush bristle streaks extending slightly past the ends
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  for (let b = 0; b < bristles; b++) {
    const fy = (b + 0.3 + rng() * 0.4) / bristles;
    const y0 = fy * h + (rng() - 0.5) * h * 0.18;
    const y1 = y0 + (rng() - 0.5) * h * 0.1;
    const extL = (rng() - 0.25) * h * 0.52;
    const extR = (rng() - 0.25) * h * 0.58;
    const thickness = Math.max(1.2, (0.045 + rng() * 0.085) * h);
    ctx.globalAlpha = alpha * (0.42 + rng() * 0.52);
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(-extL, y0);
    ctx.quadraticCurveTo(w * (0.35 + rng() * 0.3), (y0 + y1) / 2 + (rng() - 0.5) * h * 0.08, w + extR, y1);
    ctx.stroke();
  }

  // Subtle dry-ink speckles near edges for tactile marker feel
  for (let d = 0; d < 10; d++) {
    const side = d % 2 === 0 ? -rng() * h * 0.35 : w + rng() * h * 0.38;
    const dy = rng() * h;
    const r = Math.max(1, rng() * h * 0.045);
    ctx.globalAlpha = alpha * (0.35 + rng() * 0.45);
    ctx.beginPath();
    ctx.arc(side, dy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Draw subtle tactile newsprint / zine paper grain over an existing card rect.
 * Uses deterministic micro-dots so editorial cards feel printed rather than flat digital fills.
 */
export function drawPaperGrain(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { seed?: number; dark?: boolean; density?: number } = {},
) {
  const rng = mulberry32(opts.seed ?? 9012);
  const count = Math.min(180, Math.max(24, Math.round(((w * h) / 2600) * (opts.density ?? 1))));
  ctx.save();
  for (let i = 0; i < count; i++) {
    const px = x + rng() * w;
    const py = y + rng() * h;
    const r = 0.6 + rng() * 1.3;
    ctx.fillStyle = opts.dark
      ? rng() > 0.5
        ? "rgba(255,252,240,0.065)"
        : "rgba(0,0,0,0.16)"
      : rng() > 0.5
        ? "rgba(24,27,29,0.065)"
        : "rgba(255,255,255,0.22)";
    ctx.fillRect(px, py, r, r);
  }
  ctx.restore();
}

/**
 * Hand-drawn wobbly rounded rectangle / sticker cloud with thick white sticker die-cut
 * border, bold black ink outline, and crisp offset comic drop shadow.
 */
export function drawDoodleBubble(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  opts: {
    seed?: number;
    unit?: number;
    cloud?: boolean;
    stickerBorder?: boolean;
    shadowOffset?: number;
    radius?: number;
    outlineColor?: string;
    outlineWidth?: number;
  } = {},
) {
  const u = opts.unit ?? 1;
  const outline = opts.outlineColor ?? "#141418";
  const lineW = (opts.outlineWidth ?? 4.2) * u;
  const shadow = (opts.shadowOffset ?? 6) * u;
  const rng = mulberry32(opts.seed ?? 4242);

  const buildPath = (ox = 0, oy = 0) => {
    ctx.beginPath();
    if (opts.cloud) {
      // Friendly hand-drawn bumpy cloud pill (8–12 organic lobes around perimeter)
      const cx = x + w / 2 + ox;
      const cy = y + h / 2 + oy;
      const rx = w / 2;
      const ry = h / 2;
      const lobes = Math.max(8, Math.min(14, Math.round((w + h) / (58 * u))));
      const pts: [number, number][] = [];
      for (let i = 0; i < lobes; i++) {
        const a = (i / lobes) * Math.PI * 2;
        const amp = 1 + (rng() - 0.45) * 0.06;
        pts.push([cx + Math.cos(a) * rx * amp, cy + Math.sin(a) * ry * amp]);
      }
      for (let i = 0; i < lobes; i++) {
        const p0 = pts[i];
        const p1 = pts[(i + 1) % lobes];
        const midX = (p0[0] + p1[0]) / 2;
        const midY = (p0[1] + p1[1]) / 2;
        const nx = midX - cx;
        const ny = midY - cy;
        const dist = Math.hypot(nx, ny) || 1;
        const bulge = Math.min(rx, ry) * (0.14 + (i % 2) * 0.04);
        const ctrlX = midX + (nx / dist) * bulge;
        const ctrlY = midY + (ny / dist) * bulge;
        if (i === 0) ctx.moveTo(p0[0], p0[1]);
        ctx.quadraticCurveTo(ctrlX, ctrlY, p1[0], p1[1]);
      }
      ctx.closePath();
    } else {
      const r = Math.min(opts.radius ?? 22 * u, w / 2, h / 2);
      // Slight hand-drawn organic corners
      const j = () => (rng() - 0.5) * 2.2 * u;
      ctx.moveTo(x + r + ox + j(), y + oy + j());
      ctx.lineTo(x + w - r + ox + j(), y + oy + j());
      ctx.quadraticCurveTo(x + w + ox + j(), y + oy + j(), x + w + ox + j(), y + r + oy + j());
      ctx.lineTo(x + w + ox + j(), y + h - r + oy + j());
      ctx.quadraticCurveTo(x + w + ox + j(), y + h + oy + j(), x + w - r + ox + j(), y + h + oy + j());
      ctx.lineTo(x + r + ox + j(), y + h + oy + j());
      ctx.quadraticCurveTo(x + ox + j(), y + h + oy + j(), x + ox + j(), y + h - r + oy + j());
      ctx.lineTo(x + ox + j(), y + r + oy + j());
      ctx.quadraticCurveTo(x + ox + j(), y + oy + j(), x + r + ox + j(), y + oy + j());
      ctx.closePath();
    }
  };

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // 1. Thick white die-cut sticker halo so doodle art pops crisply on any dark/busy UI
  if (opts.stickerBorder !== false) {
    buildPath(0, 0);
    ctx.strokeStyle = "#fffdf6";
    ctx.lineWidth = lineW + 10 * u;
    ctx.stroke();
  }

  // 2. Hard comic offset shadow
  if (shadow > 0.5) {
    buildPath(shadow * 0.65, shadow);
    ctx.fillStyle = outline;
    ctx.fill();
  }

  // 3. Juicy flat fill + bold ink outline
  buildPath(0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = lineW;
  ctx.stroke();
  ctx.restore();
}

/** Hand-drawn double-loop highlighter/crayon circle around a UI target. */
export function drawHandDrawnCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  opts: { unit?: number; reveal?: number; seed?: number; lineWidth?: number; glow?: boolean } = {},
) {
  const reveal = Math.max(0, Math.min(1, opts.reveal ?? 1));
  if (reveal <= 0.01) return;
  const u = opts.unit ?? 1;
  const rng = mulberry32(opts.seed ?? 7711);
  const lw = (opts.lineWidth ?? 5.5) * u;
  const totalAngle = Math.PI * 2 * 1.42 * reveal;
  const steps = Math.max(12, Math.round(48 * reveal));

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Contrast dark halo so bright strokes remain razor-sharp on light UIs too
  const trace = () => {
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const f = i / Math.max(1, steps);
      const a = -Math.PI * 0.65 + totalAngle * f;
      const spiral = 1 + (f - 0.5) * 0.12;
      const wobble = 1 + Math.sin(a * 3.1 + 0.7) * 0.04 + (rng() - 0.5) * 0.02;
      const px = cx + Math.cos(a) * rx * spiral * wobble;
      const py = cy + Math.sin(a) * ry * spiral * wobble;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  };

  if (opts.glow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 10 * u;
  }
  trace();
  ctx.strokeStyle = "rgba(12,14,18,0.85)";
  ctx.lineWidth = lw + 4 * u;
  ctx.stroke();

  ctx.shadowBlur = 0;
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
  ctx.restore();
}
