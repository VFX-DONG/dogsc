import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import type { PlaybackClock } from "./playbackClock";
import { timecode } from "./model";
import { t } from "./i18n";

// The clock already runs on the display callback. Commit the lightweight DOM
// updates there so the readout, ruler and canvas show the same sample without
// scheduling a second render through React.
export function PlaybackTime({ clock, duration }: { clock: PlaybackClock; duration: number }) {
  const host = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const text = host.current?.firstChild;
    if (!text) return;
    const sync = () => {
      const value = timecode(clock.getSnapshot());
      if (text.nodeValue !== value) text.nodeValue = value;
    };
    sync();
    return clock.subscribe(sync);
  }, [clock]);
  return (
    <span ref={host} className="time-display">
      {timecode(0)}
      <span> / {timecode(duration)}</span>
    </span>
  );
}
export function PlaybackHead({
  clock,
  duration,
  pps,
  ...props
}: {
  clock: PlaybackClock;
  duration: number;
  pps: number;
} & HTMLAttributes<HTMLDivElement>) {
  const hit = useRef<HTMLDivElement>(null);
  const stem = useRef<HTMLDivElement>(null);
  const cap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const nodes = [hit.current, stem.current, cap.current];
    const slider = cap.current;
    const sync = () => {
      const time = clock.getSnapshot();
      const transform = `translate3d(${time * pps}px,0,0)`;
      for (const node of nodes) if (node) node.style.transform = transform;
      slider?.setAttribute("aria-valuenow", String(time));
      slider?.setAttribute("aria-valuetext", timecode(time));
    };
    sync();
    return clock.subscribe(sync);
  }, [clock, pps]);
  // Each transform creates a stacking context. Keep the scrub target behind
  // trim grips, the line below the sticky ruler, and only the cap above it.
  return (
    <>
      <div
        ref={hit}
        aria-hidden="true"
        className="playhead-hit"
        onPointerDown={props.onPointerDown}
        onPointerMove={props.onPointerMove}
        onPointerUp={props.onPointerUp}
        onPointerCancel={props.onPointerCancel}
        onLostPointerCapture={props.onLostPointerCapture}
      />
      <div ref={stem} aria-hidden="true" className="playhead-stem" />
      <div
        {...props}
        ref={cap}
        role="slider"
        tabIndex={0}
        aria-label={t("播放头")}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={0}
      >
        <span />
      </div>
    </>
  );
}
