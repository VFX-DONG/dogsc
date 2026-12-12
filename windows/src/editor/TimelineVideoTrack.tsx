import type React from "react";
import { FileVideo, Link2 } from "lucide-react";
import { t } from "../i18n";
import { clipRanges, timecode, type Project } from "../model";
import { resolveSource } from "../projectSources";
import {
  filmSamples,
  segmentDensity,
  visibleFilm,
} from "../timelineGeometry";
import { TIMELINE_LAYOUT } from "../TimelineEffectTracks";
import { TimelineVideoTransitions } from "../VideoTransitionControls";

export interface TimelineVideoTrackProps {
  project: Project | null;
  locked?: boolean;
  duration: number;
  pps: number;
  trackMode: "frames" | "wave";
  emptyRanges: { id: string; start: number; end: number }[];
  selectedGapId: string | null;
  selectedClipIds: string[];
  selectedTransition: string;
  mediaPreviews: Record<string, { thumbnails: string[]; waveform: number[] }>;
  timelineScrollLeft: number;
  timelineViewport: number;
  effectTracksHeight: number;
  clipReorderDrag: { ids: string[]; shifts: Record<string, number> } | null;
  trimFeedback: {
    id: string;
    edge: string;
    start: number;
    end: number;
  } | null;
  libraryDropTime: number | null;
  fileDropHint: { time: number; label: string } | null;
  frameAt?: (id: string, time: number) => string | undefined;
  clipHandlers: (id: string) => {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerMove?: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerUp?: (e: React.PointerEvent<HTMLElement>) => void;
    onPointerCancel?: (e: React.PointerEvent<HTMLElement>) => void;
    onLostPointerCapture?: (e: React.PointerEvent<HTMLElement>) => void;
    onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  };
  consumeReorderClick: () => boolean;
  onSpecialMenu?:(event:React.MouseEvent,kind:"transition"|"gap",id:string)=>void;
  onSelectGap: (gapId: string, start: number) => void;
  onCloseGap: (gapId: string, start: number) => void;
  onSelectClip: (id: string, toggle: boolean, range: boolean) => void;
  onDoubleClickTimelineObject: (sourceId: string) => void;
  onClipContextMenu: (event: React.MouseEvent, clipId: string) => void;
  onTrimKey: (id: string, edge: "start" | "end", direction: number) => void;
  onBeginTrim: (e: React.PointerEvent, id: string, edge: "start" | "end") => void;
  onEditLive: (fn: (p: Project) => void, commit: boolean) => void;
  onSelectTransition: (id: string, at: number) => void;
}

export function TimelineVideoTrack({
  project,
  locked = false,
  duration,
  pps,
  trackMode,
  emptyRanges,
  selectedGapId,
  selectedClipIds,
  selectedTransition,
  mediaPreviews,
  timelineScrollLeft,
  timelineViewport,
  effectTracksHeight,
  clipReorderDrag,
  trimFeedback,
  libraryDropTime,
  fileDropHint,
  frameAt,
  clipHandlers,
  consumeReorderClick,
  onSpecialMenu, onSelectGap,
  onCloseGap,
  onSelectClip,
  onDoubleClickTimelineObject,
  onClipContextMenu,
  onTrimKey,
  onBeginTrim,
  onEditLive,
  onSelectTransition,
}: TimelineVideoTrackProps) {
  return (
    <div className={`video-track ${locked ? "is-locked" : ""}`} data-track-locked={locked || undefined}>
      {!clipReorderDrag &&
        emptyRanges.map((g) => (
          <button
            key={"gap-" + g.id}
            className="timeline-gap"
            aria-pressed={selectedGapId === g.id}
            style={{ left: g.start * pps, width: (g.end - g.start) * pps }}
            title={t("空隙 · 双击或按 Delete 闭合") + " " + timecode(g.end - g.start)}
            aria-label={t("空隙") + " " + timecode(g.end - g.start)}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={e=>{e.preventDefault();e.stopPropagation();onSpecialMenu?.(e,"gap",g.id)}}
            onClick={() => onSelectGap(g.id, g.start)}
            onDoubleClick={() => onCloseGap(g.id, g.start)}
          >
            {(g.end - g.start) * pps > 58 && timecode(g.end - g.start)}
          </button>
        ))}

      {clipRanges(project?.segments || []).map(({ segment: s, start: offset }) => {
        if (!project) return null;
        const source = resolveSource(project, s);
        const { thumbnails = [], waveform = [] } =
          mediaPreviews[source.sourcePath] || {};
        const shift = clipReorderDrag?.shifts[s.id] ?? 0;
        const handlers = clipHandlers(s.id);
        return (
          <button
            {...handlers}
            onPointerDown={(event) => {
              if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
                handlers.onPointerDown(event);
              }
            }}
            draggable={false}
            onClick={(event) => {
              if (consumeReorderClick()) return;
              onSelectClip(
                s.id,
                event.ctrlKey || event.metaKey,
                event.shiftKey,
              );
            }}
            key={s.id}
            data-timeline-clip={s.id}
            onDoubleClick={
              source.libraryKind === "timeline"
                ? (event) => {
                    if ((event.target as Element).closest(".trim-handle")) return;
                    event.stopPropagation();
                    onDoubleClickTimelineObject(source.id);
                  }
                : undefined
            }
            onContextMenu={(event) => onClipContextMenu(event, s.id)}
            aria-pressed={selectedClipIds.includes(s.id)}
            className={`segment ${segmentDensity((s.sourceDuration / s.playbackRate) * pps)} ${s.freeze ? "is-freeze" : ""} ${selectedClipIds.includes(s.id) ? "selected" : ""} ${clipReorderDrag?.ids.includes(s.id) ? "sliding" : ""} ${trimFeedback?.id === s.id ? "trimming" : ""}`}
            style={{
              width: (s.sourceDuration / s.playbackRate) * pps,
              left: offset * pps,
              transform: shift ? `translateX(${shift}px)` : undefined,
            }}
            title={
              clipReorderDrag
                ? undefined
                : s.freeze
                  ? `${t("定格帧")} · ${timecode(s.sourceDuration / s.playbackRate)}`
                  : `${source.name} · ${timecode(s.sourceDuration / s.playbackRate)}`
            }
            aria-label={
              s.freeze
                ? `${t("定格帧")} · ${timecode(s.sourceDuration / s.playbackRate)}`
                : `${source.name} · ${timecode(s.sourceDuration / s.playbackRate)}`
            }
          >
            {s.freeze && (
              <span className="clip-freeze-badge" aria-hidden>
                ❄ {t("定格")} {Number((s.sourceDuration / s.playbackRate).toFixed(1))}s
              </span>
            )}
            {project.clipLinks?.some((l) => l.clip === s.id) && (
              <Link2 className="clip-link-badge" aria-label={t("已关联")} />
            )}
            {project.objectColors?.[source.id] && (
              <span
                className="object-stripe"
                aria-hidden
                style={{ background: project.objectColors[source.id] }}
              />
            )}
            <span
              className="trim-handle start"
              role="slider"
              tabIndex={0}
              aria-label={t("裁切 {name} 入点", { name: source.name })}
              title={t("拖动裁切入点")}
              aria-valuemin={0}
              aria-valuemax={
                s.sourceStart +
                s.sourceDuration -
                Math.min(s.sourceDuration, s.playbackRate / project.fps)
              }
              aria-valuenow={s.sourceStart}
              onKeyDown={(event) => {
                if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
                  event.preventDefault();
                  event.stopPropagation();
                  onTrimKey(s.id, "start", event.key === "ArrowLeft" ? -1 : 1);
                }
              }}
              onPointerDown={(e) => onBeginTrim(e, s.id, "start")}
              onClick={(e) => e.stopPropagation()}
              draggable={false}
            />
            <span
              className="trim-handle end"
              role="slider"
              tabIndex={0}
              aria-label={t("裁切 {name} 出点", { name: source.name })}
              title={t("拖动裁切出点")}
              aria-valuemin={
                s.sourceStart +
                Math.min(s.sourceDuration, s.playbackRate / project.fps)
              }
              aria-valuemax={source.duration}
              aria-valuenow={s.sourceStart + s.sourceDuration}
              onKeyDown={(event) => {
                if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
                  event.preventDefault();
                  event.stopPropagation();
                  onTrimKey(s.id, "end", event.key === "ArrowLeft" ? -1 : 1);
                }
              }}
              onPointerDown={(e) => onBeginTrim(e, s.id, "end")}
              onClick={(e) => e.stopPropagation()}
              draggable={false}
            />
            <div className="segment-film">
              {(trackMode === "frames" && thumbnails.length) ||
              source.libraryKind === "timeline" ? (
                visibleFilm(
                  filmSamples(
                    s,
                    source.duration,
                    (s.sourceDuration / s.playbackRate) * pps,
                  ),
                  offset * pps + shift,
                  timelineScrollLeft,
                  timelineViewport,
                ).map((cell) => {
                  if (cell.kind === "gap") {
                    return (
                      <span
                        key={cell.key}
                        className="film-gap"
                        style={{
                          width: cell.width,
                          flex: `0 0 ${cell.width}px`,
                        }}
                        aria-hidden
                      />
                    );
                  }
                  const { width, sourceTime: rawSourceTime } = cell.sample;
                  const sourceTime = s.freeze ? s.sourceStart : rawSourceTime;
                  const src =
                    source.libraryKind === "timeline"
                      ? frameAt?.(source.id, sourceTime)
                      : thumbnails[
                          Math.min(
                            thumbnails.length - 1,
                            Math.floor(
                              (sourceTime / source.duration) * thumbnails.length,
                            ),
                          )
                        ];
                  const style = { width, flex: `0 0 ${width}px` };
                  return src ? (
                    <img
                      key={cell.key}
                      draggable={false}
                      style={style}
                      src={src}
                      alt={t("视频实际帧")}
                    />
                  ) : (
                    <span
                      key={cell.key}
                      className="film-gap"
                      style={style}
                      aria-hidden
                    />
                  );
                })
              ) : trackMode === "wave" && waveform.length ? (
                <svg
                  viewBox="0 0 300 40"
                  preserveAspectRatio="none"
                  aria-label={t("实际音频波形")}
                >
                  {waveform
                    .slice(
                      Math.floor(
                        (s.sourceStart / source.duration) * waveform.length,
                      ),
                      Math.max(
                        Math.floor(
                          (s.sourceStart / source.duration) * waveform.length,
                        ) + 1,
                        Math.ceil(
                          ((s.sourceStart + s.sourceDuration) / source.duration) *
                            waveform.length,
                        ),
                      ),
                    )
                    .map((v, i, a) => (
                      <line
                        key={i}
                        x1={(i / a.length) * 300}
                        x2={(i / a.length) * 300}
                        y1={20 - v * 18}
                        y2={20 + v * 18}
                      />
                    ))}
                </svg>
              ) : (
                <span className="segment-placeholder" aria-hidden="true">
                  <FileVideo size={18} />
                </span>
              )}
            </div>
          </button>
        );
      })}

      {project && (
        <TimelineVideoTransitions
          project={project}
          pps={pps}
          selected={selectedTransition}
          editLive={onEditLive}
          onMenu={(e,id)=>onSpecialMenu?.(e,"transition",id)}
          onSelect={onSelectTransition}
        />
      )}
      {trimFeedback && (
        <div
          className="trim-feedback"
          role="status"
          style={{
            left: Math.max(
              4,
              (clipRanges(project?.segments || []).find(
                (r) => r.segment.id === trimFeedback.id,
              )?.start || 0) * pps,
            ),
          }}
        >
          {trimFeedback.edge === "start" ? t("入点") : t("出点")}{" "}
          {timecode(
            trimFeedback.edge === "start" ? trimFeedback.start : trimFeedback.end,
          )}{" "}
          ·{" "}
          {t("时长 {duration}", {
            duration: timecode(trimFeedback.end - trimFeedback.start),
          })}
        </div>
      )}
      {libraryDropTime !== null && (
        <div
          className="clip-insertion library-insertion"
          style={{ left: libraryDropTime * pps }}
        >
          <span>{t("加入此处")}</span>
        </div>
      )}
      {fileDropHint && (
        <div
          className="clip-insertion file-drop-insertion"
          style={{
            left: fileDropHint.time * pps,
            height: TIMELINE_LAYOUT.videoTrackHeight + effectTracksHeight - 4,
            bottom: "auto",
          }}
        >
          <span>{fileDropHint.label}</span>
        </div>
      )}
      {!project?.segments.length && !emptyRanges.length && (
        <span className="empty-track">
          {duration > 0
            ? t("空视频轨道 · 此时间段显示项目背景")
            : t(
                "空轨道 · 正在实时监看，录制完成或从素材库加入视频后开始剪辑",
              )}
        </span>
      )}
    </div>
  );
}
