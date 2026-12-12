"""Compare direct chapter artwork to two static rail layers and independent sprites."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "packs.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild",
                    "--bundle", "--global-name=packLibrary", "--define:import.meta.env={}",
                    "--outfile=" + str(js)], cwd=root, check=True,
                   input=b'export {BUILTIN_PACK_MAP} from "./src/packaging/packs"; export {chapterLayers} from "./src/chapterLayers";')
    browser = pw.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page()
    page.add_script_tag(path=js)
    result = page.evaluate("""() => {
      let frames=0, maxMean=0, maxViewerMean=0;
      function check(ok, message) { if (!ok) throw Error(message); }
      for (const id of ["marker","gallery","galleryPop"]) {
        const pack=packLibrary.BUILTIN_PACK_MAP[id];
        for (const [width,height,position] of [[960,540,"top"],[540,960,"bottom"]]) {
          const canvas=()=>{
            const c=document.createElement("canvas");
            c.width=width; c.height=height;
            return c.getContext("2d",{willReadFrequently:true});
          };
          const pixels=ctx=>ctx.getImageData(0,0,width,height).data;
          for (const chapters of [[],[{index:0,start:0,end:1.25,title:"First"},
                                      {index:1,start:1.25,end:4,title:"Second"}]]) {
            const args={width,height,position,unit:height/1080,totalDuration:4,chapters,opacity:.8,fontSize:21};
            const project=duration=>({
              renderDuration:duration,segments:[],
              chapterBar:{enabled:true,packId:id,position,opacity:.8,fontSize:21,fillColor:pack.palette.accent},
              markers:chapters.map(c=>({id:String(c.index),name:c.title,number:c.index+1,
                outputTime:c.start,sourceTime:c.start})),
            });
            const plan=packLibrary.chapterLayers(project(4),width,height);
            const entries=[...plan.entries()];
            const long=[...packLibrary.chapterLayers(project(3600),width,height).entries()];
            check(entries.length===long.length,id+" layer count depends on duration");
            check(entries.length===(chapters.length?6:id==="gallery"?104:3),id+" unexpected layer count");
            const whole={start:0,end:4,filled:true};
            pack.renderChapterBar({...args,ctx:canvas(),time:0,pass:whole});
            const [left,right]=whole.edge;
            for (const {start,end} of chapters.length ? chapters : [whole]) {
              const pass={start,end,filled:false};
              const empty=canvas(),full=canvas();
              pack.renderChapterBar({...args,ctx:empty,time:start,pass});
              pass.filled=true;
              pack.renderChapterBar({...args,ctx:full,time:start,pass});
              const last=canvas();
              pack.renderChapterBar({...args,ctx:last,time:end-1e-6,pass});
              check(last.canvas.toDataURL()===full.canvas.toDataURL(),id+" static artwork changed");
              check(Boolean(pass.counter)===(id==="gallery"&&!chapters.length),"counter");
              check(Boolean(pass.head.bounce)===(id==="galleryPop"),"skater");
              for (const f of [0,.005,.125,.375,.625,.875,.995]) {
                const time=start+f*(end-start);
                const x=pass.edge[0]+f*(pass.edge[1]-pass.edge[0]);
                const hx=pass.head.x[0]+f*(pass.head.x[1]-pass.head.x[0]);
                check(Math.abs(x-(left+(right-left)*time/4))<1e-6 && x===hx,id+" nonlinear");
                const direct=canvas(),layers=canvas();
                pack.renderChapterBar({...args,ctx:direct,time});
                const cut=Math.round(x);
                layers.drawImage(full.canvas,0,0,cut,height,0,0,cut,height);
                layers.drawImage(empty.canvas,cut,0,width-cut,height,cut,0,width-cut,height);
                if (pass.counter) {
                  const c=pass.counter;
                  layers.save();
                  layers.beginPath(); layers.rect(c.x,c.y,c.width,c.height); layers.clip();
                  c.paint(layers,time); layers.restore();
                }
                const b=pass.head.bounce;
                if (b) {
                  const wave=Math.sin(2*Math.PI*b.hz*time);
                  layers.translate(hx,b.y-Math.abs(wave)*b.amplitude);
                  layers.rotate(wave*b.tilt);
                  layers.translate(-hx,-b.y);
                }
                pass.head.paint(layers,hx);
                const viewer=canvas();
                plan.draw(viewer,time);
                const a=pixels(direct),d=pixels(layers),v=pixels(viewer);
                let error=0, viewerError=0, count=0;
                for(let i=0;i<a.length;i+=4) {
                  if(!a[i+3]&&!d[i+3]&&!v[i+3])continue;
                  count++;
                  error+=Math.abs(a[i+3]-d[i+3]);
                  viewerError+=Math.abs(a[i+3]-v[i+3]);
                  for(let j=0;j<3;j++){
                    error+=Math.abs(a[i+j]*a[i+3]-d[i+j]*d[i+3])/255;
                    viewerError+=Math.abs(a[i+j]*a[i+3]-v[i+j]*v[i+3])/255;
                  }
                }
                const mean=error/(4*count);
                const viewerMean=viewerError/(4*count);
                check(mean<.35,id+" layer mismatch "+mean+" at "+time);
                check(viewerMean<1.5,id+" viewer mismatch "+viewerMean+" at "+time);
                maxMean=Math.max(mean,maxMean);
                maxViewerMean=Math.max(viewerMean,maxViewerMean);
                frames++;
              }
            }
          }
        }
      }
      return {frames,maxMean,maxViewerMean};
    }""")
    print(result)
    browser.close()
