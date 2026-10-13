// Run from windows/: node tests/export-status.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({ stdin: { contents: "export * from './src/exportStatus';", resolveDir: process.cwd(), loader: "ts" }, bundle: true, platform: "node", format: "esm", write: false });
const { exportStatus } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
assert.equal(exportStatus("Rendering timeline (GPU)"), "显卡渲染中");
assert.equal(exportStatus("Mixing audio"), "正在混合声音");
assert.equal(exportStatus("Export complete"), "导出完成");
assert.equal(exportStatus("More than 16 screens"), "屏幕组超过 16 块屏幕");
assert.equal(exportStatus("GPU export failed: More than 16 redactions at once"), "同时出现超过 16 个打码", "limits are found inside longer errors");
assert.equal(exportStatus("Something new"), "Something new", "unknown messages pass through");
console.log("PASS: 6 export status messages.");
