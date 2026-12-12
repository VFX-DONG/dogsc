// Bundled for real Chrome by verify-export-overlays.py. Only filesystem IPC
// is substituted. All project construction and rasterization use editor code.
import {nestCurrentTimeline} from "../src/timelineObjects";
import {timelineMarker} from "../src/timelineAssistModel";
import {drawChapterBar,buildChapters,chapterBarRect} from "../src/chapterBar";
import {chapterLayers} from "../src/chapterLayers";
import {loadSubtitleFonts} from "../src/subtitles";
import {newProject} from "../src/model";
import {makeSticker} from "../src/effectFactory";
import {makeCallout} from "../src/visualOverlays";
import {makeSubtitle} from "../src/subtitles";
import {withSubtitleTrack} from "../src/exportOverlays";

window.buildFixture=async ({source,card,variant})=>{
  const p=newProject("Overlay verification",source,2,960,540);
  p.fps=variant.endsWith("-60")?60:24;
  Object.assign(p.canvas,{background:"#12151a",padding:0,shadow:0,cornerRadius:0});
  p.cursor={...p.cursor,visible:false};
  p.pointerEvents=[{time:.5,x:0,y:0,kind:"key",label:"Ctrl + S",shortcut:true}];
  p.keystrokeHud={enabled:variant!=="keys",position:"top-left"};
  p.markers=[0,1.45].map((sourceTime,i)=>({id:"m"+i,number:i+1,sourceTime,name:["Prepare","Publish"][i]}));
  p.chapterBar={enabled:variant!=="chapters",style:"steps",sticker:"none"};
  p.subtitles=variant==="captions"?[]:[makeSubtitle(0,2,"保存并发布  /  Save and publish")];
  const sticker={...makeSticker(card,0,2,0),id:"card",animation:"none",x:.57,y:.42,width:.26,
    backdropBlur:0,shadowOpacity:0,cornerRadius:0};
  p.stickers=[sticker];
  const arrow={...makeCallout(0,2,"arrow"),text:"Save changes",x:.30,y:.4,targetX:.65,targetY:.42,
    attachToScreen:false,beforeStickerId:variant==="front"?undefined:sticker.id};
  p.overlays=variant==="graphics"?[]:[arrow];
  const illustrated=variant.startsWith("rail-");
  const segmented=["glass","cinema","minimal"].includes(variant);
  if (illustrated || variant==="gap" || variant==="empty" || segmented || variant==="pack") {
    const clip=p.segments[0];
    p.segments=variant==="gap"?[{...clip,sourceDuration:.5},{...clip,id:"b",start:1.25,sourceDuration:.25}]:[];
    p.pointerEvents=[]; p.overlays=[]; p.stickers=[]; p.subtitles=[]; p.markers=[];
    for (const t of (segmented || variant==="pack"?[0,.01,.025,.04,.09,.11,.16,.75,1.25,2]:[0,.75,1.25,2])) p.markers.push(timelineMarker(p,t,{name:String(t)}));
    p.chapterBar={enabled:true,style:segmented?variant:"bilibili",position:"top",opacity:1,fontSize:21,
      sticker:"none",fillColor:"#00ff00",trackColor:"#101010"};
    if(variant==="pack")p.chapterBar.packId="marker";
    if(illustrated){
      p.chapterBar.packId=variant.split("-")[1];
      p.chapterBar.fillColor=undefined;
      if(variant.endsWith("-counter")){p.markers=[];p.segments=[clip];}
      await loadSubtitleFonts(p);
    }
    const canvas=document.createElement("canvas");
    canvas.width=960;canvas.height=540;
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    if(segmented){
      const rect=chapterBarRect(p.chapterBar,960,540);
      const pad=variant==="glass"?5:0;
      const x=t=>rect.left+pad+(rect.width-2*pad)*t/2;
      for(const {start,end} of buildChapters(p)){
        const pass={start,end,filled:true};
        drawChapterBar(ctx,p,(start+end)/2,960,540,pass);
        if(Math.abs(pass.edge[0]-x(start))>1e-6 || Math.abs(pass.edge[1]-x(end))>1e-6)
          throw Error("Nonlinear "+variant+" edge at "+start);
      }
    }
    const plan=chapterLayers(p,1920,1080);
    const live=document.createElement("canvas");live.width=1920;live.height=1080;
    const paint=live.getContext("2d",{willReadFrequently:true});
    for(let i=0;variant!=="pack" && i<2*p.fps;i++){
      ctx.clearRect(0,0,960,540);
      if(segmented||illustrated){ctx.fillStyle=variant.endsWith("-counter")?"#171b24":"#12151a";ctx.fillRect(0,0,960,540);}
      paint.clearRect(0,0,1920,1080);
      plan.draw(paint,i/p.fps);
      ctx.drawImage(live,0,0,960,540);
      if(segmented||illustrated){
        await window.saveImage(variant+"-preview-"+i,canvas.toDataURL());
        continue;
      }
      const row=ctx.getImageData(0,27,960,1).data;
      const fill=row.filter((v,j)=>j%4===1&&v>150).length;
      if(Math.abs(fill-i*20)>1)throw Error("Canvas progress "+i+" "+fill);
    }
  }
  p.exportSubtitleTrack="stale.json";
  window.__TAURI_INTERNALS__={invoke:async(cmd,args,opts)=>{
    if(cmd==="subtitle_images_present")return window.present(args.keys);
    if(cmd==="store_subtitle_image"){
      const headers=opts.headers,c=document.createElement("canvas");
      c.width=+headers["x-width"];c.height=+headers["x-height"];
      c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(args),c.width,c.height),0,0);
      return window.saveImage(headers["x-key"],c.toDataURL());
    }
    if(cmd==="prepare_subtitle_track"){
      if(illustrated){
        const fills=args.entries.filter(e=>e.motion?.kind==="left");
        if(!fills.length)throw Error("No moving rail");
        const whole={start:0,end:2,filled:true};
        drawChapterBar(document.createElement("canvas").getContext("2d"),p,1,1920,1080,whole);
        const [left,right]=whole.edge.map(x=>x/1920);
        if(right<=left)throw Error("Stationary rail");
        for(const entry of fills)for(const [time,x] of [[entry.start,entry.motion.from],[entry.end,entry.motion.to]]){
          if(Math.abs(x-left-(right-left)*time/2)>1e-7)throw Error("Nonlinear rail "+variant);
        }
      }
      if(variant==="pack" || illustrated)for(const ch of buildChapters(p)){
        if(!args.entries.some(e=>e.start===ch.start) || args.entries.some(e=>e.start<ch.start && e.end>ch.start))
          throw Error("Pack skipped chapter at "+ch.start);
      }
      return window.manifest(variant,args.entries);
    }
    throw Error(cmd);
  }};
  if(variant==="nested"){
    const parent=nestCurrentTimeline(p,"Embedded");
    const next=await withSubtitleTrack(parent,960,540);
    if(next.exportSubtitleTrack||!next.timelineLibrary.objects[0].content.exportSubtitleTrack)
      throw Error("Stale parent manifest or missing child manifest");
    return next;
  }
  const next=await withSubtitleTrack(p,960,540);
  if(p.exportSubtitleTrack!=="stale.json"||!next.exportSubtitleTrack||next.exportSubtitleTrack==="stale.json")
    throw Error("Export manifest missing, stale or leaked into the saved document");
  return next;
};
