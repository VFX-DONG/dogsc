/**
 * Four Flagship Style Universes for DogSC:
 *   1. acid   — 街头酸性 (Acid Street: Stark B&W + Electric Acid Lime, barcodes, chevrons, checkerboards)
 *   2. doodle — 涂鸦小剧场 (Doodle Pop: Bold ink outlines, dopamine colors, expressive faces, skateboard mascot)
 *   3. zine   — 潮漫手册 (Retro Zine: Charcoal + Vintage Pine + Newsprint cream + Vermilion stamps)
 *   4. marker — 荧光马克笔 (Neon Marker: Dry-brush chisel-tip highlighter strokes + Swiss grotesque bold)
 *
 * Every pack implements the same 6 slots (title, chapterCard, chapterBar, subtitle, callout, keystroke)
 * with 3-beat staggered choreography, crisp 4K vector+procedural rendering, and 1:1 preview/export parity.
 */

import { parseSubtitleHighlight } from "./subtitleHighlight";

const PACK_FONT_FALLBACK = '"Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
const fontStack = (family: string) => `"${family.replace(/"/g, "")}", ${PACK_FONT_FALLBACK}`;
import {
  drawDoodleBubble,
  drawHandDrawnCircle,
  drawMarkerSwipe,
  drawPaperGrain,
  hashString,
} from "./textures";
import {
  chamferRectPath,
  drawBarcode,
  drawCheckerboard,
  drawChevrons,
  drawCrosshairBadge,
  drawDogSilhouette,
  drawDoodleFace,
  drawDoodleMascot,
  drawFinishFlag,
  drawImpactTicks,
  drawMarkerArrow,
  drawMarkerStar,
  drawSparkle,
  drawSlashBar,
  drawStarRibbon,
  drawWireframeGlobe,
  drawZineStamp,
} from "./primitives";
import {
  drawComicBolt,
  drawGalleryMark,
  drawGalleryMiniGrid,
  drawGraffitiCrown,
  drawIsometricCube,
  drawSteppedGridCluster,
  drawTechPlus,
} from "./galleryPrimitives";
import { drawDoodleSticker } from "./doodleStickers";
import type {
  BuiltinPackId,
  CustomPackSpec,
  PackPalette,
  PackRenderCalloutArgs,
  PackRenderChapterBarArgs,
  PackRenderKeystrokeArgs,
  PackRenderSubtitleArgs,
  PackRenderTitleArgs,
  PackSubtitleLayout,
  StylePack,
} from "./types";

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));

// The backdrop has no active chapter state. A live plan can reuse it for
// each chapter, while standalone thumbnails draw directly.
function chapterBackdrop(pass: PackRenderChapterBarArgs["pass"], paint: () => void) {
  if (pass?.backdrop) pass.backdrop(paint);
  else paint();
}

// The same physical rail defines direct paint, GPU reveals and moving sprites.
function chapterRail(left: number, width: number, total: number, time: number,
  pass: PackRenderChapterBarArgs["pass"]) {
  const fraction = (at: number) => total > 0 ? clamp(at / total) : 0;
  const x = (at: number) => left + width * fraction(at);
  if (pass) pass.edge = [x(pass.start), x(pass.end)];
  const fill = pass ? Number(pass.filled) : fraction(time);
  return { fill, cursor: left + width * fill };
}

// Reveal individual slashes continuously, including a partially covered slash.
// Drawing one full pattern per side also keeps translucent backgrounds intact.
function revealSlashes(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
  color: string, bgColor: string, count: number, cursor: number) {
  const edge = clamp(cursor - x, 0, w);
  const paint = (offset: number, span: number, ink: string) => {
    if (span <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + offset, y, span, h);
    ctx.clip();
    drawSlashBar(ctx, x, y, w, h, ink, { count });
    ctx.restore();
  };
  paint(0, edge, color);
  paint(edge, w - edge, bgColor);
}
/** Staggered sub-beat progress helper: ramps 0->1 between [start, end] with snappy ease-out. */
function beat(t: number, start: number, end: number, overshoot = false): number {
  const f = clamp((t - start) / Math.max(0.001, end - start));
  if (overshoot) {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(f - 1, 3) + c1 * Math.pow(f - 1, 2);
  }
  return 1 - Math.pow(1 - f, 3);
}

function splitKeyChips(label: string): string[] {
  return label
    .split(/\s*\+\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function inkOn(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#101216";
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.42 ? "#101216" : "#FFFDF6";
}

function wrapPlain(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const token of para.match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+|\s+/g) || [""]) {
      if (ctx.measureText(line + token).width <= maxWidth) {
        line += token;
      } else {
        if (line.trim()) lines.push(line.trimEnd());
        line = token.trimStart();
      }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

// ============================================================================
// 1. ACID STREET (街头酸性)
// ============================================================================
const ACID_PALETTE: PackPalette = {
  accent: "#D4FF00",
  secondary: "#FFFFFF",
  surface: "#0B0D10",
  ink: "#FFFFFF",
  accentInk: "#0B0D10",
  muted: "#3A3F47",
};

function makeAcidPack(palette: PackPalette = ACID_PALETTE, font = "Smiley Sans"): StylePack {
  const fMain = fontStack(font);
  const fSans = fontStack("Source Han Sans SC");
  const fMono = '"Consolas","JetBrains Mono",monospace';

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(54 * u, fontSize * u * 2.55);
    const marginY = 18 * u;
    const padX = Math.max(24 * u, width * 0.024);
    return {
      left: padX,
      top: position === "top" ? marginY : height - marginY - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.42, 420 * u);
    const h = 190 * u;
    const mx = 42 * (height / 1080);
    const my = 96 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "acid",
    name: "街头酸性",
    shortName: "街头",
    tagline: "黑白高反差 · 切角工业 · 条码斜杠",
    font,
    swatches: [
      { id: "lime", label: "电光绿", color: "#D4FF00" },
      { id: "pink", label: "赛博粉", color: "#FF3D9A" },
      { id: "orange", label: "警示橙", color: "#FF6B00" },
      { id: "cyan", label: "冰电青", color: "#00F0FF" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, subtitle, accent }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.16, 0.78);
      const b3 = beat(enter, 0.34, 1.0, true);
      const hero = variant === "hero";
      const titleSize = (hero ? 94 : 64) * u;
      const badgeText = (badge || (isChapter ? "01" : "NEW")).replace(/^#/, "").trim();
      const headline = title.trim() || "效率翻倍技巧";
      const sub = subtitle.trim() || (isChapter ? "STREET // CHAPTER" : "ACID GRAPHIC");

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `800 ${titleSize}px ${fMain}`;
      const titleW = ctx.measureText(headline).width;
      const padX = (hero ? 42 : 30) * u;
      const cardW = Math.min(width * (hero ? 0.84 : 0.56), Math.max((hero ? 560 : 390) * u, titleW + padX * 2 + 120 * u));
      const cardH = (hero ? 248 : 182) * u;
      const cx = hero ? (width - cardW) / 2 : 38 * u;
      const cy = hero ? (height - cardH) / 2 : 38 * u;

      const slideX = (1 - b1) * -46 * u;
      ctx.translate(cx + slideX, cy);

      // Thick white outer die-cut chamfer frame + hard offset shadow
      chamferRectPath(ctx, 8 * u, 10 * u, cardW, cardH, 24 * u);
      ctx.fillStyle = "rgba(0,0,0,0.68)";
      ctx.fill();

      chamferRectPath(ctx, 0, 0, cardW, cardH, 22 * u);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.strokeStyle = "#0B0D10";
      ctx.lineWidth = 4 * u;
      ctx.stroke();

      // Inner dark industrial border frame
      chamferRectPath(ctx, 9 * u, 9 * u, cardW - 18 * u, cardH - 18 * u, 16 * u);
      ctx.strokeStyle = "#0B0D10";
      ctx.lineWidth = 3 * u;
      ctx.stroke();

      // Top row: [ 03 ] bracket index + barcode + diagonal speed bars
      const topY = 20 * u;
      ctx.font = `900 ${Math.round((hero ? 44 : 34) * u)}px ${fMain}`;
      ctx.fillStyle = "#0B0D10";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      const idxLabel = `[ ${badgeText} ]`;
      ctx.fillText(idxLabel, 24 * u, topY);
      const idxW = ctx.measureText(idxLabel).width;

      const barX = 24 * u + idxW + 16 * u;
      const slashW = 92 * u;
      const codeW = Math.max(46 * u, cardW - barX - slashW - 36 * u);
      if (codeW > 36 * u) {
        drawBarcode(ctx, barX, topY + 3 * u, codeW, (hero ? 36 : 28) * u, "#0B0D10", hashString(headline));
      }
      drawSlashBar(ctx, cardW - slashW - 22 * u, topY + 3 * u, slashW, (hero ? 34 : 26) * u, "#0B0D10", {
        count: 6,
        fillRatio: b3,
        bgColor: "rgba(11,13,16,0.12)",
      });

      // Main headline with animated clip wipe
      ctx.save();
      ctx.beginPath();
      ctx.rect(20 * u, topY + 36 * u, (cardW - 40 * u) * b2, titleSize * 1.45);
      ctx.clip();
      ctx.font = `900 ${titleSize}px ${fMain}`;
      ctx.fillStyle = "#0B0D10";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, 24 * u, cardH * 0.56);
      ctx.restore();

      // Accent neon highlight bar & mini wireframe globe on the right
      const globeR = (hero ? 24 : 18) * u;
      drawWireframeGlobe(ctx, cardW - 48 * u, cardH * 0.56, globeR * 1.25, globeR * 0.78, "#0B0D10", 1.8 * u);

      // Bottom jet-black street strip with accent speed slashes + subtitle
      const stripH = (hero ? 34 : 28) * u;
      const stripY = cardH - stripH - 12 * u;
      ctx.fillStyle = "#0B0D10";
      ctx.fillRect(14 * u, stripY, cardW - 28 * u, stripH);

      ctx.fillStyle = acc;
      ctx.fillRect(14 * u, stripY, 8 * u, stripH);

      ctx.font = `800 ${Math.round((hero ? 16 : 13) * u)}px ${fMono}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(sub.toUpperCase(), 30 * u, stripY + stripH / 2);

      drawSlashBar(ctx, cardW - 118 * u, stripY + 6 * u, 92 * u, stripH - 12 * u, acc, {
        count: 7,
        fillRatio: b3,
      });
      ctx.restore();
      return { left: cx, top: cy, width: cardW, height: cardH };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const acc = accent || palette.accent;
      const box = measureChapterBar(width, height, position, fontSize);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      const sideW = 74 * u;
      const rightW = 68 * u;
      chapterBackdrop(pass, () => {
        // Sleek solid black bar with crisp white industrial frame
        ctx.fillStyle = "rgba(10, 12, 16, 0.94)";
        ctx.fillRect(box.left, box.top, box.width, box.height);
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 2.4 * u;
        ctx.strokeRect(box.left, box.top, box.width, box.height);

        // Left emblem: wireframe globe
        drawWireframeGlobe(ctx, box.left + sideW * 0.48, box.top + box.height / 2, 24 * u, 14 * u, "#FFFFFF", 1.4 * u);
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.fillRect(box.left + sideW, box.top + 8 * u, 1.5 * u, box.height - 16 * u);

        // Right emblem: speed slashes
        drawSlashBar(ctx, box.left + box.width - rightW + 10 * u, box.top + 14 * u, rightW - 20 * u, box.height - 28 * u, "#FFFFFF", {
          count: 5,
        });
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        ctx.fillRect(box.left + box.width - rightW, box.top + 8 * u, 1.5 * u, box.height - 16 * u);
      });

      const innerX = box.left + sideW + 12 * u;
      const innerW = Math.max(80 * u, box.width - sideW - rightW - 24 * u);
      const cy = box.top + box.height / 2;
      const rail = chapterRail(innerX, innerW, totalDuration, time, pass);

      if (!chapters.length) {
        // Pure progress bar mode when no bookmarks exist yet
        revealSlashes(ctx, innerX, box.top + 13 * u, innerW, box.height - 26 * u, acc,
          "rgba(255,255,255,0.14)", Math.max(16, Math.round(innerW / (22 * u))), rail.cursor);
        const paint = (c: CanvasRenderingContext2D, x: number) => {
          c.save();
          c.globalAlpha = clamp(opacity);
          c.fillStyle = acc;
          c.fillRect(x - 16 * u, box.top + 9 * u, 32 * u, box.height - 18 * u);
          drawChevrons(c, x - 10 * u, cy, 2, 16 * u, "#0B0D10");
          c.restore();
        };
        if (pass) pass.head = { x: pass.edge!, paint };
        else paint(ctx, rail.cursor);
      } else {
        const segGap = 12 * u;
        const activeIdx = Math.max(
          0,
          chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)),
        );
        const fs = Math.max(14 * u, fontSize * u * 0.96);

        chapters.forEach((ch, idx) => {
          const sx = innerX + (ch.start / Math.max(0.001, totalDuration)) * innerW;
          const ex = innerX + (ch.end / Math.max(0.001, totalDuration)) * innerW;
          const sw = ex - sx - (idx < chapters.length - 1 ? Math.min(segGap, (ex - sx) / 4) : 0);
          const isCurrent = idx === activeIdx;
          const isPlayed = idx < activeIdx;

          if (idx > 0) {
            ctx.fillStyle = "rgba(255,255,255,0.34)";
            ctx.fillRect(sx, box.top + 12 * u, Math.min(1.5 * u, sw), box.height - 24 * u);
          }

          let cursorX = sx + (idx > 0 ? 4 * u : 0);
          if (isCurrent && sw > 46 * u) {
            // Acid lime ">>" active badge
            const badgeSize = Math.min(34 * u, box.height - 16 * u);
            ctx.fillStyle = acc;
            ctx.fillRect(cursorX, cy - badgeSize / 2, badgeSize * 1.08, badgeSize);
            drawChevrons(ctx, cursorX + 5 * u, cy, 2, badgeSize * 0.56, "#0B0D10");
            cursorX += badgeSize * 1.08 + 10 * u;
          }

          const num = String(ch.index + 1).padStart(2, "0");
          const labelText = `${num} ${ch.title}`;
          ctx.font = `800 ${fs}px ${fSans}`;
          ctx.fillStyle = isCurrent ? acc : isPlayed ? "#FFFFFF" : "rgba(255,255,255,0.68)";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          const maxLabelW = Math.min(sw * 0.65, sw - (cursorX - sx) - 8 * u);
          if (maxLabelW > 20 * u) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(cursorX, box.top, maxLabelW, box.height);
            ctx.clip();
            ctx.fillText(labelText, cursorX, cy + 1 * u);
            ctx.restore();
            const measured = Math.min(maxLabelW, ctx.measureText(labelText).width);
            cursorX += measured + 12 * u;
          }

          // Remaining segment width filled with slanted industrial slashes
          const remW = sx + sw - cursorX;
          if (remW > 26 * u) {
            revealSlashes(ctx, cursorX, cy - 9 * u, remW, 18 * u, isCurrent ? acc : "#FFFFFF",
              "rgba(255,255,255,0.16)", Math.max(3, Math.round(remW / (16 * u))), rail.cursor);
          }
        });
        // Keep progress visible while the edge crosses labels and narrow chapters.
        ctx.fillStyle = acc;
        ctx.fillRect(innerX, box.top + box.height - 5 * u, innerW * rail.fill, 3 * u);
      }
      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const acc = accent || palette.accent;
      const fs = size * u;
      const padX = 24 * u;
      const padY = 12 * u;
      const slashW = 46 * u;
      const parsed = parseSubtitleHighlight(text);
      ctx.font = `800 ${fs}px ${fMain}`;

      const maxLineW = Math.max(fs * 3, maxWidth * width - padX * 2 - slashW * 2);
      const lines = parsed.hasHighlight ? [parsed.plain] : wrapPlain(ctx, parsed.plain, maxLineW);
      const lineH = fs * Math.max(1.18, lineHeight);
      const hiPad = parsed.hasHighlight ? 24 * u : 0;
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + hiPad;
      const boxW = textW + padX * 2 + slashW * 2;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        const skew = 12 * u;
        // Bold slanted black bar
        ctx.fillStyle = "rgba(9, 11, 14, 0.94)";
        ctx.beginPath();
        ctx.moveTo(box.left + skew, box.top);
        ctx.lineTo(box.left + box.width, box.top);
        ctx.lineTo(box.left + box.width - skew, box.top + box.height);
        ctx.lineTo(box.left, box.top + box.height);
        ctx.closePath();
        ctx.fill();

        // Left & right slanted speed slashes
        drawSlashBar(ctx, box.left + 12 * u, box.top + 10 * u, slashW - 8 * u, box.height - 20 * u, "#FFFFFF", { count: 4 });
        drawSlashBar(ctx, box.left + box.width - slashW - 4 * u, box.top + 10 * u, slashW - 8 * u, box.height - 20 * u, "#FFFFFF", { count: 4 });

        ctx.font = `800 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((sum, seg) => sum + ctx.measureText(seg.text).width + (seg.highlighted ? 24 * u : 0), 0);
          let curX = box.left + (box.width - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              const bw = w + 22 * u;
              const bh = fs * 1.18;
              const by = cy - bh / 2;
              ctx.fillStyle = acc;
              ctx.beginPath();
              ctx.moveTo(curX + 7 * u, by);
              ctx.lineTo(curX + bw + 4 * u, by);
              ctx.lineTo(curX + bw - 3 * u, by + bh);
              ctx.lineTo(curX, by + bh);
              ctx.closePath();
              ctx.fill();
              ctx.fillStyle = inkOn(acc);
              ctx.fillText(seg.text, curX + 11 * u, cy + 1 * u);
              curX += bw + 4 * u;
            } else {
              ctx.fillStyle = "#FFFFFF";
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + slashW + padX
              : align === "right"
                ? box.left + box.width - slashW - padX
                : box.left + box.width / 2;
          ctx.fillStyle = "#FFFFFF";
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent, keys }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.2, 0.9, true);
      const copy = text.trim() || "一键对齐网格";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Neon target reticle box around UI control + stacked acid chevrons
        const boxS = 54 * u * (0.7 + 0.3 * b2);
        ctx.save();
        ctx.strokeStyle = "#0B0D10";
        ctx.lineWidth = 7 * u;
        ctx.strokeRect(tx - boxS / 2, ty - boxS / 2, boxS, boxS);
        ctx.strokeStyle = acc;
        ctx.lineWidth = 3.5 * u;
        ctx.strokeRect(tx - boxS / 2, ty - boxS / 2, boxS, boxS);
        // Chevrons pointing horizontally/towards target
        const dir = tx >= bx ? 1 : -1;
        const chevX = tx - dir * (boxS * 0.72 + 52 * u);
        ctx.save();
        ctx.translate(chevX, ty);
        if (dir < 0) ctx.scale(-1, 1);
        drawChevrons(ctx, -20 * u, 0, 3, 28 * u * b1, acc, "#0B0D10");
        ctx.restore();
        ctx.restore();
      }

      // Industrial tag card at (bx, by)
      const fs = 34 * u;
      ctx.font = `900 ${fs}px ${fMain}`;
      const lines = wrapPlain(ctx, copy, 380 * u);
      const textW = Math.max(96 * u, ...lines.map((l) => ctx.measureText(l).width));
      const checkerW = mode === "step" ? 54 * u : 42 * u;
      const cardW = textW + 40 * u + checkerW;
      const cardH = Math.max(66 * u, lines.length * fs * 1.24 + 26 * u);

      ctx.save();
      ctx.translate(bx, by);
      const sc = 0.88 + 0.12 * b2;
      ctx.scale(sc, sc);
      const x0 = -cardW / 2;
      const y0 = -cardH / 2;

      // White die-cut border + black core
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(x0 - 5 * u, y0 - 5 * u, cardW + 10 * u, cardH + 10 * u);
      ctx.fillStyle = "#0B0D10";
      ctx.fillRect(x0, y0, cardW, cardH);

      // Top mini acid slash tab
      drawSlashBar(ctx, x0 + 10 * u, y0 - 12 * u, 68 * u, 11 * u, acc, { count: 5 });

      if (mode === "step") {
        // Bold acid square step badge on the left
        ctx.fillStyle = acc;
        ctx.fillRect(x0, y0, checkerW, cardH);
        ctx.font = `900 ${32 * u}px ${fMain}`;
        ctx.fillStyle = inkOn(acc);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(badgeNumber).padStart(2, "0"), x0 + checkerW / 2, 1 * u);
      } else {
        // Streetwear checkerboard strip on the right
        drawCheckerboard(ctx, x0 + cardW - checkerW, y0, checkerW, cardH, 3, 4, "#FFFFFF", "#0B0D10");
      }

      if (keys?.length) {
        // Static shortcut badge layout inside card
        ctx.font = `800 ${28 * u}px ${fSans}`;
        ctx.fillStyle = "#FFFFFF";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(keys.join(" / "), -checkerW / 2, 1 * u);
      } else {
        ctx.font = `900 ${fs}px ${fMain}`;
        ctx.fillStyle = "#FFFFFF";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const txOff = mode === "step" ? x0 + checkerW + 18 * u : x0 + 18 * u;
        const lh = fs * 1.24;
        lines.forEach((line, i) => {
          ctx.fillText(line, txOff, y0 + (cardH - lines.length * lh) / 2 + lh * (i + 0.5));
        });
      }
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: cardW + 12 * u, height: cardH + 22 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, accent, items }) {
      if (!items.length) return;
      const acc = accent || palette.accent;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const chips = splitKeyChips(latest.label);

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.18), 0, 1, true);
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      ctx.translate(cx, cy);
      ctx.scale(0.92 + 0.08 * pop, 0.92 + 0.08 * pop);

      // Compute dynamic width based on chips
      ctx.font = `900 ${34 * u}px ${fSans}`;
      const chipWidths = chips.map((c) => Math.max(58 * u, ctx.measureText(c).width + 36 * u));
      const slashGap = 32 * u;
      const totalChipsW = chipWidths.reduce((s, w) => s + w, 0) + Math.max(0, chips.length - 1) * slashGap;
      const cardW = Math.max(250 * u, totalChipsW + 52 * u);
      const cardH = 148 * u;
      const x0 = -cardW / 2;
      const y0 = -cardH / 2;

      // White die-cut chamfer frame + dark core
      chamferRectPath(ctx, x0 - 4 * u, y0 - 4 * u, cardW + 8 * u, cardH + 8 * u, 20 * u);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      chamferRectPath(ctx, x0, y0, cardW, cardH, 18 * u);
      ctx.fillStyle = "#0B0D10";
      ctx.fill();

      // Top header: white KEYSTROKE pill + acid lime speed slashes
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(x0 + 14 * u, y0 + 12 * u, 118 * u, 22 * u);
      ctx.font = `900 ${13 * u}px ${fMono}`;
      ctx.fillStyle = "#0B0D10";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("KEYSTROKE", x0 + 73 * u, y0 + 23 * u);
      drawSlashBar(ctx, x0 + 142 * u, y0 + 14 * u, cardW - 158 * u, 18 * u, acc, { count: 6 });

      // Keycaps row with bold diagonal "/" separators
      let curX = -totalChipsW / 2;
      const keyY = y0 + 50 * u;
      const keyH = 60 * u;
      chips.forEach((chip, i) => {
        const cw = chipWidths[i];
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.roundRect(curX, keyY, cw, keyH, 12 * u);
        ctx.fill();
        ctx.strokeStyle = "#0B0D10";
        ctx.lineWidth = 3 * u;
        ctx.stroke();
        ctx.font = `900 ${32 * u}px ${fSans}`;
        ctx.fillStyle = "#0B0D10";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(chip, curX + cw / 2, keyY + keyH / 2 + 1 * u);
        curX += cw;
        if (i < chips.length - 1) {
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 4 * u;
          ctx.beginPath();
          ctx.moveTo(curX + slashGap * 0.65, keyY + 8 * u);
          ctx.lineTo(curX + slashGap * 0.35, keyY + keyH - 8 * u);
          ctx.stroke();
          curX += slashGap;
        }
      });

      // Bottom decorative chevrons
      drawChevrons(ctx, x0 + cardW - 96 * u, y0 + cardH - 18 * u, 5, 14 * u, "#FFFFFF");
      ctx.font = `700 ${11 * u}px ${fMono}`;
      ctx.fillStyle = "rgba(255,255,255,0.68)";
      ctx.textAlign = "left";
      ctx.fillText("ACTION // INPUT", x0 + 16 * u, y0 + cardH - 17 * u);
      ctx.restore();
    },

    measureKeystroke,
  };
}

// ============================================================================
// 2. DOODLE POP (涂鸦小剧场)
// ============================================================================
const DOODLE_PALETTE: PackPalette = {
  accent: "#FFD84D",
  secondary: "#FF6B63",
  surface: "#FFFDF6",
  ink: "#141418",
  accentInk: "#141418",
  muted: "#4CC4FF",
};

const DOODLE_CHIP_COLORS = ["#FF6B63", "#4CC4FF", "#FFD84D", "#C084FC", "#5AE082"];

function makeDoodlePack(palette: PackPalette = DOODLE_PALETTE, font = "DogSCPuHui"): StylePack {
  const fMain = fontStack(font);

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(122 * u, fontSize * u * 5.2);
    const padX = Math.max(36 * u, width * 0.045);
    return {
      left: padX,
      top: position === "top" ? 12 * u : height - 16 * u - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.42, 380 * u);
    const h = 160 * u;
    const mx = 48 * (height / 1080);
    const my = 128 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "doodle",
    name: "涂鸦小剧场",
    shortName: "涂鸦",
    tagline: "粗黑手绘 · 活表情小人 · 滑板进度条",
    font,
    swatches: [
      { id: "butter", label: "奶油黄", color: "#FFD84D" },
      { id: "coral", label: "珊瑚红", color: "#FF6B63" },
      { id: "mint", label: "薄荷绿", color: "#5AE082" },
      { id: "sky", label: "晴天蓝", color: "#4CC4FF" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, accent, mood }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.6, true);
      const b2 = beat(enter, 0.18, 0.85, true);
      const b3 = beat(enter, 0.32, 1.0, true);
      const hero = variant === "hero";
      const fs = (hero ? 86 : 62) * u;
      const num = (badge || (isChapter ? "01" : "")).trim();
      const headline = `${num ? num + " " : ""}${title.trim() || "避坑指南！"}`;

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `900 ${fs}px ${fMain}`;
      const textW = ctx.measureText(headline).width;
      const cardW = Math.min(width * (hero ? 0.8 : 0.56), Math.max((hero ? 480 : 350) * u, textW + 104 * u));
      const cardH = (hero ? 190 : 138) * u;
      const cx = hero ? width / 2 : 52 * u + cardW / 2;
      const cy = hero ? height / 2 : 66 * u + cardH / 2;

      ctx.translate(cx, cy);
      ctx.rotate(-0.025);
      const sc = 0.72 + 0.28 * b1;
      ctx.scale(sc, sc);

      // Peeking blue doodle mascot perched on the top rim
      ctx.save();
      ctx.translate(cardW * 0.12, -cardH / 2 + (1 - b3) * 32 * u);
      drawDoodleMascot(ctx, 0, 0, (hero ? 116 : 92) * u, {
        color: "#4CC4FF",
        mood: mood ?? "curious",
        pose: "peek",
      });
      ctx.restore();

      // Chunky hand-drawn butter-yellow cloud badge
      drawDoodleBubble(ctx, -cardW / 2, -cardH / 2, cardW, cardH, acc, {
        seed: hashString(headline),
        unit: u,
        cloud: true,
        shadowOffset: 8,
        outlineWidth: 5,
      });

      // Mint masking tape on top-left corner
      ctx.save();
      ctx.translate(-cardW / 2 + 24 * u, -cardH / 2 + 8 * u);
      ctx.rotate(-0.55);
      ctx.fillStyle = "#5AE082";
      ctx.strokeStyle = "#141418";
      ctx.lineWidth = 3 * u;
      ctx.fillRect(-34 * u, -12 * u, 68 * u, 24 * u);
      ctx.strokeRect(-34 * u, -12 * u, 68 * u, 24 * u);
      ctx.restore();

      // Impact comic lines on top-right
      drawImpactTicks(ctx, cardW / 2 + 12 * u, -cardH * 0.34, 28 * u * b3, acc, 0.55);

      // Chunky bold ink title
      ctx.save();
      ctx.scale(0.9 + 0.1 * b2, 0.9 + 0.1 * b2);
      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = inkOn(acc);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, 0, 3 * u);
      ctx.restore();
      ctx.restore();
      return { left: cx - cardW / 2, top: cy - cardH / 2, width: cardW, height: cardH };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const acc = accent || palette.accent;
      const box = measureChapterBar(width, height, position, fontSize);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      const barH = 26 * u;
      const barY = position === "top" ? box.top + 18 * u : box.top + box.height - barH - 12 * u;
      const barX = Math.max(box.left, 52 * u);
      const barW = box.left + box.width - barX - 42 * u;
      const barR = barH / 2;
      const rail = chapterRail(barX, barW, totalDuration, time, pass);

      chapterBackdrop(pass, () => {
        // White sticker border + black outline capsule track
        ctx.beginPath();
        ctx.roundRect(barX - 4 * u, barY - 4 * u, barW + 8 * u, barH + 8 * u, barR + 4 * u);
        ctx.fillStyle = "#FFFDF6";
        ctx.fill();

        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, barR);
        ctx.fillStyle = "#FFF7E0";
        ctx.fill();

        // Played coral-pink striped fill clipped to progress capsule
        const playW = barW * rail.fill;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, barR);
        ctx.clip();
        ctx.beginPath();
        ctx.rect(barX, barY, playW, barH);
        ctx.clip();
        ctx.fillStyle = "#FF6B63";
        ctx.fillRect(barX, barY, playW, barH);
        // Candy diagonal stripes inside played region
        ctx.fillStyle = "rgba(255,255,255,0.28)";
        const stripePitch = 28 * u;
        for (let sx = barX - barH; sx < barX + playW + barH; sx += stripePitch) {
          ctx.beginPath();
          ctx.moveTo(sx + 10 * u, barY);
          ctx.lineTo(sx + 20 * u, barY);
          ctx.lineTo(sx + 8 * u, barY + barH);
          ctx.lineTo(sx - 2 * u, barY + barH);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Thick black ink outline on capsule
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, barR);
        ctx.strokeStyle = "#141418";
        ctx.lineWidth = 4 * u;
        ctx.stroke();

        // Checkered finish flag on the far right
        drawFinishFlag(ctx, barX + barW + 14 * u, barY + barH / 2 - 6 * u, 42 * u);
      });

      // Chapter bubble callouts anchored above nodes
      const activeIdx = chapters.length
        ? Math.max(0, chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)))
        : -1;
      const fs = Math.max(15 * u, fontSize * u * 0.92);

      chapters.forEach((ch, idx) => {
        const nodeX = barX + clamp(ch.start / Math.max(0.001, totalDuration)) * barW;
        const chipColor = DOODLE_CHIP_COLORS[idx % DOODLE_CHIP_COLORS.length];
        const isCurrent = idx === activeIdx;

        // Colored node dot on the track
        ctx.beginPath();
        ctx.arc(nodeX, barY + barH / 2, 8.5 * u, 0, Math.PI * 2);
        ctx.fillStyle = chipColor;
        ctx.fill();
        ctx.lineWidth = 3.2 * u;
        ctx.strokeStyle = "#141418";
        ctx.stroke();

        // Speech pill above (or below if top)
        const num = String(ch.index + 1).padStart(2, "0");
        ctx.font = `900 ${fs}px ${fMain}`;
        const label = ch.title.slice(0, 8);
        const tw = ctx.measureText(label).width;
        const pillW = Math.min(200 * u, tw + 58 * u);
        const pillH = 38 * u;
        const px = clamp(nodeX - pillW / 2, barX, barX + barW - pillW);
        const py = position === "top" ? barY + barH + 14 * u : barY - pillH - 18 * u;

        ctx.save();
        ctx.beginPath();
        ctx.roundRect(px, py, pillW, pillH, pillH / 2);
        ctx.fillStyle = isCurrent ? acc : "#FFFDF6";
        ctx.fill();
        ctx.lineWidth = 3.5 * u;
        ctx.strokeStyle = "#141418";
        ctx.stroke();

        // Number circle badge
        ctx.beginPath();
        ctx.arc(px + 20 * u, py + pillH / 2, 13 * u, 0, Math.PI * 2);
        ctx.fillStyle = chipColor;
        ctx.fill();
        ctx.lineWidth = 2.6 * u;
        ctx.stroke();
        ctx.font = `900 ${13 * u}px ${fMain}`;
        ctx.fillStyle = "#141418";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(num, px + 20 * u, py + pillH / 2 + 0.5 * u);

        ctx.font = `900 ${fs * 0.9}px ${fMain}`;
        ctx.textAlign = "left";
        ctx.fillText(label, px + 39 * u, py + pillH / 2 + 1 * u);
        ctx.restore();
      });

      // Green skateboard mascot riding along the progress bar playhead!
      const skaterY = position === "top" ? barY + barH + 34 * u : barY - 12 * u;
      // Add an extra joyful hop whenever crossing near a chapter start!
      const size = 74 * u;
      const hz = 1.4;
      const pose = (at: number) => {
        const near = chapters.some(c => at >= c.start - 0.35 && at < c.start + 0.35);
        const mood = near ? "shocked" as const : "happy" as const;
        const y = skaterY - (near ? 10 * u : 0);
        const paint = (c: CanvasRenderingContext2D, x: number, phase = 0) => {
          c.save();
          c.globalAlpha = clamp(opacity);
          drawDoodleMascot(c, x, y, size, { color: "#5AE082", mood, pose: "skateboard", phase });
          c.restore();
        };
        return { paint, stateKey: mood, bounce: { hz, amplitude: size * 0.08, tilt: 0.08, y } };
      };
      if (pass) {
        const edge = pass.edge!;
        pass.head = { ...pose(time), x: edge };
        // Split only the small character layer when its expression changes.
        const cuts = new Set([pass.start, pass.end]);
        for (const c of chapters) for (const t of [c.start - .35, c.start + .35])
          if (pass.start < t && t < pass.end) cuts.add(t);
        const times = [...cuts].sort((a,b) => a-b);
        const x = (t: number) => edge[0] + (edge[1]-edge[0]) * (t-pass.start)/(pass.end-pass.start);
        pass.headStates = times.slice(1).map((end,i) => {
          const start = times[i];
          return { start, end, head: { ...pose((start+end)/2), x: [x(start),x(end)] } };
        });
      } else pose(time).paint(ctx, rail.cursor, time * hz);

      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const acc = accent || palette.accent;
      const fs = size * u;
      const padX = 28 * u;
      const padY = 14 * u;
      const parsed = parseSubtitleHighlight(text);
      const emojiExtra = parsed.hasHighlight ? 58 * u : 0;
      ctx.font = `900 ${fs}px ${fMain}`;

      const lines = parsed.hasHighlight
        ? [parsed.plain]
        : wrapPlain(ctx, parsed.plain, Math.max(fs * 3, maxWidth * width - padX * 2));
      const lineH = fs * Math.max(1.22, lineHeight);
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + (parsed.hasHighlight ? 18 * u : 0);
      const boxW = textW + padX * 2 + emojiExtra;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        // Irregular cream-white sticker backdrop with soft organic outline
        drawDoodleBubble(ctx, box.left, box.top, box.width, box.height, "#FFFDF6", {
          seed: hashString(text),
          unit: u,
          radius: 26 * u,
          stickerBorder: false,
          shadowOffset: 5,
          outlineWidth: 3.6,
        });

        ctx.font = `900 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 16 * u : 0), 0);
          let curX = box.left + (box.width - emojiExtra - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              drawMarkerSwipe(ctx, curX - 4 * u, cy - fs * 0.52, w + 18 * u, fs * 1.04, acc, {
                seed: hashString(seg.text),
                slant: -0.02,
                bristles: 8,
              });
              ctx.fillStyle = "#141418";
              ctx.fillText(seg.text, curX + 4 * u, cy + 1 * u);
              curX += w + 16 * u;
            } else {
              ctx.fillStyle = "#141418";
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
          // Cheerful winking doodle face badge right next to highlighted keyword
          const fx = box.left + box.width - 36 * u;
          ctx.beginPath();
          ctx.arc(fx, cy, 24 * u, 0, Math.PI * 2);
          ctx.fillStyle = "#FFFDF6";
          ctx.fill();
          ctx.lineWidth = 3.2 * u;
          ctx.strokeStyle = "#141418";
          ctx.stroke();
          drawDoodleFace(ctx, fx, cy, 22 * u, "happy", -0.3, -0.1);
          drawSparkle(ctx, fx + 20 * u, cy - 22 * u, 11 * u, acc, "#141418");
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + padX
              : align === "right"
                ? box.left + box.width - padX
                : box.left + box.width / 2;
          ctx.fillStyle = "#141418";
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent, mood }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.58);
      const b2 = beat(enter, 0.2, 0.92, true);
      const copy = text.trim() || "千万别点错这里！";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Coral hand-drawn crayon double loop around target + chunky hand-drawn arrow
        drawHandDrawnCircle(ctx, tx, ty, 58 * u, 38 * u, "#FF6B63", {
          unit: u,
          reveal: b1,
          seed: hashString(copy),
          lineWidth: 6,
        });
        const dx = tx - bx;
        const dy = ty - by;
        const dist = Math.hypot(dx, dy) || 1;
        drawMarkerArrow(
          ctx,
          bx + (dx / dist) * 52 * u,
          by + (dy / dist) * 52 * u,
          tx - (dx / dist) * 62 * u,
          ty - (dy / dist) * 44 * u,
          "#FF6B63",
          { unit: u, reveal: b1, lineWidth: 7 },
        );
      }

      // Speech bubble + expressive round doodle mascot beside it
      const fs = 32 * u;
      ctx.font = `900 ${fs}px ${fMain}`;
      const lines = wrapPlain(ctx, copy, 280 * u);
      const textW = Math.max(96 * u, ...lines.map((l) => ctx.measureText(l).width));
      const bubbleW = textW + 48 * u;
      const bubbleH = Math.max(66 * u, lines.length * fs * 1.25 + 30 * u);

      ctx.save();
      ctx.translate(bx, by);
      const sc = 0.78 + 0.22 * b2;
      ctx.scale(sc, sc);

      if (mode === "step") {
        // Chunky candy step circle + label pill
        drawDoodleBubble(ctx, -bubbleW / 2 - 18 * u, -bubbleH / 2, bubbleW + 36 * u, bubbleH, "#FFFDF6", {
          seed: badgeNumber * 31,
          unit: u,
          radius: bubbleH / 2,
          shadowOffset: 6,
        });
        ctx.beginPath();
        ctx.arc(-bubbleW / 2 + 12 * u, 0, 24 * u, 0, Math.PI * 2);
        ctx.fillStyle = acc;
        ctx.fill();
        ctx.lineWidth = 3.8 * u;
        ctx.strokeStyle = "#141418";
        ctx.stroke();
        ctx.font = `900 ${24 * u}px ${fMain}`;
        ctx.fillStyle = "#141418";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(badgeNumber).padStart(2, "0"), -bubbleW / 2 + 12 * u, 1 * u);

        ctx.font = `900 ${fs * 0.92}px ${fMain}`;
        ctx.textAlign = "left";
        ctx.fillText(lines[0], -bubbleW / 2 + 46 * u, 1 * u);
      } else {
        // Mascot standing just below-left of speech bubble, looking straight at target!
        const lookX = mode === "pointer" ? clamp((tx - bx) / (180 * u), -1, 1) : 0;
        const lookY = mode === "pointer" ? clamp((ty - by) / (180 * u), -1, 1) : 0;
        drawDoodleMascot(ctx, -bubbleW * 0.26, bubbleH * 0.56, 108 * u, {
          color: "#FF8A3D",
          mood: mood ?? (mode === "pointer" ? "shocked" : "happy"),
          pose: "point",
          lookX,
          lookY,
        });
        drawImpactTicks(ctx, -bubbleW * 0.62, bubbleH * 0.16, 22 * u, acc, -0.6);

        drawDoodleBubble(ctx, -bubbleW / 2, -bubbleH / 2 - 16 * u, bubbleW, bubbleH, "#FFFDF6", {
          seed: hashString(copy),
          unit: u,
          cloud: true,
          shadowOffset: 6,
          outlineWidth: 4.5,
        });
        ctx.font = `900 ${fs}px ${fMain}`;
        ctx.fillStyle = "#141418";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const lh = fs * 1.24;
        lines.forEach((line, i) => {
          ctx.fillText(line, 0, -bubbleH / 2 - 16 * u + (bubbleH - lines.length * lh) / 2 + lh * (i + 0.5));
        });
      }
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: bubbleW + 50 * u, height: bubbleH + 90 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, accent, items }) {
      if (!items.length) return;
      const acc = accent || palette.accent;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const chips = splitKeyChips(latest.label);
      const keyColors = ["#4CC4FF", "#FF6B63", acc, "#5AE082"];

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.2), 0, 1, true);
      const cx = box.left + box.width / 2;
      const cy = box.top + box.height / 2;
      ctx.translate(cx, cy);
      ctx.scale(0.84 + 0.16 * pop, 0.84 + 0.16 * pop);

      ctx.font = `900 ${42 * u}px ${fMain}`;
      const widths = chips.map((c) => Math.max(82 * u, ctx.measureText(c).width + 44 * u));
      const gap = 14 * u;
      const totalW = widths.reduce((s, w) => s + w, 0) + Math.max(0, chips.length - 1) * gap;
      let curX = -totalW / 2;
      const kh = 92 * u;

      chips.forEach((chip, i) => {
        const kw = widths[i];
        const tilt = i % 2 === 0 ? -0.08 : 0.06;
        ctx.save();
        ctx.translate(curX + kw / 2, (i % 2) * -6 * u);
        ctx.rotate(tilt);
        drawDoodleBubble(ctx, -kw / 2, -kh / 2, kw, kh, keyColors[i % keyColors.length], {
          seed: 700 + i * 19,
          unit: u,
          radius: 18 * u,
          shadowOffset: 8,
          outlineWidth: 4.8,
        });
        ctx.font = `900 ${40 * u}px ${fMain}`;
        ctx.fillStyle = "#141418";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(chip, 0, 2 * u);
        ctx.restore();
        curX += kw + gap;
      });

      drawImpactTicks(ctx, -totalW / 2 - 18 * u, -kh * 0.42, 24 * u, acc, -0.7);
      drawImpactTicks(ctx, totalW / 2 + 18 * u, -kh * 0.44, 24 * u, acc, 0.55);
      ctx.restore();
    },

    measureKeystroke,
  };
}

// ============================================================================
// 3. RETRO ZINE (潮漫手册)
// ============================================================================
const ZINE_PALETTE: PackPalette = {
  accent: "#277A68",
  secondary: "#C94030",
  surface: "#F2EFE4",
  ink: "#181B1D",
  accentInk: "#FFFDF6",
  muted: "#5A605E",
};

function makeZinePack(palette: PackPalette = ZINE_PALETTE, font = "Source Han Sans SC"): StylePack {
  const fMain = fontStack(font);
  const fMono = '"Consolas","JetBrains Mono",monospace';

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(76 * u, fontSize * u * 3.4);
    const padX = Math.max(18 * u, width * 0.018);
    return {
      left: padX,
      top: position === "top" ? 12 * u : height - 14 * u - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.4, 370 * u);
    const h = 164 * u;
    const mx = 36 * (height / 1080);
    const my = 108 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "zine",
    name: "潮漫手册",
    shortName: "潮漫",
    tagline: "暖米纸卡 · 复古松绿 · 朱红圆章",
    font,
    swatches: [
      { id: "pine", label: "复古松绿", color: "#277A68" },
      { id: "cobalt", label: "杂志钴蓝", color: "#2657B8" },
      { id: "ochre", label: "暖赭赤橙", color: "#C86228" },
      { id: "crimson", label: "朱砂赤红", color: "#B83834" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, subtitle, accent }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.16, 0.8);
      const b3 = beat(enter, 0.36, 1.0, true);
      const hero = variant === "hero";
      const fs = (hero ? 78 : 56) * u;
      const num = (badge || (isChapter ? "01" : "00")).replace(/^#/, "").trim();
      const headline = `${title.trim() || "材质调节"}。`;
      const sub = subtitle.trim() || "让内容，更有生命力。";

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `900 ${fs}px ${fMain}`;
      const titleW = ctx.measureText(headline).width;
      const ribbonW = (hero ? 42 : 34) * u;
      const cardW = Math.min(width * (hero ? 0.82 : 0.56), Math.max((hero ? 560 : 410) * u, titleW + ribbonW + 148 * u));
      const cardH = (hero ? 256 : 196) * u;
      const cx = hero ? (width - cardW) / 2 : 34 * u;
      const cy = hero ? (height - cardH) / 2 : 34 * u;

      ctx.translate(cx + (1 - b1) * -36 * u, cy);

      // Crisp offset shadow + warm newsprint cream paper card (chamfered top-right & bottom-right)
      chamferRectPath(ctx, 8 * u, 10 * u, cardW, cardH, 16 * u);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fill();

      chamferRectPath(ctx, 0, 0, cardW, cardH, 16 * u);
      ctx.fillStyle = palette.surface;
      ctx.fill();
      drawPaperGrain(ctx, 0, 0, cardW, cardH, { seed: hashString(headline) });
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 3 * u;
      ctx.stroke();

      // Left vertical vintage star ribbon
      drawStarRibbon(ctx, 14 * u, 12 * u, ribbonW, cardH - 36 * u, acc, "#FFFDF6", 5);

      // Charcoal dark header banner block
      const headX = 14 * u + ribbonW + 14 * u;
      const headW = cardW - headX - 18 * u;
      const headH = (hero ? 132 : 102) * u;
      ctx.fillStyle = palette.ink;
      ctx.fillRect(headX, 14 * u, headW, headH);
      drawPaperGrain(ctx, headX, 14 * u, headW, headH, { dark: true, seed: 309 });

      // Small cream pill tag "CHAPTER.03"
      ctx.fillStyle = palette.surface;
      ctx.fillRect(headX + 12 * u, 22 * u, 118 * u, 20 * u);
      ctx.font = `900 ${12 * u}px ${fMono}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`CHAPTER.${num}`, headX + 18 * u, 32 * u);

      // Main bold cream title inside dark charcoal header
      ctx.save();
      ctx.beginPath();
      ctx.rect(headX + 10 * u, 42 * u, (headW - 20 * u) * b2, headH - 40 * u);
      ctx.clip();
      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = palette.surface;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, headX + 14 * u, 44 * u + (headH - 44 * u) * 0.52);
      ctx.restore();

      // Crosshair mark beside title
      drawCrosshairBadge(ctx, headX + headW - 28 * u, 44 * u + (headH - 44 * u) * 0.52, 14 * u, palette.surface);

      // Bottom newsprint area: DogSC mini silhouette + subtitle + slash rule
      const botY = 14 * u + headH + 14 * u;
      drawDogSilhouette(ctx, headX + 26 * u, botY + 26 * u, 48 * u, "#A8F04D", palette.ink);

      ctx.font = `800 ${Math.round((hero ? 24 : 19) * u)}px ${fMain}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(sub, headX + 66 * u, botY + 8 * u);

      ctx.fillStyle = "rgba(24,27,29,0.22)";
      ctx.fillRect(headX + 66 * u, botY + 38 * u, headW - 86 * u, 1.5 * u);
      drawSlashBar(ctx, headX + headW - 84 * u, botY + 46 * u, 68 * u, 12 * u, palette.ink, { count: 7 });

      // Vermilion round editorial stamp popping on bottom-left ribbon
      ctx.save();
      ctx.translate(14 * u + ribbonW / 2, cardH - 48 * u);
      ctx.scale(b3, b3);
      drawZineStamp(ctx, 0, 0, (hero ? 28 : 23) * u, isChapter ? "重点" : "指南", palette.secondary, fMain);
      ctx.restore();
      ctx.restore();
      return { left: cx, top: cy, width: cardW, height: cardH };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const acc = accent || palette.accent;
      const box = measureChapterBar(width, height, position, fontSize);
      const leftBrandW = 136 * u;
      const rightCodeW = 94 * u;
      const innerX = box.left + leftBrandW + 16 * u;
      const innerW = Math.max(1, box.width - leftBrandW - rightCodeW - 32 * u);
      const railX = chapters.length ? box.left : innerX;
      const railW = chapters.length ? box.width : innerW;
      const rail = chapterRail(railX, railW, totalDuration, time, pass);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      chapterBackdrop(pass, () => {
        // Newsprint cream magazine index footer strip
        ctx.fillStyle = palette.surface;
        ctx.fillRect(box.left, box.top, box.width, box.height);
        drawPaperGrain(ctx, box.left, box.top, box.width, box.height, { seed: 515 });
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = 2.6 * u;
        ctx.strokeRect(box.left, box.top, box.width, box.height);

        // Top thin progress hairline inside the strip
        ctx.fillStyle = "rgba(24,27,29,0.12)";
        ctx.fillRect(box.left, box.top, box.width, 5 * u);
        ctx.fillStyle = acc;
        ctx.fillRect(railX, box.top, railW * rail.fill, 5 * u);

        // Left brand lockup + right barcode
        ctx.font = `900 ${24 * u}px ${fMain}`;
        ctx.fillStyle = palette.ink;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText("MANUAL", box.left + 16 * u, box.top + box.height / 2 - 4 * u);
        drawSlashBar(ctx, box.left + 16 * u, box.top + box.height - 20 * u, 88 * u, 8 * u, palette.ink, { count: 8 });
        ctx.fillStyle = "rgba(24,27,29,0.28)";
        ctx.fillRect(box.left + leftBrandW, box.top + 12 * u, 1.5 * u, box.height - 24 * u);

        drawBarcode(ctx, box.left + box.width - rightCodeW + 10 * u, box.top + 16 * u, rightCodeW - 22 * u, box.height - 32 * u, palette.ink, 777);
      });

      if (!chapters.length) {
        // Pure progress bar mode: editorial rail + moving vermilion stamp
        const railY = box.top + box.height / 2;
        ctx.fillStyle = "rgba(24,27,29,0.16)";
        ctx.fillRect(innerX, railY - 5 * u, innerW, 10 * u);
        ctx.fillStyle = acc;
        ctx.fillRect(innerX, railY - 5 * u, innerW * rail.fill, 10 * u);
        const paint = (c: CanvasRenderingContext2D, x: number) => {
          c.save();
          c.globalAlpha = clamp(opacity);
          drawZineStamp(c, x, railY, 20 * u, "LIVE", palette.secondary, fMono, -0.1);
          c.restore();
        };
        if (pass) pass.head = { x: pass.edge!, paint };
        else paint(ctx, rail.cursor);
      } else {
        const activeIdx = Math.max(
          0,
          chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)),
        );
        const gap = 16 * u;
        // Limit the visible run so chapter cards remain legible on narrow canvases.
        const count = Math.min(chapters.length, Math.max(1, Math.floor((innerW + gap) / (136 * u + gap))));
        const first = clamp(activeIdx - Math.floor(count / 2), 0, chapters.length - count);
        const slotW = (innerW - gap * (count - 1)) / count;
        const cardH = box.height - 22 * u;
        const cardY = box.top + 13 * u;
        const fs = Math.max(14 * u, fontSize * u * 0.92);

        chapters.slice(first, first + count).forEach((ch, idx) => {
          const sx = innerX + idx * (slotW + gap);
          const isCurrent = first + idx === activeIdx;
          const numW = Math.min(44 * u, slotW * 0.28);

          // Step box frame
          ctx.fillStyle = isCurrent ? "#FFFFFF" : "rgba(255,255,255,0.5)";
          ctx.fillRect(sx, cardY, slotW, cardH);
          ctx.strokeStyle = isCurrent ? acc : palette.ink;
          ctx.lineWidth = (isCurrent ? 3 : 1.6) * u;
          ctx.strokeRect(sx, cardY, slotW, cardH);

          // Left solid square number block (vintage pine when active, ink charcoal otherwise)
          ctx.fillStyle = isCurrent ? acc : palette.ink;
          ctx.fillRect(sx, cardY, numW, cardH);
          ctx.font = `900 ${Math.round(cardH * 0.56)}px ${fMain}`;
          ctx.fillStyle = "#FFFDF6";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(String(ch.index + 1), sx + numW / 2, cardY + cardH / 2 + 1 * u);

          // Chapter name
          ctx.save();
          ctx.beginPath();
          ctx.rect(sx + numW + 8 * u, cardY, Math.max(10 * u, slotW - numW - 14 * u), cardH);
          ctx.clip();
          ctx.font = `900 ${fs}px ${fMain}`;
          ctx.fillStyle = isCurrent ? acc : palette.ink;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(ch.title, sx + numW + 10 * u, cardY + cardH * 0.44);
          ctx.font = `700 ${10 * u}px ${fMono}`;
          ctx.fillStyle = palette.muted;
          ctx.fillText(`STEP 0${ch.index + 1}`, sx + numW + 10 * u, cardY + cardH * 0.78);
          ctx.restore();

          // Vermilion stamp "进行中" on active chapter's top-right corner
          if (isCurrent) {
            drawZineStamp(ctx, sx + slotW - 10 * u, cardY + 6 * u, 18 * u, "进行中", palette.secondary, fMain, 0.14);
          }
        });
      }

      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const acc = accent || palette.accent;
      const fs = size * u;
      const padX = 28 * u;
      const padY = 14 * u;
      const parsed = parseSubtitleHighlight(text);
      const sparkleExtra = parsed.hasHighlight ? 34 * u : 0;
      ctx.font = `800 ${fs}px ${fMain}`;

      const lines = parsed.hasHighlight
        ? [parsed.plain]
        : wrapPlain(ctx, parsed.plain, Math.max(fs * 3, maxWidth * width - padX * 2));
      const lineH = fs * Math.max(1.2, lineHeight);
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + (parsed.hasHighlight ? 22 * u : 0);
      const boxW = textW + padX * 2 + sparkleExtra;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        // Charcoal editorial strip with hairline inner cream border + paper grain
        ctx.fillStyle = "rgba(22, 25, 28, 0.94)";
        ctx.fillRect(box.left, box.top, box.width, box.height);
        drawPaperGrain(ctx, box.left, box.top, box.width, box.height, { dark: true, seed: hashString(text) });
        ctx.strokeStyle = "rgba(242,239,228,0.58)";
        ctx.lineWidth = 1.6 * u;
        ctx.strokeRect(box.left + 4 * u, box.top + 4 * u, box.width - 8 * u, box.height - 8 * u);

        ctx.font = `800 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 22 * u : 0), 0);
          let curX = box.left + (box.width - sparkleExtra - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              const bw = w + 20 * u;
              const bh = fs * 1.18;
              ctx.fillStyle = acc;
              ctx.fillRect(curX, cy - bh / 2, bw, bh);
              drawPaperGrain(ctx, curX, cy - bh / 2, bw, bh, { dark: true, seed: 88 });
              ctx.fillStyle = inkOn(acc);
              ctx.fillText(seg.text, curX + 10 * u, cy + 1 * u);
              curX += bw + 4 * u;
            } else {
              ctx.fillStyle = "#FFFDF6";
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
          drawSparkle(ctx, box.left + box.width - 24 * u, cy, 13 * u, "#FFFDF6");
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + padX
              : align === "right"
                ? box.left + box.width - padX
                : box.left + box.width / 2;
          ctx.fillStyle = "#FFFDF6";
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.18, 0.9, true);
      const copy = text.trim() || "恰到好处的数值！";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Pine-green crisp highlight frame around target control
        const rw = 144 * u * (0.7 + 0.3 * b1);
        const rh = 42 * u * (0.7 + 0.3 * b1);
        ctx.strokeStyle = "#141418";
        ctx.lineWidth = 7 * u;
        ctx.strokeRect(tx - rw / 2, ty - rh / 2, rw, rh);
        ctx.strokeStyle = acc;
        ctx.lineWidth = 3.8 * u;
        ctx.strokeRect(tx - rw / 2, ty - rh / 2, rw, rh);
      }

      const fs = 30 * u;
      ctx.font = `900 ${fs}px ${fMain}`;
      const lines = wrapPlain(ctx, copy, 340 * u);
      const textW = Math.max(104 * u, ...lines.map((l) => ctx.measureText(l).width));
      const bubbleW = textW + 44 * u;
      const bubbleH = Math.max(60 * u, lines.length * fs * 1.24 + 26 * u);
      const badgeW = 54 * u;

      ctx.save();
      ctx.translate(bx, by);
      const sc = 0.88 + 0.12 * b2;
      ctx.scale(sc, sc);
      const x0 = -bubbleW / 2;
      const y0 = -bubbleH / 2;

      // Cream comic speech pill with vintage pine border + pointer tail
      ctx.beginPath();
      ctx.roundRect(x0, y0, bubbleW, bubbleH, 18 * u);
      ctx.fillStyle = palette.surface;
      ctx.fill();
      drawPaperGrain(ctx, x0, y0, bubbleW, bubbleH, { seed: hashString(copy) });
      ctx.strokeStyle = acc;
      ctx.lineWidth = 4 * u;
      ctx.stroke();

      // Little speech tail pointing toward target
      if (mode === "pointer") {
        const toward = tx >= bx ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(toward * 18 * u, y0 + bubbleH - 2 * u);
        ctx.lineTo(toward * 40 * u, y0 + bubbleH + 22 * u);
        ctx.lineTo(toward * 44 * u, y0 + bubbleH - 2 * u);
        ctx.closePath();
        ctx.fillStyle = palette.surface;
        ctx.fill();
        ctx.strokeStyle = acc;
        ctx.lineWidth = 3.5 * u;
        ctx.stroke();
      }

      // Square bold charcoal step block on the right
      ctx.fillStyle = palette.ink;
      ctx.fillRect(x0 + bubbleW + 8 * u, y0 - 4 * u, badgeW, bubbleH + 4 * u);
      ctx.strokeStyle = palette.surface;
      ctx.lineWidth = 2.4 * u;
      ctx.strokeRect(x0 + bubbleW + 8 * u, y0 - 4 * u, badgeW, bubbleH + 4 * u);
      ctx.font = `900 ${32 * u}px ${fMain}`;
      ctx.fillStyle = palette.surface;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(badgeNumber).padStart(2, "0"), x0 + bubbleW + 8 * u + badgeW / 2, 0);

      // Copy
      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lh = fs * 1.24;
      lines.forEach((line, i) => {
        ctx.fillText(line, 0, y0 + (bubbleH - lines.length * lh) / 2 + lh * (i + 0.5));
      });
      drawSparkle(ctx, x0 + bubbleW - 4 * u, y0 + bubbleH - 4 * u, 11 * u, acc, palette.surface);
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: bubbleW + badgeW + 24 * u, height: bubbleH + 34 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, items }) {
      if (!items.length) return;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const chips = splitKeyChips(latest.label);

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.18), 0, 1, true);
      ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
      ctx.scale(0.92 + 0.08 * pop, 0.92 + 0.08 * pop);

      ctx.font = `900 ${30 * u}px ${fMain}`;
      const chipWs = chips.map((c) => Math.max(60 * u, ctx.measureText(c).width + 32 * u));
      const plusGap = 28 * u;
      const rowW = chipWs.reduce((s, w) => s + w, 0) + Math.max(0, chips.length - 1) * plusGap;
      const cardW = Math.max(250 * u, rowW + 52 * u);
      const cardH = 144 * u;
      const x0 = -cardW / 2;
      const y0 = -cardH / 2;

      // Newsprint manual box with hard shadow
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(x0 + 6 * u, y0 + 8 * u, cardW, cardH);
      ctx.fillStyle = palette.surface;
      ctx.fillRect(x0, y0, cardW, cardH);
      drawPaperGrain(ctx, x0, y0, cardW, cardH, { seed: 404 });
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = 3 * u;
      ctx.strokeRect(x0, y0, cardW, cardH);

      // Charcoal header strip + vermilion TIP round stamp
      ctx.fillStyle = palette.ink;
      ctx.fillRect(x0 + 8 * u, y0 + 8 * u, cardW - 16 * u, 28 * u);
      ctx.font = `900 ${16 * u}px ${fMain}`;
      ctx.fillStyle = palette.surface;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("快捷键操作", x0 + 18 * u, y0 + 22 * u);
      drawZineStamp(ctx, x0 + cardW - 26 * u, y0 + 28 * u, 18 * u, "TIP", palette.secondary, fMono, 0.16);

      // Retro tactile keycaps
      let curX = -rowW / 2;
      const ky = y0 + 52 * u;
      const kh = 62 * u;
      chips.forEach((chip, i) => {
        const cw = chipWs[i];
        ctx.fillStyle = palette.ink;
        ctx.beginPath();
        ctx.roundRect(curX + 2 * u, ky + 4 * u, cw, kh, 10 * u);
        ctx.fill();
        ctx.fillStyle = "#E6E2D5";
        ctx.beginPath();
        ctx.roundRect(curX, ky, cw, kh, 10 * u);
        ctx.fill();
        ctx.strokeStyle = palette.ink;
        ctx.lineWidth = 3 * u;
        ctx.stroke();
        ctx.font = `900 ${30 * u}px ${fMain}`;
        ctx.fillStyle = palette.ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(chip, curX + cw / 2, ky + kh / 2 + 1 * u);
        curX += cw;
        if (i < chips.length - 1) {
          ctx.font = `900 ${24 * u}px ${fMain}`;
          ctx.fillStyle = palette.ink;
          ctx.fillText("+", curX + plusGap / 2, ky + kh / 2);
          curX += plusGap;
        }
      });

      ctx.restore();
    },

    measureKeystroke,
  };
}

// ============================================================================
// 4. NEON MARKER (荧光马克笔)
// ============================================================================
const MARKER_PALETTE: PackPalette = {
  accent: "#D8FF1F",
  secondary: "#FFFFFF",
  surface: "#0D1014",
  ink: "#FFFFFF",
  accentInk: "#0B0D10",
  muted: "#6B7280",
};

// Paint the final artwork at its full width, so the stroke texture and
// gradient stay fixed. The immediate canvas and GPU use the same moving edge.
function revealChapterRail(
  ctx: CanvasRenderingContext2D,
  left: number,
  end: number,
  height: number,
  paint: () => void,
) {
  if (end > left) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, 0, end - left, height);
    ctx.clip();
    paint();
    ctx.restore();
  }
}

function makeMarkerPack(palette: PackPalette = MARKER_PALETTE, font = "Source Han Sans SC"): StylePack {
  const fMain = fontStack(font);
  const fMono = '"Consolas","JetBrains Mono",monospace';

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(72 * u, fontSize * u * 3.2);
    const padX = Math.max(24 * u, width * 0.024);
    return {
      left: padX,
      top: position === "top" ? 12 * u : height - 14 * u - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.4, 340 * u);
    const h = 136 * u;
    const mx = 42 * (height / 1080);
    const my = 112 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "marker",
    name: "荧光马克笔",
    shortName: "马克笔",
    tagline: "干笔刷荧光扫底 · 手绘双圈 · 零预设感",
    font,
    swatches: [
      { id: "neon", label: "荧光黄绿", color: "#D8FF1F" },
      { id: "pink", label: "电光洋红", color: "#FF4DB8" },
      { id: "orange", label: "热力亮橙", color: "#FF8A1F" },
      { id: "aqua", label: "霓虹冰青", color: "#22F5E6" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, subtitle, accent }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.56);
      const b2 = beat(enter, 0.22, 0.85);
      const b3 = beat(enter, 0.4, 1.0, true);
      const hero = variant === "hero";
      const fs = (hero ? 94 : 68) * u;
      const num = (badge || (isChapter ? "01" : "")).trim();
      const headline = `${num ? num + " " : ""}${title.trim() || "核心参数"}`;
      const sub = (subtitle.trim() || `MARKER // PART ${num || "01"}`).toUpperCase();

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `900 ${fs}px ${fMain}`;
      const textW = ctx.measureText(headline).width;
      const swipeW = Math.min(width * (hero ? 0.84 : 0.6), Math.max((hero ? 480 : 350) * u, textW + 84 * u));
      const swipeH = fs * 1.48;
      const x = hero ? (width - swipeW) / 2 : 42 * u;
      const y = hero ? (height - swipeH) / 2 : 46 * u;

      // 1. Raw energetic chisel-tip highlighter swipe painted straight onto the screen!
      drawMarkerSwipe(ctx, x, y, swipeW, swipeH, acc, {
        seed: hashString(headline),
        slant: -0.028,
        reveal: b1,
        bristles: 18,
      });

      // 2. Crisp stark Swiss bold black text revealed over the brush swipe
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - 10 * u, y - 20 * u, (swipeW + 20 * u) * b2, swipeH + 40 * u);
      ctx.clip();
      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = inkOn(acc);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, x + swipeW / 2, y + swipeH / 2 + 2 * u);
      ctx.restore();

      // 3. Dry-brush black subtitle ribbon tucked underneath + white impact exclamation marks
      const subFs = (hero ? 22 : 18) * u;
      ctx.font = `800 ${subFs}px ${fMain}`;
      const subTextW = ctx.measureText(sub).width;
      const subW = Math.min(swipeW * 0.88, Math.max(220 * u, subTextW + 52 * u));
      const subH = (hero ? 40 : 34) * u;
      const subX = hero ? x + (swipeW - subW) / 2 : x + swipeW * 0.1;
      const subY = y + swipeH + 6 * u;
      drawMarkerSwipe(ctx, subX, subY, subW, subH, "#0B0D10", {
        seed: hashString(sub) + 17,
        slant: -0.02,
        reveal: b2,
        bristles: 9,
      });
      ctx.font = `800 ${subFs}px ${fMain}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = clamp(progress * b2);
      ctx.fillText(sub, subX + subW / 2, subY + subH / 2 + 1 * u);

      drawImpactTicks(ctx, x + swipeW + 4 * u, y + swipeH - 4 * u, 28 * u * b3, "#FFFFFF", 0.35);
      ctx.restore();
      return { left: x, top: y, width: swipeW, height: swipeH + subH + 14 * u };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const acc = accent || palette.accent;
      const box = measureChapterBar(width, height, position, fontSize);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      const railY = position === "top" ? box.top + box.height - 20 * u : box.top + 22 * u;
      const railX = box.left + 32 * u;
      const railW = box.width - 64 * u;
      const playX = chapterRail(railX, railW, totalDuration, time, pass).cursor;
      chapterBackdrop(pass, () => {
        // Subtle dark dry-brush backing band so text & neon stroke pop on any recording
        drawMarkerSwipe(ctx, box.left - 14 * u, box.top + 2 * u, box.width + 28 * u, box.height - 4 * u, "rgba(10,12,16,0.82)", {
          seed: 991,
          alpha: clamp(opacity),
          slant: 0,
          bristles: 10,
        });


        // Rough unplayed white chalk line
        ctx.strokeStyle = "rgba(255,255,255,0.4)";
        ctx.lineWidth = 4 * u;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(railX, railY);
        ctx.lineTo(railX + railW, railY);
        ctx.stroke();

        revealChapterRail(ctx, railX, playX, height, () => {
          drawMarkerSwipe(ctx, railX, railY - 6 * u, railW, 12 * u, acc, {
            seed: 440, slant: 0, bristles: 8, alpha: clamp(opacity),
          });
        });
      });

      ctx.lineCap = "round";
      const activeIdx = chapters.length
        ? Math.max(0, chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)))
        : -1;
      const fs = Math.max(15 * u, fontSize * u * 0.96);

      chapters.forEach((ch, idx) => {
        const nx = railX + clamp(ch.start / Math.max(0.001, totalDuration)) * railW;
        const isCurrent = idx === activeIdx;
        // Crisp hollow circle node
        ctx.beginPath();
        ctx.arc(nx, railY, 7.5 * u, 0, Math.PI * 2);
        ctx.fillStyle = "#0D1014";
        ctx.fill();
        ctx.lineWidth = 3 * u;
        ctx.strokeStyle = isCurrent ? acc : "#FFFFFF";
        ctx.stroke();

        const label = `${String(ch.index + 1).padStart(2, "0")} ${ch.title}`;
        ctx.font = `800 ${fs}px ${fMain}`;
        ctx.fillStyle = isCurrent ? acc : "#FFFFFF";
        ctx.textAlign = idx === 0 ? "left" : idx === chapters.length - 1 ? "right" : "center";
        ctx.textBaseline = "middle";
        const ly = position === "top" ? railY - 24 * u : railY + 26 * u;
        ctx.fillText(label, nx, ly);
      });

      const paint = (target: CanvasRenderingContext2D, x: number) => {
        target.save();
        target.globalAlpha = clamp(opacity);
        drawMarkerStar(target, x, railY, 22 * u, acc, 3.6 * u);
        target.restore();
      };
      if (pass) pass.head = { x: pass.edge!, paint };
      else paint(ctx, playX);
      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const acc = accent || palette.accent;
      const fs = size * u;
      const padX = 28 * u;
      const padY = 14 * u;
      const parsed = parseSubtitleHighlight(text);
      const tickExtra = parsed.hasHighlight ? 30 * u : 0;
      ctx.font = `900 ${fs}px ${fMain}`;

      const lines = parsed.hasHighlight
        ? [parsed.plain]
        : wrapPlain(ctx, parsed.plain, Math.max(fs * 3, maxWidth * width - padX * 2));
      const lineH = fs * Math.max(1.2, lineHeight);
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + (parsed.hasHighlight ? 28 * u : 0);
      const boxW = textW + padX * 2 + tickExtra;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        // Raw black dry-brush swipe behind the whole subtitle line
        drawMarkerSwipe(ctx, box.left, box.top + 4 * u, box.width - tickExtra * 0.5, box.height - 8 * u, "rgba(10, 12, 16, 0.92)", {
          seed: hashString(text),
          slant: -0.012,
          bristles: 12,
        });

        ctx.font = `900 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 28 * u : 0), 0);
          let curX = box.left + (box.width - tickExtra - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              // Diagonal neon highlighter brush swipe behind emphasized keyword!
              drawMarkerSwipe(ctx, curX - 4 * u, cy - fs * 0.66, w + 32 * u, fs * 1.32, acc, {
                seed: hashString(seg.text) + 5,
                slant: -0.04,
                bristles: 14,
              });
              ctx.fillStyle = inkOn(acc);
              ctx.fillText(seg.text, curX + 12 * u, cy + 1 * u);
              curX += w + 28 * u;
            } else {
              ctx.fillStyle = "#FFFFFF";
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
          drawImpactTicks(ctx, box.left + box.width - 14 * u, cy - 8 * u, 24 * u, acc, 0.35);
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + padX
              : align === "right"
                ? box.left + box.width - padX
                : box.left + box.width / 2;
          ctx.fillStyle = "#FFFFFF";
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent }) {
      const acc = accent || palette.accent;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.2, 0.88);
      const copy = text.trim() || "先打开这个开关";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Neon highlighter hand-drawn double loop around target + expressive dry-brush arrow
        drawHandDrawnCircle(ctx, tx, ty, 56 * u, 36 * u, acc, {
          unit: u,
          reveal: b1,
          seed: hashString(copy),
          lineWidth: 6.2,
          glow: true,
        });
        const dx = tx - bx;
        const dy = ty - by;
        const dist = Math.hypot(dx, dy) || 1;
        drawMarkerArrow(
          ctx,
          bx + (dx / dist) * 44 * u,
          by + (dy / dist) * 44 * u,
          tx - (dx / dist) * 58 * u,
          ty - (dy / dist) * 42 * u,
          acc,
          { unit: u, reveal: b1, lineWidth: 7 },
        );
      }

      const fs = 34 * u;
      ctx.font = `900 ${fs}px ${fMain}`;
      const display = mode === "step" ? `${String(badgeNumber).padStart(2, "0")}  ${copy}` : copy;
      const lines = wrapPlain(ctx, display, 360 * u);
      const textW = Math.max(100 * u, ...lines.map((l) => ctx.measureText(l).width));
      const sw = textW + 56 * u;
      const sh = Math.max(66 * u, lines.length * fs * 1.24 + 28 * u);

      ctx.save();
      ctx.translate(bx, by);
      // Black dry-brush swipe with neon accent underline
      drawMarkerSwipe(ctx, -sw / 2, -sh / 2, sw, sh, "#0B0D10", {
        seed: hashString(display),
        slant: -0.035,
        reveal: b2,
        bristles: 14,
      });
      drawMarkerSwipe(ctx, -sw * 0.42, sh / 2 - 4 * u, sw * 0.84, 9 * u, acc, {
        seed: hashString(display) + 33,
        slant: -0.035,
        reveal: b2,
        bristles: 6,
      });

      drawImpactTicks(ctx, -sw / 2 - 10 * u, -sh * 0.3, 20 * u, "#FFFFFF", -0.45);

      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lh = fs * 1.24;
      lines.forEach((line, i) => {
        ctx.fillText(line, 0, -sh / 2 + (sh - lines.length * lh) / 2 + lh * (i + 0.5));
      });
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: sw + 28 * u, height: sh + 24 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, accent, items }) {
      if (!items.length) return;
      const acc = accent || palette.accent;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const text = splitKeyChips(latest.label).join(" + ");

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.16), 0, 1, true);
      ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
      ctx.rotate(-0.045);
      ctx.scale(0.9 + 0.1 * pop, 0.9 + 0.1 * pop);

      ctx.font = `900 ${46 * u}px ${fMain}`;
      const tw = ctx.measureText(text).width;
      const sw = Math.max(210 * u, tw + 68 * u);
      const sh = 92 * u;

      // Energetic hand-drawn neon marker box + black dry-brush fill
      drawMarkerSwipe(ctx, -sw / 2, -sh / 2, sw, sh, "#0B0D10", {
        seed: hashString(text),
        slant: 0,
        bristles: 12,
      });
      // Hand-drawn double neon horizontal strokes top & bottom
      drawMarkerSwipe(ctx, -sw / 2 - 8 * u, -sh / 2 - 7 * u, sw + 16 * u, 9 * u, acc, { seed: 11, slant: -0.01, bristles: 6 });
      drawMarkerSwipe(ctx, -sw / 2 - 8 * u, sh / 2 - 2 * u, sw + 16 * u, 9 * u, acc, { seed: 22, slant: 0.01, bristles: 6 });

      drawImpactTicks(ctx, -sw / 2 - 18 * u, 0, 22 * u, acc, -1.2);
      drawImpactTicks(ctx, sw / 2 + 18 * u, 0, 22 * u, acc, 1.2);

      ctx.font = `900 ${46 * u}px ${fMain}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, 0, 2 * u);
      ctx.restore();
    },

    measureKeystroke,
  };
}

// ============================================================================
// 5. GALLERY OFFICIAL (Gallery 正式版 — 冷静精密的 2×2 模块工作台品牌体系)
// ============================================================================
const GALLERY_OFFICIAL_PALETTE: PackPalette = {
  accent: "#FF7D43",
  secondary: "#BC452A",
  surface: "#171719",
  ink: "#F3F1EC",
  accentInk: "#141414",
  muted: "#989690",
};

function makeGalleryOfficialPack(
  palette: PackPalette = GALLERY_OFFICIAL_PALETTE,
  font = "Source Han Sans SC",
): StylePack {
  const fMain = fontStack(font);
  const fMono = '"Consolas","JetBrains Mono",monospace';

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(58 * u, fontSize * u * 2.65);
    const padX = Math.max(24 * u, width * 0.024);
    return {
      left: padX,
      top: position === "top" ? 16 * u : height - 16 * u - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.4, 360 * u);
    const h = 132 * u;
    const mx = 40 * (height / 1080);
    const my = 96 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "gallery",
    name: "Gallery 正式",
    shortName: "G·正式",
    tagline: "2×2 模块格阵 · 珊瑚橙 × 赤陶锈 · 精密工作台",
    font,
    swatches: [
      { id: "coral", label: "核心珊瑚橙", color: "#FF7D43" },
      { id: "rust", label: "赤陶锈红", color: "#BC452A" },
      { id: "amber", label: "暖金琥珀", color: "#F5A623" },
      { id: "stone", label: "暖石冷白", color: "#EEECE9" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, subtitle, accent }) {
      const coral = accent || palette.accent;
      const rust = palette.secondary;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.16, 0.78);
      const b3 = beat(enter, 0.34, 1.0);
      const hero = variant === "hero";
      const fs = (hero ? 76 : 54) * u;
      const num = (badge || (isChapter ? "01" : "00")).replace(/^#/, "").trim();
      const headline = title.trim() || "资产工作流演示";
      const sub = subtitle.trim() || (isChapter ? `GALLERY // MODULE ${num}` : "DIGITAL ASSET PLATFORM");

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `700 ${fs}px ${fMain}`;
      const titleW = ctx.measureText(headline).width;
      const artW = (hero ? 168 : 122) * u;
      const cardW = Math.min(width * (hero ? 0.8 : 0.56), Math.max((hero ? 560 : 410) * u, titleW + artW + 96 * u));
      const cardH = (hero ? 248 : 178) * u;
      const cx = hero ? (width - cardW) / 2 : 36 * u;
      const cy = hero ? (height - cardH) / 2 : 36 * u;
      const slideY = (1 - b1) * 18 * u;

      ctx.translate(cx, cy + slideY);

      // Sleek matte obsidian card with subtle hairline inner frame (official spec)
      ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
      ctx.shadowBlur = 28 * u;
      ctx.shadowOffsetY = 12 * u;
      ctx.fillStyle = "rgba(22, 22, 24, 0.96)";
      ctx.beginPath();
      ctx.roundRect(0, 0, cardW, cardH, 16 * u);
      ctx.fill();
      ctx.shadowColor = "transparent";

      ctx.strokeStyle = "#343438";
      ctx.lineWidth = 1.6 * u;
      ctx.beginPath();
      ctx.roundRect(0, 0, cardW, cardH, 16 * u);
      ctx.stroke();

      // Subtle inner precision blueprint frame
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1 * u;
      ctx.beginPath();
      ctx.roundRect(9 * u, 9 * u, cardW - 18 * u, cardH - 18 * u, 10 * u);
      ctx.stroke();

      // Left vertical coral/rust dual accent bar
      const barH = (cardH - 36 * u) * b1;
      ctx.fillStyle = coral;
      ctx.beginPath();
      ctx.roundRect(14 * u, 18 * u, 4.5 * u, barH * 0.62, 2.5 * u);
      ctx.fill();
      ctx.fillStyle = rust;
      ctx.beginPath();
      ctx.roundRect(14 * u, 18 * u + barH * 0.68, 4.5 * u, barH * 0.32, 2.5 * u);
      ctx.fill();

      // Top-right stepped modular grid cluster + delicate isometric cube wireframe
      const clusterCell = (hero ? 24 : 18) * u;
      drawSteppedGridCluster(
        ctx,
        cardW - clusterCell * 6.3,
        16 * u,
        clusterCell,
        coral,
        rust,
        b3,
      );
      drawIsometricCube(
        ctx,
        cardW - clusterCell * 2.1,
        cardH * 0.56,
        (hero ? 52 : 38) * u,
        "rgba(243, 241, 236, 0.24)",
        1.2 * u,
      );
      drawTechPlus(ctx, cardW - clusterCell * 5.2, cardH - 26 * u, 6 * u, coral, 1.4 * u);

      // Top brand pill: authentic Gallery 2x2 G icon + GALLERY tag
      const iconSize = (hero ? 36 : 28) * u;
      drawGalleryMark(ctx, 32 * u + iconSize / 2, 24 * u + iconSize / 2, iconSize, { coral, rust });

      const tagX = 32 * u + iconSize + 12 * u;
      const tagY = 24 * u + iconSize / 2;
      ctx.font = `700 ${Math.round((hero ? 15 : 12.5) * u)}px ${fMono}`;
      ctx.fillStyle = coral;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`GALLERY · ${num}`, tagX, tagY);

      // Main headline with crisp horizontal reveal
      ctx.save();
      ctx.beginPath();
      ctx.rect(28 * u, 24 * u + iconSize, (cardW - artW - 20 * u) * b2, cardH);
      ctx.clip();
      ctx.font = `700 ${fs}px ${fMain}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, 32 * u, cardH * 0.58);
      ctx.restore();

      // Bottom hairline + subtitle + 4 modular indicator pills
      const botY = cardH - 28 * u;
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(32 * u, botY - 14 * u, (cardW - artW - 36 * u) * b2, 1 * u);
      ctx.font = `500 ${Math.round((hero ? 19 : 15) * u)}px ${fMain}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(sub, 32 * u, botY + 2 * u);

      ctx.restore();
      return { left: cx, top: cy, width: cardW, height: cardH };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const coral = accent || palette.accent;
      const rust = palette.secondary;
      const box = measureChapterBar(width, height, position, fontSize);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      const iconPad = 14 * u;
      const iconSize = Math.min(34 * u, box.height - 20 * u);
      const divX = box.left + iconPad * 2 + iconSize;
      const innerX = divX + 14 * u;
      const innerW = Math.max(100 * u, box.width - (innerX - box.left) - 18 * u);
      const railH = 5 * u;
      const railY = position === "top" ? box.top + box.height - railH - 4 * u : box.top + 5 * u;
      const contentY = position === "top" ? box.top + (box.height - railH - 4 * u) / 2 : box.top + railH + 5 * u + (box.height - railH - 5 * u) / 2;
      const playX = chapterRail(innerX, innerW, totalDuration, time, pass).cursor;
      chapterBackdrop(pass, () => {
        // Sleek matte obsidian modular bar
        ctx.fillStyle = "rgba(20, 20, 22, 0.94)";
        ctx.beginPath();
        ctx.roundRect(box.left, box.top, box.width, box.height, 12 * u);
        ctx.fill();
        ctx.strokeStyle = "#323236";
        ctx.lineWidth = 1.5 * u;
        ctx.stroke();

        // Left brand anchor: Authentic Gallery 2x2 G icon
        drawGalleryMark(ctx, box.left + iconPad + iconSize / 2, box.top + box.height / 2, iconSize, { coral, rust });
        ctx.fillStyle = "rgba(255,255,255,0.12)";
        ctx.fillRect(divX, box.top + 10 * u, 1 * u, box.height - 20 * u);


        // Precision progress track with coral->rust gradient fill
        ctx.fillStyle = "#2A2A2E";
        ctx.beginPath();
        ctx.roundRect(innerX, railY, innerW, railH, railH / 2);
        ctx.fill();

        revealChapterRail(ctx, innerX, playX, height, () => {
          const grad = ctx.createLinearGradient(innerX, railY, innerX + innerW, railY);
          grad.addColorStop(0, rust);
          grad.addColorStop(1, coral);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(innerX, railY, innerW, railH, railH / 2);
          ctx.fill();
        });
      });

      const paintNotch = (target: CanvasRenderingContext2D, x: number) => {
        target.save();
        target.globalAlpha = clamp(opacity);
        target.fillStyle = "#FFFFFF";
        target.beginPath();
        target.roundRect(x - 4 * u, railY - 2.5 * u, 8 * u, railH + 5 * u, 3 * u);
        target.fill();
        target.strokeStyle = coral;
        target.lineWidth = 1.6 * u;
        target.stroke();
        target.restore();
      };

      if (!chapters.length) {
        ctx.font = `600 ${Math.max(14 * u, fontSize * u * 0.85)}px ${fMono}`;
        ctx.fillStyle = palette.muted;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText("GALLERY WORKSPACE", innerX, contentY);
        const font = ctx.font;
        const right = innerX + innerW;
        const pad = Math.ceil(4 * u);
        const x = Math.floor(right - ctx.measureText("100%").width) - pad;
        const y = Math.floor(box.top);
        const paint = (target: CanvasRenderingContext2D, seconds: number) => {
          target.save();
          target.globalAlpha = clamp(opacity);
          target.font = font;
          target.textBaseline = "middle";
          target.textAlign = "right";
          target.fillStyle = coral;
          const percent = totalDuration > 0 ? Math.round(clamp(seconds / totalDuration) * 100) : 0;
          target.fillText(`${percent}%`, right, contentY);
          target.restore();
        };
        if (pass) {
          pass.counter = { x, y, width: Math.ceil(right) + pad - x, height: Math.ceil(box.top + box.height) - y, paint };
        } else paint(ctx, time);
      } else {
        const activeIdx = Math.max(
          0,
          chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)),
        );
        const fs = Math.max(14 * u, fontSize * u * 0.9);
        const count = chapters.length;
        const slotW = innerW / count;

        chapters.forEach((ch, idx) => {
          const sx = innerX + idx * slotW;
          const isCurrent = idx === activeIdx;
          const isPlayed = time >= ch.end;

          if (idx > 0) {
            ctx.fillStyle = "rgba(255,255,255,0.1)";
            ctx.fillRect(sx, contentY - 11 * u, 1 * u, 22 * u);
          }

          const badgeX = sx + 10 * u;
          if (isCurrent) {
            drawGalleryMiniGrid(ctx, badgeX, contentY - 7 * u, 14 * u, coral, rust);
          } else {
            ctx.fillStyle = isPlayed ? coral : "#3E3E44";
            ctx.beginPath();
            ctx.roundRect(badgeX + 2 * u, contentY - 4 * u, 8 * u, 8 * u, 2.5 * u);
            ctx.fill();
          }

          const num = String(ch.index + 1).padStart(2, "0");
          const tx = badgeX + 20 * u;
          const maxTw = Math.max(20 * u, slotW - 36 * u);
          ctx.save();
          ctx.beginPath();
          ctx.rect(tx, box.top, maxTw, box.height);
          ctx.clip();
          ctx.font = `${isCurrent ? 700 : 500} ${fs}px ${fMain}`;
          ctx.fillStyle = isCurrent ? palette.ink : isPlayed ? "rgba(243,241,236,0.78)" : palette.muted;
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(`${num}  ${ch.title}`, tx, contentY + 0.5 * u);
          ctx.restore();
        });
      }

      if (pass) pass.head = { x: pass.edge!, paint: paintNotch };
      else paintNotch(ctx, playX);
      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const coral = accent || palette.accent;
      const rust = palette.secondary;
      const fs = size * u;
      const padX = 24 * u;
      const padY = 13 * u;
      const leftAccentW = 14 * u;
      const parsed = parseSubtitleHighlight(text);
      const gridExtra = parsed.hasHighlight ? 28 * u : 0;
      ctx.font = `600 ${fs}px ${fMain}`;

      const lines = parsed.hasHighlight
        ? [parsed.plain]
        : wrapPlain(ctx, parsed.plain, Math.max(fs * 3, maxWidth * width - padX * 2 - leftAccentW));
      const lineH = fs * Math.max(1.22, lineHeight);
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + (parsed.hasHighlight ? 22 * u : 0);
      const boxW = textW + padX * 2 + leftAccentW + gridExtra;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        // Refined dark workstation card with hairline border + 2-tone Gallery vertical accent
        ctx.shadowColor = "rgba(0,0,0,0.45)";
        ctx.shadowBlur = 16 * u;
        ctx.shadowOffsetY = 6 * u;
        ctx.fillStyle = "rgba(21, 21, 23, 0.94)";
        ctx.beginPath();
        ctx.roundRect(box.left, box.top, box.width, box.height, 12 * u);
        ctx.fill();
        ctx.shadowColor = "transparent";
        ctx.strokeStyle = "#36363B";
        ctx.lineWidth = 1.4 * u;
        ctx.stroke();

        // Dual coral/rust accent strip on left edge
        const stripH = box.height - 16 * u;
        ctx.fillStyle = coral;
        ctx.beginPath();
        ctx.roundRect(box.left + 8 * u, box.top + 8 * u, 4.5 * u, stripH * 0.62, 2.5 * u);
        ctx.fill();
        ctx.fillStyle = rust;
        ctx.beginPath();
        ctx.roundRect(box.left + 8 * u, box.top + 8 * u + stripH * 0.68, 4.5 * u, stripH * 0.32, 2.5 * u);
        ctx.fill();

        ctx.font = `600 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 22 * u : 0), 0);
          let curX = box.left + leftAccentW + (box.width - leftAccentW - gridExtra - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              const bw = w + 20 * u;
              const bh = fs * 1.16;
              ctx.fillStyle = coral;
              ctx.beginPath();
              ctx.roundRect(curX, cy - bh / 2, bw, bh, 8 * u);
              ctx.fill();
              ctx.font = `700 ${fs}px ${fMain}`;
              ctx.fillStyle = inkOn(coral);
              ctx.fillText(seg.text, curX + 10 * u, cy + 1 * u);
              ctx.font = `600 ${fs}px ${fMain}`;
              curX += bw + 4 * u;
            } else {
              ctx.fillStyle = palette.ink;
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
          drawGalleryMiniGrid(ctx, box.left + box.width - 24 * u, cy - 8 * u, 16 * u, coral, rust);
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + leftAccentW + padX
              : align === "right"
                ? box.left + box.width - padX
                : box.left + leftAccentW / 2 + box.width / 2;
          ctx.fillStyle = palette.ink;
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent }) {
      const coral = accent || palette.accent;
      const rust = palette.secondary;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.18, 0.9);
      const copy = text.trim() || "资产属性面板";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Precision rounded reticle around target + clean orthogonal elbow leader line
        const rw = 64 * u * (0.75 + 0.25 * b2);
        const rh = 44 * u * (0.75 + 0.25 * b2);
        ctx.strokeStyle = "rgba(18, 18, 20, 0.85)";
        ctx.lineWidth = 5 * u;
        ctx.beginPath();
        ctx.roundRect(tx - rw / 2, ty - rh / 2, rw, rh, 10 * u);
        ctx.stroke();

        ctx.strokeStyle = coral;
        ctx.lineWidth = 2.4 * u;
        ctx.beginPath();
        ctx.roundRect(tx - rw / 2, ty - rh / 2, rw, rh, 10 * u);
        ctx.stroke();

        // Crisp elbow connector
        const midX = bx + (tx - bx) * 0.55;
        ctx.strokeStyle = coral;
        ctx.lineWidth = 2.2 * u;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + (midX - bx) * b1, by);
        ctx.lineTo(bx + (tx - bx) * b1, by + (ty - by) * b1);
        ctx.stroke();

        drawTechPlus(ctx, tx, ty, 6 * u, coral, 1.5 * u);
      }

      const fs = 28 * u;
      ctx.font = `600 ${fs}px ${fMain}`;
      const lines = wrapPlain(ctx, copy, 340 * u);
      const textW = Math.max(96 * u, ...lines.map((l) => ctx.measureText(l).width));
      const leadW = 46 * u;
      const cardW = textW + leadW + 34 * u;
      const cardH = Math.max(58 * u, lines.length * fs * 1.25 + 26 * u);

      ctx.save();
      ctx.translate(bx, by);
      const sc = 0.92 + 0.08 * b2;
      ctx.scale(sc, sc);
      const x0 = -cardW / 2;
      const y0 = -cardH / 2;

      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 18 * u;
      ctx.shadowOffsetY = 8 * u;
      ctx.fillStyle = "rgba(22, 22, 24, 0.96)";
      ctx.beginPath();
      ctx.roundRect(x0, y0, cardW, cardH, 12 * u);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = coral;
      ctx.lineWidth = 1.6 * u;
      ctx.stroke();

      if (mode === "step") {
        // Solid coral rounded square step number
        const sq = 32 * u;
        ctx.fillStyle = coral;
        ctx.beginPath();
        ctx.roundRect(x0 + 12 * u, -sq / 2, sq, sq, 8 * u);
        ctx.fill();
        ctx.font = `800 ${18 * u}px ${fMono}`;
        ctx.fillStyle = inkOn(coral);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(badgeNumber).padStart(2, "0"), x0 + 12 * u + sq / 2, 1 * u);
      } else {
        drawGalleryMiniGrid(ctx, x0 + 15 * u, -11 * u, 22 * u, coral, rust);
      }

      ctx.font = `600 ${fs}px ${fMain}`;
      ctx.fillStyle = palette.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const lh = fs * 1.25;
      lines.forEach((line, i) => {
        ctx.fillText(line, x0 + leadW + 6 * u, y0 + (cardH - lines.length * lh) / 2 + lh * (i + 0.5));
      });
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: cardW + 12 * u, height: cardH + 12 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, accent, items }) {
      if (!items.length) return;
      const coral = accent || palette.accent;
      const rust = palette.secondary;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const chips = splitKeyChips(latest.label);

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.16), 0, 1);
      ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
      ctx.scale(0.94 + 0.06 * pop, 0.94 + 0.06 * pop);

      ctx.font = `700 ${28 * u}px ${fMain}`;
      const chipWs = chips.map((c) => Math.max(54 * u, ctx.measureText(c).width + 30 * u));
      const plusGap = 22 * u;
      const rowW = chipWs.reduce((s, w) => s + w, 0) + Math.max(0, chips.length - 1) * plusGap;
      const cardW = Math.max(210 * u, rowW + 64 * u);
      const cardH = 104 * u;
      const x0 = -cardW / 2;
      const y0 = -cardH / 2;

      ctx.shadowColor = "rgba(0,0,0,0.48)";
      ctx.shadowBlur = 18 * u;
      ctx.shadowOffsetY = 8 * u;
      ctx.fillStyle = "rgba(22, 22, 24, 0.96)";
      ctx.beginPath();
      ctx.roundRect(x0, y0, cardW, cardH, 14 * u);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "#36363C";
      ctx.lineWidth = 1.6 * u;
      ctx.stroke();

      // Top micro brand bar
      drawGalleryMiniGrid(ctx, x0 + 14 * u, y0 + 11 * u, 12 * u, coral, rust);
      ctx.font = `700 ${10.5 * u}px ${fMono}`;
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("GALLERY // KEY", x0 + 32 * u, y0 + 17 * u);
      // Glowing coral active dot
      ctx.fillStyle = coral;
      ctx.beginPath();
      ctx.arc(x0 + cardW - 18 * u, y0 + 17 * u, 4 * u, 0, Math.PI * 2);
      ctx.fill();

      // Tactile dark rounded keycaps
      let curX = -rowW / 2;
      const ky = y0 + 36 * u;
      const kh = 52 * u;
      chips.forEach((chip, i) => {
        const cw = chipWs[i];
        ctx.fillStyle = "#26262B";
        ctx.beginPath();
        ctx.roundRect(curX, ky, cw, kh, 10 * u);
        ctx.fill();
        ctx.strokeStyle = i === chips.length - 1 ? coral : "#45454D";
        ctx.lineWidth = 1.8 * u;
        ctx.stroke();
        ctx.font = `700 ${26 * u}px ${fMain}`;
        ctx.fillStyle = i === chips.length - 1 ? coral : palette.ink;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(chip, curX + cw / 2, ky + kh / 2 + 1 * u);
        curX += cw;
        if (i < chips.length - 1) {
          ctx.font = `700 ${20 * u}px ${fMono}`;
          ctx.fillStyle = palette.muted;
          ctx.fillText("+", curX + plusGap / 2, ky + kh / 2);
          curX += plusGap;
        }
      });

      ctx.restore();
    },

    measureKeystroke,
  };
}

// ============================================================================
// 6. GALLERY GRAFFITI (Gallery 涂鸦版 — 清爽扁头马克笔 × 极简 Gallery 小方块)
// ============================================================================
const GALLERY_POP_PALETTE: PackPalette = {
  accent: "#FF7D43",
  secondary: "#C8FF3D",
  surface: "#141418",
  ink: "#FFFFFF",
  accentInk: "#121214",
  muted: "#FFD84D",
};

function makeGalleryGraffitiPack(
  palette: PackPalette = GALLERY_POP_PALETTE,
  font = "Source Han Sans SC",
): StylePack {
  const fMain = fontStack(font);
  const fMono = '"Consolas","JetBrains Mono",monospace';

  const measureChapterBar = (width: number, height: number, position: "top" | "bottom", fontSize: number) => {
    const u = height / 1080;
    const h = Math.max(88 * u, fontSize * u * 3.8);
    const padX = Math.max(24 * u, width * 0.024);
    return {
      left: padX,
      top: position === "top" ? 12 * u : height - 14 * u - h,
      width: width - padX * 2,
      height: h,
    };
  };

  const measureKeystroke = (
    width: number,
    height: number,
    position: PackRenderKeystrokeArgs["position"],
    scale: number,
  ) => {
    const u = (height / 1080) * scale;
    const w = Math.min(width * 0.4, 340 * u);
    const h = 136 * u;
    const mx = 42 * (height / 1080);
    const my = 112 * (height / 1080);
    const left =
      position === "bottom-center"
        ? (width - w) / 2
        : position.endsWith("right")
          ? width - w - mx
          : mx;
    const top = position.startsWith("top") ? my : height - h - my;
    return { left, top, width: w, height: h };
  };

  return {
    id: "galleryPop",
    name: "Gallery 涂鸦",
    shortName: "G·涂鸦",
    tagline: "扁头马克笔 · 极简小方块 · 清爽手绘",
    font,
    swatches: [
      { id: "coral", label: "烈焰珊瑚橙", color: "#FF7D43" },
      { id: "lime", label: "荧光青柠", color: "#C8FF3D" },
      { id: "yellow", label: "马克笔黄", color: "#FFD84D" },
      { id: "cyan", label: "电光青蓝", color: "#35E3FF" },
    ],
    palette,

    renderTitle({ ctx, width, height, unit: u, progress, enter, variant, isChapter, badge, title, subtitle, accent }) {
      const coral = accent || palette.accent;
      const lime = palette.secondary;
      const rust = "#BC452A";
      const b1 = beat(enter, 0, 0.54);
      const b2 = beat(enter, 0.2, 0.84);
      const b3 = beat(enter, 0.36, 1.0, true);
      const hero = variant === "hero";
      const fs = (hero ? 88 : 64) * u;
      const num = (badge || (isChapter ? "01" : "")).replace(/^#/, "").trim();
      const headline = `${num ? num + " " : ""}${title.trim() || "把资产玩出花！"}`;
      const sub = (subtitle.trim() || `GALLERY // PART ${num || "01"}`).toUpperCase();

      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.font = `900 ${fs}px ${fMain}`;
      const textW = ctx.measureText(headline).width;
      const gSize = (hero ? 64 : 48) * u;
      const swipeW = Math.min(width * (hero ? 0.84 : 0.62), Math.max((hero ? 520 : 380) * u, textW + gSize + 108 * u));
      const swipeH = fs * 1.46;
      const x = hero ? (width - swipeW) / 2 : 42 * u;
      const y = hero ? (height - swipeH) / 2 : 46 * u;

      // 1. Clean energetic chisel-tip Blaze Coral marker swipe (zero stiff UI box!)
      drawMarkerSwipe(ctx, x, y, swipeW, swipeH, coral, {
        seed: hashString(headline),
        slant: -0.026,
        reveal: b1,
        bristles: 16,
      });

      // 2. Authentic Gallery 2x2 G icon + tiny neon graffiti crown on the left
      drawGalleryMark(ctx, x + 22 * u + gSize / 2, y + swipeH / 2, gSize, {
        coral: "#121216",
        rust: rust,
        sticker: true,
        tilt: -0.06,
      });
      drawGraffitiCrown(ctx, x + 22 * u + gSize * 0.44, y - 4 * u, 30 * u * b3, lime, -0.18);

      // 3. Crisp bold title swept in over the marker stroke
      const textX = x + gSize + 44 * u;
      ctx.save();
      ctx.beginPath();
      ctx.rect(textX - 10 * u, y - 20 * u, (swipeW - gSize) * b2, swipeH + 40 * u);
      ctx.clip();
      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = inkOn(coral);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(headline, textX, y + swipeH / 2 + 2 * u);
      ctx.restore();

      // 4. Clean black marker subtitle ribbon underneath + playful minimal Little Cube peeking at right!
      const subFs = (hero ? 20 : 16) * u;
      ctx.font = `800 ${subFs}px ${fMono}`;
      const subW = Math.min(swipeW * 0.78, Math.max(210 * u, ctx.measureText(sub).width + 48 * u));
      const subH = (hero ? 36 : 30) * u;
      const subX = x + gSize + 36 * u;
      const subY = y + swipeH + 6 * u;
      drawMarkerSwipe(ctx, subX, subY, subW, subH, "#121216", {
        seed: hashString(sub) + 19,
        slant: -0.018,
        reveal: b2,
        bristles: 9,
      });
      ctx.fillStyle = lime;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.globalAlpha = clamp(progress * b2);
      ctx.fillText(sub, subX + subW / 2, subY + subH / 2 + 1 * u);

      // Clean minimalist Little Cube sticker popping at right edge
      ctx.save();
      ctx.globalAlpha = clamp(progress);
      ctx.translate(x + swipeW + 12 * u, y + swipeH * 0.46 + (1 - b3) * 20 * u);
      drawDoodleSticker(ctx, "cubePoint", 0, 0, (hero ? 116 : 92) * u, { color: coral, secondary: lime });
      ctx.restore();

      ctx.restore();
      return { left: x, top: y, width: swipeW + 64 * u, height: swipeH + subH + 14 * u };
    },

    renderChapterBar({ ctx, width, height, unit: u, position, time, totalDuration, chapters, opacity, fontSize, accent, pass }) {
      const coral = accent || palette.accent;
      const lime = palette.secondary;
      const box = measureChapterBar(width, height, position, fontSize);

      ctx.save();
      ctx.globalAlpha = clamp(opacity);

      const bandH = 60 * u;
      const bandY = position === "top" ? box.top + 2 * u : box.top + box.height - bandH - 2 * u;
      const railY = position === "top" ? bandY + bandH - 18 * u : bandY + 18 * u;
      const railX = box.left + 44 * u;
      const railW = box.width - 76 * u;
      const playX = chapterRail(railX, railW, totalDuration, time, pass).cursor;
      chapterBackdrop(pass, () => {
        // Clean dark marker backing band (exact airy clarity of Neon Marker)
        drawMarkerSwipe(ctx, box.left - 12 * u, bandY, box.width + 24 * u, bandH, "rgba(12, 13, 18, 0.86)", {
          seed: 811,
          alpha: clamp(opacity),
          slant: 0,
          bristles: 10,
        });


        // Tiny Gallery G icon anchoring left edge
        drawGalleryMark(ctx, box.left + 14 * u, bandY + bandH / 2, 32 * u, { coral, rust: "#BC452A", sticker: true });

        // Clean hand-drawn unplayed track line
        ctx.strokeStyle = "rgba(255,255,255,0.42)";
        ctx.lineWidth = 4 * u;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(railX, railY);
        ctx.lineTo(railX + railW, railY);
        ctx.stroke();

        revealChapterRail(ctx, railX, playX, height, () => {
          drawMarkerSwipe(ctx, railX, railY - 6 * u, railW, 12 * u, coral, {
            seed: 512, slant: 0, bristles: 8, alpha: clamp(opacity),
          });
          drawMarkerSwipe(ctx, railX, railY - 2.5 * u, railW, 5 * u, lime, {
            seed: 518, slant: 0, bristles: 4, alpha: clamp(opacity),
          });
        });
      });

      ctx.lineCap = "round";
      const activeIdx = chapters.length
        ? Math.max(0, chapters.findIndex((c, i) => time >= c.start && (time < c.end || i === chapters.length - 1)))
        : -1;
      const fs = Math.max(15 * u, fontSize * u * 0.94);

      let lastLabelRight = -Infinity;
      chapters.forEach((ch, idx) => {
        const nx = railX + clamp(ch.start / Math.max(0.001, totalDuration)) * railW;
        const isCurrent = idx === activeIdx;
        ctx.beginPath();
        ctx.arc(nx, railY, 7 * u, 0, Math.PI * 2);
        ctx.fillStyle = "#121216";
        ctx.fill();
        ctx.lineWidth = 3 * u;
        ctx.strokeStyle = isCurrent ? lime : coral;
        ctx.stroke();

        const label = `${String(ch.index + 1).padStart(2, "0")} ${ch.title}`;
        ctx.font = `800 ${fs}px ${fMain}`;
        const lw = ctx.measureText(label).width;
        const align: CanvasTextAlign = idx === 0 ? "left" : idx === chapters.length - 1 ? "right" : "center";
        const leftEdge = align === "left" ? nx : align === "right" ? nx - lw : nx - lw / 2;
        if (leftEdge > lastLabelRight + 10 * u || isCurrent) {
          ctx.fillStyle = isCurrent ? lime : "#FFFFFF";
          ctx.textAlign = align;
          ctx.textBaseline = "middle";
          const ly = position === "top" ? railY - 22 * u : railY + 24 * u;
          ctx.fillText(label, nx, ly);
          lastLabelRight = leftEdge + lw;
        }
      });

      const skaterY = position === "top" ? railY + 22 * u : railY - 22 * u;
      const size = 68 * u;
      const bounce = { hz: 1.4, amplitude: size * 0.055, tilt: 0.06, y: skaterY };
      const paint = (target: CanvasRenderingContext2D, x: number) => {
        target.save();
        target.globalAlpha = clamp(opacity);
        drawDoodleSticker(target, "cubeSkate", x, skaterY, size, { color: coral, secondary: lime });
        target.restore();
      };
      if (pass) pass.head = { x: pass.edge!, paint, bounce };
      else {
        const wave = Math.sin(time * bounce.hz * 2 * Math.PI);
        ctx.save();
        ctx.translate(playX, skaterY - Math.abs(wave) * bounce.amplitude);
        ctx.rotate(wave * bounce.tilt);
        ctx.translate(-playX, -skaterY);
        paint(ctx, playX);
        ctx.restore();
      }
      ctx.restore();
      return box;
    },

    measureChapterBar,

    layoutSubtitle({ ctx, text, width, height, unit: u, x, y, maxWidth, size, align, lineHeight, accent }): PackSubtitleLayout {
      const coral = accent || palette.accent;
      const lime = palette.secondary;
      const fs = size * u;
      const padX = 28 * u;
      const padY = 14 * u;
      const parsed = parseSubtitleHighlight(text);
      const boltExtra = parsed.hasHighlight ? 34 * u : 0;
      ctx.font = `900 ${fs}px ${fMain}`;

      const lines = parsed.hasHighlight
        ? [parsed.plain]
        : wrapPlain(ctx, parsed.plain, Math.max(fs * 3, maxWidth * width - padX * 2));
      const lineH = fs * Math.max(1.2, lineHeight);
      const textW = Math.max(1, ...lines.map((l) => ctx.measureText(l).width)) + (parsed.hasHighlight ? 28 * u : 0);
      const boxW = textW + padX * 2 + boltExtra;
      const boxH = lines.length * lineH + padY * 2;
      const box = {
        left: x * width - boxW / 2,
        top: y * height - boxH / 2,
        width: boxW,
        height: boxH,
      };

      const draw = () => {
        ctx.save();
        // Clean charcoal chisel-tip marker swipe with thin coral bottom highlight
        drawMarkerSwipe(ctx, box.left, box.top + 4 * u, box.width - boltExtra * 0.4, box.height - 8 * u, "rgba(14, 15, 20, 0.92)", {
          seed: hashString(text),
          slant: -0.012,
          bristles: 12,
        });
        drawMarkerSwipe(ctx, box.left + 16 * u, box.top + box.height - 7 * u, box.width * 0.72, 6 * u, coral, {
          seed: hashString(text) + 7,
          slant: -0.012,
          bristles: 5,
        });

        ctx.font = `900 ${fs}px ${fMain}`;
        ctx.textBaseline = "middle";
        if (parsed.hasHighlight) {
          const cy = box.top + box.height / 2;
          const totalW =
            parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 28 * u : 0), 0);
          let curX = box.left + (box.width - boltExtra - totalW) / 2;
          ctx.textAlign = "left";
          for (const seg of parsed.segments) {
            const w = ctx.measureText(seg.text).width;
            if (seg.highlighted) {
              drawMarkerSwipe(ctx, curX - 4 * u, cy - fs * 0.64, w + 32 * u, fs * 1.28, lime, {
                seed: hashString(seg.text) + 11,
                slant: -0.035,
                bristles: 12,
              });
              ctx.fillStyle = inkOn(lime);
              ctx.fillText(seg.text, curX + 12 * u, cy + 1 * u);
              curX += w + 28 * u;
            } else {
              ctx.fillStyle = "#FFFFFF";
              ctx.fillText(seg.text, curX, cy + 1 * u);
              curX += w;
            }
          }
          drawComicBolt(ctx, box.left + box.width - 18 * u, cy - 4 * u, 28 * u, coral, 0.25, false);
        } else {
          ctx.textAlign = align;
          const anchor =
            align === "left"
              ? box.left + padX
              : align === "right"
                ? box.left + box.width - padX
                : box.left + box.width / 2;
          ctx.fillStyle = "#FFFFFF";
          lines.forEach((line, i) => {
            ctx.fillText(line, anchor, box.top + padY + lineH * (i + 0.5));
          });
        }
        ctx.restore();
      };

      return { box, draw };
    },

    renderCallout({ ctx, unit: u, progress, enter, mode, text, badgeNumber, bx, by, tx, ty, accent }) {
      const coral = accent || palette.accent;
      const lime = palette.secondary;
      const b1 = beat(enter, 0, 0.55);
      const b2 = beat(enter, 0.18, 0.88, true);
      const copy = text.trim() || "调高这里就亮了";

      ctx.save();
      ctx.globalAlpha = clamp(progress);

      if (mode === "pointer") {
        // Crisp hand-drawn neon-lime double loop + smooth coral marker arrow (Neon Marker clarity!)
        drawHandDrawnCircle(ctx, tx, ty, 54 * u, 34 * u, lime, {
          unit: u,
          reveal: b1,
          seed: hashString(copy),
          lineWidth: 5.5,
        });
        const dx = tx - bx;
        const dy = ty - by;
        const dist = Math.hypot(dx, dy) || 1;
        drawMarkerArrow(
          ctx,
          bx + (dx / dist) * 44 * u,
          by + (dy / dist) * 44 * u,
          tx - (dx / dist) * 56 * u,
          ty - (dy / dist) * 38 * u,
          coral,
          { unit: u, reveal: b1, lineWidth: 6.5 },
        );
      }

      const fs = 32 * u;
      ctx.font = `900 ${fs}px ${fMain}`;
      const display = mode === "step" ? `${String(badgeNumber).padStart(2, "0")}  ${copy}` : copy;
      const lines = wrapPlain(ctx, display, 360 * u);
      const textW = Math.max(100 * u, ...lines.map((l) => ctx.measureText(l).width));
      const sw = textW + 56 * u;
      const sh = Math.max(64 * u, lines.length * fs * 1.24 + 28 * u);

      ctx.save();
      ctx.translate(bx, by);
      // Clean dark dry-brush swipe + coral marker underline + playful mini Little Cube or pointing hand
      drawMarkerSwipe(ctx, -sw / 2, -sh / 2, sw, sh, "#121318", {
        seed: hashString(display),
        slant: -0.03,
        reveal: b2,
        bristles: 13,
      });
      drawMarkerSwipe(ctx, -sw * 0.42, sh / 2 - 4 * u, sw * 0.84, 9 * u, coral, {
        seed: hashString(display) + 33,
        slant: -0.03,
        reveal: b2,
        bristles: 6,
      });

      if (mode === "bubble") {
        drawDoodleSticker(ctx, "cubeThumbs", -sw / 2 - 22 * u, -4 * u, 68 * u * b2, {
          color: coral,
          secondary: lime,
        });
      } else if (mode === "pointer") {
        drawDoodleSticker(ctx, "pointHand", sw / 2 + 16 * u, -8 * u, 54 * u * b2, {
          color: coral,
          secondary: lime,
        });
      } else {
        drawImpactTicks(ctx, -sw / 2 - 10 * u, -sh * 0.28, 20 * u, lime, -0.45);
      }

      ctx.font = `900 ${fs}px ${fMain}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lh = fs * 1.24;
      lines.forEach((line, i) => {
        ctx.fillText(line, 0, -sh / 2 + (sh - lines.length * lh) / 2 + lh * (i + 0.5));
      });
      ctx.restore();
      ctx.restore();
      return { centerX: bx, centerY: by, width: sw + 42 * u, height: sh + 26 * u };
    },

    renderKeystroke({ ctx, width, height, position, scale, opacity, accent, items }) {
      if (!items.length) return;
      const coral = accent || palette.accent;
      const lime = palette.secondary;
      const box = measureKeystroke(width, height, position, scale);
      const u = (height / 1080) * scale;
      const latest = items[items.length - 1];
      const text = splitKeyChips(latest.label).join(" + ");

      ctx.save();
      ctx.globalAlpha = clamp(opacity * latest.alpha);
      const pop = beat(Math.min(1, latest.age / 0.16), 0, 1, true);
      ctx.translate(box.left + box.width / 2, box.top + box.height / 2);
      ctx.rotate(-0.04);
      ctx.scale(0.9 + 0.1 * pop, 0.9 + 0.1 * pop);

      ctx.font = `900 ${44 * u}px ${fMain}`;
      const tw = ctx.measureText(text).width;
      const sw = Math.max(210 * u, tw + 68 * u);
      const sh = 90 * u;

      drawMarkerSwipe(ctx, -sw / 2, -sh / 2, sw, sh, "#121318", {
        seed: hashString(text),
        slant: 0,
        bristles: 12,
      });
      drawMarkerSwipe(ctx, -sw / 2 - 8 * u, -sh / 2 - 7 * u, sw + 16 * u, 9 * u, coral, { seed: 31, slant: -0.01, bristles: 6 });
      drawMarkerSwipe(ctx, -sw / 2 - 8 * u, sh / 2 - 2 * u, sw + 16 * u, 9 * u, lime, { seed: 42, slant: 0.01, bristles: 6 });
      drawImpactTicks(ctx, -sw / 2 - 18 * u, 0, 20 * u, coral, -1.2);
      drawImpactTicks(ctx, sw / 2 + 18 * u, 0, 20 * u, lime, 1.2);

      ctx.font = `900 ${44 * u}px ${fMain}`;
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, 0, 2 * u);
      ctx.restore();
    },

    measureKeystroke,
  };
}

export const BUILTIN_PACKS: readonly StylePack[] = [
  makeAcidPack(),
  makeDoodlePack(),
  makeZinePack(),
  makeMarkerPack(),
  makeGalleryOfficialPack(),
  makeGalleryGraffitiPack(),
];

export const BUILTIN_PACK_MAP: Record<BuiltinPackId, StylePack> = {
  acid: BUILTIN_PACKS[0],
  doodle: BUILTIN_PACKS[1],
  zine: BUILTIN_PACKS[2],
  marker: BUILTIN_PACKS[3],
  gallery: BUILTIN_PACKS[4],
  galleryPop: BUILTIN_PACKS[5],
};

/** Instantiate a custom L1/L2 pack derived from any built-in pack's building blocks. */
export function instantiateCustomPack(spec: CustomPackSpec): StylePack {
  const base = BUILTIN_PACK_MAP[spec.basePack] ?? BUILTIN_PACK_MAP.marker;
  const palette: PackPalette = {
    ...base.palette,
    accent: spec.accent || base.palette.accent,
    secondary: spec.secondary || base.palette.secondary,
    surface: spec.surface || base.palette.surface,
    ink: spec.ink || base.palette.ink,
    accentInk: inkOn(spec.accent || base.palette.accent),
  };
  const font = spec.font || base.font;
  const built =
    spec.basePack === "acid"
      ? makeAcidPack(palette, font)
      : spec.basePack === "doodle"
        ? makeDoodlePack(palette, font)
        : spec.basePack === "zine"
          ? makeZinePack(palette, font)
          : spec.basePack === "gallery"
            ? makeGalleryOfficialPack(palette, font)
            : spec.basePack === "galleryPop"
              ? makeGalleryGraffitiPack(palette, font)
              : makeMarkerPack(palette, font);

  return {
    ...built,
    id: spec.id,
    name: spec.name,
    shortName: spec.shortName || spec.name.slice(0, 4),
    tagline: spec.tagline || `${base.name} · 自定义变体`,
    custom: true,
    basePackId: spec.basePack,
  };
}
