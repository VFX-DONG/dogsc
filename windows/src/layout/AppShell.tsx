import { useRef, type CSSProperties, type ReactNode } from "react";
import { t } from "../i18n";
import { clampInspectorWidth, layoutGridStyle, REGION_LABELS, type EditorLayout, type RegionId } from "./layoutConfig";

/** One named area of the editor. `data-region` is the stable hook for layout, tours and tests. */
export function Region({ id, className = "", children, hidden = false, style }: {
  id: RegionId; className?: string; children: ReactNode; hidden?: boolean; style?: CSSProperties;
}) {
  return (
    <div data-region={id} className={`shell-region shell-${id} ${className}`} hidden={hidden}
      role={id === "viewer" || id === "timeline" ? "region" : undefined}
      aria-label={id === "viewer" || id === "timeline" ? t(REGION_LABELS[id]) : undefined}
      style={{ gridArea: id, ...style }}>
      {children}
    </div>
  );
}

/**
 * The editor frame: menu bar, material library, viewer, parameters, timeline
 * and status bar. It owns only placement and the inspector splitter; each
 * region's contents come from the editor.
 */
export default function AppShell({ layout, onLayoutChange, menuBar, library, viewer, inspector, timeline, statusBar, className = "", style }: {
  layout: EditorLayout;
  onLayoutChange: (layout: EditorLayout) => void;
  menuBar: ReactNode;
  library: ReactNode;
  viewer: ReactNode;
  inspector: ReactNode;
  timeline: ReactNode;
  statusBar: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const resize = (width: number) => onLayoutChange({ ...layout, inspectorWidth: clampInspectorWidth(width) });
  return (
    <div className={`app-shell ${className}`} style={{ ...layoutGridStyle(layout), "--shell-inspector-width": `${layout.inspectorWidth}px`, ...style } as CSSProperties}>
      <Region id="menubar">{menuBar}</Region>
      <Region id="library" hidden={!layout.visible.library}>{library}</Region>
      <Region id="viewer">{viewer}</Region>
      {layout.visible.inspector && (
        <div className="shell-splitter vertical" style={{ gridArea: "inspector-splitter" }} role="separator" aria-orientation="vertical"
          aria-label={t("调整参数面板宽度")} tabIndex={0} aria-valuenow={layout.inspectorWidth}
          onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, width: layout.inspectorWidth }; }}
          onPointerMove={event => { if (drag.current) resize(drag.current.width + drag.current.x - event.clientX); }}
          onPointerUp={event => { drag.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
          onLostPointerCapture={() => { drag.current = null; }}
          onDoubleClick={() => resize(Number.NaN)}
          onKeyDown={event => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); resize(layout.inspectorWidth + (event.key === "ArrowLeft" ? 20 : -20)); }
            if (event.key === "Home") { event.preventDefault(); resize(Number.NaN); }
          }} />
      )}
      <Region id="inspector" hidden={!layout.visible.inspector}>{inspector}</Region>
      <Region id="timeline" hidden={!layout.visible.timeline}>{timeline}</Region>
      <Region id="statusbar" hidden={!layout.visible.statusbar}>{statusBar}</Region>
    </div>
  );
}
