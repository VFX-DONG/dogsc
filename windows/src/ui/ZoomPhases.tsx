import { t } from "../i18n";
import type { Project, Zoom } from "../model";
import { useRef, useState } from "react";
import { resolveZooms } from "../motion";

export type ZoomPhase = "enter" | "hold" | "exit";
export function zoomPhaseValues(project: Project, id: string, duration: number) {
  const index=project.zooms.findIndex(item=>item.id===id), clip=resolveZooms(project.zooms,duration).find(item=>item.index===index);
  return clip ? {enter:clip.enter, hold:Math.max(0,clip.end-clip.start-clip.enter),exit:clip.exit} : {enter:0,hold:0,exit:0};
}
export function changeZoomPhase(project: Project, id: string, phase: ZoomPhase, raw: number, duration: number) {
  const zoom = project.zooms.find(item => item.id === id);
  if (!zoom || !Number.isFinite(raw)) return;
  const next = project.zooms.filter(item => item.id !== id && item.start >= zoom.start).sort((a,b) => a.start-b.start)[0];
  const end = Math.min(duration, next?.start ?? duration);
  const values=zoomPhaseValues(project,id,duration), available=Math.max(0,end-zoom.start);
  if (available<=0) return;
  if (raw===values[phase]) {
    if (phase==="exit" && raw===0) { zoom.exitDuration=0; zoom.preferredExitDuration=0; }
    return;
  }
  const others=Object.entries(values).filter(([key])=>key!==phase).reduce((sum,[,value])=>sum+value,0);
  values[phase]=Math.min(phase==="hold"?available:5,Math.max(0,raw),Math.max(0,available-others));
  const minimum=Math.min(1/(project.fps||30),available);
  if(values.enter+values.hold<minimum) { values.hold=minimum-values.enter;values.exit=Math.min(values.exit,available-minimum); }
  zoom.transition=values.enter;zoom.duration=values.enter+values.hold;zoom.exitDuration=values.exit;
  if (phase==="enter") delete zoom.preferredEnterDuration;
  if (phase==="exit") zoom.preferredExitDuration=values.exit;
}
export function formatZoomSeconds(value: number) {
  return String(Number(value.toFixed(2)));
}

function PhaseInput({label,value,onChange}:{label:string;value:number;onChange:(value:number)=>void}) {
  const [draft,setDraft]=useState<string|null>(null);
  const cancelled=useRef(false);
  const original=useRef(value);
  return <label>{label}<input type="number" min={0} step="any" inputMode="decimal"
    aria-label={t("{phase}时长（秒）",{phase:label})} value={draft??formatZoomSeconds(value)}
    onFocus={()=>{original.current=value;}}
    onChange={event=>{
      setDraft(event.currentTarget.value);
      const raw=event.currentTarget.value;
      const seconds=Number(raw);
      if (raw.trim() && Number.isFinite(seconds) && seconds>=0) onChange(seconds);
    }}
    onBlur={event=>{
      const seconds=event.currentTarget.valueAsNumber;
      if (draft!==null && (cancelled.current || !Number.isFinite(seconds) || seconds<0)) onChange(original.current);
      cancelled.current=false;
      setDraft(null);
    }}
    onKeyDown={event=>{
      event.stopPropagation();
      if(event.nativeEvent.isComposing)return;
      if(event.key==="Enter" || event.key==="Escape"){
        event.preventDefault();
        cancelled.current=event.key==="Escape";
        event.currentTarget.blur();
      }
    }} /><span>s</span></label>;
}
export function ZoomPhases({ zoom, values, onChange }: { zoom: Zoom; values?: Record<ZoomPhase,number>; onChange: (phase: ZoomPhase, value: number) => void }) {
  const shown=values??{enter:Math.min(zoom.transition,zoom.duration),hold:Math.max(0,zoom.duration-zoom.transition),exit:zoom.exitDuration};
  return <div className="zoom-phase-inputs" role="group" aria-label={t("缩放阶段")}>
    {([["enter", "进入", shown.enter], ["hold", "保持", shown.hold], ["exit", "缩回", shown.exit]] as const).map(([phase,label,value]) =>
      <PhaseInput key={`${zoom.id}-${phase}`} label={t(label)} value={value} onChange={seconds=>onChange(phase,seconds)}/>)}
  </div>;
}
