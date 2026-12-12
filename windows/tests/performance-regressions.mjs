import assert from "node:assert/strict";
import { build } from "esbuild";
import { performance } from "node:perf_hooks";
import { writeFile } from "node:fs/promises";

const compiled = await build({
  stdin: { contents: `
    export { newProject } from "./src/model";
    export { cloneProject } from "./src/projectClone";
    export { requireFiniteProjectNumbers } from "./src/projectNumbers";
    export { createPreviewProjectTransport } from "./src/previewProjectTransport";
    export { monitorReceiver } from "./src/monitorOverlays";
    export { previewOverlayInputs } from "./src/subtitleTrack";
    export { createPlaybackClock } from "./src/playbackClock";
    export { createPreviewQueue } from "./src/mediaPreviewQueue";
  `, resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "esm",
});
const api = await import("data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].text).toString("base64"));
const events = Array.from({ length: 36000 }, (_, i) => ({ time: i / 60, x: (i % 1920) / 1920, y: (i % 1080) / 1080, kind: i % 120 ? "move" : "leftClick" }));
const project = api.newProject("Performance fixture", "fixture.mp4", 600, 1920, 1080);
project.pointerEvents = events;
project.sources = [{ id: "source", name: project.name, sourcePath: project.sourcePath, duration: 600, width: 1920, height: 1080, fps: 60, hasAudio: false, pointerEvents: events, audio: project.audio, camera: project.camera }];
const transport = api.createPreviewProjectTransport();
const first = transport.prepare(project);
assert.equal(Object.keys(first.args.pointerTracks).length, 1, "shared root/source events upload only once");
assert.equal(first.args.pointerBindings.root, first.args.pointerBindings.sources.source);
assert.equal(first.args.project.pointerEvents.length, 0);
assert.equal(project.pointerEvents.length, 36000, "transport must not mutate the document");
assert.equal(Object.keys(transport.prepare(project).args.pointerTracks).length, 1, "unacknowledged requests must resend events");
first.commit();
const next = api.cloneProject(project);
next.canvas.padding += 1;
api.requireFiniteProjectNumbers(project);
api.requireFiniteProjectNumbers(next, project);
const edit = transport.prepare(next);
assert.equal(Object.keys(edit.args.pointerTracks).length, 0, "metadata edits reuse the native track");
assert(Buffer.byteLength(JSON.stringify(edit.args)) < 10000, "steady-state IPC must not contain recording history");
const receive = api.monitorReceiver();
const mirrored = receive(structuredClone(first.args));
const updated = receive(structuredClone(edit.args));
assert.equal(updated.pointerEvents, mirrored.pointerEvents);
assert.equal(updated.sources[0].pointerEvents, mirrored.pointerEvents);
assert.equal(updated.canvas.padding, next.canvas.padding);
assert.equal(receive({project:null}), null);
const attached = { ...project, overlays: [{kind:"callout", attachToScreen:true}] };
const cache = p => JSON.stringify(api.previewOverlayInputs(p));
assert.notEqual(cache(attached), cache({...attached, canvas:next.canvas}));
assert.notEqual(cache(attached), cache({...attached, motion:{duration:1}}));
edit.commit();
const changed = { ...next, pointerEvents: [...events, { time: 601, x: .5, y: .5, kind: "move" }] };
assert.equal(Object.keys(transport.prepare(changed).args.pointerTracks).length, 1, "changed recording events are uploaded");
const bad = api.cloneProject(next); bad.canvas.padding = NaN;
assert.throws(() => api.requireFiniteProjectNumbers(bad, next), /padding/, "incremental checks still reject changed invalid values");
transport.prepare(null).commit();
assert.equal(Object.keys(transport.prepare(project).args.pointerTracks).length, 1, "reopening uploads evicted tracks");
const late = transport.prepare(project);
transport.reset();
late.commit();
assert.equal(Object.keys(transport.prepare(project).args.pointerTracks).length, 1, "late ACKs cannot restore an obsolete native cache");
console.log("PASS pointer uploads, ACKs, shared arrays, edits, close/reopen and finite-number validation");

const clock = api.createPlaybackClock();
let updates = 0;
const unsubscribe = clock.subscribe(() => updates++);
for (let frame = 1; frame <= 60; frame++) clock.set(frame / 60);
assert.equal(clock.getSnapshot(), 1);
assert.equal(updates, 60);
clock.set(1); clock.set(NaN);
assert.equal(updates, 60, "unchanged or invalid times do not render subscribers");
unsubscribe(); clock.set(2);
assert.equal(updates, 60);
console.log("PASS playback subscriptions update independently and unsubscribe cleanly");

{
  let now=0, pending=null;
  const original=globalThis.performance;
  const epoch=1700000000000;
  globalThis.performance={now:()=>now,timeOrigin:epoch};
  const sample=(session,ms,time,rate=1)=>({session,time,playing:true,anchor:{ms:epoch+ms,time,rate}});
  globalThis.requestAnimationFrame=fn=>{pending=fn;return 1;};
  globalThis.cancelAnimationFrame=()=>{pending=null;};
  const c=api.createPlaybackClock(), first=c.start(3,10);
  c.update(sample(first,0,3));
  let last=3;
  for(let i=1;i<=60;i++){
    now=i*1000/60;
    // Irregular native delivery, including a late audio handoff.
    if(i%5===0)c.update(sample(first,now,3+i/60));
    pending();
    const dt=c.getSnapshot()-last;
    assert.ok(dt>0.014 && dt<0.019, "display advances once per refresh without a catch-up jump");
    last=c.getSnapshot();
  }
  const second=c.start(1,2);
  c.update(sample(second,now,1));
  assert.equal(c.update({session:first,time:4,playing:false}),false);
  assert.equal(c.getSnapshot(),1);
  now+=500;pending();
  assert.ok(c.getSnapshot()<=1.12,"never run far ahead of a stalled decoder");
  assert.equal(c.update({session:second,time:2,playing:false}),true);
  assert.equal(c.getSnapshot(),2);
  assert.equal(pending,null);
  c.start(0,1);c.stop();assert.equal(pending,null);
  for(const hz of [60,120,144]){
    const origin=now,session=c.start(0,10);
    c.update(sample(session,origin,0));
    for(let i=1;i<=hz*2;i++){
      const stamp=origin+1000*i/hz;
      // Native timestamps arrive in batches. Browser callbacks can run later
      // in the same frame when other views are busy.
      now=stamp+(i%3)*2;
      if(i%4===0)c.update(sample(session,stamp,i/hz));
      pending(stamp);
      assert.ok(Math.abs(c.getSnapshot()-i/hz)<1e-6,`nonlinear frame ${i} at ${hz}Hz`);
    }
    c.stop();
  }
  console.log("PASS exact 1x at 60, 120 and 144 Hz with batched updates and delayed callbacks");
  for(const [offset,delay] of [[0,3],[850,37]]) {
    // Different navigation epochs and delivery latencies, same refresh instant.
    globalThis.performance.timeOrigin=epoch+offset;
    const session=c.start(2,10);
    now=1500-offset+delay;
    c.update(sample(session,1500,2.4,0.95));
    c.update(sample(session,1490,2.0)); // reordered native notification
    pending(1550-offset);
    assert.ok(Math.abs(c.getSnapshot()-2.4475)<1e-8);
    c.stop();
  }
  console.log("PASS shared playback anchor across window epochs, IPC delays and reordered samples");
  globalThis.performance=original;
  delete globalThis.requestAnimationFrame;delete globalThis.cancelAnimationFrame;
  console.log("PASS display cadence, stale sessions, stall bound, pause and end");
}
const request = api.createPreviewQueue(2);
let running = 0, peak = 0, calls = 0;
const releases = [];
const work = () => { calls++; running++; peak = Math.max(peak, running); return new Promise(resolve => releases.push(() => { running--; resolve(calls); })); };
const a = request("a", work), duplicate = request("a", work), b = request("b", work);
assert.equal(a, duplicate);
let obsoleteRuns = 0;
const obsolete = request("obsolete", async () => ++obsoleteRuns, () => false).catch(error => error);
const c = request("c", work);
await new Promise(resolve => setImmediate(resolve));
assert.equal(calls, 2);
releases.shift()(); await a;
await new Promise(resolve => setImmediate(resolve));
assert.equal((await obsolete).name, "AbortError");
assert.equal(obsoleteRuns, 0);
assert.equal(calls, 3);
releases.splice(0).forEach(release => release());
await Promise.all([b, c]);
assert.equal(peak, 2);
const failed = request("retry", async () => { throw Error("fixture"); }).catch(error => error);
assert.equal((await failed).message, "fixture");
await new Promise(resolve => setImmediate(resolve));
assert.equal(await request("retry", async () => 42), 42);
console.log("PASS preview concurrency limit, deduplication, obsolete work and failure retry");

function measure(fn) {
  for (let i = 0; i < 5; i++) fn();
  const times = [];
  for (let i = 0; i < 40; i++) { const start = performance.now(); fn(); times.push(performance.now() - start); }
  times.sort((a, b) => a - b);
  return { medianMs: +times[20].toFixed(3), p95Ms: +times[37].toFixed(3) };
}
const benchmarkTransport = api.createPreviewProjectTransport();
benchmarkTransport.prepare(project).commit();
const result = {
  environment: "Node.js microbenchmark; synthetic 10-minute / 36k-event recording shared by root and source; not end-to-end WebView/native latency",
  node: process.version,
  originalPayloadBytes: Buffer.byteLength(JSON.stringify({ project: next })),
  updatedPayloadBytes: Buffer.byteLength(JSON.stringify(benchmarkTransport.prepare(next).args)),
  originalCheckAndSerialize: measure(() => { api.requireFiniteProjectNumbers(next); JSON.stringify({ project: next }); }),
  updatedCheckAndSerialize: measure(() => { api.requireFiniteProjectNumbers(next, project); JSON.stringify(benchmarkTransport.prepare(next).args); }),
};
console.log(JSON.stringify(result, null, 2));
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(result, null, 2));
