import { overlaySpan, type OverlaySpan } from "./overlaySamples";
import { clipRanges, type Project } from "./model";
import { getStylePack } from "./packaging/registry";
import { fontStack } from "./subtitles";
import { t } from "./i18n";

export type KeystrokeHudStyle = "screencast" | "keycap" | "capsule" | "minimal";
export type KeystrokeHudPosition =
  | "bottom-left"
  | "bottom-right"
  | "top-left"
  | "top-right"
  | "bottom-center";
export type KeystrokeFilter = "all" | "shortcuts-and-mouse" | "shortcuts-only";

export interface KeystrokeHudSettings {
  enabled: boolean;
  style: KeystrokeHudStyle;
  position: KeystrokeHudPosition;
  filter: KeystrokeFilter;
  /** Draw Blender-style wireframe mouse icon highlighting active L/M/R clicks. */
  showMouse: boolean;
  /** Maximum simultaneous history lines shown (1–5). */
  maxLines: number;
  /** Seconds each press stays visible before fading out. */
  holdDuration: number;
  scale: number;
  opacity: number;
  /** Unified style pack id ("acid" | "doodle" | "zine" | "marker" | custom). */
  packId?: string;
  /** Optional accent color override for the active style pack. */
  packAccent?: string;
}

export const DEFAULT_KEYSTROKE_HUD: KeystrokeHudSettings = {
  enabled: false,
  style: "screencast",
  position: "bottom-left",
  filter: "shortcuts-and-mouse",
  showMouse: true,
  maxLines: 3,
  holdDuration: 1.6,
  scale: 1,
  opacity: 0.94,
};

export interface ResolvedKeystroke {
  time: number;
  label: string;
  kind: "key" | "shortcut" | "mouse";
  mouseButton?: "left" | "right" | "middle";
}

export function keystrokeHudOf(project: Project | null): KeystrokeHudSettings {
  return { ...DEFAULT_KEYSTROKE_HUD, ...project?.keystrokeHud };
}

function mouseLabel(kind: string, modifiers?: string[]): { label: string; button: "left" | "right" | "middle" } | null {
  let button: "left" | "right" | "middle";
  let base: string;
  if (kind === "leftClick") {
    button = "left";
    base = "Left Mouse";
  } else if (kind === "rightClick") {
    button = "right";
    base = "Right Mouse";
  } else if (kind === "middleClick") {
    button = "middle";
    base = "Middle Mouse";
  } else {
    return null;
  }
  const mods = Array.isArray(modifiers) ? modifiers.filter((m) => typeof m === "string" && m.trim()) : [];
  return {
    button,
    label: mods.length ? `${mods.join(" + ")} + ${base}` : base,
  };
}

// Recorded event arrays are immutable and shared across edits (cloneProject).
// Index just key presses and clicks once, even when a take has many cuts.
type Recording = NonNullable<Project["pointerEvents"]>;
const recordingCache = new WeakMap<Recording, {length:number; items:ResolvedKeystroke[]}>();
function recordedKeys(events: Recording) {
  const cached = recordingCache.get(events);
  if (cached?.length === events.length) return cached.items;
  const items: ResolvedKeystroke[] = [];
  for (const event of events) {
    if (!Number.isFinite(event.time)) continue;
    if (event.kind === "key") {
      const label = typeof event.label === "string" ? event.label.trim() : "";
      if (label) items.push({ time:event.time, label, kind:event.shortcut ? "shortcut" : "key" });
    } else {
      const mouse = mouseLabel(event.kind, event.modifiers);
      if (mouse) items.push({ time:event.time, label:mouse.label, kind:"mouse", mouseButton:mouse.button });
    }
  }
  items.sort((a,b) => a.time - b.time);
  recordingCache.set(events,{length:events.length, items});
  return items;
}

function firstAtOrAfter(items: readonly ResolvedKeystroke[], time:number) {
  let lo=0, hi=items.length;
  while (lo<hi) {
    const mid=(lo+hi)>>>1;
    if (items[mid].time<time) lo=mid+1;
    else hi=mid;
  }
  return lo;
}

/** Map the half-open source interval of each visible clip onto the output clock. */
export function resolveKeystrokes(project: Project | null): ResolvedKeystroke[] {
  if (!project) return [];
  const sources = new Map(project.sources?.map(s => [s.id,s]));
  const result: ResolvedKeystroke[] = [];
  for (const { segment, start } of clipRanges(project.segments)) {
    if (segment.freeze || !(segment.playbackRate > 0)) continue;
    const source = segment.sourceId == null ? project :
      sources.get(segment.sourceId) ?? (segment.sourceId === project.id ? project : undefined);
    if (!source?.pointerEvents?.length) continue;
    const events = recordedKeys(source.pointerEvents);
    const end = segment.sourceStart + segment.sourceDuration;
    for (let i=firstAtOrAfter(events,segment.sourceStart); i<events.length && events[i].time<end; i++) {
      const event = events[i];
      result.push({...event,time:start + (event.time-segment.sourceStart)/segment.playbackRate});
    }
  }
  return result;
}

function matchesFilter(item:ResolvedKeystroke,filter:KeystrokeFilter) {
  return filter==="all" || item.kind==="shortcut" || (filter==="shortcuts-and-mouse" && item.kind==="mouse");
}

export function filteredKeystrokes(
  items: readonly ResolvedKeystroke[],
  filter: KeystrokeFilter,
): ResolvedKeystroke[] {
  return items.filter(item => matchesFilter(item,filter));
}

export function hasKeystrokeHud(project: Project | null): boolean {
  if (!project) return false;
  const settings = keystrokeHudOf(project);
  if (!settings.enabled) return false;
  return filteredKeystrokes(resolveKeystrokes(project), settings.filter).length > 0;
}

export function keystrokeHudRect(
  settings: KeystrokeHudSettings,
  width: number,
  height: number,
): { left: number; top: number; width: number; height: number } {
  const unit = (height / 1080) * Math.max(0.6, Math.min(2.0, settings.scale));
  const boxW = Math.min(width * 0.45, Math.round(360 * unit));
  const boxH = Math.min(height * 0.5, Math.round((settings.maxLines * 48 + (settings.showMouse ? 78 : 24)) * unit));
  const marginX = Math.round(38 * (height / 1080));
  const marginY = Math.round(42 * (height / 1080));
  let left = marginX;
  let top = height - marginY - boxH;
  if (settings.position === "bottom-right") {
    left = width - marginX - boxW;
  } else if (settings.position === "bottom-center") {
    left = (width - boxW) / 2;
  } else if (settings.position === "top-left") {
    top = marginY;
  } else if (settings.position === "top-right") {
    left = width - marginX - boxW;
    top = marginY;
  }
  return {
    left: Math.max(0, Math.round(left)),
    top: Math.max(0, Math.round(top)),
    width: Math.max(100, Math.round(boxW)),
    height: Math.max(60, Math.round(boxH)),
  };
}

function drawWireframeMouse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  activeButton: "left" | "right" | "middle" | null,
  unit: number,
) {
  ctx.save();
  const r = w * 0.46;
  const splitY = y + h * 0.42;
  const midW = w * 0.22;
  const midX = x + (w - midW) / 2;
  const lw = Math.max(1.6, 2.2 * unit);

  // Subtle shadow for readability on bright screens
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = 6 * unit;
  ctx.shadowOffsetY = 1.5 * unit;

  // Fill highlighted button quadrant
  if (activeButton) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, [r * 0.85, r * 0.85, r, r]);
    ctx.clip();
    ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
    if (activeButton === "left") {
      ctx.fillRect(x, y, midX - x, splitY - y);
    } else if (activeButton === "right") {
      ctx.fillRect(midX + midW, y, x + w - (midX + midW), splitY - y);
    } else if (activeButton === "middle") {
      ctx.fillRect(midX, y, midW, splitY - y);
    }
    ctx.restore();
  }

  // Outer mouse body outline (classic Blender Screencast Keys look)
  ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
  ctx.lineWidth = lw;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, [r * 0.85, r * 0.85, r, r]);
  ctx.stroke();

  // Horizontal button divider + middle scroll wheel dividers
  ctx.beginPath();
  ctx.moveTo(x, splitY);
  ctx.lineTo(x + w, splitY);
  ctx.moveTo(midX, y);
  ctx.lineTo(midX, splitY);
  ctx.moveTo(midX + midW, y);
  ctx.lineTo(midX + midW, splitY);
  ctx.stroke();
  ctx.restore();
}

function keycapMetrics(ctx: CanvasRenderingContext2D, label: string, unit: number) {
  const parts = label.split(/\s*\+\s*/).filter(Boolean);
  ctx.font = `600 ${24 * unit * .86}px ${fontStack("Source Han Sans SC")}`;
  const capH = 24 * unit * 1.38, plusW = 16 * unit;
  const widths = parts.map(part => Math.max(capH, ctx.measureText(part).width + 22 * unit));
  const totalW = widths.reduce((sum, w) => sum + w, 0) + Math.max(0, parts.length - 1) * plusW;
  return { parts, widths, totalW, capH, plusW };
}

/** Bound the visible stack, including wide shortcuts, mouse and shadows. */
export function measureKeys(ctx: CanvasRenderingContext2D, settings: KeystrokeHudSettings,
  events: ResolvedKeystroke[], width: number, height: number) {
  if (settings.packId) {
    const pack = getStylePack(settings.packId);
    if (pack) {
      const box = pack.measureKeystroke(width, height, settings.position, Math.max(0.6, Math.min(2, settings.scale)));
      const pad = Math.ceil(36 * (height / 1080) * Math.max(0.6, Math.min(2, settings.scale)));
      return {
        left: Math.max(0, box.left - pad),
        top: Math.max(0, box.top - pad),
        width: Math.min(width, box.width + pad * 2),
        height: Math.min(height, box.height + pad * 2),
      };
    }
  }
  const rect = keystrokeHudRect(settings, width, height);
  const unit = height / 1080 * Math.max(.6, Math.min(2, settings.scale));
  const hold = Math.max(.3, Math.min(6, settings.holdDuration));
  let first = 0, rows = 1, widest = settings.showMouse ? 46 * unit : 0;
  const labels = new Set<string>();
  ctx.save();
  ctx.letterSpacing = "0px";
  const capsule = settings.style === "capsule", minimal = settings.style === "minimal";
  ctx.font = `${minimal ? 500 : 600} ${(capsule ? 21.6 : minimal ? 24 : 30) * unit}px ${fontStack("Source Han Sans SC")}`;
  events.forEach((item, i) => {
    while (first < i && events[first].time + hold <= item.time) first++;
    rows = Math.max(rows, i - first + 1);
    if (labels.has(item.label)) return;
    labels.add(item.label);
    widest = Math.max(widest, settings.style === "keycap"
      ? keycapMetrics(ctx, item.label, unit).totalW
      : ctx.measureText(item.label).width + (capsule ? 28 * unit : 0));
  });
  ctx.restore();
  rows = Math.min(rows, Math.max(1, Math.min(5, Math.round(settings.maxLines))));
  const pad = 12 * unit;
  const w = widest + 2 * pad;
  const h = ((settings.showMouse ? 74 : 10) + 38 + (rows - 1) * (settings.style === "keycap" ? 42 : 38)) * unit + pad;
  const left = settings.position === "bottom-center" ? rect.left + (rect.width - w) / 2
    : settings.position.endsWith("right") ? rect.left + rect.width - 6 * unit + pad - w
    : rect.left + 6 * unit - pad;
  return { left, top: rect.top + rect.height - h, width: w, height: h };
}

/**
 * Draw the Keystroke & Mouse HUD at `time`. Returns true if any element was painted.
 * Shared verbatim between live preview and 4K GPU export.
 */
export function drawKeystrokeHud(
  ctx: CanvasRenderingContext2D,
  project: Project,
  time: number,
  width: number,
  height: number,
  prepared?: ResolvedKeystroke[],
): boolean {
  const settings = keystrokeHudOf(project);
  if (!settings.enabled) return false;
  const all = prepared ?? resolveKeystrokes(project);
  if (!all.length) return false;

  const hold = Math.max(0.3, Math.min(6, settings.holdDuration));
  const fadeDur = Math.min(0.35, hold * 0.28);
  // Search just the live interval, including simultaneous presses.
  const recent: ResolvedKeystroke[] = [];
  for (let i=firstAtOrAfter(all,time-hold); i<all.length && all[i].time<=time; i++) {
    if (time<all[i].time+hold && matchesFilter(all[i],settings.filter)) recent.push(all[i]);
  }
  recent.splice(0,Math.max(0,recent.length-Math.max(1,Math.min(5,Math.round(settings.maxLines)))));
  if (!recent.length) return false;

  if (settings.packId) {
    const pack = getStylePack(settings.packId);
    if (pack) {
      pack.renderKeystroke({
        ctx,
        width,
        height,
        unit: height / 1080,
        position: settings.position,
        scale: Math.max(0.6, Math.min(2.0, settings.scale)),
        opacity: Math.max(0.15, Math.min(1, settings.opacity)),
        accent: settings.packAccent,
        showMouse: settings.showMouse,
        items: recent.map((item) => {
          const age = Math.max(0, time - item.time);
          const rem = hold - age;
          const alpha = rem < fadeDur ? Math.max(0, rem / Math.max(0.01, fadeDur)) : 1;
          return {
            label: item.label,
            kind: item.kind,
            mouseButton: item.mouseButton,
            alpha,
            age,
          };
        }),
      });
      return true;
    }
  }

  const unit = (height / 1080) * Math.max(0.6, Math.min(2.0, settings.scale));
  const rect = keystrokeHudRect(settings, width, height);
  const isRight = settings.position === "bottom-right" || settings.position === "top-right";
  const isCenter = settings.position === "bottom-center";
  const align: CanvasTextAlign = isRight ? "right" : isCenter ? "center" : "left";
  const anchorX = isRight ? rect.left + rect.width - 6 * unit : isCenter ? rect.left + rect.width / 2 : rect.left + 6 * unit;

  // Detect any mouse click pressed within the last 0.45s for crisp button illumination
  const latestMouse = [...recent]
    .reverse()
    .find((item) => item.kind === "mouse" && time - item.time < Math.min(0.55, hold));
  const activeMouseButton = latestMouse?.mouseButton ?? null;

  const mouseW = 38 * unit;
  const mouseH = 52 * unit;
  const mouseBottom = rect.top + rect.height - 6 * unit;
  const mouseTop = mouseBottom - mouseH;
  const mouseX = isRight
    ? rect.left + rect.width - mouseW - 8 * unit
    : isCenter
      ? rect.left + (rect.width - mouseW) / 2
      : rect.left + 8 * unit;

  ctx.save();
  ctx.letterSpacing = "0px";
  if (settings.showMouse) {
    const newestAge = time - recent[recent.length - 1].time;
    const mouseAlpha =
      newestAge > hold - fadeDur ? Math.max(0, (hold - newestAge) / Math.max(0.01, fadeDur)) : 1;
    ctx.globalAlpha = Math.max(0, Math.min(1, settings.opacity * mouseAlpha));
    drawWireframeMouse(ctx, mouseX, mouseTop, mouseW, mouseH, activeMouseButton, unit);
  }

  const fontSize = (settings.style === "screencast" ? 30 : 24) * unit;
  const rowGap = (settings.style === "keycap" ? 42 : 38) * unit;
  const stackBottom = settings.showMouse ? mouseTop - 16 * unit : rect.top + rect.height - 10 * unit;

  // Draw from newest (bottom) upward (older) just like Blender Screencast Keys
  for (let idx = 0; idx < recent.length; idx++) {
    const item = recent[recent.length - 1 - idx];
    const age = time - item.time;
    // An inserted event must be legible at the paused insertion frame.
    const enterAlpha = 0.8 + 0.2 * Math.min(1, age / 0.08);
    const exitAlpha = age > hold - fadeDur ? Math.max(0, (hold - age) / Math.max(0.01, fadeDur)) : 1;
    const stackFade = Math.max(0.45, 1 - idx * 0.16);
    const alpha = Math.max(0, Math.min(1, settings.opacity * enterAlpha * exitAlpha * stackFade));
    if (alpha <= 0.01) continue;

    const y = stackBottom - idx * rowGap - fontSize * 0.5;
    ctx.save();
    ctx.globalAlpha = alpha;

    if (settings.style === "screencast" || settings.style === "minimal") {
      ctx.font = `${settings.style === "screencast" ? 600 : 500} ${fontSize}px ${fontStack("Source Han Sans SC")}`;
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
      ctx.shadowBlur = (settings.style === "screencast" ? 7 : 5) * unit;
      ctx.shadowOffsetY = 2 * unit;
      ctx.fillStyle = "#ffffff";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(8,12,20,.88)";
      ctx.lineWidth = Math.max(1,3*unit);
      ctx.strokeText(item.label,anchorX,y);
      ctx.shadowColor = "transparent";
      ctx.fillText(item.label, anchorX, y);
    } else if (settings.style === "capsule") {
      ctx.font = `600 ${fontSize * 0.9}px ${fontStack("Source Han Sans SC")}`;
      const textW = ctx.measureText(item.label).width;
      const padX = 14 * unit;
      const pillH = fontSize * 1.42;
      const pillW = textW + padX * 2;
      const pillX = isRight ? anchorX - pillW : isCenter ? anchorX - pillW / 2 : anchorX;
      ctx.fillStyle = "rgba(18, 22, 30, 0.78)";
      ctx.beginPath();
      ctx.roundRect(pillX, y - pillH / 2, pillW, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
      ctx.lineWidth = Math.max(1, 1.2 * unit);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(item.label, pillX + pillW / 2, y);
    } else {
      // "keycap": macOS frosted 3D keycaps split on " + "
      const { parts, widths, totalW, capH, plusW } = keycapMetrics(ctx, item.label, unit);
      let cx = isRight ? anchorX - totalW : isCenter ? anchorX - totalW / 2 : anchorX;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      parts.forEach((part, pIdx) => {
        const w = widths[pIdx];
        const cy = y - capH / 2;
        // Keycap bottom bevel
        ctx.fillStyle = "rgba(10, 12, 18, 0.85)";
        ctx.beginPath();
        ctx.roundRect(cx, cy + 2.5 * unit, w, capH, 7 * unit);
        ctx.fill();
        // Keycap top surface
        ctx.fillStyle = "rgba(38, 44, 56, 0.92)";
        ctx.beginPath();
        ctx.roundRect(cx, cy, w, capH, 7 * unit);
        ctx.fill();
        ctx.strokeStyle = "rgba(213, 228, 255, 0.55)";
        ctx.lineWidth = Math.max(1, 1.1 * unit);
        ctx.stroke();
        ctx.fillStyle = "#f4f7ff";
        ctx.fillText(part, cx + w / 2, y);
        cx += w;
        if (pIdx < parts.length - 1) {
          ctx.strokeStyle="rgba(8,12,20,.85)";ctx.lineWidth=Math.max(1,2*unit);
          ctx.strokeText("+",cx+plusW/2,y);
          ctx.fillStyle = "#ffffff";
          ctx.fillText("+", cx + plusW / 2, y);
          cx += plusW;
        }
      });
    }
    ctx.restore();
  }

  ctx.restore();
  return true;
}

/** Sample keystroke HUD intervals for GPU export/preview bitmap track. */
export function keystrokeTrackSpans(project: Project, total: number): OverlaySpan[] {
  const settings = keystrokeHudOf(project);
  if (!settings.enabled || total <= 0) return [];
  const items = filteredKeystrokes(resolveKeystrokes(project), settings.filter);
  const hold = Math.max(0.3, Math.min(6, settings.holdDuration));
  const fade = Math.min(0.35, hold * 0.28);
  // Packs animate their newest chip for up to 200 ms. The plain stack fades
  // in each row over 80 ms. A mouse button changes discretely at 550 ms.
  const enter = settings.packId ? 0.2 : 0.08;
  const rows = settings.packId ? 1 : Math.max(1, Math.min(5, Math.round(settings.maxLines)));
  const cuts = new Set([0,total]);
  for (const item of items) {
    const end = item.time + hold;
    const points = [item.time, item.time + enter, end - fade, end];
    if (!settings.packId && settings.showMouse && item.kind === "mouse") points.push(item.time + 0.55);
    for (const t of points) if (t > 0 && t < total) cuts.add(t);
  }
  const sorted = [...cuts].sort((a,b)=>a-b);
  const spans: OverlaySpan[] = [];
  let first=0, after=0;
  for (let i=1;i<sorted.length;i++) {
    const start=sorted[i-1], end=sorted[i];
    while (after<items.length && items[after].time<=start) after++;
    while (first<after && items[first].time+hold<=start) first++;
    if (first===after) continue;
    const oldest=items[Math.max(first,after-rows)].time;
    const newest=items[after-1].time;
    const moving=start<newest+enter || end>oldest+hold-fade;
    spans.push(overlaySpan(start,end,moving ? project.fps : undefined));
  }
  return spans;
}

export const KEYSTROKE_PRESETS: readonly {
  id: KeystrokeHudStyle;
  label: string;
  description: string;
}[] = [
  { id: "screencast", label: "Blender 线框风", description: "竖排操作 + 线框鼠标高亮" },
  { id: "keycap", label: "磨砂键帽", description: "macOS 立体键帽组合" },
  { id: "capsule", label: "毛玻璃胶囊", description: "圆角半透明深色胶囊" },
  { id: "minimal", label: "极简纯文字", description: "轻盈悬浮柔影文字" },
];

export function keystrokeEmptyHint() {
  return t("按键和鼠标提示直接读取录制记录，随片段剪裁和变速同步显示。可用过滤选项控制显示内容。");
}
