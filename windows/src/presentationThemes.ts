import { defaultCanvas, defaults, type Project } from "./model";
import { defaultMotion } from "./motion";
import { DEFAULT_CHAPTER_BAR } from "./chapterBar";
import { DEFAULT_KEYSTROKE_HUD } from "./keystrokeHud";
import { DEFAULT_SUBTITLE_STYLE } from "./subtitles";
import { FAMILIES } from "./graphicStyle";
import type { VisualOverlay } from "./visualOverlays";

// Only presentation fields travel with a theme. In particular never copy media,
// text, coordinates, bindings, enable flags, output format or clip timings.
const fields = {
  canvas: ["background","padding","cornerRadius","shadow","borderWidth","borderColor"],
  motion: ["screenSpringMass","screenSpringStiffness","screenSpringDamping","defaultZoomEasing"],
  cursor: ["clickColor","clickAlpha","clickScale","clickStyle"],
  subtitleStyle: ["font","size","weight","color","background","backgroundColor","backgroundOpacity","padding","radius","strokeWidth","strokeColor","shadow","shadowBlur"],
  chapterBar: ["style","fillColor","trackColor","opacity","fontSize"],
  keystrokeHud: ["style","opacity","scale"],
} as const;
type Group = keyof typeof fields;
type Styles = { [G in Group]: Required<Pick<NonNullable<Project[G]>,typeof fields[G][number] & keyof NonNullable<Project[G]>>> };
type Graphic = {accent: string; surface: "dark"|"light"|"contrast"};
export type ThemeBaseline = Partial<{[G in Group]: Partial<Styles[G]>}> & {graphics?: Graphic};
export interface PresentationTheme extends Styles { id:string; name:string; graphics:Graphic }
export type ThemeScope = Group | "graphics" | "all";
const groups = Object.keys(fields) as Group[];
const factory = {
  canvas:{...defaultCanvas(),borderWidth:0,borderColor:"#ffffff"}, motion:defaultMotion, cursor:defaults.cursor,
  subtitleStyle:DEFAULT_SUBTITLE_STYLE, chapterBar:DEFAULT_CHAPTER_BAR, keystrokeHud:DEFAULT_KEYSTROKE_HUD,
};

export function captureTheme(p: Project, id:string, name:string): PresentationTheme {
  const styles = Object.fromEntries(groups.map(group=>{
    const values:Record<string,unknown> = {...factory[group],...p[group]};
    return [group,Object.fromEntries(fields[group].map(k=>[k,values[k]]))];
  })) as Styles;
  const graphic = p.overlays?.find(item=>item.kind==="callout" && item.graphic);
  return {...styles,id,name,graphics:{
    accent:p.presentationTheme?.graphics?.accent ?? graphic?.accentColor ?? styles.cursor.clickColor,
    surface:p.presentationTheme?.graphics?.surface ?? (graphic?.kind==="callout" && graphic.graphic?.surface || "contrast"),
  }};
}

function preset(id:string,name:string,background:string,edge:string,accent:string,ink:string,
  bar:Styles["chapterBar"]["style"],keys:Styles["keystrokeHud"]["style"],radius:number,stiffness:number):PresentationTheme {
  return {
    id,name,canvas:{background,padding:54,cornerRadius:radius,shadow:22,borderWidth:2,borderColor:edge},
    motion:{screenSpringMass:2.4,screenSpringStiffness:stiffness,screenSpringDamping:Math.round(1.9*Math.sqrt(2.4*stiffness)),defaultZoomEasing:"spring"},
    cursor:{clickColor:accent,clickAlpha:.96,clickScale:1.15,clickStyle:"ripple"},
    subtitleStyle:{font:"Source Han Sans SC",size:54,weight:600,color:"#ffffff",background:true,backgroundColor:ink,
      backgroundOpacity:.92,padding:15,radius,strokeWidth:1,strokeColor:"#090b11",shadow:true,shadowBlur:6},
    chapterBar:{style:bar,fillColor:accent,trackColor:"#343947",opacity:1,fontSize:22},
    keystrokeHud:{style:keys,opacity:1,scale:1},
    graphics:{accent,surface:id==="paper"?"light":"dark"},
  };
}
export const THEMES = [
  preset("night","午夜蓝图","linear-gradient(135deg, #233653, #111621)","#8197bb","#72d8ff","#101b30","glass","keycap",12,220),
  preset("signal","琥珀信号","linear-gradient(135deg, #38302a, #17191d)","#c59a74","#ffac55","#241b15","steps","screencast",4,330),
  preset("mint","薄荷终端","linear-gradient(135deg, #183c3b, #111920)","#7da8a4","#76f2bd","#0a2422","minimal","capsule",16,260),
  preset("paper","蓝墨纸刊","linear-gradient(135deg, #f9f7f0, #cad4e9)","#899bc6","#86adff","#152659","editorial","keycap",2,180),
];

function equal(a:unknown,b:unknown) {
  return typeof a==="string" && a.startsWith("#") && typeof b==="string" ? a.toLowerCase()===b.toLowerCase() : a===b;
}
function styleGraphic(item:VisualOverlay,next:Graphic,previous?:Graphic,overwrite=false) {
  const graphic=item.kind==="callout"?item.graphic:undefined;
  const original=graphic && (graphic.purpose==="text"?"#ffffff":FAMILIES[graphic.family]?.color);
  if(overwrite || !item.accentColor || equal(item.accentColor,previous?.accent ?? original))
    item.accentColor=next.accent;
  if(graphic && (overwrite || graphic.surface===(previous?.surface ?? "contrast")))
    graphic.surface=next.surface;
}
export function inheritGraphicTheme(p:Project,item:VisualOverlay) {
  const theme=p.presentationTheme?.graphics;
  if(theme) styleGraphic(item,theme);
}

// Store the last value actually applied to each field alongside the project.
// A later manual edit differs from that value and survives the next application.
export function applyTheme(p:Project,theme:PresentationTheme,scope:ThemeScope="all",overwrite=false) {
  const previous=p.presentationTheme ?? {};
  const next:ThemeBaseline={...previous};
  for(const group of groups) {
    if(scope!=="all" && scope!==group) continue;
    const current:Record<string,unknown>={...factory[group],...p[group]};
    const baseline:Record<string,unknown>={...factory[group],...previous[group]};
    const source:Record<string,unknown>=theme[group];
    const patch:Record<string,unknown>={};
    for(const key of fields[group]) {
      if(overwrite || equal(current[key],baseline[key])) patch[key]=source[key];
    }
    const initial=group==="motion"?defaultMotion:group==="cursor"?defaults.cursor:{};
    Object.assign(p,{[group]:{...initial,...p[group],...patch}});
    Object.assign(next,{[group]:{...previous[group],...patch}});
    if(group==="subtitleStyle" && overwrite) {
      for(const cue of p.subtitles??[]) if(cue.style)
        for(const key of fields.subtitleStyle) delete cue.style[key];
    }
  }
  if(scope==="all" || scope==="graphics") {
    for(const item of p.overlays??[]) styleGraphic(item,theme.graphics,previous.graphics,overwrite);
    next.graphics={...theme.graphics};
  }
  p.presentationTheme=next;
}

const storageKey="dogsc-presentation-themes-v1";
export function loadThemes():PresentationTheme[] {
  try {
    const list=JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(list)?list.filter(item=>typeof item?.name==="string" && typeof item.id==="string" &&
      typeof item.graphics?.accent==="string" && ["contrast","light","dark"].includes(item.graphics.surface) &&
      groups.every(group=>fields[group].every(key=>typeof item[group]?.[key]===typeof (THEMES[0][group] as Record<string,unknown>)[key]))):[];
  } catch {return [];}
}
export function saveThemes(list:PresentationTheme[]) {
  localStorage.setItem(storageKey,JSON.stringify(list));
}
