import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { isNative, type MediaCrop, type Project } from './model';
import { placementAroundCrop, segmentLayout } from './projectSources';
import { screenGeometry, cropOf, sceneAt } from './scene';
import { ZoomTrack } from './autoZoom';
import { stickersAt } from './stickers';
import { t } from './i18n';
import {Check,X,RotateCcw} from 'lucide-react';

type Point=[number,number];
type Node={id:string;kind:'video'|'image';map:(u:number,v:number)=>Point;unmap:(p:Point)=>Point;crop:MediaCrop;scale:number;angle:number;planeWidth:number;planeHeight:number};
const full:MediaCrop={x:0,y:0,width:1,height:1};
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const rounded=(v:number,decimals=2)=>Number(v.toFixed(decimals));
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
export default function CanvasMediaEditor({project,time,width,height,selected,onSelect,editLive,edit,mode,onExit}:{mode:'transform'|'crop';onExit:()=>void;project:Project;time:number;width:number;height:number;selected:string;onSelect:(kind:'video'|'image',id:string)=>void;editLive:(fn:(p:Project)=>void,commit:boolean)=>void;edit:(fn:(p:Project)=>void)=>void}) {
  const [sizes,setSizes]=useState<Record<string,Point>>({});
  const [crop,setCrop]=useState<{id:string;value:MediaCrop}|null>(null);
  const svg=useRef<SVGSVGElement>(null);
  const drag=useRef<{node:Node;kind:string;start:Point;initial:Project;crop:MediaCrop;changed:boolean}|null>(null);
  const paths=[...new Set(project.stickers?.map(s=>s.sourcePath)||[])].join('|');
  useEffect(()=>{let active=true;for(const path of paths.split('|').filter(Boolean)){if(sizes[path])continue;const img=new Image();img.onload=()=>{if(active)setSizes(v=>({...v,[path]:[img.naturalWidth,img.naturalHeight]}));};img.src=isNative()?convertFileSrc(path):path;}return()=>{active=false;};},[paths]);
  const nodes=useMemo(()=>{
    const result:Node[]=[];const scene=sceneAt(project,time),segment=project.segments.find(s=>s.id===scene?.segmentId);
    if(segment){const layout=segmentLayout(project,segment),c=cropOf(project),geo=screenGeometry(project,time,width,height,new ZoomTrack(project)),quad=quadMap(geo.quad);
      const angle=(segment.placement?.rotation||0)*Math.PI/180;
      const map=(u:number,v:number):Point=>{const dx=(u-.5)*layout.width,dy=(v-.5)*layout.height;const x=layout.left+layout.width/2+dx*Math.cos(angle)-dy*Math.sin(angle),y=layout.top+layout.height/2+dx*Math.sin(angle)+dy*Math.cos(angle);return quad.map((x/project.width-c.x)/c.width,(y/project.height-c.y)/c.height);};
      const m=quadMap([map(0,0),map(1,0),map(1,1),map(0,1)]);
      result.push({id:segment.id,kind:'video',...m,crop:segment.crop||full,scale:segment.placement?.scale||1,angle:segment.placement?.rotation||0,planeWidth:layout.width/project.width,planeHeight:layout.height/project.height});
    }
    for(const shown of stickersAt(project,time,project.intro?.enabled).stickers){const s=project.stickers!.find(s=>s.id===shown.id)!;
      const asset=project.mediaAssets?.find(a=>a.sourcePath===s.sourcePath),size=sizes[s.sourcePath]||[asset?.width||1,asset?.height||1];
      const w=shown.width*shown.scale*width,h=w*size[1]/size[0],angle=shown.rotation*Math.PI/180;
      const map=(u:number,v:number):Point=>{const x=(u-.5)*w,y=(v-.5)*h;return [shown.x*width+x*Math.cos(angle)-y*Math.sin(angle),shown.y*height+x*Math.sin(angle)+y*Math.cos(angle)];};
      result.push({id:s.id,kind:'image',...quadMap([map(0,0),map(1,0),map(1,1),map(0,1)]),crop:s.crop||full,scale:s.width,angle:s.rotation,planeWidth:w/width,planeHeight:h/height});
    }return result;
  },[project,time,width,height,sizes]);
  const active=nodes.find(n=>n.id===selected),value=crop?.id===selected?crop.value:active?.crop||full;
  useEffect(()=>{setCrop(mode==='crop'&&active?{id:active.id,value:{...active.crop}}:null);},[selected,mode,active?.id]);
  const point=(e:ReactPointerEvent):Point=>{const r=svg.current!.getBoundingClientRect();return [(e.clientX-r.left)*width/r.width,(e.clientY-r.top)*height/r.height]};
  const begin=(e:ReactPointerEvent,node:Node,kind:string)=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();onSelect(node.kind,node.id);if(mode==='crop'&&kind==='move')return;drag.current={node,kind,start:point(e),initial:structuredClone(project),crop:{...(selected===node.id?value:node.crop)},changed:false};svg.current!.setPointerCapture(e.pointerId);};
  const update=(e:ReactPointerEvent,commit=false)=>{const d=drag.current;if(!d)return;const now=point(e),[u,v]=d.node.unmap(now),[u0,v0]=d.node.unmap(d.start);d.changed=true;
    if(d.kind.startsWith('crop-')){let {x,y,width:w,height:h}=d.crop;let right=x+w,bottom=y+h;const edge=d.kind.slice(5);
      if(edge.includes('w'))x=clamp(x+u-u0,0,right-.01);if(edge.includes('e'))right=clamp(right+u-u0,x+.01,1);
      if(edge.includes('n'))y=clamp(y+v-v0,0,bottom-.01);if(edge.includes('s'))bottom=clamp(bottom+v-v0,y+.01,1);
      setCrop({id:d.node.id,value:{x:rounded(x,4),y:rounded(y,4),width:rounded(right-x,4),height:rounded(bottom-y,4)}});return;
    }
    editLive(p=>{
      if(d.node.kind==='image'){const original=d.initial.stickers!.find(s=>s.id===d.node.id)!,s=p.stickers!.find(s=>s.id===d.node.id)!;
        if(d.kind==='move'){s.x=original.x+(now[0]-d.start[0])/width;s.y=original.y+(now[1]-d.start[1])/height;}
        else if(d.kind==='rotate'){const center=d.node.map(.5,.5);s.rotation=Math.round((original.rotation+(Math.atan2(now[1]-center[1],now[0]-center[0])-Math.atan2(d.start[1]-center[1],d.start[0]-center[0]))*180/Math.PI)*100)/100;}
        else s.width=clamp(original.width*Math.hypot(u-.5,v-.5)/Math.max(.01,Math.hypot(u0-.5,v0-.5)),.01,5);
        if(d.kind==='move'){s.x=rounded(s.x);s.y=rounded(s.y);}else if(d.kind==='resize')s.width=rounded(s.width);
      }else {const original=d.initial.segments.find(s=>s.id===d.node.id)!,s=p.segments.find(s=>s.id===d.node.id)!;s.placement={mode:'fit',scale:1,positionX:.5,positionY:.5,...original.placement};
        if(d.kind==='move'){
          const a=(original.placement?.rotation||0)*Math.PI/180;
          const dx=(u-u0)*d.node.planeWidth, dy=(v-v0)*d.node.planeHeight;
          s.placement.offsetX=rounded((original.placement?.offsetX||0)+dx*Math.cos(a)-dy*Math.sin(a),4);
          s.placement.offsetY=rounded((original.placement?.offsetY||0)+dx*Math.sin(a)+dy*Math.cos(a),4);
        } else {
          const cx=d.crop.x+d.crop.width/2, cy=d.crop.y+d.crop.height/2;
          const w=d.node.planeWidth*p.width, h=d.node.planeHeight*p.height;
          const x=(u-cx)*w, y=(v-cy)*h, startX=(u0-cx)*w, startY=(v0-cy)*h;
          if(d.kind==='rotate'){
            const delta=Math.atan2(startX*y-startY*x,startX*x+startY*y);
            s.placement.rotation=rounded((original.placement?.rotation??0)+delta*180/Math.PI);
          } else {
            const factor=Math.hypot(x,y)/Math.max(1e-6,Math.hypot(startX,startY));
            s.placement.scale=rounded(clamp((original.placement?.scale??1)*factor,.01,10));
          }
          s.placement=placementAroundCrop(p,original,s.placement);
        }
      }
    },commit);
  };
  const polygon=(node:Node,c:MediaCrop)=>[node.map(c.x,c.y),node.map(c.x+c.width,c.y),node.map(c.x+c.width,c.y+c.height),node.map(c.x,c.y+c.height)].map(p=>p.join(',')).join(' ');
  const applyCrop=(reset=false)=>{if(!active)return;edit(p=>{const item=active.kind==='image'?p.stickers!.find(s=>s.id===active.id):p.segments.find(s=>s.id===active.id);if(item)item.crop=reset?{...full}:{...value};});setCrop(reset?{id:active.id,value:{...full}}:null);if(!reset)onExit();};
  return <div className="canvas-media-editor" tabIndex={-1} onPointerDownCapture={e=>e.currentTarget.focus()} onKeyDown={e=>{if(e.key==='Escape'){onExit();setCrop(null);const d=drag.current;if(d?.changed&&!d.kind.startsWith('crop-'))editLive(p=>Object.assign(p,d.initial),true);drag.current=null;}}}>
    <svg ref={svg} viewBox={`0 0 ${width} ${height}`} onPointerMove={e=>update(e)} onPointerUp={e=>{if(drag.current?.changed)update(e,true);drag.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}} onPointerCancel={()=>{const d=drag.current;if(d?.changed&&!d.kind.startsWith('crop-'))editLive(p=>Object.assign(p,d.initial),true);drag.current=null;}}>
      {nodes.map(node=><polygon key={node.id} data-media-id={node.id} aria-label={node.kind==='image'?t('选择画面图片'):t('选择画面视频')} points={polygon(node,node.crop)} fill="transparent" className="media-hit" onPointerDown={e=>begin(e,node,'move')} />)}
      {active&&<g><polygon className="media-selection" points={polygon(active,value)} />
        {(crop?[['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',.5,1],['sw',0,1],['w',0,.5]]:[['nw',0,0],['ne',1,0],['se',1,1],['sw',0,1]]).map(([edge,x,y])=>{const [cx,cy]=active.map(value.x+Number(x)*value.width,value.y+Number(y)*value.height);return <circle key={edge} role="button" aria-label={`${crop?t('裁剪'):t('缩放')} ${edge}`} cx={cx} cy={cy} r={5} className="media-handle" onPointerDown={e=>begin(e,active,crop?'crop-'+edge:'resize')} />;})}
        {!crop&&<circle role="button" aria-label={t('旋转媒体')} cx={active.map(value.x+value.width/2,value.y)[0]} cy={active.map(value.x+value.width/2,value.y)[1]-24} r={5} className="media-handle" onPointerDown={e=>begin(e,active,'rotate')} />}
      </g>}
    </svg>
    {active&&mode==='crop'&&<div className="media-crop-actions" role="toolbar" aria-label={t('素材裁剪')}>
      <button title={t('应用裁剪')} aria-label={t('应用裁剪')} onClick={()=>applyCrop()}><Check size={17}/></button>
      <button title={t('取消')} aria-label={t('取消')} onClick={onExit}><X size={17}/></button>
      <button title={t('重置裁剪')} aria-label={t('重置裁剪')} onClick={()=>applyCrop(true)}><RotateCcw size={16}/></button>
    </div>}
  </div>;
}
