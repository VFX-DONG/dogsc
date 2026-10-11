// Run from windows/: node tests/media-preview-request.mjs
import assert from "node:assert/strict";
import {build} from "esbuild";
const compiled=await build({entryPoints:["src/mediaPreviewRequest.ts"],bundle:true,platform:"node",format:"esm",write:false});
const {createMediaPreviewRecovery,isCurrentPreviewRequest}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
let count=0;
const test=async(name,run)=>{await run();count++;console.log(`PASS ${name}`);};
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const request=(project,extra={})=>({requestId:1,project,target:12,sourceId:"B",sourcePath:"B.mp4",url:"asset:B",source:2,rate:1.5,play:false,...extra});
await test("hover B recovers B while playhead A is irrelevant and preserves target/local time/rate",async()=>{
  const project={},r=request(project);let loaded,committed;
  const recover=createMediaPreviewRecovery(async path=>{loaded=path;return "proxy:B";});
  assert.equal(await recover(r,()=>r,()=>project,url=>{committed={...r,url};},assert.fail),true);
  assert.equal(loaded,"B.mp4");assert.equal(committed.target,12);assert.equal(committed.source,2);assert.equal(committed.rate,1.5);assert.equal(committed.play,false);
});
await test("late proxy cannot override another source",async()=>{
  const project={},r=request(project),job=deferred();let current=r,commits=0;
  const result=createMediaPreviewRecovery(()=>job.promise)(r,()=>current,()=>project,()=>commits++,assert.fail);
  current=request(project,{requestId:2,sourceId:"C",sourcePath:"C.mp4"});job.resolve("proxy:B");
  assert.equal(await result,false);assert.equal(commits,0);
});
await test("late proxy cannot restore old target on same source",async()=>{
  const project={},r=request(project),job=deferred();let current=r;
  const result=createMediaPreviewRecovery(()=>job.promise)(r,()=>current,()=>project,assert.fail,assert.fail);
  current=request(project,{requestId:2,target:20});job.resolve("proxy:B");assert.equal(await result,false);
});
await test("same project id reopened is still a distinct generation",async()=>{
  const project={id:"same"},r=request(project),job=deferred();let currentProject=project;
  const result=createMediaPreviewRecovery(()=>job.promise)(r,()=>r,()=>currentProject,assert.fail,assert.fail);
  currentProject={id:"same"};job.resolve("proxy:B");assert.equal(await result,false);
});
await test("cancelled hover cannot publish proxy or stale failure",async()=>{
  for(const failure of [false,true]) {
    const project={},abort=new AbortController(),r=request(project,{signal:abort.signal}),job=deferred();
    const result=createMediaPreviewRecovery(()=>job.promise)(r,()=>r,()=>project,assert.fail,assert.fail);
    abort.abort();failure?job.reject(Error("old failure")):job.resolve("proxy:B");assert.equal(await result,false);
  }
});
await test("same-source new request shares preparation but only latest owns commit",async()=>{
  const project={},first=request(project),second=request(project,{requestId:2,target:15}),job=deferred();let current=first,loads=0;const commits=[];
  const recover=createMediaPreviewRecovery(()=>{loads++;return job.promise;});
  const a=recover(first,()=>current,()=>project,()=>commits.push(first.target),assert.fail);
  current=second;const b=recover(second,()=>current,()=>project,()=>commits.push(second.target),assert.fail);
  job.resolve("proxy:B");assert.deepEqual(await Promise.all([a,b]),[false,true]);assert.equal(loads,1);assert.deepEqual(commits,[15]);
});
await test("failed proxy playback is bounded and does not regenerate recursively",async()=>{
  const project={},r=request(project);let loads=0,errors=0;
  const recover=createMediaPreviewRecovery(async()=>{loads++;return "proxy:B";});
  assert.equal(await recover(r,()=>r,()=>project,()=>{},assert.fail),true);
  const retry=request(project,{requestId:2,url:"proxy:B"});
  assert.equal(await recover(retry,()=>retry,()=>project,assert.fail,()=>errors++),false);
  assert.equal(loads,1);assert.equal(errors,1);
});
await test("stale or already aborted requests never start decoding",async()=>{
  const project={},abort=new AbortController(),r=request(project,{signal:abort.signal});abort.abort();
  assert.equal(isCurrentPreviewRequest(r,r,project),false);
  assert.equal(await createMediaPreviewRecovery(async()=>assert.fail())(r,()=>r,()=>project,assert.fail,assert.fail),false);
});
await test("a later explicit request can retry a transient preparation failure",async()=>{
  const project={},r=request(project);let loads=0,errors=0;
  const recover=createMediaPreviewRecovery(async()=>{if(++loads===1)throw Error("temporarily unavailable");return "proxy:B";});
  assert.equal(await recover(r,()=>r,()=>project,assert.fail,()=>errors++),false);
  const retry=request(project,{requestId:2});assert.equal(await recover(retry,()=>retry,()=>project,()=>{},assert.fail),true);
  assert.equal(loads,2);assert.equal(errors,1);
});
console.log(`${count} media preview request tests passed`);
