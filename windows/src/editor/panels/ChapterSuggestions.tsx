import { useMemo, useState } from "react";
import { t } from "../../i18n";
import { timecode, type Project } from "../../model";
import { adoptChapters, suggestChapters } from "../../chapterSuggestions";
import { InspectorButton } from "../../ui/inspector";

interface Props {
  project: Project;
  color: string;
  seek: (time:number)=>void;
  atomic: (change:(p:Project)=>void)=>void;
  done: (ids:string[])=>void;
  cancel: ()=>void;
}

export function ChapterSuggestions({project,color,seek,atomic,done,cancel}:Props) {
  const suggestions=useMemo(()=>suggestChapters(project),[project]);
  const [edits,setEdits]=useState(new Map<string,{name:string;checked:boolean}>());
  const rows=suggestions.map(s=>({...s,checked:true,...edits.get(s.key)}));
  const chosen=new Map(rows.filter(row=>row.checked && row.name.trim()).map(row=>[row.key,row.name]));
  const all=rows.every(row=>row.checked);
  const reason={first:t("首条字幕"),heading:t("步骤或章节提示"),pause:t("字幕间隔"),interval:t("较长段落")};
  function apply() {
    if(!chosen.size)return;
    let ids:string[]=[];
    atomic(p=>{ids=adoptChapters(p,chosen,color);});
    done(ids);
  }
  return <section className="chapter-suggestions" aria-label={t("章节建议")}
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==="Escape"){e.preventDefault();cancel();}
      if(["Escape","Delete","Backspace"].includes(e.key) || e.ctrlKey || e.metaKey)e.stopPropagation();
    }}>
    <strong>{t("章节建议")}</strong>
    <p>{rows.length?t("根据字幕和停顿在本机生成。点击时间预览，勾选后采用。"):t("暂无新建议。请检查时间轴是否有字幕，已有书签附近会自动跳过。")}</p>
    {rows.length>0 && <div className="chapter-drafts">
      {rows.map(row=>{
        function patch(change:Partial<{name:string;checked:boolean}>) {
          setEdits(old=>new Map(old).set(row.key,{name:row.name,checked:row.checked,...change}));
        }
        return <div className="chapter-draft" key={row.key}>
          <input type="checkbox" checked={row.checked} aria-label={t("选择章节 {name}",{name:row.name})}
            onChange={e=>patch({checked:e.target.checked})}/>
          <button type="button" className="chapter-jump" title={reason[row.reason]} onClick={()=>seek(row.times[0])}>{timecode(row.times[0])}</button>
          <input className="insp-text-input" aria-label={t("建议的章节名称")} value={row.name}
            aria-invalid={row.checked && !row.name.trim()} onChange={e=>patch({name:e.target.value})}/>
        </div>;
      })}
    </div>}
    <div className="chapter-actions">
      {!!rows.length && <InspectorButton size="sm" variant="ghost" onClick={()=>setEdits(new Map(rows.map(row=>[row.key,{name:row.name,checked:!all}])))}>{all?t("取消全选"):t("全选")}</InspectorButton>}
      <InspectorButton size="sm" onClick={cancel}>{t("取消")}</InspectorButton>
      {!!rows.length && <InspectorButton size="sm" variant="primary" disabled={!chosen.size} onClick={apply}>{t("采用 {count} 项",{count:chosen.size})}</InspectorButton>}
    </div>
  </section>;
}
