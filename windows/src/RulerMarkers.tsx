import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { t } from "./i18n";

export const MARKER_COLORS = ["#5b8ee0", "#e5484d", "#f5a623", "#30a46c", "#8e4ec6", "#e93d82"] as const;

export interface RulerMarker { key: string; markerId: string; number: number; outputTime: number; name?: string; color?: string }

/**
 * Bookmarks on the time ruler. Click jumps to a bookmark, Ctrl+drag moves it,
 * the name shows on hover, right-click renames, recolours or deletes it.
 */
export default function RulerMarkers({ markers, pps, onSeek, onMove, onRename, onColor, onDelete, onDeleteAll, showNames = false, onShowNamesChange }: {
  markers: RulerMarker[];
  pps: number;
  onSeek: (time: number) => void;
  /** Live while dragging (`commit` false), then once more on release. */
  onMove: (markerId: string, outputTime: number, commit: boolean) => void;
  onRename: (markerId: string, name: string) => void;
  onColor: (markerId: string, color: string) => void;
  onDelete: (markerId: string) => void;
  onDeleteAll?: () => void;
  /** Show every bookmark's name, not only on hover. */
  showNames?: boolean;
  onShowNamesChange?: (show: boolean) => void;
}) {
  const [menu, setMenu] = useState<{ marker: RulerMarker; x: number; y: number; name: string } | null>(null);
  const drag = useRef<{ id: string; x: number; time: number; moved: boolean } | null>(null);
  // While dragging only this component re-renders; the project changes once, on release.
  const [dragging, setDragging] = useState<{ key: string; dx: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("blur", close); };
  }, [menu]);
  const commitName = () => {
    if (menu && menu.name.trim() !== (menu.marker.name || "")) onRename(menu.marker.markerId, menu.name.trim());
  };
  return (
    <>
      {markers.map(marker => (
        <span key={marker.key} className={`ruler-marker ${showNames ? "show-name" : ""}`} role="button" tabIndex={-1}
          style={{ left: marker.outputTime * pps + (dragging?.key === marker.key ? dragging.dx : 0), "--marker-color": marker.color || MARKER_COLORS[0] } as React.CSSProperties}
          aria-label={marker.name || t("书签 {n}", { n: marker.number })}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.stopPropagation();
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: marker.markerId, x: event.clientX, time: marker.outputTime, moved: false };
            if (!event.ctrlKey && !event.metaKey) drag.current.moved = false;
          }}
          onPointerMove={event => {
            const g = drag.current;
            if (!g || !(event.ctrlKey || event.metaKey || g.moved)) return;
            if (!g.moved && Math.abs(event.clientX - g.x) < 3) return;
            g.moved = true;
            setDragging({ key: marker.key, dx: Math.max(-g.time * pps, event.clientX - g.x) });
          }}
          onPointerUp={event => {
            const g = drag.current;
            drag.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            if (!g) return;
            setDragging(null);
            if (g.moved) onMove(g.id, Math.max(0, g.time + (event.clientX - g.x) / pps), true);
            else onSeek(marker.outputTime);
          }}
          onContextMenu={event => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({ marker, x: event.clientX, y: event.clientY, name: marker.name || "" });
          }}>
          <i />
          <em>{marker.name || t("书签 {n}", { n: marker.number })}</em>
        </span>
      ))}
      {menu && createPortal(
        <div className="marker-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y + 4, window.innerHeight - 140) }}
          onPointerDown={event => event.stopPropagation()}>
          <input autoFocus aria-label={t("书签名称")} placeholder={t("书签 {n}", { n: menu.marker.number })} value={menu.name} maxLength={40}
            onChange={event => setMenu({ ...menu, name: event.target.value })}
            onBlur={commitName}
            onKeyDown={event => { event.stopPropagation(); if (event.key === "Enter") { commitName(); setMenu(null); } if (event.key === "Escape") setMenu(null); }} />
          <div className="marker-colors" role="radiogroup" aria-label={t("书签颜色")}>
            {MARKER_COLORS.map(color => (
              <button key={color} type="button" role="radio" aria-checked={(menu.marker.color || MARKER_COLORS[0]) === color} aria-label={color}
                style={{ background: color }}
                onClick={() => { commitName(); onColor(menu.marker.markerId, color); setMenu(null); }} />
            ))}
          </div>
          {onShowNamesChange && (
            <label className="marker-toggle">
              <input type="checkbox" checked={showNames} onChange={event => onShowNamesChange(event.target.checked)} />
              {t("始终显示书签名称")}
            </label>
          )}
          <hr />
          <button type="button" role="menuitem" className="marker-delete" onClick={() => { onDelete(menu.marker.markerId); setMenu(null); }}>
            <Trash2 size={13} />{t("删除书签")}
          </button>
          {onDeleteAll && markers.length > 1 && (
            <button type="button" role="menuitem" className="marker-delete" onClick={() => { onDeleteAll(); setMenu(null); }}>
              <Trash2 size={13} />{t("删除全部书签（{count}）", { count: new Set(markers.map(item => item.markerId)).size })}
            </button>
          )}
          <small>{t("Ctrl+拖动可移动书签")}</small>
        </div>,
        document.body,
      )}
    </>
  );
}
