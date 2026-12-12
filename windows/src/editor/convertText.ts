import { totalDuration, type Project } from "../model";
import { stripSubtitleHighlight } from "../packaging/subtitleHighlight";
import { insertSubtitleAt } from "../subtitles";
import { recordingMarkerRows, timelineMarker } from "../timelineAssistModel";
import type { TextTab } from "./textObjects";

/** Mutate one editor draft. Return destination IDs in presentation order. */
export function convertText(p: Project, from: TextTab, ids: string[], keep: boolean, color?: string) {
  const selected = new Set(ids);
  if (from === "subtitles") {
    const cues = (p.subtitles ?? []).filter(s => selected.has(s.id)).sort((a,b) => a.start - b.start);
    const created = cues.map(s => {
      const marker = timelineMarker(p, s.start, { color, name: stripSubtitleHighlight(s.text) || undefined });
      p.markers.push(marker);
      return marker.id;
    });
    if (!keep && created.length) p.subtitles = (p.subtitles ?? []).filter(s => !selected.has(s.id));
    return created;
  }

  const names = new Map(p.markers.map(m => [m.id, m.name ?? ""]));
  const converted = new Set<string>();
  const groups: { time: number; lines: string[] }[] = [];
  for (const row of recordingMarkerRows(p)) {
    if (!selected.has(row.markerId)) continue;
    converted.add(row.markerId);
    const last = groups.at(-1);
    if (!last || row.outputTime - last.time >= 1e-6) groups.push({ time: row.outputTime, lines: [] });
    const name = names.get(row.markerId);
    if (name) groups.at(-1)!.lines.push(name);
  }
  const end = totalDuration(p);
  const existing = new Set(p.subtitles?.map(s => s.id));
  // Insert backwards so every new cue can stop at its next neighbour. A
  // coincident cue keeps its identity, formatting and text, even in move mode.
  const created = groups.reverse().map(({ time, lines }) => {
    const cue = insertSubtitleAt(p, time);
    if (!existing.has(cue.id) && end > time) cue.duration = Math.min(cue.duration, end - time);
    cue.text = [cue.text, ...lines].filter(Boolean).join("\n");
    return cue.id;
  });
  if (!keep && converted.size) p.markers = p.markers.filter(m => !converted.has(m.id));
  return [...new Set(created.reverse())];
}
