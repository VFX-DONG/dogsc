import {useEffect,useLayoutEffect,useRef,type RefObject} from "react";
import {pixelsPerSecond} from "./timelineGeometry";
import {zoomScroll} from "./timelineInteractionGeometry";
export default function useTimelineZoom(scroll:RefObject<HTMLDivElement|null>,scale:number,setScale:(value:number)=>void,time:RefObject<number>,locked:()=>boolean) {
  const latest=useRef({scale,locked}); latest.current={scale,locked};
  const pending=useRef<{time:number;oldPps:number;scroll:number;viewport:number}|null>(null);
  function change(value:number) {
    if(latest.current.locked() || !Number.isFinite(value))return;
    const next=Math.max(.125,Math.min(8,value));
    if(next===latest.current.scale)return;
    const el=scroll.current;
    if(el && !pending.current)pending.current={time:time.current,oldPps:pixelsPerSecond(latest.current.scale),scroll:el.scrollLeft,viewport:el.clientWidth};
    latest.current.scale=next; setScale(next);
  }
  const changeRef=useRef(change);changeRef.current=change;
  useLayoutEffect(()=>{
    const el=scroll.current,p=pending.current;if(!el||!p)return;
    el.scrollLeft=zoomScroll(p.time,p.oldPps,pixelsPerSecond(scale),p.scroll,p.viewport,Math.max(0,el.scrollWidth-el.clientWidth));
    pending.current=null;
  },[scale]);
  useEffect(()=>{
    const el=scroll.current?.closest(".timeline");if(!el)return;
    const wheel=(raw:Event)=>{
      const e=raw as WheelEvent;
      if(e.altKey||e.ctrlKey||e.metaKey){
        e.preventDefault();
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?300:1);
        changeRef.current(latest.current.scale*Math.exp(-Math.max(-160,Math.min(160,delta))*.003));
        return;
      }
      if(e.shiftKey && scroll.current){
        const rawDelta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
        if(!rawDelta)return;
        e.preventDefault();
        const delta=rawDelta*(e.deltaMode===1?16:e.deltaMode===2?300:1);
        scroll.current.scrollLeft+=delta;
      }
    };
    el.addEventListener("wheel",wheel,{passive:false});return()=>el.removeEventListener("wheel",wheel);
  },[]);
  return change;
}
