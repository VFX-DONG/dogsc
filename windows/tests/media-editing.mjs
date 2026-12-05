import assert from 'node:assert/strict';
import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`export {quadMap} from './src/CanvasMediaEditor';export {typedSliderValue,sliderValue} from './src/ui/NumberSlider';export * from './src/imageLayers';`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'esm',write:false});
const api=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
assert.equal(api.typedSliderValue('0.123456789',0,1),.123456789);
assert.equal(api.typedSliderValue('123.456789',0,100),100);
assert.equal(api.typedSliderValue('',0,1),null);assert.equal(api.typedSliderValue('NaN',0,1),null);
assert.equal(api.sliderValue(.123456789,0,1,.01),.12);
for(const q of [[[0,0],[100,0],[100,200],[0,200]],[[20,10],[180,40],[120,170],[0,110]]]){
 const map=api.quadMap(q);for(const p of [[0,0],[1,1],[.5,.5],[.123456,.876543]]){const v=map.unmap(map.map(...p));assert.ok(Math.abs(v[0]-p[0])<1e-9&&Math.abs(v[1]-p[1])<1e-9);}
}
const project={stickers:[{id:'a',layer:0,start:1.123456789,duration:4},{id:'b',layer:1,start:0,duration:8},{id:'c',layer:2,start:3,duration:2}]};
const timings=JSON.stringify(project.stickers.map(({id,start,duration})=>({id,start,duration})));
api.moveImageLayer(project,'a','top');assert.deepEqual(api.imageLayers(project).map(s=>s.id),['a','c','b']);
api.moveImageLayer(project,'a','down');assert.deepEqual(api.imageLayers(project).map(s=>s.id),['c','a','b']);
api.moveImageLayer(project,'c','b');assert.deepEqual(api.imageLayers(project).map(s=>s.id),['a','b','c']);
assert.equal(JSON.stringify(project.stickers.map(({id,start,duration})=>({id,start,duration}))),timings);
console.log('PASS typed precision, drag quantization, perspective transforms and image stacking without timing changes');
