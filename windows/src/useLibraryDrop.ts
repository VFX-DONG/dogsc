import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { Segment } from "./model";
import { t } from "./i18n";

export const LIBRARY_DRAG_TYPE = "application/x-dogsc-library-item";
export function libraryInsertion(segments: readonly Segment[], time: number) {
  if (!Number.isFinite(time)) throw Error(t("无效的插入位置"));
  let clock = 0;
  for (const segment of segments) {
    if (time >= clock && time < (segment.start ?? 0)) return { beforeSegmentId: segment.id, time };
    clock = Math.max(clock, segment.start ?? 0);
    const duration = segment.sourceDuration / segment.playbackRate;
    if (!Number.isFinite(duration) || duration <= 0) throw Error(t("片段时长无效"));
    if (time < clock + duration / 2) return { beforeSegmentId: segment.id, time: clock };
    clock += duration;
  }
  return { beforeSegmentId: undefined, time: !segments.length || time === Number.MAX_VALUE ? clock : Math.max(clock,time) };
}

export default function useLibraryDrop(
  segments: readonly Segment[], pps: number, viewport: RefObject<HTMLDivElement | null>, busy: boolean,
  insert: (id: string, beforeSegmentId?: string, at?: number) => Promise<void>, onError: (error: unknown) => void,
  previewRef?: RefObject<HTMLElement | null>,
  onFolderDrop?: (id: string, folderId: string | null) => void,
  overlay?: (id: string, at?: number, point?: {x:number;y:number}) => Promise<void>,
) {
  const folderTarget = useRef<HTMLElement | null>(null);
  /** Library folder tile (or the "back to root" crumb, folder "") under the pointer. */
  function folderAt(x: number, y: number) {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-library-folder]") || null;
    if (folderTarget.current !== element) {
      folderTarget.current?.classList.remove("drop-target");
      element?.classList.add("drop-target");
      folderTarget.current = element;
    }
    return element;
  }
  const [indicator, setIndicator] = useState<ReturnType<typeof libraryInsertion> | null>(null);
  const [ghost, setGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  const [previewActive, setPreviewActive] = useState(false);
  const current = useRef({ segments, pps, busy, insert, onError, previewRef, overlay });
  current.current = { segments, pps, busy, insert, onError, previewRef, overlay };
  const gesture = useRef<{ x: number; frame: number } | null>(null);
  const pointer = useRef<{
    id: string; pointerId: number; element: HTMLElement; startX: number; startY: number;
    x: number; y: number; started: boolean; onDragged: () => void; cleanup: () => void;
  } | null>(null);
  function reset(updateState = true) {
    if (gesture.current) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
    const active = pointer.current;
    pointer.current = null;
    if (active) {
      active.cleanup();
      try { if (active.element.hasPointerCapture(active.pointerId)) active.element.releasePointerCapture(active.pointerId); } catch { /* The card may have unmounted. */ }
    }
    if (updateState) { setIndicator(null); setGhost(null); setPreviewActive(false); }
  }
  function position(x: number) {
    const el = viewport.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return libraryInsertion(current.current.segments, Math.max(0, x - rect.left + el.scrollLeft) / current.current.pps);
  }
  function inside(x: number, y: number) {
    const rect = viewport.current?.getBoundingClientRect();
    return !!rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }
  function insidePreview(x: number, y: number) {
    const rect = current.current.previewRef?.current?.getBoundingClientRect();
    return !!rect && rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }
  function drop(id:string, target:ReturnType<typeof position>, x:number, y:number) {
    const state = current.current;
    if (!id || id.length >= 256 || state.busy) return;
    const preview = insidePreview(x,y);
    if (state.overlay && (preview || document.elementFromPoint(x,y)?.closest('[data-track-kind="stickers"]'))) {
      const rect = preview && state.previewRef?.current?.querySelector(".video-canvas")?.getBoundingClientRect();
      const point = rect && rect.width && rect.height ? {
        x: Math.max(0,Math.min(1,(x-rect.left)/rect.width)), y: Math.max(0,Math.min(1,(y-rect.top)/rect.height)),
      } : undefined;
      const el = viewport.current;
      const at = !preview && el ? Math.max(0,x-el.getBoundingClientRect().left+el.scrollLeft)/state.pps : undefined;
      void state.overlay(id,at,point).catch(state.onError);
    } else submit(id,target);
  }
  function appendTarget() { return libraryInsertion(current.current.segments, Number.MAX_VALUE); }
  function targetAt(x: number, y: number) {
    return insidePreview(x, y) ? appendTarget() : inside(x, y) ? position(x) : null;
  }
  function submit(id: string, target: ReturnType<typeof libraryInsertion> | null) {
    if (!id || id.length >= 256 || !target || current.current.busy) return;
    try { void current.current.insert(id, target.beforeSegmentId, target.time).catch(current.current.onError); }
    catch (error) { current.current.onError(error); }
  }
  function tick() {
    const el = viewport.current, active = gesture.current;
    if (!active || current.current.busy) { reset(); return; }
    const dragging = pointer.current;
    const preview = !!dragging && insidePreview(dragging.x, dragging.y);
    if (dragging) setPreviewActive(preview);
    if (!el || preview || (dragging && !inside(dragging.x, dragging.y))) {
      setIndicator(null);
      active.frame = requestAnimationFrame(tick);
      return;
    }
    const rect = el.getBoundingClientRect();
    const edge = Math.min(48, rect.width / 4);
    const dx = active.x < rect.left + edge ? -Math.min(18, (rect.left + edge - active.x) / 3)
      : active.x > rect.right - edge ? Math.min(18, (active.x - rect.right + edge) / 3) : 0;
    if (dx) {
      el.scrollLeft = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + dx));
      setIndicator(position(active.x));
    }
    active.frame = requestAnimationFrame(tick);
  }
  function startPointerDrag(id: string, event: ReactPointerEvent<HTMLElement>, onDragged: () => void) {
    if (event.button !== 0 || current.current.busy || pointer.current || !id || id.length >= 256) return;
    reset();
    const active = {
      id, pointerId: event.pointerId, element: event.currentTarget,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      started: false, onDragged, cleanup: () => {},
    };
    const move = (next: PointerEvent) => {
      if (pointer.current !== active || next.pointerId !== active.pointerId) return;
      if (current.current.busy) { reset(); return; }
      active.x = next.clientX; active.y = next.clientY;
      if (!active.started && Math.hypot(active.x - active.startX, active.y - active.startY) >= 5) {
        active.started = true;
        active.onDragged();
        gesture.current = { x: active.x, frame: requestAnimationFrame(tick) };
      }
      if (!active.started) return;
      next.preventDefault();
      if (gesture.current) gesture.current.x = active.x;
      setGhost({ id: active.id, x: active.x + 12, y: active.y + 12 });
      if (onFolderDrop) folderAt(active.x, active.y);
      const preview = insidePreview(active.x, active.y);
      setPreviewActive(preview);
      setIndicator(!preview && inside(active.x, active.y) ? position(active.x) : null);
    };
    const finish = (next: PointerEvent, cancelled: boolean) => {
      if (pointer.current !== active || next.pointerId !== active.pointerId) return;
      const folder = !cancelled && active.started && onFolderDrop ? folderAt(next.clientX, next.clientY) : null;
      const target = !cancelled && active.started && !current.current.busy && !folder ? targetAt(next.clientX, next.clientY) : null;
      if (active.started) next.preventDefault();
      folderTarget.current?.classList.remove("drop-target");
      folderTarget.current = null;
      reset();
      if (folder && onFolderDrop) onFolderDrop(active.id, folder.getAttribute("data-library-folder") || null);
      else if (target) drop(active.id,target,next.clientX,next.clientY);
    };
    const up = (next: PointerEvent) => finish(next, false);
    const cancel = (next: PointerEvent) => finish(next, true);
    const blur = () => reset();
    active.cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("lostpointercapture", cancel);
      window.removeEventListener("blur", blur);
    };
    pointer.current = active;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("lostpointercapture", cancel);
    window.addEventListener("blur", blur);
    try { active.element.setPointerCapture(active.pointerId); } catch { /* Window listeners still track the pointer. */ }
  }
  useEffect(() => {
    const cancel = () => reset();
    window.addEventListener("dragend", cancel);
    window.addEventListener("drop", cancel);
    return () => {
      window.removeEventListener("dragend", cancel);
      window.removeEventListener("drop", cancel);
      reset(false);
    };
  }, []);
  const accepts = (event: DragEvent<HTMLElement>) => !current.current.busy && Array.from(event.dataTransfer.types).includes(LIBRARY_DRAG_TYPE);
  return {
    indicator,
    ghost,
    previewActive,
    startPointerDrag,
    handlers: {
      onDragOver(event: DragEvent<HTMLDivElement>) {
        if (pointer.current) return;
        if (!accepts(event)) return;
        event.preventDefault(); event.dataTransfer.dropEffect = "copy";
        setPreviewActive(false);
        setIndicator(position(event.clientX));
        if (!gesture.current) gesture.current = { x: event.clientX, frame: requestAnimationFrame(tick) };
        else gesture.current.x = event.clientX;
      },
      onDragLeave(event: DragEvent<HTMLDivElement>) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) reset();
      },
      onDrop(event: DragEvent<HTMLDivElement>) {
        if (pointer.current) return;
        if (!accepts(event)) { reset(); return; }
        event.preventDefault(); event.stopPropagation();
        const id = event.dataTransfer.getData(LIBRARY_DRAG_TYPE), target = position(event.clientX);
        reset();
        drop(id,target,event.clientX,event.clientY);
      },
    },
    previewHandlers: {
      onDragOver(event: DragEvent<HTMLElement>) {
        if (pointer.current || !accepts(event) || !insidePreview(event.clientX, event.clientY)) return;
        event.preventDefault(); event.dataTransfer.dropEffect = "copy";
        if (gesture.current) cancelAnimationFrame(gesture.current.frame);
        gesture.current = null;
        setIndicator(null); setPreviewActive(true);
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) reset();
      },
      onDrop(event: DragEvent<HTMLElement>) {
        if (pointer.current) return;
        if (!accepts(event) || !insidePreview(event.clientX, event.clientY)) { reset(); return; }
        event.preventDefault(); event.stopPropagation();
        const id = event.dataTransfer.getData(LIBRARY_DRAG_TYPE), target = appendTarget();
        reset(); drop(id,target,event.clientX,event.clientY);
      },
    },
  };
}
