// Run from windows/: node tests/timeline-geometry.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({entryPoints:["src/timelineGeometry.ts"],bundle:true,platform:"node",format:"esm",write:false});
const {pixelsPerSecond,timelineExtent,rulerTicks,segmentInsertionIndex,filmSamples,visibleFilm}=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`);
let count=0;
function check(name,fn){fn();count++;console.log(`PASS ${name}`);}
const segment=(id,duration,rate=1,start=0)=>({id,sourceStart:start,sourceDuration:duration,playbackRate:rate});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

check("append and trim change extent but never pixels per second",()=>{
  const pps=pixelsPerSecond(1.5),viewport=960;
  assert.equal(pps,96);
  assert.equal(timelineExtent(3,viewport,pps),10);
  assert.equal(timelineExtent(20,viewport,pps),22);
  assert.equal(timelineExtent(2,viewport,pps),10);
  for(const duration of [2,3,20]){const width=timelineExtent(duration,viewport,pps)*pps;assert.ok(width>=viewport);assert.ok(width>=duration*pps+2*pps);assert.equal(3*pps,288);}
  assert.equal(timelineExtent(0,0,pps),2);
  assert.equal(pixelsPerSecond(2),128);
});
check("ruler uses readable nice intervals with stable positions",()=>{
  for(const scale of [0.1,0.25,0.5,1,1.5,2,3,5,10]){
    const pps=pixelsPerSecond(scale),ticks=rulerTicks(100,pps);
    assert.equal(ticks[0].time,0);assert.equal(ticks[0].x,0);
    const interval=ticks[1].time,normalized=interval/10**Math.floor(Math.log10(interval));
    assert.ok([1,2,5].some(value=>Math.abs(value-normalized)<1e-8));
    assert.ok(interval*pps>=60-1e-8&&interval*pps<=150+1e-8);
    for(const tick of ticks){near(tick.x,tick.time*pps);assert.ok(tick.time<=100+1e-8);assert.match(tick.label,/^\d+:\d{2}(\.\d+)?$/);}
    const shorter=rulerTicks(10,pps);assert.deepEqual(shorter,ticks.slice(0,shorter.length));
  }
  const ticks=rulerTicks(61,pixelsPerSecond(5));
  assert.equal(ticks.find(tick=>tick.time===60).label,"01:00.0");
});
check("insertion compares original coordinates and returns the removed-array index",()=>{
  const clips=[segment("a",2),segment("b",4),segment("c",2),segment("d",2)],before=structuredClone(clips);
  // Original centers are a=1, b=4, c=7, d=9. Removing b must not move c's center to 3.
  assert.equal(segmentInsertionIndex(clips,"b",-1),0);
  assert.equal(segmentInsertionIndex(clips,"b",0.9),0);
  assert.equal(segmentInsertionIndex(clips,"b",1),1);
  assert.equal(segmentInsertionIndex(clips,"b",5),1);
  assert.equal(segmentInsertionIndex(clips,"b",6.99),1);
  assert.equal(segmentInsertionIndex(clips,"b",7),2);
  assert.equal(segmentInsertionIndex(clips,"b",100),3);
  assert.equal(segmentInsertionIndex(clips,"d",2),1);
  assert.equal(segmentInsertionIndex(clips,"a",8),2);
  assert.equal(segmentInsertionIndex([segment("one",3)],"one",100),0);
  assert.deepEqual(clips,before);
});
check("insertion uses output time after playback rate changes",()=>{
  const clips=[segment("a",8,4),segment("b",6,2),segment("c",2)];
  // Output intervals 0..2, 2..5, 5..7. c center remains 6 when moving a.
  assert.equal(segmentInsertionIndex(clips,"a",3.4),0);
  assert.equal(segmentInsertionIndex(clips,"a",3.5),1);
  assert.equal(segmentInsertionIndex(clips,"a",5.9),1);
  assert.equal(segmentInsertionIndex(clips,"a",6),2);
});
check("film cells stay fixed width for short and long clips",()=>{
  const short=filmSamples(segment("short",0.2,1,4),10,12.8);
  assert.equal(short.length,1);assert.equal(short[0].width,96);near(short[0].visibleWidth,12.8);near(short[0].sourceTime,4.1);
  const long=filmSamples(segment("long",5,1,2),20,320);
  assert.deepEqual(long.map(cell=>cell.left),[0,96,192,288]);
  assert.deepEqual(long.map(cell=>cell.visibleWidth),[96,96,96,32]);
  assert.ok(long.every(cell=>cell.width===96));near(long[0].sourceTime,2.75);near(long[3].sourceTime,6.75);
  assert.equal(filmSamples(segment("exact",3),3,192).length,2);
});
check("trim/rate map film samples into local source time without stretching cells",()=>{
  const full=filmSamples(segment("clip",8,1,1),20,512),trimmed=filmSamples(segment("clip",2,1,4),20,128),fast=filmSamples(segment("clip",8,2,1),20,256);
  assert.equal(full.length,6);assert.equal(trimmed.length,2);assert.equal(fast.length,3);
  assert.ok([...full,...trimmed,...fast].every(cell=>cell.width===96));
  near(trimmed[0].sourceTime,4.75);near(trimmed[1].sourceTime,5.75);near(fast[0].sourceTime,2.5);
  assert.ok(filmSamples(segment("clip",5,1,8),10,320).every(cell=>cell.sourceTime<=10));
  assert.deepEqual(filmSamples(segment("empty",0),0,0),[]);
});
check("invalid geometry is rejected before reaching CSS or a seek request",()=>{
  assert.throws(()=>pixelsPerSecond(0),RangeError);assert.throws(()=>pixelsPerSecond(NaN),RangeError);
  assert.throws(()=>timelineExtent(Infinity,200,64),RangeError);assert.throws(()=>rulerTicks(10,0),RangeError);
  assert.throws(()=>segmentInsertionIndex([segment("a",1)],"missing",0),RangeError);
  assert.throws(()=>filmSamples(segment("a",1),2,96,0),RangeError);
});
check("thumbnail strips only render cells near the viewport and keep their width",()=>{
  const samples=filmSamples(segment("long",600),600,600*96);
  assert.equal(samples.length,600);
  const cells=visibleFilm(samples,0,96*300,960);
  const images=cells.filter(cell=>cell.kind==="sample"),gaps=cells.filter(cell=>cell.kind==="gap");
  assert.ok(images.length<30&&images.length>=10,`rendered ${images.length} images`);
  assert.equal(gaps.length,2);
  assert.equal(cells.reduce((sum,cell)=>sum+(cell.kind==="gap"?cell.width:cell.sample.width),0),600*96);
  assert.ok(images.some(cell=>cell.sample.left===96*300));
  assert.ok(cells.every((cell,i)=>cells.findIndex(other=>other.key===cell.key)===i));
  // A clip that starts far right of the viewport collapses entirely into one spacer.
  assert.deepEqual(visibleFilm(samples,96*2000,0,960).map(cell=>cell.kind),["gap"]);
  // Without a measured viewport every cell is rendered, as before.
  assert.equal(visibleFilm(samples,0,0,0).filter(cell=>cell.kind==="sample").length,600);
});
console.log(`${count} timeline geometry checks passed.`);
