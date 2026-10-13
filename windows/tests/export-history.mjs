// Run from windows/: node tests/export-history.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({ stdin: { contents: "export * from './src/exportHistory'; export { exportFileName, loadExportPreferences, saveExportPreferences } from './src/exportTarget';", resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false });
const m = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const store = () => { const map = new Map(); return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) }; };
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`PASS ${name}`); };

test("exports are listed newest first, a file once, at most the limit", () => {
  const s = store();
  assert.deepEqual(m.loadExportHistory(s), []);
  m.addExportRecord({ path: "D:/a.mp4", at: 1, project: "A", audioOnly: false }, s);
  m.addExportRecord({ path: "D:/b.mp4", at: 2, project: "B", audioOnly: false }, s);
  const records = m.addExportRecord({ path: "d:/A.mp4", at: 3, project: "A", audioOnly: false }, s);
  assert.deepEqual(records.map(r => r.at), [3, 2], "exporting a file again moves it up");
  for (let i = 0; i < 60; i++) m.addExportRecord({ path: `D:/${i}.mp4`, at: 10 + i, project: "P", audioOnly: false }, s);
  assert.equal(m.loadExportHistory(s).length, m.HISTORY_LIMIT);
  assert.equal(m.removeExportRecord("D:/59.mp4", s)[0].path, "D:/58.mp4");
  s.setItem("dogsc.export.history", "{broken");
  assert.deepEqual(m.loadExportHistory(s), []);
});

test("sizes read like people write them", () => {
  assert.equal(m.formatSize(500), "1 KB");
  assert.equal(m.formatSize(834 * 1024), "834 KB");
  assert.equal(m.formatSize(20.3 * 1024 * 1024), "20.3 MB");
  assert.equal(m.formatSize(1.2 * 1024 ** 3), "1.20 GB");
});

test("chosen facts follow the file name; sound-only keeps only the date", () => {
  const facts = { width: 2560, height: 1440, fps: 60, qualityLabel: "小体积", audioOnly: false, date: new Date(2026, 9, 13, 15, 30) };
  assert.equal(m.exportFileName("演示", {}, facts), "演示");
  assert.equal(m.exportFileName(" 演示 ", { resolution: true, fps: true, quality: true, date: true }, facts), "演示_2560x1440_60fps_小体积_20261013-1530");
  assert.equal(m.exportFileName("演示", { resolution: true, date: true }, { ...facts, audioOnly: true }), "演示_20261013-1530");
});

test("suffix choices and quality are remembered", () => {
  const s = store();
  assert.deepEqual(m.loadExportPreferences(s), { suffix: {}, quality: "balanced" });
  m.saveExportPreferences({ suffix: { resolution: true, fps: false }, quality: "compact" }, s);
  assert.deepEqual(m.loadExportPreferences(s), { suffix: { resolution: true }, quality: "compact" });
});
console.log(`${passed} export history tests passed`);
