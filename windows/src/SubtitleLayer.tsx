import type { GraphicHit } from "./graphicPainter";
import { createPlaybackClock, type PlaybackClock, type PlaybackSample } from "./playbackClock";
import { ZoomTrack } from "./autoZoom";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { totalDuration, type Project } from "./model";
import { chapterBarOf, chapterBarRect, hasChapterBar } from "./chapterBar";
import { activeIndex } from "./activeIndex";
import { createOverlaySurface } from "./overlaySurface";
import { chapterLayers } from "./chapterLayers";
import { useStylePackRevision } from "./packaging/useStylePackRevision";
import { drawKeystrokeHud, hasKeystrokeHud, keystrokeHudOf, keystrokeTrackSpans, measureKeys, resolveKeystrokes } from "./keystrokeHud";
import {
  visualOverlaySpans,
  graphicPasses,
  drawVisualOverlays,
  hasVisualOverlays,
  mapOverlayPoint,
  unmapOverlayPoint,
  type CalloutOverlay,
} from "./visualOverlays";
import {
  activeSubtitles,
  lyricSpans, sampleTimeAt,
  drawSubtitles,
  evaluateLyricStream,
  loadSubtitleFonts,
  overlayFonts,
  fontStack,
  layoutSubtitle,
  subtitleStyle,
  type Subtitle,
} from "./subtitles";
import { t } from "./i18n";

/**
 * Subtitles over the composite, drawn by the same renderer as the export.
 * The selected subtitle can be dragged to move it and double-clicked to type.
 */
export default function SubtitleLayer({ project, time: pausedTime, clock, playing = false, width, height, selectedId, editingId, interactive, showActive = false, onSelect, onEdit, onChange, onChangeCallout, onSelectOverlay, onSelectChapterBar, onSelectKeystrokes, lockedSubtitles = false, lockedOverlays = false, hideBehindGraphics=false }: {
  project: Project;
  time: number;
  playing?: boolean;
  clock?: PlaybackClock;
  width: number;
  height: number;
  selectedId?: string;
  editingId?: string | null;
  interactive: boolean;
  showActive?: boolean;
  onSelect: (id: string) => void;
  onEdit: (id: string | null) => void;
  onChange: (id: string, patch: { text?: string; x?: number; y?: number }, commit: boolean) => void;
  hideBehindGraphics?: boolean;
  onSelectOverlay?: (id: string) => void;
  onSelectChapterBar?: () => void;
  onSelectKeystrokes?: () => void;
  lockedSubtitles?: boolean;
  lockedOverlays?: boolean;
  onChangeCallout?: (id: string, patch: Partial<Pick<CalloutOverlay, "x" | "y" | "targetX" | "targetY">>, commit: boolean) => void;
}) {
  const packRevision = useStylePackRevision();
  const samples = useMemo(() => {
    const total = totalDuration(project);
    const style = subtitleStyle(project);
    const items = (project.subtitles ?? []).filter((s) => s.text.trim() && s.duration > 0 && s.start < total);
    const visual = graphicPasses(project).map((pass) => ({
      ...pass,
      spans: visualOverlaySpans(pass.project, total),
    }));
    return {
      total,
      items,
      visual,
      activeCaptions: activeIndex(items),
      activeGraphics: activeIndex(visual.map((pass) => pass.project.overlays![0])),
      zooms: project.overlays?.some((o) => o.kind === "callout" && o.attachToScreen)
        ? new ZoomTrack(project)
        : undefined,
      events: project.keystrokeHud?.enabled ? resolveKeystrokes(project) : undefined,
      keys: keystrokeTrackSpans(project, total),
      lyrics: style.mode === "lyric" ? lyricSpans(items, style, total, project.fps) : [],
      chapters: hasChapterBar(project),
      hud: hasKeystrokeHud(project),
      overlays: hasVisualOverlays(project),
    };
  }, [project, packRevision]);
  const animated =
    playing && (!!project.subtitles?.length || samples.chapters || samples.hud || samples.overlays);
  const paint = useRef<(time: number) => void>(() => {});
  const remoteTime = useRef<number | null>(null);
  const duration = samples.total;
  const fps = Math.max(1, Math.round(project.fps));
  const lastFrame = Math.max(0, Math.round(duration * fps) - 1) / fps;
  // React owns the paused handles. Moving pixels subscribe directly below.
  const time = Math.min(lastFrame, pausedTime);
  const passTimes = samples.visual.map((pass) => sampleTimeAt(pass.spans, time));
  const selectedPass = samples.visual.findIndex((pass) =>
    pass.project.overlays?.some((o) => o.id === selectedId),
  );
  const visualTime = passTimes[selectedPass] ?? time;
  const lyricTime = sampleTimeAt(samples.lyrics, time);
  const keyTime = sampleTimeAt(samples.keys, time);
  const stillCanvas = useRef<HTMLCanvasElement>(null);
  const playbackCanvas = useRef<HTMLCanvasElement>(null);

  const groupHits = useRef<GraphicHit[][]>([]);
  const [fontsReady, setFontsReady] = useState(0);
  const subtitles = (project.subtitles || []) as Subtitle[];
  const visible = activeSubtitles(subtitles, time);
  useLayoutEffect(() => {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) return;
    const bump = () => setFontsReady((value) => value + 1);
    fonts.addEventListener?.("loadingdone", bump);
    window.addEventListener("dogsc-sticker-ready", bump);
    return () => {
      fonts.removeEventListener?.("loadingdone", bump);
      window.removeEventListener("dogsc-sticker-ready", bump);
    };
  }, []);
  // Canvas text does not trigger font loading; load the used fonts, then redraw.
  const fontKey = useMemo(() => JSON.stringify(overlayFonts(project)), [project, packRevision]);
  useEffect(() => {
    let active = true;
    void loadSubtitleFonts(project).then(() => {
      if (active) setFontsReady((value) => value + 1);
    });
    return () => {
      active = false;
    };
  }, [fontKey]);
  const surface = useMemo(createOverlaySurface, []);
  // Match the GPU subtitle track's reference size, including line breaks.
  const layoutHeight = 1080;
  const layoutWidth = Math.max(2, Math.round((layoutHeight * width) / Math.max(1, height) / 2) * 2);
  const scaleX = width / layoutWidth,
    scaleY = height / layoutHeight;
  const measure = useMemo(() => {
    const scratch = document.createElement("canvas");
    scratch.width = scratch.height = 1;
    return scratch.getContext("2d");
  }, []);
  const target =
    subtitles.find((item) => item.id === selectedId) ??
    (showActive && visible.length === 1 ? visible[0] : undefined);
  const selected =
    !playing &&
    interactive &&
    !lockedSubtitles &&
    target &&
    time >= target.start &&
    time < target.start + target.duration
      ? target
      : undefined;
  const editing = selected && editingId === selected.id ? selected : undefined;
  const { chapters: showChapters, hud: showKeystrokes, overlays: showOverlays } = samples;
  // Only the linear chapter bar and standard subtitle timing need absolute time.
  // Hold the already-painted bitmap between graphic and shortcut samples.
  const chapterTime = showChapters ? time : 0;
  const chapterPlan = useMemo(
    () => (showChapters && layoutWidth > 0 ? chapterLayers(project, layoutWidth, layoutHeight) : null),
    // A plan owns its raster cache. Replacing only the revision would reuse
    // fallback glyphs or an unloaded sticker on the first paused frame.
    [showChapters, project, layoutWidth, layoutHeight, fontsReady, packRevision],
  );
  const paintedChapters = useRef<{ plan: ReturnType<typeof chapterLayers>; revision: number } | null>(null);
  // Editing unrelated objects should not rasterize the rail again. A completed
  // font or sticker load does change its pixels even when settings are unchanged.
  useLayoutEffect(() => {
    const cached = paintedChapters.current;
    if (!chapterPlan) paintedChapters.current = null;
    else if (cached?.plan.signature !== chapterPlan.signature || cached.revision !== fontsReady)
      paintedChapters.current = { plan: chapterPlan, revision: fontsReady };
  }, [chapterPlan, fontsReady]);
  const shortcutTime = showKeystrokes ? keyTime : 0;
  const hasAnyCanvasOverlay = subtitles.length > 0 || showChapters || showKeystrokes || showOverlays;
  // A hidden canvas never submits a frame to the window compositor. Once the
  // first paused scene is idle, present that same still on the playback path
  // for a few refreshes. An edit, seek or play immediately takes precedence.
  const warmed = useRef(0);
  const [warm, setWarm] = useState<{ scene: typeof samples; time: number; width: number } | null>(null);
  const warming = !playing && warm?.scene === samples && warm.time === time && warm.width === layoutWidth;
  const accelerated = playing || warming;
  const canvas = accelerated ? playbackCanvas : stillCanvas;
  useEffect(() => {
    if (warm && !warming) setWarm(null);
  }, [warm, warming]);
  useEffect(() => {
    if (!hasAnyCanvasOverlay || width <= 0 || height <= 0) return;
    if (playing) {
      warmed.current = layoutWidth;
      return;
    }
    if (warmed.current === layoutWidth) return;
    const timer = window.setTimeout(() => setWarm({ scene: samples, time, width: layoutWidth }), 250);
    return () => window.clearTimeout(timer);
  }, [playing, hasAnyCanvasOverlay, samples, time, layoutWidth, width, height]);
  useLayoutEffect(() => {
    if (!warming) return;
    let count = 0,
      id = 0;
    const present = () => {
      if (playbackCanvas.current) surface.prime(playbackCanvas.current, chapterTime);
      if (++count < 12) id = requestAnimationFrame(present);
      else {
        warmed.current = layoutWidth;
        setWarm(null);
      }
    };
    id = requestAnimationFrame(present);
    return () => cancelAnimationFrame(id);
  }, [warming, layoutWidth, surface, chapterTime]);
  const [hits, setHits] = useState<GraphicHit[]>([]);
  const hitEnabled = !!onSelectOverlay && !playing && !lockedOverlays;
  const activeCallout = useMemo(() => {
    if (!onChangeCallout || lockedOverlays) return null;
    const list = (project.overlays || []).filter(
      (o): o is CalloutOverlay => o.kind === "callout" && time >= o.start && time < o.start + o.duration,
    );
    return list.find((o) => o.id === selectedId) ?? (interactive && !hitEnabled ? (list[0] ?? null) : null);
  }, [project.overlays, time, selectedId, interactive, onChangeCallout, hitEnabled, lockedOverlays]);

  useLayoutEffect(() => {
    const draw = (at: number) => {
      const element = canvas.current;
      if (!element || width <= 0 || height <= 0) return;
      const t = Math.min(lastFrame, at);
      const lyric = project.subtitleStyle?.mode === "lyric";
      const captionTime = lyric ? sampleTimeAt(samples.lyrics, t) : t;
      const indices = lyric ? [] : samples.activeCaptions(t);
      const keySample = sampleTimeAt(samples.keys, t, -1);
      const active = samples
        .activeGraphics(t)
        .filter((i) => !hideBehindGraphics || !samples.visual[i].beforeStickerId || hitEnabled)
        .map((i) => ({ i, at: sampleTimeAt(samples.visual[i].spans, t, -1) }))
        .filter((v) => v.at >= 0);
      // Both windows use identical stacking groups. Keep the hit regions with
      // their raster so resuming or pausing does not rebuild held artwork.
      const groupSize = Math.max(1, Math.ceil(active.length / 8));
      const measureHits = (!!clock || !!onSelectOverlay) && !lockedOverlays;
      const graphics: [string, (ctx: CanvasRenderingContext2D) => void][] = [];
      for (let start = 0; start < active.length; start += groupSize) {
        const group = active.slice(start, start + groupSize);
        const slot = graphics.length;
        const key = JSON.stringify([hideBehindGraphics, measureHits, group]);
        graphics.push([
          key,
          (ctx) => {
            const regions: GraphicHit[] = [];
            for (const { i: index, at } of group) {
              const pass = samples.visual[index];
              const destination = hideBehindGraphics && pass.beforeStickerId ? measure : ctx;
              if (destination)
                drawVisualOverlays(
                  destination,
                  pass.project,
                  at,
                  layoutWidth,
                  layoutHeight,
                  samples.zooms,
                  measureHits ? regions : undefined,
                );
            }
            groupHits.current[slot] = regions;
          },
        ]);
      }
      surface.draw(
        element,
        layoutWidth,
        layoutHeight,
        samples,
        fontsReady,
        paintedChapters.current?.plan ?? null,
        t,
        accelerated,
        {
          graphics,
          keys:
            showKeystrokes && keySample >= 0
              ? [
                  keySample,
                  (ctx) => {
                    drawKeystrokeHud(ctx, project, keySample, layoutWidth, layoutHeight, samples.events);
                  },
                ]
              : null,
          captions:
            subtitles.length && (indices.length || lyric)
              ? [
                  JSON.stringify([lyric ? captionTime : indices, editing?.id]),
                  (ctx) =>
                    drawSubtitles(
                      ctx,
                      lyric ? project : { ...project, subtitles: indices.map((i) => samples.items[i]) },
                      captionTime,
                      layoutWidth,
                      layoutHeight,
                      editing?.id,
                    ),
                ]
              : null,
        },
      );
      groupHits.current.length = graphics.length;
      if (hitEnabled) {
        const next = groupHits.current.flat();
        setHits((old) => (old.length === next.length && old.every((v, i) => v === next[i]) ? old : next));
      }
    };
    paint.current = draw;
    draw(playing ? (clock?.getSnapshot() ?? remoteTime.current ?? pausedTime) : pausedTime);
  }, [
    canvas,
    accelerated,
    playing,
    clock,
    pausedTime,
    surface,
    samples,
    hideBehindGraphics,
    hitEnabled,
    project,
    width,
    height,
    layoutWidth,
    editing?.id,
    fontsReady,
    chapterPlan,
    lockedOverlays,
    lastFrame,
  ]);

  useLayoutEffect(() => {
    if (!animated) {
      remoteTime.current = null;
      return;
    }
    // Paint synchronously inside the same refresh callback that positions
    // the playhead. No React commit, layout measurement or second RAF per tick.
    const display = clock ?? createPlaybackClock();
    const sync = () => {
      const at = display.getSnapshot();
      if (!clock) remoteTime.current = at;
      paint.current(at);
    };
    const unsubscribe = display.subscribe(sync);
    if (clock) return unsubscribe;
    let active = true,
      source = -1,
      session = 0;
    const off = listen<PlaybackSample>("gpu-preview-time", ({ payload }) => {
      if (!active || payload.session < source) return;
      if (source !== payload.session) {
        source = payload.session;
        const from = payload.anchor?.time ?? payload.time;
        const same = from === display.getSnapshot();
        session = display.start(from, duration);
        if (same) sync();
      }
      display.update({ ...payload, session });
    });
    return () => {
      active = false;
      unsubscribe();
      display.stop();
      void off.then((stop) => stop());
    };
  }, [animated, clock, duration]);
  // The selected subtitle's box, for dragging and editing.
  const trackStyle = subtitleStyle(project);
  const lyricState =
    !playing && trackStyle.mode === "lyric"
      ? evaluateLyricStream(subtitles, trackStyle, lyricTime, layoutWidth, layoutHeight)
      : null;
  let box: { left: number; top: number; width: number; height: number } | null = null;
  const style = selected ? subtitleStyle(project, selected) : null;
  if (selected && style && measure) {
    const bounds =
      trackStyle.mode === "lyric" && lyricState
        ? lyricState.box
        : layoutSubtitle(measure, selected.text || " ", style, layoutWidth, layoutHeight).box;
    box = {left:bounds.left*scaleX, top:bounds.top*scaleY, width:bounds.width*scaleX, height:bounds.height*scaleY};
  }
  const drag = useRef<{ pointer: number; x: number; y: number; width: number; height: number; startX: number; startY: number; moved: boolean } | null>(null);
  const finish = (pointer: number) => {
    const current = drag.current;
    if (!current || current.pointer !== pointer) return;
    drag.current = null;
    if (current.moved && selected) onChange(selected.id, {}, true);
  };
  const beginCalloutDrag = (
    part: "bubble" | "target",
    event: React.PointerEvent<HTMLButtonElement>,
    callout = activeCallout,
  ) => {
    if (!callout || !onChangeCallout || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const host = canvas.current?.getBoundingClientRect();
    if (!host || host.width <= 0 || host.height <= 0) return;
    onSelectOverlay?.(callout.id);
    const passIndex=samples.visual.findIndex(pass=>pass.project.overlays?.includes(callout));
    const dragTime=passTimes[passIndex] ?? visualTime;
    const [ox,oy] = mapOverlayPoint(project,dragTime,layoutWidth,layoutHeight,
      part==="bubble"?callout.x:callout.targetX,part==="bubble"?callout.y:callout.targetY,callout.attachToScreen,samples.zooms,callout.followPlane);
    let moved=false;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== event.pointerId) return;
      const dx=ev.clientX-event.clientX,dy=ev.clientY-event.clientY;
      if (!moved && Math.hypot(dx,dy)<2) return;
      moved=true;
      const px = ox + dx / host.width * layoutWidth;
      const py = oy + dy / host.height * layoutHeight;
      const [nx, ny] = unmapOverlayPoint(
        project,
        dragTime,
        layoutWidth,
        layoutHeight,
        px,
        py,
        callout.attachToScreen,callout.followPlane,
      );
      const cx = Number(Math.max(0, Math.min(1, nx)).toFixed(6));
      const cy = Number(Math.max(0, Math.min(1, ny)).toFixed(6));
      if (part === "bubble") onChangeCallout(callout.id, { x: cx, y: cy }, false);
      else onChangeCallout(callout.id, { targetX: cx, targetY: cy }, false);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (moved) onChangeCallout(callout.id, {}, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const calloutHandles = useMemo(() => {
    if (!activeCallout) return null;
    const [bx, by] = mapOverlayPoint(
      project,
      visualTime,
      layoutWidth,
      layoutHeight,
      activeCallout.x,
      activeCallout.y,
      activeCallout.attachToScreen, samples.zooms,activeCallout.followPlane,
    );
    const [tx, ty] = mapOverlayPoint(
      project,
      visualTime,
      layoutWidth,
      layoutHeight,
      activeCallout.targetX,
      activeCallout.targetY,
      activeCallout.attachToScreen, samples.zooms,activeCallout.followPlane,
    );
    return {
      bx: bx * scaleX,
      by: by * scaleY,
      tx: tx * scaleX,
      ty: ty * scaleY,
    };
  }, [activeCallout, project, visualTime, layoutWidth, layoutHeight, scaleX, scaleY]);

  // Unselected visible subtitle hit boxes so clicking any caption directly selects & edits it without hitting the background video!
  const subtitleHits = useMemo(() => {
    if (!interactive || lockedSubtitles || playing || !measure || !visible.length) return [];
    if (trackStyle.mode === "lyric" && lyricState) {
      const activeSub = lyricState.ordered[lyricState.activeIndex];
      if (!activeSub || activeSub.id === selected?.id) return [];
      const b = lyricState.box;
      return [{ id: activeSub.id, text: activeSub.text, left: b.left * scaleX, top: b.top * scaleY, width: b.width * scaleX, height: b.height * scaleY }];
    }
    return visible
      .filter((item) => item.id !== selected?.id)
      .map((item) => {
        const s = subtitleStyle(project, item);
        const b = layoutSubtitle(measure, item.text || " ", s, layoutWidth, layoutHeight).box;
        return { id: item.id, text: item.text, left: b.left * scaleX, top: b.top * scaleY, width: b.width * scaleX, height: b.height * scaleY };
      });
  }, [interactive, lockedSubtitles, playing, measure, visible, selected?.id, trackStyle.mode, lyricState, project, layoutWidth, layoutHeight, scaleX, scaleY]);

  const chapterHit = useMemo(() => {
    if (!showChapters || playing || !onSelectChapterBar) return null;
    const b = chapterBarRect(chapterBarOf(project), layoutWidth, layoutHeight);
    return { left: b.left * scaleX, top: b.top * scaleY, width: b.width * scaleX, height: b.height * scaleY };
  }, [showChapters, playing, onSelectChapterBar, project, layoutWidth, layoutHeight, scaleX, scaleY]);

  const keystrokeHit = useMemo(() => {
    if (!showKeystrokes || playing || !onSelectKeystrokes || !measure || !samples.events?.length) return null;
    const settings = keystrokeHudOf(project);
    const hold = Math.max(0.3, Math.min(6, settings.holdDuration));
    const live = samples.events.some((ev) => ev.time <= shortcutTime && shortcutTime < ev.time + hold);
    if (!live) return null;
    const b = measureKeys(measure, settings, samples.events, layoutWidth, layoutHeight);
    return { left: b.left * scaleX, top: b.top * scaleY, width: b.width * scaleX, height: b.height * scaleY };
  }, [showKeystrokes, playing, onSelectKeystrokes, measure, samples.events, project, shortcutTime, layoutWidth, layoutHeight, scaleX, scaleY]);

  const surfaces = <>
    <canvas ref={stillCanvas} style={accelerated ? {display:"none"} : undefined} className={accelerated ? undefined : "subtitle-layer"} aria-hidden />
    <canvas ref={playbackCanvas} style={!accelerated ? {display:"none"} : undefined} className={accelerated ? "subtitle-layer" : undefined} aria-hidden />
  </>;
  if (!visible.length && !selected && !lyricState && !showChapters && !showKeystrokes && !showOverlays) return <>{surfaces}</>;
  return (
    <>
      {surfaces}
      {chapterHit && (
        <button
          type="button"
          className="graphic-hit is-ambient-hit"
          aria-label={t("点击编辑章节进度条与书签")}
          title={t("点击编辑章节进度条与书签")}
          style={{ left: chapterHit.left, top: chapterHit.top, width: chapterHit.width, height: chapterHit.height }}
          onPointerDown={(e) => { e.stopPropagation(); }}
          onClick={(e) => { e.stopPropagation(); onSelectChapterBar?.(); }}
        />
      )}
      {keystrokeHit && (
        <button
          type="button"
          className="graphic-hit is-ambient-hit"
          aria-label={t("点击编辑按键提示样式")}
          title={t("点击编辑按键提示样式")}
          style={{ left: keystrokeHit.left, top: keystrokeHit.top, width: keystrokeHit.width, height: keystrokeHit.height }}
          onPointerDown={(e) => { e.stopPropagation(); }}
          onClick={(e) => { e.stopPropagation(); onSelectKeystrokes?.(); }}
        />
      )}
      {hitEnabled && hits.map(({item,transform:m,width:w,height:h})=>(
        <button key={item.id} type="button" className="graphic-hit" data-overlay-id={item.id}
          aria-label={t("选择图文 {name}",{name:(item.kind === "titleCard" ? item.title : item.text) || t("标注")})}
          aria-pressed={item.id===selectedId}
          style={{width:w,height:h,transform:`matrix(${m.a*scaleX},${m.b*scaleY},${m.c*scaleX},${m.d*scaleY},${m.e*scaleX},${m.f*scaleY})`}}
          onPointerDown={e=>{
            if (item.kind === "callout") beginCalloutDrag("bubble", e, item);
            else if (e.button === 0) { e.stopPropagation(); e.preventDefault(); onSelectOverlay?.(item.id); }
          }}
          onClick={e=>{e.stopPropagation();if(!e.detail)onSelectOverlay?.(item.id);}}/>
      ))}
      {subtitleHits.map((sub) => (
        <button
          key={sub.id}
          type="button"
          className="graphic-hit is-subtitle-hit"
          aria-label={t("点击选中字幕，双击编辑")}
          title={t("点击选中字幕，双击编辑")}
          style={{ left: sub.left, top: sub.top, width: sub.width, height: sub.height }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            onSelect(sub.id);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onSelect(sub.id);
            onEdit(sub.id);
          }}
        />
      ))}
      {activeCallout && calloutHandles && (
        <div className="callout-drag-handles" aria-label={t("拖动标注位置")}>
          {(!hitEnabled || !hits.some(h=>h.item.id===activeCallout.id)) && <button
            type="button"
            className="callout-handle is-bubble"
            style={{ left: calloutHandles.bx, top: calloutHandles.by }}
            title={t("拖动标注气泡")}
            aria-label={t("拖动标注气泡")}
            onPointerDown={(e) => beginCalloutDrag("bubble", e)}
          />}
          {(activeCallout.variant === "arrow" || activeCallout.packMode === "pointer") && (
            <button
              type="button"
              className="callout-handle is-target"
              style={{ left: calloutHandles.tx, top: calloutHandles.ty }}
              title={t("拖动箭头指向点")}
              aria-label={t("拖动箭头指向点")}
              onPointerDown={(e) => beginCalloutDrag("target", e)}
            />
          )}
        </div>
      )}
      {style && box && <div aria-hidden className="subtitle-width-guide" style={{
        left:(style.x-style.maxWidth/2)*width, width:style.maxWidth*width,
        top:box.top-7, height:box.height+14,
      }}/>}
      {selected && style && box && (
        editing ? (
          <textarea className="subtitle-editor" autoFocus aria-label={t("字幕文字")} value={editing.text}
            placeholder={t("输入字幕")}
            style={(() => {
              // Same box as the renderer: its wrapped width (+4px so the browser does not
              // wrap a line the canvas kept), same font metrics, centred on the same point.
              const unit = height / 1080;
              const empty = !editing.text.trim();
              const boxWidth = empty ? Math.max(box.width, width * 0.3) : box.width + 4;
              const lineCount = editing.text.endsWith(String.fromCharCode(10)) ? 1 : 0;
              return {
                left: style.x * width - boxWidth / 2, top: box.top, width: boxWidth,
                height: box.height + lineCount * style.size * unit * style.lineHeight,
                font: `${style.weight} ${style.size * unit}px ${fontStack(style.font)}`,
                color: style.color, textAlign: style.align, lineHeight: style.lineHeight,
                letterSpacing: `${style.letterSpacing * unit}px`,
                padding: (style.background ? style.padding : 0) * unit,
                borderRadius: style.radius * unit,
                background: style.background ? `color-mix(in srgb, ${style.backgroundColor} ${Math.round(style.backgroundOpacity * 100)}%, transparent)` : "transparent",
                WebkitTextStroke: style.strokeWidth > 0 ? `${style.strokeWidth * unit}px ${style.strokeColor}` : undefined,
                paintOrder: "stroke fill",
              } as React.CSSProperties;
            })()}
            onPointerDown={event => event.stopPropagation()}
            onChange={event => onChange(editing.id, { text: event.target.value }, false)}
            onBlur={() => { onChange(editing.id, {}, true); onEdit(null); }}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) { event.preventDefault(); event.currentTarget.blur(); }
            }} />
        ) : (
          <div className="subtitle-handle" role="button" tabIndex={0} aria-label={t("字幕：拖动移动，双击编辑")}
            title={t("拖动移动，双击编辑文字")}
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            onPointerDown={event => {
              const bounds = canvas.current?.getBoundingClientRect();
              if (event.button !== 0 || drag.current || !bounds?.width || !bounds.height) return;
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { pointer:event.pointerId, x:event.clientX, y:event.clientY, width:bounds.width, height:bounds.height, startX:style.x, startY:style.y, moved:false };
              onSelect(selected.id);
            }}
            onPointerMove={event => {
              const g = drag.current;
              if (!g || g.pointer !== event.pointerId) return;
              const dx = event.clientX - g.x, dy = event.clientY - g.y;
              if (!g.moved && Math.hypot(dx, dy) < 3) return;
              g.moved = true;
              onChange(selected.id, {
                x: Math.max(0, Math.min(1, g.startX + dx / g.width)),
                y: Math.max(0, Math.min(1, g.startY + dy / g.height)),
              }, false);
            }}
            onPointerUp={event => finish(event.pointerId)}
            onPointerCancel={event => finish(event.pointerId)}
            onLostPointerCapture={event => finish(event.pointerId)}
            onDoubleClick={event => { event.stopPropagation(); onEdit(selected.id); }}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); onEdit(selected.id); } }} />
        )
      )}
    </>
  );
}
