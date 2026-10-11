export interface Box { left: number; top: number; width: number; height: number }
export function selectionBox(x1: number, y1: number, x2: number, y2: number): Box {
  return {left:Math.min(x1,x2),top:Math.min(y1,y2),width:Math.abs(x2-x1),height:Math.abs(y2-y1)};
}
export function intersects(a: Box, b: Box): boolean {
  return a.left < b.left+b.width && a.left+a.width > b.left && a.top < b.top+b.height && a.top+a.height > b.top;
}
export function zoomScroll(time: number, oldPps: number, newPps: number, scroll: number, viewport: number, maxScroll: number): number {
  const oldX=time*oldPps-scroll;
  const anchor=oldX<0 || oldX>viewport ? viewport/2 : oldX;
  return Math.max(0,Math.min(maxScroll,time*newPps-anchor));
}
