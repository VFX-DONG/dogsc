// Run from windows/: node tests/library-identity.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const result = await build({ entryPoints: ["src/libraryIdentity.ts"], bundle: true, platform: "node", format: "esm", write: false });
const { resolveLibraryDeletionIds: resolve } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
let count = 0;
function check(name, run) { run(); count++; console.log(`PASS ${name}`); }
check("unused take UI identity resolves to its persisted identity", () => {
  assert.deepEqual(resolve(["take-recording-1"], [], ["recording-1"]), ["recording-1"]);
});
check("mixed imported sources, used takes and unused takes resolve together", () => {
  assert.deepEqual(resolve(["imported", "used", "take-unused"], ["imported", "used"], ["used", "unused"]), ["imported", "used", "unused"]);
});
check("a legitimate prefixed source wins over a colliding UI take identity", () => {
  assert.deepEqual(resolve(["take-id"], ["take-id"], ["id"]), ["take-id"]);
  assert.deepEqual(resolve(["take-take-id"], ["take-id"], ["take-id"]), ["take-id"]);
});
check("raw persisted take IDs remain accepted for per-item deletion callbacks", () => {
  assert.deepEqual(resolve(["id", "take-custom"], [], ["id", "take-custom"]), ["id", "take-custom"]);
});
check("aliases and duplicate selections collapse after normalization in request order", () => {
  assert.deepEqual(resolve(["take-b", "a", "b", "take-b", "a"], ["a"], ["b"]), ["b", "a"]);
});
check("unknown or stale IDs reject the whole request rather than silently skipping a member", () => {
  assert.throws(() => resolve(["known", "take-unknown"], ["known"], ["other"]), /无法删除/);
  assert.throws(() => resolve(["take-"], [], ["valid"]), /无法删除/);
  assert.throws(() => resolve(["gone"], [], []), /无法删除/);
});
check("empty requests are harmless and inputs remain immutable", () => {
  const requested = Object.freeze(["take-b", "a"]), sources = Object.freeze(["a"]), takes = Object.freeze(["b"]);
  assert.deepEqual(resolve(requested, sources, takes), ["b", "a"]);
  assert.deepEqual(resolve([], sources, takes), []);
  assert.deepEqual(requested, ["take-b", "a"]);
});
console.log(`${count} library identity checks passed.`);
