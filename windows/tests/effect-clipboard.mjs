// Run from windows/: node tests/effect-clipboard.mjs
import assert from "node:assert/strict";
import { build, transform } from "esbuild";
import { readFileSync } from "node:fs";
const compiled = await build({stdin:{contents:"export * from './src/effectClipboard';export {newProject} from './src/model';export {t} from './src/i18n';",resolveDir:process.cwd()},bundle:true,platform:"node",format:"esm",write:false});
const {copyEffects,pasteEffects,pasteEffectAttributes,clipboardInsertionTime,newProject,t}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
let count=0;function check(name,run){run();count++;console.log(`PASS ${name}`);}
const kinds=["zooms","screenMotions","cameraMotions","stickers","redactions"];
const effect=(id,start=1,duration=2)=>({id,start,duration,scale:2,transition:.3,returnDuration:.5,x:.25,y:.7,sourcePath:"image-A.png",layer:3,focusEffect:{blur:20,shape:"circle"}});
const make=()=>{const p=newProject("clipboard","video.mp4",30,1920,1080);p.camera={sourcePath:"camera.mp4"};for(const kind of kinds)p[kind]=[effect(kind)];return p;};
const all=()=>kinds.map(kind=>({kind,id:kind}));
check("all five kinds copy a deep immutable snapshot and duplicate with new identities",()=>{
  const p=make(),before=structuredClone(p),clipboard=copyEffects(p,all()),snapshot=structuredClone(clipboard);
  const pasted=pasteEffects(p,clipboard,10);
  assert.equal(pasted.selection.length,5);assert.equal(pasted.time,10);
  for(const kind of kinds){const added=pasted.project[kind].find(e=>e.id!==kind);assert.equal(added.start,10);assert.equal(added.duration,2);assert.deepEqual(added.focusEffect,{blur:20,shape:"circle"});}
  assert.equal(pasted.project.stickers[1].layer,4);assert.deepEqual(p,before);assert.deepEqual(clipboard,snapshot);
  p.zooms[0].focusEffect.blur=99;assert.equal(clipboard.items.find(e=>e.kind==="zooms").effect.focusEffect.blur,20);
});
check("graphic copies follow copied media and attribute paste keeps text, binding and depth",()=>{
  const p=make();
  p.overlays=[{...effect("a"),kind:"callout",text:"A",beforeStickerId:"stickers",graphic:{purpose:"guide",binding:"chapter",family:"ink"}},
    {...effect("b"),kind:"callout",text:"B",graphic:{purpose:"step",binding:"manual",family:"note"}}];
  const a={kind:"overlays",id:"a"};
  const result=pasteEffects(p,copyEffects(p,[a,{kind:"stickers",id:"stickers"}]),10).project;
  assert.equal(result.overlays.at(-1).beforeStickerId,result.stickers.at(-1).id);
  const b=pasteEffectAttributes(p,copyEffects(p,[a]),[{kind:"overlays",id:"b"}]).project.overlays[1];
  assert.equal(b.text,"B");assert.equal(b.beforeStickerId,undefined);
  assert.deepEqual(b.graphic,{purpose:"step",binding:"manual",family:"ink"});
});
check("title style broadcasts keep each bookmark, chapter identity and authored timing",()=>{
  const p=make();
  p.overlays=[
    {...effect("a"),kind:"titleCard",title:"Source",markerId:"one",isChapter:true,layout:"peekSticker",sticker:"shiba"},
    {...effect("b"),kind:"titleCard",title:"Bound",markerId:"two",isChapter:true,layout:"card",start:4},
    {...effect("c"),kind:"titleCard",title:"Independent",layout:"center",start:8}
  ];
  const ref=id=>({kind:"overlays",id});
  const out=pasteEffectAttributes(p,copyEffects(p,[ref("a")]),[ref("b"),ref("c")]).project;
  assert.deepEqual(out.overlays.slice(1).map(o=>[o.title,o.markerId,o.isChapter,o.start,o.layout,o.sticker]),
    [["Bound","two",true,4,"peekSticker","shiba"],["Independent",undefined,undefined,8,"peekSticker","shiba"]]);
});
check("group paste preserves relative timing and exact fractional lengths",()=>{
  const p=make();p.zooms=[effect("z",.123,1.123)];p.screenMotions=[effect("s",2.246,1.456)];
  const c=copyEffects(p,[{kind:"screenMotions",id:"s"},{kind:"zooms",id:"z"}]);const out=pasteEffects(p,c,10);
  const z=out.project.zooms[1],s=out.project.screenMotions[1];assert.equal(z.start,10);assert.ok(Math.abs(s.start-12.123)<1e-9);assert.equal(z.duration,1.123);assert.equal(s.duration,1.456);
});
check("insufficient space rejects the entire group without shortening or editing baseline",()=>{
  const p=make(),before=structuredClone(p),c=copyEffects(p,all());assert.throws(()=>pasteEffects(p,c,29),/时长不足/);assert.deepEqual(p,before);
});
check("zoom, screen and camera lanes reject collisions transactionally",()=>{
  for(const kind of ["zooms","screenMotions","cameraMotions"]){const p=make(),c=copyEffects(p,[{kind,id:kind}]);assert.throws(()=>pasteEffects(p,c,1.5),/同轨道/);assert.equal(p[kind].length,1);}
});
check("stickers and redactions support intentional overlap",()=>{
  for(const kind of ["stickers","redactions"]){const p=make(),c=copyEffects(p,[{kind,id:kind}]);const out=pasteEffects(p,c,1.5);assert.equal(out.project[kind].length,2);assert.equal(out.time,1.5);}
});
check("edge snapping respects fractional cut edges before ordinary frame rounding",()=>{
  const p=make();p.zooms=[effect("z",1,1.123)];const c=copyEffects(p,[{kind:"zooms",id:"z"}]);
  assert.equal(pasteEffects(p,c,2.122,.05).time,2.123);
  assert.equal(pasteEffects(p,c,10.021,0).time,Math.round(10.021*p.fps)/p.fps);
});
check("camera paste requires actual project or per-source camera media",()=>{
  const p=make(),c=copyEffects(p,[{kind:"cameraMotions",id:"cameraMotions"}]);p.camera.sourcePath="";
  assert.throws(()=>pasteEffects(p,c,10),/摄像头素材/);p.sources=[{camera:{sourcePath:"source-camera.mp4"}}];assert.equal(pasteEffects(p,c,10).selection.length,1);
});
check("attributes preserve target identity, bounds, sticker image and layer",()=>{
  const p=make(),c=copyEffects(p,all());for(const kind of kinds)p[kind].push({...effect(`${kind}-target`,10,7),scale:.5,sourcePath:"image-B.png",layer:12,groupID:"target-group"});
  const out=pasteEffectAttributes(p,c,kinds.map(kind=>({kind,id:`${kind}-target`})));
  assert.equal(out.selection.length,5);
  for(const kind of kinds){const target=out.project[kind][1];assert.equal(target.id,`${kind}-target`);assert.equal(target.start,10);assert.equal(target.duration,7);assert.equal(target.scale,2);}
  assert.equal(out.project.stickers[1].sourcePath,"image-B.png");assert.equal(out.project.stickers[1].layer,12);
  assert.equal(out.project.screenMotions[1].groupID,"target-group");assert.equal(out.project.cameraMotions[1].groupID,"target-group");
});
check("attributes cannot leak across effect kinds, even with identical IDs",()=>{
  const p=make();p.zooms=[effect("same")];p.redactions=[{...effect("same",8),intensity:2}];
  const c=copyEffects(p,[{kind:"zooms",id:"same"}]);assert.throws(()=>pasteEffectAttributes(p,c,[{kind:"redactions",id:"same"}]),/同类型/);
  const out=pasteEffectAttributes(p,c,[{kind:"zooms",id:"same"},{kind:"redactions",id:"same"}]);assert.equal(out.selection.length,1);assert.equal(out.project.redactions[0].intensity,2);
});
check("single same-kind attributes broadcast while multiple sources pair chronologically",()=>{
  const p=make();p.zooms=[effect("a",1),{...effect("b",4),scale:3},effect("x",10),effect("y",14)];
  const targets=[{kind:"zooms",id:"y"},{kind:"zooms",id:"x"}];
  const single=pasteEffectAttributes(p,copyEffects(p,[{kind:"zooms",id:"b"}]),targets);assert.deepEqual(single.project.zooms.slice(2).map(e=>e.scale),[3,3]);
  const pair=pasteEffectAttributes(p,copyEffects(p,[{kind:"zooms",id:"b"},{kind:"zooms",id:"a"}]),targets);assert.deepEqual(pair.project.zooms.slice(2).map(e=>e.scale),[2,3]);
});
check("attributes remove optional styles absent in the copied effect",()=>{
  const p=make();delete p.zooms[0].focusEffect;const c=copyEffects(p,[{kind:"zooms",id:"zooms"}]);p.zooms.push(effect("target",10));
  const out=pasteEffectAttributes(p,c,[{kind:"zooms",id:"target"}]);assert.equal(out.project.zooms[1].focusEffect,undefined);
});
check("ordinary copies clear motion grouping and allocate fresh sticker layers",()=>{
  const p=make();p.screenMotions[0].groupID="old";p.cameraMotions[0].groupId="old";
  const out=pasteEffects(p,copyEffects(p,all()),10);assert.equal(out.project.screenMotions[1].groupID,undefined);assert.equal(out.project.cameraMotions[1].groupId,undefined);assert.equal(out.project.stickers[1].layer,4);
});
check("mouse insertion uses current viewport, scrolling and zoom with playhead fallback",()=>{
  const viewport={left:100,right:900,top:300,bottom:700};
  assert.equal(clipboardInsertionTime({x:500,y:400},viewport,100,100,30,4),4);
  assert.equal(clipboardInsertionTime({x:500,y:400},viewport,-200,100,30,4),7);
  assert.equal(clipboardInsertionTime({x:500,y:400},viewport,-200,200,30,4),3.5);
  assert.equal(clipboardInsertionTime({x:500,y:250},viewport,-200,100,30,4),4);
  assert.equal(clipboardInsertionTime(null,viewport,-200,100,30,4),4);
  assert.equal(clipboardInsertionTime({x:899,y:400},viewport,-4000,100,30,4),48.99);
});
check("invalid or empty clipboard and missing source assets fail without any mutation",()=>{
  const p=make();assert.throws(()=>copyEffects(p,[]));assert.throws(()=>pasteEffects(p,{items:[]},10));
  const c=copyEffects(p,[{kind:"stickers",id:"stickers"}]);c.items[0].effect.sourcePath="";assert.throws(()=>pasteEffects(p,c,10),/源文件/);
  assert.throws(()=>pasteEffects(p,copyEffects(p,all()),NaN));
});
check("screen and camera returns fit new gaps without changing clip bounds or authored return intent",()=>{
  for(const kind of ["screenMotions","cameraMotions"]){
    const p=make();p[kind]=[{...effect("source",1,2),returnDuration:1},effect("successor",12.25,2)];
    const c=copyEffects(p,[{kind,id:"source"}]);const out=pasteEffects(p,c,10);const pasted=out.project[kind].find(e=>e.id!=="source"&&e.id!=="successor");
    assert.equal(pasted.start,10);assert.equal(pasted.duration,2);assert.equal(pasted.returnDuration,.25);assert.equal(pasted.preferredReturnDuration,1);
    const copied=copyEffects(out.project,[{kind,id:pasted.id}]);out.project[kind].push({...effect("target",20,2),returnDuration:.1});
    const attrs=pasteEffectAttributes(out.project,copied,[{kind,id:"target"}]);assert.equal(attrs.project[kind].find(e=>e.id==="target").returnDuration,1);
  }
});
// Exercise the actual editor listener, including focus/modal guards, independently
// of browser automation backends that may intercept Control shortcuts.
const appSource = readFileSync("src/App.tsx", "utf8");
const keyStart = appSource.indexOf("    function key(e: KeyboardEvent)", appSource.indexOf("async function pasteTimelineEffects"));
const keyEnd = appSource.indexOf('    window.addEventListener("keydown", key)', keyStart);
assert.ok(keyStart > 0 && keyEnd > keyStart);
const keyCode = (await transform(appSource.slice(keyStart, keyEnd), { loader: "ts" })).code;
const listenerHost = (overrides={}) => {
  const events = [], clipboard = {current:null};
  const context = {t,autoZoomConfirmation:null,dragCommit:{current:null},standalone:null,materialConfirmation:null,
    resourcesOpen:null,modal:null,projectChooser:false,clipMenu:null,hubOpen:false,toggleMonitor:()=>{},projectRef:{current:make()},selectedEffects:all(),
    selectedClipIds:[],timelineClipboard:{current:null},copyTimelineSelection:()=>{clipboard.current=copyEffects(make(),all());events.push("copied");},
    effectClipboard:clipboard,copyEffects,setToast:value=>events.push(value),report:error=>{throw error;},
    pasteTimelineEffects:attributes=>events.push({attributes}),...overrides};
  const key = new Function(...Object.keys(context), `${keyCode};return key;`)(...Object.values(context));
  return {key, events, clipboard};
};
const keyEvent = (key, options={}) => ({key,code:`Key${key.toUpperCase()}`,ctrlKey:true,metaKey:false,
  altKey:false,shiftKey:false,repeat:false,target:{closest:()=>null},preventDefault(){this.prevented=true;},...options});
check("editor routes copy, paste and attribute paste exactly once for every effect kind",()=>{
  const host=listenerHost(); const copy=keyEvent("c");host.key(copy);
  assert.equal(copy.prevented,true);assert.equal(host.clipboard.current.items.length,5);
  host.key(keyEvent("v"));host.key(keyEvent("V",{shiftKey:true}));
  assert.deepEqual(host.events.slice(1),[{attributes:false},{attributes:true}]);
  host.key(keyEvent("v",{repeat:true}));assert.equal(host.events.length,3);
});
check("editor clipboard respects modal, native window, drag and input ownership",()=>{
  for(const guard of [{autoZoomConfirmation:{}},{resourcesOpen:"cleanup"},{modal:"export"},{projectChooser:true},{hubOpen:true},{clipMenu:{}},{standalone:"recorder"},{dragCommit:{current:{}}}]){
    const host=listenerHost(guard);host.key(keyEvent("c"));assert.equal(host.clipboard.current,null);
  }
  for(const focus of [".material-sidebar","input"]){
    const host=listenerHost();host.key(keyEvent("c",{target:{closest:selector=>selector.includes(focus)?{}:null}}));
    assert.equal(host.clipboard.current,null);
  }
});
console.log(`${count} effect clipboard checks passed.`);
