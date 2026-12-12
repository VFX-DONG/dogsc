import {useEffect,useRef,useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {t} from "./i18n";
import {formatPreset,parsePreset,publicStylePrompt} from "./graphicStyle";

type Config={endpoint:string;model:string};
const storageKey="dogsc.ai.graphics.endpoint";
function read():Config{
  try{
    const {endpoint,model}=JSON.parse(localStorage.getItem(storageKey)||"{}");
    if(typeof endpoint==="string" && typeof model==="string")return {endpoint,model};
  }catch{/* Storage is optional. */}
  return {endpoint:"",model:""};
}
export function safeEndpoint(value:string){
  try{
    const u=new URL(value);
    return (u.protocol==="https:" || (u.protocol==="http:" && ["localhost","127.0.0.1","[::1]"].includes(u.hostname))) &&
      !u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.endsWith("/chat/completions")?u.href:"";
  }catch{return "";}
}
function echoesCredential(value:unknown,token:string):boolean {
  if(typeof value==="string")return value.includes(token);
  return !!value && typeof value==="object" && Object.values(value).some(v=>echoesCredential(v,token));
}
function failure(error:unknown){
  switch(String(error)){
    case "auth":return t("鉴权失败，请检查密钥和服务权限。");
    case "service":return t("服务未接受请求，请检查地址和模型。不会跟随重定向。");
    case "invalid":return t("请检查地址、模型、密钥和请求长度。");
    case "response":return t("回复过大、缺少内容或包含敏感信息，已丢弃。");
    case "busy":return t("尚有请求未结束，请稍后重试。");
    default:return t("未能完成请求。请检查网络或本机服务后重试。");
  }
}
// Deliberately receives no project, selected object or library draft. The only
// optional revision context is the preceding validated AI response in memory.
export function GraphicGenerator({onDraft}:{onDraft:(json:string)=>void}){
  const [config,setConfig]=useState(read);
  const [token,setToken]=useState("");
  const [brief,setBrief]=useState("");
  const [previous,setPrevious]=useState("");
  const [revise,setRevise]=useState(false);
  const [review,setReview]=useState(false);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const active=useRef("");
  const endpoint=safeEndpoint(config.endpoint.trim());
  const prompt=[publicStylePrompt(),revise?previous:"",brief.trim()].filter(Boolean).join("\n\n");
  function cancel(){
    const id=active.current;active.current="";
    if(id)void invoke("cancel_graphic_ai",{id}).catch(()=>{});
  }
  useEffect(()=>()=>cancel(),[]);
  async function submit(){
    if(!review || active.current || !endpoint || !config.model.trim() || !brief.trim())return;
    const id=crypto.randomUUID();active.current=id;
    setBusy(true);setStatus(t("正在生成，可随时取消。"));
    try{localStorage.setItem(storageKey,JSON.stringify({endpoint,model:config.model}));}catch{/* optional */}
    try{
      const response=await invoke<string>("generate_graphic_ai",{request:{id,endpoint,model:config.model.trim(),prompt,token,consent:true}});
      if(active.current!==id)return;
      let output:string;
      try{
        const raw=response.trim().replace(/^\x60{3}(?:json)?\s*/i,"").replace(/\s*\x60{3}$/,"");
        output=formatPreset(parsePreset(raw));
        // Also check decoded JSON text in case a service echoed the credential
        // with JSON escape sequences that bypass the raw transport check.
        if(token && echoesCredential(JSON.parse(output),token)){
          setStatus(failure("response"));return;
        }
      }catch(e){setStatus((e as Error).message);return;}
      setPrevious(output);setRevise(false);onDraft(output);
      setStatus(t("已生成草稿。可修改 JSON、预览或继续生成，点击导入才会入库。"));
    }catch(error){if(active.current===id)setStatus(failure(error));}
    finally{if(active.current===id){active.current="";setBusy(false);setReview(false);}}
  }
  return <details className="fx-generator">
    <summary>{t("用 AI 设计组件")}</summary>
    <small>{t("使用兼容 Chat Completions 的完整 HTTPS 地址，本机也支持 HTTP。仅记住地址和模型。密钥仅用于本次面板中的鉴权。")}</small>
    <fieldset disabled={busy||review}>
      <label>{t("服务地址")}<input type="url" value={config.endpoint} maxLength={1024} placeholder="https://…/v1/chat/completions"
        onChange={e=>{setToken("");setConfig({...config,endpoint:e.target.value});}}/></label>
      <label>{t("模型名称")}<input value={config.model} maxLength={128} onChange={e=>setConfig({...config,model:e.target.value})}/></label>
      <label>{t("密钥，可留空")}<input type="password" autoComplete="off" value={token} maxLength={4096} onChange={e=>setToken(e.target.value)}/></label>
      <label>{t("设计要求")}<textarea rows={3} value={brief} maxLength={1600} placeholder={t("例如，深色代码录屏上的橙色章节卡，带闪电和进度线")} onChange={e=>setBrief(e.target.value)}/></label>
      {previous && <label><input type="checkbox" checked={revise} onChange={e=>setRevise(e.target.checked)}/>{t("附上上次 AI 生成结果继续修改")}</label>}
    </fieldset>
    {review && <>
      <small>{t("接收方为 {endpoint}，模型为 {model}。仅发送下方内容和你提供的鉴权密钥。不会自动附加工程、录屏或所选文案。请核对敏感信息。",{endpoint,model:config.model})}</small>
      <textarea readOnly aria-label={t("即将发送的内容")} rows={7} value={prompt}/>
    </>}
    {!review?<button type="button" disabled={!endpoint||!brief.trim()||!config.model.trim()} onClick={()=>{setStatus("");setReview(true);}}>{t("核对发送内容")}</button>:
      <div className="fx-row">
        {!busy && <button type="button" onClick={submit}>{t("同意并发送这一次")}</button>}
        <button type="button" onClick={()=>{cancel();setReview(false);setBusy(false);setStatus(t("已取消，保留原草稿。已发送的请求无法撤回。"));}}>{t("取消")}</button>
      </div>}
    <small role="status">{status}</small>
  </details>;
}
