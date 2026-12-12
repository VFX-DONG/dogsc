import {useEffect,useRef,useState,type RefObject,type PointerEvent as ReactPointerEvent} from "react";
import type {EffectSelection} from "./effectSelection";
import {selectionBox,intersects,type Box} from "./timelineInteractionGeometry";
export interface MarqueeSelection {clips:string[];effects:EffectSelection[]}
export default function useTimelineMarquee(scroll:RefObject<HTMLDivElement|null>,commit:(selection:MarqueeSelection,add:boolean)=>void,begin:()=>()=>void) {
 const [box,setBox]=useState<Box|null>(null),active=useRef<{x:number;y:number;clientX:number;clientY:number;originX:number;originY:number;pinnedStart:boolean;pointer:number;add:boolean;started:boolean;finish:()=>void}|null>(null);
 const latest=useRef({commit,begin});latest.current={commit,begin};const raf=useRef(0),suppress=useRef(false);
 function update(){const a=active.current,content=scroll.current?.querySelector<HTMLElement>(".timeline-content");if(!a||!content||!a.started)return;
  const pinned=content.closest?.(".is-main-pinned")?.querySelector(".video-track")?.getBoundingClientRect();
  const r=content.getBoundingClientRect(),startY=a.pinnedStart?a.originY-r.top:a.y,b=selectionBox(a.x,startY,Math.max(0,a.clientX-r.left),Math.max(36,a.clientY-r.top));setBox(b);
  // A pinned clip can cover scrolled effects. Keep the offscreen part of
  // a drag that started in the auxiliary rows while excluding hidden hits.
  const floor=pinned?Math.min(a.pinnedStart?Infinity:startY,pinned.bottom-r.top):b.top;
  const top=Math.max(b.top,floor);
  const effectsBox={...b,top,height:b.top+b.height-top};
  const selected:MarqueeSelection={clips:[],effects:[]};
  for(const el of content.querySelectorAll<HTMLElement>("[data-timeline-clip],[data-effect-id]")){
   const hit=el.dataset.timelineClip?b:effectsBox;
   const item=el.getBoundingClientRect();if(hit.height<0||!intersects(hit,{left:item.left-r.left,top:item.top-r.top,width:item.width,height:item.height}))continue;
   if(el.dataset.timelineClip)selected.clips.push(el.dataset.timelineClip);
   else selected.effects.push({kind:el.dataset.effectKind as EffectSelection["kind"],id:el.dataset.effectId!});
  }latest.current.commit(selected,a.add);
 }
 function tick(){const a=active.current,el=scroll.current;if(!a||!el||!a.started)return;const r=el.getBoundingClientRect();
  const dx=a.clientX<r.left+24?-12:a.clientX>r.right-24?12:0,dy=a.clientY<r.top+42?-8:a.clientY>r.bottom-24?8:0;
  if(dx||dy){el.scrollLeft+=dx;el.scrollTop+=dy;update();}raf.current=requestAnimationFrame(tick);
 }
 function finish(cancel=false){const a=active.current;active.current=null;cancelAnimationFrame(raf.current);setBox(null);if(!a)return;
  if(scroll.current?.hasPointerCapture(a.pointer))scroll.current.releasePointerCapture(a.pointer);a.finish();suppress.current=a.started;if(cancel)latest.current.commit({clips:[],effects:[]},true);
 }
 useEffect(()=>()=>{cancelAnimationFrame(raf.current);const a=active.current;active.current=null;if(a&&scroll.current?.hasPointerCapture(a.pointer))scroll.current.releasePointerCapture(a.pointer);a?.finish();},[]);
 return {box,handlers:{
  onPointerDown:(e:ReactPointerEvent<HTMLDivElement>)=>{if(e.button!==0||active.current||(e.target as Element).closest("button,input,[role=slider],.ruler,.clip-insertion"))return;
   const content=scroll.current?.querySelector<HTMLElement>(".timeline-content");if(!content||!content.contains(e.target as Node))return;
   const r=content.getBoundingClientRect();if(e.clientY-r.top<36)return;
   e.preventDefault();const add=e.ctrlKey||e.metaKey||e.shiftKey;
   active.current={x:e.clientX-r.left,y:e.clientY-r.top,clientX:e.clientX,clientY:e.clientY,originX:e.clientX,originY:e.clientY,pinnedStart:!!(e.target as Element).closest(".is-main-pinned .video-track"),pointer:e.pointerId,add,started:false,finish:latest.current.begin()};
   e.currentTarget.setPointerCapture(e.pointerId);
  },
  onPointerMove:(e:ReactPointerEvent<HTMLDivElement>)=>{const a=active.current;if(!a||a.pointer!==e.pointerId)return;const d=Math.hypot(e.clientX-a.originX,e.clientY-a.originY);a.clientX=e.clientX;a.clientY=e.clientY;
   if(!a.started&&d<3)return;if(!a.started){a.started=true;tick();}e.preventDefault();update();},
  onPointerUp:(e:ReactPointerEvent<HTMLDivElement>)=>{if(active.current?.pointer===e.pointerId)finish();},
  onPointerCancel:(e:ReactPointerEvent<HTMLDivElement>)=>{if(active.current?.pointer===e.pointerId)finish(true);},
  onLostPointerCapture:(e:ReactPointerEvent<HTMLDivElement>)=>{if(active.current?.pointer===e.pointerId)finish(true);},
  onClickCapture:(e:React.MouseEvent)=>{if(suppress.current){suppress.current=false;e.preventDefault();e.stopPropagation();}},
 }};
}
