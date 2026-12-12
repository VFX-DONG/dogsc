import { overlayPictures, type OverlaySpan } from "./overlaySamples";
import { openingElements } from "./intro";
import { ZoomTrack } from "./autoZoom";
import { invoke } from "@tauri-apps/api/core";
import { totalDuration, type Project } from "./model";
import { chapterBarOf, hasChapterBar } from "./chapterBar";
import { chapterLayers, type ChapterMotion } from "./chapterLayers";
import { preloadPlayheadSticker } from "./playheadStickers";
import { customPackAppearance, stylePackRevision } from "./packaging/registry";
import {
  drawKeystrokeHud, filteredKeystrokes, measureKeys,
  hasKeystrokeHud,
  keystrokeHudOf,
  keystrokeTrackSpans,
  resolveKeystrokes,
} from "./keystrokeHud";
import {
  graphicPasses,
  graphicAnchor,
  drawVisualOverlays,
  hasVisualOverlays,
  visualOverlaySpans,
} from "./visualOverlays";
import {
  drawLyricStream,
  lyricSpans,
  evaluateLyricStream,
  layoutSubtitle,
  loadSubtitleFonts,
  subtitleStyle,
  type Subtitle,
} from "./subtitles";

// Automatic zoom follows immutable recording events. Fingerprint each source
// once, instead of serializing the whole recording on every inspector drag.
const pointerHashes=new WeakMap<object,string>();
function pointerKey(events: Project["pointerEvents"]) {
  if(!events)return null;
  let key=pointerHashes.get(events);
  if(!key){key=subtitleKey(JSON.stringify(events));pointerHashes.set(events,key);}
  return key;
}
function packInputs(ids: (string | undefined)[]) {
  return [...new Set(ids)].flatMap(id => {
    const appearance = customPackAppearance(id);
    return appearance ? [[id, appearance]] : [];
  });
}
function overlayGeometryInputs(p: Project) {
  const cursor=p.overlays?.some(o=>o.kind==="callout" && o.graphic?.binding==="cursor");
  const attached=p.overlays?.some(o=>o.kind==="callout" && o.attachToScreen);
  const auto=attached && p.zooms?.length;
  return [p.overlays,
    p.overlays?.some(o=>o.kind==="callout" && o.graphic?.binding==="project") && p.name,
    p.overlays?.some(o=>o.kind==="callout" && (o.graphic?.binding==="progress" || o.graphic?.component)) && totalDuration(p),
    cursor && [p.segments,p.cursor],
    p.overlays?.some(o => (o.kind === "callout" && o.graphic?.binding === "chapter") || (o.kind === "titleCard" && o.markerId)) && [p.markers, totalDuration(p), p.segments],
    p.activePackId,
    packInputs([p.activePackId, ...(p.overlays ?? []).map(o=>o.packId)]),
    p.overlays?.some(o => o.kind === "callout" && (o.graphic?.binding === "shortcut" || o.graphic?.binding==="click")) && resolveKeystrokes(p),
    p.width, p.height, p.fps, p.canvas,
    attached && [p.segments,p.zooms,p.screenMotions,p.motion,p.cursor,p.intro,
      p.intro?.enabled && openingElements(p), p.sources?.map(s=>[s.id,s.width,s.height,s.screens])],
    (auto || cursor) && [pointerKey(p.pointerEvents),p.sources?.map(s=>[s.id,s.width,s.height,s.screens,pointerKey(s.pointerEvents)])]];
}

/** Inputs shared by the main and nested preview track caches. Clip timing
 * matters even when a reorder leaves the total duration unchanged. */
export function previewOverlayInputs(p: Project) {
  const chapters = p.chapterBar?.enabled;
  const keys = p.keystrokeHud?.enabled;
  return [
    p.id, p.width, p.height, p.fps, totalDuration(p), p.subtitles, p.subtitleStyle,
    p.chapterBar, chapters && p.markers, p.keystrokeHud,
    packInputs([p.chapterBar?.packId, p.keystrokeHud?.packId, p.subtitleStyle?.packId,
      ...(p.subtitles ?? []).map(s=>s.style?.packId)]),
    keys && resolveKeystrokes(p), p.overlays,
    (chapters || keys || p.overlays?.length) && p.segments,
    p.overlays?.length && overlayGeometryInputs(p),
    p.overlays?.some(o=>o.beforeStickerId) && p.stickers?.map(s=>[s.id,s.layer]),
  ];
}

/** Whether the project has any subtitle, chapter bar, keystroke HUD, or visual overlay to draw. */
export function hasSubtitles(project: Pick<Project, "subtitles">) {
  const hasText = ((project.subtitles as Subtitle[] | undefined) || []).some(item => item.text.trim());
  const full = project as Project;
  return hasText || hasChapterBar(full) || hasKeystrokeHud(full) || hasVisualOverlays(full);
}

/** A stable name (64-bit FNV-1a, hex) for what a subtitle picture shows. */
export function subtitleKey(text: string) {
  let a = 0x811c9dc5, b = 0xcbf29ce4;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (a >>> 7), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Pictures known to be stored on the native side (this session). */
const stored = new Set<string>();

/** What a subtitle needs around its box: the outline and the shadow. */
function margin(style: ReturnType<typeof subtitleStyle>, height: number) {
  const unit = height / 1080;
  const packPad = style.packId ? Math.ceil(44 * unit) : 0;
  return Math.ceil((style.strokeWidth + (style.shadow ? style.shadowBlur * 1.5 + 2 : 0)) * unit) + 2 + packPad;
}

/**
 * The subtitle track the GPU compositor draws at `width`×`height` (preview
 * and export): each subtitle a picture of its own, cropped to its box and
 * named by what it shows, so only new or changed subtitles are drawn; their
 * pixels go to the native side raw. Drawing yields to the page every few
 * milliseconds; `current` returning false abandons a superseded track.
 * Returns the track (its `exportSubtitleTrack`), or null.
 */
export async function renderSubtitleTrack(p: Project, width: number, height: number, current: () => boolean = () => true): Promise<string | null> {
  return withStablePacks(current, valid => renderTrack(p, width, height, valid));
}
async function withStablePacks(current: () => boolean, render: (valid: () => boolean) => Promise<string | null>) {
  // Reimporting the same ID during asynchronous uploads must not mix two
  // definitions or store the new artwork under the previous definition's key.
  while (current()) {
    const revision = stylePackRevision();
    const track = await render(() => current() && revision === stylePackRevision());
    if (revision === stylePackRevision()) return track;
  }
  return null;
}
async function renderTrack(p: Project, width: number, height: number, current: () => boolean): Promise<string | null> {
  const total = totalDuration(p);
  const visible = (item: Subtitle) => item.text.trim() && item.duration > 0 && item.start < total;
  const withChapters = hasChapterBar(p);
  const withKeystrokes = hasKeystrokeHud(p);
  const withOverlays = hasVisualOverlays(p);
  if (!p.subtitles?.some(visible) && !withChapters && !withKeystrokes && !withOverlays) return null;
  await loadSubtitleFonts(p);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;
  const items = (p.subtitles ?? []).filter(visible);
  const trackStyle = subtitleStyle(p);
  const chapterEntries = withChapters
    ? await rasterizeChapterBarEntries(p, width, height, current)
    : [];
  const keystrokeEntries = withKeystrokes
    ? await rasterizeKeystrokeEntries(p, total, width, height, current, measure)
    : [];
  const overlayEntries = withOverlays
    ? await rasterizeGraphicPasses(p, width, height, current, false)
    : [];
  // Match the live canvas painter order, including lyric mode.
  const belowText = [...overlayEntries, ...chapterEntries, ...keystrokeEntries];
  if (!current()) return null;
  if (!items.length) {
    return belowText.length ? invoke<string>("prepare_subtitle_track", { entries: belowText }) : null;
  }
  if (trackStyle.mode === "lyric") {
    const lyricEntries = await rasterizeLyricEntries(p, items, trackStyle, total, width, height, current);
    if (!current()) return null;
    const merged = [...belowText, ...lyricEntries];
    return merged.length ? invoke<string>("prepare_subtitle_track", { entries: merged }) : null;
  }
  const plans = items.map(item => {
    const style = subtitleStyle(p, item);
    const { box } = layoutSubtitle(measure, item.text, style, width, height);
    const m = margin(style, height);
    const w = Math.max(1, Math.ceil(box.width + m * 2)), h = Math.max(1, Math.ceil(box.height + m * 2));
    // Position lives in the manifest rectangle. Moving a caption reuses its pixels.
    const pixels = { ...style, x:0, y:0 };
    return { item, style, left: box.left - m, top: box.top - m, w, h, key: subtitleKey(JSON.stringify(["wrap-v2", item.text, pixels, customPackAppearance(style.packId), width, height])) };
  });
  const unknown = [...new Set(plans.map(plan => plan.key))].filter(key => !stored.has(key));
  if (unknown.length) {
    const present = await invoke<boolean[]>("subtitle_images_present", { keys: unknown });
    unknown.forEach((key, i) => { if (present[i]) stored.add(key); });
  }
  const canvas = document.createElement("canvas");
  let slice = performance.now();
  // Several pictures on their way at once: the native side stores them in parallel.
  let sending: Promise<unknown>[] = [];
  for (const plan of plans) {
    if (stored.has(plan.key)) continue;
    if (!current()) return null;
    canvas.width = plan.w; canvas.height = plan.h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const { draw } = layoutSubtitle(ctx, plan.item.text, plan.style, width, height);
    ctx.translate(-plan.left, -plan.top);
    draw();
    const pixels = ctx.getImageData(0, 0, plan.w, plan.h).data;
    const key = plan.key;
    sending.push(invoke("store_subtitle_image", new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), {
      headers: { "x-key": key, "x-width": String(plan.w), "x-height": String(plan.h) },
    }).then(() => stored.add(key)));
    if (sending.length >= 8) { await Promise.all(sending); sending = []; }
    if (performance.now() - slice > 8) { await new Promise(resolve => setTimeout(resolve, 0)); slice = performance.now(); }
  }
  await Promise.all(sending);
  if (!current()) return null;
  const entries = [
    ...belowText,
    ...plans.map(plan => ({
      start: plan.item.start, end: Math.min(total, plan.item.start + plan.item.duration), key: plan.key,
      rect: [plan.left / width, plan.top / height, plan.w / width, plan.h / height],
    })),
  ];
  return invoke<string>("prepare_subtitle_track", { entries });
}

async function rasterizeKeystrokeEntries(
  p: Project,
  total: number,
  width: number,
  height: number,
  current: () => boolean,
  measure: CanvasRenderingContext2D,
): Promise<TrackBitmapEntry[]> {
  const settings = keystrokeHudOf(p);
  const spans = keystrokeTrackSpans(p, total);
  if (!settings.enabled || !spans.length) return [];
  const events = resolveKeystrokes(p);
  const box = measureKeys(measure, settings, filteredKeystrokes(events, settings.filter), width, height);
  const pad = 12;
  const left = Math.max(0, Math.floor(box.left - pad));
  const top = Math.max(0, Math.floor(box.top - pad));
  const w = Math.max(1, Math.min(width - left, Math.ceil(box.width + pad * 2)));
  const h = Math.max(1, Math.min(height - top, Math.ceil(box.height + pad * 2)));

  const baseHash = subtitleKey(JSON.stringify([
    "keystroke-v6",box,settings,customPackAppearance(settings.packId),events,width,height,
  ]));
  return rasterizePictures(overlayPictures(spans),baseHash,current,width,height,left,top,w,h,
    (ctx,time)=>drawKeystrokeHud(ctx,p,time,width,height,events));
}

export function hasBehindGraphics(p:Project|null|undefined) {
  return !!p?.overlays?.some(o=>graphicAnchor(p,o));
}
export function behindGraphicsKey(p:Project|null|undefined):string {
  if(!p || !hasBehindGraphics(p))return "";
  return subtitleKey(JSON.stringify([p.id,totalDuration(p),graphicPasses(p)
    .filter(pass=>pass.beforeStickerId)
    .map(pass=>overlayGeometryInputs(pass.project))]));
}

/** In paused previews the caller can request just the visible sample, then
 * promote to a complete playback track. Both routes share identical pixel keys. */
export async function renderBehindGraphics(
  p:Project,width:number,height:number,current:()=>boolean=()=>true,time?:number,
):Promise<string|null> {
  if(!hasBehindGraphics(p) || !current())return null;
  return withStablePacks(current, async valid => {
    await loadSubtitleFonts({overlays:p.overlays});
    const entries=await rasterizeGraphicPasses(p,width,height,valid,true,time);
    return valid() && entries.length ? invoke<string>("prepare_subtitle_track",{entries}) : null;
  });
}
async function rasterizeGraphicPasses(
  p:Project,width:number,height:number,current:()=>boolean,behindOnly:boolean,time?:number,
):Promise<TrackBitmapEntry[]> {
  const entries:TrackBitmapEntry[]=[];
  const total=totalDuration(p);
  for(const pass of graphicPasses(p)) {
    if(behindOnly && !pass.beforeStickerId)continue;
    if(!current())return [];
    const images=await rasterizeOverlayEntries(pass.project,total,width,height,current,time);
    for(const image of images) {
      if(pass.beforeStickerId)image.beforeStickerId=pass.beforeStickerId;
      entries.push(image);
    }
  }
  return entries;
}

async function rasterizeOverlayEntries(
  p: Project,
  total: number,
  width: number,
  height: number,
  current: () => boolean,
  time?: number,
): Promise<TrackBitmapEntry[]> {
  if(time!==undefined && !p.overlays?.some(o=>time>=o.start && time<o.start+o.duration))return [];
  const spans = visualOverlaySpans(p, total);
  if (!spans.length) return [];
  // Preload any user-uploaded stickers attached to title cards before rasterizing frames.
  await Promise.all(
    (p.overlays || []).map((o) =>
      o.kind === "titleCard" && o.customSticker ? preloadPlayheadSticker(o.customSticker) : Promise.resolve(null),
    ),
  );
  const zooms = p.overlays?.some(o=>o.kind==="callout" && o.attachToScreen) ? new ZoomTrack(p) : undefined;
  const baseHash = subtitleKey(
    JSON.stringify(["overlays-v5", overlayGeometryInputs(p), width, height]),
  );
  return rasterizePictures(overlayPictures(spans,time),baseHash,current,width,height,0,0,width,height,
    (ctx,at)=>drawVisualOverlays(ctx,p,at,width,height,zooms));
}

// Sample identity avoids drawing again during repeated exports. Pixel identity
// also shares identical artwork across times, positions and documents. Retain
// only immutable placement metadata here, never RGBA or an unbounded history.
type Placement = Pick<TrackBitmapEntry,"key"|"rect">;
const placements = new Map<string,Placement|null>();
function remember(sample:string, placement:Placement|null) {
  if(placements.size>=65536) placements.delete(placements.keys().next().value!);
  placements.set(sample,placement);
}

type Cropped = {x:number;y:number;w:number;h:number;bytes:Uint8Array<ArrayBuffer>};
function cropVisible(data:Uint8ClampedArray,w:number,h:number):Cropped|null {
  // Include every nonzero alpha, including one-level shadow and antialias
  // pixels. Copy raw rows to avoid another premultiplication round trip.
  const stride=w*4;
  let first=3,last=data.length-1;
  while(first<data.length && !data[first])first+=4;
  if(first>=data.length)return null;
  while(!data[last])last-=4;
  let y=Math.floor(first/stride), bottom=Math.floor(last/stride)+1;
  let left=w,right=0;
  for(let row=y;row<bottom && (left>0 || right<w);row++){
    const alpha=row*stride+3;
    let x=0;
    while(x<left && !data[alpha+x*4])x++;
    left=x;
    x=w;
    while(x>right && !data[alpha+(x-1)*4])x--;
    right=x;
  }
  // Match the native decoder's one-texel transparent filtering border.
  // Without it, a scaled child sequence can clamp to its last visible pixel.
  left=Math.max(0,left-1);
  right=Math.min(w,right+1);
  y=Math.max(0,y-1);
  bottom=Math.min(h,bottom+1);
  const width=right-left,height=bottom-y;
  const bytes=new Uint8Array(width*height*4);
  for(let row=0;row<height;row++){
    const offset=(y+row)*stride+left*4;
    bytes.set(data.subarray(offset,offset+width*4),row*width*4);
  }
  return {x:left,y,w:width,h:height,bytes};
}

async function artworkKey(image:Cropped) {
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",image.bytes));
  // 160 digest bits plus dimensions fit the native 64-character key limit.
  const hex=Array.from(digest.subarray(0,20),v=>v.toString(16).padStart(2,"0")).join("");
  return "rgba1-"+image.w+"-"+image.h+"-"+hex;
}

// A paused sample and full preparation can run concurrently. Publish a shared
// write only until the IPC finishes. Failed writes are always retryable.
const uploading=new Map<string,Promise<void>>();
async function storeCrops(batch:Map<string,Cropped>) {
  const pending=new Set<Promise<void>>();
  const fresh:string[]=[];
  for(const key of batch.keys()){
    const writing=uploading.get(key);
    if(writing)pending.add(writing);
    else if(!stored.has(key))fresh.push(key);
  }
  if(fresh.length){
    const writing=(async()=>{
      const present=await invoke<boolean[]>("subtitle_images_present",{keys:fresh});
      await Promise.all(fresh.map(async(key,i)=>{
        const image=batch.get(key)!;
        if(!present[i])await invoke("store_subtitle_image",image.bytes,{
          headers:{"x-key":key,"x-width":String(image.w),"x-height":String(image.h)},
        });
        stored.add(key);
      }));
    })().finally(()=>{for(const key of fresh)uploading.delete(key);});
    for(const key of fresh)uploading.set(key,writing);
    pending.add(writing);
  }
  await Promise.all(pending);
}

async function rasterizePictures(
  pictures: Iterable<OverlaySpan>, baseHash: string, current: ()=>boolean,
  width: number, height: number, left: number, top: number, w: number, h: number,
  paint: (ctx: CanvasRenderingContext2D, time: number)=>void,
): Promise<TrackBitmapEntry[]> {
  const entries:TrackBitmapEntry[]=[];
  let ctx: CanvasRenderingContext2D | null=null;
  let slice=performance.now();
  let bytes=0;
  const batch=new Map<string,Cropped>();
  const metadata=new Map<string,Placement>();
  async function flush(){
    if(batch.size)await storeCrops(batch);
    for(const [sample,placement] of metadata)remember(sample,placement);
    metadata.clear();
    batch.clear();
    bytes=0;
  }

  for(const {start,end,sampleTime} of pictures){
    if(!current())return [];
    const sample=baseHash+":"+sampleTime;
    let placement=placements.get(sample);
    if(placement===undefined){
      if(!ctx){
        const canvas=document.createElement("canvas");
        canvas.width=w;
        canvas.height=h;
        ctx=canvas.getContext("2d",{willReadFrequently:true});
        if(!ctx)throw Error("Overlay canvas unavailable");
      }
      ctx.setTransform(1,0,0,1,0,0);
      ctx.clearRect(0,0,w,h);
      ctx.translate(-left,-top);
      paint(ctx,sampleTime);
      const image=cropVisible(ctx.getImageData(0,0,w,h).data,w,h);
      if(image){
        const key=await artworkKey(image);
        if(!current())return [];
        placement={key,rect:[(left+image.x)/width,(top+image.y)/height,image.w/width,image.h/height]};
        if(!stored.has(key) && !batch.has(key)){
          if(bytes+image.bytes.length>32*1024*1024)await flush();
          batch.set(key,image);
          bytes+=image.bytes.length;
        }
        metadata.set(sample,placement);
      }else{
        placement=null;
        remember(sample,null);
      }
    }
    if(placement)entries.push({start,end,...placement});
    if(batch.size>=8 || metadata.size>=256)await flush();
    if(performance.now()-slice>8){
      await new Promise(resolve=>setTimeout(resolve,0));
      slice=performance.now();
    }
  }
  if(!current())return [];
  await flush();
  return current()?entries:[];
}

interface TrackBitmapEntry {
  beforeStickerId?: string;
  start: number;
  end: number;
  key: string;
  rect: [number, number, number, number];
  motion?: ChapterMotion;
}

// Upload each piece of artwork once. The native compositor evaluates the
// same half-open intervals and motion as the two WebViews at output time.
async function rasterizeChapterBarEntries(
  p: Project, width: number, height: number, current: () => boolean,
): Promise<TrackBitmapEntry[]> {
  const sticker = chapterBarOf(p).customSticker;
  if (sticker) await preloadPlayheadSticker(sticker);
  // Lay out on the same reference plane as SubtitleLayer. Supersample artwork
  // for larger outputs without changing wrapping, margins or character pivots.
  const layoutWidth=Math.max(2,Math.round(1080*width/Math.max(1,height)/2)*2);
  const scale=Math.min(8192/Math.max(layoutWidth,1080),Math.max(1,height/1080));
  const plan = chapterLayers(p,layoutWidth,1080,scale);
  const hash = subtitleKey(plan.signature);
  const entries: TrackBitmapEntry[] = [];
  let slice = performance.now();
  for (const {key:part,image,...entry} of plan.entries()) {
    if (!current()) return [];
    const key=subtitleKey(part.startsWith("tile:v1:") ? part : hash+":"+part);
    if (!stored.has(key)) {
      const pixels=image.getContext("2d")!.getImageData(0,0,image.width,image.height).data;
      await invoke("store_subtitle_image",new Uint8Array(pixels.buffer),{
        headers:{"x-key":key,"x-width":String(image.width),"x-height":String(image.height)},
      });
      stored.add(key);
    }
    entries.push({...entry,key});
    if(performance.now()-slice>12){
      await new Promise(resolve=>setTimeout(resolve,0));
      slice=performance.now();
    }
  }
  return entries;
}

/** Only scrolling portions need project-frame pictures. Held lyrics share one bitmap. */
async function rasterizeLyricEntries(
  p: Project,
  items: Subtitle[],
  style: ReturnType<typeof subtitleStyle>,
  total: number,
  width: number,
  height: number,
  current: () => boolean,
): Promise<TrackBitmapEntry[]> {
  const spans = lyricSpans(items, style, total, p.fps);
  if (!spans.length) return [];
  const firstState = evaluateLyricStream(items, style, spans[0].sampleTime, width, height);
  if (!firstState) return [];
  const m = margin(style, height);
  const left = Math.max(0, Math.floor(firstState.box.left - m));
  const top = Math.max(0, Math.floor(firstState.box.top - m));
  const w = Math.max(1, Math.min(width - left, Math.ceil(firstState.box.width + m * 2)));
  const h = Math.max(1, Math.min(height - top, Math.ceil(firstState.box.height + m * 2)));
  const textHash = subtitleKey(
    JSON.stringify(["lyric-v2",firstState.ordered.map(it=>[it.start,it.duration,it.text]),style,width,height]),
  );
  return rasterizePictures(overlayPictures(spans),textHash,current,width,height,left,top,w,h,
    (ctx,time)=>drawLyricStream(ctx,items,style,time,width,height));
}
