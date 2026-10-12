// Injected into DogSC: window.__perf.start() / await window.__perf.stop()
// measure long tasks, animation-frame gaps and video frame delivery.
(() => {
  let state = null;
  window.__perf = {
    start() {
      const video = document.querySelector("video");
      state = {
        longs: [], gaps: [], last: performance.now(), running: true, started: performance.now(),
        quality: video?.getVideoPlaybackQuality?.(), video,
      };
      state.observer = new PerformanceObserver(list => { for (const e of list.getEntries()) state.longs.push(e.duration); });
      state.observer.observe({ type: "longtask" });
      const tick = now => {
        if (!state?.running) return;
        state.gaps.push(now - state.last);
        state.last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      return "started";
    },
    async stop() {
      await new Promise(r => setTimeout(r, 50));
      const s = state;
      s.running = false;
      s.observer.disconnect();
      const q = s.video?.getVideoPlaybackQuality?.();
      const gaps = s.gaps.slice(1).sort((a, b) => a - b);
      const pct = p => gaps.length ? +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))].toFixed(1) : 0;
      const seconds = (performance.now() - s.started) / 1000;
      return {
        seconds: +seconds.toFixed(2),
        frames: gaps.length,
        fps: +(gaps.length / seconds).toFixed(1),
        gapP95: pct(0.95),
        gapMax: pct(1),
        stalls33: gaps.filter(g => g > 33.4).length,
        longTasks: s.longs.length,
        longMs: Math.round(s.longs.reduce((a, b) => a + b, 0)),
        longMax: Math.round(Math.max(0, ...s.longs)),
        videoPresented: q && s.quality ? q.totalVideoFrames - s.quality.totalVideoFrames : null,
        videoDropped: q && s.quality ? q.droppedVideoFrames - s.quality.droppedVideoFrames : null,
      };
    },
    /** Latency from a value change to the next painted frame, `count` times. */
    async editLatency(count) {
      const input = document.querySelector("input[aria-label=边距数值]");
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const results = [];
      for (let i = 0; i < count; i++) {
        const value = String(8 + (i % 2) * 16 + i);
        const t0 = performance.now();
        input.focus();
        set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        input.blur();
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        results.push(+(performance.now() - t0).toFixed(1));
        await new Promise(r => setTimeout(r, 400));
      }
      results.sort((a, b) => a - b);
      return { median: results[Math.floor(results.length / 2)], max: results[results.length - 1], all: results };
    },
  };
  return "harness ready";
})()
