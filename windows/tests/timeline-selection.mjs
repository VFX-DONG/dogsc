import assert from "node:assert/strict";
import {build} from "esbuild";
const {outputFiles}=await build({stdin:{contents:"export * from './src/timelineSelection'; export {newProject} from './src/model';",resolveDir:process.cwd(),loader:"ts"},bundle:true,platform:"node",format:"esm",write:false});
const {selectTimelineClips:select,applyClipPlacementMode:apply,newProject}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
const order=["a","b","c","d"], tests=[];
function check(name,fn){fn();tests.push(name);console.log(`PASS ${name}`);}
check("ordinary selection replaces the group",()=>assert.deepEqual(select(order,["a","c"],"a","b",false,false),{ids:["b"],anchor:"b"}));
check("Ctrl toggles and normalizes by timeline order",()=>{assert.deepEqual(select(order,["c"],"c","a",true,false).ids,["a","c"]);assert.deepEqual(select(order,["a","c"],"a","a",true,false).ids,["c"]);});
check("Ctrl can clear the last selected clip",()=>assert.deepEqual(select(order,["a"],"a","a",true,false).ids,[]));
check("Shift selects inclusive ranges in either direction",()=>{assert.deepEqual(select(order,["a"],"a","c",false,true).ids,["a","b","c"]);assert.deepEqual(select(order,["d"],"d","b",false,true).ids,["b","c","d"]);});
check("Ctrl Shift extends an existing noncontiguous group",()=>assert.deepEqual(select(order,["a","d"],"d","c",true,true).ids,["a","c","d"]));
check("missing anchors fall back to a single selection",()=>assert.deepEqual(select(order,["a"],"deleted","b",false,true).ids,["b"]));
check("missing targets cannot introduce stale clip identities",()=>assert.deepEqual(select(order,["a","deleted"],"a","gone",false,false).ids,["a"]));
check("batch placement changes only selected clips and preserves edit clocks",()=>{
 const p=newProject("test","source.mp4",10,1920,1080);p.segments=order.map((id,i)=>({id,sourceStart:i,sourceDuration:1,playbackRate:1}));const before=structuredClone(p);
 apply(p,["a","c"],"original");
 for(const id of ["a","c"])assert.deepEqual(p.segments.find(s=>s.id===id).placement,{mode:"original",scale:1,positionX:.5,positionY:.5});
 assert.deepEqual(p.segments[1],before.segments[1]);assert.deepEqual(p.segments[3],before.segments[3]);
 assert.equal(p.segments[2].sourceStart,2);assert.equal(p.duration,10);
 apply(p,["a","c"],"fit");assert.equal(p.segments[0].placement.mode,"fit");
});
check("empty/stale selection and invalid modes do not mutate edits",()=>{
 const p=newProject("test","source.mp4",10,1920,1080),before=structuredClone(p);
 apply(p,[],"fit");apply(p,["missing"],"original");assert.deepEqual(p,before);
 assert.throws(()=>apply(p,[p.segments[0].id],"bad"));assert.deepEqual(p,before);
});
console.log(`${tests.length} timeline selection and batch placement checks passed.`);
