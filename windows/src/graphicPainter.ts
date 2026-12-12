import {validComponent,type GraphicComponent} from "./graphicComponent";
import type { CalloutOverlay, VisualOverlay } from "./visualOverlays";
import { FAMILIES, type Family } from "./graphicStyle";
import { fontStack } from "./subtitles";

// Exact local bounds in the same transformed coordinate system as the artwork.
// Editors request these while painting. Export never allocates hit regions.
export interface GraphicHit {
  item: VisualOverlay;
  transform: DOMMatrix;
  width: number;
  height: number;
}
export function graphicHit(
  hits: GraphicHit[] | undefined,
  c: CanvasRenderingContext2D,
  item: VisualOverlay,
  width: number,
  height: number,
) {
  if (hits && c.globalAlpha > 0)
    hits.push({ item, transform: c.getTransform().translate(-width / 2, -height / 2), width, height });
}
type C = CanvasRenderingContext2D;
const sans = fontStack("Source Han Sans SC");
const serif = '"Songti SC","SimSun",Georgia,serif';
const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const DARK = "#10141e",
  WHITE = "#fffdf4";
function luminance(color: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const inkFor = (bg: string) => (luminance(bg) > 0.18 ? DARK : WHITE);
function rect(
  c: C,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  line = 2,
) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = line;
    c.stroke();
  }
}
function poly(c: C, pts: number[][], fill: string, stroke?: string, line = 3) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = line;
    c.stroke();
  }
}
function star(c: C, x: number, y: number, r: number, color: string) {
  c.beginPath();
  c.moveTo(x, y - r);
  for (const [dx, dy] of [
    [0.68, 0],
    [0, 1],
    [-0.68, 0],
    [0, -1],
  ])
    c.quadraticCurveTo(x, y, x + dx * r, y + dy * r);
  c.fillStyle = color;
  c.fill();
}
function label(c: C, text: string, x: number, y: number, font: string, color: string) {
  c.font = font;
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(text, x, y);
}
function lines(c: C, text: string, max: number) {
  const result: string[] = [];
  for (const row of text.slice(0, 240).split(/\r?\n/)) {
    let line = "";
    for (const char of row) {
      if (line && c.measureText(line + char).width > max) {
        result.push(line);
        line = "";
      }
      line += char;
    }
    result.push(line);
  }
  return result;
}

// Halo and hairline are both intentional. The same connector can cross a black
// editor, a white dialog and a saturated photograph within one frame.
function outlined(c: C, color: string, width: number) {
  for (const [stroke, weight] of [
    [DARK, width + 6],
    [WHITE, width + 3],
    [color, width],
  ] as const) {
    c.strokeStyle = stroke;
    c.lineWidth = weight;
    c.stroke();
  }
}
function guide(c: C, dx: number, dy: number, p: number, family: Family, accent: string) {
  const d = Math.hypot(dx, dy);
  if (d < 34) return;
  c.save();
  c.lineJoin = "round";
  c.lineCap = "round";
  const nx = dx / d,
    ny = dy / d,
    stop = Math.max(1, d - 44),
    x = nx * stop,
    y = ny * stop;
  c.beginPath();
  c.moveTo(0, 0);
  if (family === "signal") {
    c.lineTo(x * 0.5, 0);
    c.lineTo(x, y);
  } else c.quadraticCurveTo(x * (0.65 - 0.12 * (1 - p)), y * 0.1, x, y);
  outlined(c, accent, family === "orbit" ? 2 : 5);
  const a = Math.atan2(family === "signal" ? y : y * 0.9, family === "signal" ? x * 0.5 : x * 0.35);
  c.beginPath();
  c.moveTo(x - 18 * Math.cos(a - 0.5), y - 18 * Math.sin(a - 0.5));
  c.lineTo(x, y);
  c.lineTo(x - 18 * Math.cos(a + 0.5), y - 18 * Math.sin(a + 0.5));
  outlined(c, accent, 5);
  c.translate(dx, dy);
  c.globalAlpha *= clamp((p - 0.45) * 2);
  if (family === "signal") {
    const r = 30 + (1 - p) * 26;
    c.beginPath();
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        c.moveTo(sx * (r - 13), sy * r);
        c.lineTo(sx * r, sy * r);
        c.lineTo(sx * r, sy * (r - 13));
      }
    outlined(c, accent, 4);
  } else {
    c.beginPath();
    c.ellipse(0, 0, 34, 22, -0.15, 0, Math.PI * 2 * p);
    outlined(c, accent, 4);
    if (family === "ink") {
      c.beginPath();
      c.ellipse(2, -1, 37, 19, -0.07, 0.35, 5.9);
      outlined(c, accent, 2);
    }
    if (family === "orbit") star(c, 34 * Math.cos(p * 6), 22 * Math.sin(p * 6), 16, accent);
  }
  c.restore();
}

function paperFriend(c: C, x: number, y: number, accent: string, gaze: number, bounce: number) {
  c.save();
  c.translate(x, y - bounce * 10);
  c.rotate(-0.08 + bounce * 0.12);
  const shape = [
    [-48, 45],
    [-43, -44],
    [18, -48],
    [45, -22],
    [49, 45],
    [-1, 42],
  ];
  poly(c, shape, accent, WHITE, 10);
  poly(c, shape, accent, DARK, 5);
  poly(
    c,
    [
      [18, -48],
      [45, -22],
      [21, -19],
    ],
    WHITE,
    DARK,
    4,
  );
  for (const xx of [-16, 13]) {
    c.beginPath();
    c.ellipse(xx, -2, 14, 18, 0, 0, Math.PI * 2);
    c.fillStyle = WHITE;
    c.fill();
    c.strokeStyle = DARK;
    c.lineWidth = 3;
    c.stroke();
    c.beginPath();
    c.arc(xx + gaze * 6, -2 - bounce * 3, 6.6, 0, Math.PI * 2);
    c.fillStyle = DARK;
    c.fill();
  }
  c.beginPath();
  c.moveTo(-9, 21);
  c.quadraticCurveTo(0, 32, 11, 17);
  c.lineWidth = 3.4;
  c.strokeStyle = DARK;
  c.stroke();
  for (const xx of [-31, 29]) {
    c.beginPath();
    c.ellipse(xx, 17, 8, 4, 0, 0, Math.PI * 2);
    c.fillStyle = "#ff7753";
    c.fill();
    rect(c, xx - 9, 36, 20, 13, 6, accent, DARK, 3);
  }
  c.restore();
}

// Measure before painting so changing a label or language automatically moves
// neighboring elements. A uniform fit preserves the shape of inline artwork.
function drawComponent(c:C,item:CalloutOverlay,component:GraphicComponent,text:string,index:string,
  fraction:number,progress:number,maxWidth:number,maxHeight:number,paper:string,ink:string,accent:string,hits?:GraphicHit[]){
  const {padding,gap,radius,align}=component;
  const row=component.layout==="row";
  const blocks=component.elements.map(part=>{
    if(part.kind==="icon")return {w:part.size,h:part.size,paint:(x:number,y:number)=>{
      const resource=component.resources.find(r=>r.id===part.resource);
      if(resource)poly(c,resource.points.map(([u,v])=>[x+u*part.size,y+v*part.size]),accent);
      else star(c,x+part.size/2,y+part.size/2,part.size/2,accent);
    }};
    if(part.kind==="progress"||part.kind==="rule")return {w:140,h:part.size,paint:(x:number,y:number,w:number)=>{
      const value=part.kind==="progress"?clamp(fraction):progress;
      if(part.kind==="progress")rect(c,x,y,w,part.size,part.size/2,ink+"44");
      if(value>0)rect(c,x,y,w*value,part.size,part.size/2,accent);
    }};
    if(!("label" in part))throw Error("invalid component");
    const font="700 "+part.size+"px "+sans;
    c.font=font;
    const rows=lines(c,part.kind==="content"?text:part.kind==="number"?index:part.label,
      Math.max(part.size*4,Math.min(maxWidth-2*padding,720)));
    const w=Math.max(1,...rows.map(r=>c.measureText(r).width))+(part.emphasis?22:0);
    const lineHeight=part.size*1.3,h=rows.length*lineHeight+8;
    return {w,h,paint:(x:number,y:number)=>{
      if(part.emphasis)rect(c,x,y,w,h,Math.min(radius,10),accent);
      rows.forEach((r,i)=>label(c,r,x+w/2,y+4+lineHeight*(i+.5),font,part.emphasis?inkFor(accent):ink));
    }};
  });
  const extent=(sizes:number[],sum:boolean)=>sum?sizes.reduce((a,b)=>a+b,0)+gap*(sizes.length-1):Math.max(...sizes);
  const innerW=extent(blocks.map(b=>b.w),row),innerH=extent(blocks.map(b=>b.h),!row);
  const w=innerW+2*padding,h=innerH+2*padding;
  const fit=Math.min(1,maxWidth/(w+8),maxHeight/(h+8));
  c.scale(fit,fit);graphicHit(hits,c,item,w,h);
  rect(c,-w/2,-h/2,w,h,radius,paper,DARK,6);
  rect(c,-w/2,-h/2,w,h,radius,paper,WHITE,2);
  const factor=align==="start"?0:align==="center"?.5:1;
  let offset=0;
  blocks.forEach((block,i)=>{
    const kind=component.elements[i].kind;
    const width=!row && (kind==="progress"||kind==="rule")?innerW:block.w;
    const x=-innerW/2+(row?offset:(innerW-width)*factor);
    const y=-innerH/2+(row?(innerH-block.h)*factor:offset);
    block.paint(x,y,width);
    offset+=(row?width:block.h)+gap;
  });
}

function ceramic(
  c: C,
  x: number,
  y: number,
  w: number,
  h: number,
  base: string,
  pressed: number,
  unit: number,
) {
  c.save();
  c.shadowColor = "#0009";
  c.shadowBlur = 15 * unit;
  c.shadowOffsetY = 9 * unit;
  rect(c, x, y, w, h, 18, "#9b9789", "#fff6dc", 2);
  c.shadowColor = "transparent";
  rect(c, x + 2, y - 7 + pressed * 7, w - 4, h - 3, 16, base, "#ffffffbb", 2);
  const light = c.createLinearGradient(x, y, x + w * 0.45, y + h);
  light.addColorStop(0, "#ffffff55");
  light.addColorStop(0.55, "#ffffff00");
  light.addColorStop(1, "#00000018");
  rect(c, x + 3, y - 6 + pressed * 7, w - 6, h - 6, 15, light);
  c.restore();
}

/** All geometry is in 1080-high reference units. Only opacity and the supplied
 * timeline sample drive motion, keeping export, pause and reverse seeks stable. */
export function paintGraphic(
  c: C,
  item: CalloutOverlay,
  content: { text: string; index: number; age: number; fraction?:number },
  progress: number,
  width: number,
  height: number,
  bx: number,
  by: number,
  tx: number,
  ty: number,
  hits?: GraphicHit[],
) {
  const s = item.graphic!;
  const { family: f, purpose: k } = s;
  const color =
    item.accentColor && /^#[0-9a-f]{6}$/i.test(item.accentColor) ? item.accentColor : FAMILIES[f].color;
  const active = s.motion !== "still";
  const pulse = active && content.age < 0.24 ? Math.sin((Math.PI * content.age) / 0.24) : 0;
  const lively = s.motion === "lively";
  const bounce = active ? Math.sin(progress * Math.PI) : 0;
  const u = (height / 1080) * s.scale;
  const paper =
    s.surface === "dark"
      ? DARK
      : s.surface === "light"
        ? WHITE
        : f === "signal"
          ? "#101216"
          : f === "print"
            ? color
            : WHITE;
  const ink = inkFor(paper);
  const a = luminance(color) + 0.05,
    b = luminance(paper) + 0.05;
  const accent = Math.max(a, b) / Math.min(a, b) < 4.5 ? ink : color;
  const index = String(content.index).padStart(2, "0");
  const text = content.text.trim();
  if (!text) return;
  c.save();
  c.globalAlpha = s.opacity * (active ? clamp(progress * 2) : 1);
  c.translate(bx, by);
  c.scale(u, u);
  c.lineJoin = "round";
  c.lineCap = "round";
  c.letterSpacing = "0px";
  c.textBaseline = "middle";
  c.textAlign = "center";
  const p = active ? progress : 1;
  if (k === "guide") guide(c, (tx - bx) / u, (ty - by) / u, 0.8 + 0.2 * p, f, color);
  c.translate(0, (1 - p) * 12);
  c.rotate((s.rotation * Math.PI) / 180 + (f === "print" ? -0.062 : 0) + (lively ? bounce * 0.035 : 0));
  const pop = 0.93 + 0.07 * p + (lively ? 0.11 * bounce : 0);
  c.scale(pop, pop);
  // Leave room for the mascot and index at the default off-center anchor on portrait footage.
  const max = Math.max(120, (width / u) * (k === "guide" ? 0.66 : 0.92));
  if(s.component && validComponent(s.component)){
    drawComponent(c,item,s.component,text,index,content.fraction??.48,p,max,height/u*.9,paper,ink,accent,hits);
    c.restore();return;
  }
  const size = k === "chapter" ? 60 : k === "text" ? 54 : 39;
  const font = (f === "orbit" ? "600 " : "800 ") + size + "px " + (f === "orbit" ? serif : sans);
  const numbered = k === "chapter" || k === "step";
  const prefix = numbered ? 88 : 0;
  const friend = f === "note" && k !== "text" ? 110 : 0;
  c.font = font;
  const rows = lines(c, text, Math.max(size * 4.2, Math.min(940, max - prefix - friend - 64)));
  const lineH = size * 1.28;
  const tw = Math.max(1, ...rows.map((row) => c.measureText(row).width));
  const h = Math.max(78, rows.length * lineH + 36),
    w = tw + 58 + prefix;
  const fit = Math.min(1, max / (w + friend + 24), ((height / u) * 0.9) / (h + 24));
  c.scale(fit, fit);
  const x = -w / 2 + friend / 2,
    y = -h / 2;
  const cx = x + w / 2 + prefix / 2;
  const base = (i: number) => (i - (rows.length - 1) / 2) * lineH;
  if (k !== "keys" || f !== "ceramic") graphicHit(hits, c, item, w + friend, h);
  if (k === "text") {
    c.font = font;
    if (s.surface !== "contrast") rect(c, x, y, w, h, 10, paper, ink, 2);
    const fg = s.surface === "contrast" ? color : accent;
    c.strokeStyle = inkFor(fg);
    c.lineWidth = 5;
    c.shadowColor = "#000b";
    c.shadowBlur = 6 * u;
    rows.forEach((row, i) => {
      c.strokeText(row, 0, base(i));
      c.fillStyle = fg;
      c.fillText(row, 0, base(i));
    });
    c.restore();
    return;
  }
  if (k === "keys" && f === "ceramic") {
    const parts = text.split(/\s*\+\s*/).filter(Boolean);
    const labels = parts.length ? parts : [text];
    const widths = labels.map((v) => Math.max(72, c.measureText(v).width + 34));
    const total = widths.reduce((a, b) => a + b, 0) + (labels.length - 1) * 25;
    const scale = Math.min(1, max / total);
    c.scale(scale, scale);
    graphicHit(hits, c, item, total, 82);
    let xx = -total / 2;
    labels.forEach((v, i) => {
      const bg = i === labels.length - 1 ? color : paper;
      const press = Math.max(bounce, pulse);
      if (i) {
        c.strokeStyle = DARK;
        c.lineWidth = 4;
        c.strokeText("+", xx - 12.5, 0);
        label(c, "+", xx - 12.5, 0, font, WHITE);
      }
      ceramic(c, xx, -34, widths[i], 74, bg, press, u);
      label(c, v, xx + widths[i] / 2, -3 + 7 * press, font, inkFor(bg));
      xx += widths[i] + 25;
    });
    c.restore();
    return;
  }
  c.save();
  c.shadowColor = "#0009";
  c.shadowBlur = 15 * u;
  c.shadowOffsetY = 6 * u;
  if (f === "ink") {
    const pts = [
      [x, y + 3],
      [x + w * 0.38, y],
      [x + w - 3, y + 2],
      [x + w, -y - 4],
      [x + w * 0.59, -y],
      [x + 4, -y - 2],
    ];
    poly(c, pts, paper, "#dadde8", 2);
  } else if (f === "ceramic") ceramic(c, x, y, w, h, paper, Math.max(pulse, bounce), u);
  else if (f === "note") rect(c, x, y, w, h, 21, paper, DARK, 5);
  else if (f === "orbit") rect(c, x, y, w, h, Math.min(38, h / 2), paper, ink, 1.5);
  else if (f === "signal") {
    poly(
      c,
      [
        [x, y],
        [x + w, y],
        [x + w, -y - 20],
        [x + w - 20, -y],
        [x, -y],
      ],
      paper,
      accent,
      2,
    );
  } else {
    rect(c, x + 6, y + 8, w, h, 0, DARK, WHITE, 2);
    rect(c, x, y, w, h, 0, paper, ink, 2);
  }
  c.restore();
  if (f === "ink") {
    c.strokeStyle = accent;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(cx - tw * 0.5, -y - 12);
    c.quadraticCurveTo(cx - tw * 0.5 + tw * p * 0.4, -y - 18, cx - tw * 0.5 + tw * p, -y - 12);
    c.stroke();
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx - tw * 0.4, -y - 8);
    c.lineTo(cx - tw * 0.4 + tw * 0.73 * p, -y - 15);
    c.stroke();
  } else if (f === "note") {
    paperFriend(c, x - 51, 0, color, clamp((tx - bx) / Math.max(u * 110, 1), -1, 1), bounce + pulse);
    rect(c, x + 16, -y - 11, tw * 0.55, 5, 2, "#16c6ac");
  } else if (f === "signal") {
    rect(c, x - 4, y - 4, 27, 6, 0, accent);
    rect(c, x - 4, y - 4, 6, 24, 0, accent);
    for (let i = 0; i < 9; i++) rect(c, x + 14 + i * 10, -y - 9, 6, 3, 0, i < 9 * p ? accent : ink);
  } else if (f === "orbit") {
    c.beginPath();
    c.ellipse(cx, -y - 8, tw * 0.41, 8, -0.03, 0, Math.PI * 2 * p);
    c.lineWidth = 1.5;
    c.strokeStyle = accent;
    c.stroke();
    star(c, cx + tw * 0.41 * Math.cos(p * 2 * Math.PI), -y - 8 + 8 * Math.sin(p * 2 * Math.PI), 14, accent);
  } else if (f === "print") {
    for (let i = 0; i < 5; i++) {
      const xx = x + w - 80 + i * 13;
      poly(
        c,
        [
          [xx, y + 5],
          [xx + 7, y + 5],
          [xx + 12, y - 5],
          [xx + 5, y - 5],
        ],
        ink,
        WHITE,
        1,
      );
    }
  }
  if (numbered) {
    rect(c, x + 13, -23, 61, 46, f === "signal" ? 2 : 14, accent);
    label(c, index, x + 43, 0, "800 " + (index.length > 2 ? 22 : 31) + "px monospace", inkFor(accent));
  }
  rows.forEach((row, i) => label(c, row, cx, base(i), font, f === "ink" ? accent : ink));
  c.restore();
}
