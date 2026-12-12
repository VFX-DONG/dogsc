// Exercise the production hook with deferred native IPC and React effect cleanup.
import assert from "node:assert/strict";
import { build } from "esbuild";

let host, nextFrame = 1;
const frames = new Map(), listeners = new Map(), calls = [];
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
let listenerGate = null, startGate = null, projectGate = null;
globalThis.requestAnimationFrame = fn => { const id = nextFrame++; frames.set(id, fn); return id; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
globalThis.location = { hostname: "test" };
globalThis.window = { devicePixelRatio: 1 };
// The hook's underlay sees no painted ancestors in this fixture.
globalThis.document = {
  documentElement: { classList: { add() {}, remove() {} } },
  body: { prepend() {} },
  createElement: () => ({ replaceChildren() {}, append() {}, remove() {} }),
};
globalThis.MutationObserver = class { observe() {} disconnect() {} };
globalThis.__previewTest = {
  useRef(initial) {
    const h = host, i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = { current: initial };
    return h.slots[i];
  },
  useState(initial) {
    const h = host, i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = initial;
    return [h.slots[i], value => { h.slots[i] = value; }];
  },
  useEffect(effect, deps) {
    const h = host, i = h.cursor++, previous = h.slots[i];
    if (!previous || deps.some((v, j) => !Object.is(v, previous.deps[j]))) {
      h.effects.push(() => { previous?.cleanup?.(); h.slots[i] = { deps, cleanup: effect() }; });
    }
  },
  async listen(name, callback) {
    if (listenerGate) await listenerGate.promise;
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(callback);
    return () => listeners.get(name).delete(callback);
  },
  async invoke(command, args) {
    calls.push({ command, args });
    if (command === "gpu_preview_start" && startGate) await startGate.promise;
    if (command === "gpu_preview_project" && projectGate) await projectGate.promise;
  },
};
const compiled = await build({
  stdin: {resolveDir: process.cwd(), contents: 'export * from "./src/useGpuPreview"; export * from "./src/playbackShortcut";'}, bundle: true, write: false, platform: "node", format: "esm",
  plugins: [{ name: "native-hooks", setup(b) {
    b.onResolve({ filter: /^(react|@tauri-apps\/api\/(core|event))$/ }, args => ({ path: args.path, namespace: "mock" }));
    b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: "export const {useState,useRef,useEffect,invoke,listen}=globalThis.__previewTest;" }));
  } }],
});
const { useGpuPreview, handlePlaybackSpace } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
{
  let toggles = 0;
  function press(overrides = {}) {
    const event = { code: "Space", preventDefault() { this.prevented = true; },
      stopPropagation() { this.stopped = true; }, ...overrides };
    handlePlaybackSpace(event, () => toggles++);
    return !!(event.prevented && event.stopped);
  }
  assert.equal(press({target: {closest: () => null}}), true);
  assert.equal(press({repeat: true}), true);
  assert.equal(press({target: {isContentEditable: true}}), false);
  assert.equal(press({target: {closest: () => ({})}}), false);
  assert.equal(press({isComposing: true}), false);
  assert.equal(press({ctrlKey: true}), false);
  assert.equal(toggles, 1);
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const tick = () => { const batch = [...frames.values()]; frames.clear(); for (const fn of batch) fn(); };
const emit = (name, payload) => { for (const fn of listeners.get(name) || []) fn({ payload }); };
const canvas = { parentElement: null, getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }) };
function mount(project = null) {
  const h = { slots: [], effects: [], cursor: 0 };
  const props = { enabled: true, canvas, project, time: 0, gain: 1, quality: 1 };
  return {
    render(change = {}) { Object.assign(props, change); host = h; h.cursor = 0; const state = useGpuPreview(props); for (const fn of h.effects.splice(0)) fn(); return state; },
    unmount() { for (const slot of h.slots) slot?.cleanup?.(); },
  };
}
const populated = { fps: 30, segments: [{ id: "clip", sourceDuration: 10, playbackRate: 1 }] };
const empty = { segments: [] };
const last = command => calls.filter(c => c.command === command).at(-1);

listenerGate = deferred();
const first = mount(empty);
first.render();
await flush();
assert.equal(calls.length, 0, "start waits for event subscriptions");
listenerGate.resolve(); listenerGate = null;
await flush(); first.render(); tick(); await flush();
assert.deepEqual(last("gpu_preview_project").args.project, {...empty,previewCheckerboard:true});
assert.equal(empty.previewCheckerboard, undefined, "checkerboard is preview-only and never mutates the saved project");
emit("gpu-preview-idle");
assert.deepEqual(first.render(), { acceptedTrack:null, active: false, error: null, stats: null, cachedSources: [] });
first.render({ project: populated }); tick(); await flush();
emit("gpu-preview-ready");
assert.equal(first.render().active, true, "empty -> populated renders without remounting");
first.render({project:{...populated,exportSubtitleTrack:"root",timelineLibrary:{objects:[{id:"child",content:{exportSubtitleTrack:"nested"}}]}}});
tick();await flush();
assert.deepEqual(JSON.parse(first.render().acceptedTrack),["root",[["child","nested"]]]);
console.log("PASS listener registration and empty -> populated preview");
const cached = [{path:'source.mp4',sourceStart:null,ranges:[[0,1]]}];
emit('gpu-preview-cache',cached);
assert.deepEqual(first.render().cachedSources,cached);

emit("gpu-preview-error", "fixture decoder error");
assert.equal(first.render().active, false);
assert.equal(first.render().error, "fixture decoder error");
assert.deepEqual(first.render().cachedSources,[],'failed previews do not advertise cached ranges');
tick();
assert.equal(last("gpu_preview_place").args.visible, true, "errors must not disable native recovery");
first.render({ project: { ...populated, changed: true } }); tick(); await flush();
emit("gpu-preview-ready");
assert.equal(first.render().active, true);
assert.equal(first.render().error, null, "successful frame clears previous error");
// Subsequent failures with the same text must also recover.
emit("gpu-preview-error", "fixture decoder error"); first.render();
emit("gpu-preview-ready"); assert.equal(first.render().error, null);
console.log("PASS error -> corrected project -> ready, including repeat errors");

first.render({ project: empty }); tick(); await flush();
assert.equal(first.render().active, false);
assert.deepEqual(last("gpu_preview_project").args.project, {...empty,previewCheckerboard:true});
emit("gpu-preview-idle"); first.render();
first.render({ project: null }); tick(); await flush();
assert.equal(last("gpu_preview_project").args.project, null, "closing clears native project");
first.unmount(); await flush();
assert.equal(frames.size, 0);
assert.equal([...listeners.values()].reduce((sum, set) => sum + set.size, 0), 0);
console.log("PASS deleting last clip, closing project and subscription cleanup");

// A slow start followed by unmount/remount cannot stop the new renderer.
calls.length = 0;
startGate = deferred();
const old = mount(populated); old.render(); await flush();
assert.deepEqual(calls.map(c => c.command), ["gpu_preview_start"]);
old.unmount();
const next = mount(populated); next.render(); await flush();
assert.deepEqual(calls.map(c => c.command), ["gpu_preview_start"]);
startGate.resolve(); startGate = null; await flush();
assert.deepEqual(calls.map(c => c.command), ["gpu_preview_start", "gpu_preview_stop", "gpu_preview_start"]);
next.render(); tick(); await flush(); emit("gpu-preview-ready");
assert.equal(next.render().active, true);
next.unmount(); await flush();
console.log("PASS serialized start/stop across remount while start is pending");

// StrictMode's initial setup/cleanup/setup must leave just one live listener set.
calls.length = 0;
const discarded = mount(); discarded.render(); discarded.unmount();
const current = mount(populated); current.render(); await flush(); current.render(); tick();
assert.equal(calls.filter(c => c.command === "gpu_preview_start").length, 1);
assert.equal(listeners.get("gpu-preview-ready").size, 1);
current.unmount(); await flush();
console.log("PASS immediate effect cleanup skips obsolete native start");

// A trim sends the edited timeline and retained frame together; newer scrubs
// wait for that project instead of seeking against the old video boundaries.
const trimmed = mount(populated); trimmed.render(); await flush(); trimmed.render(); tick(); await flush();
const edited = { ...populated, segments: [{id:'clip',sourceDuration:6,playbackRate:1}] };
projectGate = deferred(); const since = calls.length;
trimmed.render({project:edited,time:5}); tick(); await flush();
assert.deepEqual(last('gpu_preview_project').args,{project:{...edited,previewCheckerboard:true},time:5});
trimmed.render({time:5.9}); await flush();
assert.equal(calls.slice(since).filter(c=>c.command==='gpu_preview_time').length,0);
projectGate.resolve(); projectGate=null; await flush();
assert.equal(last('gpu_preview_time').args.time,5.9);
const contentOnly = {segments:[],subtitles:[{start:0,duration:6}]};
trimmed.render({project:contentOnly}); tick(); await flush(); emit('gpu-preview-ready');
assert.equal(trimmed.render().active,true,'content-only timeline keeps the GPU canvas visible');
trimmed.unmount(); await flush();
console.log('PASS trim project/time atomic delivery, latest pending seek, content-only viewer');

const recorded = { ...populated, pointerEvents: [{time: 1, x: .2, y: .3, kind: 'move'}] };
const player = mount(recorded);
player.render(); await flush(); player.render(); tick(); await flush();
assert.equal(Object.keys(last('gpu_preview_project').args.pointerTracks).length, 1);
let nativeTime = 2;
player.render({playing: true, currentTime: () => nativeTime});
const seekCount = calls.filter(c => c.command === 'gpu_preview_time').length;
player.render({time: 3}); await flush();
assert.equal(calls.filter(c => c.command === 'gpu_preview_time').length, seekCount, 'native playback time is not echoed as seek IPC');
nativeTime = 4;
player.render({project: {...recorded, name: 'edited while playing'}}); tick(); await flush();
assert.equal(last('gpu_preview_project').args.time, 4, 'project edits read the current native clock');
assert.equal(Object.keys(last('gpu_preview_project').args.pointerTracks).length, 0, 'metadata edit reuses uploaded recording');
player.render({playing: false, time: 4}); await flush();
assert.equal(last('gpu_preview_time').args.time, 4, 'pause retains the latest frame');
player.unmount(); await flush();
console.log('PASS cached project delivery and independent native playback clock');

// A scene ack arriving during rapid scrubbing must publish only the final target.
const race = mount(populated); race.render(); await flush(); race.render(); tick(); await flush();
let clock = 1;
race.render({playing:true,currentTime:()=>clock}); await flush();
projectGate = deferred();
race.render({project:{...populated,name:'pending scene'}}); tick(); await flush();
const pendingSeekCount=calls.filter(c=>c.command==='gpu_preview_time').length;
for (const target of [2.1,8.7,.4,6.123456]) { clock=target; race.render({playing:false,time:target}); await flush(); }
assert.equal(calls.filter(c=>c.command==='gpu_preview_time').length,pendingSeekCount,'queued project prevents stale-scene seeks');
projectGate.resolve();projectGate=null;await flush();
assert.equal(last('gpu_preview_time').args.time,6.123456,'final paused target wins after the scene ack');
const afterPause=calls.length;
race.render({time:2});race.render({playing:true});await flush();
assert.equal(calls.slice(afterPause).filter(c=>c.command==='gpu_preview_time').length,0,'a superseded paused seek cannot stop resumed playback');
race.unmount();await flush();
console.log('PASS rapid scrub after playback/project update retains final target and cancels obsolete paused seeks');
