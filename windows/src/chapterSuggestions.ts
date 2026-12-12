import { uid, type Project } from "./model";
import { recordingMarkerRows, timelineMarker } from "./timelineAssistModel";

export interface ChapterSuggestion {
  key: string;
  name: string;
  times: number[];
  reason: "first" | "heading" | "pause" | "interval";
}

const heading = /^(?:第[零〇一二三四五六七八九十百\d]+[章节步部分]|步骤\s*[\d一二三四五六七八九十]|接下来|最后|总结|首先|(?:chapter|step|part)\s+\d+\b|next\b|finally\b|summary\b)/iu;

function shortTitle(text:string) {
  const line=text.replace(/<[^>]*>/g,"").replace(/\s+/g," ").trim().split(/[。！？!?]/u)[0].trim();
  const chars=Array.from(line);
  return chars.length>32 ? chars.slice(0,31).join("")+"…" : line;
}

export function suggestChapters(project:Project):ChapterSuggestion[] {
  const blocked=recordingMarkerRows(project).map(row=>row.outputTime);
  const suggestions:ChapterSuggestion[]=[];
  const cues=[...(project.subtitles ?? [])].sort((a,b)=>a.start-b.start);
  let previousEnd=-Infinity;
  for(const cue of cues) {
    const name=shortTitle(cue.text);
    if(!name || !Number.isFinite(cue.start) || !(cue.duration>0)) continue;
    const gap=cue.start-previousEnd;
    previousEnd=Math.max(previousEnd,cue.start+cue.duration);
    const nearestBefore=blocked.reduce((best,time)=>time<=cue.start?Math.max(best,time):best,-Infinity);
    const reason=heading.test(name)?"heading":nearestBefore===-Infinity?"first":gap>=3?"pause":"interval";
    const spacing=reason==="heading"?5:reason==="pause"?12:60;
    if(cue.start-nearestBefore<spacing || blocked.some(t=>Math.abs(t-cue.start)<3)) continue;
    if (cue.start < 0) continue;
    const times=[cue.start];
    const key=JSON.stringify([cue.id,cue.start,name]);
    suggestions.push({key,name,times,reason});
    blocked.push(...times);
  }
  return suggestions;
}

/** Revalidate against the current project. A stale preview cannot move a
 * chapter to a different time, overwrite an existing name or add it twice. */
export function adoptChapters(project:Project,chosen:ReadonlyMap<string,string>,color:string) {
  const ids:string[]=[];
  for(const suggestion of suggestChapters(project)) {
    const name=chosen.get(suggestion.key)?.trim();
    if(!name)continue;
    const id=uid();
    project.markers.push(timelineMarker(project,suggestion.times[0],{id,name,color}));
    ids.push(id);
  }
  return ids;
}
