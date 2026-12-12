"""Exercise retained preview layers and slow, superseded child manifest swaps."""
from pathlib import Path
import subprocess, tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createOverlaySurface} from './src/overlaySurface';
import {chapterLayers} from './src/chapterLayers';
import {useNestedOverlayTracks} from './src/useNestedOverlayTracks';
import {newProject} from './src/model';
import {nestCurrentTimeline} from './src/timelineObjects';
const assert=(value,label)=>{if(!value)throw Error(label)};
window.run=async()=>{
 const target=document.createElement('canvas'), scene={}, surface=createOverlaySurface();
 let paints=0;
 const paint=(color,x)=>(ctx)=>{paints++;ctx.fillStyle=color;ctx.fillRect(x,0,10,48)};
 const inputs={graphics:[[1,paint('red',0)]],keys:[1,paint('blue',20)],captions:[1,paint('lime',30)]};
 const rail={bounds:{top:10,height:10},draw(ctx,t){ctx.fillStyle='white';ctx.fillRect(t,10,6,10)}};
 for(let i=0;i<120;i++)surface.draw(target,64,48,scene,0,rail,i%24,true,inputs);
 const rgb=(x,y)=>[...target.getContext('2d').getImageData(x,y,1,1).data].join();
 assert(paints===3,'continuous motion rasterized static contents');
 assert(rgb(0,11)==='255,0,0,255' && rgb(14,11)==='0,0,0,0','old head was not erased');
 assert(rgb(23,11)==='0,0,255,255' && rgb(30,2)==='0,255,0,255','stacking or dirty region');
 surface.draw(target,64,48,scene,0,null,0,true,{...inputs,keys:null});
 assert(rgb(23,11)==='0,0,0,0' && paints===3,'removed plane remained');
 surface.draw(target,64,48,scene,1,null,0,true,inputs);
 assert(paints===6,'asset invalidation');
 for(let i=0;i<30;i++)surface.draw(target,64,48,scene,1,null,0,true,{
   ...inputs,graphics:[...inputs.graphics,[i,paint('white',40)]]
 });
 assert(paints===36,'animated neighbour rerasterized held layers');
 surface.draw(target,64,48,scene,1,null,0,true,inputs);
 assert(rgb(40,0)==='0,0,0,0','removed graphic retained');
 const playback=document.createElement('canvas');
 surface.prime(playback,0);
 surface.draw(playback,64,48,scene,1,null,0,true,inputs);
 surface.draw(target,64,48,scene,1,null,0,false,inputs);
 assert(paints===36,'transport changes rebuilt static content');
 assert(playback.getContext('2d').getImageData(0,0,1,1).data[0]===255,'primed surface missing graphics');
 // Compare partial redraws with independent full recomposition, including
 // reverse seeks across chapter boundaries and translucent overlapping planes.
 for(const packId of ['doodle','galleryPop','marker',undefined]){
   const project={renderDuration:4,segments:[],chapterBar:{enabled:true,style:'steps',packId},
     markers:[0,.52,1.6,3].map((t,i)=>({id:String(i),number:i+1,name:'Scene '+i,outputTime:t,sourceTime:t}))};
   const plan=chapterLayers(project,960,540), a=document.createElement('canvas'), b=document.createElement('canvas');
   const retained=createOverlaySurface(),fresh=createOverlaySurface();
   const tint=(color,x)=>(ctx)=>{ctx.fillStyle=color;ctx.fillRect(x,0,450,540)};
   const layers={graphics:[[1,tint('#9721ce55',0)]],keys:[1,tint('#90eafe55',310)],captions:[1,tint('#00000055',500)]};
   for(const [i,t] of [0,.21,.51,.52,.99,3.99,1.62,.1,0].entries()){
     retained.draw(a,960,540,scene,0,plan,t,false,layers);
     fresh.draw(b,960,540,scene,i,plan,t,false,layers);
     const pixels=c=>new Uint32Array(c.getContext('2d').getImageData(0,0,960,540).data.buffer);
     const actual=pixels(a),expected=pixels(b);
     assert(actual.every((v,j)=>v===expected[j]),'partial redraw mismatch '+packId+' at '+t);
   }
 }
 const root=createRoot(document.body.appendChild(document.createElement('div')));
 const base=nestCurrentTimeline(newProject('Review','fixture.mp4',4,1920,1080),'child');
 const id=base.timelineLibrary.objects[0].id;
 const pending=new Map();
 const render=(child)=>new Promise(resolve=>pending.set(child.subtitles[0].text,resolve));
 let state;
 function Probe({project,path}){state=useNestedOverlayTracks(project,path,0,console.error,render);return null}
 function change(text,path='a'){
   const p=structuredClone(base);
   p.timelineLibrary.objects[0].content.subtitles=text?[{id:'cue',start:0,duration:2,text}]:[];
   flushSync(()=>root.render(<Probe project={p} path={path}/>));
 }
 async function until(test){for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,10))}throw Error('timeout '+test)}
 change('old');await until(()=>pending.has('old'));pending.get('old')('A');
 await until(()=>state.ready && state.tracks[id]==='A');
 change('slow');await until(()=>pending.has('slow'));
 assert(!state.ready && state.tracks[id]==='A','blank during rebuild');
 change('next');await until(()=>pending.has('next'));
 pending.get('next')('B');await until(()=>state.ready && state.tracks[id]==='B');
 pending.get('slow')('stale');await new Promise(r=>setTimeout(r,30));
 assert(state.tracks[id]==='B','late result overwrote new one');
 change('next','other');assert(!state.tracks[id],'cross-project leak');
 change('');assert(!state.tracks[id] && state.ready,'removal');
 root.unmount();
 return 'PASS 36 full/partial comparisons, 120 frames, static reuse, stacking, invalidation, nested replacement, stale cancellation and isolation';
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "fixture.js"
    subprocess.run(["node",root/"node_modules/esbuild/bin/esbuild","--bundle","--loader=tsx","--jsx=automatic",
                    "--define:import.meta.env={}","--outfile="+str(js)],cwd=root,input=fixture.encode(),check=True)
    browser=pw.chromium.launch(channel="chrome")
    page=browser.new_page()
    page.route("http://localhost/**",lambda r:r.fulfill(body="<body></body>",content_type="text/html"))
    page.goto("http://localhost/")
    page.add_script_tag(path=js)
    print(page.evaluate("run()"))
    browser.close()
