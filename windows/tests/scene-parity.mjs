// Run from windows/: node tests/scene-parity.mjs
// Builds Rust truth fixtures and compares every field of the browser evaluator.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
const rust = spawnSync(
  "cargo",
  [
    "run",
    "--quiet",
    "--manifest-path",
    "crates/dogsc-core/Cargo.toml",
    "--example",
    "scene-fixtures",
  ],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, windowsHide: true },
);
assert.equal(rust.status, 0, `Rust fixture generator failed: ${rust.stderr}`);
const fixtures = JSON.parse(rust.stdout);
assert.ok(fixtures.some(f => f.project.zooms.some(z => z.framing === "screen")),
  "Rust fixtures must exercise screen-aware zoom viewports");
assert.ok(
  fixtures.some((fixture) => fixture.project.sources?.length > 1),
  "Rust fixtures must include multiple recording sources",
);
assert.ok(
  fixtures.some((fixture) =>
    fixture.project.sources?.some(
      (source) =>
        source.width !== fixture.project.width ||
        source.height !== fixture.project.height,
    ),
  ),
  "Rust fixtures must exercise contain-letterbox mapping",
);
const compiled = await build({
  entryPoints: ["src/scene.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { sceneAt, createSceneEvaluator, canvasLayout } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
let numbers = 0,
  samples = 0,
  maxError = 0;
function compare(expected, actual, path) {
  if (typeof expected === "number") {
    assert.equal(typeof actual, "number", path);
    assert.ok(Number.isFinite(actual), `${path} finite`);
    const error = Math.abs(expected - actual);
    maxError = Math.max(maxError, error);
    numbers++;
    assert.ok(
      error < 1e-6,
      `${path}: Rust=${expected} TS=${actual} error=${error}`,
    );
    return;
  }
  if (expected === null || typeof expected !== "object") {
    assert.equal(actual, expected, path);
    return;
  }
  assert.equal(Array.isArray(actual), Array.isArray(expected), path);
  assert.deepEqual(
    Object.keys(actual).sort(),
    Object.keys(expected).sort(),
    `${path} keys`,
  );
  for (const key of Object.keys(expected))
    compare(expected[key], actual[key], `${path}.${key}`);
}
for (const fixture of fixtures) {
  const prepared = createSceneEvaluator(fixture.project);
  for (const sample of fixture.samples) {
    compare(
      sample.scene,
      sceneAt(fixture.project, sample.time),
      `${fixture.name}@${sample.time}`,
    );
    compare(
      sample.scene,
      prepared(sample.time),
      `${fixture.name}.prepared@${sample.time}`,
    );
    samples++;
  }
  for (const item of fixture.layouts)
    compare(
      item.layout,
      canvasLayout(fixture.project, item.width, item.height),
      `${fixture.name}.layout.${item.width}x${item.height}`,
    );
}
console.log(
  `PASS: ${samples} frames, ${numbers} numeric comparisons, max absolute error ${maxError} (<1e-6).`,
);
