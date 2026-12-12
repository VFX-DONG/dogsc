import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import type { Project } from "./model";
import { NumberSlider } from "./ui/NumberSlider";
import { transitionEase, type TransitionEasing, DEFAULT_TRANSITION_DURATION, applyVideoTransitions, transitionTargets, setVideoTransition, transitionJoins, type TransitionSettings, type VideoTransitionKind, type PushDirection } from "./videoTransitions";
import { t } from "./i18n";
import "./video-transitions.css";

const kinds: [VideoTransitionKind,string][] = [["dissolve","交叉溶解"],["fadeBlack","淡入黑场"],["push","推拉"]];
const label = (kind: VideoTransitionKind) => t(kinds.find(([value])=>value===kind)![1]);
type Edit = (change: (p: Project)=>void)=>void;
type LiveEdit = (change: (p: Project)=>void, commit: boolean)=>void;

export function VideoTransitionInspector({project,leftId="",selectedIds=[],edit,batchEdit=edit,onPreview}: {
  project:Project|null;leftId?:string;selectedIds?:string[];edit:Edit;batchEdit?:Edit;onPreview?:(leftId:string)=>void;
}) {
  const joins=project ? transitionTargets(project,"all") : [];
  const selected=joins.filter(join=>selectedIds.includes(join.leftId));
  const focused=joins.find(join=>join.leftId===(leftId || selectedIds[0]));
  const saved=focused && selectedIds.includes(focused.leftId) ? focused.transition : undefined;
  const [draft,setDraft]=useState<TransitionSettings>({kind:saved?.kind || "dissolve",duration:saved?.duration ?? DEFAULT_TRANSITION_DURATION,direction:saved?.direction || "left",easing:saved?.easing || "linear"});
  const [message,setMessage]=useState("");
  const selectionKey=selectedIds.join("|");
  useEffect(()=>{
    if(saved) setDraft({kind:saved.kind,duration:saved.duration,direction:saved.direction,easing:saved.easing || "linear"});
  },[project?.id,leftId,selectionKey,saved?.kind,saved?.duration,saved?.direction,saved?.easing]);
  useEffect(()=>setMessage(""),[project?.id,leftId,selectionKey]);
  const update=(patch:Partial<TransitionSettings>)=>{
    setDraft(value=>({...value,...patch}));
    setMessage("");
    if(saved && focused) {
      edit(p=>setVideoTransition(p,focused.leftId,patch));
      onPreview?.(focused.leftId);
    }
  };
  const apply=(scope:"selected"|"all",remove=false)=>{
    if(!project)return;
    const targets=scope==="all"?joins:selected;
    const changed=remove ? targets.filter(join=>join.transition) : targets;
    if(!changed.length)return;
    batchEdit(p=>applyVideoTransitions(p,scope==="all"?"all":selectedIds,remove?null:draft));
    const clamped=remove?0:targets.filter(join=>draft.duration>join.max).length;
    setMessage(remove ? t("已移除 {count} 个转场",{count:changed.length}) :
      t("已应用 {count} 个转场",{count:changed.length})+(clamped? t("；{count} 个短片段已自动限制时长",{count:clamped}):""));
  };
  const max=saved && focused ? focused.max : Math.max(DEFAULT_TRANSITION_DURATION,...joins.map(join=>join.max));
  return <section className="video-transition-inspector" aria-label={t("视频转场")}>
    <h3>{t("转场类型")}</h3>
    <div className="transition-presets">
      {kinds.map(([kind,name])=><button key={kind} type="button" aria-pressed={draft.kind===kind}
        onClick={()=>update({kind})}>{t(name)}</button>)}
    </div>
    <NumberSlider label={t("转场时长")} value={draft.duration} min={Math.min(0.01,max)} max={max} step={.01} unit="s"
      defaultValue={Math.min(DEFAULT_TRANSITION_DURATION,max)} onChange={duration=>update({duration})}/>
    {draft.kind==="push" && <label className="transition-direction">{t("推拉方向")}<select aria-label={t("推拉方向")} value={draft.direction}
      onChange={event=>update({direction:event.target.value as PushDirection})}>
      {([["left","向左"],["right","向右"],["up","向上"],["down","向下"]] as const).map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
    </select></label>}
    <h3>{t("动画曲线")}</h3>
    <div className="transition-curves" role="group" aria-label={t("动画曲线")}>
      {([["linear","线性"],["easeIn","缓入"],["easeOut","缓出"],["easeInOut","缓入缓出"],["smoothstep","柔和"]] as [TransitionEasing,string][]).map(([easing,name])=>
        <button type="button" key={easing} aria-label={t(name)} aria-pressed={(draft.easing || "linear")===easing} onClick={()=>update({easing})}>
          <svg viewBox="0 0 48 30" aria-hidden="true"><path className="curve-guide" d="M3 2V27H46"/>
            <path d={Array.from({length:25},(_,i)=>`${i?"L":"M"}${3+i*42/24},${27-transitionEase(i/24,easing)*24}`).join(" ")}/></svg>
          <span>{t(name)}</span>
        </button>)}
    </div>
    <p className="transition-count">{saved ? t("正在编辑所选转场") : !selected.length ? t("请选择有后续视频的片段") : t("选择参数后添加转场")}</p>
    <div className="transition-actions">
      <button type="button" className="button primary" disabled={!selected.length} onClick={()=>apply("selected")}>{t("应用到所选")}</button>
      <button type="button" className="button" disabled={!joins.length} onClick={()=>apply("all")}>{t("应用到全部")}</button>
      <button type="button" className="button" disabled={!selected.some(join=>join.transition)} onClick={()=>apply("selected",true)}>{t("移除所选转场")}</button>
      <button type="button" className="button" disabled={!joins.some(join=>join.transition)} onClick={()=>apply("all",true)}>{t("移除全部转场")}</button>
    </div>
    {message && <p className="transition-feedback" role="status">{message}</p>}
  </section>;
}

export function TimelineVideoTransitions({project,pps,selected,onSelect,onMenu,editLive}: {
  onMenu?:(event:React.MouseEvent,id:string)=>void;project:Project;pps:number;selected:string;onSelect:(leftId:string,time:number)=>void;editLive:LiveEdit;
}) {
  const drag=useRef<{leftId:string;rightId:string;projectId:string;x:number;duration:number;value:number;sign:number;max:number}|null>(null);
  const update=(value:number,commit:boolean)=>{
    const state=drag.current;if(!state)return;
    editLive(p=>{
      if(p.id!==state.projectId || transitionJoins(p).find(j=>j.leftId===state.leftId)?.rightId!==state.rightId)return;
      setVideoTransition(p,state.leftId,{duration:value});
    },commit);
  };
  const finish=()=>{if(drag.current){update(drag.current.value,true);drag.current=null;}};
  return <div className="timeline-video-transitions">
    {transitionJoins(project).filter(join=>join.max>0 && join.transition).map(join=>{
      const value=join.transition, width=value ? value.duration*pps : 0;
      const title=value ? `${label(value.kind)} · ${value.duration}s` : t("添加视频转场");
      return <div key={join.leftId} className={`timeline-video-transition ${value?"has-transition":""} ${selected===join.leftId?"selected":""}`}
        data-transition-left={join.leftId} style={{left:join.time*pps,width}}
        onPointerDown={event=>event.stopPropagation()} onClick={event=>event.stopPropagation()} onContextMenu={event=>{event.preventDefault();event.stopPropagation();onMenu?.(event,join.leftId)}}>
        <button type="button" className="transition-select" title={title} aria-label={title} aria-pressed={selected===join.leftId}
          onClick={()=>onSelect(join.leftId,join.time)}>{<ArrowRightLeft size={13}/>}<span>{value?label(value.kind):""}</span></button>
        {value && ([-1,1] as const).map(sign=><button key={sign} type="button" className={`transition-resize ${sign<0?"start":"end"}`} role="slider"
          aria-label={t(sign<0?"拖动转场左边缘":"拖动转场右边缘")} aria-valuemin={Math.min(1/project.fps,join.max)} aria-valuemax={join.max} aria-valuenow={value.duration}
          onPointerDown={event=>{
            if(event.button!==0)return;event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);
            drag.current={leftId:join.leftId,rightId:join.rightId,projectId:project.id,x:event.clientX,duration:value.duration,value:value.duration,sign,max:join.max};
            onSelect(join.leftId,join.time);
          }} onPointerMove={event=>{
            const state=drag.current;if(!state||!event.currentTarget.hasPointerCapture(event.pointerId))return;
            state.value=Math.max(Math.min(1/project.fps,state.max),Math.min(state.max,Number((state.duration+state.sign*(event.clientX-state.x)*2/pps).toFixed(2))));
            update(state.value,false);
          }} onPointerUp={event=>{finish();if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}}
          onPointerCancel={finish} onLostPointerCapture={finish}
          onKeyDown={event=>{if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;event.preventDefault();event.stopPropagation();
            editLive(p=>setVideoTransition(p,join.leftId,{duration:Number((value.duration+(event.key==="ArrowLeft"?-1:1)*sign*(event.shiftKey ? .1 : .01)).toFixed(2))}),true);}} />)}
      </div>;
    })}
  </div>;
}
