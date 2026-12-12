import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

export default function useTimelineScrub(scroll: RefObject<HTMLDivElement | null>, duration: number,
  pause: () => void, seek: (time: number) => void) {
  const latest = useRef({ duration, pause, seek });
  latest.current = { duration, pause, seek };
  const active = useRef<{ x: number; element: HTMLElement; pointerId: number } | null>(null);
  const frame = useRef(0);
  const [dragging, setDragging] = useState(false);
  const position = () => {
    const viewport = scroll.current;
    const drag = active.current;
    const content = viewport?.querySelector<HTMLElement>(".timeline-content");
    if (!viewport || !content || !drag) return;
    const rect = content.getBoundingClientRect();
    if (rect.width > 0) latest.current.seek(Math.max(0, Math.min(1, (drag.x - rect.left) / rect.width)) * latest.current.duration);
  };
  const tick = () => {
    const viewport = scroll.current;
    const drag = active.current;
    if (!viewport || !drag) return;
    const rect = viewport.getBoundingClientRect();
    const delta = drag.x < rect.left + 18 ? -12 : drag.x > rect.right - 18 ? 12 : 0;
    if (delta) { viewport.scrollLeft += delta; position(); }
    frame.current = requestAnimationFrame(tick);
  };
  const finish = () => {
    const drag = active.current;
    active.current = null;
    cancelAnimationFrame(frame.current);
    setDragging(false);
    if (drag?.element.hasPointerCapture(drag.pointerId)) drag.element.releasePointerCapture(drag.pointerId);
  };
  useEffect(() => () => { cancelAnimationFrame(frame.current); active.current = null; }, []);
  return {
    dragging,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || latest.current.duration <= 0) return;
        event.preventDefault(); event.stopPropagation();
        // preventDefault suppresses the browser's normal focus transfer. Finish
        // any text edit before dragging so shortcuts belong to the timeline.
        const head = scroll.current?.querySelector<HTMLElement>(".playhead");
        if (head) head.focus({ preventScroll: true });
        else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        event.currentTarget.setPointerCapture(event.pointerId);
        active.current = { x: event.clientX, element: event.currentTarget, pointerId: event.pointerId };
        latest.current.pause(); setDragging(true); position();
        cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(tick);
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        if (!active.current || event.pointerId !== active.current.pointerId) return;
        active.current.x = event.clientX; position();
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => {
        if (!active.current || event.pointerId !== active.current.pointerId) return;
        active.current.x = event.clientX; position(); finish();
      },
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    },
  };
}
