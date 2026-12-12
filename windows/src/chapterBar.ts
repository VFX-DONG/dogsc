import { totalDuration, type Project } from "./model";
import { getStylePack } from "./packaging/registry";
import {
  drawPlayheadSticker,
  PLAYHEAD_STICKERS,
  type BuiltinPlayheadStickerId,
} from "./playheadStickers";
import { fontStack } from "./subtitles";
import { recordingMarkerRows } from "./timelineAssistModel";
import { t } from "./i18n";

export type ChapterBarStyleId =
  | "bilibili"
  | "steps"
  | "creator"
  | "macaron"
  | "glass"
  | "cinema"
  | "editorial"
  | "minimal";

export type ChapterBarCategory = "clean" | "cartoon" | "tech";

export interface ChapterBarSettings {
  enabled: boolean;
  position: "top" | "bottom";
  style: ChapterBarStyleId;
  opacity: number;
  /** Label font size in pixels at a 1080p frame. */
  fontSize: number;
  /** Primary filled/active bar color (overrides preset default when set). */
  fillColor?: string;
  /** Remaining/unplayed track color (overrides preset default when set). */
  trackColor?: string;
  /** Playhead sticker preset id ("none" | "shiba" | "smiley" | "monster" | "cat" | "star"). */
  sticker?: BuiltinPlayheadStickerId;
  /** Optional user-uploaded PNG/WebP sticker path or DataURL used as playhead. */
  customSticker?: string;
  /** Sticker scale multiplier (0.6–2.0). */
  stickerScale?: number;
  /** Sticker vertical alignment relative to bar: "peek" (rests on top) or "center" (rides centered). */
  stickerPlacement?: "peek" | "center";
  /** Unified style pack id ("acid" | "doodle" | "zine" | "marker" | custom). */
  packId?: string;
}

export interface ChapterBarPresetDef {
  id: ChapterBarStyleId;
  label: string;
  description: string;
  category: ChapterBarCategory;
  swatch: string;
  defaults: Partial<ChapterBarSettings>;
}

/**
 * Extensible chapter progress bar preset registry covering Clean, Cartoon/Creator, and Tech styles.
 */
export const CHAPTER_BAR_PRESETS: readonly ChapterBarPresetDef[] = [
  {
    id: "bilibili",
    label: "B站贴底分节",
    description: "简洁 · 竖线分节 + 清爽高亮",
    category: "clean",
    swatch: "linear-gradient(90deg, #38bdf8 0%, #38bdf8 42%, #2b323d 42%, #2b323d 100%)",
    defaults: {
      style: "bilibili",
      fillColor: "#38bdf8",
      trackColor: "#2c3340",
      sticker: "none",
      fontSize: 21,
      opacity: 0.94,
    },
  },
  {
    id: "steps",
    label: "步骤节点打卡",
    description: "卡通 · 勾选完成 + 序号节点",
    category: "cartoon",
    swatch: "linear-gradient(90deg, #74d99f 0%, #74d99f 52%, #f4f1e6 52%, #f4f1e6 100%)",
    defaults: {
      style: "steps",
      fillColor: "#6fd69b",
      trackColor: "#f4f0e4",
      sticker: "none",
      fontSize: 20,
      opacity: 0.96,
    },
  },
  {
    id: "creator",
    label: "撞色色条 + 贴纸",
    description: "卡通 · 暖白珊瑚双色 + 柴犬探头",
    category: "cartoon",
    swatch: "linear-gradient(90deg, #fff5e1 0%, #fff5e1 50%, #f57d76 50%, #f57d76 100%)",
    defaults: {
      style: "creator",
      fillColor: "#fff4df",
      trackColor: "#f57d76",
      sticker: "shiba",
      stickerPlacement: "peek",
      stickerScale: 1.0,
      fontSize: 20,
      opacity: 0.96,
    },
  },
  {
    id: "macaron",
    label: "马卡龙双色胶囊",
    description: "卡通 · 晴蓝蜜桃 + 萌系小怪兽",
    category: "cartoon",
    swatch: "linear-gradient(90deg, #8fd3fe 0%, #8fd3fe 55%, #f7b89c 55%, #f7b89c 100%)",
    defaults: {
      style: "macaron",
      fillColor: "#89d0fc",
      trackColor: "#f7b89c",
      sticker: "monster",
      stickerPlacement: "peek",
      stickerScale: 1.0,
      fontSize: 20,
      opacity: 0.96,
    },
  },
  {
    id: "editorial",
    label: "杂志单色极简",
    description: "简洁 · 大序号 + 纯净黑白细轨",
    category: "clean",
    swatch: "linear-gradient(90deg, #f5f5f5 0%, #f5f5f5 48%, #40444d 48%, #40444d 100%)",
    defaults: {
      style: "editorial",
      fillColor: "#ffffff",
      trackColor: "#484d57",
      sticker: "none",
      fontSize: 20,
      opacity: 0.94,
    },
  },
  {
    id: "glass",
    label: "毛玻璃悬浮胶囊",
    description: "科技 · Apple 风半透明分段",
    category: "tech",
    swatch: "linear-gradient(90deg, #5d97f5 0%, #6ea2f5 46%, #1f2634 46%, #1f2634 100%)",
    defaults: {
      style: "glass",
      fillColor: "#6ea2f5",
      trackColor: "#1d2330",
      sticker: "none",
      fontSize: 21,
      opacity: 0.92,
    },
  },
  {
    id: "cinema",
    label: "流光细轨胶囊",
    description: "科技 · 蓝紫渐变细轨 + 浮标",
    category: "tech",
    swatch: "linear-gradient(90deg, #60a5fa 0%, #a78bfa 50%, #2d3240 50%, #2d3240 100%)",
    defaults: {
      style: "cinema",
      fillColor: "#6ea2f5",
      trackColor: "#333948",
      sticker: "none",
      fontSize: 19,
      opacity: 0.94,
    },
  },
];

export const DEFAULT_CHAPTER_BAR: ChapterBarSettings = {
  enabled: false,
  position: "bottom",
  style: "bilibili",
  opacity: 0.94,
  fontSize: 21,
  fillColor: "#38bdf8",
  trackColor: "#2c3340",
  sticker: "none",
  stickerScale: 1,
  stickerPlacement: "peek",
};

export interface ChapterSegment {
  index: number;
  title: string;
  start: number;
  end: number;
  color?: string;
}

export function chapterBarOf(project: Project | null): ChapterBarSettings {
  const raw = (project as (Project & { chapterBar?: Partial<ChapterBarSettings> }) | null)?.chapterBar;
  return { ...DEFAULT_CHAPTER_BAR, ...raw };
}

/**
 * Derive chapters on the complete output clock, including empty video spans.
 */
export function buildChapters(project: Project | null): ChapterSegment[] {
  if (!project) return [];
  const total = totalDuration(project);
  if (total <= 0) return [];
  const rows = recordingMarkerRows(project);
  if (!rows.length) return [];

  const byId = new Map(project.markers.map(m => [m.id, m]));
  const points: Array<{ time: number; title: string; color?: string }> = [];
  for (const row of rows) {
    if (row.outputTime >= total - 1e-9) continue;
    const marker = byId.get(row.markerId);
    const title = marker?.name?.trim() || t("章节 {n}", { n: row.number });
    if (points.length && Math.abs(points[points.length - 1].time - row.outputTime) < 1e-9) {
      points[points.length - 1] = { time: row.outputTime, title, color: marker?.color };
    } else {
      points.push({ time: row.outputTime, title, color: marker?.color });
    }
  }
  if (!points.length || points[0].time > 1e-9) {
    points.unshift({ time: 0, title: t("开场") });
  } else {
    points[0].time = 0;
  }

  const chapters: ChapterSegment[] = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i].time;
    const end = i + 1 < points.length ? points[i + 1].time : total;
    if (end <= start) continue;
    chapters.push({
      index: chapters.length,
      title: points[i].title,
      start,
      end,
      color: points[i].color,
    });
  }
  return chapters;
}

export function hasChapterBar(project: Project | null): boolean {
  if (!project) return false;
  const bar = chapterBarOf(project);
  if (!bar.enabled) return false;
  // Unified style packs & pure color-bar + sticker presets work even before adding markers!
  if (bar.packId || bar.style === "creator" || bar.style === "macaron") {
    return totalDuration(project) > 0;
  }
  return buildChapters(project).length > 0;
}

function formatPlatformTimestamp(seconds: number, useHours: boolean): string {
  const whole = Math.max(0, Math.floor(seconds + 1e-6));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (useHours || h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export async function copyDirectoryText(text:string) {
  if(!navigator.clipboard?.writeText)throw Error(t("无法访问剪贴板"));
  await navigator.clipboard.writeText(text);
}

export function formatChapterDirectory(project: Project | null): string {
  const chapters = buildChapters(project);
  if (!project) return "";
  const total = totalDuration(project);
  const useHours = total >= 3600;
  // An end bookmark has a directory timestamp but no drawable chapter span.
  const terminal = recordingMarkerRows(project).filter(row => row.outputTime >= total - 1e-9).pop();
  if (terminal) {
    const marker = project.markers.find(m => m.id === terminal.markerId);
    const title = marker?.name?.trim() || t("章节 {n}", { n: terminal.number });
    chapters.push({ index: chapters.length, start: total, end: total, title });
  }
  // Platform chapter lists require distinct whole-second timestamps.
  const lines = new Map<string, string>();
  for (const ch of chapters) lines.set(formatPlatformTimestamp(ch.start, useHours), ch.title);
  return Array.from(lines, ([stamp, title]) => stamp + " " + title).join("\n");
}

function hasActiveSticker(settings: ChapterBarSettings): boolean {
  return Boolean(settings.customSticker || (settings.sticker && settings.sticker !== "none"));
}

export function chapterBarRect(
  settings: ChapterBarSettings,
  width: number,
  height: number,
): { left: number; top: number; width: number; height: number } {
  if (settings.packId) {
    const pack = getStylePack(settings.packId);
    if (pack) return pack.measureChapterBar(width, height, settings.position, settings.fontSize);
  }
  const unit = height / 1080;
  const isFullEdge = settings.style === "bilibili";
  const marginX = isFullEdge ? 0 : Math.round(width * 0.04);
  const marginY = isFullEdge ? 0 : Math.round(20 * unit);
  const barWidth = Math.max(120, width - marginX * 2);
  const stickerRoom = hasActiveSticker(settings)
    ? Math.round(54 * unit * (settings.stickerScale ?? 1))
    : 0;
  const baseH =
    settings.style === "bilibili"
      ? Math.round((settings.fontSize * 1.65 + 22) * unit)
      : settings.style === "steps"
        ? Math.round((settings.fontSize * 1.45 + 48) * unit)
        : settings.style === "creator" || settings.style === "macaron"
          ? Math.round((settings.fontSize * 1.3 + 42) * unit) + stickerRoom
          : settings.style === "editorial"
            ? Math.round((settings.fontSize * 1.6 + 40) * unit)
            : settings.style === "cinema" || settings.style === "minimal"
              ? Math.round((settings.fontSize * 1.5 + 38) * unit) + stickerRoom
              : Math.round((settings.fontSize * 1.65 + 28) * unit) + stickerRoom;
  const top =
    settings.position === "top"
      ? marginY
      : Math.max(0, height - marginY - baseH);
  return { left: marginX, top, width: barWidth, height: baseH };
}

function drawOptionalPlayheadSticker(
  ctx: CanvasRenderingContext2D,
  settings: ChapterBarSettings,
  playheadX: number,
  barTopY: number,
  barHeight: number,
  unit: number,
) {
  if (!hasActiveSticker(settings)) return;
  const def = PLAYHEAD_STICKERS.find((p) => p.id === settings.sticker);
  const placement = settings.stickerPlacement ?? def?.defaultAnchor ?? "peek";
  const stickerSize = 54 * unit * Math.max(0.6, Math.min(2.0, settings.stickerScale ?? 1));
  const cy =
    placement === "peek"
      ? barTopY - stickerSize * 0.24
      : barTopY + barHeight * 0.5;
  drawPlayheadSticker(ctx, settings.sticker, settings.customSticker, playheadX, cy, stickerSize);
}

// Export stores two static versions of each chapter and moves the boundary
// between them per frame. The moving head and clock are independent sprites.
export interface ChapterPass {
  /** Cache artwork independent of the active chapter in the current rail plan. */
  backdrop?: (paint: () => void) => void;
  filled: boolean;
  start: number;
  end: number;
  edge?: [number, number];
  head?: {
    x: [number, number];
    stateKey?: string;
    bounce?: { hz: number; amplitude: number; tilt: number; y: number };
    paint: (ctx: CanvasRenderingContext2D, x: number) => void;
  };
  headStates?: { start: number; end: number; head: NonNullable<ChapterPass["head"]> }[];
  counter?: { x: number; y: number; width: number; height: number; paint: (ctx: CanvasRenderingContext2D, time: number) => void };
  clock?: {
    y: number;
    glyphs: (time: number) => { char: string; x: number }[];
    paint: (ctx: CanvasRenderingContext2D, char: string, x: number, y: number) => void;
  };
}

export function drawChapterBar(
  ctx: CanvasRenderingContext2D,
  project: Project,
  time: number,
  width: number,
  height: number,
  pass?: ChapterPass,
): boolean {
  const settings = chapterBarOf(project);
  if (!settings.enabled) return false;
  const total = totalDuration(project);
  if (total <= 0) return false;
  return paintChapter(ctx,settings,buildChapters(project),total,time,width,height,pass);
}

// Plans resolve legacy marker occurrences once, outside the per-interval paint.
export function paintChapter(
  ctx: CanvasRenderingContext2D,
  settings: ChapterBarSettings,
  chapters: ChapterSegment[],
  total: number,
  time: number,
  width: number,
  height: number,
  pass?: ChapterPass,
): boolean {
  if (settings.packId) {
    const pack = getStylePack(settings.packId);
    if (pack) {
      pack.renderChapterBar({
        pass,
        ctx,
        width,
        height,
        unit: height / 1080,
        position: settings.position,
        time: Math.max(0, Math.min(total, time)),
        totalDuration: total,
        chapters,
        opacity: settings.opacity,
        fontSize: settings.fontSize,
        accent: settings.fillColor,
        customSticker: settings.customSticker,
      });
      return true;
    }
  }
  const style = settings.style;
  if (!chapters.length && style !== "creator" && style !== "macaron") return false;

  const unit = height / 1080;
  const rect = chapterBarRect(settings, width, height);
  const clampedTime = Math.max(0, Math.min(total, time));
  const globalFrac = pass ? Number(pass.filled) : clampedTime / total;
  const activeIdx = chapters.length
    ? Math.max(
        0,
        chapters.findIndex((ch, idx) =>
          idx === chapters.length - 1
            ? clampedTime >= ch.start
            : clampedTime >= ch.start && clampedTime < ch.end,
        ),
      )
    : -1;
  const fillCol = settings.fillColor || "#38bdf8";
  const trackCol = settings.trackColor || "#2c3340";
  const fontSize = settings.fontSize * unit;

  ctx.save();
  const opacity = Math.max(0.15, Math.min(1, settings.opacity));
  ctx.globalAlpha = opacity;
  const head = (left: number, span: number, y: number, h: number, dot?: "outlined" | "plain") => {
    const paint = (c: CanvasRenderingContext2D, x: number) => {
      c.save();
      c.globalAlpha = opacity;
      if (hasActiveSticker(settings)) drawOptionalPlayheadSticker(c, settings, x, y, h, unit);
      else if (dot) {
        c.fillStyle = "#ffffff";
        c.beginPath();
        c.arc(x, y + h / 2, dot === "outlined" ? h * 0.62 : 5 * unit, 0, Math.PI * 2);
        c.fill();
        if (dot === "outlined") {
          c.lineWidth = Math.max(2, 2.5 * unit);
          c.strokeStyle = "#18181b";
          c.stroke();
        }
      }
      c.restore();
    };
    if (!pass) return paint(ctx, left + span * globalFrac);
    const x: [number, number] = [left + span * pass.start / total, left + span * pass.end / total];
    pass.edge = x;
    if (dot || hasActiveSticker(settings)) pass.head = { x, paint };
  };

  // -------------------------------------------------------------------------
  // 1. Bilibili ultra-clean flat bottom/top dock bar with vertical dividers
  // -------------------------------------------------------------------------
  if (style === "bilibili") {
    ctx.fillStyle = "rgba(12, 14, 18, 0.84)";
    ctx.fillRect(rect.left, rect.top, rect.width, rect.height);

    const railH = Math.max(4 * unit, 3);
    const railY = settings.position === "top" ? rect.top + rect.height - railH : rect.top;
    const labelY =
      settings.position === "top"
        ? rect.top + (rect.height - railH) / 2
        : rect.top + railH + (rect.height - railH) / 2;

    // Background thin progress rail + filled progress
    ctx.fillStyle = trackCol;
    ctx.fillRect(rect.left, railY, rect.width, railH);
    ctx.fillStyle = fillCol;
    ctx.fillRect(rect.left, railY, rect.width * globalFrac, railH);

    // Chapter blocks separated by crisp vertical ticks
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const sx = rect.left + (ch.start / total) * rect.width;
      const sw = ((ch.end - ch.start) / total) * rect.width;
      const isActive = i === activeIdx;

      if (isActive) {
        ctx.fillStyle = fillCol;
        ctx.save();
        ctx.globalAlpha = Math.min(1, settings.opacity) * 0.22;
        ctx.fillRect(sx, settings.position === "top" ? rect.top : rect.top + railH, sw, rect.height - railH);
        ctx.restore();
      }
      if (i > 0) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.32)";
        ctx.fillRect(sx - 0.5, rect.top + 8 * unit, Math.max(1, 1.2 * unit), rect.height - 16 * unit);
      }
      if (sw >= fontSize * 1.8) {
        ctx.font = `${isActive ? 700 : 500} ${fontSize}px ${fontStack("Source Han Sans SC")}`;
        ctx.fillStyle = isActive ? "#ffffff" : "rgba(255, 255, 255, 0.72)";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ch.title, sx + sw / 2, labelY, Math.max(12, sw - 16 * unit));
      }
    }
    head(rect.left, rect.width, railY, railH);
    ctx.restore();
    return true;
  }

  // -------------------------------------------------------------------------
  // 2. Step-node milestone bar (checkmarks for completed + numbered nodes)
  // -------------------------------------------------------------------------
  if (style === "steps") {
    const padX = 28 * unit;
    const barH = Math.max(14 * unit, 10);
    const barX = rect.left + padX;
    const barW = Math.max(80, rect.width - padX * 2);
    const barY = rect.top + 18 * unit;
    const r = barH / 2;

    // Track capsule
    ctx.fillStyle = trackCol;
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, r);
    ctx.fill();

    // Filled mint/accent capsule
    if (globalFrac > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, barH, r);
      ctx.clip();
      ctx.fillStyle = fillCol;
      ctx.fillRect(barX, barY, barW * globalFrac, barH);
      ctx.restore();
    }

    // Milestone nodes + crisp chapter labels below
    const nodeR = 14 * unit;
    const labelY = barY + barH + 18 * unit;
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const frac = chapters.length === 1 ? 0 : ch.start / total;
      const nx = barX + frac * barW;
      const ny = barY + barH / 2;
      const isDone = clampedTime >= ch.end;
      const isCurrent = i === activeIdx;

      ctx.beginPath();
      ctx.arc(nx, ny, nodeR, 0, Math.PI * 2);
      ctx.fillStyle = isDone ? "#259a63" : isCurrent ? "#ffffff" : "#e5e7eb";
      ctx.fill();
      ctx.lineWidth = Math.max(2, 2.8 * unit);
      ctx.strokeStyle = isDone || isCurrent ? "#1f8a57" : "#9ca3af";
      ctx.stroke();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (isDone) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(2, 2.4 * unit);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(nx - 5 * unit, ny + 0.5 * unit);
        ctx.lineTo(nx - 1.2 * unit, ny + 4.2 * unit);
        ctx.lineTo(nx + 5.5 * unit, ny - 3.8 * unit);
        ctx.stroke();
      } else {
        ctx.font = `700 ${15 * unit}px ${fontStack("Source Han Sans SC")}`;
        ctx.fillStyle = isCurrent ? "#166534" : "#4b5563";
        ctx.fillText(String(i + 1), nx, ny + 0.5 * unit);
      }

      // Label
      ctx.font = `${isCurrent ? 700 : 500} ${fontSize * 0.92}px ${fontStack("Source Han Sans SC")}`;
      ctx.shadowColor = "rgba(0,0,0,0.7)";
      ctx.shadowBlur = 5 * unit;
      ctx.fillStyle = isCurrent ? "#ffffff" : "rgba(255,255,255,0.76)";
      const nextX = i + 1 < chapters.length ? barX + (chapters[i + 1].start / total) * barW : barX + barW;
      ctx.fillText(ch.title, (nx + nextX) / 2, labelY, Math.max(32, nextX - nx - 12 * unit));
      ctx.shadowColor = "transparent";
    }
    head(barX, barW, barY, barH);
    ctx.restore();
    return true;
  }

  // -------------------------------------------------------------------------
  // 3. Creator / Macaron vibrant two-tone capsule bar + sticker playhead
  // -------------------------------------------------------------------------
  if (style === "creator" || style === "macaron") {
    const stickerAllowance = hasActiveSticker(settings)
      ? 48 * unit * Math.max(0.6, Math.min(2.0, settings.stickerScale ?? 1))
      : 6 * unit;
    const barH = Math.max(18 * unit, 13);
    const barY = rect.top + stickerAllowance;
    const r = barH / 2;


    // Soft shadow under capsule
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
    ctx.shadowBlur = 10 * unit;
    ctx.shadowOffsetY = 3 * unit;
    ctx.fillStyle = trackCol;
    ctx.beginPath();
    ctx.roundRect(rect.left, barY, rect.width, barH, r);
    ctx.fill();
    ctx.restore();

    // Filled left color section
    if (globalFrac > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rect.left, barY, rect.width, barH, r);
      ctx.clip();
      ctx.fillStyle = fillCol;
      ctx.fillRect(rect.left, barY, rect.width * globalFrac, barH);
      ctx.restore();
    }

    // Subtle crisp outline on cartoon bars
    ctx.strokeStyle = "rgba(24, 24, 27, 0.45)";
    ctx.lineWidth = Math.max(1.2, 1.8 * unit);
    ctx.beginPath();
    ctx.roundRect(rect.left, barY, rect.width, barH, r);
    ctx.stroke();

    // Optional chapter ticks + labels under bar
    if (chapters.length > 0) {
      const labelY = barY + barH + 17 * unit;
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        const sx = rect.left + (ch.start / total) * rect.width;
        const sw = ((ch.end - ch.start) / total) * rect.width;
        const isActive = i === activeIdx;
        if (i > 0) {
          ctx.fillStyle = "rgba(20, 20, 24, 0.4)";
          ctx.fillRect(sx - 1, barY + 3 * unit, 2 * unit, barH - 6 * unit);
        }
        if (sw >= fontSize * 2) {
          ctx.font = `${isActive ? 700 : 500} ${fontSize * 0.9}px ${fontStack("Source Han Sans SC")}`;
          ctx.shadowColor = "rgba(0,0,0,0.78)";
          ctx.shadowBlur = 6 * unit;
          ctx.fillStyle = isActive ? "#ffffff" : "rgba(255, 255, 255, 0.72)";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(ch.title, sx + sw / 2, labelY, Math.max(20, sw - 12 * unit));
          ctx.shadowColor = "transparent";
        }
      }
    }

    head(rect.left, rect.width, barY, barH, "outlined");
    ctx.restore();
    return true;
  }

  // -------------------------------------------------------------------------
  // 4. Editorial monochrome minimalist bar (oversized chapter index + hairline)
  // -------------------------------------------------------------------------
  if (style === "editorial") {
    const active = chapters[Math.max(0, activeIdx)];
    const leftBlockW = 220 * unit;
    const midY = rect.top + rect.height * 0.5;

    ctx.fillStyle = "rgba(15, 17, 21, 0.78)";
    ctx.beginPath();
    ctx.roundRect(rect.left, rect.top, rect.width, rect.height, 10 * unit);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = Math.max(1, unit);
    ctx.stroke();

    // Big index numeral + vertical divider + chapter title
    const numStr = String(Math.max(1, activeIdx + 1)).padStart(2, "0");
    ctx.font = `700 ${34 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(numStr, rect.left + 18 * unit, midY);

    ctx.fillStyle = "rgba(255,255,255,0.28)";
    ctx.fillRect(rect.left + 68 * unit, rect.top + 14 * unit, Math.max(1, unit), rect.height - 28 * unit);

    ctx.font = `600 ${fontSize}px ${fontStack("Source Han Sans SC")}`;
    ctx.fillStyle = "#ffffff";
    ctx.fillText(active?.title || "", rect.left + 82 * unit, midY, leftBlockW - 88 * unit);

    // Minimal hairline track on the right
    const trackX = rect.left + leftBlockW + 10 * unit;
    const trackW = Math.max(80, rect.width - leftBlockW - 120 * unit);
    const lineY = midY - 6 * unit;
    const lineH = Math.max(2.5 * unit, 2);

    ctx.fillStyle = trackCol;
    ctx.fillRect(trackX, lineY, trackW, lineH);
    ctx.fillStyle = fillCol;
    ctx.fillRect(trackX, lineY, trackW * globalFrac, lineH);

    head(trackX, trackW, lineY, lineH, "plain");
    const clockX = rect.left + rect.width - 16 * unit;
    const glyphs = (at: number) => {
      const text = formatPlatformTimestamp(at, false) + " / " + formatPlatformTimestamp(total, false);
      let x = clockX;
      return [...text].reverse().map(char => {
        const advance = (/\d/.test(char) ? 9.5 : 5.5) * unit;
        x -= advance;
        return { char, x: Math.round(x + advance / 2) };
      });
    };
    const paint = (c: CanvasRenderingContext2D, char: string, x: number, y: number) => {
      c.save();
      c.globalAlpha = opacity;
      c.font = `500 ${16 * unit}px ${fontStack("Source Han Sans SC")}`;
      c.fillStyle = "rgba(255, 255, 255, 0.72)";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(char, x, y);
      c.restore();
    };
    if (pass) pass.clock = { y: Math.round(midY), glyphs, paint };
    else for (const { char, x } of glyphs(clampedTime)) paint(ctx, char, x, Math.round(midY));

    // Compact chapter hints below track
    const subY = midY + 14 * unit;
    ctx.font = `500 ${14 * unit}px ${fontStack("Source Han Sans SC")}`;
    ctx.textAlign = "left";
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const cx = trackX + (ch.start / total) * trackW;
      const cw = ((ch.end - ch.start) / total) * trackW;
      if (cw < 44 * unit) continue;
      ctx.fillStyle = i === activeIdx ? "#ffffff" : "rgba(255,255,255,0.44)";
      ctx.fillText(`${String(i + 1).padStart(2, "0")} ${ch.title}`, cx, subY, cw - 8 * unit);
    }
    ctx.restore();
    return true;
  }

  // Segment separators are painted inside the true time interval. Reserving
  // minimum widths shifts later cuts, especially in dense or uneven timelines.
  // Use the same absolute wipe position as the GPU and the moving sticker.
  const segmentRail = (i: number, left: number, width: number, gap: number) => {
    const ch = chapters[i];
    const start = left + width * (ch.start / total);
    const end = left + width * (ch.end / total);
    const inset = Math.min(gap / 2, (end - start) / 4);
    const x = start + (i ? inset : 0);
    const w = end - (i + 1 < chapters.length ? inset : 0) - x;
    const edge = left + width * globalFrac;
    const fill = pass && i !== activeIdx ? (i < activeIdx ? w : 0) : Math.max(0, Math.min(w, edge - x));
    return { x, w, fill };
  };

  // -------------------------------------------------------------------------
  // 5. Cinema / Minimal sleek line with gradient glow & floating active tag
  // -------------------------------------------------------------------------
  if (style === "cinema" || style === "minimal") {
    const gap = Math.max(5 * unit, 3);
    const segTrackH = Math.max(4.5 * unit, 3);
    const trackY =
      settings.position === "top"
        ? rect.top + 8 * unit
        : rect.top + rect.height - segTrackH - 8 * unit;
    for (let i = 0; i < chapters.length; i++) {
      const { x: cursorX, w: segW, fill } = segmentRail(i, rect.left, rect.width, gap);
      if (segW <= 0) continue;
      ctx.fillStyle = "rgba(255, 255, 255, 0.24)";
      ctx.beginPath();
      ctx.roundRect(cursorX, trackY, segW, segTrackH, segTrackH / 2);
      ctx.fill();

      if (fill > 0) {
        const grad = ctx.createLinearGradient(cursorX, trackY, cursorX + segW, trackY);
        grad.addColorStop(0, fillCol);
        grad.addColorStop(1, "#a78bfa");
        ctx.fillStyle = i === activeIdx ? grad : "rgba(255, 255, 255, 0.78)";
        ctx.beginPath();
        ctx.roundRect(cursorX, trackY, segW, segTrackH, segTrackH / 2);
        ctx.save();
        ctx.clip();
        ctx.fillRect(cursorX, trackY, fill, segTrackH);
        ctx.restore();
      }
    }

    const active = chapters[Math.max(0, activeIdx)];
    if (active) {
      ctx.font = `600 ${fontSize}px ${fontStack("Source Han Sans SC")}`;
      const label = `${activeIdx + 1}/${chapters.length} · ${active.title}`;
      const textW = ctx.measureText(label).width;
      const padX = 12 * unit;
      const pillH = fontSize * 1.45;
      const pillW = Math.min(rect.width, textW + padX * 2);
      const pillY =
        settings.position === "top"
          ? trackY + segTrackH + 10 * unit
          : trackY - pillH - 10 * unit;
      ctx.fillStyle = "rgba(16, 18, 26, 0.74)";
      ctx.beginPath();
      ctx.roundRect(rect.left, pillY, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = Math.max(1, unit);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(label, rect.left + padX, pillY + pillH / 2, pillW - padX * 2);
    }
    head(rect.left, rect.width, trackY, segTrackH);
    ctx.restore();
    return true;
  }

  // -------------------------------------------------------------------------
  // 6. Apple Keynote frosted glass pill bar (default tech preset)
  // -------------------------------------------------------------------------
  const stickerPad = hasActiveSticker(settings) ? 40 * unit * (settings.stickerScale ?? 1) : 0;
  const barTop = rect.top + stickerPad;
  const barH = Math.max(36 * unit, rect.height - stickerPad);
  const padX = 10 * unit;
  const padY = 7 * unit;
  const radius = Math.min(14 * unit, barH / 2);

  ctx.fillStyle = "rgba(15, 18, 26, 0.7)";
  ctx.beginPath();
  ctx.roundRect(rect.left, barTop, rect.width, barH, radius);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = Math.max(1, 1.2 * unit);
  ctx.stroke();

  const gap = Math.max(6 * unit, 4);
  const innerX = rect.left + padX;
  const innerY = barTop + padY;
  const innerW = rect.width - padX * 2;
  const innerH = barH - padY * 2;
  const segRadius = Math.min(9 * unit, innerH / 2);
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const { x: cursorX, w: segW, fill } = segmentRail(i, innerX, innerW, gap);
    if (segW <= 0) continue;
    const isActive = i === activeIdx;
    const isPast = clampedTime >= ch.end;

    ctx.fillStyle = isActive ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.06)";
    ctx.beginPath();
    ctx.roundRect(cursorX, innerY, segW, innerH, segRadius);
    ctx.fill();

    if (fill > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cursorX, innerY, segW, innerH, segRadius);
      ctx.clip();
      ctx.fillStyle = isActive ? `${fillCol}55` : "rgba(255, 255, 255, 0.14)";
      ctx.fillRect(cursorX, innerY, fill, innerH);
      if (isActive) {
        const lineH = Math.max(2.5 * unit, 2);
        ctx.fillStyle = fillCol;
        ctx.fillRect(cursorX, innerY + innerH - lineH, fill, lineH);
      }
      ctx.restore();
    }

    if (segW >= fontSize * 2.2) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cursorX + 6 * unit, innerY, segW - 12 * unit, innerH, segRadius);
      ctx.clip();
      ctx.font = `${isActive ? 600 : 500} ${fontSize}px ${fontStack("Source Han Sans SC")}`;
      ctx.fillStyle = isActive ? "#ffffff" : isPast ? "rgba(255, 255, 255, 0.74)" : "rgba(255, 255, 255, 0.5)";
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillText(ch.title, cursorX + segW / 2, innerY + innerH / 2, segW - 16 * unit);
      ctx.restore();
    }

  }
  head(innerX, innerW, barTop, barH);
  ctx.restore();
  return true;
}
