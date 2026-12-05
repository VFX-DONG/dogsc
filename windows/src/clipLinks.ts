import { uid, videoDuration, clipRanges, type Project } from "./model";
import { EFFECT_KINDS, type EffectSelection } from "./effectSelection";

export interface ClipLink extends EffectSelection {
  clip: string;
}
export const sameEffect = (a: EffectSelection, b: EffectSelection) => a.kind === b.kind && a.id === b.id;
export const owner = (p: Project, e: EffectSelection) => p.clipLinks?.find((l) => sameEffect(l, e))?.clip;
const key = (e: EffectSelection) => e.kind + ":" + e.id;
export function pruneLinks(p: Project) {
  if (!p.clipLinks) return;
  const ids = new Set(p.segments.map((s) => s.id));
  const items = new Set(
    EFFECT_KINDS.flatMap((kind) => (p[kind] || []).map((item) => key({ kind, id: item.id }))),
  );
  p.clipLinks = p.clipLinks.filter((l) => ids.has(l.clip) && items.delete(key(l)));
}
export function linkItems(p: Project, items: readonly EffectSelection[], clip?: string) {
  const links = (p.clipLinks || []).filter((l) => !items.some((e) => sameEffect(e, l)));
  if (clip) for (const { kind, id } of items) links.push({ kind, id, clip });
  p.clipLinks = links;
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
// A trim or speed change can move following videos. Preserve independent clocks
// and authored effect lengths, including effects that straddle a cut.
export function retainTracks(before: Project, after: Project) {
  const old = new Map(clipRanges(before.segments).map((r) => [r.segment.id, r.start]));
  const delta = Object.fromEntries(
    clipRanges(after.segments).map((r) => [r.segment.id, r.start - (old.get(r.segment.id) ?? r.start)]),
  );
  for (const kind of EFFECT_KINDS) Object.assign(after, { [kind]: structuredClone(before[kind] || []) });
  after.clipLinks = structuredClone(before.clipLinks || []);
  shiftTracks(after, delta);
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
  for (const kind of ["music", "subtitles"] as const) {
    if ((p[kind]?.length || 0) !== (base[kind]?.length || 0) || !take[kind]?.length) continue;
    const copies = take[kind]!.map((item) => ({
      ...structuredClone(item),
      id: uid(),
      start: item.start + offset,
    }));
    Object.assign(p, { [kind]: [...(p[kind] || []), ...copies] });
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
