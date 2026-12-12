import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";

const { outputFiles } = await build({
  stdin: {
    contents: `
    export * from './src/effectPresets';
    export * from './src/graphicBindings';
    export * from './src/graphicComponent';
    export {overlayFonts} from './src/subtitles';
    export {visualOverlaySpans,drawVisualOverlays,moveGraphic,graphicPasses} from './src/visualOverlays';
    export {previewOverlayInputs,renderBehindGraphics,renderSubtitleTrack,hasBehindGraphics,behindGraphicsKey} from './src/subtitleTrack';
    export {newProject} from './src/model';`,
    resolveDir: process.cwd(),
  },
  write: false,
  format: "cjs",
  platform: "node",
  bundle: true,
  loader: { ".css": "empty" },
  define: { "import.meta.env": "{}" },
});
const mod = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(
  mod,
  mod.exports,
  createRequire(import.meta.url),
);
const {
  publicStylePrompt,
  BUILTINS,
  createGraphic,
  parsePreset,
  presetOf,
  replaceLook,
  graphicContent,
  visualOverlaySpans,
  drawVisualOverlays,
  previewOverlayInputs,
  newProject,
} = mod.exports;
const project = newProject("qa", "x.mp4", 12, 1920, 1080);
project.markers = [
  { id: "a", number: 1, sourceTime: 0, name: "准备" },
  { id: "b", number: 2, sourceTime: 1, name: "完成" },
];
project.pointerEvents = [
  { time: 0.5, x: 0, y: 0, label: "Ctrl + S", kind: "key", shortcut: true },
  { time: 0.6, x: 0, y: 0, label: "secret", kind: "key" },
];

assert.equal(BUILTINS.length, 25);
const prompt = publicStylePrompt();
assert.equal(parsePreset(prompt.slice(prompt.indexOf('{\n  "version"'))).version, 2);
assert.ok(!prompt.includes("secret"));
assert.equal(parsePreset(readFileSync(new URL("../docs/acceptance/2026-12-07/night-guide.json",import.meta.url),"utf8")).version,2);
for (const p of BUILTINS) assert.deepEqual(parsePreset(JSON.stringify(p)), p);
for (const bad of [
  { version: 2 },
  { accent: "url(https://example.com)" },
  { script: "alert()" },
  { text: "x".repeat(241) },
  ...[{ scale: 0 }, { motion: ["still"] }, { family: "__proto__" }, { url: "file:///x" }].map((delta) => ({
    style: { ...BUILTINS[0].style, ...delta },
  })),
]) {
  assert.throws(() => parsePreset(JSON.stringify({ ...BUILTINS[0], ...bad })));
}
const by = (family, purpose) =>
  BUILTINS.find((p) => p.style.family === family && p.style.purpose === purpose);
const item = createGraphic(project, 0, by("ink", "chapter"));
project.overlays = [item];
assert.equal(graphicContent(project, item, 0.99).text, "准备");
assert.equal(graphicContent(project, item, 1).text, "完成");
assert.ok(visualOverlaySpans(project, 12).some((s) => s.start === 1));
const updated = structuredClone(project);
updated.markers[1].name = "导出";
assert.notDeepEqual(previewOverlayInputs(project), previewOverlayInputs(updated));
assert.equal(graphicContent(updated, updated.overlays[0], 1).text, "导出");
item.graphic.binding = "shortcut";
assert.equal(graphicContent(project, item, 0.7).text, "Ctrl + S");
assert.equal(graphicContent(project, item, 2.11).text, item.text);
assert.ok(visualOverlaySpans(project, 12).some((s) => s.start === 2.1));
const guide = createGraphic(project, 2, by("ink", "guide"));
guide.text = "保留内容\nCtrl + S";
guide.targetX = 0.123;
replaceLook(guide, by("note", "guide"));
assert.equal(guide.targetX, 0.123);
assert.equal(guide.text, "保留内容\nCtrl + S");
assert.equal(guide.graphic.family, "note");
assert.equal(parsePreset(JSON.stringify(presetOf(guide, "个人"))).text, guide.text);
project.overlays = [createGraphic(project, 0)];
assert.equal(visualOverlaySpans(project, 12).length, 1);

// Exercise all draw paths and ensure the first paused frame has readable text.
const calls = [];
const ctx = new Proxy(
  { measureText: (s) => ({ width: s.length * 26 }), createLinearGradient: () => ({ addColorStop() {} }) },
  {
    get(o, k) {
      return (
        o[k] ??
        ((...args) => {
          calls.push([k, ...args]);
        })
      );
    },
  },
);
for (const p of BUILTINS) {
  project.overlays = [createGraphic(project, 0, p)];
  calls.length = 0;
  assert.equal(drawVisualOverlays(ctx, project, 0, 608, 1080), true, p.name);
  assert.ok(
    calls.some(([k]) => k === "fillText"),
    p.name,
  );
  assert.ok(calls.flat().every((v) => typeof v !== "number" || Number.isFinite(v)));
}
console.log("PASS graphic presets, first frame, bindings, cache, style replacement, safe import");

const {
  moveGraphic,
  graphicPasses,
  renderBehindGraphics,
  renderSubtitleTrack,
  hasBehindGraphics,
  behindGraphicsKey,
} = mod.exports;
project.stickers = [
  { id: "upper", layer: 2, start: 0, duration: 5 },
  { id: "lower", layer: 0, start: 0, duration: 4 },
];
const a = { ...createGraphic(project, 0, by("ink", "step")), beforeStickerId: "upper" };
const b = { ...createGraphic(project, 0), beforeStickerId: "upper" };
const c = { ...createGraphic(project, 0), beforeStickerId: "lower" };
const missing = { ...createGraphic(project, 0), beforeStickerId: "gone" };
project.overlays = [a, missing, c, b];
assert.ok(hasBehindGraphics(project));
const originalKey = behindGraphicsKey(project);
const attached = {...project,overlays:[{...a,attachToScreen:true}]};
const opening = {...attached,intro:{enabled:true,duration:2,includedElements:["screen"]}};
assert.notEqual(behindGraphicsKey(attached),behindGraphicsKey(opening));
assert.notDeepEqual(previewOverlayInputs(attached),previewOverlayInputs(opening));
for (const p of [{overlays:[{kind:"titleCard"}]},{chapterBar:{enabled:true}}]) {
  const fonts=mod.exports.overlayFonts(p);
  assert.ok(fonts.some(f=>f.startsWith('500 32px "Source Han Sans SC"')));
  assert.ok(fonts.some(f=>f.startsWith('800 32px "Source Han Sans SC"')));
}
assert.ok(mod.exports.overlayFonts({chapterBar:{enabled:true,packId:"marker"}}).some(f=>f.includes("Smiley Sans")));
missing.text = "Changed foreground";
assert.equal(behindGraphicsKey(project), originalKey);
moveGraphic(project, a.id, 1);
assert.notEqual(behindGraphicsKey(project), originalKey);
assert.deepEqual(
  graphicPasses(project).map((pass) => pass.project.overlays[0].id),
  [c.id, b.id, a.id, missing.id],
);
let uploads = 0;
globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
// Each synthetic draw contributes one distinct low-alpha pixel. This also
// checks that the upload path keeps faint pixels and their scene placement.
let reads=0;
ctx.getImageData = (_x,_y,width,height) => {
  const data=new Uint8ClampedArray(width*height*4);
  data.set([++reads,17,19,1],(width*4+3)*4);
  return {data};
};
globalThis.window = {
  __TAURI_INTERNALS__: {
    invoke: async (cmd, args) => {
      if (cmd === "subtitle_images_present") return args.keys.map(() => false);
      if (cmd === "store_subtitle_image") {
        assert.equal(args.length,36);
        assert.equal(args[19],1);
        uploads++;
        return;
      }
      if (cmd === "prepare_subtitle_track") return args.entries;
      throw Error(cmd);
    },
  },
};
const render = (time) => renderBehindGraphics(project, 608, 1080, () => true, time);
assert.equal(await render(10), null);
const paused = await render(0.1);
assert.deepEqual(
  paused.map((e) => e.beforeStickerId),
  ["lower", "upper", "upper"],
);
assert.equal(uploads, 3);
assert.deepEqual(paused[0].rect,[2/608,3/1080,3/608,3/1080]);
const full = await render();
assert.deepEqual(
  full.filter((e) => e.start <= 0.1 && e.end > 0.1),
  paused,
);
const count = uploads;
assert.equal(count, full.length);
const output = await renderSubtitleTrack(project, 608, 1080);
assert.deepEqual(
  output.filter((e) => e.beforeStickerId),
  full,
);
assert.equal(uploads, count + 1);
assert.equal(output.at(-1).beforeStickerId, undefined);
assert.equal(await renderBehindGraphics(project, 608, 1080, () => false), null);
project.stickers = [];
assert.equal(hasBehindGraphics(project), false);
assert.equal(await render(), null);
assert.ok((await renderSubtitleTrack(project, 608, 1080)).every((e) => !e.beforeStickerId));
console.log("PASS media ordering, missing anchor, paused subset, full export reuse, cancellation");

// A malformed saved component must fall back safely even if it did not pass through the library.
{
const v2=parsePreset(prompt.slice(prompt.indexOf('{\n  "version"')));
const component=v2.style.component;
assert.equal(mod.exports.componentWarning(component),"");
for (const patch of [
 {revision:-1},{format:99},{src:"../escape.png"},{onLoad:"alert()"},
 {resources:[{id:"../escape",points:[[0,0],[0,1],[1,1]]}]},
 {resources:[...component.resources,...component.resources]},
 {resources:[{id:"bad",points:[[0,0],[0,1],[1,9]]}]},
 {elements:[...component.elements,1]},
 {elements:[...component.elements,{kind:"component",ref:component.id}]},
 {elements:Array(9).fill(component.elements[1])}
]){
 const invalid={...component,...patch};
 assert.ok(mod.exports.componentWarning(invalid));
 assert.throws(()=>parsePreset(JSON.stringify({...v2,style:{...v2.style,component:invalid}})));
}
const missing={...component,resources:[]};
assert.ok(mod.exports.componentWarning(missing));
assert.equal(parsePreset(JSON.stringify({...v2,style:{...v2.style,component:missing}})).version,2);
const large=structuredClone(v2);
large.style.component.resources=Array.from({length:8},(_,i)=>({id:"icon"+i,points:Array(32).fill([.012345678912345,.987654321098765])}));
assert.ok(JSON.stringify(large,null,2).length>16384);
assert.deepEqual(parsePreset(mod.exports.formatPreset(large)),large);
assert.throws(()=>parsePreset(JSON.stringify({...v2,version:3})));
const frozen=createGraphic(project,0,v2);
component.revision=2;
component.resources[0].points[0][0]=0;
assert.equal(frozen.graphic.component.revision,1);
assert.equal(frozen.graphic.component.resources[0].points[0][0],.52);
assert.equal(presetOf(frozen,"Copy").version,2);
console.log("PASS v2 rejection, limited resources, fallback, version isolation, large round trip");
}

// Pixel identity is independent of timing and placement. Preserve one
// transparent texel for native filtering, and never cache failed uploads.
{
  const p=newProject("crop","x.mp4",1,128,96);
  p.fps=60;
  p.overlays=[{...createGraphic(p,0,by("ink","step")),id:"crop",duration:1,
    enterDuration:.25,exitDuration:.25,graphic:{...by("ink","step").style,motion:"lively",binding:"manual"}}];
  let read=0,upload=0,fail=true,blank=false;
  ctx.getImageData=(_x,_y,w,h)=>{
    const data=new Uint8ClampedArray(w*h*4);
    const x=10+read++%2;
    if(!blank){
      data.set([11,22,33,1],(5*w+x)*4);
      data.set([12,23,34,127],(7*w+x+2)*4);
    }
    return {data};
  };
  window.__TAURI_INTERNALS__.invoke=async(cmd,args,opts)=>{
    if(cmd==="subtitle_images_present")return args.keys.map(()=>false);
    if(cmd==="prepare_subtitle_track")return args.entries;
    if(cmd==="store_subtitle_image"){
      upload++;
      assert.equal(opts.headers["x-width"],"5");
      assert.equal(opts.headers["x-height"],"5");
      assert.deepEqual([...args.slice(24,28)],[11,22,33,1]);
      assert.deepEqual([...args.slice(72,76)],[12,23,34,127]);
      if(fail)throw Error("Simulated upload failure");
      return;
    }
    throw Error(cmd);
  };
  const render=()=>renderSubtitleTrack(p,128,96);
  await assert.rejects(render(),/Simulated upload failure/);
  fail=false;
  const [first,parallel]=await Promise.all([render(),render()]);
  assert.equal(upload,2);
  assert.ok(first.length>10 && first.length===parallel.length);
  assert.equal(new Set(first.map(e=>e.key)).size,1);
  assert.equal(new Set([...first,...parallel].map(e=>e.rect[0])).size,2);
  const before=read;
  await render();
  assert.equal(read,before);
  assert.equal(upload,2);
  blank=true;
  p.overlays[0].text="Invisible";
  assert.equal(await render(),null);
  assert.equal(upload,2);
  console.log("PASS crop halo, faint alpha, placement-independent deduplication, concurrency, retry, warm export and blank omission");
}
