// Subtitle track: model helpers, SRT import/export and the one renderer used by
// both the preview and the export, so what you see is what is exported.
import { uid, type Project } from "./model";

export interface SubtitleStyle {
  font: string;
  /** Font size in pixels at a 1080-pixel-high frame. */
  size: number;
  weight: number;
  letterSpacing: number;
  lineHeight: number;
  align: "left" | "center" | "right";
  color: string;
  strokeWidth: number;
  strokeColor: string;
  background: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  padding: number;
  radius: number;
  shadow: boolean;
  shadowBlur: number;
  /** Box centre, as fractions of the frame. */
  x: number;
  y: number;
  /** Maximum line width as a fraction of the frame width. */
  maxWidth: number;
}
export interface Subtitle {
  id: string;
  start: number;
  duration: number;
  text: string;
  /** Always 0; keeps the shape shared by timeline effect items. */
  transition: number;
  /** Per-subtitle overrides of the track style. */
  style?: Partial<SubtitleStyle>;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  font: "Source Han Sans SC", size: 54, weight: 600, letterSpacing: 0, lineHeight: 1.3, align: "center",
  color: "#ffffff", strokeWidth: 0, strokeColor: "#000000",
  background: true, backgroundColor: "#000000", backgroundOpacity: 0.55, padding: 14, radius: 10,
  shadow: false, shadowBlur: 8, x: 0.5, y: 0.88, maxWidth: 0.8,
};

/** Built-in fonts first; installed fonts are appended by the font picker. */
export const BUNDLED_FONTS = [
  { family: "Source Han Sans SC", label: "思源黑体" },
  { family: "Smiley Sans", label: "得意黑" },
  { family: "DogSCPuHui", label: "阿里巴巴普惠体" },
] as const;

/** Make sure every font a set of subtitles uses is loaded before drawing to a canvas. */
export async function loadSubtitleFonts(project: Pick<Project, "subtitleStyle" | "subtitles">) {
  const fonts = (globalThis.document as Document | undefined)?.fonts;
  if (!fonts) return;
  const wanted = new Set<string>();
  for (const subtitle of (project.subtitles as Subtitle[] | undefined) || []) {
    const style = subtitleStyle(project, subtitle);
    wanted.add(`${style.weight} 32px ${fontStack(style.font)}`);
  }
  await Promise.all([...wanted].map(font => fonts.load(font, String.fromCodePoint(0x5b57, 0x5e55) + "Aa").catch(() => [])));
}
const FALLBACK = '"Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
export const fontStack = (family: string) => `"${family.replace(/"/g, "")}", ${FALLBACK}`;

export function subtitleStyle(project: Pick<Project, "subtitleStyle">, subtitle?: Pick<Subtitle, "style">): SubtitleStyle {
  return { ...DEFAULT_SUBTITLE_STYLE, ...(project.subtitleStyle as Partial<SubtitleStyle> | undefined), ...subtitle?.style };
}

/** An explicit all-subtitles edit replaces only the fields being edited. */
export function applySubtitleStyle(project: Project, id: string | undefined, patch: Partial<SubtitleStyle>) {
  if (id !== undefined) {
    const item = project.subtitles?.find(value => value.id === id);
    if (item) item.style = { ...item.style, ...patch };
    return;
  }
  project.subtitleStyle = { ...project.subtitleStyle, ...patch };
  const keys = Object.keys(patch) as (keyof SubtitleStyle)[];
  for (const item of project.subtitles ?? []) {
    if (!item.style) continue;
    for (const key of keys) delete item.style[key];
    if (!Object.keys(item.style).length) delete item.style;
  }
}

export function makeSubtitle(time: number, timelineDuration: number, text = ""): Subtitle {
  const room = timelineDuration > time ? timelineDuration - time : 3;
  return { id: uid(), start: Math.max(0, time), duration: Math.max(0.3, Math.min(3, room)), text, transition: 0 };
}

export function activeSubtitles(subtitles: readonly Subtitle[] | undefined, time: number) {
  return (subtitles || []).filter(item => time >= item.start && time < item.start + item.duration && item.text.trim());
}

// ---------- SRT ----------
const srtTime = (seconds: number) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
};
export function toSrt(subtitles: readonly Subtitle[]) {
  return [...subtitles].sort((a, b) => a.start - b.start).filter(item => item.text.trim())
    .map((item, index) => `${index + 1}\n${srtTime(item.start)} --> ${srtTime(item.start + item.duration)}\n${item.text.trim()}\n`)
    .join("\n");
}
export function parseSrt(text: string): Subtitle[] {
  const parse = (value: string) => {
    const match = value.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/);
    if (!match) return null;
    const [, h, m, s, ms] = match;
    return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, "0")) / 1000;
  };
  const result: Subtitle[] = [];
  for (const block of text.replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n").filter((line, index) => index > 0 || line.trim());
    const timing = lines.findIndex(line => line.includes("-->"));
    if (timing < 0) continue;
    const [from, to] = lines[timing].split("-->");
    const start = parse(from), end = parse(to.split(/\s+/).filter(Boolean)[0] || "");
    const body = lines.slice(timing + 1).join("\n").replace(/<[^>]+>/g, "").trim();
    if (start === null || end === null || end <= start || !body) continue;
    result.push({ id: uid(), start, duration: end - start, text: body, transition: 0 });
  }
  return result;
}

// ---------- Rendering ----------
export interface SubtitleBox { left: number; top: number; width: number; height: number }

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    // CJK wraps per character; other scripts break at spaces when possible.
    for (const token of paragraph.match(/[　-鿿＀-￯]|[^\s　-鿿＀-￯]+|\s+/g) || [""]) {
      if (ctx.measureText(line + token).width <= maxWidth) {
        line += token;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = token.trimStart();
      if (ctx.measureText(line).width <= maxWidth) continue;
      // Break an oversized word or URL only at complete graphemes.
      const parts = new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(line);
      line = "";
      for (const {segment} of parts) {
        if (line && ctx.measureText(line + segment).width > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += segment;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Lay out a subtitle on a frame of `width`×`height` pixels; returns the box and the draw call. */
export function layoutSubtitle(ctx: CanvasRenderingContext2D, text: string, style: SubtitleStyle, width: number, height: number) {
  const unit = height / 1080;
  const size = style.size * unit, padding = style.background ? style.padding * unit : 0;
  ctx.font = `${style.weight} ${size}px ${fontStack(style.font)}`;
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${style.letterSpacing * unit}px`;
  const lines = wrap(ctx, text, Math.max(size, style.maxWidth * width - padding * 2));
  const lineHeight = size * style.lineHeight;
  const textWidth = Math.max(1, ...lines.map(line => ctx.measureText(line).width));
  const boxWidth = textWidth + padding * 2, boxHeight = lines.length * lineHeight + padding * 2;
  const box: SubtitleBox = {
    left: style.x * width - boxWidth / 2,
    top: style.y * height - boxHeight / 2,
    width: boxWidth, height: boxHeight,
  };
  const draw = () => {
    ctx.save();
    if (style.background && style.backgroundOpacity > 0) {
      ctx.globalAlpha = Math.max(0, Math.min(1, style.backgroundOpacity));
      ctx.fillStyle = style.backgroundColor;
      ctx.beginPath();
      const r = Math.min(style.radius * unit, boxHeight / 2, boxWidth / 2);
      ctx.roundRect(box.left, box.top, boxWidth, boxHeight, r);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.textBaseline = "middle";
    ctx.textAlign = style.align;
    const anchor = style.align === "left" ? box.left + padding : style.align === "right" ? box.left + boxWidth - padding : box.left + boxWidth / 2;
    lines.forEach((line, index) => {
      const y = box.top + padding + lineHeight * (index + 0.5);
      if (style.shadow) { ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = style.shadowBlur * unit; ctx.shadowOffsetY = 2 * unit; }
      if (style.strokeWidth > 0) {
        ctx.lineJoin = "round";
        ctx.lineWidth = style.strokeWidth * 2 * unit;
        ctx.strokeStyle = style.strokeColor;
        ctx.strokeText(line, anchor, y);
        ctx.shadowColor = "transparent";
      }
      ctx.fillStyle = style.color;
      ctx.fillText(line, anchor, y);
      ctx.shadowColor = "transparent";
    });
    ctx.restore();
  };
  return { box, draw };
}

/** Draw every subtitle active at `time` onto a cleared canvas context. */
export function drawSubtitles(ctx: CanvasRenderingContext2D, project: Project, time: number, width: number, height: number, skipId?: string) {
  for (const subtitle of activeSubtitles(project.subtitles as Subtitle[] | undefined, time)) {
    if (subtitle.id === skipId) continue;
    layoutSubtitle(ctx, subtitle.text, subtitleStyle(project, subtitle), width, height).draw();
  }
}

/** Time ranges over which the set of visible subtitles is constant (gaps included). */
export function subtitleIntervals(subtitles: readonly Subtitle[] | undefined, total: number) {
  const visible = (subtitles || []).filter(item => item.text.trim() && item.duration > 0 && item.start < total);
  const cuts = [...new Set([0, total, ...visible.flatMap(item => [item.start, Math.min(total, item.start + item.duration)])])]
    .filter(time => time >= 0 && time <= total).sort((a, b) => a - b);
  const intervals: { start: number; end: number; ids: string[] }[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const start = cuts[i], end = cuts[i + 1];
    if (end - start < 1e-4) continue;
    const middle = (start + end) / 2;
    const ids = visible.filter(item => middle >= item.start && middle < item.start + item.duration).map(item => item.id);
    const last = intervals[intervals.length - 1];
    if (last && last.ids.join() === ids.join()) last.end = end;
    else intervals.push({ start, end, ids });
  }
  return intervals;
}
