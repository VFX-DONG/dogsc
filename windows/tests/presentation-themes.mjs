import assert from "node:assert/strict";
import { build } from "esbuild";
const {outputFiles}=await build({
  stdin:{contents:`export * from "./src/presentationThemes";export {newProject} from "./src/model";export {cloneProject} from "./src/projectClone";`,resolveDir:process.cwd()},
  bundle:true,platform:"node",format:"esm",write:false,
});
const {newProject,cloneProject,THEMES,captureTheme,applyTheme,loadThemes,saveThemes,inheritGraphicTheme}=
  await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
const p=newProject("Dark recording","private-screen.mp4",30,1920,1080);
p.subtitles=[{id:"a",text:"private subtitle",start:3,duration:2,style:{x:.24,color:"#ffcc00"}}];
p.overlays=[{kind:"callout",text:"private graphic",id:"g",start:1,duration:2,x:.44,accentColor:"#234AE6",
  graphic:{family:"ink",purpose:"guide",surface:"contrast",binding:"shortcut"}}];
p.chapterBar={enabled:false,position:"top"};
p.keystrokeHud={enabled:false};
const original=cloneProject(p);
applyTheme(p,THEMES[0]);
assert.equal(p.chapterBar.enabled,false);
assert.equal(p.keystrokeHud.enabled,false);
assert.equal(p.chapterBar.position,"top");
assert.equal(p.subtitles[0].style.color,"#ffcc00");
assert.equal(p.overlays[0].accentColor,THEMES[0].graphics.accent);
assert.equal(p.overlays[0].graphic.binding,"shortcut");
p.cursor.clickColor="#f3e421";
p.overlays[0].accentColor="#ff2233";
const reopened=JSON.parse(JSON.stringify(p));
applyTheme(reopened,THEMES[1]);
assert.equal(reopened.cursor.clickColor,"#f3e421");
assert.equal(reopened.overlays[0].accentColor,"#ff2233");
assert.equal(reopened.canvas.background,THEMES[1].canvas.background);
const undo=cloneProject(reopened);
applyTheme(reopened,THEMES[2],"subtitleStyle",true);
assert.deepEqual(reopened.subtitles[0].style,{x:.24});
assert.equal(reopened.cursor.clickColor,"#f3e421");
assert.deepEqual(reopened.overlays,undo.overlays);
assert.equal(undo.subtitles[0].style.color,"#ffcc00");
applyTheme(reopened,THEMES[2],"all",true);
assert.equal(reopened.cursor.clickColor,THEMES[2].cursor.clickColor);
assert.equal(reopened.overlays[0].accentColor,THEMES[2].graphics.accent);
assert.equal(reopened.overlays[0].x,.44);
assert.deepEqual(reopened.segments,original.segments);
const graphic=structuredClone(original.overlays[0]);
inheritGraphicTheme(reopened,graphic);
assert.equal(graphic.accentColor,THEMES[2].graphics.accent);
let saved="";
Object.defineProperty(globalThis,"localStorage",{value:{getItem:()=>saved,setItem:(_,v)=>saved=v}});
const theme=captureTheme(reopened,"local","My theme");
saveThemes([theme]);
assert.ok(!saved.includes("private"));
assert.deepEqual(loadThemes(),[theme]);
saved="broken";
assert.deepEqual(loadThemes(),[]);
for(const theme of THEMES){
  assert.ok(theme.canvas.borderWidth>0);
  assert.equal(theme.subtitleStyle.color,"#ffffff");
  assert.ok(theme.subtitleStyle.backgroundOpacity>=.9);
  assert.ok(theme.subtitleStyle.strokeWidth>0);
}
console.log("PASS presentation themes preserve local edits, scope, timing and bindings across save, override and restore");
