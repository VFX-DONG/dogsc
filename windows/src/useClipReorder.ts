import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { Segment } from "./model";
import { clipDragIds, clipGroupInsertionIndex, reorderClipGroup } from "./clipReorderGeometry";

export interface ClipDrag { id: string; ids: string[]; count: number; x: number; y: number; width: number; toIndex: number; insertionTime: number; shifts: Record<string, number> }
export interface ClipReorderSelection {
  selectedIds: readonly string[];
  commitGroup: (ids: string[], index: number) => void;
  selectSingle?: (id: string) => void;
  /** Alt+drag: insert copies of the dragged clips at the drop time instead of moving them. */
  duplicateGroup?: (ids: string[], insertionTime: number) => void;
}
export default function useClipReorder(segments: Segment[], pps: number, scroll: RefObject<HTMLDivElement | null>,
  pause: () => void, commit: (id: string, index: number) => void, begin: () => () => void, selection?: ClipReorderSelection) {
  const [drag, setDrag] = useState<ClipDrag | null>(null);
  const active = useRef<{ id: string; ids: string[]; selectOnStart: boolean; baseline: string; x: number; y: number; startX: number; startY: number; grabX: number; grabY: number; width: number; element: HTMLElement; pointerId: number; started: boolean; alt?: boolean; finish?: () => void; result?: ClipDrag } | null>(null);
  const latest = useRef({ segments, pps, pause, commit, begin, selection }); latest.current = { segments, pps, pause, commit, begin, selection };
  const signature = (items: Segment[]) => JSON.stringify(items.map(item => [item.id, item.sourceDuration, item.playbackRate]));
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
    const original: Record<string, number> = {}; let offset = 0;
    for (const s of segments) { original[s.id] = offset; offset += s.sourceDuration / s.playbackRate; }
    const dropTime = (a.x - a.grabX + a.width / 2 - content.getBoundingClientRect().left) / pps;
    const toIndex = clipGroupInsertionIndex(segments, a.ids, dropTime);
    const ordered = reorderClipGroup(segments, a.ids, toIndex);
    const shifts: Record<string, number> = {}; offset = 0;
    for (const s of ordered) { shifts[s.id] = (offset - original[s.id]) * pps; offset += s.sourceDuration / s.playbackRate; }
    const insertionTime = ordered.slice(0, toIndex).reduce((sum, s) => sum + s.sourceDuration / s.playbackRate, 0);
    const width = segments.filter(segment => a.ids.includes(segment.id)).reduce((sum, segment) => sum + segment.sourceDuration / segment.playbackRate * pps, 0);
    a.result = { id: a.id, ids: a.ids, count: a.ids.length, x: a.x - Math.min(a.grabX, 160), y: a.y - a.grabY, width: Math.min(width, 320), toIndex, insertionTime, shifts };
    setDrag(a.result);
  };
  const tick = () => {
    const a = active.current, viewport = scroll.current;
    if (!a || !a.started || !viewport) return;
    const r = viewport.getBoundingClientRect();
    const delta = a.x < r.left + 32 ? -12 : a.x > r.right - 32 ? 12 : 0;
    if (delta) { viewport.scrollLeft += delta; update(); }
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
      if (!cancel && a.result && signature(latest.current.segments) === a.baseline && track && a.y >= track.top - 40 && a.y <= track.bottom + 40) {
        if (a.alt && latest.current.selection?.duplicateGroup) latest.current.selection.duplicateGroup(a.ids, a.result.insertionTime);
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
        active.current = { id, ids, selectOnStart: !latest.current.selection?.selectedIds.includes(id), baseline: signature(latest.current.segments), x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, grabX: e.clientX - r.left, grabY: e.clientY - r.top, width: r.width, element: e.currentTarget, pointerId: e.pointerId, started: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const a = active.current; if (!a || e.pointerId !== a.pointerId) return;
        a.x = e.clientX; a.y = e.clientY; a.alt = e.altKey;
        if (!a.started && Math.hypot(a.x - a.startX, a.y - a.startY) >= 5) {
          if (a.selectOnStart) latest.current.selection?.selectSingle?.(a.id);
          a.started = true; a.finish = latest.current.begin(); latest.current.pause(); tick();
        }
        if (a.started) { e.preventDefault(); update(); }
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => { if (active.current?.pointerId === e.pointerId) { active.current.alt = e.altKey; finish(); } },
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
