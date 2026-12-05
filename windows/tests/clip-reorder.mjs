// Run from windows/: node tests/clip-reorder.mjs
// Exercise the production hook with hook slots, pointer capture and RAF under
// deterministic control. No copied implementation of the reorder algorithm.
import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
globalThis.__clipReorderReact={
  useState(initial){const host=active,index=host.cursor++;if(!(index in host.slots))host.slots[index]=initial;return[host.slots[index],next=>host.slots[index]=typeof next==="function"?next(host.slots[index]):next];},
  useRef(initial){const host=active,index=host.cursor++;if(!(index in host.slots))host.slots[index]={current:initial};return host.slots[index];},
  useEffect(effect){const host=active,index=host.cursor++;if(!(index in host.slots)){host.slots[index]=true;host.effects.push(effect);}},
};
const compiled=await build({stdin:{contents:"export {default} from './src/useClipReorder'; export * from './src/clipReorderGeometry';",resolveDir:process.cwd()},bundle:true,format:"esm",platform:"node",write:false,plugins:[{name:"react-hook-slots",setup(builder){
  builder.onResolve({filter:/^react$/},()=>({path:"react",namespace:"mock"}));
  builder.onLoad({filter:/.*/,namespace:"mock"},()=>({contents:"export const {useState,useRef,useEffect}=globalThis.__clipReorderReact;"}));
}}]});
const {default:useClipReorder,clipDragIds,clipGroupInsertionIndex,reorderClipGroup}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const segment=(id,duration)=>({id,sourceStart:0,sourceDuration:duration,playbackRate:1});
function createHost({viewportWidth=1000,scrollLeft=0,selectedIds}={}){
  const host={slots:[],cursor:0,effects:[],cleanups:[],segments:[segment("a",2),segment("b",4),segment("c",2),segment("d",2)],pps:64,commits:[],trace:[],frames:new Map(),nextFrame:1,captures:new Set(),scrollLeft};
  host.selectedIds=selectedIds;
  const viewport={
    get scrollLeft(){return host.scrollLeft;},set scrollLeft(value){host.scrollLeft=Math.max(0,Math.min(1500,value));},
    getBoundingClientRect:()=>({left:100,right:100+viewportWidth,top:0,bottom:240}),
    querySelector:selector=>selector===".timeline-content"?{getBoundingClientRect:()=>({left:100-host.scrollLeft})}:selector===".video-track"?{getBoundingClientRect:()=>({top:40,bottom:140})}:null,
  };
  globalThis.requestAnimationFrame=fn=>{const id=host.nextFrame++;host.frames.set(id,fn);return id;};
  globalThis.cancelAnimationFrame=id=>host.frames.delete(id);
  host.render=()=>{active=host;host.cursor=0;host.api=useClipReorder(host.segments,host.pps,{current:viewport},()=>host.trace.push("pause"),(id,index)=>{host.trace.push("commit");host.commits.push({id,index});const remaining=host.segments.filter(s=>s.id!==id);remaining.splice(index,0,host.segments.find(s=>s.id===id));host.segments=remaining;},()=>{host.trace.push("begin");return()=>host.trace.push("finish");},host.selectedIds===undefined?undefined:{selectedIds:host.selectedIds,move:host.move,targets:host.targets,selectSingle:id=>{host.trace.push("select");host.selectedIds=[id];},commitGroup:(ids,index)=>{host.trace.push("commitGroup");host.commits.push({ids,index});host.segments=reorderClipGroup(host.segments,ids,index);}});for(const effect of host.effects.splice(0)){const cleanup=effect();if(cleanup)host.cleanups.push(cleanup);}return host.api;};
  host.element=id=>({
    getBoundingClientRect:()=>{const i=host.segments.findIndex(s=>s.id===id);return{left:100-host.scrollLeft+host.segments.slice(0,i).reduce((n,s)=>n+s.sourceDuration/s.playbackRate*host.pps,0),top:40,width:host.segments[i].sourceDuration/host.segments[i].playbackRate*host.pps};},
    setPointerCapture:pointerId=>host.captures.add(pointerId),hasPointerCapture:pointerId=>host.captures.has(pointerId),releasePointerCapture:pointerId=>host.captures.delete(pointerId),
  });
  host.event=(x,y,extra={})=>({clientX:x,clientY:y,button:0,pointerId:1,currentTarget:host.element("b"),target:{closest:()=>null},preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra});
  host.flushFrame=()=>{const pending=[...host.frames];host.frames.clear();for(const [,fn]of pending)fn(16);host.render();};
  host.destroy=()=>{for(const cleanup of host.cleanups)cleanup();};
  host.render();return host;
}
let count=0;
function check(name,fn){const hosts=[];try{fn(options=>{const host=createHost(options);hosts.push(host);return host;});count++;console.log(`PASS ${name}`);}finally{for(const host of hosts)host.destroy();}}

check("five-pixel threshold starts once; ordinary clicks never commit",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));assert.ok(h.captures.has(1));
  handler.onPointerMove(h.event(254,80));h.render();assert.equal(h.api.drag,null);assert.deepEqual(h.trace,[]);
  handler.onPointerUp(h.event(254,80));assert.deepEqual(h.commits,[]);assert.equal(h.api.consumeClick(),false);assert.equal(h.captures.size,0);
  const next=h.api.handlers("b");next.onPointerDown(h.event(250,80));next.onPointerMove(h.event(255,84));h.render();assert.ok(h.api.drag);assert.deepEqual(h.trace,["begin","pause"]);
  next.onPointerMove(h.event(254,84));assert.equal(h.trace.filter(x=>x==="begin").length,1);next.onPointerCancel(h.event(0,0));
});
check("drag exposes insertion and neighbor shifts before committing order",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));const move=h.event(550,80);handler.onPointerMove(move);h.render();
  assert.equal(move.prevented,true);assert.deepEqual(h.segments.map(s=>s.id),["a","b","c","d"]);assert.deepEqual(h.commits,[]);
  const drag=h.api.drag;assert.equal(drag.id,"b");assert.equal(drag.toIndex,2);assert.equal(drag.insertionTime,4);assert.deepEqual(drag.shifts,{a:0,c:-256,b:128,d:0});
  handler.onPointerUp(h.event(550,80));h.render();assert.deepEqual(h.commits,[{id:"b",index:2}]);assert.deepEqual(h.segments.map(s=>s.id),["a","c","b","d"]);assert.equal(h.api.drag,null);assert.equal(h.frames.size,0);assert.equal(h.captures.size,0);assert.deepEqual(h.trace,["begin","pause","finish","commit"]);
  handler.onLostPointerCapture(h.event(0,0));assert.equal(h.commits.length,1);
});
check("pointer cancellation, lost capture and leaving the track do not commit",make=>{
  for(const reason of ["cancel","lost","outside"]){const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,reason==="outside"?181:80));
    if(reason==="cancel")handler.onPointerCancel(h.event(0,0));else if(reason==="lost")handler.onLostPointerCapture(h.event(0,0));else handler.onPointerUp(h.event(550,reason === "outside" ? 181 : 80));
    h.render();assert.deepEqual(h.commits,[],reason);assert.equal(h.api.drag,null);assert.equal(h.frames.size,0);assert.equal(h.trace.filter(x=>x==="finish").length,1);
  }
});
check("only the click after an actual drag is suppressed, exactly once",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80));handler.onPointerUp(h.event(550,80));assert.equal(h.api.consumeClick(),true);assert.equal(h.api.consumeClick(),false);
  const again=h.api.handlers("b");again.onPointerDown(h.event(380,80));again.onPointerUp(h.event(380,80));assert.equal(h.api.consumeClick(),false);
});
check("edge scrolling advances on RAF, updates drop geometry, then stops on release",make=>{
  const h=make({viewportWidth:500}),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(595,80));h.render();assert.equal(h.scrollLeft,12);const initial=h.api.drag;assert.ok(initial);
  h.flushFrame();assert.equal(h.scrollLeft,24);assert.equal(h.frames.size,1);h.flushFrame();assert.equal(h.scrollLeft,36);
  handler.onPointerMove(h.event(105,80));h.flushFrame();assert.equal(h.scrollLeft,24);assert.equal(h.api.drag.toIndex,1);
  handler.onPointerCancel(h.event(0,0));const stopped=h.scrollLeft;h.flushFrame();assert.equal(h.scrollLeft,stopped);assert.equal(h.frames.size,0);
});
check("Alt-arrow commits bounded neighboring positions and ignores other keys",make=>{
  const h=make();let event=h.event(0,0,{altKey:true,key:"ArrowRight"});h.api.handlers("b").onKeyDown(event);assert.equal(event.prevented,true);assert.equal(event.stopped,true);assert.deepEqual(h.segments.map(s=>s.id),["a","c","b","d"]);
  h.render();event=h.event(0,0,{altKey:true,key:"ArrowLeft"});h.api.handlers("b").onKeyDown(event);assert.deepEqual(h.segments.map(s=>s.id),["a","b","c","d"]);
  h.render();h.api.handlers("a").onKeyDown(h.event(0,0,{altKey:true,key:"ArrowLeft"}));h.api.handlers("d").onKeyDown(h.event(0,0,{altKey:true,key:"ArrowRight"}));assert.deepEqual(h.commits.slice(-2),[{id:"a",index:0},{id:"d",index:3}]);
  const count=h.commits.length;h.api.handlers("b").onKeyDown(h.event(0,0,{altKey:false,key:"ArrowRight"}));h.api.handlers("b").onKeyDown(h.event(0,0,{altKey:true,key:"Enter"}));assert.equal(h.commits.length,count);
});
check("right buttons, trim handles and other pointer moves cannot start reorder",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80,{button:2}));handler.onPointerMove(h.event(550,80));assert.deepEqual(h.trace,[]);assert.equal(h.captures.size,0);
  handler.onPointerDown(h.event(250,80,{target:{closest:()=>({})}}));handler.onPointerMove(h.event(550,80));assert.deepEqual(h.trace,[]);
  handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80,{pointerId:2}));h.render();assert.equal(h.api.drag,null);handler.onPointerCancel(h.event(0,0));
});
check("other pointer endings cannot finish the active pointer's drag",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80));
  for(const name of ["onPointerUp","onPointerCancel","onLostPointerCapture"]){handler[name](h.event(550,80,{pointerId:2}));h.render();assert.deepEqual(h.commits,[],name);assert.ok(h.api.drag,name);assert.ok(h.captures.has(1),name);}
  handler.onPointerUp(h.event(550,80));assert.equal(h.commits.length,1);
});
check("a second pointer down cannot replace or leak the active drag transaction",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80));
  handler.onPointerDown(h.event(560,80,{pointerId:2}));handler.onPointerMove(h.event(650,80,{pointerId:2}));h.render();
  assert.equal(h.trace.filter(x=>x==="begin").length,1);assert.equal(h.captures.has(2),false);
  handler.onPointerUp(h.event(550,80));assert.equal(h.trace.filter(x=>x==="finish").length,1);assert.equal(h.commits.length,1);
});
check("unmount releases the drag transaction and cancels pending animation",make=>{
  const h=make(),handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80));assert.equal(h.frames.size,1);h.destroy();h.cleanups=[];assert.equal(h.frames.size,0);assert.equal(h.trace.filter(x=>x==="finish").length,1);assert.deepEqual(h.commits,[]);
});
check("noncontiguous group preserves timeline order, exposes every origin, and commits once",make=>{
  const h=make({selectedIds:["d","b"]}),handler=h.api.handlers("b");
  handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(40,80));h.render();
  assert.deepEqual(h.api.drag.ids,["b","d"]);assert.equal(h.api.drag.ids.length,2);
  assert.equal(h.api.drag.toIndex,0);assert.equal(h.api.drag.insertionTime,0);
  assert.deepEqual(h.api.drag.shifts,{b:-128,d:-256,a:384,c:128});
  assert.deepEqual(h.selectedIds,["d","b"]);assert.equal(h.trace.includes("select"),false);
  handler.onPointerUp(h.event(40,80));assert.deepEqual(h.commits,[{ids:["b","d"],index:0}]);
  assert.deepEqual(h.segments.map(s=>s.id),["b","d","a","c"]);
  assert.equal(h.trace.filter(x=>x==="finish").length,1);
});
check("dragging unselected clip selects only that clip after threshold, never on plain click",make=>{
  const h=make({selectedIds:["a","d"]});let handler=h.api.handlers("b");
  handler.onPointerDown(h.event(250,80));handler.onPointerUp(h.event(250,80));assert.deepEqual(h.selectedIds,["a","d"]);
  handler=h.api.handlers("b");handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(550,80));h.render();
  assert.deepEqual(h.selectedIds,["b"]);assert.deepEqual(h.api.drag.ids,["b"]);
  handler.onPointerUp(h.event(550,80));assert.deepEqual(h.commits,[{ids:["b"],index:2}]);
});
check("group drag freezes selection until release and cancellation commits nothing",make=>{
  const h=make({selectedIds:["b","d"]}),handler=h.api.handlers("b");
  handler.onPointerDown(h.event(250,80));h.selectedIds=["a"];h.render();handler.onPointerMove(h.event(650,80));h.render();
  assert.deepEqual(h.api.drag.ids,["b","d"]);assert.equal(h.trace.includes("select"),false);handler.onPointerCancel(h.event(650,80));assert.deepEqual(h.commits,[]);
});
check("concurrent removal or retiming invalidates the pending reorder",make=>{
  for(const change of [h=>h.segments.pop(),h=>h.segments[0].playbackRate=2]) {
    const h=make({selectedIds:["b","d"]}),handler=h.api.handlers("b");
    handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(650,80));change(h);h.render();
    handler.onPointerUp(h.event(650,80));assert.deepEqual(h.commits,[]);assert.equal(h.captures.size,0);
  }
});
check("Alt-arrow moves the selected block with one group commit",make=>{
  const h=make({selectedIds:["c","b"]});h.api.handlers("c").onKeyDown(h.event(0,0,{altKey:true,key:"ArrowRight"}));
  assert.deepEqual(h.commits,[{ids:["b","c"],index:2}]);assert.deepEqual(h.segments.map(s=>s.id),["a","d","b","c"]);
  h.render();h.api.handlers("b").onKeyDown(h.event(0,0,{altKey:true,key:"ArrowLeft"}));
  assert.deepEqual(h.segments.map(s=>s.id),["a","b","c","d"]);
});
check("group geometry uses original clip centers including variable playback rates",()=>{
  const clips=[segment("a",4),{...segment("b",8),playbackRate:2},segment("c",2),segment("d",6)];
  assert.deepEqual(clipDragIds(clips,["d","b","b","missing"],"d"),["b","d"]);
  assert.deepEqual(clipDragIds(clips,["b","d"],"a"),["a"]);
  assert.equal(clipGroupInsertionIndex(clips,["b","d"],1.9),0);
  assert.equal(clipGroupInsertionIndex(clips,["b","d"],2),1);
  assert.equal(clipGroupInsertionIndex(clips,["b","d"],9),2);
  assert.deepEqual(reorderClipGroup(clips,["d","b"],2).map(s=>s.id),["a","c","b","d"]);
  assert.deepEqual(clips.map(s=>s.id),["a","b","c","d"]);
  assert.throws(()=>reorderClipGroup(clips,["b","b"],0));assert.throws(()=>reorderClipGroup(clips,["gone"],0));
  assert.throws(()=>reorderClipGroup(clips,["b"],4));assert.throws(()=>clipGroupInsertionIndex(clips,["b"],NaN));
});
check("all selected clips remain stable and group edge scrolling is cancelled on release",make=>{
  const h=make({selectedIds:["d","b","a","c"],viewportWidth:500}),handler=h.api.handlers("b");
  handler.onPointerDown(h.event(250,80));handler.onPointerMove(h.event(595,80));h.flushFrame();
  assert.equal(h.scrollLeft,24);assert.equal(h.api.drag.toIndex,0);assert.deepEqual(h.api.drag.shifts,{a:0,b:0,c:0,d:0});
  handler.onPointerUp(h.event(595,80));assert.equal(h.frames.size,0);assert.equal(h.commits.length,1);
  assert.deepEqual(h.segments.map(s=>s.id),["a","b","c","d"]);
});
check("free drag previews and commits the same output time, leaving the original slot empty",make=>{
  const h=make({selectedIds:["b"]});
  h.move=(ids,at)=>h.commits.push({ids,at});
  const handler=h.render().handlers("b");
  handler.onPointerDown(h.event(250,80));
  handler.onPointerMove(h.event(890,80));
  h.render();
  assert.equal(h.api.drag.insertionTime,12);
  assert.deepEqual(h.api.drag.shifts,{a:0,b:640,c:0,d:0});
  handler.onPointerUp(h.event(890,80));
  assert.deepEqual(h.commits,[{ids:["b"],at:12}]);
});
check("free drag follows horizontal pixels, ignores vertical drift and uses the release position",make=>{
  const h=make({selectedIds:["d"]});
  h.move=(ids,at)=>h.commits.push({ids,at});
  const handler=h.render().handlers("d"), currentTarget=h.element("d");
  const event=(x,y)=>h.event(x,y,{currentTarget});
  handler.onPointerDown(event(640,80));
  handler.onPointerMove(event(640,220));h.render();
  assert.equal(h.api.drag,null);
  for(const dx of [2,17,63,9]){
    handler.onPointerMove(event(640+dx,220));h.render();
    assert.equal(h.api.drag.shifts.d,dx);
  }
  handler.onPointerUp(event(672,220));
  assert.deepEqual(h.commits,[{ids:["d"],at:8.5}]);
});
check("snap near viewport edge without scrolling and commit the preview",make=>{
  const h=make({selectedIds:["d"],viewportWidth:670});
  h.move=(ids,at)=>h.commits.push({ids,at});
  h.targets=()=>({playhead:0,pps:64,tick:1,points:[12]});
  const handler=h.render().handlers("d"),currentTarget=h.element("d");
  const event=x=>h.event(x,80,{currentTarget});
  handler.onPointerDown(event(640));
  handler.onPointerMove(event(764));h.render();
  assert.equal(h.api.drag.guide,12);
  assert.equal(h.api.drag.insertionTime,10);
  assert.equal(h.frames.size,0);
  assert.equal(h.scrollLeft,0);
  handler.onPointerUp(event(764));
  assert.deepEqual(h.commits,[{ids:["d"],at:10}]);
});
console.log(`${count} production clip reorder checks passed.`);


