// Run from windows/: node tests/playback-stats.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
import { writeFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
const compiled = await build({
  stdin: { contents: "export { playbackVerdict } from './src/PlaybackStats';", resolveDir: process.cwd(), loader: "ts" },
  bundle: true, platform: "node", format: "esm", write: false, external: ["react"],
});
const file = `${process.cwd()}/.playback-stats-test.mjs`;
writeFileSync(file, compiled.outputFiles[0].text);
const { playbackVerdict } = await import(pathToFileURL(file).href);
rmSync(file);
let count = 0;
const check = (name, fn) => { fn(); count++; console.log(`PASS ${name}`); };
const smooth = { videoFps: 30, dropped: 0, uiFps: 60, worstFrame: 20, longTasks: 0 };
check("idle playback asks the user to press play", () => {
  assert.equal(playbackVerdict(smooth, false, 30), "播放后开始统计");
});
check("healthy playback is reported as smooth", () => {
  assert.equal(playbackVerdict(smooth, true, 30), "播放流畅");
});
check("decoder drops point at the GPU", () => {
  assert.match(playbackVerdict({ ...smooth, dropped: 6 }, true, 30), /解码/);
  assert.match(playbackVerdict({ ...smooth, videoFps: 18 }, true, 30), /解码/);
});
check("long tasks or slow frames point at the page", () => {
  assert.match(playbackVerdict({ ...smooth, longTasks: 2 }, true, 30), /界面渲染/);
  assert.match(playbackVerdict({ ...smooth, worstFrame: 120 }, true, 30), /界面渲染/);
});
check("low UI frame rate points at compositing", () => {
  assert.match(playbackVerdict({ ...smooth, uiFps: 24 }, true, 30), /合成/);
});
console.log(`PASS: ${count} playback diagnostics checks.`);
