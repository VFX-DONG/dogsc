import { invoke } from "@tauri-apps/api/core";
import type { mediaPreviewArgs } from "./screenGroup";

export function createPreviewQueue(limit = 2) {
  let active = 0;
  const queue: (() => void)[] = [];
  const pending = new Map<string, { promise: Promise<unknown>; needed: (() => boolean)[] }>();
  return function request<T>(key: string, run: () => Promise<T>, needed = () => true): Promise<T> {
    const existing = pending.get(key);
    if (existing) { existing.needed.push(needed); return existing.promise as Promise<T>; }
    const consumers = [needed];
    const promise = new Promise<T>((resolve, reject) => {
      const start = () => {
        active++;
        void Promise.resolve().then(() => {
          if (!consumers.some(check => check())) throw new DOMException("Preview superseded", "AbortError");
          return run();
        }).then(resolve, reject).finally(() => {
          active--; pending.delete(key); queue.shift()?.();
        });
      };
      if (active < limit) start(); else queue.push(start);
    });
    pending.set(key, { promise, needed: consumers });
    return promise;
  };
}
const request = createPreviewQueue();
export type MediaPreview = { thumbnails: string[]; waveform: number[] };
export function loadMediaPreview(args: ReturnType<typeof mediaPreviewArgs>, needed?: () => boolean) {
  return request(JSON.stringify(args), () => invoke<MediaPreview>("get_media_preview", args), needed);
}
