import { useEffect, useRef } from "react";
import type { Modifiers, TextMenu } from "./editor/textObjects";
import { t } from "./i18n";

export const MARKER_COLORS = ["#5b8ee0", "#e5484d", "#f5a623", "#30a46c", "#8e4ec6", "#e93d82"] as const;

export interface RulerMarker { key: string; markerId: string; number: number; outputTime: number; name?: string; color?: string }

export default function RulerMarkers({ markers, pps, selected, onSelect, onMove, showNames }: {
  markers: RulerMarker[];
  pps: number;
  selected: string[];
  onSelect: (id: string, time: number, keys: Modifiers, focus?: boolean, menu?: TextMenu) => void;
  onMove: (id: string, time: number, commit: boolean) => void;
  showNames: boolean;
}) {
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const groups = new Map<number, RulerMarker[]>();
  for (const marker of markers) {
    const key = Math.round(marker.outputTime * 1e6);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(marker);
  }
  const label = (marker: RulerMarker) => marker.name || t("书签 {n}", { n: marker.number });
  return <>{Array.from(groups.values()).map(group => {
    const title = group.map(label).join("\n");
    const stack = group.map(m => m.markerId);
    return group.map((marker, index) => {
      const active = selected.includes(marker.markerId);
      const offset = index * Math.min(5, 20 / Math.max(1, group.length - 1));
      return (
        <span key={marker.key} className={`ruler-marker ${showNames ? "show-name" : ""} ${active ? "is-selected" : ""}`}
          role="button" tabIndex={0} title={title} aria-label={label(marker)} aria-pressed={active}
          style={{ left: marker.outputTime * pps + offset, "--marker-color": marker.color || MARKER_COLORS[0] } as React.CSSProperties}
          onKeyDown={event => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault(); event.stopPropagation();
            onSelect(marker.markerId, marker.outputTime, event, event.key === "Enter");
          }}
          onDoubleClick={event => {
            event.stopPropagation();
            onSelect(marker.markerId, marker.outputTime, event, true);
          }}
          onPointerDown={event => {
            event.stopPropagation();
            if (event.button !== 0) return;
            event.preventDefault();
            stopDrag.current?.();
            const { clientX, pointerId, ctrlKey, metaKey, shiftKey } = event;
            let moved = false, time = marker.outputTime;
            const move = (e: PointerEvent) => {
              if (e.pointerId !== pointerId || (!moved && (!(ctrlKey || metaKey) || Math.abs(e.clientX - clientX) < 3))) return;
              moved = true;
              time = Math.max(0, marker.outputTime + (e.clientX - clientX) / pps);
              onMove(marker.markerId, time, false);
            };
            const stop = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
              window.removeEventListener("pointercancel", stop);
              window.removeEventListener("blur", stop);
              stopDrag.current = null;
              if (moved) onMove(marker.markerId, time, true);
            };
            const up = (e: PointerEvent) => {
              if (e.pointerId !== pointerId) return;
              stop();
              if (!moved) onSelect(marker.markerId, marker.outputTime, { ctrlKey, metaKey, shiftKey });
            };
            stopDrag.current = stop;
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
            window.addEventListener("pointercancel", stop);
            window.addEventListener("blur", stop);
          }}
          onContextMenu={event => {
            event.preventDefault(); event.stopPropagation();
            onSelect(marker.markerId, marker.outputTime, {}, false, {
              id: marker.markerId, time: marker.outputTime, x: event.clientX, y: event.clientY, ruler: true, stack,
            });
          }}>
          <i />
          {index === group.length - 1 && <em>{label(marker)}{group.length > 1 ? " ×" + group.length : ""}</em>}
        </span>
      );
    });
  })}</>;
}
