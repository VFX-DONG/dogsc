import { useEffect, useRef } from "react";
import type { MusicClip } from "./model";

/** Gain for a clip at output time `time`, including fades; 0 outside the clip. */
export function musicGain(clip: Pick<MusicClip, "start" | "duration" | "volume" | "fadeIn" | "fadeOut" | "muted">, time: number) {
  const local = time - clip.start;
  if (clip.muted || local < 0 || local >= clip.duration) return 0;
  const fadeIn = clip.fadeIn > 0 ? Math.min(1, local / clip.fadeIn) : 1;
  const fadeOut = clip.fadeOut > 0 ? Math.min(1, (clip.duration - local) / clip.fadeOut) : 1;
  return Math.max(0, clip.volume) * Math.max(0, Math.min(fadeIn, fadeOut));
}

/** Plays music clips in step with the timeline preview (silent while paused or scrubbing). */
export default function MusicPlayer({ clips, time, playing, rate = 1, resolve }: {
  clips: MusicClip[];
  time: number;
  playing: boolean;
  rate?: number;
  resolve: (path: string) => string;
}) {
  const elements = useRef(new Map<string, HTMLAudioElement>());
  useEffect(() => () => { for (const audio of elements.current.values()) audio.pause(); elements.current.clear(); }, []);
  useEffect(() => {
    const live = new Set(clips.map(clip => clip.id));
    for (const [id, audio] of elements.current) if (!live.has(id)) { audio.pause(); elements.current.delete(id); }
    for (const clip of clips) {
      let audio = elements.current.get(clip.id);
      const src = resolve(clip.sourcePath);
      if (!audio) { audio = new Audio(); audio.preload = "auto"; elements.current.set(clip.id, audio); }
      if (audio.dataset.src !== src) { audio.dataset.src = src; audio.src = src; }
      const gain = musicGain(clip, time);
      const inside = time >= clip.start && time < clip.start + clip.duration;
      // HTMLMediaElement volume caps at 1; louder-than-source is applied on export.
      audio.volume = Math.min(1, gain);
      if (!playing || !inside) { if (!audio.paused) audio.pause(); continue; }
      const target = clip.sourceStart + (time - clip.start);
      if (Math.abs(audio.currentTime - target) > 0.25) audio.currentTime = target;
      if (audio.playbackRate !== rate) audio.playbackRate = rate;
      if (audio.paused) void audio.play().catch(() => {});
    }
  }, [clips, time, playing, rate, resolve]);
  return null;
}
