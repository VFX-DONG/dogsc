import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { timelineHoverTime } from "./timelineAssistModel";

export interface TimelineHoverPreviewOptions {
  enabled: boolean;
  playing: boolean;
  blocked: boolean;
  generation: unknown;
  duration: number;
  pixelsPerSecond: number;
  playheadTime?: number;
  viewportRef: RefObject<HTMLElement | null>;
  /** A void transport adapter publishes immediately; async adapters publish
   * after completion and must honor the abort signal before changing transport. */
  onPreview?: (time: number, signal: AbortSignal) => void | Promise<void>;
  /** Always clear pending transport work; only restore playhead when true. */
  onEnd?: (restore: boolean) => void;
  onError?: (error: unknown) => void;
}
export function useTimelineHoverPreview(options: TimelineHoverPreviewOptions) {
  const latest = useRef(options); latest.current = options;
  const point = useRef<{x:number;y:number}|null>(null);
  const pending = useRef<number|null>(null);
  const inFlight = useRef<AbortController|null>(null);
  const active = useRef(false), mounted = useRef(true), generation = useRef(0);
  const frame = useRef(0), last = useRef<number|null>(null);
  const seenGeneration = useRef(options.generation);
  const [hoverTime,setHoverTime] = useState<number|null>(null);
  const [hoverX,setHoverX] = useState<number|null>(null);
  const [hoverTargetTime,setHoverTargetTime] = useState<number|null>(null);
  const allowed = () => latest.current.enabled && !latest.current.playing && !latest.current.blocked && latest.current.duration > 0;

  const cancel = ({restore=true}:{restore?:boolean}={}) => {
    const wasActive = active.current;
    active.current=false; point.current=null; pending.current=null; last.current=null;
    generation.current++; inFlight.current?.abort(); inFlight.current=null;
    cancelAnimationFrame(frame.current); frame.current=0;
    if(mounted.current){setHoverTime(null);setHoverX(null);setHoverTargetTime(null);}
    if(wasActive)latest.current.onEnd?.(restore);
  };
  const pump = () => {
    if(!mounted.current || !allowed() || inFlight.current || pending.current===null)return;
    const target=pending.current;pending.current=null;
    const controller=new AbortController(), token=generation.current, project=latest.current.generation;
    inFlight.current=controller;
    const valid=()=>mounted.current && !controller.signal.aborted && token===generation.current && project===latest.current.generation && allowed();
    const finish=()=>{if(inFlight.current===controller){inFlight.current=null;pump();}};
    try {
      const result=latest.current.onPreview?.(target,controller.signal);
      if(result && typeof result.then==="function") {
        void result.then(()=>{if(valid())setHoverTime(target);},error=>{if(valid())latest.current.onError?.(error);}).finally(finish);
      } else {if(valid())setHoverTime(target);finish();}
    } catch(error){if(valid())latest.current.onError?.(error);finish();}
  };
  const position = () => {
    frame.current=0;
    const viewport=latest.current.viewportRef.current, cursor=point.current;
    if(!allowed() || !viewport || !cursor){cancel({restore:!latest.current.playing});return;}
    const bounds=viewport.getBoundingClientRect();
    const left=bounds.left+(viewport.clientLeft||0), top=bounds.top+(viewport.clientTop||0);
    const right=viewport.clientWidth ? left+viewport.clientWidth : bounds.right;
    const bottom=viewport.clientHeight ? top+viewport.clientHeight : bounds.bottom;
    const {duration,pixelsPerSecond,playheadTime}=latest.current;
    const x=cursor.x-left+viewport.scrollLeft;
    // Scrollbars, empty tail space and the playhead itself are not preview
    // targets. Clamping tail space would leave a second line at the last frame.
    if(cursor.x<left||cursor.x>=right||cursor.y<top||cursor.y>=bottom||
       x>duration*pixelsPerSecond||
       (playheadTime!==undefined && Math.abs(x-playheadTime*pixelsPerSecond)<=1)){cancel();return;}
    const time=timelineHoverTime(cursor.x,left,viewport.scrollLeft,pixelsPerSecond,duration);
    if(time===null){cancel();return;}
    active.current=true;setHoverX(time*latest.current.pixelsPerSecond);setHoverTargetTime(time);
    if(last.current===time)return;
    last.current=time;pending.current=time;pump();
  };
  const schedule = () => {if(!frame.current)frame.current=requestAnimationFrame(position);};
  const onMove = (event: PointerEvent<HTMLElement>) => {
    if(event.pointerType==="touch" || event.buttons!==0 || !allowed() ||
       (event.target as Element | undefined)?.closest?.(".playhead")){
      if(point.current || active.current)cancel({restore:!latest.current.playing});
      return;
    }
    point.current={x:event.clientX,y:event.clientY};schedule();
  };
  useEffect(()=>{
    if(!Object.is(seenGeneration.current,options.generation)) {
      seenGeneration.current=options.generation;cancel({restore:false});return;
    }
    if(!options.enabled || options.playing || options.blocked)cancel({restore:!options.playing});
  },[options.enabled,options.playing,options.blocked,options.generation]);
  useEffect(()=>{if(point.current)schedule();},[options.duration,options.pixelsPerSecond,options.playheadTime]);
  useEffect(()=>{
    mounted.current=true;
    const blur=()=>cancel(), down=()=>cancel();
    window.addEventListener("blur",blur);window.addEventListener("pointerdown",down,true);
    return ()=>{
      mounted.current=false;active.current=false;generation.current++;pending.current=null;point.current=null;
      inFlight.current?.abort();inFlight.current=null;cancelAnimationFrame(frame.current);frame.current=0;
      window.removeEventListener("blur",blur);window.removeEventListener("pointerdown",down,true);
    };
  },[]);
  // React effects run after render. Never pass the previous hover frame to
  // playback, a newly opened sequence or the monitor during that interval.
  const visible=allowed() && Object.is(seenGeneration.current,options.generation);
  return {hoverTime:visible?hoverTime:null,hoverTargetTime:visible?hoverTargetTime:null,hoverX:visible?hoverX:null,cancel,onScroll:()=>{if(point.current)schedule();},handlers:{
    onPointerMove:onMove,onPointerLeave:()=>cancel(),onPointerDownCapture:()=>cancel(),
  }};
}
