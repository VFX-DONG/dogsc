import {t} from "./i18n";

// Flat flow deliberately admits no recursive references, external URLs, scripts,
// host fonts or unbounded paths. Resource IDs are local to the frozen instance.
export type GraphicPart =
  | {kind:"content"|"number"|"label";size:number;label:string;emphasis:boolean}
  | {kind:"icon";size:number;resource:string}
  | {kind:"progress"|"rule";size:number};
export interface GraphicComponent {
  format:2;
  id:string;
  revision:number;
  layout:"row"|"column";
  padding:number;
  gap:number;
  radius:number;
  align:"start"|"center"|"end";
  resources:{id:string;points:[number,number][]}[];
  elements:GraphicPart[];
}
const keys=(v:object,expected:string[])=>!!v && typeof v==="object" && !Array.isArray(v) &&
  Object.keys(v).length===expected.length && expected.every(k=>Object.prototype.hasOwnProperty.call(v,k));
const range=(n:number,min:number,max:number)=>Number.isFinite(n)&&n>=min&&n<=max;
const identifier=(v:string)=>typeof v==="string" && /^[a-z][a-z0-9_-]{0,31}$/.test(v);
export function validComponent(c:GraphicComponent):boolean{
  if(!keys(c,["format","id","revision","layout","padding","gap","radius","align","resources","elements"]) ||
    c.format!==2 || !identifier(c.id) || !Number.isSafeInteger(c.revision) || !range(c.revision,1,999999) ||
    !["row","column"].includes(c.layout) || !["start","center","end"].includes(c.align) ||
    !range(c.padding,12,60) || !range(c.gap,0,48) || !range(c.radius,0,48) ||
    !Array.isArray(c.resources) || c.resources.length>8 || !Array.isArray(c.elements) ||
    !c.elements.length || c.elements.length>8)return false;
  const ids=new Set<string>();
  for(const r of c.resources){
    if(!keys(r,["id","points"]) || !identifier(r.id) || ids.has(r.id) || !Array.isArray(r.points) ||
      r.points.length<3 || r.points.length>32 || !r.points.every(pt=>Array.isArray(pt)&&pt.length===2&&pt.every(v=>range(v,0,1))))return false;
    ids.add(r.id);
  }
  return c.elements.filter(e=>e?.kind==="content").length===1 && c.elements.every(e=>{
    if(!e || typeof e!=="object")return false;
    if(e.kind==="icon")return keys(e,["kind","size","resource"])&&identifier(e.resource)&&range(e.size,16,120);
    if(e.kind==="rule"||e.kind==="progress")return keys(e,["kind","size"])&&range(e.size,2,20);
    return "label" in e && ["content","number","label"].includes(e.kind)&&keys(e,["kind","size","label","emphasis"])&&
      range(e.size,22,88)&&typeof e.label==="string"&&e.label.length<=48&&typeof e.emphasis==="boolean";
  });
}
export function componentWarning(c?:GraphicComponent){
  if(!c)return "";
  if(!validComponent(c))return t("组件版本或结构不受支持，已保留原数据并使用基础样式。");
  if(c.elements.some(e=>e.kind==="icon"&&!c.resources.some(r=>r.id===e.resource)))return t("缺少图形资源，已用星形代替。");
  return "";
}
export function exampleComponent():GraphicComponent{
  return {format:2,id:"night-guide",revision:1,layout:"row",padding:22,gap:18,radius:14,align:"center",
    resources:[{id:"bolt",points:[[.52,0],[.1,.59],[.44,.59],[.36,1],[.94,.34],[.58,.34],[.71,0]]}],
    elements:[{kind:"icon",resource:"bolt",size:48},{kind:"content",size:43,label:"",emphasis:false}]};
}
