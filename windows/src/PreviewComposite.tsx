import { useEffect, useMemo, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { locate, type Project } from "./model";
import { resolveSource, segmentLayout, sourceProject } from "./projectSources";
import { createSceneEvaluator, canvasLayout } from "./scene";
import { CanvasLayers, FocusOverlay, SourceEffects, screenTransform } from "./SceneLayers";
import { cursorTiltDegrees, TILT_PROFILE } from "./cursorStyles";
import { resolveCanvasRatio } from "./canvasRatio";
import { withoutDisabledTracks } from "./trackLayout";
import SubtitleLayer from "./SubtitleLayer";

/**
 * A self-contained copy of the viewer's composite, used by the floating monitor
 * window. It follows a clock (time, playing) and drives its own muted video.
 * Layout and effects use the same functions as the editor viewer.
 */
export default function PreviewComposite({ project: stored, time, playing, width, height, mediaUrl }: {
  project: Project;
  time: number;
  playing: boolean;
  /** Box to fit into; the composite keeps the project ratio inside it. */
  width: number;
  height: number;
  /** The editor's current media URL (it may be a compatibility proxy). */
  mediaUrl?: string;
}) {
  const project = useMemo(() => withoutDisabledTracks(stored), [stored]);
  const video = useRef<HTMLVideoElement>(null);
  const evaluate = useMemo(() => createSceneEvaluator(project), [project]);
  const duration = project.segments.reduce((sum, s) => sum + s.sourceDuration / s.playbackRate, 0);
  const sceneTime = Math.min(time, Math.max(0, duration - 0.00001));
  const scene = evaluate(sceneTime);
  const loc = locate(project, sceneTime);
  const source = loc ? resolveSource(project, loc.segment) : null;
  const url = mediaUrl || (source ? convertFileSrc(source.sourcePath) : "");
  const ratio = resolveCanvasRatio(project.canvas, project.width, project.height);
  const canvasWidth = Math.min(width, height * ratio), canvasHeight = canvasWidth / ratio, previewScale = canvasHeight / 1080;
  const crop = project.canvas.crop || { x: 0, y: 0, width: 1, height: 1 };
  const background = project.canvas.background.startsWith("image:")
    ? `url("${convertFileSrc(project.canvas.background.slice(6))}") center / cover` : project.canvas.background;
  const blur = project.canvas.background.startsWith("image:")
    ? Math.max(0, Math.min(96, project.canvas.backgroundBlur || 0)) * Math.min(canvasWidth, canvasHeight) / 1080 : 0;
  const contentFactor = Math.min(
    (canvasWidth - 2 * project.canvas.padding * previewScale) / (project.width * crop.width),
    (canvasHeight - 2 * project.canvas.padding * previewScale) / (project.height * crop.height),
  ) * (project.canvas.scale || 1);
  const layout = canvasLayout(project, canvasWidth, canvasHeight);
  const contentWidth = layout?.width || 0, contentHeight = layout?.height || 0;
  const scale = scene?.scale || 1;
  const tilt = project.cursor?.tilt || 0;
  const cursorRotation = tilt && scene?.pointer
    ? cursorTiltDegrees(scene.pointer, evaluate(Math.max(0, sceneTime - TILT_PROFILE.window))?.pointer, evaluate(Math.max(0, sceneTime - 2 * TILT_PROFILE.window))?.pointer, tilt) : 0;
  const activeProject = loc ? sourceProject(project, loc.segment) : project;
  const activeSegment = project.segments.find(segment => segment.id === scene?.segmentId);
  const mediaLayout = activeSegment ? segmentLayout(project, activeSegment) : null;
  // Follow the clock: seek on drift, mirror play/pause and rate.
  useEffect(() => {
    const element = video.current;
    if (!element || !loc || element.readyState < 1) return;
    const target = loc.source;
    if (Math.abs(element.currentTime - target) > (playing ? 0.2 : 0.01)) element.currentTime = target;
    if (element.playbackRate !== loc.segment.playbackRate) element.playbackRate = loc.segment.playbackRate;
    if (playing && element.paused) void element.play().catch(() => {});
    if (!playing && !element.paused) element.pause();
  });
  return (
    <div className="canvas-fit" style={{ aspectRatio: ratio, width: canvasWidth, height: canvasHeight }}>
      <div className="video-canvas" style={{ background: blur > 0 ? undefined : background }}>
        {blur > 0 && <div className="canvas-background-media" aria-hidden="true"
          style={{ inset: -Math.ceil(blur * 3), background, filter: `blur(${blur.toFixed(2)}px)` }} />}
        <div className="video-clip" style={{
          borderRadius: `${(project.canvas.cornerRadius || 0) * previewScale}px`,
          boxShadow: [`0 0 0 ${(project.canvas.borderWidth || 0) * previewScale}px ${project.canvas.borderColor || "#fff"}`,
            ...(project.canvas.shadow ? [`0 ${8 * previewScale}px ${(project.canvas.shadow * 2 / 3) * previewScale}px ${(project.canvas.borderWidth || 0) * previewScale}px #00000059`] : [])].join(", "),
          transform: scene ? screenTransform(scene.effects.screen.corners, contentWidth, contentHeight) : "",
          transformOrigin: "0 0",
          width: contentWidth, height: contentHeight, left: layout?.left, top: layout?.top,
          opacity: scene?.effects.screen.opacity ?? 1, border: 0,
        }}>
          <div className="screen-content" style={{
            transform: `translate(${(0.5 - scale * (scene?.focusX ?? 0.5)) * 100}%, ${(0.5 - scale * (scene?.focusY ?? 0.5)) * 100}%) scale(${scale})`,
            transformOrigin: "0 0",
          }}>
            <div className="source-frame" style={{
              width: contentWidth / crop.width, height: contentHeight / crop.height,
              left: (-crop.x * contentWidth) / crop.width, top: (-crop.y * contentHeight) / crop.height,
            }}>
              {url && <video ref={video} src={url} muted playsInline preload="auto"
                style={mediaLayout ? { left: `${mediaLayout.left / project.width * 100}%`, top: `${mediaLayout.top / project.height * 100}%`, width: `${mediaLayout.width / project.width * 100}%`, height: `${mediaLayout.height / project.height * 100}%` } : undefined} />}
              <SourceEffects project={activeProject} scene={scene} sourceVideo={video} sourceScale={contentFactor} cursorRotation={cursorRotation} />
            </div>
            <FocusOverlay scene={scene} width={contentWidth} height={contentHeight} />
          </div>
          {project.canvas.frameStyle && project.canvas.frameStyle !== "none" && (
            <div className={`window-frame ${project.canvas.frameStyle}`}
              style={{ fontSize: 14 * previewScale, height: project.canvas.frameStyle.startsWith("device") ? undefined : 24 * previewScale }}>
              <i /><i /><i /><span>{project.name}</span>
            </div>
          )}
        </div>
        <CanvasLayers project={activeProject} scene={scene} playing={playing} silent />
        <SubtitleLayer project={project} time={time} width={canvasWidth} height={canvasHeight}
          interactive={false} onSelect={() => {}} onEdit={() => {}} onChange={() => {}} />
      </div>
    </div>
  );
}
