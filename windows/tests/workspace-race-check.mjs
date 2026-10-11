import {build} from 'esbuild';
import assert from 'node:assert/strict';
const commits=[],effects=[],calls=[],listeners=new Map();
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};
globalThis.__workspaceMocks={
 react:{useCallback:fn=>fn,useRef:value=>({current:value}),useState:value=>[value,v=>commits.push(v)],useEffect:fn=>effects.push(fn)},
 invoke:(name,args)=>{const d=deferred();calls.push({name,args,...d});return d.promise},
 listen:async(name,fn)=>{listeners.set(name,fn);return()=>listeners.delete(name)},
};
const result=await build({entryPoints:['../src/useWorkspace.ts'],absWorkingDir:import.meta.dirname,bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'mocks',setup(b){
 b.onResolve({filter:/^(react|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/},args=>({path:args.path,namespace:'mocks'}));
 b.onLoad({filter:/.*/,namespace:'mocks'},args=>({contents:args.path==='react'?'export const {useCallback,useRef,useState,useEffect}=globalThis.__workspaceMocks.react;':args.path.endsWith('core')?'export const invoke=globalThis.__workspaceMocks.invoke;':'export const listen=globalThis.__workspaceMocks.listen;'}));
}}]});
const {default:useWorkspace}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
const errors=[];const hook=useWorkspace(true,error=>errors.push(error));const cleanup=effects[0]();
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
await tick();assert.equal(listeners.size,3);assert.equal(calls.length,1);
const ws=id=>({defaultDirectory:'root',current:{id,name:id,directory:id,temporary:false,lastOpenedAt:1},recent:[]});
calls[0].resolve(ws('initial'));await tick();calls[1].resolve([]);await tick();
const old=hook.refresh();calls[2].resolve(ws('old'));await tick();
const newest=hook.refresh();calls[4].resolve(ws('new'));await tick();calls[5].resolve([{id:'new-take'}]);await newest;
calls[3].resolve([{id:'old-take'}]);assert.equal((await old).current.id,'new');await tick();
assert.equal(commits.length,2);assert.equal(commits[1].state.current.id,'new');assert.equal(commits[1].recordings[0].id,'new-take');
listeners.get('workspace-state-changed')();assert.equal(calls[6].name,'get_workspace_state');cleanup();calls[6].resolve(ws('after-unmount'));await tick();calls[7].resolve([]);await tick();
assert.equal(commits.length,2);assert.equal(listeners.size,0);assert.deepEqual(errors,[]);
console.log('PASS: listeners precede initial load; out-of-order refresh commits state/takes atomically; stale callers resolve newest state; unmount blocks late commits.');
