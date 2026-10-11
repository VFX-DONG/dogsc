// Run from windows/: node tests/project-transactions.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({
  stdin: {contents: "export * from './src/projectTransactions'; export { newProject } from './src/model';",resolveDir:process.cwd(),loader:"ts"},
  bundle:true,platform:"node",format:"esm",write:false,
});
const {transformLatest,newProject}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
const make=id=>({...newProject(id,`${id}.mp4`,3,320,180),id});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
let count=0;
async function check(name,fn){await fn();count++;console.log(`PASS ${name}`);}
for(const slow of ["append","edit"]){
  await check(`delayed ${slow} retries against the other committed revision`,async()=>{
    let current=make("main"),attempts=0,commits=0;const gate=deferred();
    const append=p=>({...p,segments:[...p.segments,{...p.segments[0],id:"new-take"}]});
    const edit=p=>({...p,canvas:{...p.canvas,padding:123}});
    const slowTransform=slow==="append"?append:edit,fastTransform=slow==="append"?edit:append;
    const delayed=transformLatest(()=>current,async baseline=>{attempts++;const result=slowTransform(baseline);if(attempts===1)await gate.promise;return result;},(updated,baseline)=>{assert.equal(baseline,current);current=updated;commits++;});
    await transformLatest(()=>current,async baseline=>fastTransform(baseline),updated=>{current=updated;commits++;});
    gate.resolve();await delayed;
    assert.equal(current.segments.length,2);assert.equal(current.canvas.padding,123);assert.equal(attempts,2);assert.equal(commits,2);
  });
}
await check("different project rejects without redirecting the transform",async()=>{
  let current=make("a"),attempts=0,commits=0;const gate=deferred();
  const work=transformLatest(()=>current,async baseline=>{attempts++;await gate.promise;return baseline;},()=>commits++);
  current=make("b");gate.resolve();await assert.rejects(work,/项目已切换/);assert.equal(attempts,1);assert.equal(commits,0);assert.equal(current.id,"b");
});
await check("initially empty editor cannot replay into a later opened project",async()=>{
  let current=null,commits=0;const gate=deferred();
  const work=transformLatest(()=>current,async()=>{await gate.promise;return make("recording");},()=>commits++);
  current=make("opened");gate.resolve();await assert.rejects(work,/项目已切换/);assert.equal(commits,0);
});
await check("closing the project aborts its pending operation",async()=>{
  let current=make("a");const gate=deferred();
  const work=transformLatest(()=>current,async baseline=>{await gate.promise;return baseline;},()=>assert.fail("must not commit"));
  current=null;gate.resolve();await assert.rejects(work,/项目已切换/);
});
await check("eight conflicting revisions exhaust the retry budget",async()=>{
  let current=make("a"),attempts=0;
  await assert.rejects(transformLatest(()=>current,async baseline=>{attempts++;current={...current};return baseline;},()=>assert.fail("must not commit")),/编辑正在更新/);
  assert.equal(attempts,8);
});
await check("transform errors propagate without retry or commit",async()=>{
  const current=make("a");let attempts=0;
  await assert.rejects(transformLatest(()=>current,async()=>{attempts++;throw Error("bad source");},()=>assert.fail("must not commit")),/bad source/);assert.equal(attempts,1);
});
await check("first append commits synchronously into an unchanged empty editor",async()=>{
  let current=null;const expected=make("first");
  await transformLatest(()=>current,async()=>expected,(updated,baseline)=>{assert.equal(baseline,null);current=updated;});assert.equal(current,expected);
});
console.log(`${count} transaction regression checks passed.`);
