"""Compare direct pack painting with independently composed reveal and sprite layers."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = r"""
import {getStylePack} from './src/packaging/registry';
window.verify=(id,width,position,starts)=>{
  const height=540, unit=.5, totalDuration=4;
  const chapters=starts.map((start,index)=>({
    start,index,end:starts[index+1]??totalDuration,title:'测试 '+index
  }));
  const cuts=new Set([0,totalDuration,...starts]);
  if(id==='doodle')for(const t of starts)for(const dt of [-.35,.35]){
    if(t+dt>0 && t+dt<totalDuration)cuts.add(t+dt);
  }
  const times=[...cuts].sort((a,b)=>a-b);
  const pack=getStylePack(id);
  const canvas=(w=width)=>{
    const c=document.createElement('canvas');
    c.width=w;c.height=height;
    return c.getContext('2d',{willReadFrequently:true});
  };
  const draw=(ctx,time,pass)=>pack.renderChapterBar({
    ctx,width,height,unit,position,time,totalDuration,chapters,opacity:.79,fontSize:22,pass
  });
  const reference=canvas(), composed=canvas();
  let frames=0,worst=0,origin,speed;
  for(let i=1;i<times.length;i++){
    const start=times[i-1],end=times[i],mid=(start+end)/2;
    const layers=[false,true].map(filled=>{
      const pass={start,end,filled},ctx=canvas();
      const box=draw(ctx,mid,pass);
      return {ctx,pass,box};
    });
    const {pass:{edge,head},box}=layers[1];
    origin??=edge[0];
    speed??=(edge[1]-edge[0])/(end-start);
    if(!(speed>0) || Math.abs(edge[0]-origin-start*speed)>1e-5 ||
       Math.abs(edge[1]-origin-end*speed)>1e-5)throw Error(id+' nonlinear rail');
    const sprite=canvas(180);
    head?.paint(sprite,90);
    for(const q of [0,.17,.51,.93,...(i===times.length-1?[1]:[])]){
      const t=start+(end-start)*q, edgeX=Math.round(edge[0]+(edge[1]-edge[0])*q);
      for(const ctx of [reference,composed])ctx.clearRect(0,0,width,height);
      draw(reference,t);
      for(const {ctx,pass} of layers){
        composed.save();
        composed.beginPath();
        composed.rect(pass.filled?0:edgeX,0,pass.filled?edgeX:width-edgeX,height);
        composed.clip();composed.drawImage(ctx.canvas,0,0);composed.restore();
      }
      if(head){
        composed.save();
        const b=head.bounce,s=b?Math.sin(t*b.hz*2*Math.PI):0;
        composed.translate(head.x[0]+(head.x[1]-head.x[0])*q,b?b.y-Math.abs(s)*b.amplitude:0);
        if(b)composed.rotate(s*b.tilt);
        composed.drawImage(sprite.canvas,-90,b?-b.y:0);
        composed.restore();
      }
      const y=Math.max(0,Math.floor(box.top-28)),h=Math.min(height-y,Math.ceil(box.height+56));
      const a=reference.getImageData(0,y,width,h).data,b=composed.getImageData(0,y,width,h).data;
      let error=0;
      for(let j=0;j<a.length;j++)error+=Math.abs(a[j]-b[j]);
      worst=Math.max(worst,error/a.length);
      frames++;
    }
  }
  if(worst>2)throw Error(JSON.stringify({id,width,position,starts,worst}));
  return {frames,worst};
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "rails.js"
    subprocess.run(["node",root/"node_modules/esbuild/bin/esbuild","--bundle","--loader=ts",
                    "--define:import.meta.env={}","--outfile="+str(js)],input=fixture.encode(),
                   cwd=root,check=True)
    browser = pw.chromium.launch(channel="chrome",headless=True)
    page = browser.new_page()
    page.route("**/*",lambda r:r.fulfill(body="<body></body>",content_type="text/html"))
    page.goto("http://localhost/")
    page.add_script_tag(path=js)
    for pack in ["acid","doodle","zine"]:
        cases = [page.evaluate("args=>verify(...args)",[pack,w,pos,starts])
                 for w,pos in [(960,"bottom"),(304,"top")]
                 for starts in [[],[0,.02,.04,1.2,2.7,3.8]]]
        print(pack,sum(c["frames"] for c in cases),"frames, worst MAE",max(c["worst"] for c in cases))
    browser.close()
