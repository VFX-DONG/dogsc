import assert from "node:assert/strict";
import {build} from "esbuild";
const {outputFiles}=await build({stdin:{contents:"export {clickRippleGeometry,canvasLayout} from './src/scene';export {newProject} from './src/model';",resolveDir:process.cwd(),loader:"ts"},bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"adapters",setup(b){
  b.onResolve({filter:/^@tauri-apps\/api\/core$/},a=>({path:a.path,namespace:"adapter"}));
  b.onLoad({filter:/.*/,namespace:"adapter"},()=>({contents:"export const convertFileSrc=p=>p,invoke=async()=>{};"}));
}}]});
const {clickRippleGeometry,canvasLayout,newProject}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
let checks=0;
for(const [width,height] of [[320,180],[180,320],[800,800]])for(const sourceScale of [.25,1,2]){
  // Border and shadow decorate the screen without moving or resizing it.
  const p=newProject("p","source.mp4",1,width,height),before=canvasLayout(p,600,400);p.canvas.borderWidth=60;p.canvas.shadow=80;const after=canvasLayout(p,600,400);
  assert.deepEqual([before.left,before.top,before.width,before.height],[after.left,after.top,after.width,after.height]);
  // The click ring scales with the project height and the source scale; its box includes the stroke.
  const geometry=clickRippleGeometry(25,height,sourceScale),logical=height/1080;
  assert.equal(geometry.radius,25*logical*sourceScale);
  assert.equal(geometry.strokeWidth,2*Math.max(1.8*logical,.7)*sourceScale);
  assert.equal(geometry.diameter,2*geometry.radius+geometry.strokeWidth);
  checks++;
}
console.log(`${checks} decoration geometry/aspect/scale checks passed.`);
