// Run from windows/: node tests/screen-group.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({
  stdin: {
    contents: `export * from './src/screenGroup'; export { promote, removeSource, appendSources } from './src/projectSources'; export { newProject } from './src/model'; export { applyProjectFormat } from './src/projectFormat';`,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  write: false,
});
const {
  screenTiles, screenLayoutSettings, placeScreens, relayoutSource, mediaPreviewArgs,
  promote, removeSource, appendSources, newProject, applyProjectFormat,
} = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };

// 4K on the left, 1080p on the right, as recorded (equal height).
const group = () => ({
  id: "g", sourcePath: "C:/r/main.mp4", width: 7680, height: 2160,
  screens: [
    { sourcePath: "", width: 3840, height: 2160, x: 0, y: 0, w: 3840, h: 2160, name: "DISPLAY3" },
    { sourcePath: "C:/r/main.display2.mp4", width: 1920, height: 1080, x: 3840, y: 0, w: 3840, h: 2160, name: "DISPLAY2" },
  ],
  pointerEvents: [{ time: 1, x: 0.75, y: 0.5, kind: "move" }, { time: 2, x: 0.25, y: 0.25, kind: "move" }],
});

test("ordinary sources are not screen groups", () => {
  assert.deepEqual(screenTiles({ width: 10, height: 10 }), []);
  assert.deepEqual(screenTiles({ screens: [{ sourcePath: "", width: 1, height: 1, x: 0, y: 0, w: 1, h: 1 }] }), []);
  assert.deepEqual(mediaPreviewArgs({ sourcePath: "a.mp4", width: 10, height: 10 }), { path: "a.mp4" });
  assert.equal(screenTiles(group()).length, 2);
});

test("settings are inferred from the recorded layout", () => {
  assert.deepEqual(screenLayoutSettings(group()), { order: [0, 1], arrangement: "row", gap: 0, sizing: "equal" });
});

test("equal-height row matches the recording and keeps even sizes", () => {
  const placed = placeScreens(group().screens, { order: [0, 1], arrangement: "row", gap: 0, sizing: "equal" });
  assert.deepEqual([placed.width, placed.height], [7680, 2160]);
  assert.deepEqual(placed.tiles.map(t => [t.x, t.y, t.w, t.h]), [[0, 0, 3840, 2160], [3840, 0, 3840, 2160]]);
  const odd = placeScreens(group().screens, { order: [0, 1], arrangement: "row", gap: 3, sizing: "equal" });
  assert.equal(odd.width % 2, 0);
});

test("swapping order, gap and original pixels", () => {
  const placed = placeScreens(group().screens, { order: [1, 0], arrangement: "row", gap: 40, sizing: "pixel" });
  assert.deepEqual([placed.width, placed.height], [1920 + 40 + 3840, 2160]);
  assert.deepEqual(placed.tiles.map(t => [t.x, t.y, t.w, t.h]), [[1960, 0, 3840, 2160], [0, 540, 1920, 1080]]);
});

test("stacked equal width", () => {
  const placed = placeScreens(group().screens, { order: [0, 1], arrangement: "column", gap: 0, sizing: "equal" });
  assert.deepEqual([placed.width, placed.height], [3840, 4320]);
  assert.deepEqual(placed.tiles[1], { ...placed.tiles[1], x: 0, y: 2160, w: 3840, h: 2160 });
});

test("relayout keeps the pointer on its display", () => {
  const source = relayoutSource(group(), { order: [1, 0], arrangement: "row", gap: 0, sizing: "equal" });
  assert.deepEqual([source.width, source.height], [7680, 2160]);
  // Was on the right display's centre, now that display is on the left.
  assert.deepEqual([source.pointerEvents[0].x, source.pointerEvents[0].y], [0.25, 0.5]);
  assert.deepEqual([source.pointerEvents[1].x, source.pointerEvents[1].y], [0.75, 0.25]);
  assert.equal(source.screenLayout.order[0], 1);
  assert.deepEqual(screenLayoutSettings(source).order, [1, 0]);
});

test("screen groups get thumbnails of every display", () => {
  assert.deepEqual(mediaPreviewArgs(group()).groupSize, [7680, 2160]);
});

test("a recorded group moves onto its library source and can be removed", () => {
  const recording = () => {
    const g = group();
    const p = newProject("group", g.sourcePath, 10, g.width, g.height);
    return Object.assign(p, { screens: g.screens, pointerEvents: g.pointerEvents });
  };
  // Opening resizes the plane to the output format; the group must not stay on the project.
  const opened = applyProjectFormat(recording());
  assert.equal(opened.screens, undefined);
  assert.equal(opened.sources[0].screens.length, 2);
  assert.deepEqual([opened.sources[0].width, opened.sources[0].height], [7680, 2160]);
  const plain = newProject("plain", "C:/r/plain.mp4", 5, 1920, 1080);
  const both = appendSources(promote(recording()), plain);
  assert.equal(both.screens, undefined);
  const left = removeSource(both, both.sources[0].id);
  assert.equal(left.sources.length, 1);
  assert.equal(left.screens, undefined);
  const none = removeSource(left, left.sources[0].id);
  assert.equal(none.libraryEmpty, true);
});

console.log(`${passed} screen group checks passed.`);
