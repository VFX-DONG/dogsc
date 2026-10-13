// Run from windows/: node tests/focus-picker.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({
  stdin: {
    contents: `export { dragPoint, snapValue } from './src/FocusPicker'; export { screenZoom } from './src/screenGroup';`,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  write: false,
});
const { dragPoint, snapValue, screenZoom } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };
const size = { width: 150, height: 100 };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test("snaps to the centre and thirds only when close", () => {
  assert.deepEqual(snapValue(0.52, 0.04), { value: 0.5, line: 0.5 });
  assert.deepEqual(snapValue(0.31, 0.04).line, 1 / 3);
  assert.deepEqual(snapValue(0.42, 0.04), { value: 0.42, line: null });
  const near = dragPoint({ x: 0.51, y: 0.68 }, null, { lock: false, snap: true, size });
  assert.deepEqual(near.point, { x: 0.5, y: 2 / 3 });
  assert.deepEqual(near.guides, { x: 0.5, y: 2 / 3 });
  const free = dragPoint({ x: 0.51, y: 0.68 }, null, { lock: false, snap: false, size });
  assert.deepEqual(free.point, { x: 0.51, y: 0.68 });
});

test("clamps to the pad", () => {
  assert.deepEqual(dragPoint({ x: -0.2, y: 1.4 }, null, { lock: false, snap: false, size }).point, { x: 0, y: 1 });
});

test("Shift locks the drag to its dominant axis", () => {
  const start = { x: 0.2, y: 0.2 };
  assert.deepEqual(dragPoint({ x: 0.8, y: 0.25 }, start, { lock: true, snap: false, size }).point, { x: 0.8, y: 0.2 });
  assert.deepEqual(dragPoint({ x: 0.22, y: 0.9 }, start, { lock: true, snap: false, size }).point, { x: 0.2, y: 0.9 });
  // Without Shift both axes move.
  assert.deepEqual(dragPoint({ x: 0.8, y: 0.25 }, start, { lock: false, snap: false, size }).point, { x: 0.8, y: 0.25 });
});

test("aiming at a screen centres it and zooms until it fills the frame", () => {
  const project = { width: 2560, height: 1440 };
  const source = { width: 7680, height: 2160 };
  const tiles = [
    { sourcePath: "", width: 3840, height: 2160, x: 0, y: 0, w: 3840, h: 2160 },
    { sourcePath: "b.mp4", width: 1920, height: 1080, x: 3840, y: 0, w: 3840, h: 2160 },
  ];
  // 32:9 fitted into 16:9: full width, half height, centred.
  const layout = { left: 0, top: 360, width: 2560, height: 720 };
  const full = { width: 1, height: 1 };
  const left = screenZoom(project, full, source, layout, tiles[0]);
  close(left.x, 0.25); close(left.y, 0.5); assert.equal(left.scale, 2);
  const right = screenZoom(project, full, source, layout, tiles[1]);
  close(right.x, 0.75); assert.equal(right.scale, 2);
  // Scale stays within the zoom range.
  const tiny = screenZoom(project, full, source, { left: 0, top: 600, width: 853, height: 240 }, tiles[0]);
  assert.equal(tiny.scale, 3);
  const huge = screenZoom(project, full, source, { left: 0, top: 0, width: 10240, height: 2880 }, tiles[0]);
  assert.equal(huge.scale, 1);
});

console.log(`${passed} focus picker checks passed.`);
