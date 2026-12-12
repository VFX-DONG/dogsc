import { locate, type Project, type Redaction } from "./model";
import { mediaQuad } from "./mediaGeometry";

// The reference captures how the source was placed when following was enabled.
// Stored coordinates stay editable and older projects keep their plane coordinates.
type Point=[number,number];
export function followReference(p:Project,time:number){
  const hit=locate(p,time),followPlane=planeAt(p,time);
  return {followPlane,followSourceId:hit&&followPlane ? hit.segment.sourceId||p.id : undefined};
}
export function planeAt(p:Project,time:number) {
  const hit=locate(p,time);
  if(!hit)return undefined;
  try {
    const quad=mediaQuad(p,hit.segment,time-hit.offset).map(({x,y})=>[x,y]);
    return validPlane(quad)?quad:undefined;
  } catch {return undefined;}
}
function validPlane(q:number[][]) {
  return Array.isArray(q) && q.length===4 && q.every(v=>Array.isArray(v) && v.length===2 && v.every(Number.isFinite))
    && Math.abs((q[1][0]-q[0][0])*(q[3][1]-q[0][1])-(q[3][0]-q[0][0])*(q[1][1]-q[0][1]))>1e-10;
}
export function betweenPlanes(from:number[][]|undefined,to:number[][]|undefined,x:number,y:number):Point {
  if(!from || !to || !validPlane(from) || !validPlane(to))return [x,y];
  const [ox,oy]=from[0], ax=from[1][0]-ox,ay=from[1][1]-oy,bx=from[3][0]-ox,by=from[3][1]-oy;
  const det=ax*by-ay*bx;
  const u=((x-ox)*by-(y-oy)*bx)/det,v=(ax*(y-oy)-ay*(x-ox))/det;
  return [0,1].map(i=>to[0][i]+u*(to[1][i]-to[0][i])+v*(to[3][i]-to[0][i])) as Point;
}
export function followMask(p:Project,r:Redaction,time:number):Redaction {
  if(!r.followPlane || r.target==="pointer")return r;
  const current=planeAt(p,time);
  if(!current)return r;
  const points=[[0,0],[1,0],[1,1],[0,1]].map(([u,v])=>betweenPlanes(r.followPlane,current,r.x+u*r.width,r.y+v*r.height));
  const xs=points.map(v=>v[0]),ys=points.map(v=>v[1]);
  // Keep an enclosing axis-aligned region when the recording rotates.
  const width=Math.min(1,Math.max(...xs)-Math.min(...xs)),height=Math.min(1,Math.max(...ys)-Math.min(...ys));
  // A rotated ellipse or rounded rectangle can extend outside the same
  // shape drawn inside its new axis-aligned box. Keep the whole privacy
  // region covered. A spotlight or magnifier remains an expressive shape.
  const oblique=Math.abs(points[1][1]-points[0][1])>1e-8 || Math.abs(points[3][0]-points[0][0])>1e-8;
  const square=oblique && !["spotlight","magnifier"].includes(r.style);
  return {...r,...(square?{shape:"rect" as const,cornerRadius:0}:{}),x:Math.max(0,Math.min(1-width,Math.min(...xs))),y:Math.max(0,Math.min(1-height,Math.min(...ys))),
    width,height,followPlane:current};
}
export function setMaskFollow(p:Project,r:Redaction,time:number,follow:boolean) {
  const ref=follow?followReference(p,time):{followPlane:undefined,followSourceId:undefined};
  if(follow && !ref.followPlane)return false;
  Object.assign(r,followMask(p,r,time),{target:"fixed",...ref});
  return true;
}
