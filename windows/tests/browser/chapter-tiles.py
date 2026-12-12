"""Check decoded rail footprint and exact split-tile reconstruction with Chrome."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "rail.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild",
                    "--bundle", "--global-name=api", "--define:import.meta.env={}",
                    "--outfile=" + str(js)], cwd=root, check=True,
                   input=b'export {chapterLayers} from "./src/chapterLayers"; export {drawChapterBar} from "./src/chapterBar";')
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page()
    page.add_script_tag(path=js)
    for pack in ("doodle", "marker", "acid", "gallery", "galleryPop", "zine", "steps"):
        for scale in ([1, 2] if pack == "doodle" else [1]):
            print(pack, scale, page.evaluate("""([pack,scale]) => {
              const n=pack==="doodle"?60:8, width=1920, height=1080, w=width*scale, h=height*scale;
              const project={renderDuration:120,segments:[],
                chapterBar:{enabled:true,style:"steps",packId:pack==="steps"?undefined:pack,
                  position:"bottom",opacity:.86,fontSize:21,fillColor:"#3399ff",sticker:"none"},
                markers:Array.from({length:n},(_,i)=>({id:String(i),number:i+1,name:"章节"+i,
                  outputTime:i*120/n,sourceTime:i*120/n}))};
              const plan=api.chapterLayers(project,width,height,scale);
              const {top,height:band}=plan.bounds;
              const canvas=()=>{
                const c=document.createElement("canvas");
                c.width=w; c.height=band*scale;
                const ctx=c.getContext("2d",{willReadFrequently:true});
                ctx.setTransform(scale,0,0,scale,0,-top*scale);
                return ctx;
              };
              function pixels(ctx) {
                return new Uint32Array(ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height).data.buffer);
              }
              function croppedBytes(ctx){
                const a=pixels(ctx), width=ctx.canvas.width;
                let l=width,r=0,t=a.length,b=0;
                for(let i=0;i<a.length;i++) if(a[i]>>>24){
                  l=Math.min(l,i%width);r=Math.max(r,i%width+1);
                  t=Math.min(t,Math.floor(i/width));b=Math.max(b,Math.floor(i/width)+1);
                }
                return Math.max(0,r-l)*Math.max(0,b-t)*4;
              }
              const seen=new Map(), entries=[], original=canvas();
              let bytes=0, oldBytes=0, maxActive=0, checked=0;
              for(const e of plan.entries()){
                if(!seen.has(e.key)){
                  const size=croppedBytes(e.image.getContext("2d"));
                  bytes+=size;
                  if(!e.key.startsWith("tile:"))oldBytes+=size;
                  seen.set(e.key,e.image);
                }
                entries.push({...e,image:seen.get(e.key)});
              }
              const direct=canvas(),actual=canvas();
              for(let i=0;i<n;i++){
                const start=i*120/n,end=(i+1)*120/n;
                // Previous export stored two complete strips per chapter.
                for(const filled of [true,false]){
                  original.clearRect(0,top,width,band);
                  api.drawChapterBar(original,project,(start+end)/2,width,height,{start,end,filled});
                  oldBytes+=croppedBytes(original);
                }
                for(const t of [start,start+(end-start)*.47]){
                  const layers=entries.filter(e=>e.start<=t && t<e.end);
                  maxActive=Math.max(maxActive,layers.length);
                  // Independent full-width pass pair. Exclude the freely moving
                  // head, covered separately by native MP4 motion tests.
                  direct.clearRect(0,top,width,band);
                  for(const filled of [true,false]){
                    original.clearRect(0,top,width,band);
                    const pass={start,end,filled};
                    api.drawChapterBar(original,project,t,width,height,pass);
                    const [a,b]=pass.edge;
                    const edge=Math.ceil(scale*(a+(b-a)*(t-start)/(end-start))-.5);
                    const x=filled?0:edge,size=filled?edge:w-edge;
                    direct.drawImage(original.canvas,x,0,size,band*scale,x/scale,top,size/scale,band);
                  }
                  actual.clearRect(0,top,width,band);
                  for(const e of layers){
                    if(!e.key.startsWith("tile:"))continue;
                    actual.save();
                    if(e.motion){
                      const m=e.motion;
                      const x=Math.ceil(scale*width*(m.from+(m.to-m.from)*(t-e.start)/(e.end-e.start))-.5)/scale;
                      actual.beginPath();
                      actual.rect(m.kind==="left"?0:x,0,m.kind==="left"?x:width-x,height);
                      actual.clip();
                    }
                    actual.drawImage(e.image,e.rect[0]*width,e.rect[1]*height,e.rect[2]*width,e.rect[3]*height);
                    actual.restore();
                  }
                  const a=pixels(direct),b=pixels(actual);
                  let mismatch=0;
                  for(let j=0;j<a.length;j++)if(a[j]!==b[j])mismatch++;
                  if(mismatch)throw Error(pack+" "+t+" mismatched pixels "+mismatch);
                  checked++;
                }
              }
              if(pack==="doodle" && bytes>oldBytes*.25)throw Error("dense rail reuse regressed");
              if(maxActive>25)throw Error("too many simultaneous tile draws");
              return {checked,maxActive,unique:seen.size,oldMiB:oldBytes/1048576,newMiB:bytes/1048576};
            }""", [pack, scale]), flush=True)
    browser.close()
