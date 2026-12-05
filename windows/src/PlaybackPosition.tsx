import { useSyncExternalStore, type HTMLAttributes } from "react";
import type { PlaybackClock } from "./playbackClock";
import { timecode } from "./model";
import { t } from "./i18n";

function useTime(clock: PlaybackClock) {
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
}
export function PlaybackTime({ clock, duration }: { clock: PlaybackClock; duration: number }) {
  const time = useTime(clock);
  return <span className="time-display">{timecode(time)}<span> / {timecode(duration)}</span></span>;
}
export function PlaybackHead({ clock, duration, pps, ...props }: {
  clock: PlaybackClock; duration: number; pps: number;
} & HTMLAttributes<HTMLDivElement>) {
  const time = useTime(clock);
  return <div {...props} role="slider" tabIndex={0} aria-label={t("播放头")}
    aria-valuemin={0} aria-valuemax={duration} aria-valuenow={time} aria-valuetext={timecode(time)}
    style={{ left: time * pps }}><span /></div>;
}
