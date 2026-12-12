import { overlaySpan, type OverlaySpan } from "./overlaySamples";
export { sampleTimeAt } from "./overlaySamples";
// Subtitle track: model helpers, SRT import/export and the one renderer used by
// both the preview and the export, so what you see is what is exported.
import { uid, type BezierCurve, type ElementCurve, type Project } from "./model";
import { curveProgress } from "./stickers";
import { getStylePack } from "./packaging/registry";
import { parseSubtitleHighlight, stripSubtitleHighlight } from "./packaging/subtitleHighlight";

export type SubtitleMode = "standard" | "lyric";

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
  /** Standard single-caption mode or NetEase-style vertical scrolling lyric stream. */
  mode?: SubtitleMode;
  /** Number of visible lyric lines around the active sentence (2–5). */
  lyricVisibleLines?: number;
  /** Gap between lyric items in px at 1080p. */
  lyricGap?: number;
  /** Opacity of non-active lyric lines (0.1–0.85). */
  lyricDimOpacity?: number;
  /** Scale multiplier of the active lyric line (1.0–1.35). */
  lyricActiveScale?: number;
  /** Vertical edge fade strength (0–1). */
  lyricFadeHeight?: number;
  /** Smooth scroll transition duration in seconds when advancing lines. */
  lyricScrollDuration?: number;
  /** Easing curve for lyric scroll transitions. */
  lyricCurve?: ElementCurve;
  lyricCustomCurve?: BezierCurve;
  /** Unified style pack id ("acid" | "doodle" | "zine" | "marker" | custom). */
  packId?: string;
  /** Optional accent color override for the active style pack. */
  packAccent?: string;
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
  mode: "standard",
  lyricVisibleLines: 3,
  lyricGap: 18,
  lyricDimOpacity: 0.36,
  lyricActiveScale: 1.12,
  lyricFadeHeight: 0.65,
  lyricScrollDuration: 0.32,
  lyricCurve: "swift",
};

/** Built-in fonts first; installed fonts are appended by the font picker. */
export const BUNDLED_FONTS = [
  { family: "Source Han Sans SC", label: "思源黑体" },
  { family: "Smiley Sans", label: "得意黑" },
  { family: "DogSCPuHui", label: "阿里巴巴普惠体" },
] as const;

type FontProject = Pick<Project, "subtitleStyle" | "subtitles" | "overlays" | "activePackId" | "chapterBar" | "keystrokeHud">;

/** Shared by the paused canvas invalidation key and the export font barrier. */
export function overlayFonts(project: FontProject) {
  const wanted = new Set<string>();
  const packIds = new Set([project.activePackId, project.subtitleStyle?.packId, project.chapterBar?.packId,
    project.keystrokeHud?.packId, ...(project.overlays ?? []).map(o => o.packId)]);
  const packed = project.overlays?.some(o => (o.kind === "callout" && o.graphic) || o.packId)
    || project.activePackId || project.subtitleStyle?.packId || project.chapterBar?.packId || project.keystrokeHud?.packId;
  if (packed || project.overlays?.length || project.chapterBar?.enabled || project.keystrokeHud?.enabled) {
    wanted.add(`500 32px ${fontStack("Source Han Sans SC")}`);
    wanted.add(`800 32px ${fontStack("Source Han Sans SC")}`);
  }
  if (packed) {
    wanted.add(`800 32px ${fontStack("Smiley Sans")}`);
    wanted.add(`800 32px ${fontStack("DogSCPuHui")}`);
  }
  for (const subtitle of (project.subtitles as Subtitle[] | undefined) || []) {
    const style = subtitleStyle(project, subtitle);
    packIds.add(style.packId);
    wanted.add(`${style.weight} 32px ${fontStack(style.font)}`);
  }
  for (const id of packIds) {
    const pack = getStylePack(id);
    if (pack?.font) wanted.add(`800 32px ${fontStack(pack.font)}`);
  }
  return [...wanted];
}

export async function loadSubtitleFonts(project: FontProject) {
  const fonts = (globalThis.document as Document | undefined)?.fonts;
  if (!fonts) return;
  // Probe CJK and Latin glyph coverage independently of the interface language.
  const probe = String.fromCodePoint(0x5b57, 0x5e55) + "Aa";
  await Promise.all(overlayFonts(project).map(font => fonts.load(font, probe).catch(() => [])));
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

/** Keep later cues fixed. At an occupied boundary, select the existing cue. */
export function insertSubtitleAt(project: Project, time: number): Subtitle {
  const start = Math.max(0, time);
  const list = project.subtitles ??= [];
  const existing = list.find(item => Math.abs(item.start - start) < 1e-6);
  if (existing) return existing;
  let end = Infinity;
  for (const item of list) {
    if (item.start > start) end = Math.min(end, item.start);
    else if (item.start + item.duration > start) item.duration = start - item.start;
  }
  const created = makeSubtitle(start, start + 3);
  if (Number.isFinite(end)) created.duration = end - start;
  list.push(created);
  return created;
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
    .map((item, index) => `${index + 1}\n${srtTime(item.start)} --> ${srtTime(item.start + item.duration)}\n${stripSubtitleHighlight(item.text.trim())}\n`)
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
  if (style.packId) {
    const pack = getStylePack(style.packId);
    if (pack) {
      return pack.layoutSubtitle({
        ctx,
        text,
        width,
        height,
        unit,
        x: style.x,
        y: style.y,
        maxWidth: style.maxWidth,
        size: style.size,
        weight: style.weight,
        align: style.align,
        lineHeight: style.lineHeight,
        accent: style.packAccent,
      });
    }
  }
  const parsed = parseSubtitleHighlight(text);
  const display = parsed.plain;
  const size = style.size * unit, padding = style.background ? style.padding * unit : 0;
  ctx.font = `${style.weight} ${size}px ${fontStack(style.font)}`;
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${style.letterSpacing * unit}px`;
  const lines = parsed.hasHighlight ? [display] : wrap(ctx, display, Math.max(size, style.maxWidth * width - padding * 2));
  const lineHeight = size * style.lineHeight;
  const hiExtra = parsed.hasHighlight ? 14 * unit : 0;
  const textWidth = Math.max(1, ...lines.map(line => ctx.measureText(line).width)) + hiExtra;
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
    if (parsed.hasHighlight) {
      const cy = box.top + boxHeight / 2;
      const totalW = parsed.segments.reduce((s, seg) => s + ctx.measureText(seg.text).width + (seg.highlighted ? 14 * unit : 0), 0);
      let curX = style.align === "left" ? box.left + padding : style.align === "right" ? box.left + boxWidth - padding - totalW : box.left + (boxWidth - totalW) / 2;
      ctx.textAlign = "left";
      for (const seg of parsed.segments) {
        const w = ctx.measureText(seg.text).width;
        if (seg.highlighted) {
          ctx.fillStyle = style.packAccent || "#D8FF1F";
          ctx.beginPath();
          ctx.roundRect(curX, cy - size * 0.58, w + 14 * unit, size * 1.16, 6 * unit);
          ctx.fill();
          ctx.fillStyle = "#101216";
          ctx.fillText(seg.text, curX + 7 * unit, cy);
          curX += w + 14 * unit;
        } else {
          if (style.shadow) { ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = style.shadowBlur * unit; ctx.shadowOffsetY = 2 * unit; }
          if (style.strokeWidth > 0) {
            ctx.lineJoin = "round";
            ctx.lineWidth = style.strokeWidth * 2 * unit;
            ctx.strokeStyle = style.strokeColor;
            ctx.strokeText(seg.text, curX, cy);
            ctx.shadowColor = "transparent";
          }
          ctx.fillStyle = style.color;
          ctx.fillText(seg.text, curX, cy);
          ctx.shadowColor = "transparent";
          curX += w;
        }
      }
      ctx.restore();
      return;
    }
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

// Timeline transactions replace the immutable subtitle list. Sort once for
// every version, then seek directly to the last cue starting at or before t.
const lyricOrders = new WeakMap<readonly Subtitle[], Subtitle[]>();
function orderedLyrics(items: readonly Subtitle[] | undefined) {
  if (!items) return [];
  let sorted = lyricOrders.get(items);
  if (!sorted) {
    sorted = items.filter(item => item.text.trim() && item.duration > 0).sort((a,b) => a.start - b.start);
    lyricOrders.set(items, sorted);
  }
  return sorted;
}

export interface LyricStreamState {
  ordered: Subtitle[];
  scrollIndex: number;
  activeIndex: number;
  box: SubtitleBox;
}

/**
 * Evaluate continuous NetEase-style lyric scroll position at `time`.
 * Smoothly eases from previous item index to current item index over `lyricScrollDuration`.
 */
export function evaluateLyricStream(
  subtitles: readonly Subtitle[] | undefined,
  style: SubtitleStyle,
  time: number,
  width: number,
  height: number,
): LyricStreamState | null {
  const ordered = orderedLyrics(subtitles);
  if (!ordered.length) return null;
  const last = ordered[ordered.length - 1];
  if (time < ordered[0].start || time >= last.start + last.duration) return null;
  let lo=0, hi=ordered.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (ordered[mid].start<=time) lo=mid+1;
    else hi=mid;
  }
  const activeIndex=lo-1;

  const scrollDur = Math.max(0, style.lyricScrollDuration ?? 0.32);
  let scrollIndex = activeIndex;
  if (activeIndex > 0 && scrollDur > 0.001) {
    const elapsed = time - ordered[activeIndex].start;
    if (elapsed >= 0 && elapsed < scrollDur) {
      const eased = curveProgress(
        style.lyricCurve ?? "swift",
        elapsed / scrollDur,
        style.lyricCustomCurve,
      );
      scrollIndex = activeIndex - 1 + eased;
    }
  }

  const unit = height / 1080;
  const visibleLines = Math.max(2, Math.min(5, Math.round(style.lyricVisibleLines ?? 3)));
  const size = style.size * unit;
  const gap = (style.lyricGap ?? 18) * unit;
  const rowPitch = size * style.lineHeight + gap;
  const pad = style.background ? style.padding * unit : 8 * unit;
  const boxWidth = Math.max(size * 4, style.maxWidth * width);
  const boxHeight = visibleLines * rowPitch + pad * 2;
  const box: SubtitleBox = {
    left: Math.max(0, Math.min(width - boxWidth, style.x * width - boxWidth / 2)),
    top: Math.max(0, Math.min(height - boxHeight, style.y * height - boxHeight / 2)),
    width: boxWidth,
    height: boxHeight,
  };
  return { ordered, scrollIndex, activeIndex, box };
}

/**
 * Draw NetEase-style vertical scrolling lyric stream with active-line emphasis and
 * top/bottom soft alpha falloff. Used by both live preview and GPU export.
 */
export function drawLyricStream(
  ctx: CanvasRenderingContext2D,
  subtitles: readonly Subtitle[] | undefined,
  style: SubtitleStyle,
  time: number,
  width: number,
  height: number,
  skipId?: string,
): SubtitleBox | null {
  const state = evaluateLyricStream(subtitles, style, time, width, height);
  if (!state) return null;
  const { ordered, scrollIndex, box } = state;
  const unit = height / 1080;
  const visibleLines = Math.max(2, Math.min(5, Math.round(style.lyricVisibleLines ?? 3)));
  const baseSize = style.size * unit;
  const activeScale = Math.max(1, Math.min(1.4, style.lyricActiveScale ?? 1.12));
  const dimOpacity = Math.max(0.08, Math.min(0.9, style.lyricDimOpacity ?? 0.36));
  const fadeStrength = Math.max(0, Math.min(1, style.lyricFadeHeight ?? 0.65));
  const gap = (style.lyricGap ?? 18) * unit;
  const rowPitch = baseSize * style.lineHeight + gap;
  const pad = style.background ? style.padding * unit : 8 * unit;
  // Place active line slightly below vertical center (or near bottom-third for 3+ lines)
  // so previous lines scroll upward and fade out gracefully like a lyric stream.
  const activeAnchorY =
    box.top + pad + (visibleLines >= 3 ? (visibleLines - 1.5) : (visibleLines - 1) * 0.5 + 0.5) * rowPitch;

  ctx.save();
  // Optional translucent glass/card backdrop behind the lyric viewport
  if (style.background && style.backgroundOpacity > 0) {
    ctx.globalAlpha = Math.max(0, Math.min(1, style.backgroundOpacity));
    ctx.fillStyle = style.backgroundColor;
    ctx.beginPath();
    const r = Math.min(style.radius * unit, box.height / 2, box.width / 2);
    ctx.roundRect(box.left, box.top, box.width, box.height, r);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Clip text neatly inside the lyric viewport
  ctx.beginPath();
  ctx.rect(box.left, box.top, box.width, box.height);
  ctx.clip();

  const innerMaxW = Math.max(baseSize * 2, box.width - pad * 2);
  const anchorX =
    style.align === "left"
      ? box.left + pad
      : style.align === "right"
        ? box.left + box.width - pad
        : box.left + box.width / 2;
  ctx.textBaseline = "middle";
  ctx.textAlign = style.align;

  const minI = Math.max(0, Math.floor(scrollIndex) - visibleLines - 1);
  const maxI = Math.min(ordered.length - 1, Math.ceil(scrollIndex) + visibleLines + 1);
  for (let i = minI; i <= maxI; i++) {
    const item = ordered[i];
    if (item.id === skipId) continue;
    const rel = i - scrollIndex;
    const dist = Math.abs(rel);
    const centerY = activeAnchorY + rel * rowPitch;
    if (centerY < box.top - rowPitch || centerY > box.top + box.height + rowPitch) continue;

    // Proximity weight: 1 at active line, smoothly drops to 0 for neighbor lines
    const focus = Math.max(0, 1 - dist);
    const scale = 1 + (activeScale - 1) * focus;
    const itemSize = baseSize * scale;
    const itemWeight = focus > 0.5 ? Math.min(900, style.weight + 100) : Math.max(300, style.weight - 100);

    // Edge fade near top & bottom of the lyric viewport
    let edgeFade = 1;
    if (fadeStrength > 0.01) {
      const fadeZone = Math.max(rowPitch * 0.85, box.height * 0.34 * fadeStrength);
      const topDist = centerY - box.top;
      const bottomDist = box.top + box.height - centerY;
      edgeFade = Math.max(0, Math.min(1, Math.min(topDist, bottomDist) / fadeZone));
      edgeFade = edgeFade * edgeFade * (3 - 2 * edgeFade);
    }
    const baseAlpha = dimOpacity + (1 - dimOpacity) * focus;
    const alpha = Math.max(0, Math.min(1, baseAlpha * edgeFade));
    if (alpha <= 0.01) continue;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `${itemWeight} ${itemSize}px ${fontStack(style.font)}`;
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${style.letterSpacing * unit}px`;
    const wrapped = wrap(ctx, item.text.trim(), innerMaxW);
    const shownLine = wrapped.length > 1 ? `${wrapped[0]}…` : wrapped[0] || "";
    if (style.shadow) {
      ctx.shadowColor = "rgba(0,0,0,0.65)";
      ctx.shadowBlur = style.shadowBlur * unit;
      ctx.shadowOffsetY = 2 * unit;
    }
    if (style.strokeWidth > 0) {
      ctx.lineJoin = "round";
      ctx.lineWidth = style.strokeWidth * 2 * unit;
      ctx.strokeStyle = style.strokeColor;
      ctx.strokeText(shownLine, anchorX, centerY);
      ctx.shadowColor = "transparent";
    }
    ctx.fillStyle = style.color;
    ctx.fillText(shownLine, anchorX, centerY);
    ctx.restore();
  }
  ctx.restore();
  return box;
}

/** Draw every subtitle active at `time` onto a cleared canvas context. */
export function drawSubtitles(ctx: CanvasRenderingContext2D, project: Project, time: number, width: number, height: number, skipId?: string) {
  const trackStyle = subtitleStyle(project);
  if (trackStyle.mode === "lyric") {
    drawLyricStream(ctx, project.subtitles as Subtitle[] | undefined, trackStyle, time, width, height, skipId);
    return;
  }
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

/** Identical lyric transition samples in both viewers and the export manifest. */
export function lyricSpans(items: Subtitle[], style: SubtitleStyle, total: number, fps: number) {
  const ordered = orderedLyrics(items);
  if (!ordered.length) return [];
  const last = ordered[ordered.length - 1];
  const lastEnd = Math.min(total, last.start + last.duration);
  const scrollDur = Math.max(0, style.lyricScrollDuration ?? 0.32);
  const spans: OverlaySpan[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const start = ordered[i].start;
    const end = Math.min(lastEnd, ordered[i+1]?.start ?? lastEnd);
    if (end <= start) continue;
    const settled = i && scrollDur > 0.001 ? Math.min(end, start + scrollDur) : start;
    if (settled > start) spans.push(overlaySpan(start, settled, fps));
    if (end > settled) spans.push(overlaySpan(settled, end));
  }
  return spans;
}
