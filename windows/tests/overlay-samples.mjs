import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
const { outputFiles } = await build({
  stdin: {
    contents: `
    export * from "./src/overlaySamples";
    export {newProject} from "./src/model";
    export {makeTitleCard,makeCallout,visualOverlaySpans} from "./src/visualOverlays";
    export {lyricSpans,DEFAULT_SUBTITLE_STYLE} from "./src/subtitles";
    export {keystrokeTrackSpans} from "./src/keystrokeHud";`,
    resolveDir: process.cwd(),
  },
  format: "cjs",
  platform: "node",
  bundle: true,
  write: false,
  loader: { ".css": "empty" },
  define: { "import.meta.env": "{}" },
});
const mod = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url),
);
const {
  overlaySpan,
  overlayPictures,
  sampleTimeAt,
  newProject,
  makeTitleCard,
  makeCallout,
  visualOverlaySpans,
  lyricSpans,
  DEFAULT_SUBTITLE_STYLE,
  keystrokeTrackSpans,
} = mod.exports;
for (const fps of [24, 25, 30, 50, 60, 120]) {
  const cuts = [overlaySpan(0.003, 2.007, fps), overlaySpan(2.007, 5)];
  const frames = [...overlayPictures(cuts)];
  assert.equal(frames.length, 2 * fps + 2);
  for (const [index, f] of frames.entries()) {
    if (index) assert.equal(f.start, frames[index - 1].end);
    for (const t of [f.start, f.sampleTime, f.end - 1e-9]) {
      assert.equal(sampleTimeAt(cuts, t), f.sampleTime);
      assert.deepEqual([...overlayPictures(cuts, t)], [f]);
    }
  }
  assert.equal(sampleTimeAt(cuts, 5, -1), -1);
  const p = newProject("Timing", "x.mp4", 3600, 1920, 1080);
  p.fps = fps;
  p.overlays = [{ ...makeTitleCard(0, 3600), duration: 3600, enterDuration: 1, exitDuration: 1 }];
  const title = visualOverlaySpans(p, 3600);
  assert.equal(title.length, 3);
  assert.equal([...overlayPictures(title)].length, 2 * fps + 1);
  p.overlays = [
    { ...makeCallout(0, 3600), duration: 3600, enterDuration: 0, exitDuration: 0, attachToScreen: true },
  ];
  p.zooms = [
    {
      id: "z",
      start: 3,
      duration: 300,
      scale: 2,
      x: 0.5,
      y: 0.5,
      transition: 0.5,
      exitDuration: 0.5,
      origin: "manual",
    },
  ];
  const follow = visualOverlaySpans(p, 3600);
  assert.equal([...overlayPictures(follow)].length, 2 * Math.ceil(fps / 2) + 3);
  assert.equal(sampleTimeAt(follow, 5), sampleTimeAt(follow, 300));
  const lyrics = lyricSpans(
    [
      { start: 0, duration: 1, text: "A" },
      { start: 1, duration: 3599, text: "B" },
    ],
    { ...DEFAULT_SUBTITLE_STYLE, lyricScrollDuration: 0.5 },
    3600,
    fps,
  );
  assert.equal([...overlayPictures(lyrics)].length, Math.ceil(fps / 2) + 2);
  p.keystrokeHud = { enabled: true, packId: "doodle", holdDuration: 2 };
  p.pointerEvents = [{ time: 0, kind: "key", shortcut: true, label: "Ctrl + S" }];
  const keys = keystrokeTrackSpans(p, 3600);
  assert.notEqual(sampleTimeAt(keys, 0), sampleTimeAt(keys, 0.15));
  assert.equal(sampleTimeAt(keys, 0.3), sampleTimeAt(keys, 1.5));
  assert.notEqual(sampleTimeAt(keys, 1.7), sampleTimeAt(keys, 1.95));
  assert.equal(sampleTimeAt(keys, 2, -1), -1);
  // Seek at an awkward frame number late in a long animation without expanding it.
  const long = [overlaySpan(0, 3600, fps)],
    n = 3599 * fps - 1;
  const frame = [...overlayPictures(long, n / fps)][0];
  assert.equal(frame.start, n / fps);
  assert.equal(frame.end, (n + 1) / fps);
}
console.log(
  "PASS project-frame animation grid, exact cuts, late seeks, one-hour holds, zoom tails, lyrics and key fades",
);

// CPU-only stress. No allocation or encoding of image buffers is included.
{
  const count = 10000,
    duration = 3600,
    fps = 60;
  const p = newProject("Long animation", "x.mp4", duration, 3840, 2160);
  p.fps = fps;
  p.keystrokeHud = { enabled: true, packId: "doodle", holdDuration: 0.3 };
  p.pointerEvents = Array.from({ length: count }, (_, i) => ({
    time: (i * duration) / count,
    kind: "key",
    shortcut: true,
    label: "Ctrl + S",
  }));
  const cues = p.pointerEvents.map((event, i) => ({
    start: event.time,
    duration: duration / count,
    text: String(i),
  }));
  const started = performance.now();
  const lyrics = lyricSpans(cues, DEFAULT_SUBTITLE_STYLE, duration, fps);
  const keys = keystrokeTrackSpans(p, duration);
  const planned = performance.now();
  assert.ok(lyrics.length <= 2 * count && keys.length <= 3 * count);
  let checksum = 0;
  for (let n = 0; n < duration * fps; n++) {
    const t = ((n * 167) % (duration * fps)) / fps;
    checksum += sampleTimeAt(lyrics, t, -1) + sampleTimeAt(keys, t, -1);
  }
  assert.ok(Number.isFinite(checksum) && checksum > 0);
  console.log("PASS 10k lyrics + 10k keys", {
    intervals: [lyrics.length, keys.length],
    planMs: Math.round(planned - started),
    lookups: duration * fps * 2,
    lookupMs: Math.round(performance.now() - planned),
  });
}
