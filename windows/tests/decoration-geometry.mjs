import assert from "node:assert/strict";
import {build} from "esbuild";
globalThis.__decorationJsx=(type,props)=>({type,props:props||{}});
const {outputFiles}=await build({stdin:{contents:"export {SourceEffects} from './src/SceneLayers';export {clickRippleGeometry,canvasLayout} from './src/scene';export {newProject} from './src/model';",resolveDir:process.cwd(),loader:"tsx"},bundle:true,platform:"node",format:"esm",write:false,plugins:[{name:"adapters",setup(b){
  b.onResolve({filter:/^(react|react\/jsx-runtime|@tauri-apps\/api\/core)$/},a=>({path:a.path,namespace:"adapter"}));
  b.onLoad({filter:/.*/,namespace:"adapter"},a=>({contents:a.path==="react/jsx-runtime"?"export const jsx=globalThis.__decorationJsx;export const jsxs=jsx;export const Fragment='fragment';":a.path==="react"?"export const useEffect=()=>{},useRef=v=>({current:v}),useState=v=>[v,()=>{}];":"export const convertFileSrc=p=>p,invoke=async()=>{};"}));
}}]});
const {SourceEffects,clickRippleGeometry,canvasLayout,newProject}=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
function find(node,type){if(Array.isArray(node))return node.flatMap(v=>find(v,type));if(!node||typeof node!=="object")return[];return [...(node.type===type?[node]:[]),...find(node.props.children,type)];}
let checks=0;
for(const [width,height] of [[320,180],[180,320],[800,800]])for(const sourceScale of [.25,1,2]){
  const p=newProject("p","source.mp4",1,width,height),before=canvasLayout(p,600,400);p.canvas.borderWidth=60;p.canvas.shadow=80;const after=canvasLayout(p,600,400);
  assert.deepEqual([before.left,before.top,before.width,before.height],[after.left,after.top,after.width,after.height]);
  const scene={segmentId:p.segments[0].id,pointer:{x:.5,y:.5},effects:{redactions:[],cursorSize:30,cursorOpacity:.8,clickRadius:25,clickOpacity:.6,clickColor:"#ff0000"}};
  const ring=find(SourceEffects({project:p,scene,sourceVideo:{current:null},sourceScale}),"i")[0];
  const geometry=clickRippleGeometry(25,height,sourceScale);
  assert.equal(ring.props.style.width,ring.props.style.height);
  assert.equal(typeof ring.props.style.width,"number");
  assert.equal(ring.props.style.width,geometry.diameter);
  assert.equal(ring.props.style.borderWidth,geometry.strokeWidth);
  assert.equal(ring.props.style.boxSizing,"border-box");
  assert.equal(ring.props.style.opacity,.6*180/255);
  checks++;
}
console.log(`${checks} decoration geometry/aspect/scale checks passed.`);
