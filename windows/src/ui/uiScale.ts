import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
export const UI_SCALE_OPTIONS = [80, 90, 100, 110, 125, 150];
export function normalizeUiScale(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(150, Math.max(80, Math.round(n))) : 100;
}
const read = () => { try { return normalizeUiScale(localStorage.getItem("dogsc-ui-scale")); } catch { return 100; } };
let scale = read();
const listeners = new Set<() => void>();
let zoomQueue: Promise<unknown> = Promise.resolve();
export function setUiScale(value: number, persist = true) {
  scale = normalizeUiScale(value);
  try { localStorage.setItem("dogsc-ui-scale", String(scale)); } catch { /* Optional cache. */ }
  listeners.forEach(fn => fn());
  if (persist && "__TAURI_INTERNALS__" in window) void invoke("save_preferences", { preferences: { uiScale: scale } }).catch(console.error);
}
export function useUiScale() { return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => scale); }
/** WebView zoom adjusts CSS viewport and devicePixelRatio together, preserving GPU placement. */
export function applyUiScale(value: number) {
  if ("__TAURI_INTERNALS__" in window) {
    zoomQueue = zoomQueue.catch(() => {}).then(() => getCurrentWebview().setZoom(value / 100));
    void zoomQueue.catch(console.error);
  } else {
    document.documentElement.style.zoom = String(value / 100);
  }
}
