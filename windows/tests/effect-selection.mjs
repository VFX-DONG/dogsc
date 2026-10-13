// Run from windows/: node tests/effect-selection.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
globalThis.__effectSelectionJsx = (type, props) => ({type, props:props || {}});
const {outputFiles} = await build({
  stdin:{contents:"export * from './src/effectSelection';export * from './src/TimelineEffectTracks';export {newProject} from './src/model';",resolveDir:process.cwd(),loader:"tsx"},
  bundle:true,platform:"node",format:"esm",write:false,
  plugins:[{name:"effect-selection-adapters",setup(builder){
    builder.onResolve({filter:/^(react\/jsx-runtime|lucide-react)$/},args=>({path:args.path,namespace:"adapter"}));
    builder.onLoad({filter:/.*/,namespace:"adapter"},args=>({contents:args.path==="react/jsx-runtime"
      ? "export const jsx=globalThis.__effectSelectionJsx; export const jsxs=jsx; export const Fragment='fragment';"
      : ["Camera","ChevronDown","ChevronRight","Expand","Eye","EyeOff","Image","Music","Plus","Scan","Type","Volume2","VolumeX","ZoomIn"].map(name=>`export const ${name}=()=>null;`).join("\n")}));
  }}],
});
const {effectSelectionOrder:orderFor, selectTimelineEffects:select, moveSelectedEffects:move,deleteSelectedEffects:remove,newProject,buildEffectTracks,EffectTrackRows}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
let count=0;
function test(name,fn){fn();count++;console.log(`PASS ${name}`);}
const ref=(kind,id)=>({kind,id});
const z1=ref("zooms","z1"),z2=ref("zooms","z2"),s1=ref("screenMotions","s1"),c1=ref("cameraMotions","c1"),t1=ref("stickers","t1"),r1=ref("redactions","r1");
function fixture(){
  const p=newProject("effects","source.mp4",20,1920,1080);
  p.zooms=[{id:"z2",start:8,duration:2,transition:.5,scale:2},{id:"z1",start:2,duration:2,transition:.3,scale:1.5}];
  p.screenMotions=[{id:"s1",start:3,duration:3,transition:.4,returnDuration:.8}];
  p.cameraMotions=[{id:"c1",start:4,duration:2}];
  p.stickers=[{id:"t1",start:5,duration:2,layer:7}];
  p.redactions=[{id:"r1",start:6,duration:2}];
  return p;
}
const order=orderFor(fixture());
test("track order precedes time across tracks and chronological order sorts within track",()=>{
  assert.deepEqual(order,[z1,z2,s1,c1,t1,r1]);assert.deepEqual(orderFor(null),[]);
  const p=fixture(), before=structuredClone(p);orderFor(p);assert.deepEqual(p,before);
});
test("equal-start effects retain stable authored order",()=>{
  const p=fixture();p.zooms[0].start=2;assert.deepEqual(orderFor(p).slice(0,2),[z2,z1]);
});
test("ordinary selection replaces group and sets anchor",()=>assert.deepEqual(select(order,[z1,c1],z1,t1,false,false),{effects:[t1],anchor:t1}));
test("Ctrl adds across tracks in display order and removes a selected member",()=>{
  assert.deepEqual(select(order,[r1],r1,z1,true,false),{effects:[z1,r1],anchor:z1});
  assert.deepEqual(select(order,[z1,r1],z1,z1,true,false).effects,[r1]);
  assert.deepEqual(select(order,[z1],z1,z1,true,false).effects,[]);
});
test("Shift spans across tracks in both directions and keeps anchor",()=>{
  assert.deepEqual(select(order,[z2],z2,t1,false,true),{effects:[z2,s1,c1,t1],anchor:z2});
  assert.deepEqual(select(order,[t1],t1,z2,false,true),{effects:[z2,s1,c1,t1],anchor:t1});
});
test("Ctrl Shift unions a range with existing noncontiguous selection",()=>assert.deepEqual(select(order,[z1,r1],r1,c1,true,true).effects,[z1,c1,t1,r1]));
test("stale refs are pruned and missing anchor falls back to direct selection",()=>{
  const stale=ref("zooms","gone");
  assert.deepEqual(select(order,[z1,stale],stale,stale,false,false),{effects:[z1],anchor:null});
  assert.deepEqual(select(order,[z1],stale,c1,false,true),{effects:[c1],anchor:c1});
});
test("same IDs in different kinds remain distinct",()=>{
  const refs=[ref("zooms","same"),ref("stickers","same")];
  assert.deepEqual(select(refs,[refs[0]],refs[0],refs[1],true,false).effects,refs);
});
test("group move changes only starts and retains all transitions and spacing",()=>{
  const p=fixture(),before=structuredClone(p);assert.equal(move(p,[z1,s1,c1,t1,r1],1.25,20),1.25);
  for(const member of [z1,s1,c1,t1,r1]){
    const old=before[member.kind].find(e=>e.id===member.id),now=p[member.kind].find(e=>e.id===member.id);
    assert.deepEqual(now,{...old,start:old.start+1.25});
  }
  assert.deepEqual(p.zooms[0],before.zooms[0]);assert.deepEqual(p.segments,before.segments);
});
test("left clamp moves every selected effect by same delta",()=>{
  const p=fixture();assert.equal(move(p,[z1,s1,r1],-100,20),-2);
  assert.equal(p.zooms[1].start,0);assert.equal(p.screenMotions[0].start,1);assert.equal(p.redactions[0].start,4);
});
test("right clamp uses latest end across tracks without shortening effects",()=>{
  const p=fixture();assert.equal(move(p,[z1,s1,r1],100,12),4);
  assert.equal(p.zooms[1].start,6);assert.equal(p.screenMotions[0].start,7);assert.equal(p.redactions[0].start,10);
  assert.equal(p.redactions[0].duration,2);
});
test("drag frames derive from baseline and never accumulate movement",()=>{
  const baseline=fixture();const one=structuredClone(baseline),two=structuredClone(baseline);
  move(one,[z1,s1],1,20);move(two,[z1,s1],2,20);
  assert.equal(one.zooms[1].start,3);assert.equal(two.zooms[1].start,4);assert.equal(baseline.zooms[1].start,2);
});
test("empty, stale and duplicated selection cannot move an item twice",()=>{
  const p=fixture(),before=structuredClone(p);assert.equal(move(p,[],1,20),0);assert.equal(move(p,[ref("zooms","gone")],1,20),0);assert.deepEqual(p,before);
  move(p,[z1,z1],1,20);assert.equal(p.zooms[1].start,3);
});
test("nonfinite requests and impossible group bounds reject transactionally",()=>{
  for(const [delta,duration] of [[NaN,20],[Infinity,20],[1,NaN],[1,-1],[1,4]]){
    const p=fixture(),before=structuredClone(p);assert.throws(()=>move(p,[z1,r1],delta,duration));assert.deepEqual(p,before);
  }
});
test("malformed member rejects before any member changes",()=>{
  const p=fixture();p.redactions[0].duration=NaN;const before=structuredClone(p);
  assert.throws(()=>move(p,[z1,r1],1,20));assert.deepEqual(p,before);
});
test("batch delete spans kinds and preserves unselected edits and project duration",()=>{
  const p=fixture(),before=structuredClone(p);assert.equal(remove(p,[z1,s1,c1,t1,r1,r1]),5);
  assert.deepEqual(p.zooms,[before.zooms[0]]);for(const kind of ["screenMotions","cameraMotions","stickers","redactions"])assert.deepEqual(p[kind],[]);
  assert.equal(p.duration,20);assert.deepEqual(p.segments,before.segments);assert.equal(remove(p,[z1]),0);
});
test("delete scopes identical IDs to their kind and tolerates legacy missing tracks",()=>{
  const p=newProject("legacy","a.mp4",2,320,180);p.zooms=[{id:"same",start:0,duration:1}];p.stickers=[{id:"same",start:0,duration:1}];
  assert.equal(remove(p,[ref("zooms","same"),s1]),1);assert.equal(p.stickers.length,1);
});
function buttons(node){if(Array.isArray(node))return node.flatMap(buttons);if(!node||typeof node!=="object")return[];return [...(node.type==="button"&&node.props["aria-pressed"]!==undefined?[node]:[]),...buttons(node.props?.children)];}
function rows(extra={}){return buttons(EffectTrackRows({tracks:buildEffectTracks(fixture(),{}),duration:20,selectedZoom:"z2",selectedEffect:"s1",onSelect(){},onDrag(){},onSeek(){},...extra}));}
test("component group selection overrides legacy single selection and exposes aria state",()=>{
  const result=rows({selectedEffects:[z1,c1]});
  assert.deepEqual(result.map(b=>b.props["aria-pressed"]),[true,false,false,true,false,false]);
  assert.equal(result.filter(b=>b.props.className.includes("selected")).length,2);
  assert.ok(rows({selectedEffects:[]}).every(b=>b.props["aria-pressed"]===false));
});
test("component keeps legacy selection when group prop is omitted",()=>assert.deepEqual(rows().map(b=>b.props["aria-pressed"]),[false,true,true,false,false,false]));
test("click forwards modifier event and drag preserves original callbacks",()=>{
  const selected=[],dragged=[];const [button]=rows({onSelect:(...args)=>selected.push(args),onDrag:(...args)=>dragged.push(args)});
  const click={ctrlKey:true,shiftKey:true,stopPropagation(){this.stopped=true;}};
  button.props.onClick(click);assert.equal(click.stopped,true);assert.equal(selected[0][0],"zooms");assert.equal(selected[0][1].id,"z1");assert.equal(selected[0][2],click);
  const pointer={pointerId:3};button.props.onPointerDown(pointer);assert.deepEqual(dragged[0],[pointer,"zooms","z1"]);
  button.props.children[0].props.onPointerDown(pointer);assert.deepEqual(dragged[1],[pointer,"zooms","z1","start"]);
});
test("return tail reserves a lane without changing authored clip duration",()=>{
  const p=fixture();p.screenMotions.push({id:"s2",start:6.1,duration:1,transition:.2,returnDuration:.2});
  const track=buildEffectTracks(p,{}).find(t=>t.kind==="screenMotions");
  assert.deepEqual(track.items.map(i=>i.lane),[0,1]);assert.equal(track.items[0].item.duration,3);
});
test("a clip touching the next one chains into it without a return tail",()=>{
  const p=fixture();p.screenMotions.push({id:"s2",start:6,duration:1,transition:.2,returnDuration:.2});
  const track=buildEffectTracks(p,{}).find(t=>t.kind==="screenMotions");
  assert.deepEqual(track.items.map(i=>i.lane),[0,0]);assert.equal(track.items[0].shown.returnDuration,0);assert.notEqual(track.items[0].item.returnDuration,0);
});
test("return preview starts after the clip and uses its own temporal width",()=>{
  function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=="object")return[];return[node,...nodes(node.props?.children)];}
  const result=nodes(EffectTrackRows({tracks:buildEffectTracks(fixture(),{}),duration:20,selectedZoom:"",selectedEffect:"",onSelect(){},onDrag(){},onSeek(){}}));
  const tail=result.find(n=>n.props?.className==="effect-return-tail screen");
  assert.ok(tail);assert.equal(tail.props.style.left,"30%");assert.equal(tail.props.style.width,"4%");
  assert.equal(tail.props["aria-hidden"],"true");assert.equal(tail.props["data-effect-id"],undefined);
  const button=result.find(n=>n.props?.["data-effect-id"]==="s1");
  assert.equal(button.props.style.width,"15%");assert.equal(button.props.title,"屏幕 3D · 3.0–6.0s");
});
console.log(`${count} effect selection and component checks passed.`);
