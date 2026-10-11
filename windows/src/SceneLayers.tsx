import { useEffect, useRef, useState, type RefObject } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { defaults, locate, isNative, type Project } from "./model";
import { clickRippleGeometry, type FrameScene } from "./scene";
import { t } from "./i18n";
import { clickProgress, cursorBoxSize, DEFAULT_CLICK_ALPHA } from "./cursorStyles";
import { ClickFeedback, CursorGlyph } from "./CursorSprite";
import { segmentLayout, type SegmentLayout } from "./projectSources";
const asset = (path: string) =>
  path.startsWith("blob:") || path.startsWith("data:")
    ? path
    : convertFileSrc(path);
export function CanvasLayers({
  project,
  scene,
  playing,
  onError,
  silent = false,
}: {
  project: Project;
  scene: FrameScene | null;
  playing: boolean;
  onError?: (e: unknown) => void;
  /** Copies of the viewer (the monitor) show the picture without playing audio. */
  silent?: boolean;
}) {
  const cam = useRef<HTMLVideoElement>(null),
    mic = useRef<HTMLAudioElement>(null),
    cs = scene?.effects.camera,
    loc = locate(project, scene?.outputTime || 0),
    rate = loc?.segment.playbackRate || 1;
  const cameraPath = project.camera?.sourcePath || "",
    cameraPathRef = useRef(cameraPath),
    proxyAttempt = useRef("");
  const [cameraPreview, setCameraPreview] = useState(
      cameraPath ? asset(cameraPath) : "",
    ),
    [cameraLoading, setCameraLoading] = useState(false);
  cameraPathRef.current = cameraPath;
  useEffect(() => {
    proxyAttempt.current = "";
    setCameraPreview(cameraPath ? asset(cameraPath) : "");
    setCameraLoading(false);
  }, [cameraPath]);
  async function cameraError() {
    if (!cameraPath) return;
    if (!isNative() || proxyAttempt.current === cameraPath) {
      onError?.(t("摄像头预览无法解码，请检查素材。"));
      return;
    }
    proxyAttempt.current = cameraPath;
    setCameraLoading(true);
    try {
      const proxy = await invoke<string>("prepare_video_preview", {
        path: cameraPath,
      });
      if (cameraPathRef.current === cameraPath) setCameraPreview(asset(proxy));
    } catch (error) {
      onError?.(t("摄像头兼容预览生成失败：{error}", { error: String(error) }));
    } finally {
      if (cameraPathRef.current === cameraPath) setCameraLoading(false);
    }
  }
  useEffect(() => {
    const v = cam.current;
    if (!v || !cs) return;
    v.playbackRate = rate * (project.camera?.timeScale || 1);
    if (Math.abs(v.currentTime - cs.sourceTime) > 0.15 || !playing)
      v.currentTime = Math.max(0, cs.sourceTime);
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [scene?.sourceTime, playing, rate, cs?.sourcePath]);
  useEffect(() => {
    const a = mic.current,
      style = { ...defaults.audio, ...project.audio };
    if (!a) return;
    const t = (scene?.sourceTime || 0) - style.microphoneOffset;
    a.volume = Math.min(1, style.microphoneMuted ? 0 : style.microphoneVolume);
    a.playbackRate = rate;
    if (Math.abs(a.currentTime - t) > 0.15 || !playing)
      a.currentTime = Math.max(0, t);
    if (playing && t >= 0) a.play().catch(() => {});
    else a.pause();
  }, [scene?.sourceTime, playing, rate, project.audio]);
  return (
    <>
      {cs && (
        <div
          className="camera-overlay"
          style={{
            left: `${cs.x * 100}%`,
            top: `${cs.y * 100}%`,
            width: `${cs.size * 100}%`,
            opacity: cs.opacity,
            borderRadius: `${cs.roundness * 100}%`,
          }}
        >
          <video
            ref={cam}
            src={cameraPreview || asset(cs.sourcePath)}
            muted
            playsInline
            preload="auto"
            onError={cameraError}
            onLoadedMetadata={() => {
              const v = cam.current;
              if (!v) return;
              v.currentTime = Math.max(0, cs.sourceTime);
              v.playbackRate = rate * (project.camera?.timeScale || 1);
              if (playing) v.play().catch(() => {});
            }}
            style={{ transform: cs.mirrored ? "scaleX(-1)" : undefined }}
          />
          {cameraLoading && (
            <div className="camera-proxy-status">{t("正在生成兼容预览…")}</div>
          )}
        </div>
      )}
      {scene?.effects.stickers.map((s) => (
        <img
          key={s.id}
          className="sticker-overlay"
          src={asset(s.sourcePath)}
          alt={t("贴图")}
          style={{
            left: `${s.x * 100}%`,
            top: `${s.y * 100}%`,
            width: `${s.width * 100}%`,
            opacity: s.opacity,
            transform: `translate(-50%,-50%) rotate(${s.rotation}deg) scale(${s.scale})`,
            zIndex: 10 + s.layer,
          }}
        />
      ))}
      {project.audio?.microphonePath && !silent && (
        <audio
          ref={mic}
          src={asset(project.audio.microphonePath)}
          preload="auto"
        />
      )}
    </>
  );
}
export function SourceEffects({
  project,
  scene,
  sourceVideo,
  sourceScale,
  cursorRotation = 0,
}: {
  project: Project;
  scene: FrameScene | null;
  sourceVideo: RefObject<HTMLVideoElement | null>;
  sourceScale: number;
  /** Tilt-while-moving angle in degrees, computed from neighbouring scene samples. */
  cursorRotation?: number;
}) {
  const pointer = scene?.pointer,
    fx = scene?.effects;
  const segment = project.segments.find(segment => segment.id === scene?.segmentId);
  const layout = segment ? segmentLayout(project, segment) : null;
  return (
    <>
      {fx?.redactions.map((r) =>
        r.style === "mosaic" || r.style === "pixelate" ? (
          <Mosaic
            key={r.id}
            sourceVideo={sourceVideo}
            rect={r}
            time={scene!.outputTime}
            projectWidth={project.width}
            projectHeight={project.height}
            layout={layout}
          />
        ) : (
          <div
            key={r.id}
            className="redaction-overlay"
            style={{
              left: `${r.x * 100}%`,
              top: `${r.y * 100}%`,
              width: `${r.width * 100}%`,
              height: `${r.height * 100}%`,
              opacity: r.amount,
              background:
                r.style === "black" || r.style === "solid"
                  ? "black"
                  : undefined,
              backdropFilter:
                r.style === "blur"
                  ? `blur(${r.blurRadius * sourceScale}px)`
                  : undefined,
            }}
          />
        ),
      )}
      {pointer && fx && (() => {
        const cursor = { ...defaults.cursor, ...project.cursor };
        const box = cursorBoxSize(fx.cursorSize, project.height) * sourceScale;
        const clickStyle = cursor.clickStyle || "ripple";
        const clickAlpha = cursor.clickAlpha ?? DEFAULT_CLICK_ALPHA;
        const clickScale = cursor.clickScale ?? 1;
        const ring = clickRippleGeometry(fx.clickRadius * clickScale, project.height, sourceScale);
        return (
          <div className="pointer-overlay" style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%`, width: 0, height: 0, opacity: fx.cursorOpacity }}>
            {fx.clickOpacity > 0 && clickStyle === "ripple" && (
              <i style={{ width: ring.diameter, height: ring.diameter, boxSizing: "border-box", borderWidth: ring.strokeWidth, borderColor: fx.clickColor, opacity: fx.clickOpacity * clickAlpha }} />
            )}
            {fx.clickOpacity > 0 && clickStyle !== "ripple" && (
              <ClickFeedback style={clickStyle} progress={clickProgress(fx.clickRadius, fx.cursorSize)} base={box * clickScale} envelope={fx.clickOpacity * clickAlpha} color={fx.clickColor} />
            )}
            <CursorGlyph style={cursor.style} size={box} anchored rotation={cursorRotation} />
          </div>
        );
      })()}
    </>
  );
}
export function FocusOverlay({
  scene,
  width,
  height,
}: {
  scene: FrameScene | null;
  width: number;
  height: number;
}) {
  const f = scene?.effects.focus;
  if (!f) return null;
  const outer = (f.size * Math.min(width, height)) / 2,
    inner = outer * (1 - f.softness),
    offset =
      (f.centerX - 0.5) * width * Math.cos((f.angle * Math.PI) / 180) +
      (f.centerY - 0.5) * height * Math.sin((f.angle * Math.PI) / 180);
  const mask =
    f.shape === "radial"
      ? `radial-gradient(circle at ${f.centerX * 100}% ${f.centerY * 100}%, transparent ${inner}px, black ${outer}px)`
      : `linear-gradient(${f.angle + 90}deg, black calc(50% + ${offset - outer}px), transparent calc(50% + ${offset - inner}px), transparent calc(50% + ${offset + inner}px), black calc(50% + ${offset + outer}px))`;
  return (
    <div
      className="focus-overlay"
      style={{
        opacity: f.amount,
        backdropFilter: `blur(${(f.blurRadius * height) / 1080}px)`,
        background: `rgba(0,0,0,${f.dimming})`,
        maskImage: mask,
        WebkitMaskImage: mask,
      }}
    />
  );
}
function Mosaic({
  sourceVideo,
  rect,
  time,
  projectWidth,
  projectHeight,
  layout,
}: {
  sourceVideo: RefObject<HTMLVideoElement | null>;
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
    blurRadius: number;
    amount: number;
  };
  time: number;
  projectWidth: number;
  projectHeight: number;
  layout: SegmentLayout | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current,
      v = sourceVideo.current;
    if (!c || !v || v.readyState < 2 || !layout) return;
    const block = Math.max(2, rect.blurRadius * 0.75),
      w = Math.max(2, Math.round((projectWidth * rect.width) / block)),
      h = Math.max(2, Math.round((projectHeight * rect.height) / block));
    c.width = w;
    c.height = h;
    const context = c.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, w, h);
    // Draw the entire placed source relative to the redaction rectangle. Canvas
    // clipping handles letterboxing and oversized/original-pixel placements;
    // sampling rect.x directly from the source image would shift the mosaic.
    const draw = mosaicDrawRect(layout, projectWidth, projectHeight, rect, w, h);
    context.drawImage(v, draw.left, draw.top, draw.width, draw.height);
  }, [time, rect, projectWidth, projectHeight, layout]);
  return (
    <canvas
      ref={ref}
      className="redaction-overlay"
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.width * 100}%`,
        height: `${rect.height * 100}%`,
        imageRendering: "pixelated",
        opacity: rect.amount,
      }}
    />
  );
}
export function mosaicDrawRect(layout: SegmentLayout, projectWidth: number, projectHeight: number,
  rect: { x: number; y: number; width: number; height: number }, width: number, height: number): SegmentLayout {
  const sx = width / (projectWidth * rect.width), sy = height / (projectHeight * rect.height);
  return { left: (layout.left - projectWidth * rect.x) * sx,
    top: (layout.top - projectHeight * rect.y) * sy, width: layout.width * sx, height: layout.height * sy };
}
/** Project the four Rust scene corners with the same planar homography. */
export function screenTransform(
  corners: number[][],
  width: number,
  height: number,
) {
  if (!width || !height) return "";
  const src = [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ],
    a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i],
      [u, v] = [corners[i][0] * width, corners[i][1] * height];
    a.push(
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    );
  }
  for (let c = 0; c < 8; c++) {
    let pivot = c;
    for (let r = c + 1; r < 8; r++)
      if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    const n = a[c][c];
    if (Math.abs(n) < 1e-10) return "";
    for (let k = c; k <= 8; k++) a[c][k] /= n;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r][c];
      for (let k = c; k <= 8; k++) a[r][k] -= f * a[c][k];
    }
  }
  const h = a.map((r) => r[8]);
  return `matrix3d(${h[0]},${h[3]},0,${h[6]},${h[1]},${h[4]},0,${h[7]},0,0,1,0,${h[2]},${h[5]},0,1)`;
}
