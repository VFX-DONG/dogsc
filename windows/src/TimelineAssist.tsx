import {useEffect,useRef} from "react";
import type {Project,Zoom} from "./model";
import type {EffectKind} from "./TimelineEffectTracks";
import {timelineTrackItems,timelineTimeLabel,zoomPhaseSegments,type HiddenTimelineTracks} from "./timelineAssistModel";
import { t } from "./i18n";
import "./TimelineAssist.css";

function usePanelFocus(onClose:()=>void) {
  const ref=useRef<HTMLDivElement>(null);
  const closeRef=useRef(onClose);
  closeRef.current=onClose;
  useEffect(()=>{
    const before=document.activeElement;
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onPointerDown=(event:PointerEvent)=>{
      const target=event.target as Element|null;
      if(!target||ref.current?.contains(target)) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown",onPointerDown,true);
    return ()=>{
      document.removeEventListener("pointerdown",onPointerDown,true);
      if(before instanceof HTMLElement && before.isConnected)before.focus();
    };
  },[]);
  return {ref,onKeyDown:(event:React.KeyboardEvent<HTMLDivElement>)=>{if(event.key==="Escape"){event.stopPropagation();onClose();}}};
}
export function TrackVisibilityPanel({project,hiddenTracks,onToggle,onClose,order}:{project:Project|null;hiddenTracks:HiddenTimelineTracks;onToggle:(kind:EffectKind)=>void;onClose:()=>void;order?:readonly EffectKind[]}) {
  const panel=usePanelFocus(onClose),tracks=timelineTrackItems(project,hiddenTracks,order);
  return <div {...panel} role="dialog" aria-label={t("轨道显示设置")} className="timeline-assist-panel">
    <header><strong>{t("轨道显示")} <small>{tracks.filter(t=>t.visible).length} / {tracks.length}</small></strong><button type="button" aria-label={t("关闭轨道设置")} onClick={onClose}>×</button></header>
    <p>{t("隐藏只收起编辑区，不会停用效果")}</p>
    {tracks.map(track=><button type="button" key={track.kind} className="timeline-visibility-row" aria-pressed={track.visible} aria-label={track.visible?t("隐藏{track}轨道", { track: t(track.label) }):t("显示{track}轨道", { track: t(track.label) })} onClick={()=>onToggle(track.kind)}><span>{t(track.label)}<small>{t("{count} 个内容", { count: track.count })}</small></span><b>{track.visible?t("显示"):t("隐藏")}</b></button>)}
  </div>;
}
export function ZoomPhaseBar({zoom}:{zoom:Pick<Zoom,"duration"|"transition"|"scale"|"exitDuration">}) {
  const phases=zoomPhaseSegments(zoom);
  if(!phases.length)return null;
  return <div className="zoom-phase-bar" role="img" aria-label={t("缩放阶段：{phases}", { phases: phases.map(p=>t("{phase} {seconds} 秒", { phase: p.label, seconds: Number(p.duration.toFixed(3)) })).join(t("，")) })}>
    {phases.map(phase=><span key={phase.kind} className={`phase-${phase.kind}`} style={{flexBasis:`${phase.fraction*100}%`}} title={t("{phase} · {seconds} 秒", { phase: phase.label, seconds: Number(phase.duration.toFixed(3)) })}><span>{phase.label}</span></span>)}
  </div>;
}
export function TimelineHoverGuide({time,x,viewportLeft=0,viewportWidth=Infinity}:{time:number|null;x:number|null;viewportLeft?:number;viewportWidth?:number}) {
  if(time===null||x===null||!Number.isFinite(time)||!Number.isFinite(x))return null;
  const badgeLeft=Math.max(viewportLeft+3,Math.min(x-35,viewportLeft+viewportWidth-73));
  return <div className="timeline-hover-guide" aria-hidden="true"><i style={{left:x}}/><span style={{marginLeft:badgeLeft}}>{timelineTimeLabel(time)}</span></div>;
}
