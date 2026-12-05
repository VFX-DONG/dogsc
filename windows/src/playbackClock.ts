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
  let sample = 0,
    received = 0,
    previous = 0,
    end = 0;
  function stop() {
    running = false;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick() {
    if (!running) return;
    const now = performance.now();
    const dt = Math.max(0, now - previous) / 1000;
    previous = now;
    // Render at display cadence even when the native renderer delivers several
    // timestamps together. Limit extrapolation if decoding actually stalls.
    const target = sample + Math.min(0.12, (now - received) / 1000);
    const predicted = time + dt;
    const correction = Math.max(-dt * 0.1, Math.min(dt * 0.1, (target - predicted) * Math.min(1, dt * 6)));
    const next = target - predicted > 0.2 ? target : predicted + correction;
    set(Math.max(time, Math.min(end, sample + 0.12, next)));
    if (running) frame = requestAnimationFrame(tick);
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
      previous = received = performance.now();
      set(from);
      frame = requestAnimationFrame(tick);
      return session;
    },
    active(id: number) {
      return running && session === id;
    },
    update(event: { session: number; time: number; playing: boolean }) {
      if (!running || event.session !== session || !Number.isFinite(event.time)) return false;
      if (!event.playing) {
        stop();
        set(event.time);
        return true;
      }
      if (event.time > sample) {
        sample = event.time;
        received = performance.now();
      }
      return false;
    },
  };
}
export type PlaybackClock = ReturnType<typeof createPlaybackClock>;
