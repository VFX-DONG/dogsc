import React from 'react';
import {TextRail} from '../../src/editor/panels/TextRail';
import {createRoot} from 'react-dom/client';
import App from '../../src/App';
import {newProject} from '../../src/model';
import {writeSession,readSession} from '../../src/editorSession';
import {installFocusRelease} from '../../src/ui/focusRelease';
import '../../src/styles/index';
import {toSrt,parseSrt} from '../../src/subtitles';
import {formatChapterDirectory} from '../../src/chapterBar';
import {makeRedaction} from '../../src/effectFactory';
import {makeCallout} from '../../src/visualOverlays';
window.outputs=()=>{
 const p=readSession().project;
 const srt=toSrt(p.subtitles);
 return {srt,texts:parseSrt(srt).map(s=>s.text),directory:formatChapterDirectory(p)};
};
installFocusRelease();
localStorage.setItem('dogsc-onboarding-v1','done');
const project=newProject('测试','x.mp4',60,1920,1080);
project.subtitles=[0,5,10,15].map((start,i)=>({id:'s'+i,start,duration:3,text:i===3?'  ':'字幕'+i,transition:0}));
project.markers=[1,5,10].map((sourceTime,i)=>({id:'m'+i,sourceTime,number:i+1,name:'书签'+i}));
if(location.hash==="#markers-only" || location.hash==="#empty"){
 project.segments=[];
 project.markers=[];
 if(location.hash==="#empty")project.subtitles=[];
}
if(location.hash==="#tracks"){
 project.segments[0].sourceDuration=3600;
 project.duration=3600;
 project.subtitles=Array.from({length:600},(_,i)=>({id:"s"+i,start:i*6,duration:3,text:"字幕"+i,transition:0}));
 project.overlays=Array.from({length:40},(_,i)=>({...makeCallout(1,3600),id:"o"+i,start:1+i*.01,duration:4}));
 project.zooms=[{id:"z",start:1,duration:3,scale:1.6,x:.5,y:.5,transition:.2,exitDuration:.2,origin:"manual"}];
 localStorage.setItem("dogsc-track-order-v3",JSON.stringify(["subtitles","zooms","screenMotions","stickers","redactions","music","cameraMotions"]));
}
if(location.hash==="#outputs"){
 project.overlays=[{...makeCallout(1,60),text:"独立图文"}];
 project.chapterBar={enabled:true};
 project.subtitles=project.subtitles.slice(0,3);
}
if(location.hash==="#follow"){
 project.subtitles=[];project.markers=[];
 project.redactions=[{...makeRedaction(1,60),id:"mask",duration:3,style:"solid"}];
 project.overlays=[{...makeCallout(1,60),id:"guide",duration:3,attachToScreen:false}];
 project.disabledTracks=["cameraMotions"];
}
if(location.hash!=="#reopen")writeSession({project,projectPath:null,time:2,savedAt:Date.now()});
window.read=readSession;
const root=createRoot(document.getElementById('root'));
if(location.hash==="#rail"){
 let time=0;
 const listeners=new Set<()=>void>();
 const clock={getSnapshot:()=>time,subscribe:(cb:()=>void)=>{listeners.add(cb);return ()=>listeners.delete(cb)}};
 const rows=Array.from({length:50},(_,i)=>({id:String(i),start:i,duration:1}));
 const list=React.createRef<HTMLDivElement>();
 window.tick=(t:number)=>{time=t;listeners.forEach(fn=>fn())};
 window.showRail=(seekVersion:number,playing=true)=>root.render(
   <div ref={list} id="rail-test" style={{height:160,overflowY:"auto",position:"relative"}}>
    <TextRail list={list} rows={rows} tools={{clock,playing,seekVersion}} tab="subtitles"/>
    {rows.map(r=><div key={r.id} className="text-compact-row" style={{height:42}}><textarea defaultValue={r.id}/></div>)}
   </div>);
 window.showRail(0);
}else root.render(<React.StrictMode><App startup={{kind:'resume'}}/></React.StrictMode>);
