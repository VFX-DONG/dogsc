import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Project } from "./model";
import { activeSubtitles, drawSubtitles, loadSubtitleFonts, fontStack, layoutSubtitle, subtitleStyle, type Subtitle } from "./subtitles";
import { t } from "./i18n";

/**
 * Subtitles over the composite, drawn by the same renderer as the export.
 * The selected subtitle can be dragged to move it and double-clicked to type.
 * Without `drawText` (the GPU preview draws the subtitles) only the handles
 * and the editor are shown.
 */
export default function SubtitleLayer({ project, time, width, height, selectedId, editingId, interactive, showActive = false, drawText = true, onSelect, onEdit, onChange }: {
  project: Project;
  time: number;
  width: number;
  height: number;
  selectedId?: string;
  editingId?: string | null;
  interactive: boolean;
  showActive?: boolean;
  drawText?: boolean;
  onSelect: (id: string) => void;
  onEdit: (id: string | null) => void;
  onChange: (id: string, patch: { text?: string; x?: number; y?: number }, commit: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fontsReady, setFontsReady] = useState(0);
  const subtitles = (project.subtitles || []) as Subtitle[];
  const visible = activeSubtitles(subtitles, time);
  const target = subtitles.find(item => item.id === selectedId) ?? (showActive && visible.length === 1 ? visible[0] : undefined);
  const selected = interactive && target && time >= target.start && time < target.start + target.duration ? target : undefined;
  const editing = selected && editingId === selected.id ? selected : undefined;
  useEffect(() => {
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts) return;
    const bump = () => setFontsReady(value => value + 1);
    fonts.addEventListener?.("loadingdone", bump);
    return () => fonts.removeEventListener?.("loadingdone", bump);
  }, []);
  // Canvas text does not trigger font loading; load the used fonts, then redraw.
  const fontKey = JSON.stringify(subtitles.map(item => {
    const {font, weight} = subtitleStyle(project, item);
    return [font, weight];
  }));
  useEffect(() => {
    let active = true;
    void loadSubtitleFonts(project).then(() => { if (active) setFontsReady(value => value + 1); });
    return () => { active = false; };
  }, [fontKey]);
  const drawn = useRef(false);
  // Match the GPU subtitle track's reference size, including line breaks.
  const layoutHeight = 1080;
  const layoutWidth = Math.max(2, Math.round(layoutHeight * width / Math.max(1, height) / 2) * 2);
  const scaleX = width / layoutWidth, scaleY = height / layoutHeight;
  const measure = useMemo(() => document.createElement("canvas").getContext("2d"), []);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || width <= 0 || height <= 0) return;
    if ((!drawText || !subtitles.length) && !drawn.current) return;
    // Assigning the size reallocates and clears the bitmap; this effect runs every frame.
    if (element.width !== layoutWidth || element.height !== layoutHeight) {
      element.width = layoutWidth;
      element.height = layoutHeight;
    }
    const ctx = element.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, layoutWidth, layoutHeight);
    if (drawText) drawSubtitles(ctx, project, time, layoutWidth, layoutHeight, editing?.id);
    drawn.current = drawText && subtitles.length > 0;
  }, [project, time, width, height, layoutWidth, editing?.id, fontsReady, subtitles.length, drawText]);
  // The selected subtitle's box, for dragging and editing.
  let box: { left: number; top: number; width: number; height: number } | null = null;
  const style = selected ? subtitleStyle(project, selected) : null;
  if (selected && style && measure) {
    const bounds = layoutSubtitle(measure, selected.text || " ", style, layoutWidth, layoutHeight).box;
    box = {left:bounds.left*scaleX, top:bounds.top*scaleY, width:bounds.width*scaleX, height:bounds.height*scaleY};
  }
  const drag = useRef<{ pointer: number; x: number; y: number; width: number; height: number; startX: number; startY: number; moved: boolean } | null>(null);
  const finish = (pointer: number) => {
    const current = drag.current;
    if (!current || current.pointer !== pointer) return;
    drag.current = null;
    if (current.moved && selected) onChange(selected.id, {}, true);
  };
  if (!visible.length && !selected) return <canvas ref={canvas} className="subtitle-layer" aria-hidden />;
  return (
    <>
      <canvas ref={canvas} className="subtitle-layer" aria-hidden />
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
