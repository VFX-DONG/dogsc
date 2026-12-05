import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/monitorSizing.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { monitorAspectSize, createMonitorSizer } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const size = (width, height, scale = 1, fullscreen = false) => ({ width, height, scale, fullscreen });

assert.equal(monitorAspectSize(size(960, 540, 1.5), 16 / 9), null);
assert.deepEqual(monitorAspectSize(size(1440, 540, 2.25), 16 / 9), { width: 1440, height: 810 });
assert.deepEqual(monitorAspectSize(size(240, 135), 21 / 9), { width: 315, height: 135 });
assert.deepEqual(monitorAspectSize(size(240, 135), 9 / 16), { width: 240, height: 427 });
assert.equal(monitorAspectSize(size(1920, 1200, 1, true), 16 / 9), null);
assert.equal(monitorAspectSize(size(0, 0), 16 / 9), null);
console.log('PASS physical DPI sizing, portrait/ultrawide minimums and fullscreen');

const reads = [], writes = [], errors = [], full = [];
let ratio = 16 / 9, pendingWrite;
const controller = createMonitorSizer({
  read: () => { const d = deferred(); reads.push(d); return d.promise; },
  resize: async (w, h) => { writes.push([w, h]); if (pendingWrite) await pendingWrite.promise; },
  ratio: () => ratio, fullscreen: v => full.push(v), error: e => errors.push(e),
});
controller.request(); controller.request(); controller.request();
assert.equal(reads.length, 1);
reads[0].resolve(size(640, 480)); await flush();
assert.deepEqual(writes, [], 'stale native size must not resize the new display');
assert.equal(reads.length, 2);
reads[1].resolve(size(1280, 720, 2)); await flush();
assert.deepEqual(writes, []);
console.log('PASS rapid move events coalesce and discard obsolete size reads');

pendingWrite = deferred(); controller.request();
reads[2].resolve(size(1600, 720, 2)); await flush();
assert.deepEqual(writes, [[1600, 900]]);
controller.request(); controller.request();
assert.equal(reads.length, 3, 'do not overlap a pending setSize');
pendingWrite.resolve(); pendingWrite = null; await flush();
reads[3].resolve(size(1920, 1080, 2)); await flush();
assert.equal(writes.length, 1);
console.log('PASS a resize in flight is serialized and followed by the latest read');

controller.request(); ratio = 4 / 3;
reads[4].resolve(size(1200, 675)); await flush();
assert.deepEqual(writes.at(-1), [1200, 900]);
controller.request(); reads[5].resolve(size(1920, 1200, 1, true)); await flush();
assert.equal(full.at(-1), true); assert.equal(writes.length, 2);
console.log('PASS latest project aspect is used and fullscreen never forces an aspect resize');

controller.request(); controller.dispose(); reads[6].resolve(size(900, 600)); await flush();
controller.request(); assert.equal(writes.length, 2); assert.equal(reads.length, 7); assert.deepEqual(errors, []);
console.log('PASS disposal cancels delayed size correction');
