import {useEffect,useRef} from "react";
import type {Project,Zoom} from "./model";
import type {EffectKind} from "./TimelineEffectTracks";
import {recordingMarkerRows,timelineTrackItems,timelineTimeLabel,zoomPhaseSegments,type HiddenTimelineTracks,type RecordingMarkerRow} from "./timelineAssistModel";
import { t } from "./i18n";
import "./TimelineAssist.css";

function usePanelFocus(onClose:()=>void) {
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const before=document.activeElement;
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return ()=>{if(before instanceof HTMLElement && before.isConnected)before.focus();};
  },[]);
  return {ref,onKeyDown:(event:React.KeyboardEvent<HTMLDivElement>)=>{if(event.key==="Escape"){event.stopPropagation();onClose();}}};
}
/** Bookmark list: colour (click to change), editable name, time; click the time to jump. */
export function MarkerListPanel({project,onSeek,onRemove,onClose,onRename,onColor,colors=[]}:{project:Project|null;onSeek:(row:RecordingMarkerRow)=>void;onRemove:(markerId:string)=>void;onClose:()=>void;onRename?:(markerId:string,name:string)=>void;onColor?:(markerId:string,color:string)=>void;colors?:readonly string[]}) {
  const panel=usePanelFocus(onClose),rows=recordingMarkerRows(project);
  const marker=(id:string)=>project?.markers.find(item=>item.id===id);
  return <div {...panel} role="dialog" aria-label={t("书签列表")} className="timeline-assist-panel marker-list-panel">
    <header><strong>{t("书签")} <small>{rows.length}</small></strong><button type="button" aria-label={t("关闭书签列表")} onClick={onClose}>×</button></header>
    <div className="timeline-assist-list">
      {rows.length?rows.map(row=>{
        const item=marker(row.markerId), color=item?.color||colors[0]||"#5b8ee0";
        return <div key={row.key} className="timeline-marker-row">
          <button type="button" className="marker-swatch" style={{background:color}} aria-label={t("切换书签颜色")} title={t("切换书签颜色")}
            onClick={()=>{ if(!onColor||!colors.length) return; const next=colors[(colors.indexOf(color)+1)%colors.length]; onColor(row.markerId,next); }} />
          <input className="marker-name" aria-label={t("书签名称")} defaultValue={item?.name||""} placeholder={t("书签 {n}", { n: row.number })} maxLength={40}
            onBlur={event=>{ const name=event.target.value.trim(); if(onRename && name!==(item?.name||"")) onRename(row.markerId,name); }}
            onKeyDown={event=>{ event.stopPropagation(); if(event.key==="Enter") event.currentTarget.blur(); }} />
          <button type="button" className="marker-time" title={t("跳到 {time}", { time: row.timestamp })} onClick={()=>{onClose();onSeek(row);}}><time>{row.timestamp}</time></button>
          <button type="button" className="timeline-marker-remove" aria-label={t("删除{label}", { label: item?.name||t("书签 {n}", { n: row.number }) })} onClick={()=>onRemove(row.markerId)}>×</button>
        </div>;
      }):<p className="timeline-assist-empty">{project?.markers.length?t("书签所在素材已被剪掉，恢复剪辑后可重新定位"):t("暂无书签；可按 M 添加")}</p>}
    </div>
  </div>;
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
export function TimelineHoverGuide({time,x,height,viewportLeft=0,viewportWidth=Infinity}:{time:number|null;x:number|null;height:number;viewportLeft?:number;viewportWidth?:number}) {
  if(time===null||x===null||!Number.isFinite(time)||!Number.isFinite(x))return null;
  const badgeLeft=Math.max(viewportLeft+3,Math.min(x-35,viewportLeft+viewportWidth-73));
  return <div className="timeline-hover-guide" aria-hidden="true" style={{height}}><i style={{left:x}}/><span style={{left:badgeLeft}}>{timelineTimeLabel(time)}</span></div>;
}
