// Screen groups: one source whose picture is several displays recorded at the
// same time, each kept at its own resolution and laid out side by side. The
// timeline treats the group as one source; only reading its picture (preview,
// thumbnails, export) composes the displays. Mirrors dogsc-core/src/screens.rs.
import type { Project, SourceAsset } from "./model";

export interface ScreenTile {
  /** Media of this display; empty for the first tile (the source's own media). */
  sourcePath: string;
  /** Native recording size. */
  width: number;
  height: number;
  /** Placement in the composed picture, in source pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  name?: string;
  [key: string]: unknown;
}

export type ScreenArrangement = "row" | "column";
export type ScreenSizing = "equal" | "pixel";
/** Layout choices remembered on the source (`screenLayout`). */
export interface ScreenLayoutSettings {
  /** Display indices from left/top to right/bottom. */
  order: number[];
  arrangement: ScreenArrangement;
  gap: number;
  sizing: ScreenSizing;
}

type GroupSource = Pick<SourceAsset, "width" | "height" | "pointerEvents"> & { screens?: ScreenTile[]; screenLayout?: unknown };

/** The displays of a screen group, or none for an ordinary source. */
export function screenTiles(source: { screens?: ScreenTile[] } | null | undefined): ScreenTile[] {
  const tiles = source?.screens;
  return Array.isArray(tiles) && tiles.length > 1 ? (tiles as ScreenTile[]) : [];
}

/** Current layout settings, inferred from the tiles when never edited. */
export function screenLayoutSettings(source: GroupSource): ScreenLayoutSettings {
  const tiles = screenTiles(source);
  const saved = source.screenLayout as Partial<ScreenLayoutSettings> | undefined;
  const arrangement: ScreenArrangement = saved?.arrangement
    ?? (tiles.length > 1 && tiles.every(t => Math.abs(t.x - tiles[0].x) < 0.5) ? "column" : "row");
  const order = saved?.order?.length === tiles.length
    ? saved.order
    : tiles.map((_, i) => i).sort((a, b) => arrangement === "row" ? tiles[a].x - tiles[b].x : tiles[a].y - tiles[b].y);
  return { order, arrangement, gap: saved?.gap ?? 0, sizing: saved?.sizing ?? "equal" };
}

const even = (value: number) => (Math.max(2, Math.round(value)) + 1) & ~1;

/** Place tiles for `settings`; returns new tiles and the composed size. */
export function placeScreens(tiles: readonly ScreenTile[], settings: ScreenLayoutSettings): { tiles: ScreenTile[]; width: number; height: number } {
  const next = tiles.map(tile => ({ ...tile }));
  const gap = Math.max(0, Math.round(settings.gap));
  const row = settings.arrangement === "row";
  // Equal size: every display scaled to the tallest (row) or widest (column) one.
  const cross = Math.max(...next.map(t => row ? t.height : t.width), 2);
  let along = 0;
  const sizes = next.map(t => settings.sizing === "pixel"
    ? { w: t.width, h: t.height }
    : row ? { w: Math.round(t.width * cross / Math.max(1, t.height)), h: cross } : { w: cross, h: Math.round(t.height * cross / Math.max(1, t.width)) });
  const crossExtent = Math.max(...sizes.map(s => row ? s.h : s.w));
  settings.order.forEach((index, n) => {
    const tile = next[index], size = sizes[index];
    if (n > 0) along += gap;
    if (row) Object.assign(tile, { x: along, y: (crossExtent - size.h) / 2, w: size.w, h: size.h });
    else Object.assign(tile, { x: (crossExtent - size.w) / 2, y: along, w: size.w, h: size.h });
    along += row ? size.w : size.h;
  });
  return row ? { tiles: next, width: even(along), height: even(crossExtent) } : { tiles: next, width: even(crossExtent), height: even(along) };
}

/** Move pointer events from one layout to another: each event stays on its display. */
export function relayoutPointerEvents(
  events: NonNullable<Project["pointerEvents"]>,
  old: readonly ScreenTile[], oldSize: { width: number; height: number },
  next: readonly ScreenTile[], nextSize: { width: number; height: number },
): NonNullable<Project["pointerEvents"]> {
  return events.map(event => {
    const px = event.x * oldSize.width, py = event.y * oldSize.height;
    const index = old.findIndex(t => px >= t.x && px <= t.x + t.w && py >= t.y && py <= t.y + t.h);
    if (index < 0 || !next[index]) return event;
    const from = old[index], to = next[index];
    const u = (px - from.x) / Math.max(1, from.w), v = (py - from.y) / Math.max(1, from.h);
    return { ...event, x: (to.x + u * to.w) / nextSize.width, y: (to.y + v * to.h) / nextSize.height };
  });
}

/** Apply new layout settings to a group source: tiles, composed size and pointer events. */
export function relayoutSource<T extends GroupSource>(source: T, settings: ScreenLayoutSettings): T {
  const tiles = screenTiles(source);
  if (!tiles.length) return source;
  const placed = placeScreens(tiles, settings);
  return {
    ...source,
    screens: placed.tiles,
    width: placed.width,
    height: placed.height,
    pointerEvents: relayoutPointerEvents(source.pointerEvents || [], tiles, source, placed.tiles, placed),
    screenLayout: settings,
  };
}

/** A tile's rectangle as fractions of the composed picture. */
export function tileFraction(tile: ScreenTile, source: { width: number; height: number }) {
  return { left: tile.x / source.width, top: tile.y / source.height, width: tile.w / source.width, height: tile.h / source.height };
}

type Box = { left: number; top: number; width: number; height: number };

/** Arguments of `get_media_preview`: screen groups get thumbnails of all displays. */
export function mediaPreviewArgs(source: { sourcePath: string; width: number; height: number; screens?: ScreenTile[] }) {
  const tiles = screenTiles(source);
  return tiles.length
    ? { path: source.sourcePath, screens: tiles, groupSize: [Math.round(source.width), Math.round(source.height)] }
    : { path: source.sourcePath };
}

/** Crop (fractions of the source) that shows one display alone. */
export function tileCrop(tile: ScreenTile, source: { width: number; height: number }) {
  const f = tileFraction(tile, source);
  return { x: f.left, y: f.top, width: f.width, height: f.height };
}

/**
 * Zoom that shows one display of a group: its centre on the project plane and
 * the scale at which it just fills the visible (cropped) frame, within
 * `maxScale`. `layout` is the source's placement in project pixels.
 */
export function screenZoom(
  project: { width: number; height: number },
  crop: { width: number; height: number },
  source: { width: number; height: number },
  layout: Box,
  tile: ScreenTile,
  maxScale = 3,
): { x: number; y: number; scale: number } {
  const f = tileFraction(tile, source);
  const w = f.width * layout.width, h = f.height * layout.height;
  const fill = Math.min(crop.width * project.width / Math.max(1, w), crop.height * project.height / Math.max(1, h));
  return {
    x: (layout.left + (f.left + f.width / 2) * layout.width) / project.width,
    y: (layout.top + (f.top + f.height / 2) * layout.height) / project.height,
    scale: Math.round(Math.max(1, Math.min(maxScale, fill)) * 100) / 100,
  };
}
