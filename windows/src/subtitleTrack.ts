import { invoke } from "@tauri-apps/api/core";
import { totalDuration, type Project } from "./model";
import { layoutSubtitle, loadSubtitleFonts, subtitleStyle, type Subtitle } from "./subtitles";

/** Whether the project has any subtitle text to draw. */
export function hasSubtitles(project: Pick<Project, "subtitles">) {
  return ((project.subtitles as Subtitle[] | undefined) || []).some(item => item.text.trim());
}

/** A stable name (64-bit FNV-1a, hex) for what a subtitle picture shows. */
export function subtitleKey(text: string) {
  let a = 0x811c9dc5, b = 0xcbf29ce4;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (a >>> 7), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Pictures known to be stored on the native side (this session). */
const stored = new Set<string>();

/** What a subtitle needs around its box: the outline and the shadow. */
function margin(style: ReturnType<typeof subtitleStyle>, height: number) {
  const unit = height / 1080;
  return Math.ceil((style.strokeWidth + (style.shadow ? style.shadowBlur * 1.5 + 2 : 0)) * unit) + 2;
}

/**
 * The subtitle track the GPU compositor draws at `width`×`height` (preview
 * and export): each subtitle a picture of its own, cropped to its box and
 * named by what it shows, so only new or changed subtitles are drawn; their
 * pixels go to the native side raw. Drawing yields to the page every few
 * milliseconds; `current` returning false abandons a superseded track.
 * Returns the track (its `exportSubtitleTrack`), or null.
 */
export async function renderSubtitleTrack(p: Project, width: number, height: number, current: () => boolean = () => true): Promise<string | null> {
  const total = totalDuration(p);
  const items = ((p.subtitles as Subtitle[] | undefined) || []).filter(item => item.text.trim() && item.duration > 0 && item.start < total);
  if (!items.length) return null;
  await loadSubtitleFonts(p);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;
  const plans = items.map(item => {
    const style = subtitleStyle(p, item);
    const { box } = layoutSubtitle(measure, item.text, style, width, height);
    const m = margin(style, height);
    const w = Math.max(1, Math.ceil(box.width + m * 2)), h = Math.max(1, Math.ceil(box.height + m * 2));
    // Position lives in the manifest rectangle. Moving a caption reuses its pixels.
    const pixels = { ...style, x:0, y:0 };
    return { item, style, left: box.left - m, top: box.top - m, w, h, key: subtitleKey(JSON.stringify(["wrap-v2", item.text, pixels, width, height])) };
  });
  const unknown = [...new Set(plans.map(plan => plan.key))].filter(key => !stored.has(key));
  if (unknown.length) {
    const present = await invoke<boolean[]>("subtitle_images_present", { keys: unknown });
    unknown.forEach((key, i) => { if (present[i]) stored.add(key); });
  }
  const canvas = document.createElement("canvas");
  let slice = performance.now();
  // Several pictures on their way at once: the native side stores them in parallel.
  let sending: Promise<unknown>[] = [];
  for (const plan of plans) {
    if (stored.has(plan.key)) continue;
    if (!current()) return null;
    canvas.width = plan.w; canvas.height = plan.h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const { draw } = layoutSubtitle(ctx, plan.item.text, plan.style, width, height);
    ctx.translate(-plan.left, -plan.top);
    draw();
    const pixels = ctx.getImageData(0, 0, plan.w, plan.h).data;
    const key = plan.key;
    sending.push(invoke("store_subtitle_image", new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), {
      headers: { "x-key": key, "x-width": String(plan.w), "x-height": String(plan.h) },
    }).then(() => stored.add(key)));
    if (sending.length >= 8) { await Promise.all(sending); sending = []; }
    if (performance.now() - slice > 8) { await new Promise(resolve => setTimeout(resolve, 0)); slice = performance.now(); }
  }
  await Promise.all(sending);
  if (!current()) return null;
  const entries = plans.map(plan => ({
    start: plan.item.start, end: Math.min(total, plan.item.start + plan.item.duration), key: plan.key,
    rect: [plan.left / width, plan.top / height, plan.w / width, plan.h / height],
  }));
  return invoke<string>("prepare_subtitle_track", { entries });
}
