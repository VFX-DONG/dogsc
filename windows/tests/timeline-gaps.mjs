import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      "model",
      "timelineGaps",
      "clipLinks",
      "timelineClipboard",
      "timelineSnap",
      "videoTransitions",
      "projectSources",
      "timelineObjects",
      "ObjectColor",
    ]
      .map((name) => 'export * from "./src/' + name + '";')
      .join("\n"),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const m = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
const fixture = () => {
  const p = m.newProject("gaps", "video.mp4", 12, 640, 360);
  p.segments = ["a", "b", "c"].map((id, i) => ({
    ...p.segments[0],
    id,
    sourceStart: i * 4,
    sourceDuration: 4,
  }));
  return p;
};
{
  const p = fixture();
  p.subtitles = [{id:"s",start:9.25,duration:1,text:"stay"}];
  const video = m.dragTargets(p,9.3,100,[],["c"]);
  assert.deepEqual(m.snapEdges(9.26,[0,4],video),{value:9.3,guide:9.3});
  assert.equal(m.snapEdges(10.21,[0,4],video).value,10.25);
  assert.equal(video.points.includes(12),false);
  const subtitle = m.dragTargets(p,7.5,100,[{kind:"subtitles",id:"s"}]);
  assert.equal(subtitle.points.includes(9.25),false);
  assert.equal(m.snapEdges(6.96,[0,1],subtitle).value,7);
  assert.equal(m.snapEdges(7.54,[0,1],subtitle).value,7.5);
  assert.equal(m.snapEdges(5.03,[0,1],subtitle).value,5);
  assert.deepEqual(m.snapEdges(5.03,[0,1]),{value:5.03,guide:null});
  m.moveVideoSelection(p,["c"],10.25,[]);
  assert.equal(p.subtitles[0].start,9.25);
  assert.equal(m.clipRanges(p.segments)[2].start,10.25);
}
const starts = (p) => m.clipRanges(p.segments).map((r) => r.start);
{
  const p = fixture();
  p.lockedTracks = ["video"];
  m.deleteClips(p, ["a","b","c"], true);
  assert.deepEqual(starts(p), [0,4,8]);
  p.subtitles = [{id:"s",start:9,duration:1,text:"locked"}];
  p.lockedTracks = ["subtitles"];
  m.deleteClips(p, ["a"], true);
  assert.deepEqual(starts(p), [0,4]);
  assert.equal(p.subtitles[0].start,9);
}
{
  const p = fixture();
  assert.deepEqual(starts(p), [0, 4, 8]);
  p.subtitles = [{ id: "title", start: 5, duration: 1, text: "keep" }];
  p.music = [{ id: "music", start: 0, duration: 12, sourceStart: 0 }];
  m.deleteClips(p, ["b"], false);
  assert.deepEqual(m.gaps(p), [{ id: "c", start: 4, end: 8 }]);
  assert.equal(m.locate(p, 4), null);
  assert.equal(m.locate(p, 8).source, 8);
  assert.equal(m.transitionJoins(p).length, 0);
  assert.ok(m.timelineSnapPoints(p).includes(8));
  assert.equal(m.totalDuration(p), 12);
  const saved = JSON.parse(JSON.stringify(p));
  m.closeGap(saved, "c");
  assert.deepEqual(starts(saved), [0, 4]);
  assert.equal(saved.music[0].duration, 12);
  assert.equal(saved.subtitles[0].text, "keep");
  assert.equal(m.transitionJoins(saved).length, 1);
}
{
  const p = fixture();
  m.setObjectColors(p, ["take-recording", "sequence"], "#32d74b");
  assert.deepEqual(p.objectColors, { recording: "#32d74b", sequence: "#32d74b" });
  m.setObjectColors(p, ["sequence"], "");
  assert.deepEqual(p.objectColors, { recording: "#32d74b" });
  m.deleteClips(p, ["a", "c"], true);
  assert.deepEqual(starts(p), [0]);
  assert.equal(m.totalDuration(p), 4);
  m.deleteClips(p, ["b"], false);
  assert.equal(m.totalDuration(p), 0);
  p.gapEnd = 48.56; // Obsolete saved tail must not create an empty clip.
  assert.deepEqual(m.gaps(p), []);
  assert.equal(m.totalDuration(p), 0);
}
{
  const p = fixture();
  m.moveClips(p, ["b"], 6);
  assert.deepEqual(starts(p), [0, 6, 10]);
  m.moveClips(p, ["b"], 4.01, 0.02);
  assert.deepEqual(starts(p), [0, 4, 10]);
  m.moveClips(p, ["a", "b"], 16);
  assert.deepEqual(starts(p), [10, 16, 20]);
  assert.equal(m.locate(p, 1), null);
  assert.equal(m.videoDuration(p), 24);
  assert.equal(m.timelineContent(p).segments[1].start, 16);
}
{
  const p = fixture(),
    copy = m.copyTimeline(p, ["a"], []);
  m.deleteClips(p, ["b"], false);
  const filled = m.pasteTimeline(p, copy, 4).project;
  assert.deepEqual(starts(filled), [0, 4, 8]);
  const nearCut = m.pasteTimeline(p, copy, 8.003).project;
  assert.equal(nearCut.segments.length, 3);
  assert.throws(() => m.trimTimelineSegment(p, "a", 0, 0.003));
  assert.deepEqual(starts(m.setTimelinePlaybackRates(p, ["a"], 2)), [0, 8]);
}
const sub={kind:"subtitles",id:"text"};
function linked(){
  const p=fixture();
  p.subtitles=[{id:"text",start:5,duration:1,text:"linked"},{id:"free",start:5.5,duration:1,text:"free"}];
  p.zooms=[{id:"zoom",start:6,duration:1}];
  m.linkItems(p,[sub],"b");
  return p;
}
{
  const p=linked();
  m.moveVideoSelection(p,["b"],14,[sub]);
  assert.deepEqual(p.subtitles.map(x=>x.start),[15,5.5]);
  assert.equal(p.zooms[0].start,6);
  m.linkItems(p,[sub]);
  m.moveVideoSelection(p,["b"],18,[]);
  assert.equal(p.subtitles[0].start,15);
  assert.equal(m.owner(p,sub),undefined);
}
for(const ripple of [false,true]){
  const p=linked();
  m.insertBlock(p,[{...p.segments[0],id:"new"}],4,ripple);
  assert.deepEqual(starts(p),[0,4,8,12]);
  assert.deepEqual(p.subtitles.map(x=>x.start),[9,ripple?9.5:5.5]);
  assert.equal(p.zooms[0].start,ripple?10:6);
}
{
  const p=linked();
  const result=m.pasteTimeline(p,m.copyTimeline(p,["b"],[]),12);
  assert.equal(m.owner(result.project,result.selection[0]),result.clips[0]);
  assert.equal(m.owner(result.project,sub),"b");
  assert.equal(result.project.subtitles[2].start,13);
  const nested=m.nestCurrentTimeline(p,"links");
  assert.equal(nested.clipLinks,undefined);
  const reopened=m.openTimelineObject(JSON.parse(JSON.stringify(nested)),nested.timelineLibrary.objects[0].id);
  assert.equal(m.owner(reopened,sub),"b");
}
{
  const p=linked();
  m.insertBlock(p,[{...p.segments[0],id:"new"}],4.5,false);
  assert.equal(m.owner(p,sub),p.segments[3].id);
  assert.equal(p.subtitles[0].start,9);
  m.deleteClips(p,[p.segments[3].id],false);
  assert.equal(m.owner(p,sub),undefined);
  assert.equal(p.subtitles[0].start,9);
}
{
  const p=linked();
  m.linkGenerated(p,[{kind:"zooms",id:"zoom"}]);
  const n=m.retainTracks(p,m.setTimelinePlaybackRates(p,["a"],2));
  assert.deepEqual(n.subtitles.map(x=>x.start),[3,5.5]);
  assert.equal(n.zooms[0].start,4);
  assert.equal(n.zooms[0].duration,1);
}
console.log("Timeline gap and link checks passed");
