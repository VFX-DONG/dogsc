import {objectProject} from "../../src/timelineObjects";
// Browser integration fixture. Capture the real RGBA payload just before native upload.
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import SubtitleLayer from "../../src/SubtitleLayer";
import { newProject } from "../../src/model";
import { BUILTINS, createGraphic } from "../../src/effectPresets";
import {publicStylePrompt,parsePreset} from "../../src/graphicStyle";
import {graphicContent} from "../../src/graphicBindings";
import {nestCurrentTimeline} from "../../src/timelineObjects";
import { withSubtitleTrack } from "../../src/exportOverlays";
import {makeCallout,makeTitleCard} from "../../src/visualOverlays";
import {monitorReceiver} from "../../src/monitorOverlays";
import {createPreviewProjectTransport} from "../../src/previewProjectTransport";
import {resolveTitleCardContent} from "../../src/packaging";
import {preloadPlayheadSticker} from "../../src/playheadStickers";

const root = createRoot(document.getElementById("root")!);
const images = new Map<string, {pixels:Uint8Array; width:number; height:number}>();
async function fullHash(entry,width:number,height:number){
  const image=images.get(entry.key);
  if(!image)throw Error("Missing uploaded image "+entry.key);
  const rgba=new Uint8Array(width*height*4);
  const x=Math.round(entry.rect[0]*width),y=Math.round(entry.rect[1]*height);
  if(Math.round(entry.rect[2]*width)!==image.width || Math.round(entry.rect[3]*height)!==image.height)
    throw Error("Incorrect cropped rectangle");
  for(let row=0;row<image.height;row++){
    rgba.set(image.pixels.subarray(row*image.width*4,(row+1)*image.width*4),((y+row)*width+x)*4);
  }
  return hash(rgba);
}
const hash = async (bytes: Uint8Array | Uint8ClampedArray) =>
  String(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
window.__TAURI_INTERNALS__ = {
  invoke: async (cmd, args, options) => {
    if (cmd === "subtitle_images_present") return args.keys.map(() => false);
    if (cmd === "prepare_subtitle_track") return args.entries;
    if (cmd === "store_subtitle_image") images.set(options.headers["x-key"],{
      pixels:args,width:+options.headers["x-width"],height:+options.headers["x-height"]
    });
  },
};
window.checkPaused = async () => {
  const width=608,height=1080;
  const transport=createPreviewProjectTransport(), receive=monitorReceiver();
  const pixels=async (project,time)=>{
    flushSync(()=>root.render(<SubtitleLayer project={project} time={time} width={width} height={height} interactive={false}/>));
    const canvas=document.querySelector<HTMLCanvasElement>("canvas.subtitle-layer")!;
    return hash(canvas.getContext("2d")!.getImageData(0,0,width,height).data);
  };
  async function match(p,time){
    const main=await pixels(p,time);
    const packet=transport.prepare(p);
    const remote=receive(structuredClone(packet.args));
    packet.commit();
    if(main!==await pixels(remote,time))throw Error("Monitor packet rendered a different frame");
    const track=(await withSubtitleTrack(p,width,height)).exportSubtitleTrack;
    const frame=track?.find(f=>f.start<=time&&time<f.end);
    if(!frame||await fullHash(frame,width,height)!==main)throw Error("Paused export mismatch at "+time);
    return main;
  }
  const p=newProject("Paused","x.mp4",1,width,height);
  const card={...makeTitleCard(0,1),markerId:"a",enterDuration:0,exitDuration:0};
  p.overlays=[card];
  p.markers=["a","b"].map((id,i)=>({id,number:i+1,sourceTime:0,outputTime:0,name:id}));
  const first=await match(p,.5);
  const renamed={...p,markers:[{...p.markers[0],name:"Changed title"},p.markers[1]]};
  if(resolveTitleCardContent(renamed,card).title!=="Changed title")throw Error("Wrong coincident bookmark");
  if(first===await match(renamed,.5))throw Error("Paused plain title did not follow bookmark rename");
  const packed={...p,overlays:[{...card,packId:"marker"}]};
  if(await match(packed,.5)===await match({...packed,markers:renamed.markers},.5))
    throw Error("Paused pack title did not follow bookmark rename");
  const attached={...p,overlays:[{...makeCallout(0,1),attachToScreen:true,enterDuration:0,exitDuration:0}]};
  const opening={enabled:true,duration:1,includedElements:["screen"]};
  const slide=await match({...attached,intro:{...opening,preset:"sideSlide"}},.35);
  if(slide===await match({...attached,intro:{...opening,preset:"converge"}},.35))
    throw Error("Opening change reused attached graphic pixels");
  const short=newProject("Single frame","x.mp4",1/30,width,height);
  short.overlays=[{...card,duration:1/30,markerId:undefined}];
  await match(short,0);
  const url="data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');
  const [a,b]=await Promise.all([preloadPlayheadSticker(url),preloadPlayheadSticker(url)]);
  if(!a||a!==b)throw Error("Competing sticker decodes");
  return "PASS paused title rename, monitor packet, one-frame export and shared sticker decode";
};
window.checkGraphics = async (width: number) => {
  const height = 1080;
  const board = document.createElement("canvas");
  const small = width > height ? 480 : 152;
  board.width = small * 3;
  board.height = 540;
  const ctx = board.getContext("2d")!;
  let count = 0;
  const prompt=publicStylePrompt();
  const sample=parsePreset(prompt.slice(prompt.indexOf('{\n  "version"')));
  const custom=["chapter","shortcut","click"].map(binding=>{
    const preset=structuredClone(sample);preset.style.binding=binding;
    preset.name="v2 "+binding;preset.style.motion="still";
    if(binding==="chapter")preset.style.component.layout="column";
    if(binding==="click")preset.style.component.resources=[];
    return preset;
  });
  for (const [index, preset] of [...BUILTINS,...custom].entries()) {
    const p = newProject("Parity", "fixture.mp4", 1, width, height);
    const customPreset=index>=BUILTINS.length;
    if(customPreset){
      p.canvas.format={width,height,fps:p.fps};
      p.segments[0].sourceDuration=2;
      p.segments[0].playbackRate=2;
      p.duration=2;
      p.pointerEvents=[{time:.8,x:.45,y:.25,kind:"key",shortcut:true,label:"Ctrl + K"},{time:.8,x:.45,y:.25,kind:"leftClick"}];
      p.markers=[{id:"ch",number:1,sourceTime:.8,name:"Night mode"}];
    }
    const item = createGraphic(p, 0, preset);
    p.overlays = [item];
    const prepared = await withSubtitleTrack(p, width, height);
    if (p.exportSubtitleTrack || !prepared.exportSubtitleTrack)
      throw Error("Export manifest missing or leaked into saved project");
    const frames = prepared.exportSubtitleTrack;
    if(customPreset){
      const content=graphicContent(p,item,.5);
      if(content.missing || content.text===item.text)throw Error("No bound data "+preset.name);
      const nested=await withSubtitleTrack(nestCurrentTimeline(p,"Child"),width,height);
      const child=nested.timelineLibrary.objects[0].content.exportSubtitleTrack;
      const hit=child.find(f=>f.start<=.5&&.5<f.end);
      const direct=frames.find(f=>f.start<=.5&&.5<f.end);
      if(!hit || !direct || await fullHash(hit,width,height)!==await fullHash(direct,width,height)){
        const q=objectProject(nested,nested.timelineLibrary.objects[0].id);
        throw Error("Nested binding mismatch "+JSON.stringify({name:preset.name,hit,direct,w:q.width,h:q.height,markers:q.markers,segs:q.segments,content,child:graphicContent(q,q.overlays[0],.5)}));
      }
    }
    for (const time of [0, 0.5, 1 - 1 / p.fps]) {
      flushSync(() =>
        root.render(
          <SubtitleLayer project={p} time={time} width={width} height={height} interactive={false} />,
        ),
      );
      const canvas = document.querySelector<HTMLCanvasElement>("canvas.subtitle-layer")!;
      const rgba = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
      const entry = frames.find((f) => f.start <= time && time < f.end);
      if (!entry || (await hash(rgba)) !== await fullHash(entry,width,height))
        throw Error(
          "RGBA mismatch " +
            preset.name +
            " " +
            time +
            " " +
            JSON.stringify({
              entry,
              first: frames[0],
              size: images.size,
              preview: await hash(rgba),
              output: entry?await fullHash(entry,width,height):null,
              width: canvas.width,
            }),
        );
      if (time === 0.5 && !rgba.some((v) => v)) throw Error("Empty " + preset.name);
      count++;
      if (time === 0.5 && index >= 1 && index <= 6) {
        const x = ((index - 1) % 3) * small,
          y = index > 3 ? 270 : 0;
        ctx.save();
        ctx.translate(x, y);
        ctx.beginPath();
        ctx.rect(0, 0, small, 270);
        ctx.clip();
        ctx.fillStyle = "#101319";
        ctx.fillRect(0, 0, small, 270);
        ctx.fillStyle = "#202630";
        ctx.fillRect(0, 0, small, 30);
        ctx.fillRect(0, 30, small * 0.22, 240);
        ctx.font = "11px monospace";
        ctx.fillStyle = "#dce4ee";
        ctx.fillText("Demo   /   editor.ts", 12, 20);
        for (let i = 0; i < 10; i++) {
          ctx.fillStyle = "#8592a5";
          ctx.fillText(["Files", "  src", "  editor.ts", "  styles", "  tests"][i] || "", 9, 55 + i * 19);
          ctx.fillStyle = ["#b7c5d7", "#87c7eb", "#b5d6ab"][i % 3];
          ctx.fillText(
            [
              "export function preview(frame) {",
              "  const view = timeline.at(frame)",
              "  return render(view)",
              "}",
              "",
            ][i % 5],
            small * 0.25,
            55 + i * 19,
          );
        }
        ctx.drawImage(canvas, 0, 0, small, 270);
        ctx.restore();
      }
    }
  }
  return { count, board: board.toDataURL() };
};
