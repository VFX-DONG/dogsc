"""Compare paused foreground to the exact RGBA uploaded for animated output frames."""
from pathlib import Path
import subprocess, tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = """
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import SubtitleLayer from './src/SubtitleLayer';
import {newProject} from './src/model';
import {makeTitleCard} from './src/visualOverlays';
import {withSubtitleTrack} from './src/exportOverlays';
const width=608,height=1080;
const root=createRoot(document.body.appendChild(document.createElement('div')));
const images=new Map();let uploads=0;
window.__TAURI_INTERNALS__={invoke:async(cmd,args,opts)=>{
 if(cmd==='subtitle_images_present')return args.keys.map(()=>false);
 if(cmd==='prepare_subtitle_track')return args.entries;
 if(cmd==='store_subtitle_image'){
   uploads++;
   const h=opts.headers;
   images.set(h['x-key'],{rgba:new Uint8ClampedArray(args.buffer),w:+h['x-width'],h:+h['x-height']});
 }
}};
window.run=async(kind)=>{
 const p=newProject('Animation','sample.mp4',1,width,height);
 p.fps=60;
 if(kind==='title')p.overlays=[{...makeTitleCard(0,1),packId:'marker',enterDuration:.27,exitDuration:.2}];
 if(kind==='lyrics'){
   p.subtitleStyle={mode:'lyric',lyricScrollDuration:.4};
   p.subtitles=[{id:'a',start:0,duration:.337,text:'First'},{id:'b',start:.337,duration:.663,text:'Second'}];
 }
 if(kind==='keys'){
   p.keystrokeHud={enabled:true,packId:'doodle',holdDuration:.85,position:'bottom-center'};
   p.pointerEvents=[{time:.017,kind:'key',shortcut:true,label:'Ctrl + S'}];
 }
 const before=uploads;
 const start=performance.now();
 const entries=(await withSubtitleTrack(p,width,height)).exportSubtitleTrack;
 const cold=performance.now()-start,bytes=[...images.values()].reduce((n,i)=>n+i.rgba.length,0);
 const unique=images.size;
 if(uploads-before!==unique || bytes>=entries.length*width*height*4)throw Error('duplicate or uncropped uploads');
 const again=performance.now();
 const warm=(await withSubtitleTrack(p,width,height)).exportSubtitleTrack;
 const hot=performance.now()-again;
 if(uploads-before!==unique || JSON.stringify(warm)!==JSON.stringify(entries))throw Error('warm export mismatch');
 let worst=0,nonempty=0;
 for(let n=59;n>=0;n--){
   const time=n/60;
   flushSync(()=>root.render(<SubtitleLayer project={p} time={time} width={width} height={height} interactive={false}/>));
   const actual=document.querySelector('canvas.subtitle-layer').getContext('2d').getImageData(0,0,width,height).data;
   const entry=entries.find(e=>e.start<=time&&time<e.end);
   const expected=new Uint8ClampedArray(actual.length);
   if(entry){
     const {rgba,w,h}=images.get(entry.key);
     const x=Math.round(width*entry.rect[0]),y=Math.round(height*entry.rect[1]);
     for(let j=0;j<h;j++) expected.set(rgba.subarray(j*w*4,(j+1)*w*4),((j+y)*width+x)*4);
   }
   let diff=0,area=0;
   for(let i=0;i<actual.length;i+=4){
     const a=actual[i+3],b=expected[i+3];
     if(!a&&!b)continue;
     area++;
     diff+=Math.abs(a-b);
     for(let j=0;j<3;j++)diff+=Math.abs(a*actual[i+j]-b*expected[i+j])/255;
   }
   if(area)nonempty++;
   worst=Math.max(worst,diff/Math.max(1,4*area));
 }
 if(nonempty<40 || worst>1 || entries.length<12) throw Error(JSON.stringify({kind,worst,nonempty,entries:entries.length}));
 images.clear();
 return {kind,frames:60,entries:entries.length,unique,bytes,coldMs:Math.round(cold),warmMs:Math.round(hot),worstVisibleMAE:worst};
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js=Path(tmp)/'fixture.js'
    subprocess.run(['node',root/'node_modules/esbuild/bin/esbuild','--bundle','--loader=tsx','--jsx=automatic',
                    '--define:import.meta.env={}','--outfile='+str(js)],cwd=root,input=fixture.encode(),check=True)
    browser=pw.chromium.launch(channel='chrome')
    page=browser.new_page()
    page.route('http://localhost/**',lambda route:route.fulfill(body='<body></body>',content_type='text/html'))
    page.goto('http://localhost/')
    page.add_script_tag(path=js)
    for kind in ['title','lyrics','keys']:
        print(page.evaluate('k=>run(k)',kind))
    browser.close()
