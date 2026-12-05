import assert from 'node:assert/strict';
import { build } from 'esbuild';
const {outputFiles} = await build({stdin:{contents: `export * from './src/model'; export * from './src/projectSources'; export * from './src/effectSelection'; export * from './src/effectClipboard'; export * from './src/trackLayout';`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const m = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const p = m.newProject('content', 'source.mp4', 20, 1920, 1080);
p.segments = [{...p.segments[0], sourceDuration:10}, {...p.segments[0], id:'second',sourceStart:10,sourceDuration:10}];
p.subtitles = [{id:'text',start:1,duration:25,text:'tail',transition:0}];
p.music = [{id:'music',start:0,duration:30,sourceStart:0,sourceDuration:30}];
p.stickers = [{id:'sticker',start:22,duration:4}];
p.zooms = [{id:'zoom',start:12,duration:2,scale:2,x:.5,y:.5,transition:.5,exitDuration:.5,origin:'manual'}];
const next = m.setTimelinePlaybackRates(p, p.segments.map(s=>s.id), 2);
assert.equal(m.videoDuration(next),10);
assert.equal(m.totalDuration(next),30);
assert.deepEqual(next.subtitles,p.subtitles);
assert.deepEqual(next.stickers,p.stickers);
assert.deepEqual(next.music,p.music);
assert.equal(next.zooms[0].start,6);
assert.equal(next.zooms[0].duration,1);
assert.equal(p.segments[0].playbackRate,1);
assert.equal(m.locate(next,12),null);
assert.equal(m.moveSelectedEffects(next,[{kind:'subtitles',id:'text'}],8,m.videoDuration(next)),8);
assert.equal(m.totalDuration(next),34);
assert.equal(m.moveSelectedEffects(next,[{kind:'subtitles',id:'text'},{kind:'zooms',id:'zoom'}],10,m.videoDuration(next)),3);
const rendered = m.withoutDisabledTracks({...next,disabledTracks:['subtitles','music','stickers']});
assert.equal(m.totalDuration(rendered),m.totalDuration(next));
const emptyVideo = m.removeTimelineSegment(m.removeTimelineSegment(next,next.segments[0].id),next.segments[1].id);
assert.equal(m.videoDuration(emptyVideo),0);
assert.deepEqual(emptyVideo.subtitles,next.subtitles);
assert.deepEqual(emptyVideo.stickers,next.stickers);
assert.equal(m.totalDuration(emptyVideo),m.totalDuration(next));
console.log('PASS batch rates, independent content, overflow dragging, mixed bounds, disabled clock, content-only timeline');

const linked = m.newProject('linked', 'source.mp4', 30, 1920, 1080);
linked.segments = [0,1,2].map(i=>({id:`v${i}`,sourceStart:i*10,sourceDuration:10,playbackRate:1}));
linked.subtitles = [
  {id:'span',start:0,duration:20,text:'spans two clips',transition:0},
  {id:'later',start:20,duration:10,text:'follows later clip',transition:0},
  {id:'one-edge',start:0,duration:19,text:'independent',transition:0},
  {id:'tolerance',start:.01,duration:19.98,text:'half frame',transition:0},
  {id:'outside',start:.02,duration:19.96,text:'outside half frame',transition:0},
];
linked.stickers=[{id:'s',start:0,duration:20,enterDuration:.7,exitDuration:.2}];
linked.music=[{id:'m',start:0,duration:30}];
const rate = m.setTimelinePlaybackRates(linked,['v0'],2);
assert.deepEqual(rate.subtitles.map(s=>[s.start,s.duration]),[[0,15],[15,10],[0,19],[0,15],[.02,19.96]]);
assert.deepEqual([rate.stickers[0].start,rate.stickers[0].duration,rate.stickers[0].enterDuration],[0,15,.7]);
assert.deepEqual(rate.music,linked.music);
const trimmed = m.trimTimelineSegment(rate,'v1',12,18);
assert.deepEqual(trimmed.subtitles.slice(0,2).map(s=>[s.start,s.duration]),[[0,11],[11,10]]);
assert.equal(trimmed.stickers[0].duration,11);
const restored = m.trimTimelineSegment(trimmed,'v1',10,20);
assert.equal(restored.subtitles[0].duration,15);
assert.equal(restored.stickers[0].duration,15);
const compiledPreview = await build({stdin:{contents:"export {trimPreviewTime} from './src/linkedContent';",resolveDir:process.cwd()},bundle:true,platform:'node',format:'esm',write:false});
const {trimPreviewTime} = await import(`data:text/javascript;base64,${Buffer.from(compiledPreview.outputFiles[0].text).toString('base64')}`);
assert.equal(trimPreviewTime(trimmed,'v1','start'),5);
assert.equal(trimPreviewTime(trimmed,'v1','end'),329/30);
assert.equal(m.locate(trimmed,trimPreviewTime(trimmed,'v1','end')).segment.id,'v1');
console.log('PASS linked multi-clip subtitles/stickers, trim/restore, half-frame tolerance, independent music and retained trim frame');
