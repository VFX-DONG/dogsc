import {exampleComponent,validComponent,type GraphicComponent} from "./graphicComponent";
import { t } from "./i18n";
/** Portable, data-only graphic styles. Each instance carries its own copy. */
export const FAMILIES = {
  ink: { label: "蓝墨批注", color: "#234AE6" },
  ceramic: { label: "陶瓷键帽", color: "#007D78" },
  note: { label: "小纸角", color: "#FFD04A" },
  orbit: { label: "星轨留白", color: "#FFE5AA" },
  signal: { label: "橙色仪表", color: "#FF882D" },
  print: { label: "版面冲刺", color: "#FF4588" },
} as const;
export const PURPOSES = {
  text: "自由文本",
  guide: "引导视线",
  step: "步骤编号",
  keys: "快捷键卡片",
  chapter: "章节标题",
} as const;
export type Family = keyof typeof FAMILIES;
export type Purpose = keyof typeof PURPOSES;
export interface GraphicStyle {
  family: Family;
  purpose: Purpose;
  scale: number;
  rotation: number;
  opacity: number;
  motion: "still" | "gentle" | "lively";
  surface: "contrast" | "dark" | "light";
  binding: "manual" | "chapter" | "shortcut" | "click" | "cursor" | "progress" | "project";
  component?:GraphicComponent;
}
export interface GraphicPreset {
  version: 1|2;
  name: string;
  text: string;
  accent: string;
  style: GraphicStyle;
}

const own = (value: unknown, keys: readonly string[]) =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
const range = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
// Public, fixed example. Never include project content, recordings, paths or
// clipboard data. Users decide where to paste it and which result to import.
export function publicStylePrompt() {
  const example: GraphicPreset = {
    version: 2,
    name: t("夜间演示"),
    text: t("看这里"),
    accent: "#FFB357",
    style: {
      family: "signal",
      purpose: "guide",
      scale: 1,
      rotation: 0,
      opacity: 1,
      motion: "gentle",
      surface: "dark",
      binding: "manual",
      component:exampleComponent(),
    },
  };
  return [
    t(
      "请按我的设计要求生成一个 DogSC v2 图文样式。只输出一个有效 JSON 对象，保留示例全部字段，不增加字段、注释、代码、外链或 Markdown。",
    ),
    t(
      "用于深色录屏。文字和指引在黑灰界面与浅色弹窗上都要清晰，避免低对比灰色，建议不透明度为 1。名称 1–48 字符，示例文字最多 240 字符，颜色使用六位十六进制。",
    ),
    "version = 2. family = ink | ceramic | note | orbit | signal | print. purpose = text | guide | step | keys | chapter.",
    "scale = 0.25..3. rotation = -180..180. opacity = 0..1. motion = still | gentle | lively. surface = contrast | dark | light. binding = manual | chapter | shortcut | click | cursor | progress | project.",
    "component.format=2. id and resource IDs match [a-z][a-z0-9_-]{0,31}. revision integer 1..999999. layout row|column. align start|center|end. padding 12..60, gap 0..48, radius 0..48.",
    "resources: 0..8 unique inline polygon resources with 3..32 points in [0,1]. No paths or URLs. elements: 1..8 flat elements. Exactly one content. Text kinds content|number|label use size 22..88, label string <=48 chars and emphasis boolean. icon uses size 16..120 and resource ID. rule|progress use only kind and size 2..20. Each kind accepts only these fields.",
    JSON.stringify(example, null, 2),
  ].join("\n");
}
export const MAX_PRESET_BYTES = 16384;
/** Keep valid compact imports round-trippable even when indentation would cross the byte limit. */
export function formatPreset(p:GraphicPreset):string {
  const pretty=JSON.stringify(p,null,2);
  return new TextEncoder().encode(pretty).length<=MAX_PRESET_BYTES?pretty:JSON.stringify(p);
}
export function parsePreset(json: string): GraphicPreset {
  const fail = () => new Error(t("无法导入。请检查名称、颜色、格式和参数范围。禁止脚本、路径与未声明字段。"));
  if (typeof json !== "string" || json.length > MAX_PRESET_BYTES || new TextEncoder().encode(json).length>MAX_PRESET_BYTES) throw fail();
  let p: GraphicPreset;
  try {
    p = JSON.parse(json);
  } catch {
    throw fail();
  }
  if(p?.version!==1 && p?.version!==2)throw Error(t("不支持此组件版本，请使用 v1 或 v2。"));
  if (
    !own(p, ["version", "name", "text", "accent", "style"]) ||

    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 48 ||
    typeof p.text !== "string" ||
    p.text.length > 240 ||
    typeof p.accent !== "string" ||
    !/^#[0-9a-f]{6}$/i.test(p.accent)
  )
    throw fail();
  const s = p.style;
  if(p.version===2 && (!s?.component || !validComponent(s.component)))throw Error(t("组件结构、资源或布局无效。仅支持有限的平面元素和内嵌多边形，禁止路径和循环引用。"));
  if (
    !own(s, ["family", "purpose", "scale", "rotation", "opacity", "motion", "surface", "binding",...(p.version===2?["component"]:[])]) ||
    !Object.keys(FAMILIES).includes(s.family) ||
    !Object.keys(PURPOSES).includes(s.purpose) ||
    !range(s.scale, 0.25, 3) ||
    !range(s.rotation, -180, 180) ||
    !range(s.opacity, 0, 1) ||
    !["still", "gentle", "lively"].includes(s.motion) ||
    !["contrast", "dark", "light"].includes(s.surface) ||
    !["manual", "chapter", "shortcut","project","progress","click","cursor"].includes(s.binding)
  )
    throw fail();
  return p;
}
