import { invoke } from "@tauri-apps/api/core";
import type React from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { followers, retainTracks } from "../clipLinks";
import {
  moveSelectedEffects,
  type EffectSelection,
} from "../effectSelection";
import { t } from "../i18n";
import { trimPreviewTime } from "../linkedContent";
import {
  clipRanges,
  isContentTrack,
  uid,
  videoDuration,
  type Project,
} from "../model";
import type { PlaybackClock } from "../playbackClock";
import { cloneProject } from "../projectClone";
import { resolveSource, trimTimelineSegment } from "../projectSources";
import type { EffectKind } from "../TimelineEffectTracks";
import { moveVideoSelection } from "../timelineGaps";
import { dragTargets, effectEdges, snapEdges } from "../timelineSnap";

export interface UseTimelineGesturesOptions {
  native: boolean;
  pps: number;
  snap: boolean;
  projectRef: MutableRefObject<Project | null>;
  timeRef: MutableRefObject<number>;
  dirtyRef: MutableRefObject<boolean>;
  timelineRef: MutableRefObject<HTMLDivElement | null>;
  effectDragClick: MutableRefObject<boolean>;
  toMain?: (id:string,copy:boolean,at:number)=>void;
  playbackClock: PlaybackClock;
  selectionDomain: "clips" | "effects" | "mixed";
  selectedClipIds: string[];
  selectedEffects: EffectSelection[];
  beginDragTransaction: () => () => void;
  pause: () => void;
  seek: (time: number) => void;
  report: (error: unknown) => void;
  setProject: Dispatch<SetStateAction<Project | null>>;
  setHistory: Dispatch<SetStateAction<Project[]>>;
  setFuture: Dispatch<SetStateAction<Project[]>>;
  setDirty: Dispatch<SetStateAction<boolean>>;
  setSelected: (id: string) => void;
  setPrimarySelected: Dispatch<SetStateAction<string>>;
  setSelectedClips: Dispatch<SetStateAction<string[]>>;
  setSelectedEffects: Dispatch<SetStateAction<EffectSelection[]>>;
  setSelectionDomain: Dispatch<SetStateAction<"clips" | "effects" | "mixed">>;
  setPreviewMode: Dispatch<SetStateAction<"timeline" | "live">>;
  setSnapGuide: Dispatch<SetStateAction<number | null>>;
  setEffectGesture: Dispatch<
    SetStateAction<{
      items: EffectSelection[];
      edge: "move" | "start" | "end";
    } | null>
  >;
  setTrimFeedback: Dispatch<
    SetStateAction<{
      id: string;
      edge: string;
      start: number;
      end: number;
    } | null>
  >;
  setToast: Dispatch<SetStateAction<string>>;
}

export function useTimelineGestures({
  native,
  pps,
  snap,
  projectRef,
  timeRef,
  dirtyRef,
  timelineRef,
  effectDragClick,toMain,
  playbackClock,
  selectionDomain,
  selectedClipIds,
  selectedEffects,
  beginDragTransaction,
  pause,
  seek,
  report,
  setProject,
  setHistory,
  setFuture,
  setDirty,
  setSelected,
  setPrimarySelected,
  setSelectedClips,
  setSelectedEffects,
  setSelectionDomain,
  setPreviewMode,
  setSnapGuide,
  setEffectGesture,
  setTrimFeedback,
  setToast,
}: UseTimelineGesturesOptions) {
  function beginEffectDrag(
    e: React.PointerEvent,
    kind: EffectKind,
    id: string,
    edge: "move" | "start" | "end" = "move",
  ) {
    if (!projectRef.current || e.button !== 0) return;
    e.stopPropagation();
    effectDragClick.current = false;
    if (edge === "move" && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.preventDefault();
    pause();
    const original = cloneProject(projectRef.current);
    const baseline = cloneProject(projectRef.current);
    const selectedGroup =
      edge === "move" &&
      selectedEffects.some((value) => value.kind === kind && value.id === id)
        ? selectedEffects
        : [{ kind, id }];
    const copyBase = cloneProject(projectRef.current);
    let copyId = id;
    const copyGroup: EffectSelection[] =
      edge !== "move"
        ? []
        : selectedGroup.flatMap((value) => {
            const list = (
              copyBase as unknown as Record<string, { id: string }[] | undefined>
            )[value.kind];
            const source = list?.find((x) => x.id === value.id);
            if (!list || !source) return [];
            const copy = { ...structuredClone(source), id: uid() };
            list.push(copy);
            if (value.kind === kind && value.id === id) copyId = copy.id;
            return [{ kind: value.kind, id: copy.id }];
          });
    let duplicate = edge === "move" && e.altKey;
    let group: EffectSelection[] = duplicate ? copyGroup : selectedGroup;
    const item = baseline[kind]?.find((x) => x.id === id);
    if (!item) return;
    const bounds = e.currentTarget
      .closest(".effect-track")
      ?.getBoundingClientRect();
    if (!bounds) return;
    const finishDrag = beginDragTransaction();
    const startX = e.clientX;
    let changed = false;
    const head = playbackClock.getSnapshot();
    const mixedIds =
      edge === "move" &&
      selectionDomain === "mixed" &&
      selectedGroup === selectedEffects
        ? selectedClipIds
        : [];
    const mixedRanges = clipRanges(baseline.segments).filter((r) =>
      mixedIds.includes(r.segment.id),
    );
    const moving = followers(baseline, mixedIds, selectedGroup);
    const targets = snap
      ? dragTargets(baseline, head, pps, moving, mixedIds)
      : undefined;
    const copyTargets = snap ? dragTargets(baseline, head, pps) : undefined;
    const offsets = effectEdges(baseline, selectedGroup).map(
      (value) => value - item.start,
    );
    const mixedOffsets = [
      ...effectEdges(baseline, moving),
      ...mixedRanges.flatMap((r) => [r.start, r.end]),
    ].map((value) => value - item.start);

    let pendingMove: PointerEvent | null = null;
    let moveFrame = 0;
    const applyMove = (event: PointerEvent) => {
      const copying = edge === "move" && event.altKey;
      const modeChanged = copying !== duplicate;
      duplicate = copying;
      group = copying ? copyGroup : selectedGroup;
      const delta = (event.clientX - startX) / pps;
      const next = cloneProject(copying ? copyBase : baseline);
      const target = next[kind]?.find((x) => x.id === (copying ? copyId : id));
      if (!target) return;
      if (!changed && Math.abs(event.clientX - startX) <= 2 && !modeChanged) {
        return;
      }
      const mixed = !copying && mixedRanges.length > 0;
      if (!changed || modeChanged) {
        setSelectionDomain(mixed ? "mixed" : "effects");
        setSelectedClips(mixed ? mixedIds : []);
        setPrimarySelected(mixed ? mixedIds[0] : "");
        setSelectedEffects(group);
        setPreviewMode("timeline");
        setEffectGesture({ items: group, edge });
      }
      changed = true;
      if (edge === "move") {
        const snapped = snapEdges(
          item.start + delta,
          mixed ? mixedOffsets : offsets,
          copying ? copyTargets : targets,
        );
        let actual: number;
        if (mixed) {
          const dx = Math.max(snapped.value, -Math.min(...mixedOffsets)) - item.start;
          moveVideoSelection(next, mixedIds, mixedRanges[0].start + dx, group);
          actual = target.start - item.start;
        } else {
          actual = moveSelectedEffects(
            next,
            group,
            snapped.value - item.start,
            videoDuration(baseline),
          );
        }
        setSnapGuide(
          Math.abs(actual - (snapped.value - item.start)) < 1e-6
            ? snapped.guide
            : null,
        );
      } else if (edge === "start") {
        const snapped = snapEdges(item.start + delta, [0], targets);
        const end = item.start + item.duration;
        const earliest =
          kind === "music" && "sourceStart" in item
            ? Math.max(0, item.start - item.sourceStart)
            : "mediaSourceId" in item && item.mediaSourceId && !item.mediaFrozen ? Math.max(0,item.start-(item.mediaSourceStart||0)/(item.mediaRate||1)) : 0;
        target.start = Math.max(earliest, Math.min(end - 0.05, snapped.value));
        target.duration = end - target.start;
        if ("mediaSourceId" in item && item.mediaSourceId && !item.mediaFrozen && "mediaSourceId" in target)
          target.mediaSourceStart=Math.max(0,(item.mediaSourceStart||0)+(target.start-item.start)*(item.mediaRate||1));
        if (kind === "music" && "sourceStart" in target && "sourceStart" in item) {
          target.sourceStart = item.sourceStart + target.start - item.start;
        }
        setSnapGuide(
          Math.abs(target.start - snapped.value) < 1e-8 ? snapped.guide : null,
        );
      } else {
        const snapped = snapEdges(item.start + item.duration + delta, [0], targets);
        target.duration = Math.max(
          0.05,
          Math.min(
            isContentTrack(kind)
              ? kind === "music" && "sourceDuration" in item && "sourceStart" in item
                ? item.sourceDuration - item.sourceStart
                : "mediaSourceId" in item && item.mediaSourceId && !item.mediaFrozen ? ((baseline.sources?.find(s=>s.id===item.mediaSourceId)?.duration||0)-(item.mediaSourceStart||0))/(item.mediaRate||1) : Infinity
              : videoDuration(baseline) - item.start,
            snapped.value - item.start,
          ),
        );
        setSnapGuide(
          Math.abs(target.start + target.duration - snapped.value) < 1e-8
            ? snapped.guide
            : null,
        );
      }
      projectRef.current = next;
      setProject(next);
    };

    const move = (event: PointerEvent) => {
      pendingMove = event;
      if (!moveFrame) {
        moveFrame = requestAnimationFrame(() => {
          moveFrame = 0;
          if (pendingMove) applyMove(pendingMove);
          pendingMove = null;
        });
      }
    };

    const up = (event: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      if (moveFrame) {
        cancelAnimationFrame(moveFrame);
        moveFrame = 0;
      }
      if (event.type === "pointerup" && (changed || pendingMove)) {
        applyMove(event as PointerEvent);
      }
      pendingMove = null;
      finishDrag();
      setSnapGuide(null);
      setEffectGesture(null);
      if (event.type === "pointercancel" || event.type === "blur") {
        projectRef.current = original;
        setProject(original);
        effectDragClick.current = changed;
        return;
      }
      const pointer=event as PointerEvent;
      if (toMain && kind==="stickers" && edge==="move" && selectedGroup.length===1 && !mixedIds.length &&
          document.elementFromPoint(pointer.clientX,pointer.clientY)?.closest(".video-track")) {
        const at=projectRef.current?.stickers?.find(s=>s.id===(duplicate?copyId:id))?.start??item.start;
        projectRef.current=original;setProject(original);setSelectedEffects(selectedGroup);
        effectDragClick.current=true;
        toMain(id,duplicate,at);
        return;
      }
      if (changed) {
        effectDragClick.current = true;
        if (duplicate) setToast(t("已复制 {count} 个片段", { count: group.length }));
        setHistory((h) => [...h.slice(-49), original]);
        setFuture([]);
        setDirty(true);
        dirtyRef.current = true;
      } else {
        projectRef.current = original;
        setProject(original);
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    window.addEventListener("blur", up, { once: true });
  }

  function beginTrim(e: React.PointerEvent, id: string, edge: "start" | "end") {
    if (!projectRef.current || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    pause();
    const baseline = cloneProject(projectRef.current);
    const segment = baseline.segments.find((s) => s.id === id);
    if (!segment) return;
    const track = e.currentTarget.closest(".video-track");
    if (!track) return;
    const finishDrag = beginDragTransaction();
    setSelected(id);
    setPreviewMode("timeline");
    setTrimFeedback({
      id,
      edge,
      start: segment.sourceStart,
      end: segment.sourceStart + segment.sourceDuration,
    });
    const startX = e.clientX;
    const startTime = timeRef.current;
    seek(trimPreviewTime(baseline, id, edge));
    const initialScroll = timelineRef.current?.scrollLeft || 0;
    let sourceStart = segment.sourceStart;
    let sourceEnd = sourceStart + segment.sourceDuration;
    let changed = false;

    const applyMove = (event: PointerEvent) => {
      const delta =
        ((event.clientX -
          startX +
          (timelineRef.current?.scrollLeft || 0) -
          initialScroll) /
          pps) *
        segment.playbackRate;
      if (!changed && Math.abs(event.clientX - startX) <= 2) return;
      changed = true;
      if (edge === "start") {
        sourceStart = Math.max(
          segment.freeze ? segment.sourceStart + segment.sourceDuration - 3600 : 0,
          Math.min(
            segment.sourceStart +
              segment.sourceDuration -
              Math.min(segment.sourceDuration, segment.playbackRate / baseline.fps),
            segment.sourceStart + delta,
          ),
        );
      } else {
        const maxEnd = segment.freeze
          ? segment.sourceStart + 3600
          : resolveSource(baseline, segment).duration;
        sourceEnd = Math.max(
          segment.sourceStart +
            Math.min(segment.sourceDuration, segment.playbackRate / baseline.fps),
          Math.min(
            maxEnd,
            segment.sourceStart + segment.sourceDuration + delta,
          ),
        );
      }
      const anchorEnd = edge === "start";
      const next = retainTracks(
        baseline,
        trimTimelineSegment(baseline, id, sourceStart, sourceEnd, anchorEnd),
      );
      const actual = next.segments.find((s) => s.id === id);
      if (actual) {
        // Frozen clips keep their sampled frame even when the left edge moves.
        sourceStart = segment.freeze && anchorEnd
          ? segment.sourceStart + segment.sourceDuration - actual.sourceDuration
          : actual.sourceStart;
        sourceEnd = sourceStart + actual.sourceDuration;
      }
      setTrimFeedback({ id, edge, start: sourceStart, end: sourceEnd });
      projectRef.current = next;
      setProject(next);
      seek(trimPreviewTime(next, id, edge));
    };

    let moveFrame = 0;
    let pendingMove: PointerEvent | null = null;
    const move = (event: PointerEvent) => {
      pendingMove = event;
      if (!moveFrame) {
        moveFrame = requestAnimationFrame(() => {
          moveFrame = 0;
          const latest = pendingMove;
          pendingMove = null;
          if (latest) applyMove(latest);
        });
      }
    };

    const up = async (event: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
      cancelAnimationFrame(moveFrame);
      moveFrame = 0;
      if (event.type === "pointerup" && pendingMove) {
        const latest = pendingMove;
        pendingMove = null;
        applyMove(latest);
      }
      pendingMove = null;
      setTrimFeedback(null);
      if (event.type !== "pointerup") {
        projectRef.current = baseline;
        setProject(baseline);
        seek(startTime);
        finishDrag();
        return;
      }
      if (!changed) {
        finishDrag();
        return;
      }
      try {
        if (native) {
          const updated = await invoke<Project>("edit_project", {
            project: baseline,
            action: {
              type: "trim",
              segmentId: id,
              sourceStart,
              sourceEnd,
              anchorEnd: edge === "start",
            },
          });
          retainTracks(baseline, updated);
          setProject(updated);
          projectRef.current = updated;
        }
        setHistory((h) => [...h.slice(-49), baseline]);
        setFuture([]);
        setSelected(id);
        setDirty(true);
        dirtyRef.current = true;
        seek(trimPreviewTime(projectRef.current!, id, edge));
      } catch (error) {
        setProject(baseline);
        projectRef.current = baseline;
        seek(startTime);
        report(error);
      } finally {
        finishDrag();
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    window.addEventListener("blur", up, { once: true });
  }

  return { beginEffectDrag, beginTrim };
}
