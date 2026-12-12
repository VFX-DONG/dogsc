// Run from windows/: node tests/playback-stats.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
import { writeFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
const compiled = await build({
  stdin: {
    contents: "export { playbackVerdict } from './src/PlaybackStats';",
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  external: ["react", "@tauri-apps/api/core", "@tauri-apps/api/event"],
});
const file = `${process.cwd()}/.playback-stats-test.mjs`;
writeFileSync(file, compiled.outputFiles[0].text);
const { playbackVerdict } = await import(pathToFileURL(file).href);
rmSync(file);
let count = 0;
const check = (name, fn) => {
  fn();
  count++;
  console.log(`PASS ${name}`);
};
// 30 fps project: a 33 ms frame budget.
const smooth = { frames: 30, seconds: 1, averageMs: 8, maxMs: 20 };
check("idle playback asks the user to press play", () => {
  assert.equal(playbackVerdict(smooth, false, 30), "播放后开始统计");
});
check("no sample yet waits for the renderer", () => {
  assert.match(playbackVerdict(null, true, 30), /等待/);
});
check("healthy GPU playback is reported as smooth", () => {
  assert.equal(playbackVerdict(smooth, true, 30), "播放流畅");
  assert.equal(playbackVerdict({ ...smooth, frames: 61, seconds: 1.02 }, true, 60), "播放流畅");
});
check("slow frames point at GPU compositing", () => {
  assert.match(
    playbackVerdict({ ...smooth, frames: 20, averageMs: 45, renderAverageMs: 40 }, true, 30),
    /渲染/,
  );
});
check("too few fast frames point at decoding or reading", () => {
  assert.match(playbackVerdict({ ...smooth, frames: 18 }, true, 30), /解码/);
});
check("an occasional slow frame is reported", () => {
  assert.match(playbackVerdict({ ...smooth, maxMs: 90 }, true, 30), /慢帧/);
});
check("desktop cadence is distinct from project FPS and rendering work", () => {
  const remote = {
    ...smooth,
    frames: 32,
    desktopHz: 32,
    remoteSession: true,
    averageMs: 31,
    renderAverageMs: 3,
    presentAverageMs: 28,
  };
  assert.match(playbackVerdict(remote, true, 60), /远程桌面/);
  assert.match(playbackVerdict({ ...remote, frames: 14, presentAverageMs: 55 }, true, 60), /呈现/);
  assert.match(playbackVerdict({ ...remote, intervalMaxMs: 145 }, true, 60), /慢帧/);
  assert.equal(playbackVerdict(remote, true, 30), "播放流畅");
});
console.log(`PASS: ${count} playback diagnostics checks.`);
