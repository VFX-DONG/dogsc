"""Drive the real foreground and playhead subscribers at synthetic 120 Hz.
The test measures same-callback updates and React commits, not scan-out FPS.
"""
import subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import React,{Profiler} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {PlaybackHead,PlaybackTime} from './src/PlaybackPosition';
import {createPlaybackClock} from './src/playbackClock';
import SubtitleLayer from './src/SubtitleLayer';
import {newProject,timecode} from './src/model';
import {activeIndex} from './src/activeIndex';

window.run=async()=>{
  const items=[{start:1,duration:1},{start:0,duration:3},{start:1,duration:0},{start:2,duration:1}];
  const index=activeIndex(items);
  for(const t of [0,1,2,3,2,1.99,.01,1,0]){
    const expected=items.flatMap((v,i)=>t>=v.start&&t<v.start+v.duration?[i]:[]);
    if(String(index(t))!==String(expected))throw Error('overlap order or reverse boundary at '+t);
  }
  const clock=createPlaybackClock(), root=createRoot(document.body.appendChild(document.createElement('div')));
  let project=newProject('Clock','fixture.mp4',600,1920,1080);
  project.subtitles=Array.from({length:6000},(_,i)=>({id:String(i),start:i/10,duration:.1,text:'Step '+i}));
  project.markers=Array.from({length:60},(_,i)=>({id:String(i),number:i+1,name:'Chapter '+i,outputTime:i*10,sourceTime:i*10}));
  project.chapterBar={enabled:true,style:'steps'};
  let commits=0;
  const show=(playing,time=0)=>flushSync(()=>root.render(<Profiler id="clock" onRender={()=>commits++}>
    <PlaybackHead clock={clock} duration={600} pps={120}/>
    <PlaybackTime clock={clock} duration={600}/>
    <SubtitleLayer project={project} width={960} height={540} clock={clock} playing={playing} time={time} interactive={false}/>
  </Profiler>));
  show(false);
  await document.fonts.ready;
  await new Promise(requestAnimationFrame);
  const initial=document.querySelector('.subtitle-layer');
  const until=async test=>{
    const end=performance.now()+3000;
    while(!test()){
      if(performance.now()>end)throw Error('paused warmup timeout');
      await new Promise(requestAnimationFrame);
    }
  };
  await until(()=>document.querySelector('.subtitle-layer')!==initial);
  if(clock.getSnapshot()!==0)throw Error('warmup changed time');
  // Seek during warmup. Any pending warm draw must be cancelled immediately.
  show(false,.5);
  if(document.querySelector('.subtitle-layer')!==initial)throw Error('warmup blocked a seek');
  await until(()=>document.querySelector('.subtitle-layer')!==initial);
  await until(()=>document.querySelector('.subtitle-layer')===initial);
  show(true);
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  const canvas=document.querySelector('.subtitle-layer'),cap=document.querySelector('[role=slider]');
  let paints=0,late=0;
  const ctx=canvas.getContext('2d'), clear=ctx.clearRect.bind(ctx);
  ctx.clearRect=(...args)=>{paints++;return clear(...args)};
  commits=0;
  const durations=[];
  for(let i=1;i<=120;i++){
    const before=paints,start=performance.now();
    flushSync(()=>clock.set(i/120));
    durations.push(performance.now()-start);
    if(paints===before || Number(cap.getAttribute('aria-valuenow'))!==i/120 ||
       !document.querySelector('.time-display').textContent.startsWith(timecode(i/120)))late++;
  }
  const result={commits,paints,late,totalMs:durations.reduce((a,b)=>a+b,0),p95:durations.sort((a,b)=>a-b)[113]};
  show(false,.5);
  const still=document.querySelector('.subtitle-layer');
  const snapshot=()=>still.toDataURL();
  const before=snapshot();
  clock.set(2);
  if(snapshot()!==before)throw Error('old playback listener repainted paused frame');
  project={...project,subtitles:project.subtitles.map((s,i)=>i===5?{...s,text:'Edited'}:s)};
  show(false,.5);
  if(snapshot()===before)throw Error('paused edit did not repaint');
  show(true);
  const active=document.querySelector('.subtitle-layer');
  clock.set(1);
  if(active===still)throw Error('playback surface did not resume');
  root.unmount();
  return result;
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js=Path(tmp)/'clock.js'
    subprocess.run(['node',root/'node_modules/esbuild/bin/esbuild','--bundle','--loader=tsx','--jsx=automatic',
        '--define:import.meta.env={}','--outfile='+str(js)],cwd=root,input=fixture.encode(),check=True)
    browser=pw.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page()
    page.route('http://localhost/**',lambda r:r.fulfill(body='<body/>',content_type='text/html'))
    page.goto('http://localhost/')
    page.add_script_tag(path=js)
    result=page.evaluate('run()')
    print(result)
    assert result['commits']==0 and result['paints']==120 and result['late']==0
    browser.close()
