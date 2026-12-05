import type { Project, Sticker } from './model';

/** Front first, matching the renderer's inverse of bottom-to-top order. */
export function imageLayers(project: Pick<Project, 'stickers'>): Sticker[] {
  return [...(project.stickers || [])].sort((a,b) => b.layer-a.layer || b.id.toUpperCase().localeCompare(a.id.toUpperCase()));
}
export function moveImageLayer(project: Project, id: string, target: string | 'top' | 'bottom' | 'up' | 'down') {
  const rows=imageLayers(project), from=rows.findIndex(s=>s.id===id);
  if(from<0)return;
  const to=target==='top'?0:target==='bottom'?rows.length-1:target==='up'?Math.max(0,from-1):target==='down'?Math.min(rows.length-1,from+1):rows.findIndex(s=>s.id===target);
  if(to<0 || to===from)return;
  rows.splice(to,0,rows.splice(from,1)[0]);
  rows.forEach((item,index)=>{const s=project.stickers!.find(s=>s.id===item.id)!;s.layer=rows.length-1-index;});
}
