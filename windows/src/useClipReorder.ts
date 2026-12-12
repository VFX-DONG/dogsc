import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { planMove } from "./timelineGaps";
import { clipRanges, type Segment } from "./model";
import { clipDragIds, clipGroupInsertionIndex, reorderClipGroup } from "./clipReorderGeometry";

import { snapEdges, type DragTargets } from "./timelineSnap";

export interface ClipDrag { copying:boolean; id: string; ids: string[]; toIndex: number; insertionTime: number; requested: number; guide: number | null; shifts: Record<string, number> }
export interface ClipReorderSelection {
  extraEdges?: (ids:string[]) => number[];
  targets?: (ids:string[],copy:boolean) => DragTargets | undefined;
  move?: (ids:string[], time:number) => void;
  selectedIds: readonly string[];
  commitGroup: (ids: string[], index: number) => void;
  selectSingle?: (id: string) => void;
  /** Alt+drag: insert copies of the dragged clips at the drop time instead of moving them. */
  toOverlay?: (id:string,copy:boolean,at:number)=>void;
  duplicateGroup?: (ids: string[], insertionTime: number) => void;
}
export default function useClipReorder(segments: Segment[], pps: number, scroll: RefObject<HTMLDivElement | null>,
  pause: () => void, commit: (id: string, index: number) => void, begin: () => () => void, selection?: ClipReorderSelection) {
  const [drag, setDrag] = useState<ClipDrag | null>(null);
  const active = useRef<{ id: string; ids: string[]; selectOnStart: boolean; baseline: string; x: number; y: number; startX: number; grabX: number; width: number; element: HTMLElement; pointerId: number; started: boolean; alt?: boolean; extraEdges?: number[]; finish?: () => void; targets?: DragTargets; copyTargets?: DragTargets; result?: ClipDrag } | null>(null);
  const latest = useRef({ segments, pps, pause, commit, begin, selection }); latest.current = { segments, pps, pause, commit, begin, selection };
  const signature = (items: Segment[]) => JSON.stringify(items.map(item => [item.id, item.start, item.sourceDuration, item.playbackRate]));
  const commitMove = (ids: string[], index: number) => {
    if (latest.current.selection) latest.current.selection.commitGroup(ids, index);
    else latest.current.commit(ids[0], index);
  };
  const frame = useRef(0), suppress = useRef(false);
  const update = () => {
    const a = active.current, content = scroll.current?.querySelector<HTMLElement>(".timeline-content");
    if (!a || !content || !a.started) return;
    const { segments, pps } = latest.current;
    if (signature(segments) !== a.baseline) { a.result = undefined; setDrag(null); return; }
    const original = new Map(clipRanges(segments).map(r => [r.segment.id,r.start]));
    const origin = original.get(a.ids[0])!;
    const raw = origin + (a.x-a.grabX-content.getBoundingClientRect().left)/pps-original.get(a.id)!;
    const offsets = clipRanges(segments).filter(r=>a.ids.includes(r.segment.id))
      .flatMap(r=>[r.start-origin,r.end-origin]);
    if (!a.alt && a.extraEdges) offsets.push(...a.extraEdges.map(t=>t-origin));
    const snapped = snapEdges(raw,offsets,a.alt ? a.copyTargets : a.targets);
    const requested = Math.max(snapped.value,-Math.min(0,...offsets));
    // Index-only callers still use packed reordering. The editor commits output time.
    const ordered = latest.current.selection?.move
      ? planMove(segments,a.ids,requested)
      : clipRanges(reorderClipGroup(segments,a.ids,clipGroupInsertionIndex(segments,a.ids,
          (a.x-a.grabX+a.width/2-content.getBoundingClientRect().left)/pps)));
    const toIndex = ordered.findIndex(r => r.segment.id === a.ids[0]);
    const insertionTime = a.alt ? Math.max(0,requested) : ordered[toIndex].start;
    const shifts: Record<string, number> = {};
    for (const r of ordered) shifts[r.segment.id] = (r.start-original.get(r.segment.id)!)*pps;
    if (a.alt) {
      // Slide the selected tiles to the copy destination, without a floating ghost.
      for (const id of original.keys()) shifts[id] = a.ids.includes(id) ? (insertionTime-origin)*pps : 0;
    }
    a.result = { copying:!!a.alt, id: a.id, ids: a.ids, toIndex, insertionTime, requested, guide: Math.abs(insertionTime-snapped.value)<1e-8 ? snapped.guide : null, shifts };
    setDrag(a.result);
  };
  const tick = () => {
    const a = active.current, viewport = scroll.current;
    if (!a || !a.started || !viewport) return;
    const r = viewport.getBoundingClientRect();
    const delta = a.x < r.left + 32 ? -12 : a.x > r.right - 32 ? 12 : 0;
    if (delta) {
      const before = viewport.scrollLeft;
      viewport.scrollLeft += delta;
      if (viewport.scrollLeft !== before) update();
    }
    frame.current = requestAnimationFrame(tick);
  };
  const finish = (cancel = false) => {
    const a = active.current; active.current = null;
    cancelAnimationFrame(frame.current); setDrag(null);
    if (!a) return;
    if (a.element.hasPointerCapture(a.pointerId)) a.element.releasePointerCapture(a.pointerId);
    a.finish?.();
    if (a.started) {
      suppress.current = true;
      const track = scroll.current?.querySelector(".video-track")?.getBoundingClientRect();
      if (!cancel && a.result && signature(latest.current.segments) === a.baseline && track && (latest.current.selection?.move || (a.y >= track.top - 40 && a.y <= track.bottom + 40))) {
        if (a.ids.length===1 && latest.current.selection?.toOverlay && document.elementFromPoint(a.x,a.y)?.closest('[data-track-kind="stickers"]'))
          latest.current.selection.toOverlay(a.id,!!a.alt,a.result.requested);
        else if (a.alt && latest.current.selection?.duplicateGroup) latest.current.selection.duplicateGroup(a.ids, a.result.insertionTime);
        else if (latest.current.selection?.move) latest.current.selection.move(a.ids,a.result.requested);
        else commitMove(a.ids, a.result.toIndex);
      }
    }
  };
  useEffect(() => () => {
    cancelAnimationFrame(frame.current);
    const a = active.current; active.current = null;
    if (a?.element.hasPointerCapture(a.pointerId)) a.element.releasePointerCapture(a.pointerId);
    a?.finish?.();
  }, []);
  return { drag, consumeClick: () => { const value = suppress.current; suppress.current = false; return value; },
    handlers: (id: string) => ({
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (active.current || e.button !== 0 || (e.target as HTMLElement).closest(".trim-handle")) return;
        suppress.current = false;
        const ids = clipDragIds(latest.current.segments, latest.current.selection?.selectedIds || [], id);
        if (!ids.length) return;
        const r = e.currentTarget.getBoundingClientRect();
        active.current = { id, ids, selectOnStart: !latest.current.selection?.selectedIds.includes(id), baseline: signature(latest.current.segments), x: e.clientX, y: e.clientY, startX: e.clientX, grabX: e.clientX - r.left, width: r.width, element: e.currentTarget, pointerId: e.pointerId, started: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const a = active.current; if (!a || e.pointerId !== a.pointerId) return;
        const changed = a.x !== e.clientX || a.y !== e.clientY || !!a.alt !== !!e.altKey;
        a.x = e.clientX; a.y = e.clientY; a.alt = e.altKey;
        if (!a.started && (Math.abs(a.x - a.startX) >= (latest.current.selection?.move ? 2 : 5) || (latest.current.selection?.toOverlay && document.elementFromPoint(a.x,a.y)?.closest('[data-track-kind="stickers"]')))) {
          if (a.selectOnStart) latest.current.selection?.selectSingle?.(a.id);
          a.started = true; a.finish = latest.current.begin(); latest.current.pause();
          a.extraEdges = latest.current.selection?.extraEdges?.(a.ids);
          a.targets = latest.current.selection?.targets?.(a.ids,false);
          a.copyTargets = latest.current.selection?.targets?.(a.ids,true);
          if (!latest.current.selection?.move) tick();
        }
        if (a.started) { e.preventDefault(); if (changed) update(); }
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const a = active.current;
        if (!a || a.pointerId !== e.pointerId) return;
        a.x = e.clientX; a.y = e.clientY; a.alt = e.altKey;
        if (a.started) update();
        finish();
      },
      onPointerCancel: (e: PointerEvent<HTMLElement>) => { if (active.current?.pointerId === e.pointerId) finish(true); },
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => { if (active.current?.pointerId === e.pointerId) finish(true); },
      onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
        if (!e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault(); e.stopPropagation();
        const { segments, selection } = latest.current;
        const ids = clipDragIds(segments, selection?.selectedIds || [], id);
        if (!ids.length) return;
        if (!selection?.selectedIds.includes(id)) selection?.selectSingle?.(id);
        const index = segments.findIndex(segment => segment.id === ids[0]);
        commitMove(ids, Math.max(0, Math.min(segments.length - ids.length, index + (e.key === "ArrowLeft" ? -1 : 1))));
      },
    }),
  };
}
