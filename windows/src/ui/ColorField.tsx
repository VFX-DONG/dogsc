import { useEffect, useRef, useState } from "react";

/**
 * Colour input that stays responsive while the picker is dragged: the preview
 * updates at most once per frame (`onLive`), and the edit is recorded once when
 * the picker commits (`onCommit`).
 */
export function ColorField({ value, label, disabled, onLive, onCommit }: {
  value: string;
  label?: string;
  disabled?: boolean;
  onLive: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const [local, setLocal] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef(0);
  const pending = useRef(value);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => { setLocal(value); pending.current = value; }, [value]);
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    // React's onChange is the native input event; the native change event fires once.
    const done = () => {
      if (frame.current > 0) cancelAnimationFrame(frame.current);
      frame.current = 0;
      commit.current(element.value);
    };
    element.addEventListener("change", done);
    return () => element.removeEventListener("change", done);
  }, []);
  useEffect(() => () => { if (frame.current > 0) cancelAnimationFrame(frame.current); }, []);
  return (
    <input ref={input} type="color" aria-label={label} disabled={disabled} value={local}
      onChange={event => {
        const next = event.target.value;
        setLocal(next);
        pending.current = next;
        if (frame.current) return;
        frame.current = -1;
        const id = requestAnimationFrame(() => { frame.current = 0; onLive(pending.current); });
        if (frame.current) frame.current = id;
      }} />
  );
}
