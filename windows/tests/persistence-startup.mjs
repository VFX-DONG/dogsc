import assert from "node:assert/strict";
import { build } from "esbuild";
let host;
const calls = [];
const snapshot = { project: { id: "old", name: "Old session", pointerEvents: [] }, projectPath: "old.dogsc", time: 12, savedAt: 1 };
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.__persistenceTest = {
  useRef(initial) { const h = host, i = h.cursor++; return h.slots[i] ??= { current: initial }; },
  useState(initial) { const h = host, i = h.cursor++; if (!(i in h.slots)) h.slots[i] = initial; return [h.slots[i], value => { h.slots[i] = value; }]; },
  useEffect(effect, deps) { const h = host, i = h.cursor++, previous = h.slots[i]; if (!previous || deps.some((v, j) => !Object.is(v, previous.deps[j]))) h.effects.push(() => { previous?.cleanup?.(); h.slots[i] = { deps, cleanup: effect() }; }); },
  invoke: async (name, args) => { calls.push({ name, args }); return name === "load_editor_session" ? snapshot : null; },
};
const compiled = await build({
  entryPoints: ["src/useEditorPersistence.ts"], bundle: true, write: false, platform: "node", format: "esm",
  plugins: [{ name: "persistence-adapter", setup(b) {
    b.onResolve({ filter: /^(react|@tauri-apps\/api\/core)$|^\.\/editorSession$/ }, args => ({ path: args.path, namespace: "test" }));
    b.onLoad({ filter: /.*/, namespace: "test" }, args => ({ contents: args.path === "./editorSession"
      ? "export const readSession=()=>null,writeSession=()=>{},clearSession=()=>{},loadPreviewMedia=async()=>null;"
      : "export const {useRef,useState,useEffect,invoke}=globalThis.__persistenceTest;" }));
  } }],
});
const { default: usePersistence } = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
function mount(restorePrevious) {
  const h = { cursor: 0, slots: [], effects: [] }, restored = [];
  const options = { native: true, standalone: null, project: null, projectPath: "", directory: "", time: 0, restorePrevious, restore: s => restored.push(s), saved() {}, report(error) { throw error; } };
  return {
    restored,
    render() { host = h; h.cursor = 0; const result = usePersistence(options); h.effects.splice(0).forEach(effect => effect()); return result; },
    unmount() { h.slots.forEach(slot => slot?.cleanup?.()); },
  };
}
const direct = mount(false);
assert.equal(direct.render().ready, true);
await new Promise(resolve => setImmediate(resolve));
assert.equal(calls.length, 0);
assert.equal(direct.restored.length, 0);
direct.unmount();
const resume = mount(true);
assert.equal(resume.render().ready, false);
await new Promise(resolve => setImmediate(resolve));
assert.equal(resume.render().ready, true);
assert.equal(calls.filter(call => call.name === "load_editor_session").length, 1);
assert.deepEqual(resume.restored, [snapshot]);
resume.unmount();
console.log("PASS explicit project opens bypass recovery; resume restores the prior session");
