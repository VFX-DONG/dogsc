type Anchor = { ms: number; time: number; rate: number };
export type PlaybackSample = {
  session: number;
  time: number;
  playing: boolean;
  anchor?: Anchor;
  end?: number;
};

/** Native playback time is independent of editor/document React state. */
export function createPlaybackClock() {
  let time = 0;
  const listeners = new Set<() => void>();
  function set(next: number) {
    if (!Number.isFinite(next)) return;
    next = Math.max(0, next);
    if (next === time) return;
    time = next;
    for (const listener of listeners) listener();
  }

  let frame = 0,
    session = 0,
    running = false;
  let anchor: Anchor | undefined, sample = 0, end = 0;
  function stop() {
    running = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick(timestamp = performance.now()) {
    if (!running) return;
    const id = session;
    // A native sample can arrive after the refresh timestamp but before this
    // callback. Project in either direction and hold on a real decoder stall.
    if (anchor) {
      const dt = (performance.timeOrigin + timestamp - anchor.ms) / 1000;
      set(Math.max(time, Math.min(end, sample + 0.12, anchor.time + dt * anchor.rate)));
    }
    if (running && id === session) frame = requestAnimationFrame(tick);
  }
  return {
    getSnapshot: () => time,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set,
    stop,
    start(from: number, duration: number) {
      stop();
      session++;
      running = true;
      sample = from;
      end = duration;
      anchor = undefined;
      set(from);
      if (running && !frame) frame = requestAnimationFrame(tick);
      return session;
    },
    active(id: number) {
      return running && session === id;
    },
    update(event: PlaybackSample) {
      if (!running || event.session !== session || !Number.isFinite(event.time)) return false;
      if (!event.playing) {
        stop();
        set(event.time);
        return true;
      }
      if (event.anchor && (!anchor || event.anchor.ms >= anchor.ms)) {
        anchor = event.anchor;
        sample = event.time;
        if (event.end !== undefined) end = event.end;
      }
      return false;
    },
  };
}
export type PlaybackClock = ReturnType<typeof createPlaybackClock>;
