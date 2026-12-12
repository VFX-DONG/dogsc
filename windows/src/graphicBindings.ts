import { buildChapters } from "./chapterBar";
import { resolveKeystrokes } from "./keystrokeHud";
import {outputPointerSegments} from "./autoZoom";
import type {GraphicStyle} from "./graphicStyle";
import {totalDuration,type Project} from "./model";
import type { CalloutOverlay } from "./visualOverlays";

// The project is immutable between editor transactions. Avoid scanning recordings
// for every rendered animation frame. Ignore ordinary typed input by design.
type Event={time:number;text:string;index?:number;end?:number};
type Binding=GraphicStyle["binding"];
const cache=new WeakMap<Project,Partial<Record<Binding,Event[]>>>();
export function graphicEvents(project:Project,binding:Binding):Event[]{
  if(!["chapter","shortcut","click","cursor"].includes(binding))return [];
  let tracks=cache.get(project);if(!tracks){tracks={};cache.set(project,tracks);}
  if(tracks[binding])return tracks[binding]!;
  if(binding==="chapter")return tracks.chapter=buildChapters(project).map(ch=>({time:ch.start,text:ch.title,index:ch.index+1}));
  if(binding==="cursor")return tracks.cursor=outputPointerSegments(project).flatMap(segment=>segment.events.map(e=>({
    time:e.time,end:segment.end,text:e.hidden?"":Math.round(e.x*100)+"% · "+Math.round(e.y*100)+"%"
  })));
  return tracks[binding]=resolveKeystrokes(project).filter(e=>e.kind===(binding==="click"?"mouse":"shortcut")).map(e=>({time:e.time,text:e.label}));
}
export function showsProgress(item:CalloutOverlay) {
  const elements = item.graphic?.component?.elements;
  return item.graphic?.binding==="progress" || (Array.isArray(elements) && elements.some(e=>e?.kind==="progress"));
}
export function graphicContent(project: Project, item: CalloutOverlay, time: number) {
  const binding = item.graphic?.binding ?? "manual";
  const events = graphicEvents(project, binding);
  let lo = 0,
    hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  const event = events[lo - 1];
  const fraction=showsProgress(item)?Math.min(1,Math.max(0,time/Math.max(.001,totalDuration(project)))):0;
  const fallback={text:item.text,index:item.badgeNumber??1,age:Infinity,fraction,missing:binding!=="manual"};
  if(binding==="progress")return {...fallback,text:Math.floor(fraction*100)+"%",missing:false};
  if(binding==="project" && project.name.trim())return {...fallback,text:project.name,missing:false};
  if(!event || !event.text || (event.end!==undefined && time>=event.end) ||
      ((binding==="shortcut"||binding==="click") && time>=event.time+1.6))return fallback;
  return {text:event.text,index:event.index??fallback.index,age:time-event.time,fraction,missing:false};
}
