import assert from 'node:assert/strict';import {build} from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`export * from './src/videoTransitions';export * from './src/model';export * from './src/timelineObjects';export * from './src/timelineClipboard';export {appendSources} from './src/projectSources';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false});
const api=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
let p=api.newProject('transitions','C:/media.mp4',8,640,360);
p=api.normalizeTimelineProject(p);const sourceId=p.sources[0].id;
p.segments=[{id:'a',sourceId,sourceStart:1,sourceDuration:2,playbackRate:1},{id:'b',sourceId,sourceStart:4,sourceDuration:2,playbackRate:1},{id:'c',sourceId,sourceStart:6,sourceDuration:2,playbackRate:1}];
api.setVideoTransition(p,'a',{kind:'dissolve'});assert.equal(p.segments[0].transition.duration,.5);
api.setVideoTransition(p,'a',{duration:.123456});assert.equal(p.segments[0].transition.duration,.123456);
api.setVideoTransition(p,'a',{kind:'push',direction:'up'});assert.equal(p.segments[0].transition.duration,.123456);
assert.equal(api.transitionJoins(p)[0].time,2);assert.equal(api.totalDuration(p),6);
api.setVideoTransition(p,'a',{duration:999});assert.equal(api.transitionJoins(p)[0].transition.duration,2);
p.segments[1].playbackRate=2;assert.equal(api.transitionJoins(p)[0].transition.duration,1);
p.segments[1].playbackRate=1;
const appended=api.appendSources(p,p);assert.equal(appended.segments[3].transition.nextId,appended.segments[4].id);
const copy=api.copyTimeline(p,['a','b'],[]),pasted=api.pasteTimeline(p,copy,6);
const left=pasted.project.segments.find(s=>s.id===pasted.clips[0]);assert.equal(left.transition.nextId,pasted.clips[1]);
const single=api.pasteTimeline(p,api.copyTimeline(p,['a'],[]),6);assert.equal(single.project.segments.at(-1).transition,undefined);
const nested=api.nestCurrentTimeline(p,'Child');assert.deepEqual(api.timelineObjects(nested)[0].content.segments[0].transition,p.segments[0].transition);
const reordered=structuredClone(p);[reordered.segments[1],reordered.segments[2]]=[reordered.segments[2],reordered.segments[1]];
assert.equal(api.transitionJoins(reordered)[0].transition,undefined,'reorder cannot transition an unrelated neighbour');
api.setVideoTransition(p,'a',null);assert.equal(p.segments[0].transition,undefined);
console.log('PASS precise durations, clamping, unchanged clock, copied joins, nesting and stale-pair guards');
// Run the real controls and pointer handlers using a minimal host for hooks/JSX.
globalThis.__transitionHooks={useRef:value=>({current:value}),useEffect:()=>{},useState:v=>globalThis.__transitionState ? globalThis.__transitionState(v) : [v,()=>{}],jsx:(type,props)=>({type,props:props||{}})};
const ui=await build({entryPoints:['src/VideoTransitionControls.tsx'],bundle:true,platform:'node',format:'esm',write:false,loader:{'.css':'empty'},plugins:[{name:'host',setup(b){
 b.onResolve({filter:/^(react|react\/jsx-runtime|radix-ui|lucide-react)$/},a=>({path:a.path,namespace:'host'}));
 b.onLoad({filter:/.*/,namespace:'host'},a=>({contents:a.path==='lucide-react'?'export const ArrowRightLeft="arrow",Plus="plus",RotateCcw="reset";':a.path==='radix-ui'?'export const Slider={};':'export const {useRef,useEffect,useState,jsx}=globalThis.__transitionHooks;export const jsxs=jsx;export const Fragment="fragment";'}));
}}]});
const controls=await import(`data:text/javascript;base64,${Buffer.from(ui.outputFiles[0].text).toString('base64')}`);
const nodes=n=>!n?[]:Array.isArray(n)?n.flatMap(nodes):typeof n==='object'?[n,...nodes(n.props?.children)]:[];
api.setVideoTransition(p,'a',{kind:'dissolve'});const edits=[];let selected=[];
const tree=controls.TimelineVideoTransitions({project:p,pps:100,selected:'a',onSelect:(...args)=>selected=args,editLive:(fn,commit)=>{fn(p);edits.push(commit);}});
const right=nodes(tree).find(n=>n.props?.className==='transition-resize end');
const target={setPointerCapture(){this.capture=true},hasPointerCapture(){return !!this.capture},releasePointerCapture(){this.capture=false}};
const event=x=>({button:0,pointerId:1,clientX:x,currentTarget:target,preventDefault(){},stopPropagation(){}});
right.props.onPointerDown(event(200));right.props.onPointerMove(event(212.5));right.props.onPointerUp(event(212.5));
assert.equal(p.segments[0].transition.duration,.75);assert.deepEqual(edits,[false,true]);assert.deepEqual(selected,['a',2]);

assert.equal(nodes(tree).filter(n=>n.props?.className?.includes('timeline-video-transition ')).length,1,'only existing transitions have timeline hit targets');
let state=[],cursor=0;
globalThis.__transitionState=v=>{const i=cursor++;if(!(i in state))state[i]=v;return [state[i],next=>{state[i]=typeof next==='function'?next(state[i]):next}];};
const render=(ids=['a'],doc=p)=>{cursor=0;return controls.VideoTransitionInspector({project:doc,leftId:'',selectedIds:ids,edit:fn=>{fn(doc);edits.push('batch')}})};
const button=(tree,name)=>nodes(tree).find(n=>n.type==='button'&&n.props.children===name);
let inspector=render();
let slider=nodes(inspector).find(n=>n.props?.label==='转场时长');assert.equal(slider.props.defaultValue,.5);
slider.props.onChange(.654321);
assert.equal(p.segments[0].transition.duration,.654321,'existing transition updates immediately without Apply');
inspector=render();button(inspector,'应用到所选').props.onClick();
assert.equal(p.segments[0].transition.duration,.654321);assert.equal(p.segments[1].transition,undefined);
inspector=render();const before=edits.length;button(inspector,'应用到全部').props.onClick();assert.equal(edits.length,before+1,'one batch edit is one undo boundary');
assert.equal(p.segments[1].transition.duration,.654321);assert.equal(p.segments[2].transition,undefined);
inspector=render(['c']);assert.equal(button(inspector,'应用到所选').props.disabled,true,'final clip cannot add a transition');
inspector=render(['a','b']);button(inspector,'移除所选转场').props.onClick();assert.ok(p.segments.every(s=>!s.transition));
assert.equal(button(render([]),'应用到所选').props.disabled,true);assert.equal(button(render([]),'应用到全部').props.disabled,false);
slider=nodes(render()).find(n=>n.props?.label==='转场时长');state=[];cursor=0;
const numeric=slider.type({...slider.props,value:.500001});
const reset=nodes(numeric).find(n=>n.props?.className==='range-reset');assert.ok(reset,'tiny typed differences must still offer reset');
let resetValue;const numericReset=slider.type({...slider.props,value:.500001,onChange:v=>resetValue=v});
nodes(numericReset).find(n=>n.props?.className==='range-reset').props.onClick({preventDefault(){}});assert.equal(resetValue,.5);
console.log('PASS panel selection/all actions, explicit apply, precise duration, reset, one batch commit and no empty timeline buttons');

const batch=structuredClone(p);batch.segments[1].sourceDuration=.2;
api.applyVideoTransitions(batch,['a','b','c'],{kind:'push',direction:'down',duration:.654321});
assert.ok(Math.abs(batch.segments[0].transition.duration-.2)<1e-10);assert.ok(Math.abs(batch.segments[1].transition.duration-.2)<1e-10);
assert.equal(batch.segments[0].transition.nextId,'b');assert.equal(batch.segments[1].transition.nextId,'c');assert.equal(batch.segments[2].transition,undefined);
const savedChild=api.nestCurrentTimeline(batch,'Nested');const childBefore=JSON.stringify(api.timelineObjects(savedChild));
savedChild.segments.push({...savedChild.segments[0],id:'nested-copy'});
api.applyVideoTransitions(savedChild,'all',{kind:'fadeBlack',direction:'left',duration:.123456});
assert.equal(savedChild.segments[0].transition.kind,'fadeBlack');assert.equal(JSON.stringify(api.timelineObjects(savedChild)),childBefore,'all does not modify nested content');
api.applyVideoTransitions(savedChild,'all',null);assert.ok(!savedChild.segments[0].transition);assert.equal(JSON.stringify(api.timelineObjects(savedChild)),childBefore);
console.log('PASS batch clamps short clips, skips last clip and preserves nested object content');


state=[];cursor=0;
api.setVideoTransition(p,'a',{kind:'dissolve',duration:.5});
inspector=render(['a','b']);button(inspector,'推拉').props.onClick();assert.equal(p.segments[0].transition.kind,'push');assert.equal(p.segments[1].transition,undefined,'live editing does not add transitions to other selected clips');
inspector=render(['a','b']);nodes(inspector).find(n=>n.type==='select').props.onChange({target:{value:'up'}});assert.equal(p.segments[0].transition.direction,'up');
inspector=render(['a','b']);nodes(inspector).find(n=>n.type==='button'&&n.props['aria-label']==='缓入').props.onClick();assert.equal(p.segments[0].transition.easing,'easeIn');
button(render(['a','b']),'应用到所选').props.onClick();assert.equal(p.segments[1].transition.easing,'easeIn');
api.applyVideoTransitions(p,'all',null);state=[];cursor=0;
button(render(['a']),'推拉').props.onClick();assert.equal(p.segments[0].transition,undefined,'new transition settings remain draft until Apply');
button(render(['a']),'应用到所选').props.onClick();assert.equal(p.segments[0].transition.kind,'push');
for(const [easing,quarter] of [['linear',.25],['easeIn',.0625],['easeOut',.4375],['easeInOut',.125],['smoothstep',.15625]]) {
 assert.equal(api.transitionEase(.25,easing),quarter);assert.equal(api.transitionEase(0,easing),0);assert.equal(api.transitionEase(1,easing),1);
 const samples=Array.from({length:101},(_,i)=>api.transitionEase(i/100,easing));assert.ok(samples.every((x,i)=>!i||x>=samples[i-1]));
}
console.log('PASS live type/duration/direction/easing, draft-only new joins, batch curves and monotonic presets');
