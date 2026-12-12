import assert from "node:assert/strict";
import { build } from "esbuild";

const {outputFiles} = await build({
  stdin:{resolveDir:process.cwd(),contents:["model","timelineAssistModel","timelineGaps","projectSources","chapterBar","clipLinks","packaging/index","editor/panels/textTiming"]
    .map(file=>'export * from "./src/'+file+'";').join("\n")},
  bundle:true,platform:"node",format:"esm",write:false,
});
const {newProject,totalDuration,timelineMarker,recordingMarkerRows,migrateMarkers,
  insertSources,adoptTake,retainTracks,resolveTitleCardContent,hasChapterBar,changeTiming,buildChapters,formatChapterDirectory,deleteClips,closeGap,insertBlock,appendSources}
  = await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
const times=p=>recordingMarkerRows(p).map(r=>r.outputTime);
const p=newProject("Empty","",0,640,360);
p.segments=[];
p.markers.push(timelineMarker(p,0,{name:"Start"}));
assert.equal(totalDuration(p),0);
assert.deepEqual(times(p),[0]);
p.markers.push(timelineMarker(p,0,{name:"End"}));
const edit=value=>changeTiming(p,{id:p.markers[1].id,start:0},"start",value);
for(const time of [10,2,9]){
  edit(time);
  assert.equal(totalDuration(p),time);
  assert.deepEqual(times(p),[0,time]);
}
assert.match(formatChapterDirectory(p),/00:09 End/);
p.overlays=[{start:5,duration:10}];
assert.deepEqual(buildChapters(p).map(c=>[c.start,c.end]),[[0,9],[9,15]]);
assert.deepEqual(times(JSON.parse(JSON.stringify(p))),[0,9]);

const q=newProject("Legacy","a.mp4",20,640,360);
q.segments=[{id:"a",sourceStart:2,sourceDuration:6,playbackRate:2},
            {id:"b",start:6,sourceStart:2,sourceDuration:6,playbackRate:1}];
q.markers=[{id:"original",number:1,sourceTime:4,name:"Repeated",color:"#aaa"},
           {id:"hidden",number:2,sourceTime:18}];
migrateMarkers(q);
assert.deepEqual(times(q),[1,8]);
assert.equal(q.markers[0].id,"original");
assert.notEqual(q.markers[0].id,q.markers[1].id);
assert.equal(q.markers[1].color,"#aaa");
assert.equal(q.markers[2].outputTime,undefined);
const saved=structuredClone(q);
migrateMarkers(q);
assert.deepEqual(q,saved);
q.markers.push(timelineMarker(q,4));
const detached=structuredClone(q);
deleteClips(detached,["a","b"],false);
assert.deepEqual(times(detached),[1,4,8]);
closeGap(q,"b");
assert.deepEqual(times(q),[1,3,5]);
deleteClips(q,["a"],true);
assert.deepEqual(times(q),[0,0,2]);
const take=newProject("Take","b.mp4",3,640,360);
take.markers.push(timelineMarker(take,1));
const appended=appendSources(q,take);
assert.deepEqual(times(appended),[0,0,2,7]);
insertBlock(appended,appended.segments.splice(1),1,true,[],6,q.markers.length);
assert.deepEqual(times(appended),[0,0,2,5]);
console.log("PASS timeline bookmarks, migration, end pinning, free movement, chapters, ripple and appended takes");

const baseEnd=newProject("Base","base.mp4",4,640,360);
baseEnd.markers.push(timelineMarker(baseEnd,4));
const insertion=newProject("Insert","other.mp4",2,640,360);
insertion.markers.push(timelineMarker(insertion,0));
const shifted=insertSources(baseEnd,insertion,baseEnd.segments[0].id);
assert.deepEqual(shifted.markers.map(m=>m.outputTime),[6,0]);
const dense = newProject("Dense","short.mp4",1/24,640,360);
dense.chapterBar={enabled:true};
for(const [at,name] of [[.01,"A"],[.03,"B"],[.03,"C"]]) dense.markers.push(timelineMarker(dense,at,{name}));
assert.equal(hasChapterBar(dense),true);
assert.deepEqual(buildChapters(dense).map(c=>c.start),[0,.01,.03]);
assert.equal(formatChapterDirectory(dense),"00:00 C");
for(const marker of dense.markers)
  assert.equal(resolveTitleCardContent(dense,{markerId:marker.id}).title,marker.name);

const legacy = newProject("Repeated","a.mp4",10,640,360);
const first={...legacy.segments[0],sourceDuration:2};
legacy.segments=[first,{...first,id:"freeze",freeze:true,sourceStart:1,sourceDuration:4},{...first,id:"repeat"}];
legacy.markers=[{id:"visible",sourceTime:1,number:1},{id:"trimmed",sourceTime:4,number:2}];
legacy.overlays=[{id:"second",kind:"titleCard",start:7,duration:1,markerId:"visible"}];
migrateMarkers(legacy);
assert.deepEqual(times(legacy),[1,7]);
assert.equal(legacy.overlays[0].markerId,legacy.markers[1].id);
const restored=structuredClone(legacy);
restored.segments[2].sourceDuration=6;
retainTracks(legacy,restored);
assert.equal(restored.markers[2].outputTime,10);
deleteClips(restored,["repeat"],false);
assert.deepEqual(times(restored),[1,7,10]);
const imported=appendSources(q,legacy);
adoptTake(imported,q,legacy);
assert.equal(imported.overlays.at(-1).markerId,imported.markers[q.markers.length+1].id);
console.log("PASS short chapters, named same-time cards, freeze migration, restored markers and imported bindings");
