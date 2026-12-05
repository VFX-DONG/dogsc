import assert from "node:assert/strict";
import {build} from "esbuild";
const {outputFiles}=await build({stdin:{contents:"export * from './src/effectPreviewCurve';export {sceneAt,effectsAt,envelope,motionAmount} from './src/scene';export {newProject} from './src/model';",resolveDir:process.cwd(),loader:"ts"},bundle:true,platform:"node",format:"esm",write:false});
const {effectPreviewCurve:curve,sceneAt,effectsAt,envelope,motionAmount,newProject}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
let checks=0;
function test(name,fn){fn();checks++;console.log(`PASS ${name}`);}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const fixture=()=>newProject("curve","source.mp4",20,1920,1080);
const zoom={id:"zoom",start:2,duration:4,transition:1,exitDuration:1,scale:2.5,x:.5,y:.5,origin:"manual"};
const sticker={id:"sticker",start:2,duration:4,enterDuration:1,exitDuration:1,animationCurve:"swift",opacity:.6,animation:"fade",x:.35,y:.65,width:.2,rotation:0,sourcePath:"s.png",layer:0,cornerRadius:0,borderWidth:0,borderColor:"#FFFFFF",shadowOpacity:0,shadowRadius:0,shadowOffsetX:0,shadowOffsetY:0,backdropBlur:0,backdropBlurIncludesCamera:false,hidesScreen:false,hidesCamera:false};

test("zoom points equal the real scene scale; the return is a tail after the clip",()=>{
 for(const easing of ["linear","quadratic","cubic","quintic","spring"]){
  const item={...zoom,easing},p=fixture();p.zooms=[item];const c=curve("zooms",item);
  assert.deepEqual(c.valueRange,[1,2.5]);assert.equal(c.label,"缩放倍数");
  for(const point of c.points)near(point.value,sceneAt(p,item.start+point.time).scale);
  assert.deepEqual(c.boundaries.map(v=>v.time),[0,1,4]);assert.equal(c.tail.duration,1);
  for(const point of c.tail.points)near(point.value,sceneAt(p,item.start+item.duration+point.time).scale);
 }
 near(curve("zooms",zoom).points.find(v=>v.time===.5).value,1.75);
});
test("scale 1 is genuinely flat without fictional ramp phase markers",()=>{
 const c=curve("zooms",{...zoom,scale:1});assert.equal(c.constant,true);assert.ok(c.points.every(v=>v.value===1&&v.y===.5));
 assert.deepEqual(c.boundaries.map(v=>v.time),[0,4]);assert.match(c.summary,/无缩放变化/);
});
test("zero zoom transition is a constant target scale up to the clip edge",()=>{
 const c=curve("zooms",{...zoom,transition:0});assert.equal(c.constant,true);assert.ok(c.points.every(v=>v.value===2.5));assert.match(c.summary,/无过渡/);
});
test("an overlong enter fills the clip with no imaginary plateau",()=>{
 const c=curve("zooms",{...zoom,transition:9});assert.deepEqual(c.boundaries.map(v=>v.time),[0,4]);assert.match(c.boundaries[1].label,/进入完成/);
 near(c.points.find(v=>v.time===4).value,2.5);near(c.points.find(v=>v.time===2).value,1.75);
});
test("fade shows actual opacity instead of normalizing peak to one",()=>{
 const p=fixture();p.stickers=[sticker];const c=curve("stickers",sticker);
 assert.deepEqual(c.valueRange,[0,1]);near(Math.max(...c.points.map(v=>v.y)),.6);
 for(const point of c.points){const rendered=effectsAt(p,sticker.start+point.time,0,1).stickers[0];near(point.value,rendered?.opacity||0);}
});
test("none remains constant even when an unused transition value is present",()=>{
 const c=curve("stickers",{...sticker,animation:"none"});assert.equal(c.constant,true);assert.ok(c.points.every(v=>v.y===.6&&v.value===.6));assert.deepEqual(c.boundaries.map(v=>v.time),[0,4]);
});
test("pop samples the actual 0.72 to 1 scale rather than the opacity",()=>{
 const p=fixture();const item={...sticker,animation:"pop"};p.stickers=[item];const c=curve("stickers",item);
 assert.equal(c.label,"弹出缩放");
 for(const point of c.points)if(point.time>0&&point.time<item.duration)near(point.value,effectsAt(p,item.start+point.time,0,1).stickers[0].scale);
 near(c.points[0].value,.72);
});
for(const animation of ["slideLeft","slideRight","slideUp","slideDown","slideTopLeft","slideBottomRight"])test(`${animation} follows the actual position, entering from off the canvas`,()=>{
 const p=fixture(),item={...sticker,animation};p.stickers=[item];const c=curve("stickers",item),horizontal=!/Up$|Down$/.test(animation),field=horizontal?"x":"y";
 for(const point of c.points)if(point.time>0&&point.time<item.duration)near(point.value,effectsAt(p,item.start+point.time,0,1).stickers[0][field]);
 near(c.points.find(v=>v.time===2).value,item[field]);
 const first=c.points[0].value;assert.ok(first<-0.3||first>1.3,`${first} starts off the canvas`);
});
test("zero-transition stickers never invent fades, movement or pop ramps",()=>{
 for(const animation of ["fade","pop","slideLeft","none"]){const c=curve("stickers",{...sticker,animation,enterDuration:0,exitDuration:0});assert.equal(c.constant,true);assert.deepEqual(c.boundaries.map(v=>v.time),[0,4]);assert.match(c.summary,/保持/);}
});
test("redaction curves equal scene mask amount, not constant blur radius",()=>{
 const item={id:"red",start:2,duration:4,transitionStyle:"smooth",transitionIn:.5,transitionOut:.5,x:.2,y:.2,width:.3,height:.3,intensity:.8,style:"blur",cornerRadius:.08,spotlightDimming:.22};const p=fixture();p.redactions=[item];const c=curve("redactions",item);
 for(const point of c.points)near(point.value,effectsAt(p,item.start+point.time,0,1).redactions[0]?.amount||0);
 assert.deepEqual(c.boundaries.map(v=>v.time),[0,.5,3.5,4]);
});
test("screen motion only enters and holds inside clip; return is a separate tail",()=>{
 const item={id:"motion",start:2,duration:4,transition:1,returnDuration:2,x:.8,y:.5,scale:1,rotationX:0,rotationY:0,rotationZ:0,perspective:.65};const p=fixture();p.screenMotions=[item];const c=curve("screenMotions",item);
 for(const point of c.points)near(point.value,(effectsAt(p,item.start+point.time,0,1).screen.x-.5)/.3);
 assert.equal(c.points.at(-1).value,1);assert.deepEqual(c.boundaries.map(v=>v.time),[0,1,4]);assert.equal(c.tail.duration,2);
 for(const point of c.tail.points)near(point.value,(effectsAt(p,item.start+item.duration+point.time,0,1).screen.x-.5)/.3);
 assert.equal(c.tail.points[0].value,1);assert.equal(c.tail.points.at(-1).value,0);assert.match(c.summary,/结束后回落 2 秒/);
});
test("camera weight matches actual interpolation, with return outside clip",()=>{
 const item={id:"camera",start:2,duration:4,transition:1,returnDuration:1.2,x:.8,y:.5,size:.4,roundness:.2,opacity:.8,shape:"square"};const p=fixture();p.camera={enabled:true,sourcePath:"camera.mp4",x:.4,y:.5,size:.2,shape:"square",placement:"fraction"};p.cameraMotions=[item];const c=curve("cameraMotions",item);
 // Height is a fraction of the short side, so it follows the weight linearly.
 for(const point of c.points)near(point.value,(effectsAt(p,item.start+point.time,item.start+point.time,1).camera.height-.2)/.2);
 assert.equal(c.tail.duration,1.2);assert.equal(c.points.at(-1).value,1);
});
test("no-return motion is held and overlong entry clamps to clip length",()=>{
 const c=curve("screenMotions",{start:1,duration:2,transition:4,returnDuration:0});assert.equal(c.tail,undefined);assert.deepEqual(c.boundaries.map(v=>v.time),[0,2]);assert.match(c.summary,/结束后保持/);near(c.points.at(-1).value,1);
});
test("boundary times are sampled exactly even with very sparse sampling",()=>{
 const c=curve("stickers",{...sticker,enterDuration:.37,exitDuration:.37},2);for(const b of c.boundaries)assert.ok(c.points.some(p=>p.time===b.time));assert.ok(c.points.length>2);
});
test("all coordinates are normalized, sorted and finite, and inputs remain unchanged",()=>{
 for(const kind of ["zooms","screenMotions","cameraMotions","stickers","redactions"]){const item={...sticker,scale:1.3,returnDuration:.8},before=structuredClone(item);Object.freeze(item);const c=curve(kind,item,10000);assert.deepEqual(item,before);assert.ok(c.points.length<=1029);for(const part of [c,...(c.tail?[c.tail]:[])]){let previous=-1;for(const p of part.points){assert.ok(p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1&&Number.isFinite(p.value));assert.ok(p.time>=previous);previous=p.time;}}}
});
test("legacy optional fields and malformed durations are safe for timeline rendering",()=>{
 for(const kind of ["zooms","screenMotions","cameraMotions","stickers","redactions"]){const c=curve(kind,{start:0,duration:1});assert.equal(c.constant,true);assert.ok(c.points.every(p=>Number.isFinite(p.value)));}
 for(const duration of [0,-1,NaN,Infinity]){const c=curve("zooms",{start:0,duration});assert.deepEqual(c.points,[]);assert.equal(c.constant,true);}
});
console.log(`${checks} effect preview curve checks passed.`);
