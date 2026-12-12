import {mediaQuad} from "./mediaGeometry";
import {clipRanges} from "./model";
import { ToolbarButton } from './ui/inspector/ToolbarControls';
import { useDragFrame } from './useDragFrame';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { isNative, type MediaCrop, type Project } from './model';
import { cloneProject } from './projectClone';
import { placementAroundCrop, segmentLayout } from './projectSources';
import { screenGeometry, cropOf, sceneAt } from './scene';
import { ZoomTrack } from './autoZoom';
import { stickersAt } from './stickers';
import { t } from './i18n';
import {Check,X,RotateCcw,AlignHorizontalJustifyCenter,AlignVerticalJustifyCenter} from 'lucide-react';

type Point=[number,number];
type Node={projectPoint?:(p:Point)=>Point;id:string;kind:'video'|'image';map:(u:number,v:number)=>Point;unmap:(p:Point)=>Point;crop:MediaCrop;scale:number;angle:number;planeWidth:number;planeHeight:number};
const full:MediaCrop={x:0,y:0,width:1,height:1};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const rounded=(v:number,decimals=6)=>Number(v.toFixed(decimals));
/** Projective map from a unit rectangle to the screen's actual tilted quad. */
export function quadMap(q:number[][]) {
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=q;
  const sx=x0-x1+x2-x3,sy=y0-y1+y2-y3,dx1=x1-x2,dx2=x3-x2,dy1=y1-y2,dy2=y3-y2;
  const det=dx1*dy2-dx2*dy1;
  const g=Math.abs(det)<1e-10?0:(sx*dy2-dx2*sy)/det,h=Math.abs(det)<1e-10?0:(dx1*sy-sx*dy1)/det;
  const m=[x1-x0+g*x1,x3-x0+h*x3,x0,y1-y0+g*y1,y3-y0+h*y3,y0,g,h,1];
  const [a,b,c,d,e,f,i,j,k]=m;
  const inv=[e*k-f*j,c*j-b*k,b*f-c*e,f*i-d*k,a*k-c*i,c*d-a*f,d*j-e*i,b*i-a*j,a*e-b*d];
  const map=(v:number[],x:number,y:number):Point=>{const z=v[6]*x+v[7]*y+v[8];return Math.abs(z)<1e-9?[0,0]:[(v[0]*x+v[1]*y+v[2])/z,(v[3]*x+v[4]*y+v[5])/z]};
  return {map:(x:number,y:number)=>map(m,x,y),unmap:(p:Point)=>map(inv,...p)};
}
export default function CanvasMediaEditor({project,time,width,height,selected,group=[],snap=true,cancelLive,onSelect,editLive,edit,mode,onExit}:{group?:string[];snap?:boolean;cancelLive?:()=>void;mode:'transform'|'crop';onExit:()=>void;project:Project;time:number;width:number;height:number;selected:string;onSelect:(kind:'video'|'image',id:string)=>void;editLive:(fn:(p:Project)=>void,commit:boolean)=>void;edit:(fn:(p:Project)=>void)=>void}) {
  const [guides,setGuides]=useState<(number|null)[]>([]);
  const [sizes,setSizes]=useState<Record<string,Point>>({});
  const [crop,setCrop]=useState<{id:string;value:MediaCrop}|null>(null);
  const svg=useRef<SVGSVGElement>(null);
  const drag=useRef<{node:Node;ids:string[];kind:string;start:Point;initial:Project;crop:MediaCrop;turn:number;changed:boolean}|null>(null);
  const paths=[...new Set(project.stickers?.map(s=>s.sourcePath)||[])].join('|');
  useEffect(()=>{let active=true;for(const path of paths.split('|').filter(Boolean)){if(sizes[path])continue;const img=new Image();img.onload=()=>{if(active)setSizes(v=>({...v,[path]:[img.naturalWidth,img.naturalHeight]}));};img.src=isNative()?convertFileSrc(path):path;}return()=>{active=false;};},[paths]);
  const nodes=useMemo(()=>{
    const result:Node[]=[];const scene=sceneAt(project,time),segment=project.segments.find(s=>s.id===scene?.segmentId);
    const locked = project.lockedTracks || [];
    if(segment && !locked.includes("video")){const layout=segmentLayout(project,segment),c=cropOf(project),geo=screenGeometry(project,time,width,height,new ZoomTrack(project)),quad=quadMap(geo.quad);
      const start=clipRanges(project.segments).find(r=>r.segment.id===segment.id)?.start??0;
      const m=quadMap(mediaQuad(project,segment,time-start).map(({x,y})=>quad.map((x-c.x)/c.width,(y-c.y)/c.height)));
      const projectPoint=(p:Point):Point=>{const [x,y]=quad.unmap(p);return [x*c.width,y*c.height]};
      result.push({id:segment.id,kind:'video',projectPoint,...m,crop:segment.crop||full,scale:segment.placement?.scale||1,angle:segment.placement?.rotation||0,planeWidth:layout.width/project.width,planeHeight:layout.height/project.height});
    }
    if (!locked.includes("stickers")) for(const shown of stickersAt(project,time,project.intro?.enabled).stickers){const s=project.stickers!.find(s=>s.id===shown.id)!;
      const asset=s.mediaSourceId ? project.sources?.find(a=>a.id===s.mediaSourceId) : project.mediaAssets?.find(a=>a.sourcePath===s.sourcePath),size=sizes[s.sourcePath]||[asset?.width||1,asset?.height||1];
      const w=shown.width*shown.scale*width,h=w*size[1]/size[0],angle=shown.rotation*Math.PI/180;
      const map=(u:number,v:number):Point=>{const x=(u-.5)*w*(s.flipX?-1:1),y=(v-.5)*h*(s.flipY?-1:1);return [shown.x*width+x*Math.cos(angle)-y*Math.sin(angle),shown.y*height+x*Math.sin(angle)+y*Math.cos(angle)];};
      result.push({id:s.id,kind:'image',...quadMap([map(0,0),map(1,0),map(1,1),map(0,1)]),crop:s.crop||full,scale:s.width,angle:s.rotation,planeWidth:w/width,planeHeight:h/height});
    }return result;
  },[project,time,width,height,sizes]);
  const active=nodes.find(n=>n.id===selected),value=crop?.id===selected?crop.value:active?.crop||full;
  useEffect(()=>{setCrop(mode==='crop'&&active?{id:active.id,value:{...active.crop}}:null);},[selected,mode,active?.id]);
  const point=(e:ReactPointerEvent):Point=>{const r=svg.current!.getBoundingClientRect();return [(e.clientX-r.left)*width/r.width,(e.clientY-r.top)*height/r.height]};
  const corners=(n:Node)=>{const c=n.crop;return [[0,0],[1,0],[1,1],[0,1]].map(([x,y])=>n.map(c.x+c.width*x,c.y+c.height*y))};
  const bounds=(n:Node,axis:number)=>{const values=corners(n).map(p=>p[axis]),a=Math.min(...values),b=Math.max(...values);return [a,(a+b)/2,b]};
  const move=(doc:Project,base:Project,ids:string[],node:Node,start:Point,delta:Point)=>{
    const end:Point=[start[0]+delta[0],start[1]+delta[1]];
    const plane=node.projectPoint??nodes.find(n=>n.kind==="video")?.projectPoint;
    const [dx,dy]=plane?plane(end).map((v,i)=>v-plane(start)[i]):[delta[0]/width,delta[1]/height];
    for(const s of doc.segments.filter(s=>ids.includes(s.id))){
      const original=base.segments.find(x=>x.id===s.id)?.placement;
      s.placement={mode:"fit",scale:1,positionX:.5,positionY:.5,...original,
        offsetX:rounded((original?.offsetX??0)+dx),offsetY:rounded((original?.offsetY??0)+dy)};
    }
    for(const s of doc.stickers??[]){
      if(!ids.includes(s.id))continue;
      const original=base.stickers?.find(x=>x.id===s.id);
      if(original){s.x=rounded(original.x+delta[0]/width);s.y=rounded(original.y+delta[1]/height)}
    }
  };
  const align=(axis:number)=>{
    if(!active)return;
    const delta:Point=[0,0];delta[axis]=(axis?height:width)/2-bounds(active,axis)[1];
    edit(p=>move(p,project,group.includes(active.id)?group:[active.id],active,active.map(.5,.5),delta));
  };
  const begin=(e:ReactPointerEvent,node:Node,kind:string)=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();const grouped=mode==='transform'&&kind==='move'&&group.length>1&&group.includes(node.id);if(!grouped)onSelect(node.kind,node.id);if(mode==='crop'&&kind==='move')return;drag.current={node,ids:grouped?group:[node.id],kind,start:point(e),initial:cloneProject(project),turn:0,crop:{...(selected===node.id?value:node.crop)},changed:false};svg.current!.setPointerCapture(e.pointerId);};
  const update=(e:ReactPointerEvent,commit=false)=>{const d=drag.current;if(!d)return;const now=point(e),[u,v]=d.node.unmap(now),[u0,v0]=d.node.unmap(d.start);d.changed=true;
    if(d.kind.startsWith('crop-')){let {x,y,width:w,height:h}=d.crop;let right=x+w,bottom=y+h;const edge=d.kind.slice(5);
      if(edge.includes('w'))x=clamp(x+u-u0,0,right-.01);if(edge.includes('e'))right=clamp(right+u-u0,x+.01,1);
      if(edge.includes('n'))y=clamp(y+v-v0,0,bottom-.01);if(edge.includes('s'))bottom=clamp(bottom+v-v0,y+.01,1);
      setCrop({id:d.node.id,value:{x:rounded(x,4),y:rounded(y,4),width:rounded(right-x,4),height:rounded(bottom-y,4)}});return;
    }
    if(d.kind==="move"){
      const delta:Point=[now[0]-d.start[0],now[1]-d.start[1]];
      const lines:(number|null)[]=[null,null];
      if(snap&&!e.altKey&&Math.hypot(...delta)>4){
        for(const axis of [0,1]){
          const extent=axis?height:width;
          const targets=[0,extent*.05,extent/2,extent*.95,extent,...nodes.filter(n=>!d.ids.includes(n.id)).flatMap(n=>bounds(n,axis))];
          let best=4,adjust=0;
          for(const edge of bounds(d.node,axis))for(const target of targets){
            const diff=target-edge-delta[axis];
            if(Math.abs(diff)<best){best=Math.abs(diff);adjust=diff;lines[axis]=target}
          }
          delta[axis]+=adjust;
        }
      }
      setGuides(commit?[]:lines);
      editLive(p=>move(p,d.initial,d.ids,d.node,d.start,delta),commit);return;
    }
    // Unwrap the angle across ±π, including drags spanning multiple turns.
    const turn=(angle:number)=>{
      d.turn+=Math.atan2(Math.sin(angle-d.turn),Math.cos(angle-d.turn));
      return d.turn*180/Math.PI;
    };
    const snapAngle=(v:number)=>{const near=Math.round(v/15)*15;return snap&&!e.altKey&&Math.abs(near-v)<1.25?near:v};
    editLive(p=>{
      if(d.node.kind==='image'){const original=d.initial.stickers!.find(s=>s.id===d.node.id)!,s=p.stickers!.find(s=>s.id===d.node.id)!;
        if(d.kind==='rotate'){const center=d.node.map(d.crop.x+d.crop.width/2,d.crop.y+d.crop.height/2);
          s.rotation=snapAngle(original.rotation+turn(Math.atan2(now[1]-center[1],now[0]-center[0])-Math.atan2(d.start[1]-center[1],d.start[0]-center[0])));
          const angle=(s.rotation-original.rotation)*Math.PI/180;
          const x=original.x*width-center[0],y=original.y*height-center[1];
          s.x=(center[0]+x*Math.cos(angle)-y*Math.sin(angle))/width;
          s.y=(center[1]+x*Math.sin(angle)+y*Math.cos(angle))/height;}
        else {
          const center=d.node.map(d.crop.x+d.crop.width/2,d.crop.y+d.crop.height/2);
          const distance=(p:Point)=>Math.hypot(p[0]-center[0],p[1]-center[1]);
          s.width=clamp(original.width*distance(now)/Math.max(.001,distance(d.start)),.01,5);
          const factor=s.width/Math.max(.001,original.width);
          s.x=center[0]/width+(original.x-center[0]/width)*factor;
          s.y=center[1]/height+(original.y-center[1]/height)*factor;
        }
        if(d.kind==='resize')s.width=rounded(s.width);
      }else {const original=d.initial.segments.find(s=>s.id===d.node.id)!,s=p.segments.find(s=>s.id===d.node.id)!;s.placement={mode:'fit',scale:1,positionX:.5,positionY:.5,...original.placement};
        {
          const cx=d.crop.x+d.crop.width/2, cy=d.crop.y+d.crop.height/2;
          const w=d.node.planeWidth*p.width, h=d.node.planeHeight*p.height;
          const x=(u-cx)*w, y=(v-cy)*h, startX=(u0-cx)*w, startY=(v0-cy)*h;
          if(d.kind==='rotate'){
            const delta=Math.atan2(startX*y-startY*x,startX*x+startY*y)*(!!original.mediaStyle?.flipX!==!!original.mediaStyle?.flipY?-1:1);
            s.placement.rotation=rounded(snapAngle((original.placement?.rotation??0)+turn(delta)));
          } else {
            const factor=Math.hypot(x,y)/Math.max(1e-6,Math.hypot(startX,startY));
            s.placement.scale=rounded(clamp((original.placement?.scale??1)*factor,.01,10));
          }
          s.placement=placementAroundCrop(p,original,s.placement);
        }
      }
    },commit);
  };
  const frames=useDragFrame(update);
  const abortDrag=()=>{frames.cancel();setGuides([]);const d=drag.current;drag.current=null;if(d?.changed&&!d.kind.startsWith("crop-")){if(cancelLive)cancelLive();else editLive(p=>Object.assign(p,d.initial),true)}};
  const polygon=(node:Node,c:MediaCrop)=>[node.map(c.x,c.y),node.map(c.x+c.width,c.y),node.map(c.x+c.width,c.y+c.height),node.map(c.x,c.y+c.height)].map(p=>p.join(',')).join(' ');
  const rotationHandle=(()=>{
    if(!active)return [0,0];
    const top=active.map(value.x+value.width/2,value.y);
    const mid=active.map(value.x+value.width/2,value.y+value.height/2);
    const distance=Math.max(.001,Math.hypot(top[0]-mid[0],top[1]-mid[1]));
    // Keep the grip on the rotation axis even when the top edge leaves the canvas.
    const dx=(top[0]-mid[0])/distance,dy=(top[1]-mid[1])/distance;
    const limit=(origin:number,dir:number,size:number)=>Math.abs(dir)<1e-8?Infinity:
      ((dir>0?size-14:14)-origin)/dir;
    const radius=Math.max(0,Math.min(distance+24,limit(mid[0],dx,width),limit(mid[1],dy,height)));
    return [clamp(mid[0]+radius*dx,10,width-10),clamp(mid[1]+radius*dy,10,height-10)];
  })();
  const applyCrop=(reset=false)=>{if(!active)return;edit(p=>{const item=active.kind==='image'?p.stickers!.find(s=>s.id===active.id):p.segments.find(s=>s.id===active.id);if(item)item.crop=reset?{...full}:{...value};});setCrop(reset?{id:active.id,value:{...full}}:null);if(!reset)onExit();};
  return <div className="canvas-media-editor" tabIndex={-1} onPointerDownCapture={e=>e.currentTarget.focus()} onKeyDown={e=>{if(e.key==='Escape'){onExit();setCrop(null);abortDrag();}}}>
    <svg ref={svg} viewBox={`0 0 ${width} ${height}`} onPointerMove={e=>{if(drag.current)frames.move(e)}} onPointerUp={e=>{frames.finish(e,!!drag.current?.changed);drag.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}} onPointerCancel={abortDrag} onLostPointerCapture={abortDrag}>
      {nodes.map(node=><polygon key={node.id} data-media-id={node.id} aria-label={node.kind==='image'?t('选择画面图片'):t('选择画面视频')} points={polygon(node,node.crop)} fill="transparent" className="media-hit" onPointerDown={e=>begin(e,node,'move')} />)}
      {guides.length>0&&<rect x={width*.05} y={height*.05} width={width*.9} height={height*.9} fill="none" stroke="#92caff88" strokeDasharray="4 5" pointerEvents="none"/>}
      {guides.map((v,i)=>v===null?null:<line key={i} x1={i?0:v} x2={i?width:v} y1={i?v:0} y2={i?v:height} stroke="#52cfff" strokeWidth={1} pointerEvents="none"/>)}
      {nodes.filter(n=>group.includes(n.id)&&n!==active).map(n=><polygon key={n.id} className="media-selection" pointerEvents="none" points={polygon(n,n.crop)}/>)}
      {active&&<g><polygon className="media-selection" points={polygon(active,value)} />
        {(crop?[['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',.5,1],['sw',0,1],['w',0,.5]]:[['nw',0,0],['ne',1,0],['se',1,1],['sw',0,1]]).map(([edge,x,y])=>{const [cx,cy]=active.map(value.x+Number(x)*value.width,value.y+Number(y)*value.height);return <circle key={edge} role="button" aria-label={`${crop?t('裁剪'):t('缩放')} ${edge}`} cx={clamp(cx,6,width-6)} cy={clamp(cy,6,height-6)} r={5} className="media-handle" onPointerDown={e=>begin(e,active,crop?'crop-'+edge:'resize')} />;})}
        {!crop&&<line className="media-selection" x1={active.map(value.x+value.width/2,value.y)[0]} y1={active.map(value.x+value.width/2,value.y)[1]} x2={rotationHandle[0]} y2={rotationHandle[1]}/>}
        {!crop&&<circle role="button" aria-label={t('旋转媒体')} cx={rotationHandle[0]} cy={rotationHandle[1]} r={5} className="media-handle" onPointerDown={e=>begin(e,active,'rotate')} />}
      </g>}
    </svg>
    {active&&mode==="transform"&&<div className="media-crop-actions insp-modern" role="toolbar" aria-label={t("对齐画布")}>
      <ToolbarButton ariaLabel={t("水平居中")} onClick={()=>align(0)} icon={AlignHorizontalJustifyCenter}/>
      <ToolbarButton ariaLabel={t("垂直居中")} onClick={()=>align(1)} icon={AlignVerticalJustifyCenter}/>
    </div>}
    {active&&mode==='crop'&&<div className="media-crop-actions insp-modern" role="toolbar" aria-label={t('素材裁剪')}>
      <ToolbarButton ariaLabel={t('应用裁剪')} onClick={()=>applyCrop()} icon={Check}/>
      <ToolbarButton ariaLabel={t('取消')} onClick={onExit} icon={X}/>
      <ToolbarButton ariaLabel={t('重置裁剪')} onClick={()=>applyCrop(true)} icon={RotateCcw}/>
    </div>}
  </div>;
}
