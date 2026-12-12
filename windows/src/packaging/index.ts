/**
 * Unified Style Packaging Engine — Public Facade, Registry & Project Operations.
 */

import { totalDuration, uid, type Project } from "../model";
import { buildChapters } from "../chapterBar";
import { latestClick, screenPointOnCanvas } from "../effectPresets";
import { recordingMarkerRows } from "../timelineAssistModel";
import type { CalloutOverlay, TitleCardOverlay } from "../visualOverlays";
import { BUILTIN_PACK_MAP, getStylePack } from "./registry";
import type { CalloutMode, DoodleMood, PackId, TitleVariant } from "./types";

export * from "./types";
export * from "./subtitleHighlight";
export * from "./registry";
export * from "./doodleStickers";

export function resolveActivePackId(project: Project | null): PackId {
  const id = project?.activePackId;
  if (id && getStylePack(id)) return id;
  return "marker";
}

/**
 * Direct-apply (Mode A) full-project style pack switch:
 * Immediately wraps subtitles, chapter bar, keystroke HUD, and existing overlays
 * in the chosen style pack while keeping all text, timing, targets, and bindings intact.
 */
export function applyStylePack(project: Project, packId: PackId, accentOverride?: string) {
  const pack = getStylePack(packId);
  if (!pack) return;
  const accent = accentOverride || pack.palette.accent;
  project.activePackId = pack.id;

  // 1. Subtitles packaging
  project.subtitleStyle = {
    ...(project.subtitleStyle ?? {}),
    packId: pack.id,
    packAccent: accent,
    font: pack.font,
  };
  for (const cue of project.subtitles ?? []) {
    if (!cue.style) continue;
    delete cue.style.packId;
    delete cue.style.packAccent;
    if (!Object.keys(cue.style).length) delete cue.style;
  }

  // 2. Chapter bar packaging (preserves enabled state if already set, updates look)
  project.chapterBar = {
    enabled: project.chapterBar?.enabled ?? false,
    position: project.chapterBar?.position ?? "bottom",
    style: project.chapterBar?.style ?? "bilibili",
    opacity: project.chapterBar?.opacity ?? 0.96,
    fontSize: project.chapterBar?.fontSize ?? 21,
    ...(project.chapterBar ?? {}),
    packId: pack.id,
    fillColor: accent,
  };

  // 3. Keystroke HUD packaging
  project.keystrokeHud = {
    enabled: project.keystrokeHud?.enabled ?? false,
    style: project.keystrokeHud?.style ?? "screencast",
    position: project.keystrokeHud?.position ?? "bottom-left",
    filter: project.keystrokeHud?.filter ?? "shortcuts-and-mouse",
    showMouse: project.keystrokeHud?.showMouse ?? true,
    maxLines: project.keystrokeHud?.maxLines ?? 3,
    holdDuration: project.keystrokeHud?.holdDuration ?? 1.6,
    scale: project.keystrokeHud?.scale ?? 1,
    opacity: project.keystrokeHud?.opacity ?? 0.95,
    ...(project.keystrokeHud ?? {}),
    packId: pack.id,
    packAccent: accent,
  };

  // 4. Existing titles, chapter cards, and callouts switch skin without losing content or bindings
  for (const ov of project.overlays ?? []) {
    ov.packId = pack.id;
    ov.accentColor = accent;
    if (ov.kind === "callout" && ov.graphic) {
      // Migrate legacy graphic objects smoothly into the unified pack look
      ov.packMode = ov.packMode ?? (ov.graphic.purpose === "step" ? "step" : ov.graphic.purpose === "guide" ? "pointer" : "bubble");
      delete ov.graphic;
    }
  }
}

/** Resolve title/chapter card display text, dynamically synced when bound to a bookmark `markerId`. */
export function resolveTitleCardContent(
  project: Project,
  item: TitleCardOverlay,
): { badge: string; title: string; subtitle: string; boundMarkerLabel?: string } {
  if (item.markerId) {
    const chapters = buildChapters(project);
    const rows = recordingMarkerRows(project);
    const row = rows.find((r) => r.markerId === item.markerId);
    const chapter = row
      ? chapters.find((c) => Math.abs(c.start - row.outputTime) < 1e-9)
      : undefined;
    const rawMarker = project.markers.find((m) => m.id === item.markerId);
    if (rawMarker) {
      const idx = chapter ? chapter.index + 1 : rawMarker.number;
      const name = rawMarker.name?.trim() || row?.label || item.title;
      return {
        badge: String(idx).padStart(2, "0"),
        title: name,
        subtitle: item.subtitle || "",
        boundMarkerLabel: `${String(idx).padStart(2, "0")} ${name}`,
      };
    }
  }
  return {
    badge: item.badge || "",
    title: item.title || "",
    subtitle: item.subtitle || "",
  };
}

/** Create a styled title or chapter card using the specified pack. */
export function createPackTitleCard(
  project: Project,
  time: number,
  packId: PackId,
  opts: {
    isChapter?: boolean;
    variant?: TitleVariant;
    markerId?: string;
    badge?: string;
    title?: string;
    subtitle?: string;
    duration?: number;
    accent?: string;
  } = {},
): TitleCardOverlay {
  const pack = getStylePack(packId) ?? BUILTIN_PACK_MAP.marker;
  const total = totalDuration(project);
  const room = total > time ? total - time : 2.6;
  const isChapter = opts.isChapter ?? false;
  return {
    id: `ov:${uid()}`,
    kind: "titleCard",
    layout: opts.variant === "hero" ? "center" : "swiss",
    packId: pack.id,
    packVariant: opts.variant ?? (isChapter ? "corner" : "hero"),
    isChapter,
    markerId: opts.markerId,
    start: Math.max(0, time),
    duration: Math.max(0.5, Math.min(opts.duration ?? (isChapter ? 2.4 : 3.0), room)),
    enterDuration: 0.42,
    exitDuration: 0.34,
    curve: "swift",
    theme: "auto",
    accentColor: opts.accent || pack.palette.accent,
    badge: opts.badge ?? (isChapter ? "01" : "NEW"),
    title: opts.title ?? (isChapter ? "核心步骤" : "开场主题"),
    subtitle: opts.subtitle ?? (isChapter ? "" : "快速上手演示"),
  };
}

/** Create a styled callout (pointer / step / bubble) that auto-snaps to the nearest recorded click. */
export function createPackCallout(
  project: Project,
  time: number,
  packId: PackId,
  opts: {
    mode?: CalloutMode;
    text?: string;
    accent?: string;
    mood?: DoodleMood;
    x?: number;
    y?: number;
  } = {},
): CalloutOverlay {
  const pack = getStylePack(packId) ?? BUILTIN_PACK_MAP.marker;
  const mode = opts.mode ?? "pointer";
  const total = totalDuration(project);
  const room = total > time ? total - time : 3;
  const stepCount = (project.overlays || []).filter((o) => o.kind === "callout" && o.packMode === "step").length + 1;

  // Auto-snap target point to nearest recorded click within ±1.5s when available!
  let targetX = 0.56;
  let targetY = 0.52;
  let bx = opts.x ?? 0.36;
  let by = opts.y ?? 0.34;
  if (mode === "pointer" && opts.x === undefined) {
    const click = latestClick(project, time);
    if (click && Math.abs(click.time - time) <= 1.8) {
      const mapped = screenPointOnCanvas(project, time, click);
      targetX = Math.max(0.08, Math.min(0.92, mapped.x));
      targetY = Math.max(0.08, Math.min(0.92, mapped.y));
      bx = targetX > 0.55 ? Math.max(0.18, targetX - 0.24) : Math.min(0.82, targetX + 0.24);
      by = targetY > 0.45 ? Math.max(0.18, targetY - 0.18) : Math.min(0.82, targetY + 0.18);
    }
  } else if (opts.x !== undefined && opts.y !== undefined) {
    bx = opts.x;
    by = opts.y;
    targetX = Math.min(0.92, bx + 0.14);
    targetY = Math.min(0.92, by + 0.12);
  }

  return {
    id: `ov:${uid()}`,
    kind: "callout",
    variant: mode === "pointer" ? "arrow" : mode === "step" ? "badge" : "pill",
    packId: pack.id,
    packMode: mode,
    doodleMood: opts.mood ?? (mode === "pointer" ? "shocked" : "happy"),
    start: Math.max(0, time),
    duration: Math.max(0.6, Math.min(3.0, room)),
    enterDuration: 0.38,
    exitDuration: 0.3,
    curve: "swift",
    theme: "auto",
    accentColor: opts.accent || pack.palette.accent,
    text:
      opts.text ??
      (mode === "pointer" ? "先点这里" : mode === "step" ? "关键步骤" : "注意这个细节！"),
    badgeNumber: stepCount,
    x: bx,
    y: by,
    targetX,
    targetY,
    attachToScreen: mode === "pointer",
  };
}

/** Create a standalone casual hand-drawn doodle sticker overlay on the graphics track. */
export function createPackSticker(
  project: Project,
  time: number,
  stickerId: import("./doodleStickers").DoodleStickerId,
  opts: { color?: string; label?: string; x?: number; y?: number; scale?: number } = {},
): CalloutOverlay {
  const total = totalDuration(project);
  const room = total > time ? total - time : 2.5;
  return {
    id: `ov:${uid()}`,
    kind: "callout",
    variant: "pill",
    packId: project.activePackId || "galleryPop",
    packMode: "sticker",
    doodleStickerId: stickerId,
    doodleStickerScale: opts.scale ?? 1,
    doodleStickerRotation: 0,
    start: Math.max(0, time),
    duration: Math.max(0.6, Math.min(2.6, room)),
    enterDuration: 0.32,
    exitDuration: 0.25,
    curve: "swift",
    theme: "auto",
    accentColor: opts.color || "#FF7D43",
    text: opts.label || "贴纸",
    x: opts.x ?? 0.5,
    y: opts.y ?? 0.48,
    targetX: 0.5,
    targetY: 0.48,
    attachToScreen: true,
  };
}

/**
 * One-click director automation: generate bookmark-bound chapter cards for every
 * mapped timeline bookmark, skipping bookmarks that already have a bound card.
 */
export function generateChapterCardsFromBookmarks(
  project: Project,
  packId?: PackId,
): { created: TitleCardOverlay[]; skipped: number } {
  const activePack = packId || resolveActivePackId(project);
  const rows = recordingMarkerRows(project);
  const overlays = (project.overlays ??= []);
  const existingMarkerIds = new Set(
    overlays
      .filter((o): o is TitleCardOverlay => o.kind === "titleCard" && !!o.markerId)
      .map((o) => o.markerId!),
  );
  const created: TitleCardOverlay[] = [];
  let skipped = 0;

  rows.forEach((row, idx) => {
    if (existingMarkerIds.has(row.markerId)) {
      skipped++;
      return;
    }
    const marker = project.markers.find((m) => m.id === row.markerId);
    const title = (marker?.name || row.label || "").trim() || `第 ${idx + 1} 章`;
    const nextRow = rows[idx + 1];
    const maxDur = nextRow ? Math.max(0.8, Math.min(2.4, nextRow.outputTime - row.outputTime - 0.1)) : 2.4;
    const card = createPackTitleCard(project, row.outputTime, activePack, {
      isChapter: true,
      variant: "corner",
      markerId: row.markerId,
      badge: String(idx + 1).padStart(2, "0"),
      title,
      duration: maxDur,
    });
    overlays.push(card);
    created.push(card);
  });

  return { created, skipped };
}
