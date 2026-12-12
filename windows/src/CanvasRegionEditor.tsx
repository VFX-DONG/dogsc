import {followMask} from "./followGeometry";
import { useDragFrame } from './useDragFrame';
import {useEffect,useMemo,useRef,useState,type PointerEvent as Pointer} from 'react';
import {convertFileSrc} from '@tauri-apps/api/core';
import {isNative,type Project} from './model';
import {cloneProject} from './projectClone';
import {sceneAt,screenGeometry,cropOf} from './scene';
import {resolveSource} from './projectSources';
import {cameraGeometry} from './camera';
import {ZoomTrack} from './autoZoom';
import {quadMap} from './CanvasMediaEditor';
import {t} from './i18n';

type Kind='redactions'|'camera'|'cameraMotions'|'screenMotions'|'zooms';
type Point=[number,number];
const clamp=(n:number,a=0,b=1)=>Math.min(b,Math.max(a,n));
const round=(n:number)=>Number(n.toFixed(6));
export default function CanvasRegionEditor({project,time,width,height,kind,id,editLive,cancelLive}:{cancelLive?:()=>void;project:Project;time:number;width:number;height:number;kind:Kind|null;id:string;editLive:(fn:(p:Project)=>void,commit:boolean)=>void}) {
  const svg=useRef<SVGSVGElement>(null);
  const [aspect,setAspect]=useState(16/9);
  const [focusMode,setFocusMode]=useState(false);
  useEffect(()=>setFocusMode(false),[kind,id]);
  const scene=sceneAt(project,time);
  const segment=project.segments.find(s=>s.id===scene?.segmentId);
  const cameraPath=segment?resolveSource(project,segment).camera?.sourcePath:project.camera?.sourcePath;
  useEffect(()=>{if(!cameraPath)return;const video=document.createElement('video');video.preload='metadata';video.onloadedmetadata=()=>{if(video.videoWidth&&video.videoHeight)setAspect(video.videoWidth/video.videoHeight);};video.src=isNative()?convertFileSrc(cameraPath):cameraPath;return()=>{video.onloadedmetadata=null;video.removeAttribute('src');video.load();};},[cameraPath]);
  const region=useMemo(()=>{
    if(!kind)return null;
    const item=kind==='camera'?project.camera:project[kind]?.find(v=>v.id===id);
    if(!item)return null;
    if('start' in item&&(time<item.start||time>=item.start+item.duration))return null;
    const zooms=new ZoomTrack(project),geo=screenGeometry(project,time,width,height,zooms),quad=quadMap(geo.quad),crop=cropOf(project);
    const plane={map:(x:number,y:number)=>quad.map((x-crop.x)/crop.width,(y-crop.y)/crop.height),unmap:(p:Point):Point=>{const [x,y]=quad.unmap(p);return[crop.x+x*crop.width,crop.y+y*crop.height];}};
    if(focusMode&&(kind==='zooms'||kind==='screenMotions')) {
      const effect=(item as Project['zooms'][number]).focusEffect;
      if(effect) {
        const f=scene?.effects.focus;
        const cx=effect.target==='fixed'?effect.x:crop.x+(f?.centerX??.5)*crop.width,cy=effect.target==='fixed'?effect.y:crop.y+(f?.centerY??.5)*crop.height;
        const short=Math.min(geo.card[2],geo.card[3]);
        const aspectX = effect.shape === 'ellipse' || effect.shape === 'pill' ? 1.65 : effect.shape === 'rect' ? 1.5 : 1;
        const rw=short*effect.size*aspectX/Math.max(1,geo.card[2])*crop.width,rh=short*effect.size/Math.max(1,geo.card[3])*crop.height;
        return {map:(u:number,v:number)=>plane.map(cx+(u-.5)*rw,cy+(v-.5)*rh),unmap:plane.unmap,rect:[cx-rw/2,cy-rh/2,rw,rh],kind,id,focus:true,center:[cx,cy],shape:effect.shape==='radial'||effect.shape==='ellipse'?'ellipse':'rect'};
      }
    }
    if(kind==='redactions'){
      const r=followMask(project,project.redactions!.find(v=>v.id===id)!,time);
      const shape = r.shape || 'rect';
      const ptr = r.target === 'pointer' ? zooms.cursorAt(project, time).position : null;
      let cx = ptr ? ptr[0] : r.x + r.width / 2;
      let cy = ptr ? ptr[1] : r.y + r.height / 2;
      let rw = r.width;
      let rh = r.height;
      if (shape === 'circle') {
        const pxW = rw * project.width, pxH = rh * project.height;
        const side = Math.min(pxW, pxH);
        rw = side / Math.max(1, project.width);
        rh = side / Math.max(1, project.height);
      }
      cx = clamp(cx, rw / 2, 1 - rw / 2);
      cy = clamp(cy, rh / 2, 1 - rh / 2);
      const rx = cx - rw / 2, ry = cy - rh / 2;
      return {map:(u:number,v:number)=>plane.map(rx+u*rw,ry+v*rh),unmap:plane.unmap,rect:[rx,ry,rw,rh],kind,id,shape:shape==='circle'||shape==='ellipse'?'ellipse':'rect',circle:shape==='circle'};
    }
    if(kind==='camera'||kind==='cameraMotions'){
      if(!project.camera?.enabled||!cameraPath)return null;
      const rect=cameraGeometry(project,time,width,height,scene?.scale||1,aspect).rect;
      return {map:(u:number,v:number):Point=>[rect[0]+u*rect[2],rect[1]+v*rect[3]],unmap:(p:Point):Point=>[p[0]/width,p[1]/height],rect,kind,id};
    }
    if(kind==='zooms'){
      const z=project.zooms.find(v=>v.id===id)!;const size=1/Math.max(1,z.scale);
      return {map:(u:number,v:number)=>quad.map(z.x+(u-.5)*size,z.y+(v-.5)*size),unmap:quad.unmap,rect:[z.x-size/2,z.y-size/2,size,size],kind,id};
    }
    return {map:quad.map,unmap:(p:Point):Point=>[p[0]/width,p[1]/height],rect:geo.card,kind,id};
  },[project,time,width,height,kind,id,aspect,cameraPath,focusMode]);
  const drag=useRef<{region:NonNullable<typeof region>;start:Point;edge:string;initial:Project;changed:boolean}|null>(null);
  const point=(e:Pointer):Point=>{const r=svg.current!.getBoundingClientRect();return[(e.clientX-r.x)*width/r.width,(e.clientY-r.y)*height/r.height];};
  const begin=(e:Pointer,edge:string)=>{if(!region||e.button!==0)return;e.preventDefault();e.stopPropagation();drag.current={region,start:point(e),edge,initial:cloneProject(project),changed:false};svg.current!.setPointerCapture(e.pointerId);};
  const update=(e:Pointer,commit=false)=>{
    const d=drag.current;if(!d)return;const now=point(e);if(!d.changed&&Math.hypot(now[0]-d.start[0],now[1]-d.start[1])<1)return;d.changed=true;
    const a=d.region.unmap(d.start),b=d.region.unmap(now),dx=b[0]-a[0],dy=b[1]-a[1];
    editLive(p=>{
      const k=d.region.kind,original=k==='camera'?d.initial.camera:d.initial[k]!.find(v=>v.id===d.region.id)!,target=k==='camera'?p.camera:p[k]!.find(v=>v.id===d.region.id)!;
      if(!original||!target)return;
      if(d.region.focus && d.region.center) {
        const o=(original as Project['zooms'][number]).focusEffect,r=(target as Project['zooms'][number]).focusEffect;
        if(!o||!r)return;
        r.target='fixed';r.x=d.region.center[0];r.y=d.region.center[1];
        if(d.edge==='move'){r.x=round(clamp(r.x+dx));r.y=round(clamp(r.y+dy));}
        else {const center=d.region.map(.5,.5),ratio=Math.hypot(now[0]-center[0],now[1]-center[1])/Math.max(1,Math.hypot(d.start[0]-center[0],d.start[1]-center[1]));r.size=round(clamp(o.size*ratio,.1,1));}
      }else if(k==='redactions'){
        const o=followMask(d.initial,original as NonNullable<Project['redactions']>[number],time),r=target as typeof o;
        if(o.followPlane)Object.assign(r,o);
        if(d.edge==='move'){
          if (r.target === 'pointer') r.target = 'fixed';
          r.x=round(clamp(o.x+dx,0,1-o.width));r.y=round(clamp(o.y+dy,0,1-o.height));
        }
        else if ('circle' in d.region && d.region.circle) {
          const center = d.region.map(.5, .5);
          const ratio = Math.hypot(now[0] - center[0], now[1] - center[1]) / Math.max(1, Math.hypot(d.start[0] - center[0], d.start[1] - center[1]));
          const nw = clamp(o.width * ratio, 0.02, 1), nh = clamp(o.height * ratio, 0.02, 1);
          const cx = o.x + o.width / 2, cy = o.y + o.height / 2;
          Object.assign(r, { x: round(clamp(cx - nw / 2, 0, 1 - nw)), y: round(clamp(cy - nh / 2, 0, 1 - nh)), width: round(nw), height: round(nh) });
        }
        else {let x=o.x,y=o.y,right=x+o.width,bottom=y+o.height;
          if(d.edge.includes('w'))x=clamp(x+dx,0,right-.01);if(d.edge.includes('e'))right=clamp(right+dx,x+.01,1);
          if(d.edge.includes('n'))y=clamp(y+dy,0,bottom-.01);if(d.edge.includes('s'))bottom=clamp(bottom+dy,y+.01,1);
          Object.assign(r,{x:round(x),y:round(y),width:round(right-x),height:round(bottom-y)});
        }
      }else if(d.edge==='move'){
        const rect=d.region.rect;
        const fx=k==='camera'||k==='cameraMotions'?width/Math.max(1,width-rect[2]):1,fy=k==='camera'||k==='cameraMotions'?height/Math.max(1,height-rect[3]):1;
        target.x=round(clamp(original.x+dx*fx));target.y=round(clamp(original.y+dy*fy));
      }else {
        const center=d.region.map(.5,.5),ratio=Math.hypot(now[0]-center[0],now[1]-center[1])/Math.max(1,Math.hypot(d.start[0]-center[0],d.start[1]-center[1]));
        if(k==='camera'||k==='cameraMotions'){const o=original as NonNullable<Project['camera']>,r=target as typeof o;r.size=round(clamp(o.size*ratio,.05,1));}
        else {const o=original as Project['zooms'][number],r=target as typeof o;r.scale=round(clamp(k==='zooms'?o.scale/ratio:o.scale*ratio,k==='zooms'?1:.05,k==='zooms'?8:4));}
      }
    },commit);
  };
  const frames=useDragFrame(update);
  if(!region)return null;
  const corners=([['nw',0,0],['ne',1,0],['se',1,1],['sw',0,1]] as const);
  const handles=kind==='redactions' && !('circle' in region && region.circle)?[...corners,['n',.5,0],['e',1,.5],['s',.5,1],['w',0,.5]]:corners;
  const cancel=()=>{frames.cancel();const d=drag.current;if(d?.changed){if(cancelLive)cancelLive();else editLive(p=>Object.assign(p,d.initial),true)}drag.current=null;};
  return <div className="canvas-region-editor" tabIndex={-1} onPointerDownCapture={e=>e.currentTarget.focus()} onKeyDown={e=>{if(e.key==='Escape')cancel();}}>
    {(kind==='zooms'||kind==='screenMotions')&&project[kind]?.find(v=>v.id===id)?.focusEffect&&<div className="media-edit-toolbar">
      <button aria-pressed={!focusMode} onClick={()=>setFocusMode(false)}>{t('画面变换')}</button><button aria-pressed={focusMode} onClick={()=>setFocusMode(true)}>{t('聚焦区域')}</button>
    </div>}
    <svg ref={svg} viewBox={`0 0 ${width} ${height}`} onPointerMove={e=>{if(drag.current)frames.move(e)}} onPointerUp={e=>{frames.finish(e,!!drag.current?.changed);drag.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}} onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {'shape' in region && region.shape === 'ellipse' ? (
        <polygon className="region-selection" aria-label={t('移动效果区域')} points={Array.from({length:36},(_,i)=>{const a=i/36*Math.PI*2;return region.map(.5+.5*Math.cos(a),.5+.5*Math.sin(a)).join(',');}).join(' ')} onPointerDown={e=>begin(e,'move')}/>
      ) : (
        <polygon className="region-selection" aria-label={t('移动效果区域')} points={corners.map(([,x,y])=>region.map(x,y).join(',')).join(' ')} onPointerDown={e=>begin(e,'move')}/>
      )}
      {handles.map(([edge,x,y])=>{const [cx,cy]=region.map(Number(x),Number(y));return <circle key={edge} className="media-handle" aria-label={`${t('调整效果区域')} ${edge}`} cx={cx} cy={cy} r={5} onPointerDown={e=>begin(e,String(edge))}/>;})}
    </svg>
  </div>;
}

