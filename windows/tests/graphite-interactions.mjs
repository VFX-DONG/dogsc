// Behavioral regressions for the Graphite revision; no native file deletion.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { radixAdapter } from "./radix-adapter.mjs";
let host;
const jsx=(type,props)=>({type,props:props||{}});
globalThis.__graphiteHooks={
  useState(initial){const h=host,i=h.cursor++;if(!(i in h.slots))h.slots[i]=typeof initial==='function'?initial():initial;return[h.slots[i],value=>h.slots[i]=typeof value==='function'?value(h.slots[i]):value];},
  useRef(initial){const i=host.cursor++;return host.slots[i]??=( {current:initial} );},
  useEffect(fn){const i=host.cursor++;if(!(i in host.slots)){host.slots[i]=true;host.effects.push(fn);}},
  useId(){return 'id'},jsx,jsxs:jsx,Fragment:'fragment'
};
const hooks={name:'hooks',setup(b){b.onResolve({filter:/^(react|react\/jsx-runtime)$/},args=>({path:args.path,namespace:'hooks'}));b.onLoad({filter:/.*/,namespace:'hooks'},()=>({contents:'export const {useState,useRef,useEffect,useId,jsx,jsxs,Fragment}=globalThis.__graphiteHooks;'}));b.onResolve({filter:/^lucide-react$/},()=>({path:'icons',namespace:'icons'}));b.onLoad({filter:/.*/,namespace:'icons'},()=>({contents:'export const FolderOpen="FolderOpen",Info="Info",MoreHorizontal="MoreHorizontal",Trash2="Trash2",X="X";'}));}};
const {outputFiles}=await build({stdin:{contents:`export {newProject} from './src/model';export {ZoomTrack,outputPointerSegments} from './src/autoZoom';export * from './src/timelineSnap';export * from './src/effectClipboard';export * from './src/ui/ZoomPhases';export * from './src/ui/ExportFileName';export * from './src/ui/TimelineExportPicker';export {Dialog} from './src/ui/primitives';export {default as ProjectResources} from './src/ProjectResources';`,resolveDir:process.cwd(),loader:'ts'},plugins:[hooks,radixAdapter],bundle:true,platform:'node',format:'esm',write:false,jsx:'automatic'});
const api=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
let count=0;const check=async(name,fn)=>{await fn();count++;console.log(`PASS ${name}`)};
const fresh=()=>api.newProject('Test','fixture.mp4',20,1920,1080);
const nodes=node=>!node||typeof node!=='object'?[]:Array.isArray(node)?node.flatMap(nodes):[node,...nodes(node.props?.children)];
const text=node=>typeof node==='string'?node:Array.isArray(node)?node.map(text).join(''):node?.props?text(node.props.children):'';
const harness=(component,props)=>{const state={cursor:0,slots:[],effects:[]};return{render(){host=state;state.cursor=0;return component(props)},async effects(){for(const fn of state.effects.splice(0))fn();await new Promise(resolve=>setImmediate(resolve));}}};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

await check('automatic camera ignores mouse movement and respects an edited focus',()=>{
  const p=fresh();p.pointerEvents=[{time:1,x:.3,y:.3,kind:'leftClick'},{time:2,x:.9,y:.8,kind:'move'}];
  p.zooms=[{id:'z',start:.9,duration:4,transition:.5,exitDuration:.5,scale:2,x:.3,y:.3,origin:'automatic'}];
  let track=new api.ZoomTrack(p);near(track.sample(2).focus[0],.3);near(track.sample(4).focus[0],.3);
  p.zooms[0].x=.6;track=new api.ZoomTrack(p);near(track.sample(2).focus[0],.6);
  p.segments[0].sourceStart=3;p.segments[0].sourceDuration=4;
  assert.equal(api.outputPointerSegments(p).some(s=>s.events.some(e=>e.click)),false);
});

await check('paste snaps to another disabled track and respects the off switch',()=>{
  const p=fresh();p.stickers=[{id:'s',start:0,duration:1,sourcePath:'fixture.png',layer:0}];p.subtitles=[{id:'sub',start:7.1,duration:2}];p.disabledTracks=['subtitles'];
  const copied=api.copyEffects(p,[{kind:'stickers',id:'s'}]);
  near(api.pasteEffects(p,copied,7.04,.1).time,7.1);near(api.pasteEffects(p,copied,7.04,0).time,7.033333333333333);
  assert.ok(api.timelineSnapPoints(p,[{kind:'stickers',id:'s'}]).includes(9.1));
});
await check('phase fields show the actual return that fits before the output end',()=>{
  const p=fresh();p.zooms=[{id:'z',start:17,duration:3,transition:.7,exitDuration:.7,scale:2,x:.5,y:.5}];
  const v=api.zoomPhaseValues(p,'z',20);near(v.enter,.7);near(v.hold,1.6);near(v.exit,.7);
  api.changeZoomPhase(p,'z','hold',.8,20);near(p.zooms[0].duration,1.5);near(api.zoomPhaseValues(p,'z',20).hold,.8);
});
await check('phase edits respect the next clip and never make a zero length zoom',()=>{
  const p=fresh();p.zooms=[{id:'a',start:0,duration:4,transition:1,exitDuration:1,scale:2,x:.5,y:.5},{id:'b',start:4,duration:2,transition:.5,exitDuration:.5,scale:2,x:.5,y:.5}];
  near(api.zoomPhaseValues(p,'a',20).exit,0);api.changeZoomPhase(p,'a','hold',100,20);near(p.zooms[0].duration,4);
  api.changeZoomPhase(p,'a','hold',0,20);api.changeZoomPhase(p,'a','enter',0,20);assert.ok(p.zooms[0].duration>0);
  const before=JSON.stringify(p);api.changeZoomPhase(p,'a','enter',NaN,20);assert.equal(JSON.stringify(p),before);
});
await check('Escape in a phase field cancels without changing authored timings',()=>{
  const changes=[],tree=api.ZoomPhases({zoom:{transition:.7,duration:2,exitDuration:.5},onChange:(...v)=>changes.push(v)});
  const field=tree.props.children[0],h=harness(field.type,field.props);
  const input=nodes(h.render()).find(n=>n.type==='input');const target={value:'9',valueAsNumber:9,blur(){input.props.onBlur({target,currentTarget:target})}};
  input.props.onKeyDown({key:'Escape',nativeEvent:{},currentTarget:target,stopPropagation(){},preventDefault(){}});assert.deepEqual(changes,[]);
  target.value='';input.props.onBlur({target,currentTarget:target});assert.deepEqual(changes,[]);
});
await check('phase display preserves timing precision and an explicitly disabled return survives edits and reload',()=>{
  const p=fresh(),hold=1.45699757356856;
  p.zooms=[{id:'z',start:1,duration:.7+hold,transition:.7,exitDuration:.7,scale:2,x:.5,y:.5}];
  const tree=api.ZoomPhases({zoom:p.zooms[0],onChange:(phase,v)=>api.changeZoomPhase(p,'z',phase,v,20)});
  const [,holding,exit]=tree.props.children;
  const input=h=>nodes(h.render()).find(n=>n.type==='input');
  const holdingInput=input(harness(holding.type,holding.props));
  assert.equal(holdingInput.props.value,'1.46');
  holdingInput.props.onBlur({currentTarget:{valueAsNumber:1.46}});
  assert.equal(p.zooms[0].duration,.7+hold);
  const field=harness(exit.type,exit.props);
  input(field).props.onChange({currentTarget:{value:'0'}});
  near(api.zoomPhaseValues(p,'z',20).exit,0); // visible before blur
  input(field).props.onBlur({currentTarget:{valueAsNumber:0}});
  near(api.zoomPhaseValues(p,'z',20).exit,0);
  api.changeZoomPhase(p,'z','hold',2.34567,20);
  const loaded=JSON.parse(JSON.stringify(p));
  near(api.zoomPhaseValues(loaded,'z',20).exit,0);
  near(api.zoomPhaseValues(loaded,'z',20).hold,2.34567);
  api.changeZoomPhase(loaded,'z','exit',.5,20);near(api.zoomPhaseValues(loaded,'z',20).exit,.5);
});
await check('filename keeps the complete computed name and edits only the base',()=>{
  const commits=[],h=harness(api.ExportFileName,{base:'Recording',full:'Recording_1080p_2026.mp4',disabled:false,onCommit:name=>commits.push(name)});
  let tree=h.render();assert.equal(tree.props.title,'Recording_1080p_2026.mp4');
  let input=nodes(h.render()).find(n=>n.type==='input');assert.equal(input.props.value,'Recording');input.props.onChange({target:{value:'New name'}});
  input=nodes(h.render()).find(n=>n.type==='input');input.props.onKeyDown({key:'Enter',nativeEvent:{},preventDefault(){},stopPropagation(){}});assert.deepEqual(commits,['New name']);
  tree=h.render();input=nodes(h.render()).find(n=>n.type==='input');input.props.onChange({target:{value:'Cancelled'}});input=nodes(h.render()).find(n=>n.type==='input');input.props.onKeyDown({key:'Escape',nativeEvent:{},preventDefault(){},stopPropagation(){}});assert.deepEqual(commits,['New name']);
});
await check('dialog Escape lets inline name editing cancel before closing the dialog',()=>{
  globalThis.document={activeElement:null};
  const h=harness(api.Dialog,{title:'Export',icon:'icon',onClose(){},children:null});
  const content=nodes(h.render()).find(n=>n.type==='Dialog.Content');
  let prevented=false;content.props.onEscapeKeyDown({target:{closest:()=>({})},preventDefault(){prevented=true}});assert.equal(prevented,true);
  prevented=false;content.props.onEscapeKeyDown({target:{closest:()=>null},preventDefault(){prevented=true}});assert.equal(prevented,false);
});
await check('cleanup requires acknowledgment and sends only checked candidate IDs',async()=>{
  const calls=[],overview={materialCount:2,token:'fixture-token',projectPath:'D:/fixture',resourceDirectory:'D:/fixture/media',resources:[
    {id:'used',path:'D:/fixture/media/used.mp4',size:100,external:false,missing:false,references:['timeline'],candidate:false},
    {id:'internal',path:'D:/fixture/media/unused.png',size:20,external:false,missing:false,references:[],candidate:true},
    {id:'external',path:'E:/fixture/original.png',size:20,external:true,missing:false,references:[],candidate:true}]};
  const h=harness(api.ProjectResources,{initialCleanup:true,load:async()=>overview,clean:async(o,ids)=>{calls.push({token:o.token,ids});return{deleted:ids.length,bytes:20,failures:[]}},onClose(){},onOpen(){}});
  h.render();await h.effects();let tree=h.render();let remove=nodes(tree).find(n=>n.type==='button'&&text(n)==='永久删除所选文件');assert.equal(remove.props.disabled,true);await remove.props.onClick();assert.equal(calls.length,0);
  const row=nodes(tree).find(n=>n.type==='label'&&text(n).includes('unused.png'));nodes(row).find(n=>n.type==='input').props.onChange({target:{checked:false}});
  tree=h.render();nodes(tree).find(n=>n.props.className==='resource-ack').props.children[0].props.onChange({target:{checked:true}});
  tree=h.render();remove=nodes(tree).find(n=>n.type==='button'&&text(n)==='永久删除所选文件');assert.equal(remove.props.disabled,false);remove.props.onClick();await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[{token:'fixture-token',ids:['external']}]);assert.match(text(h.render()),/已永久删除 1 个文件/);
});
await check('batch list is opt-in with no single picker and supports individual and filtered selections',()=>{
  const values={batch:false,ids:[]},items=[{id:'a',name:'开场',color:'#ff453a',duration:4},{id:'b',name:'演示',duration:8}];
  const props={...values,items,disabled:false,onBatch:v=>values.batch=v,onIds:v=>values.ids=v};
  const h=harness(api.TimelineExportPicker,props);const render=()=>{Object.assign(props,values);return h.render()};
  let tree=render();assert.equal(nodes(tree).find(n=>n.type==='select'),undefined);assert.equal(nodes(tree).find(n=>n.props.className==='timeline-export-list'),undefined);
  nodes(tree).find(n=>n.type==='button'&&text(n)==='批量导出轨道').props.onClick();tree=render();assert.equal(nodes(tree).find(n=>n.type==='select'),undefined);
  assert.equal(nodes(tree).find(n=>n.props.className==='export-track-color').props.style.backgroundColor,'#ff453a');
  nodes(tree).find(n=>n.type==='label'&&text(n)==='全选').props.children[0].props.onChange({target:{checked:true}});assert.deepEqual(values.ids,['a','b']);
  tree=render();nodes(tree).find(n=>n.type==='label'&&text(n).startsWith('开场')).props.children[0].props.onChange({target:{checked:false}});assert.deepEqual(values.ids,['b']);
  nodes(tree).find(n=>n.props.type==='search').props.onChange({target:{value:'开场'}});
  tree=render();assert.ok(!text(tree).includes('演示'));
  nodes(tree).find(n=>n.type==='label'&&text(n)==='全选搜索结果').props.children[0].props.onChange({target:{checked:true}});
  assert.deepEqual(values.ids,['a','b']);
  nodes(tree).find(n=>n.type==='button'&&text(n)==='当前时间轴').props.onClick();assert.equal(values.batch,false);
});
console.log(`${count} Graphite interaction checks passed.`);
