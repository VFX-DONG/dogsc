import { migrateVisibleMarkers } from "./timelineAssistModel";
import { uid, videoDuration, clipRanges, type Project } from "./model";
import { EFFECT_KINDS, type EffectSelection } from "./effectSelection";

export interface ClipLink extends EffectSelection {
  clip: string;
  review?: boolean;
}
export const sameEffect = (a: EffectSelection, b: EffectSelection) => a.kind === b.kind && a.id === b.id;
export const owner = (p: Project, e: EffectSelection) => p.clipLinks?.find((l) => sameEffect(l, e))?.clip;
const key = (e: EffectSelection) => e.kind + ":" + e.id;
export function pruneLinks(p: Project) {
  if (!p.clipLinks && !p.orphanedLinks) return;
  const ids = new Set(p.segments.map((s) => s.id));
  const items = new Set(
    EFFECT_KINDS.flatMap((kind) => (p[kind] || []).map((item) => key({ kind, id: item.id }))),
  );
  const orphaned = [...p.orphanedLinks ?? [], ...(p.clipLinks ?? []).filter(l=>!ids.has(l.clip))];
  p.clipLinks = (p.clipLinks ?? []).filter((l) => ids.has(l.clip) && items.delete(key(l)));
  const missing = orphaned.filter(l=>items.delete(key(l))).map(({kind,id})=>({kind,id}));
  if (missing.length) p.orphanedLinks=missing;
  else delete p.orphanedLinks;
}
export function linkItems(p: Project, items: readonly EffectSelection[], clip?: string) {
  const links = (p.clipLinks || []).filter((l) => !items.some((e) => sameEffect(e, l)));
  if (clip) for (const { kind, id } of items) links.push({ kind, id, clip });
  p.clipLinks = links;
  if (p.orphanedLinks) p.orphanedLinks=p.orphanedLinks.filter(l=>!items.some(e=>sameEffect(e,l)));
  pruneLinks(p);
}
export function followers(
  p: Project,
  ids: readonly string[],
  extra: readonly EffectSelection[] = [],
): EffectSelection[] {
  return [
    ...extra,
    ...(p.clipLinks || []).filter((l) => ids.includes(l.clip) && !extra.some((e) => sameEffect(e, l))),
  ];
}
export function containingClip(p: Project, e: EffectSelection) {
  const item = p[e.kind]?.find((x) => x.id === e.id);
  return (
    item &&
    clipRanges(p.segments).find((r) => item.start >= r.start - 1e-9 && item.start < r.end - 1e-9)?.segment.id
  );
}
// Only called on newly generated objects. Opening a project never infers links.
export function linkGenerated(p: Project, items: readonly EffectSelection[]) {
  for (const item of items) {
    const clip = containingClip(p, item);
    if (clip) (p.clipLinks ??= []).push({ ...item, clip });
  }
}
export function splitLinks(p: Project, left: string, right: string, cut: number) {
  for (const l of p.clipLinks || []) {
    const item = p[l.kind]?.find((x) => x.id === l.id);
    if (l.clip === left && item && item.start >= cut - 1e-9) l.clip = right;
  }
}
export function shiftTracks(
  p: Project,
  delta: Record<string, number>,
  extra: readonly EffectSelection[] = [],
  manual = 0,
  ripple?: { at: number; amount: number },
) {
  const owners = new Map(p.clipLinks?.map((l) => [key(l), l.clip]));
  const selected = new Set(extra.map(key));
  for (const kind of EFFECT_KINDS)
    for (const item of p[kind] || []) {
      const id = key({ kind, id: item.id }),
        clip = owners.get(id);
      const dx = selected.has(id)
        ? manual
        : clip
          ? (delta[clip] ?? 0)
          : ripple && item.start >= ripple.at - 1e-9
            ? ripple.amount
            : 0;
      if (dx) item.start = Math.max(0, item.start + dx);
    }
}
// Map fully retained linked intervals via source time. For a partial trim,
// keep the full authored object and flag coverage for review instead of deleting it.
export function retainTracks(before: Project, after: Project) {
  const old = new Map(clipRanges(before.segments).map((r) => [r.segment.id, r.start]));
  const delta = Object.fromEntries(
    clipRanges(after.segments).map((r) => [r.segment.id, r.start - (old.get(r.segment.id) ?? r.start)]),
  );
  for (const kind of EFFECT_KINDS) Object.assign(after, { [kind]: structuredClone(before[kind] || []) });
  after.clipLinks = structuredClone(before.clipLinks || []);
  shiftTracks(after, delta);
  const oldRanges=new Map(clipRanges(before.segments).map(r=>[r.segment.id,r]));
  const ranges=new Map(clipRanges(after.segments).map(r=>[r.segment.id,r]));
  for(const link of after.clipLinks) {
    const a=oldRanges.get(link.clip), b=ranges.get(link.clip);
    if(!a || !b || (a.segment.sourceStart===b.segment.sourceStart && a.segment.playbackRate===b.segment.playbackRate))continue;
    const original=before[link.kind]?.find(item=>item.id===link.id);
    const item=after[link.kind]?.find(item=>item.id===link.id);
    if(!original || !item)continue;
    const scale=a.segment.playbackRate/b.segment.playbackRate;
    const start=b.start+(a.segment.sourceStart-b.segment.sourceStart)/b.segment.playbackRate+(original.start-a.start)*scale;
    const length=original.duration*scale;
    if(start>=b.start-1e-7 && start+length<=b.end+1e-7) {
      item.start=Math.max(b.start,start);
      item.duration=length;
    } else link.review=true;
  }
  // A trim can expose a legacy recording marker that was hidden at load.
  migrateVisibleMarkers(after);
  pruneLinks(after);
  return after;
}

// Both append implementations allocate fresh ids, preserving order per lane.
export function adoptTake(p: Project, base: Project, take: Project) {
  const incoming = p.segments.slice(base.segments.length);
  const extra: EffectSelection[] = [];
  // Native append handles typed tracks. Subtitle and music arrays live in
  // project extras, while browser append already copies both.
  const offset = videoDuration(base);
  for (const kind of ["music", "subtitles","overlays"] as const) {
    if ((p[kind]?.length || 0) !== (base[kind]?.length || 0) || !take[kind]?.length) continue;
    const copies = take[kind]!.map((item) => ({
      ...structuredClone(item),
      id: uid(),
      start: item.start + offset,
    }));
    Object.assign(p, { [kind]: [...(p[kind] || []), ...copies] });
  }
  const stickerIds=new Map((take.stickers||[]).map((s,i)=>[s.id,p.stickers?.[(base.stickers?.length||0)+i]?.id]));
  const markerIds = new Map(take.markers.map((m,i) => [m.id, p.markers[base.markers.length+i]?.id]));
  for(const overlay of (p.overlays||[]).slice(base.overlays?.length||0)){
    if (overlay.kind === "titleCard" && overlay.markerId) overlay.markerId = markerIds.get(overlay.markerId);
    if(overlay.beforeStickerId)overlay.beforeStickerId=stickerIds.get(overlay.beforeStickerId);
  }
  for (const kind of EFFECT_KINDS) {
    const additions = (p[kind] || []).slice(base[kind]?.length || 0);
    additions.forEach((item, i) => {
      const e = { kind, id: item.id };
      extra.push(e);
      const source = take[kind]?.[i];
      if (!source) return;
      const old = owner(take, { kind, id: source.id });
      const clip = incoming[take.segments.findIndex((s) => s.id === old)]?.id;
      if (clip) (p.clipLinks ??= []).push({ ...e, clip });
    });
  }
  return extra;
}


// Missing owners survive reload so the user can rebind or explicitly detach.
// A warning is advisory. Never discard a hand-authored interval to silence it.
export function linkWarnings(p:Project|null) {
  if(!p)return [];
  const ranges=clipRanges(p.segments);
  const byId=new Map(ranges.map(r=>[r.segment.id,r]));
  const items=new Map(EFFECT_KINDS.flatMap(kind=>(p[kind]??[]).map(item=>[key({kind,id:item.id}),item] as const)));
  const problems=new Map<string,{kind:EffectSelection["kind"];id:string;start:number;missing:boolean}>();
  const flag=(e:EffectSelection,missing:boolean)=>{
    const item=items.get(key(e));
    if(item && !problems.has(key(e)))problems.set(key(e),{kind:e.kind,id:e.id,start:item.start,missing});
  };
  for(const e of p.orphanedLinks??[])flag(e,true);
  for(const link of p.clipLinks??[]){
    const r=byId.get(link.clip),item=items.get(key(link));
    if(!r)flag(link,true);
    else if(item && (link.review || item.start<r.start-1e-7 || item.start+item.duration>r.end+1e-7))flag(link,false);
  }
  const known=new Set(p.sources?.map(s=>s.id));
  for(const item of p.redactions??[]){
    const end=item.start+item.duration;
    const range=ranges.find(r=>r.start<=item.start+1e-7 && r.end>item.start);
    if(!range || (range.segment.sourceId && range.segment.sourceId!==p.id && !known.has(range.segment.sourceId)))
      flag({kind:"redactions",id:item.id},true);
    else if(item.followPlane && item.followSourceId && item.followSourceId!==(range.segment.sourceId||p.id))flag({kind:"redactions",id:item.id},true);
    else if(end>range.end+1e-7)flag({kind:"redactions",id:item.id},false);
  }
  for(const item of p.overlays??[])if(item.kind==="callout" && item.attachToScreen){
    const range=ranges.find(r=>r.start<=item.start+1e-7 && r.end>item.start);
    if(!range || (range.segment.sourceId && range.segment.sourceId!==p.id && !known.has(range.segment.sourceId)))
      flag({kind:"overlays",id:item.id},true);
    else if(item.followPlane && item.followSourceId && item.followSourceId!==(range.segment.sourceId||p.id))flag({kind:"overlays",id:item.id},true);
    else if(item.followPlane && item.start+item.duration>range.end+1e-7)flag({kind:"overlays",id:item.id},false);
  }
  return [...problems.values()].sort((a,b)=>Number(b.kind==="redactions")-Number(a.kind==="redactions") || a.start-b.start);
}
