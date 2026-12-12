import assert from 'node:assert/strict';
import { build } from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`export * from './src/timelineObjects'; export * from './src/exportQueue'; export * from './src/mediaLibrary'; export * from './src/unusedMaterials'; export {newProject,totalDuration} from './src/model';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',write:false});
const api=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
let count=0;const test=async(name,fn)=>{await fn();console.log(`PASS ${name}`);count++;};
const fresh=()=>api.normalizeTimelineProject(api.newProject('产品演示','C:/raw.mp4',10,1920,1080));
function addObject(p,name,segments=p.segments){
 const doc={...p,segments:structuredClone(segments)},object=api.newTimelineObject(doc,name);
 p.timelineLibrary ||= {objects:[]};p.timelineLibrary.objects.push(object);
 return [api.replaceTimelineRender(p,api.renderedTimelineSource(api.newProject(name,`C:/cache/${object.id}.mp4`,api.totalDuration(doc),1920,1080),object)),object.id];
}
const segment=(id,duration=10)=>({id:Math.random().toString(),sourceId:id,sourceStart:0,sourceDuration:duration,playbackRate:1});
await test('navigation follows actual callers, survives saves, remembers views and skips removed ancestors',()=>{
 let p,a,b,c;
 [p,a]=addObject(fresh(),'A');
 [p,b]=addObject(p,'B');
 [p,c]=addObject(p,'C');
 const view=time=>({time,scale:2,left:40,top:9,clip:'sample'});
 p=api.openTimelineObject(p,a,view(1));
 p=api.openTimelineObject(p,b,view(2));
 p=api.openTimelineObject(p,c,view(3));
 p=JSON.parse(JSON.stringify(api.syncTimelineSources(api.commitActiveTimeline(p))));
 assert.equal(api.timelineParent(p).id,b);
 p=api.openTimelineObject(p,b,view(4),true);
 assert.deepEqual(api.timelineView(p),view(3));
 assert.equal(api.timelineParent(p).id,a);
 p=api.openTimelineObject(p,null,view(5));
 assert.deepEqual(api.timelineView(p),view(1));
 p=api.openTimelineObject(p,c,view(6));
 assert.deepEqual(api.timelineView(p),view(4));
 assert.equal(api.timelineParent(p),undefined);
 p=api.openTimelineObject(p,b,view(7));
 p=api.openTimelineObject(p,a,view(8));
 p.timelineLibrary.objects=p.timelineLibrary.objects.filter(o=>o.id!==b);
 assert.equal(api.timelineParent(p).id,c);
 p=api.openTimelineObject(p,c,view(9),true);
 assert.equal(api.timelineParent(p),undefined);
 assert.deepEqual(api.timelineView(p),view(7));
 p=api.openTimelineObject(p,a,view(10));
 p=api.openTimelineObject(p,c,view(11));
 assert.equal(api.timelineParent(p).id,a);
 p=api.openTimelineObject(p,a,view(12),true);
 assert.equal(api.timelineParent(p).id,c);
 p=api.openTimelineObject(p,c,view(13),true);
 assert.deepEqual(api.timelineView(p),view(10),'revisiting from the library preserves each caller position');
 delete p.timelineLibrary.parents;
 delete p.timelineLibrary.views;
 assert.equal(api.timelineParent(p),undefined);
 assert.equal(api.timelineView(p),undefined);
 assert.equal(api.openTimelineObject(p,null).timelineLibrary.activeId,undefined);
});
await test('timeline posters follow nested trims and speed to the matching source frame',()=>{
 const p=fresh(),source=p.sources[0];
 p.sources.push({...source,id:'child',sourcePath:'',libraryKind:'timeline'});
 p.timelineLibrary={objects:[
   {id:'parent',content:{segments:[{...segment('child'),sourceStart:2}]}},
   {id:'child',content:{segments:[segment(source.id,1),{...segment(source.id),sourceStart:3,playbackRate:2}]}}
 ]};
 const previews={[source.sourcePath]:{thumbnails:Array.from({length:10},(_,i)=>String(i))}};
 assert.equal(api.timelinePoster(p,'parent',previews),'5');
 assert.equal(api.timelinePoster(p,'child',{}),undefined);
 const frame=api.timelineFrames(p,previews);
 assert.equal(frame('parent',1),'7','film cells follow both nested clocks');
 p.timelineLibrary.objects[1].content.segments[1].start=3;
 const spaced=api.timelineFrames(p,previews,{child:'cover'});
 assert.equal(spaced('child',2),undefined,'do not paint the next clip over a gap');
 assert.equal(spaced('child',4),'5');
 assert.equal(api.timelineFrames(p,{}, {parent:'cover'})('parent',2),'cover');

});
await test('built-in categories and explicit root placement',()=>{
 const p=fresh(),id=p.sources[0].id;assert.deepEqual(api.libraryFolders(p).map(f=>f.name),['屏幕录制','时间轨道']);
 assert.equal(api.folderOf(p,id,api.RECORDINGS_FOLDER),api.RECORDINGS_FOLDER);
 assert.equal(api.folderOf(api.moveToFolder(p,[id],null),id,api.RECORDINGS_FOLDER),null);
 assert.equal(api.folderOf(api.moveToFolder(p,[id],api.TIMELINES_FOLDER),id),api.TIMELINES_FOLDER);
 assert.equal(api.libraryFolders(api.deleteFolder(p,api.RECORDINGS_FOLDER)).length,2);
});
await test('editable clips and mixed audio are preserved; cleanup keeps objects and inputs',()=>{
 let p=fresh();p.music=[{id:'m',sourcePath:'C:/music.wav',start:0,duration:10}];p.subtitles=[{id:'s',text:'字幕',start:0,duration:2}];
 const [next,id]=addObject(p,'章节一'),source=next.sources.find(s=>s.id===id),content=api.timelineObjects(next)[0].content;
 assert.equal(source.audio.systemVolume,1);assert.equal(source.libraryKind,'timeline');
 assert.deepEqual(content.music,p.music);assert.deepEqual(content.subtitles,p.subtitles);
 p.segments[0].sourceDuration=2;assert.equal(content.segments[0].sourceDuration,10);
 assert.deepEqual(api.unusedMaterialIds(next,[]),[]);
});
await test('reopen repeatedly and preserve main timeline across JSON reload',()=>{
 let [p,id]=addObject(fresh(),'章节');const original=structuredClone(p.segments);
 p=api.openTimelineObject(p,id);p.segments[0].sourceDuration=4;p=api.commitActiveTimeline(p);
 p=api.openTimelineObject(JSON.parse(JSON.stringify(p)),null);
 assert.deepEqual(p.segments,original);assert.equal(p.timelineLibrary.activeId,undefined);
 p=api.openTimelineObject(p,id);assert.equal(p.segments[0].sourceDuration,4);assert.equal(api.timelineObjects(p)[0].revision,2);
});
await test('native JSON key ordering does not create a false edit',()=>{
 let [p,id]=addObject(fresh(),'A');p=api.openTimelineObject(p,id);
 const object=api.timelineObjects(p)[0];object.content=Object.fromEntries(Object.entries(object.content).reverse());
 assert.equal(api.sameTimelineContent(object.content,api.timelineContent(p)),true);
 const next=api.commitActiveTimeline(p);assert.equal(api.timelineObjects(next)[0].revision,1);
});
await test('direct and indirect cycle rejection is non-mutating',()=>{
 let [p,a]=addObject(fresh(),'A');let b;[p,b]=addObject(p,'B',[segment(a)]);
 const opened=api.openTimelineObject(p,a),before=JSON.stringify(opened);
 assert.throws(()=>api.assertTimelineInsertion(opened,a),/循环/);assert.throws(()=>api.assertTimelineInsertion(opened,b),/循环/);
 assert.equal(JSON.stringify(opened),before);api.assertTimelineInsertion(api.openTimelineObject(p,b),a);
});
await test('child updates propagate through all parents and resize full references',()=>{
 let [p,a]=addObject(fresh(),'A');let b,c;[p,b]=addObject(p,'B',[segment(a)]);[p,c]=addObject(p,'C',[segment(b)]);
 p.segments=[segment(c)];p=api.openTimelineObject(p,a);p.segments[0].sourceDuration=6;p=api.commitActiveTimeline(p);assert.deepEqual(api.affectedTimelines(p,a),[a,b,c]);
 p=api.replaceTimelineRender(p,api.renderedTimelineSource(api.newProject('A','C:/cache/a-v2.mp4',6,1280,720),api.timelineObjects(p).find(o=>o.id===a)));
 assert.equal(api.objectProject(p,b).segments[0].sourceDuration,6);
 for(const id of [b,c]) { const obj=api.timelineObjects(p).find(o=>o.id===id),doc=api.objectProject(p,id);p=api.replaceTimelineRender(p,api.renderedTimelineSource(api.newProject(obj.name,`C:/cache/${id}-v2.mp4`,api.totalDuration(doc),1280,720),obj)); }
 p=api.openTimelineObject(p,null);assert.equal(p.segments[0].sourceDuration,6);assert.equal(p.sources.find(s=>s.id===a).sourcePath,'');
});
await test('shortening a child clamps held samples but never shortens the parent hold',()=>{
 let [p,a]=addObject(fresh(),'Held');
 p.segments=[{...segment(a,12),freeze:true,sourceStart:8}];
 p.stickers=[{id:'hold',mediaSourceId:a,mediaSourceStart:9,mediaFrozen:true,start:0,duration:14}];
 const child=api.timelineObjects(p)[0];
 child.content.segments[0].sourceDuration=3;
 const resized=api.syncTimelineSources(p);
 assert.equal(resized.segments[0].sourceDuration,12);
 assert.equal(resized.stickers[0].duration,14);
 assert.ok(resized.segments[0].sourceStart<3 && resized.segments[0].sourceStart>2.9);
 assert.equal(resized.stickers[0].mediaSourceStart,resized.segments[0].sourceStart);
 const source=p.sources[0];
 child.content.segments[0].freeze=true;
 child.content.segments[0].sourceStart=2;
 const frame=api.timelineFrames(p,{[source.sourcePath]:{thumbnails:Array.from({length:10},(_,i)=>String(i))}});
 assert.equal(frame(a,0),frame(a,2.8),'a held sample must not drift in the filmstrip');
});
await test('a shortened child leaves one visible frame in fast trimmed instances',()=>{
 let [p,a]=addObject(fresh(),'Fast');
 p.segments=[{...segment(a,3),sourceStart:7,playbackRate:4}];
 api.timelineObjects(p)[0].content.segments[0].sourceDuration=5;
 const resized=api.syncTimelineSources(p);
 const clip=resized.segments[0];
 assert.ok(clip.sourceDuration/clip.playbackRate+1e-9>=1/p.fps);
 assert.ok(clip.sourceStart+clip.sourceDuration<=5+1e-9);
 assert.equal(clip.playbackRate,4);
 p.stickers=[{id:'fast',mediaSourceId:a,mediaSourceStart:7,mediaRate:4,start:0,duration:.75}];
 api.timelineObjects(p)[0].content.segments[0].sourceDuration=1/p.fps;
 const short=api.syncTimelineSources(p);
 assert.equal(short.segments[0].playbackRate,1);
 assert.equal(short.stickers[0].mediaRate,1);
 assert.ok(Math.abs(short.segments[0].sourceDuration-1/p.fps)<1e-9);
 assert.ok(Math.abs(short.stickers[0].duration-1/p.fps)<1e-9);
});
await test('shortened children clamp trims and move following effects',()=>{
 let [p,a]=addObject(fresh(),'A');let b;[p,b]=addObject(p,'B',[{...segment(a,3),sourceStart:7},segment(p.sources[0].id)]);
 api.timelineObjects(p).find(o=>o.id===b).content.subtitles=[{id:'caption',start:3,duration:10,text:'after'}];
 p=api.replaceTimelineRender(p,api.renderedTimelineSource(api.newProject('A','C:/new.mp4',5,1920,1080),api.timelineObjects(p).find(o=>o.id===a)));
 const parent=api.objectProject(p,b),clip=parent.segments[0];assert.ok(clip.sourceDuration>0);assert.ok(clip.sourceStart+clip.sourceDuration<=5);assert.ok(parent.subtitles[0].start<3);
});
await test('export uses editable contents and individual timeline names',()=>{
 let [p,a]=addObject(fresh(),'A');let b;[p,b]=addObject(p,'B');const tasks=api.timelineExportTasks(p,[b,a,b]);
 assert.deepEqual(tasks.map(t=>t.name),['B','A']);assert.deepEqual(tasks[0].project.segments,api.timelineObjects(p)[1].content.segments);
 assert.throws(()=>api.timelineExportTasks(p,['missing']));assert.throws(()=>api.timelineObjectName(p,' A '));assert.throws(()=>api.timelineObjectName(p,'bad/name'));
});
await test('queue is serial and cancel prevents next encode',async()=>{
 const run={cancelled:false,jobId:'',index:0,total:3,label:''},events=[];let active=0;
 await api.runExportQueue([1,2,3],run,async n=>{assert.equal(active++,0);events.push(n);await Promise.resolve();active--;if(n===2)run.cancelled=true;});assert.deepEqual(events,[1,2]);
});
await test('failure stops remaining work while retaining completed results',async()=>{
 const run={cancelled:false,jobId:'',index:0,total:3,label:''},done=[];
 await assert.rejects(api.runExportQueue([1,2,3],run,async n=>{if(n===2)throw Error('encoder failed');done.push(n);}));assert.deepEqual(done,[1]);
});
console.log(`${count} timeline object checks passed.`);


await test('virtual sources and multi-level duration updates require no rendered file',()=>{
 let [p,a]=addObject(fresh(),'A');let b;[p,b]=addObject(p,'B',[segment(a)]);
 p.segments=[segment(b)];p=api.openTimelineObject(p,a);p.segments[0].sourceDuration=4.123456789;
 p=api.syncTimelineSources(api.commitActiveTimeline(p));p=api.openTimelineObject(p,null);
 assert.equal(p.segments[0].sourceDuration,4.123456789);
 for(const id of [a,b]) { const source=p.sources.find(s=>s.id===id);assert.equal(source.sourcePath,'');assert.equal(source.duration,4.123456789); }
 assert.equal(api.objectProject(p,a).segments[0].sourceDuration,4.123456789);
});
