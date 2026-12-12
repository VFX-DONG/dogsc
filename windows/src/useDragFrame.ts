import { useLayoutEffect, useRef, type PointerEvent } from "react";

/** Keep only the latest move per display frame. Always commit the release coordinates. */
export function useDragFrame(update: (event: PointerEvent, commit: boolean) => void) {
  const pending = useRef<PointerEvent | null>(null);
  const frame = useRef(0);
  const cancel = () => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
    pending.current = null;
  };
  useLayoutEffect(() => cancel, []);
  return {
    cancel,
    move(event: PointerEvent) {
      pending.current = event;
      if (!frame.current) frame.current = requestAnimationFrame(() => {
        const latest = pending.current;
        cancel();
        if (latest) update(latest, false);
      });
    },
    finish(event: PointerEvent, changed: boolean) {
      const moved = !!pending.current;
      cancel();
      if (changed || moved) update(event, true);
    },
  };
}
