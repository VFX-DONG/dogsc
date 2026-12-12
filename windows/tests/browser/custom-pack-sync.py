"""Check live style replacement in two paused same-origin windows without a seek or project edit."""
from pathlib import Path
import subprocess
import tempfile
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
fixture = r"""
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import SubtitleLayer from "./src/SubtitleLayer";
import { newProject } from "./src/model";
import { makeTitleCard } from "./src/visualOverlays";
import { makeSubtitle } from "./src/subtitles";
import { renderSubtitleTrack, previewOverlayInputs, behindGraphicsKey } from "./src/subtitleTrack";
import { registerCustomPack, removeCustomPack, getStylePack } from "./src/packaging/registry";
import { withSubtitleTrack } from "./src/exportOverlays";
import { nestCurrentTimeline } from "./src/timelineObjects";

const root=createRoot(document.getElementById("root")), id="custom-sync";
const uploaded=new Set();
window.__TAURI_INTERNALS__={invoke:async(cmd,args,options)=>{
  if(cmd==="subtitle_images_present")return args.keys.map(()=>false);
  if(cmd==="store_subtitle_image"){uploaded.add(options.headers["x-key"]);return;}
  if(cmd==="prepare_subtitle_track"){
    if(args.entries.some(e=>!uploaded.has(e.key)))throw Error("Missing artwork");
    window.onManifest?.();
    return args.entries.map(e=>e.key);
  }
  throw Error(cmd);
}};
const p=newProject("Style sync","fixture.mp4",1,1920,1080);
p.id="project";
p.segments[0].id="source";
const card={...makeTitleCard(0,1),id:"title",title:"Title",packId:id,enterDuration:0,exitDuration:0};
p.markers=[{id:"a",number:1,sourceTime:0,outputTime:0,name:"Chapter"}];
p.pointerEvents=[{time:.4,x:.5,y:.5,kind:"key",label:"Ctrl + S",shortcut:true}];
window.mount=slot=>{
  p.overlays=slot==="title"?[card]:[];
  p.subtitles=slot==="caption"?[{...makeSubtitle(0,1,"Example"),id:"caption"}]:[];
  p.subtitleStyle={packId:id};
  p.chapterBar={enabled:slot==="chapter",packId:id};
  p.keystrokeHud={enabled:slot==="keys",packId:id};
  flushSync(()=>root.render(<SubtitleLayer project={{...p}} time={.5} width={1920} height={1080} interactive={false}/>));
};
window.appearance=()=>getStylePack(id).basePackId ?? "fallback";
window.change=(basePack,key=id)=>basePack
  ?void registerCustomPack({id:key,name:key,basePack,accent:"#ff1188"})
  :removeCustomPack(key);
window.pixels=async()=>{
  const c=document.querySelector("canvas.subtitle-layer");
  const bytes=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
  if(!bytes.some(x=>x))throw Error("Blank overlay");
  window.frameBytes=bytes;
  return String(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
};
window.check=async()=>{
  const nested=JSON.stringify(previewOverlayInputs(p));
  const behind=behindGraphicsKey({...p,stickers:[{id:"s",start:0,duration:1,layer:0}],
    overlays:[{...card,beforeStickerId:"s"}]});
  const keys=await renderSubtitleTrack(p,1920,1080);
  if(!behind || !keys?.length)throw Error("Missing track");
  return [await pixels(),nested,behind,keys];
};
window.checkNested=async()=>{
  mount("caption");
  const parent=nestCurrentTimeline(p,"Child");
  parent.subtitles=p.subtitles;
  parent.subtitleStyle=p.subtitleStyle;
  async function keys(){
    const result=await withSubtitleTrack(parent,1920,1080);
    return [result.exportSubtitleTrack,result.timelineLibrary.objects[0].content.exportSubtitleTrack];
  }
  change("acid");
  const before=await keys();
  let count=0;
  window.onManifest=()=>{if(++count===2)change("doodle")};
  const mixed=await keys();
  delete window.onManifest;
  const after=await keys();
  return [before,mixed,after,count];
};
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    js = Path(tmp) / "sync.js"
    subprocess.run(["node", root / "node_modules/esbuild/bin/esbuild", "--bundle", "--loader=tsx",
                    "--jsx=automatic", "--define:import.meta.env={}", "--outfile=" + str(js)],
                   cwd=root, check=True, input=fixture.encode())
    browser = pw.chromium.launch(channel="chrome", headless=True)
    context = browser.new_context()
    context.route("**/*", lambda route: route.fulfill(body='<div id="root"></div>', content_type="text/html"))
    editor, monitor = context.new_page(), context.new_page()
    for page in (editor, monitor):
        page.goto("http://localhost/")
        page.add_script_tag(path=js)
    for slot in ("title", "chapter", "caption", "keys"):
        for page in (editor, monitor):
            page.evaluate("slot=>mount(slot)", slot)
        original = previous = editor.evaluate("check()")
        editor.evaluate("()=>{window.original=frameBytes}")
        for style in ("doodle", "acid", None):
            editor.evaluate("s=>change(s)", style)
            monitor.wait_for_function("s=>appearance()===s", arg=style or "fallback")
            result = editor.evaluate("check()")
            assert all(a != b for a, b in zip(previous, result)), (slot, style)
            monitor.wait_for_function("async expected=>(await pixels())===expected", arg=result[0])
            assert monitor.evaluate("check()") == result, (slot, style)
            editor.evaluate("change('gallery','unrelated')")
            assert editor.evaluate("check()") == result
            previous = result
        assert previous[1:] == original[1:], slot
        # Repeated readbacks can change Chromium's canvas backend. Permit one
        # channel level of rounding only when comparing the restored fallback
        # to the very first frame. Simultaneous window hashes above must match.
        assert editor.evaluate("frameBytes.every((v,i)=>Math.abs(v-original[i])<=1)"), slot
        print("PASS", slot, "paused import, same-ID replacement, removal, nested and export keys")
    before, during, after, count = editor.evaluate("checkNested()")
    assert all(a and b and a != b for a, b in zip(before, after))
    assert during == after and count == 4
    print("PASS parent and child retry together on replacement during child upload")
    browser.close()
