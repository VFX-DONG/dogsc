import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { TextPanelProps } from "./TextPanel";
import { timelineSnapPoints } from "../../timelineSnap";
import { changeTiming, parseStamp, timingStep, type TimingField, type TimingTarget } from "./textTiming";

type Gesture = {
  target: TimingTarget; field: TimingField; original: number; value: number;
  pointer?: number; x: number; y: number; changed: boolean; wheel: number;
  points?: number[];
};

export function useTextTiming(list: RefObject<HTMLDivElement | null>, rows: TimingTarget[],
  options: Pick<TextPanelProps, "project" | "tools" | "editLive" | "edit">, tab: string) {
  const latest = useRef({ rows, ...options });
  const [feedback, setFeedback] = useState<Gesture | null>(null);
  const [precise, setPrecise] = useState<TimingTarget | null>(null);
  const blockClick = useRef(false);
  useLayoutEffect(() => { latest.current = { rows, ...options }; });

  useLayoutEffect(() => {
    const host = list.current;
    if (!host) return;
    let action: Gesture | undefined;
    let timer = 0;
    const finish = (cancel = false) => {
      window.clearTimeout(timer);
      const done = action;
      action = undefined;
      if (!done) return;
      if (done.pointer !== undefined && host.hasPointerCapture(done.pointer))
        host.releasePointerCapture(done.pointer);
      if (done.changed) {
        if (cancel) latest.current.tools.cancelLive();
        else latest.current.editLive(() => {}, true);
      }
      setFeedback(null);
    };
    const hit = (event: MouseEvent) => {
      const button = (event.target as Element).closest<HTMLElement>("[data-time-index]");
      return button && host.contains(button) ? latest.current.rows[Number(button.dataset.timeIndex)] : undefined;
    };
    const begin = (target: TimingTarget, field: TimingField, e: MouseEvent, pointer?: number) => {
      finish();
      if (document.activeElement instanceof HTMLElement && document.activeElement.matches("textarea,input"))
        document.activeElement.blur();
      const original = target[field] ?? 0;
      action = { target, field, original, value: original, x: e.clientX, y: e.clientY, pointer, changed: false, wheel: 0 };
    };
    const apply = (value: number) => {
      if (!action) return;
      const { target, field } = action;
      const fps = latest.current.project?.fps || 30;
      value = Math.max(field === "duration" ? 1 / fps : 0, value);
      if (value === action.value) return;
      action.value = value;
      action.changed = true;
      latest.current.editLive(p => changeTiming(p, target, field, value), false);
      setFeedback({ ...action });
    };
    const down = (e: PointerEvent) => {
      blockClick.current = false;
      const target = hit(e);
      if (target && e.button === 0) begin(target, "start", e, e.pointerId);
      else finish();
    };
    const move = (e: PointerEvent) => {
      if (!action || action.pointer !== e.pointerId || !(e.buttons & 1)) return;
      const dx = e.clientX - action.x;
      if (!blockClick.current && Math.abs(dx) < 4) return;
      blockClick.current = true;
      if (!host.hasPointerCapture(e.pointerId)) host.setPointerCapture(e.pointerId);
      const fps = latest.current.project?.fps || 30;
      const step = timingStep(fps, e.shiftKey, e.ctrlKey || e.metaKey);
      const raw = action.original + (e.shiftKey ? Math.round(dx / 5) : dx / 10) * step;
      const { project, tools } = latest.current;
      if (!tools.snap || !project || e.shiftKey || e.ctrlKey || e.metaKey) return apply(raw);
      const { target } = action;
      action.points ??= timelineSnapPoints(project, target.duration === undefined
        ? [] : [{ kind: "subtitles", id: target.id }]);
      let value = raw, distance = 0.04;
      for (const point of [tools.clock.getSnapshot(), ...action.points]) {
        for (const offset of [0, target.duration ?? 0]) {
          const delta = Math.abs(point - offset - raw);
          if (delta < distance && point >= offset) {
            distance = delta;
            value = point - offset;
          }
        }
      }
      apply(value);
    };
    const up = (e: PointerEvent) => { if (action?.pointer === e.pointerId) finish(e.type === "pointercancel"); };
    const wheel = (e: WheelEvent) => {
      const target = hit(e);
      if (!target || !e.deltaY || action?.pointer !== undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (!action || action.target.id !== target.id) begin(target, target.duration === undefined ? "start" : "duration", e);
      if (!action) return;
      action.wheel -= e.deltaMode === 0 ? e.deltaY / 100 : Math.sign(e.deltaY);
      if (!action.changed && Math.abs(action.wheel) < 1) action.wheel = -Math.sign(e.deltaY);
      const steps = Math.trunc(action.wheel);
      action.wheel -= steps;
      if (steps) apply(action.value + steps * timingStep(latest.current.project?.fps || 30, e.shiftKey, e.ctrlKey || e.metaKey));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => finish(), 350);
    };
    const key = (e: KeyboardEvent) => {
      if (!action) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation(); blockClick.current = true; finish(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") finish();
    };
    const blur = () => finish();
    host.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", blur);
    return () => {
      finish();
      host.removeEventListener("wheel", wheel);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", blur);
    };
  }, [list, tab, options.project?.id]);

  return {
    feedback, precise, setPrecise,
    click: (fn: () => void) => { if (!blockClick.current) fn(); },
    submit: (raw: string) => {
      const value = parseStamp(raw);
      if (precise && value !== null && value !== precise.start)
        options.edit(p => changeTiming(p, precise, "start", value));
      setPrecise(null);
    },
  };
}
