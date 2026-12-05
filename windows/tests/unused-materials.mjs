import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ stdin: { contents: `export * from './src/unusedMaterials'; export {newProject} from './src/model'; export {promote,removeSource,projectSources} from './src/projectSources'; export {removeMediaAsset} from './src/mediaLibrary';`, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', write: false });
const api = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
let count = 0;
const check = (name, fn) => { fn(); console.log(`PASS ${name}`); count++; };
const fresh = () => api.promote(api.newProject('Test', 'C:/media/used.mp4', 10, 1920, 1080));
check('unused sources and recording packages are candidates regardless of file ownership', () => {
  const p = fresh();
  p.sources.push({ ...p.sources[0], id: 'unused', sourcePath: 'C:/recordings/unused/screen.mp4' });
  const takes = [{ id: 'unused' }, { id: 'take-only' }, { id: p.sources[0].id }];
  assert.deepEqual(api.unusedMaterialIds(p, takes), ['unused', 'take-only']);
  const next = api.removeSource(p, 'unused');
  assert.deepEqual(next.segments, p.segments);
  assert.equal(api.projectSources(next).some(s => s.id === 'unused'), false);
});
check('empty legacy timeline clears its final library item and stays empty after reload', () => {
  let p = api.newProject('Test', 'C:/media/used.mp4', 10, 1920, 1080);
  p.segments = [];
  const ids = api.unusedMaterialIds(p, []);
  assert.deepEqual(ids, [p.id]);
  p = api.removeSource(p, ids[0]);
  assert.deepEqual(api.projectSources(JSON.parse(JSON.stringify(p))), []);
});
check('disabled effects, legacy path references and background images protect assets', () => {
  const p = fresh();
  p.mediaAssets = ['image', 'music', 'background', 'unused'].map(id => ({ id, kind: id === 'music' ? 'audio' : 'image', name: id, sourcePath: `C:/media/${id}.png` }));
  p.stickers = [{ sourcePath: 'c:\\MEDIA\\image.png' }];
  p.music = [{ sourcePath: 'C:/media/music.png' }];
  p.canvas.background = 'image:C:/media/background.png';
  p.disabledTracks = ['stickers', 'music'];
  assert.deepEqual(api.unusedMaterialIds(p, []), ['unused']);
  const next = api.removeMediaAsset(p, 'unused');
  assert.equal(next.mediaAssets.length, 3);
  assert.deepEqual(next.music, p.music);
  assert.deepEqual(next.stickers, p.stickers);
});
check('asset IDs and effects referencing recording packages remain protected', () => {
  const p = fresh();
  p.mediaAssets = [{ id: 'audio', kind: 'audio', name: 'Audio', sourcePath: 'old.wav' }];
  p.music = [{ assetId: 'audio', sourcePath: 'C:/recordings/take/audio.wav' }];
  assert.deepEqual(api.unusedMaterialIds(p, [{ id: 'take', projectPath: 'C:/recordings/take' }]), []);
});
check('adding a timeline reference invalidates the earlier cleanup candidate', () => {
  const p = fresh();
  p.sources.push({ ...p.sources[0], id: 'extra', sourcePath: 'extra.mp4' });
  assert.deepEqual(api.unusedMaterialIds(p, []), ['extra']);
  p.segments.push({ ...p.segments[0], id: 'second', sourceId: 'extra' });
  assert.deepEqual(api.unusedMaterialIds(p, []), []);
});
console.log(`${count} unused material checks passed.`);
