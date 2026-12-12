import assert from "node:assert/strict";
import {build} from "esbuild";
const {outputFiles}=await build({
  stdin:{contents:'export * from "./src/chapterSuggestions";export {newProject} from "./src/model";export {recordingMarkerRows} from "./src/timelineAssistModel";',resolveDir:process.cwd()},
  bundle:true,platform:"node",format:"esm",write:false,
});
const {newProject,suggestChapters,adoptChapters,recordingMarkerRows}=
  await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
const p=newProject("Tutorial","x.mp4",240,1920,1080);
p.subtitles=[[0,"准备。今天演示"],[2,"普通字幕"],[8,"第二步 导入素材"],[18,""],[28,"调整颜色"],[29,"继续"],[90,"导出"]]
  .map(([start,text],id)=>({id:String(id),start,text,duration:2}));
const before=structuredClone(p);
const draft=suggestChapters(p);
assert.deepEqual(p,before,"preview has no project side effects");
assert.deepEqual(draft.map(d=>d.name),["准备","第二步 导入素材","调整颜色","导出"]);
const chosen=new Map([[draft[0].key,"准备工具"],[draft[2].key,"  "],[draft[3].key,"导出作品"]]);
assert.equal(adoptChapters(p,chosen,"#ff8800").length,2);
assert.deepEqual(p.markers.map(m=>[m.name,m.outputTime,m.number]),[["准备工具",0,1],["导出作品",90,2]]);
assert.deepEqual(adoptChapters(p,chosen,"#ff8800"),[]);
assert.equal(p.markers.length,2);
const q=structuredClone(before);
q.segments=[{id:"a",start:5,sourceStart:20,sourceDuration:20,playbackRate:2},
  {id:"b",start:30,sourceStart:20,sourceDuration:20,playbackRate:1}];
q.subtitles=[{id:"gap",start:0,duration:1,text:"outside"},{id:"a",start:8,duration:1,text:"Step 1"},{id:"b",start:36,duration:1,text:"Step 1"}];
const repeated=suggestChapters(q);
assert.deepEqual(repeated.map(row=>row.times),[[0],[8],[36]]);
const pick=new Map([[repeated[1].key,"One independent bookmark"]]);
const stale=structuredClone(q);
stale.subtitles[1].start=10;
assert.deepEqual(adoptChapters(stale,pick,"#eeaa33"),[]);
q.segments=[];
adoptChapters(q,pick,"#eeaa33");
assert.deepEqual(recordingMarkerRows(q).map(row=>row.outputTime),[8]);
assert.deepEqual(suggestChapters(q).map(row=>row.times),[[0],[36]]);
console.log("PASS local chapter review, partial adoption, names, gaps, replayed sources, stale drafts and duplicate protection");
