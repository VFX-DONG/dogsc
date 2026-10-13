// The editor preview drawn by the native GPU renderer (the export's
// compositor) into a swap chain under the webview. The page keeps a hole
// where the canvas is; this hook keeps the native surface under that hole and
// tells the renderer the project and the time to show.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import type { Project } from "./model";

export interface GpuPreviewOptions {
  /** Draw on the GPU at all (main editor window only). */
  enabled: boolean;
  /** The canvas element the frames go under, null while there is none. */
  canvas: HTMLElement | null;
  project: Project | null;
  time: number;
  /** Preview volume, 0 when muted. */
  gain: number;
  /** Fraction of the full preview size drawn: 1 (the export's), 0.5 or 0.25. */
  quality: number;
}

/** The renderer's timings over its last second of drawing. */
export interface GpuPreviewStats {
  frames: number;
  seconds: number;
  /** Time to draw and present one frame, on average and at most. */
  averageMs: number;
  maxMs: number;
}

export interface GpuPreviewState {
  /** Frames are on screen: the page may hide its own picture. */
  active: boolean;
  error: string | null;
  stats: GpuPreviewStats | null;
}

/** A box's area less `hole` (in the box's own coordinates), as a clip path. */
function holePath(width: number, height: number, hole: { left: number; top: number; right: number; bottom: number }): string {
  const { left: l, top: t, right: r, bottom: b } = hole;
  return `polygon(evenodd, 0 0, ${width}px 0, ${width}px ${height}px, 0 ${height}px, 0 0, ${l}px ${t}px, ${r}px ${t}px, ${r}px ${b}px, ${l}px ${b}px, ${l}px ${t}px)`;
}

/**
 * Let the frames under the page show through `canvas`: every element around
 * it that paints a background (whatever the layout or theme) is made
 * transparent, and a copy of that background is drawn at the very bottom of
 * the page, in the same place, with a hole over the canvas. Returns the undo.
 */
function underlay(canvas: HTMLElement): () => void {
  const root = document.documentElement;
  const layer = document.createElement("div");
  layer.className = "gpu-underlay";
  document.body.prepend(layer);
  root.classList.add("gpu-preview");
  type Moved = { element: HTMLElement; saved: [string, string, string][]; copy: HTMLDivElement };
  let moved: Moved[] = [];
  const restore = () => {
    for (const { element, saved } of moved) {
      for (const [name, value, priority] of saved) {
        if (value) element.style.setProperty(name, value, priority);
        else element.style.removeProperty(name);
      }
    }
    moved = [];
    layer.replaceChildren();
  };
  const take = () => {
    restore();
    for (let element = canvas.parentElement; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      const color = style.backgroundColor, image = style.backgroundImage;
      if ((color === "transparent" || color === "rgba(0, 0, 0, 0)") && image === "none") continue;
      const copy = document.createElement("div");
      Object.assign(copy.style, {
        position: "fixed", pointerEvents: "none", backgroundColor: color, backgroundImage: image,
        backgroundSize: style.backgroundSize, backgroundPosition: style.backgroundPosition,
        backgroundRepeat: style.backgroundRepeat, borderRadius: style.borderRadius,
      });
      const names = ["background-color", "background-image"];
      moved.push({ element, copy, saved: names.map(n => [n, element.style.getPropertyValue(n), element.style.getPropertyPriority(n)]) });
      element.style.setProperty("background-color", "transparent", "important");
      element.style.setProperty("background-image", "none", "important");
    }
    // The outermost at the bottom, as the page painted them.
    for (const { copy } of [...moved].reverse()) layer.append(copy);
    last = "";
  };
  // Copies follow their elements, and the hole the canvas, as the layout moves.
  let frame = 0, last = "";
  const place = () => {
    const hole = canvas.getBoundingClientRect();
    const boxes = moved.map(({ element }) => element === root || element === document.body
      ? new DOMRect(0, 0, window.innerWidth, window.innerHeight) : element.getBoundingClientRect());
    const key = [hole, ...boxes].map(r => [r.left, r.top, r.width, r.height].join(",")).join(";");
    if (key !== last) {
      last = key;
      moved.forEach(({ copy }, i) => {
        const box = boxes[i];
        Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
        copy.style.clipPath = holePath(box.width, box.height, { left: hole.left - box.left, top: hole.top - box.top, right: hole.right - box.left, bottom: hole.bottom - box.top });
      });
    }
    frame = requestAnimationFrame(place);
  };
  take();
  place();
  // A new theme paints new backgrounds: copy them again.
  const watch = new MutationObserver(take);
  watch.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    watch.disconnect();
    cancelAnimationFrame(frame);
    restore();
    layer.remove();
    root.classList.remove("gpu-preview");
  };
}

export function useGpuPreview({ enabled, canvas, project, time, gain, quality }: GpuPreviewOptions): GpuPreviewState {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [stats, setStats] = useState<GpuPreviewStats | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const unlisten = [
      listen("gpu-preview-ready", () => alive && setReady(true)),
      listen<GpuPreviewStats>("gpu-preview-stats", event => {
        if (!alive) return;
        setStats(event.payload);
        // Development builds keep the renderer's latest timings for test scripts.
        if (location.hostname === "localhost") (window as unknown as { __dogscGpuStats?: unknown }).__dogscGpuStats = event.payload;
      }),
      listen<string>("gpu-preview-error", event => {
        if (!alive) return;
        console.error("GPU preview:", event.payload);
        setError(event.payload);
      }),
    ];
    invoke("gpu_preview_start").then(() => alive && setStarted(true)).catch(e => alive && setError(String(e)));
    return () => {
      alive = false;
      unlisten.forEach(u => u.then(f => f()));
      setStarted(false);
      setReady(false);
      setStats(null);
      invoke("gpu_preview_stop").catch(() => {});
    };
  }, [enabled]);

  // Everything below is sent once the renderer runs (and sent again when it
  // starts anew); before that there is nobody to receive it.
  // The project, at most once per frame however fast it is edited.
  const pending = useRef<Project | null>(null);
  useEffect(() => {
    if (!started || !project) return;
    const first = pending.current === null;
    pending.current = project;
    if (!first) return;
    const frame = requestAnimationFrame(() => {
      const p = pending.current;
      pending.current = null;
      if (p) invoke("gpu_preview_project", { project: p }).catch(e => console.error("GPU preview:", e));
    });
    return () => { cancelAnimationFrame(frame); pending.current = null; };
  }, [started, project]);

  useEffect(() => {
    if (started && project) invoke("gpu_preview_time", { time }).catch(() => {});
  }, [started, project, time]);

  useEffect(() => {
    if (started) invoke("gpu_preview_quality", { scale: quality }).catch(() => {});
  }, [started, quality]);

  // The renderer plays the sound; it learns the volume once it runs.
  useEffect(() => {
    if (started) invoke("gpu_preview_gain", { gain }).catch(() => {});
  }, [started, gain]);

  // Follow the canvas every frame: layout moves it without resizing it too.
  const showing = enabled && ready && !error && !!canvas;
  useEffect(() => {
    if (!started) return;
    let frame = 0, last = "";
    const follow = () => {
      const rect = canvas?.getBoundingClientRect();
      const visible = !!rect && rect.width > 1 && rect.height > 1 && !error;
      const ratio = window.devicePixelRatio || 1;
      const key = visible ? [rect.left, rect.top, rect.width, rect.height, ratio].join(",") : "hidden";
      if (key !== last) {
        last = key;
        const place = visible
          ? { x: Math.round(rect.left * ratio), y: Math.round(rect.top * ratio), width: Math.round(rect.width * ratio), height: Math.round(rect.height * ratio), visible: true }
          : { x: 0, y: 0, width: 0, height: 0, visible: false };
        invoke("gpu_preview_place", place).catch(() => {});
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [started, canvas, error]);

  // The hole only once frames are there, so the canvas never shows empty.
  useEffect(() => {
    if (!showing || !canvas) return;
    return underlay(canvas);
  }, [showing, canvas]);

  return { active: showing, error, stats };
}
