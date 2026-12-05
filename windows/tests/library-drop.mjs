import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
globalThis.__libraryDropReact = {
  useState(initial) { const h=active,i=h.cursor++; if(!(i in h.slots))h.slots[i]=initial; return [h.slots[i],v=>h.slots[i]=typeof v==="function"?v(h.slots[i]):v]; },
  useRef(initial) { const h=active,i=h.cursor++; return h.slots[i]??=( {current:initial} ); },
  useEffect(effect) { const h=active,i=h.cursor++; if(!(i in h.slots)){h.slots[i]=true;h.effects.push(effect);} },
};
const bundle=await build({entryPoints:["src/useLibraryDrop.ts"],bundle:true,format:"esm",platform:"node",write:false,plugins:[{name:"hooks",setup(b){b.onResolve({filter:/^react$/},()=>({path:"react",namespace:"test"}));b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:"export const {useState,useRef,useEffect}=globalThis.__libraryDropReact;"}));}}]});
const {default:useLibraryDrop,libraryInsertion,LIBRARY_DRAG_TYPE}=await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const seg=(id,duration,rate=1)=>({id,sourceDuration:duration,playbackRate:rate});
function host(){
  const h={slots:[],cursor:0,effects:[],cleanups:[],listeners:new Map(),frames:new Map(),captures:new Set(),dragged:0,n:0,segments:[seg("a",4,2),seg("b",6)],pps:64,busy:false,commits:[],errors:[]};
  const el={scrollLeft:0,scrollWidth:1500,clientWidth:500,getBoundingClientRect:()=>({left:100,right:600,top:200,bottom:400,width:500,height:200}),contains:x=>x===el};h.el=el;
  h.viewportRef={current:el};h.previewRef={current:null};
  const preview={getBoundingClientRect:()=>({left:100,right:600,top:0,bottom:180,width:500,height:180}),contains:x=>x===preview};h.preview=preview;
  h.card={setPointerCapture:id=>h.captures.add(id),hasPointerCapture:id=>h.captures.has(id),releasePointerCapture:id=>h.captures.delete(id)};
  globalThis.window={addEventListener:(name,fn)=>h.listeners.set(name,fn),removeEventListener:name=>h.listeners.delete(name)};
  globalThis.requestAnimationFrame=fn=>{const id=++h.n;h.frames.set(id,fn);return id;};globalThis.cancelAnimationFrame=id=>h.frames.delete(id);
  h.render=()=>{active=h;h.cursor=0;h.api=useLibraryDrop(h.segments,h.pps,h.viewportRef,h.busy,async(id,before)=>{h.commits.push({id,before});if(h.fail)throw Error("missing asset");},e=>h.errors.push(String(e)),h.previewRef);for(const fx of h.effects.splice(0)){const cleanup=fx();if(cleanup)h.cleanups.push(cleanup);}return h.api;};
  h.event=(x=100,types=[LIBRARY_DRAG_TYPE],id="asset")=>({clientX:x,currentTarget:el,relatedTarget:null,dataTransfer:{types,getData:t=>t===LIBRARY_DRAG_TYPE?id:"",dropEffect:"none"},preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}});
  h.pointer=(x=20,y=60,extra={})=>({clientX:x,clientY:y,pointerId:1,button:0,currentTarget:h.card,preventDefault(){this.prevented=true;},...extra});
  h.emit=(name,event)=>{h.listeners.get(name)?.(event);h.render();};
  h.start=(id="asset",event=h.pointer())=>h.api.startPointerDrag(id,event,()=>h.dragged++);
  h.tick=()=>{const jobs=[...h.frames.values()];h.frames.clear();jobs.forEach(fn=>fn());h.render();};h.close=()=>h.cleanups.forEach(fn=>fn());h.render();return h;
}
let n=0;
async function check(name,fn){const h=host();try{await fn(h);console.log(`PASS ${name}`);n++;}finally{h.close();}}
await check("insertion respects playback rate, clip centers, head, tail and empty timeline",()=>{
  const clips=[seg("a",4,2),seg("b",6)];assert.deepEqual(libraryInsertion(clips,-2),{beforeSegmentId:"a",time:0});assert.deepEqual(libraryInsertion(clips,1),{beforeSegmentId:"b",time:2});assert.deepEqual(libraryInsertion(clips,5),{beforeSegmentId:undefined,time:8});assert.deepEqual(libraryInsertion([],0),{beforeSegmentId:undefined,time:0});assert.throws(()=>libraryInsertion(clips,NaN));
});
await check("hover shows insertion without committing; dropping sends item and stable anchor",h=>{
  h.el.scrollLeft=64;const e=h.event(180);h.api.handlers.onDragOver(e);h.render();assert.equal(e.prevented,true);assert.equal(e.dataTransfer.dropEffect,"copy");assert.deepEqual(h.api.indicator,{beforeSegmentId:"b",time:2});assert.equal(h.commits.length,0);h.api.handlers.onDrop(e);h.render();assert.deepEqual(h.commits,[{id:"asset",before:"b"}]);assert.equal(h.api.indicator,null);assert.equal(h.frames.size,0);
});
await check("foreign files and plain text cannot insert library assets",h=>{
  for(const types of [["Files"],["text/plain"],[]]){const e=h.event(150,types);h.api.handlers.onDragOver(e);h.api.handlers.onDrop(e);assert.equal(e.prevented,undefined);}assert.equal(h.commits.length,0);
});
await check("busy latest state rejects an old handler and empty payload is ignored",h=>{
  const stale=h.api.handlers;h.busy=true;h.render();stale.onDrop(h.event());assert.equal(h.commits.length,0);h.busy=false;h.render();h.api.handlers.onDrop(h.event(180,[LIBRARY_DRAG_TYPE],""));assert.equal(h.commits.length,0);
});
await check("crossing children retains insertion, leaving viewport cancels",h=>{
  h.api.handlers.onDragOver(h.event(180));h.render();h.api.handlers.onDragLeave({...h.event(),relatedTarget:h.el});h.render();assert.ok(h.api.indicator);h.api.handlers.onDragLeave(h.event());h.render();assert.equal(h.api.indicator,null);assert.equal(h.frames.size,0);
});
await check("edge autoscroll updates geometry and global cancellation stops RAF",h=>{
  h.api.handlers.onDragOver(h.event(595));h.tick();assert.ok(h.el.scrollLeft>0);assert.equal(h.frames.size,1);h.listeners.get("dragend")();h.render();assert.equal(h.frames.size,0);assert.equal(h.api.indicator,null);assert.equal(h.commits.length,0);
});
await check("drop uses current segments and failures reach the error handler",async h=>{
  const handlers=h.api.handlers;h.segments=[seg("new",20)];h.fail=true;h.render();handlers.onDrop(h.event(300));await Promise.resolve();await Promise.resolve();assert.deepEqual(h.commits,[{id:"asset",before:"new"}]);assert.match(h.errors[0],/missing asset/);
});
await check("unmount removes listeners and active scrolling",h=>{h.api.handlers.onDragOver(h.event(595));h.close();assert.equal(h.listeners.size,0);assert.equal(h.frames.size,0);});
await check("pointer capture starts immediately but a sub-threshold gesture remains an ordinary click",h=>{
  h.start();assert.ok(h.captures.has(1));assert.ok(h.listeners.has("pointermove"));assert.ok(h.listeners.has("pointerup"));
  const move=h.pointer(24,60);h.emit("pointermove",move);assert.equal(h.dragged,0);assert.equal(move.prevented,undefined);assert.equal(h.api.ghost,null);assert.equal(h.api.indicator,null);
  h.emit("pointerup",h.pointer(24,60));assert.equal(h.commits.length,0);assert.equal(h.captures.size,0);assert.equal(h.listeners.size,2);assert.equal(h.frames.size,0);
});
await check("five-pixel movement starts one ghost and invokes card click suppression once",h=>{
  h.start();const move=h.pointer(23,64);h.emit("pointermove",move);assert.equal(h.dragged,1);assert.equal(move.prevented,true);assert.deepEqual(h.api.ghost,{id:"asset",x:35,y:76});assert.equal(h.api.indicator,null);
  h.emit("pointermove",h.pointer(180,300));assert.equal(h.dragged,1);assert.deepEqual(h.api.ghost,{id:"asset",x:192,y:312});assert.deepEqual(h.api.indicator,{beforeSegmentId:"b",time:2});assert.equal(h.commits.length,0);
  h.emit("pointerup",h.pointer(180,300));assert.deepEqual(h.commits,[{id:"asset",before:"b"}]);assert.equal(h.api.ghost,null);assert.equal(h.api.indicator,null);assert.equal(h.captures.size,0);assert.equal(h.listeners.size,2);assert.equal(h.frames.size,0);
});
await check("pointer release uses final position and latest segment data rather than stale hover",h=>{
  h.start();h.emit("pointermove",h.pointer(180,300));assert.equal(h.api.indicator.beforeSegmentId,"b");
  h.segments=[seg("replacement",20)];h.render();h.emit("pointerup",h.pointer(120,300));assert.deepEqual(h.commits,[{id:"asset",before:"replacement"}]);
});
await check("pointer drop starts empty timelines at zero and leaves space beyond the last clip",h=>{
  h.segments=[];h.render();h.start();h.emit("pointermove",h.pointer(200,300));assert.deepEqual(h.api.indicator,{beforeSegmentId:undefined,time:0});h.emit("pointerup",h.pointer(200,300));assert.deepEqual(h.commits,[{id:"asset",before:undefined}]);
  h.segments=[seg("short",1)];h.render();h.start("second");h.emit("pointermove",h.pointer(450,300));assert.deepEqual(h.api.indicator,{beforeSegmentId:undefined,time:350/64});h.emit("pointerup",h.pointer(450,300));assert.deepEqual(h.commits[1],{id:"second",before:undefined});
});
await check("outside release, cancellation, lost capture and window blur never commit",h=>{
  for(const type of ["outside","pointercancel","lostpointercapture","blur"]){
    h.start();h.emit("pointermove",h.pointer(200,300));assert.ok(h.api.indicator);
    if(type==="outside")h.emit("pointerup",h.pointer(200,450));else h.emit(type,h.pointer(200,300));
    assert.equal(h.commits.length,0,type);assert.equal(h.api.indicator,null);assert.equal(h.api.ghost,null);assert.equal(h.captures.size,0);assert.equal(h.listeners.size,2);assert.equal(h.frames.size,0);
  }
});
await check("leaving the viewport hides insertion and stops scrolling while preserving the active ghost",h=>{
  h.start();h.emit("pointermove",h.pointer(595,300));h.tick();assert.ok(h.el.scrollLeft>0);
  h.emit("pointermove",h.pointer(610,300));assert.equal(h.api.indicator,null);assert.ok(h.api.ghost);const before=h.el.scrollLeft;h.tick();assert.equal(h.el.scrollLeft,before);
  h.emit("pointermove",h.pointer(595,450));h.tick();assert.equal(h.el.scrollLeft,before);
  h.emit("pointermove",h.pointer(595,300));h.tick();assert.ok(h.el.scrollLeft>before);h.emit("pointerup",h.pointer(595,300));assert.equal(h.commits.length,1);assert.equal(h.frames.size,0);
});
await check("pointer edge scrolling updates insertion geometry without more pointer movement",h=>{
  h.segments=[seg("long",20),seg("last",2)];h.render();h.start();h.emit("pointermove",h.pointer(595,300));assert.equal(h.api.indicator.beforeSegmentId,"long");
  for(let frame=0;frame<12;frame++)h.tick();assert.ok(h.el.scrollLeft>140);assert.equal(h.api.indicator.beforeSegmentId,"last");assert.equal(h.frames.size,1);
  h.emit("pointermove",h.pointer(105,300));const before=h.el.scrollLeft;h.tick();assert.ok(h.el.scrollLeft<before);h.emit("pointercancel",h.pointer(105,300));assert.equal(h.frames.size,0);
});
await check("current busy state cancels active pointer work and rejects stale starters",h=>{
  const stale=h.api.startPointerDrag;h.busy=true;h.render();stale("blocked",h.pointer(),()=>h.dragged++);assert.equal(h.captures.size,0);assert.equal(h.listeners.size,2);
  h.busy=false;h.render();h.start();h.emit("pointermove",h.pointer(200,300));h.busy=true;h.render();h.tick();assert.equal(h.api.ghost,null);assert.equal(h.captures.size,0);assert.equal(h.listeners.size,2);
  h.busy=false;h.render();h.start();h.emit("pointermove",h.pointer(200,300));h.busy=true;h.render();h.emit("pointerup",h.pointer(200,300));assert.equal(h.commits.length,0);
});
await check("other pointers and a second pointer down cannot replace or release the active drag",h=>{
  h.start();h.start("other",h.pointer(20,60,{pointerId:2}));assert.equal(h.captures.has(2),false);
  h.emit("pointermove",h.pointer(200,300,{pointerId:2}));assert.equal(h.dragged,0);
  h.emit("pointermove",h.pointer(200,300));for(const type of ["pointerup","pointercancel","lostpointercapture"]){h.emit(type,h.pointer(200,300,{pointerId:2}));assert.ok(h.api.ghost);assert.ok(h.captures.has(1));}
  h.emit("pointerup",h.pointer(200,300));assert.deepEqual(h.commits,[{id:"asset",before:"b"}]);
});
await check("right-button pointer starts are ignored and pointer failures reach onError",async h=>{
  h.start("asset",h.pointer(20,60,{button:2}));assert.equal(h.captures.size,0);h.fail=true;h.start();h.emit("pointermove",h.pointer(200,300));h.emit("pointerup",h.pointer(200,300));await Promise.resolve();await Promise.resolve();assert.match(h.errors[0],/missing asset/);assert.equal(h.listeners.size,2);
});
await check("unmount cancels pointer capture, listeners and RAF without submitting",h=>{
  h.start();h.emit("pointermove",h.pointer(595,300));const staleUp=h.listeners.get("pointerup");h.close();assert.equal(h.listeners.size,0);assert.equal(h.frames.size,0);assert.equal(h.captures.size,0);staleUp(h.pointer(595,300));assert.equal(h.commits.length,0);
});
await check("pointer preview hover appends at release and never scrolls timeline",h=>{
  h.previewRef.current=h.preview;h.render();h.start();h.emit("pointermove",h.pointer(595,100));
  assert.equal(h.api.previewActive,true);assert.equal(h.api.indicator,null);h.tick();assert.equal(h.el.scrollLeft,0);
  h.emit("pointerup",h.pointer(595,100));assert.deepEqual(h.commits,[{id:"asset",before:undefined}]);assert.equal(h.api.previewActive,false);
});
await check("pointer can switch between timeline insertion and preview append",h=>{
  h.previewRef.current=h.preview;h.render();h.start();h.emit("pointermove",h.pointer(180,300));assert.equal(h.api.indicator.beforeSegmentId,"b");
  h.emit("pointermove",h.pointer(180,100));assert.equal(h.api.previewActive,true);assert.equal(h.api.indicator,null);
  h.emit("pointermove",h.pointer(120,300));assert.equal(h.api.previewActive,false);assert.equal(h.api.indicator.beforeSegmentId,"a");
  h.emit("pointerup",h.pointer(120,100));assert.deepEqual(h.commits,[{id:"asset",before:undefined}]);
});
await check("preview accepts empty timelines even with no timeline element",h=>{
  h.segments=[];h.viewportRef.current=null;h.previewRef.current=h.preview;h.render();h.start();h.emit("pointermove",h.pointer(200,100));h.tick();
  assert.equal(h.api.previewActive,true);assert.ok(h.api.ghost);h.emit("pointerup",h.pointer(200,100));assert.deepEqual(h.commits,[{id:"asset",before:undefined}]);
});
await check("HTML5 preview hover cancels timeline scroll and dropping appends",h=>{
  h.previewRef.current=h.preview;h.render();h.api.handlers.onDragOver(h.event(595));assert.ok(h.frames.size);
  const e={...h.event(200),clientY:100,currentTarget:h.preview};h.api.previewHandlers.onDragOver(e);h.render();assert.equal(h.frames.size,0);assert.equal(h.api.previewActive,true);assert.equal(e.dataTransfer.dropEffect,"copy");
  h.api.previewHandlers.onDragLeave({...e,relatedTarget:h.preview});h.render();assert.equal(h.api.previewActive,true);
  h.api.previewHandlers.onDrop(e);h.render();assert.deepEqual(h.commits,[{id:"asset",before:undefined}]);assert.equal(h.api.previewActive,false);assert.equal(e.stopped,true);
});
await check("preview rejects foreign, busy, outside and removed destinations",h=>{
  h.previewRef.current=h.preview;h.render();const stale=h.api.previewHandlers;
  for(const e of [{...h.event(200,["Files"]),clientY:100},{...h.event(200),clientY:500}]){stale.onDrop(e);assert.equal(e.prevented,undefined);}
  h.busy=true;h.render();stale.onDrop({...h.event(200),clientY:100});h.busy=false;h.previewRef.current=null;h.render();stale.onDrop({...h.event(200),clientY:100});assert.equal(h.commits.length,0);
});
await check("preview cancellation clears hover without committing",h=>{
  h.previewRef.current=h.preview;h.render();h.start();h.emit("pointermove",h.pointer(200,100));h.emit("pointercancel",h.pointer(200,100));assert.equal(h.api.previewActive,false);assert.equal(h.commits.length,0);
  const e={...h.event(200),clientY:100,currentTarget:h.preview};h.api.previewHandlers.onDragOver(e);h.render();assert.equal(h.api.previewActive,true);h.api.previewHandlers.onDragLeave(e);h.render();assert.equal(h.api.previewActive,false);
});
console.log(`${n} library drop interaction checks passed.`);
