import { useState } from "react";
import { Palette, Save, Trash2 } from "lucide-react";
import { uid, type Project } from "../../model";
import { t } from "../../i18n";
import { applyTheme, captureTheme, loadThemes, saveThemes, THEMES, type ThemeScope } from "../../presentationThemes";
import { InspectorSection, InspectorButton, SelectField, ToggleField, TextField, HintText } from "../../ui/inspector";

export function PresentationThemes({project,edit,onError}:{
  project:Project;edit:(change:(p:Project)=>void)=>void;onError:(e:unknown)=>void;
}) {
  const [custom,setCustom]=useState(loadThemes);
  const [scope,setScope]=useState<ThemeScope>("all");
  const [overwrite,setOverwrite]=useState(false);
  const [name,setName]=useState<string|null>(null);
  const [remove,setRemove]=useState<string|null>(null);
  const scopes:Record<ThemeScope,string>={
    all:t("整套演示"),canvas:t("舞台"),motion:t("镜头"),cursor:t("光标"),subtitleStyle:t("字幕"),
    chapterBar:t("章节条"),keystrokeHud:t("按键"),graphics:t("图文"),
  };
  function store(next:typeof custom) {
    try {saveThemes(next);setCustom(next);setRemove(null);setName(null);}
    catch(error){onError(error);}
  }
  function save() {
    if(!name?.trim())return;
    store([...custom,captureTheme(project,uid(),name.trim())]);
  }
  return <InspectorSection title={t("演示主题")} icon={Palette} sectionKey="presentation-themes">
    <SelectField<ThemeScope> label={t("应用范围")} value={scope} options={(Object.keys(scopes) as ThemeScope[]).map(value=>({value,label:scopes[value]}))}
      onChange={value=>{setScope(value);setOverwrite(false);}}/>
    <ToggleField label={t("覆盖手动样式")} checked={overwrite} onChange={setOverwrite}/>
    <HintText tone={overwrite?"warning":"muted"}>{overwrite?t("点击将覆盖所选范围的样式，保留内容、位置和时间。"):t("点击应用，保留手动修改。不会开启隐藏的章节条或按键提示。")}</HintText>
    <div className="presentation-grid">
      {[...THEMES,...custom].map(theme=>{
        const bg=theme.canvas.background;
        const safe=/^(#[0-9a-f]{3,8}|linear-gradient\([0-9a-fdeg#.,% ()-]+\))$/i.test(bg);
        return <div key={theme.id}>
          <button type="button" className="presentation-card" title={scopes[scope]+" · "+theme.name}
            onClick={()=>{edit(p=>applyTheme(p,theme,scope,overwrite));setOverwrite(false);}}>
            <span aria-hidden className="presentation-scene" style={{background:safe?bg:"#313745"}}>
              <span className="presentation-screen" style={{borderColor:theme.canvas.borderColor,borderRadius:Math.min(9,theme.canvas.cornerRadius/2)}}>
                <i style={{color:theme.cursor.clickColor}}/>
                <b style={{backgroundColor:theme.subtitleStyle.background?theme.subtitleStyle.backgroundColor:"transparent",color:theme.subtitleStyle.color}}>Aa</b>
                <i style={{backgroundColor:theme.chapterBar.fillColor}}/>
              </span>
            </span>
            <span>{THEMES.includes(theme)?t(theme.name):theme.name}</span>
          </button>
          {custom.includes(theme) && <InspectorButton variant="ghost" size="sm" icon={Trash2} onClick={()=>remove===theme.id?store(custom.filter(other=>other.id!==theme.id)):setRemove(theme.id)}>
            {remove===theme.id?t("确认删除"):t("删除主题")}
          </InspectorButton>}
        </div>;
      })}
    </div>
    {name===null?<InspectorButton icon={Save} onClick={()=>setName("")}>{t("保存当前演示主题")}</InspectorButton>:<>
      <TextField label={t("主题名称")} maxLength={36} value={name} onChange={setName}/>
      <HintText>{t("保存本机可复用的整套样式，不含素材、字幕内容和单条覆盖。")}</HintText>
      <InspectorButton variant="primary" disabled={!name.trim()} onClick={save}>{t("保存")}</InspectorButton>
      <InspectorButton variant="ghost" onClick={()=>setName(null)}>{t("取消")}</InspectorButton>
    </>}
  </InspectorSection>;
}
