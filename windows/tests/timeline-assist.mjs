import assert from "node:assert/strict";
import {build} from "esbuild";
let active;
globalThis.__timelineAssistReact={
 jsx:(type,props)=>({type,props:props||{}}),jsxs:(type,props)=>({type,props:props||{}}),Fragment:"fragment",
 useRef(value){const h=active,i=h.cursor++;return h.slots[i]??={current:value};},
 useState(value){const h=active,i=h.cursor++;if(!(i in h.slots))h.slots[i]=value;return[h.slots[i],next=>{assert.ok(!h.closed,"state update after unmount");h.slots[i]=typeof next==="function"?next(h.slots[i]):next;}];},
 useEffect(effect,deps){const h=active,i=h.cursor++,previous=h.slots[i];if(!previous||!deps||deps.some((v,j)=>!Object.is(v,previous.deps[j]))){h.slots[i]={deps,cleanup:previous?.cleanup};h.effects.push(()=>{h.slots[i].cleanup?.();h.slots[i].cleanup=effect();});}},
};
const {outputFiles}=await build({stdin:{contents:"export * from './src/editor/textObjects';export * from './src/timelineAssistModel';export * from './src/TimelineAssist';export * from './src/useTimelineHoverPreview';export {newProject} from './src/model';export {appendSources} from './src/projectSources';",resolveDir:process.cwd(),loader:"tsx"},bundle:true,platform:"node",format:"esm",write:false,loader:{".css":"empty"},plugins:[{name:"adapters",setup(b){b.onResolve({filter:/^react(\/jsx-runtime)?$/},a=>({path:a.path,namespace:"adapter"}));b.onLoad({filter:/.*/,namespace:"adapter"},a=>({contents:a.path==="react"?"export const {useRef,useState,useEffect}=globalThis.__timelineAssistReact;":"export const {jsx,jsxs,Fragment}=globalThis.__timelineAssistReact;"}));}}]});
const {selectRows,renamedMarkers,emptyTextIds,recordingMarkerRows:rows,timelineTimeLabel,zoomPhaseSegments:phases,timelineTrackItems,timelineHoverTime,TrackVisibilityPanel,ZoomPhaseBar,TimelineHoverGuide,useTimelineHoverPreview,newProject,appendSources}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
let count=0;async function test(name,fn){await fn();count++;console.log(`PASS ${name}`);}
const segment=(id,start,duration,rate=1,sourceId)=>({id,sourceStart:start,sourceDuration:duration,playbackRate:rate,sourceId});
await test("marker rows use retained source clocks, speeds and every repeated occurrence",()=>{
 const p=newProject("primary","a.mp4",10,320,180);p.segments=[segment("cut",2,4,2),segment("repeat",0,5)];p.markers=[{id:"one",number:1,sourceTime:3},{id:"trimmed",number:2,sourceTime:9},{id:"boundary",number:3,sourceTime:6}];
 const before=structuredClone(p),result=rows(p);assert.equal(result.length,2);assert.deepEqual(result.map(r=>r.outputTime),[.5,5]);assert.equal(result[0].markerId,result[1].markerId);assert.notEqual(result[0].key,result[1].key);assert.deepEqual(p,before);
});
await test("markers remain scoped across sources and support implicit primary IDs in old projects",()=>{
 const a=newProject("a","a.mp4",4,320,180),b=newProject("b","b.mp4",3,320,180);a.markers=[{id:"a-marker",number:1,sourceTime:1}];b.markers=[{id:"b-marker",number:2,sourceTime:1}];const p=appendSources(a,b);
 assert.deepEqual(rows(p).map(r=>[r.sourceName,r.outputTime]),[["a",1],["b",5]]);
 p.markers[0].sourceId=undefined;assert.deepEqual(rows(p).map(r=>r.outputTime),[1,5]);p.segments[0].sourceId=undefined;assert.deepEqual(rows(p).map(r=>r.outputTime),[1,5]);
});
await test("trimmed markers never get deleted by presenting a list",()=>{
 const p=newProject("p","p.mp4",5,320,180);p.segments=[];p.markers=[{id:"keep",number:1,sourceTime:2}];assert.deepEqual(rows(p),[]);assert.equal(p.markers.length,1);assert.deepEqual(rows(null),[]);
});
await test("time labels use centiseconds and handle invalid/negative values",()=>{
 assert.equal(timelineTimeLabel(65.239),"01:05.23");assert.equal(timelineTimeLabel(-2),"00:00.00");assert.equal(timelineTimeLabel(NaN),"00:00.00");assert.equal(timelineTimeLabel(3600),"60:00.00");
});
await test("phase fractions cover enter, hold and the return after the clip, collapsing missing phases",()=>{
 assert.deepEqual(phases({duration:4,transition:1,exitDuration:1,scale:2}).map(p=>[p.kind,p.start,p.duration,p.fraction]),[["enter",0,1,.2],["hold",1,3,.6],["exit",4,1,.2]]);
 assert.deepEqual(phases({duration:2,transition:4,exitDuration:1,scale:2}).map(p=>p.kind),["enter","exit"]);
 assert.deepEqual(phases({duration:5,transition:1,exitDuration:1,scale:1}).map(p=>p.kind),["hold"]);
 assert.deepEqual(phases({duration:5,transition:0,exitDuration:0,scale:2}).map(p=>p.kind),["hold"]);assert.deepEqual(phases({duration:0,transition:1,exitDuration:1,scale:2}),[]);
});
await test("track visibility metadata never disables or deletes project effects",()=>{
 const p=newProject("p","p.mp4",4,320,180);p.zooms=[{id:"z",start:0,duration:2}];const before=structuredClone(p),items=timelineTrackItems(p,{zooms:true});assert.equal(items[0].visible,false);assert.equal(items[0].count,1);assert.equal(items.length,7);assert.deepEqual(p,before);
});
await test("hover coordinate mapping uses scroll and fixed pps with guarded bounds",()=>{
 assert.equal(timelineHoverTime(164,100,128,64,10),3);assert.equal(timelineHoverTime(0,100,0,64,10),0);assert.equal(timelineHoverTime(1000,100,0,64,10),10);assert.equal(timelineHoverTime(0,0,0,0,10),null);
});
function nodes(node,predicate){if(Array.isArray(node))return node.flatMap(n=>nodes(n,predicate));if(!node||typeof node!=="object")return[];return[...(predicate(node)?[node]:[]),...nodes(node.props?.children,predicate)];}
function component(fn,props){active={slots:[],cursor:0,effects:[]};return fn(props);}
await test("text lists support additive, range, reverse and duplicate-source selection",()=>{
 const order=["a","b","b","c","d"];
 assert.deepEqual(selectRows(order,["a"],"a","c",{ctrlKey:true}),["a","c"]);
 assert.deepEqual(selectRows(order,["a","c"],"c","a",{ctrlKey:true}),["c"]);
 assert.deepEqual(selectRows(order,["d"],"d","b",{shiftKey:true}),["b","c","d"]);
 assert.deepEqual(selectRows(order,["a","c"],"c","d",{shiftKey:true,ctrlKey:true}),["a","c","d"]);
});
await test("coincident bookmarks retain creation order and empty cleanup stays on the active timeline",()=>{
 const p=newProject("p","p.mp4",10,320,180);
 p.markers=[
  {id:"later",number:1,sourceTime:4,name:"Tail"},
  {id:"a",number:2,sourceTime:1,name:"  "},
  {id:"b",number:3,sourceTime:1,name:"Chapter 3"},
  {id:"other",number:4,sourceTime:20},
 ];
 p.subtitles=[{id:"blank",text:" \n "},{id:"keep",text:"Chapter 3"}];
 assert.deepEqual(emptyTextIds(p,"bookmarks"),["a"]);
 assert.deepEqual(emptyTextIds(p,"subtitles"),["blank"]);
 const ids=["later","b","a"];
 assert.deepEqual([...renamedMarkers(p,ids,"number","Part")],[["a","Part 1"],["b","Part 2"],["later","Part 3"]]);
 assert.equal(renamedMarkers(p,ids,"prefix","X ").get("b"),"X Chapter 3");
 assert.equal(renamedMarkers(p,ids,"suffix","!").get("later"),"Tail!");
 assert.deepEqual([...renamedMarkers(p,ids,"same","Same").values()],["Same","Same","Same"]);
});
await test("track panel announces visibility and toggles only the selected track",()=>{
 let selected;const panel=component(TrackVisibilityPanel,{project:null,hiddenTracks:{stickers:true},onToggle:k=>selected=k,onClose(){}});const hidden=nodes(panel,n=>n.props?.["aria-pressed"]===false);assert.equal(hidden.length,1);assert.match(hidden[0].props["aria-label"],/显示贴图/);hidden[0].props.onClick();assert.equal(selected,"stickers");
});
await test("phase bar labels all durations and guide does not intercept interaction",()=>{
 const bar=ZoomPhaseBar({zoom:{duration:3,transition:1,exitDuration:1,scale:2}});assert.match(bar.props["aria-label"],/进入 1 秒，保持 2 秒，退出 1 秒/);
 const guide=TimelineHoverGuide({time:1.2,x:250,viewportLeft:200,viewportWidth:120});assert.equal(guide.props["aria-hidden"],"true");assert.equal(guide.props.children[1].props.style.marginLeft,215);assert.equal(TimelineHoverGuide({time:null,x:null}),null);
});

function host(){
 const h={slots:[],cursor:0,effects:[],frames:new Map(),listeners:new Map(),n:0,requests:[],ends:[],errors:[],closed:false};
 h.viewport={scrollLeft:0,getBoundingClientRect:()=>({left:100,right:600,top:200,bottom:500})};
 globalThis.window={addEventListener:(n,f)=>h.listeners.set(n,f),removeEventListener:n=>h.listeners.delete(n)};
 globalThis.requestAnimationFrame=fn=>{const id=++h.n;h.frames.set(id,fn);return id;};globalThis.cancelAnimationFrame=id=>h.frames.delete(id);
 h.options={enabled:true,playing:false,blocked:false,generation:"p1",duration:20,pixelsPerSecond:100,viewportRef:{current:h.viewport},onPreview:(t,s)=>{h.requests.push({time:t,signal:s});return h.renderFrame?.(t,s);},onEnd:restore=>h.ends.push(restore),onError:e=>h.errors.push(e)};
 h.render=()=>{active=h;h.cursor=0;h.api=useTimelineHoverPreview(h.options);for(const effect of h.effects.splice(0))effect();active=h;h.cursor=0;h.api=useTimelineHoverPreview(h.options);return h.api;};
 h.move=(x,y=250,extra={})=>h.api.handlers.onPointerMove({clientX:x,clientY:y,pointerType:"mouse",buttons:0,...extra});
 h.tick=()=>{const jobs=[...h.frames.values()];h.frames.clear();jobs.forEach(fn=>fn());h.render();};
 h.close=()=>{for(const slot of h.slots)slot?.cleanup?.();h.closed=true;};h.render();return h;
}
async function hookTest(name,fn){await test(name,async()=>{const h=host();try{await fn(h);}finally{h.close();}});}
const settle=async h=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();h.render();};
await hookTest("hover clears at the playhead, blank tail and scrollbar instead of drawing a stale second line",h=>{
 h.options.playheadTime=2;h.options.duration=4;h.viewport.clientWidth=470;h.render();
 h.move(200);h.tick();assert.equal(h.api.hoverTime,1);
 h.move(300);h.tick();assert.equal(h.api.hoverX,null);
 h.move(330,250,{target:{closest:()=>({})}});h.tick();assert.equal(h.api.hoverTime,null);
 h.move(501);h.tick();assert.equal(h.api.hoverTime,null);
 h.options.duration=20;h.render();h.move(575);h.tick();assert.equal(h.api.hoverTime,null);
 assert.deepEqual(h.requests.map(r=>r.time),[1]);
});
await hookTest("the first playing render cannot expose the previous paused hover",h=>{
 h.move(250);h.tick();assert.equal(h.api.hoverTime,1.5);
 h.options.playing=true;active=h;h.cursor=0;
 const first=useTimelineHoverPreview(h.options);
 assert.equal(first.hoverTime,null);assert.equal(first.hoverTargetTime,null);assert.equal(first.hoverX,null);
 h.render();
});
await hookTest("hover batches pointer moves without mutating an external playhead",h=>{
 const playhead=7;h.move(200);h.move(300);assert.equal(h.requests.length,0);assert.equal(h.frames.size,1);h.tick();assert.deepEqual(h.requests.map(r=>r.time),[2]);assert.equal(h.api.hoverTime,2);assert.equal(h.api.hoverX,200);assert.equal(playhead,7);
});
await hookTest("scroll recomputes stationary hover and leaving restores once",h=>{
 h.move(200);h.tick();h.viewport.scrollLeft=150;h.api.onScroll();h.tick();assert.equal(h.api.hoverTime,2.5);h.api.handlers.onPointerLeave();h.render();assert.equal(h.api.hoverTime,null);assert.deepEqual(h.ends,[true]);h.api.handlers.onPointerLeave();assert.equal(h.ends.length,1);
});
await hookTest("disabled, playing, dragging and touch gates suppress preview requests",h=>{
 for(const flag of ["enabled","playing","blocked"]){h.options[flag]=flag!=="enabled";h.render();h.move(200);h.tick();assert.equal(h.requests.length,0);h.options[flag]=flag==="enabled";h.render();}
 h.move(200,250,{pointerType:"touch"});h.move(200,250,{buttons:1});h.tick();assert.equal(h.requests.length,0);
});
await hookTest("explicit takeover cancel avoids restore while disable restores",h=>{
 h.move(200);h.tick();h.api.cancel({restore:false});assert.deepEqual(h.ends,[false]);h.move(250);h.tick();h.options.enabled=false;h.render();assert.deepEqual(h.ends,[false,true]);assert.equal(h.api.hoverTime,null);
});
await hookTest("blocked and pressed-button exits restore paused transport",h=>{
 h.move(200);h.tick();h.options.blocked=true;h.render();assert.deepEqual(h.ends,[true]);h.options.blocked=false;h.render();h.move(200);h.tick();h.move(220,250,{buttons:1});h.render();assert.deepEqual(h.ends,[true,true]);
});
await hookTest("project replacement takes priority when enabled also changes",h=>{
 h.move(200);h.tick();h.options.generation="replacement";h.options.enabled=false;h.render();assert.deepEqual(h.ends,[false]);
});
await hookTest("global pointerdown restores ordinary controls; explicit playback takeover does not",h=>{
 h.move(200);h.tick();h.listeners.get("pointerdown")();h.render();assert.deepEqual(h.ends,[true]);h.move(200);h.tick();h.options.playing=true;h.render();assert.deepEqual(h.ends,[true,false]);
});
await hookTest("window blur and outside viewport restore paused preview",h=>{
 h.move(200);h.tick();h.listeners.get("blur")();h.render();assert.deepEqual(h.ends,[true]);h.move(200);h.tick();h.move(200,510);h.tick();assert.equal(h.api.hoverTime,null);assert.deepEqual(h.ends,[true,true]);
});
await hookTest("async transport serializes work and chases latest target",async h=>{
 const completions=[];h.renderFrame=()=>new Promise(resolve=>completions.push(resolve));h.move(200);h.tick();h.move(300);h.tick();h.move(400);h.tick();assert.deepEqual(h.requests.map(r=>r.time),[1]);assert.equal(h.api.hoverTime,null);assert.equal(h.api.hoverTargetTime,3);assert.equal(h.api.hoverX,300);
 completions.shift()();await settle(h);assert.deepEqual(h.requests.map(r=>r.time),[1,3]);assert.equal(h.api.hoverTime,1);completions.shift()();await settle(h);assert.equal(h.api.hoverTime,3);
});
await hookTest("generation change aborts late frames and cannot resurrect old preview",async h=>{
 let finish;h.renderFrame=()=>new Promise(resolve=>finish=resolve);h.move(200);h.tick();h.options.generation="p2";h.render();assert.equal(h.requests[0].signal.aborted,true);assert.deepEqual(h.ends,[false]);finish();await settle(h);assert.equal(h.api.hoverTime,null);
});
await hookTest("failed preview reports error and newer pending target can still finish",async h=>{
 let reject;h.renderFrame=()=>new Promise((_,r)=>reject=r);h.move(200);h.tick();h.renderFrame=undefined;h.move(300);h.tick();reject(Error("decode"));await settle(h);assert.equal(h.errors.length,1);assert.equal(h.api.hoverTime,2);
});
await hookTest("unmount removes global listeners and RAF and ignores late completion",async h=>{
 let finish;h.renderFrame=()=>new Promise(resolve=>finish=resolve);h.move(200);h.tick();h.move(300);h.close();assert.equal(h.frames.size,0);assert.equal(h.listeners.size,0);assert.equal(h.requests[0].signal.aborted,true);finish();await Promise.resolve();await Promise.resolve();assert.equal(h.ends.length,0);
});
console.log(`${count} timeline assistance component/data/hook checks passed.`);
