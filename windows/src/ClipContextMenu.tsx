import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Check, Expand, Maximize, PanelTop, Scan } from "lucide-react";
import { t } from "./i18n";
import "./clip-context-menu.css";

export type ClipPlacementMode = "fit" | "fill" | "original";
export type TrackDisplayMode = "frames" | "wave";
export interface ClipContextMenuProps {
  colors?: React.ReactNode;
  actions?: { label: string; onClick: () => void; disabled?: boolean }[];
  x: number;
  y: number;
  mode?: ClipPlacementMode;
  selectedCount?: number;
  onSelect: (mode: ClipPlacementMode) => void;
  onClose: () => void;
  /** Timeline clip display; shown as a second section when provided. */
  trackMode?: TrackDisplayMode;
  onTrackModeChange?: (mode: TrackDisplayMode) => void;
  /** Right-clicking empty timeline space shows only the display section. */
  showPlacement?: boolean;
}
export function clipContextPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  menuHeight = 156,
) {
  return {
    left: Math.max(8, Math.min(x, width - 258)),
    top: Math.max(8, Math.min(y, height - menuHeight)),
  };
}
export default function ClipContextMenu({
  x,
  y,
  mode,
  selectedCount = 1,
  onSelect,
  onClose,
  trackMode,
  onTrackModeChange,
  showPlacement = true,
  colors, actions = [],
}: ClipContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null),
    previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    previousFocus.current = document.activeElement as HTMLElement | null;
    const selected =
      menuRef.current?.querySelector<HTMLButtonElement>(
        '[aria-checked="true"]',
      ) || menuRef.current?.querySelector<HTMLButtonElement>("button");
    selected?.focus();
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        previousFocus.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  const choices = [
    {
      mode: "fit" as const,
      label: t("适应项目缩放"),
      detail: t("按比例适应项目画布"),
      Icon: Maximize,
    },
    {
      mode: "fill" as const,
      label: t("填充项目画布"),
      detail: t("按比例铺满画布，超出部分裁切"),
      Icon: Expand,
    },
    {
      mode: "original" as const,
      label: t("保持原始大小"),
      detail: t("素材像素 1:1，超出部分裁切"),
      Icon: Scan,
    },
  ];
  return createPortal(
    <div
      ref={menuRef}
      className="clip-context-menu"
      role="menu"
      aria-label={t("时间轴片段菜单")}
      style={clipContextPosition(x, y, window.innerWidth, window.innerHeight, (colors ? 38 : 0) + (showPlacement ? 204 : 16) + actions.length * 34 + (trackMode ? 104 : 0))}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Tab") {
          event.preventDefault();
          onClose();
          previousFocus.current?.focus();
        }
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
          );
          const index = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (index +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    buttons.length) %
                  buttons.length;
          buttons[next]?.focus();
        }
      }}
    >
      {colors}
      {actions.map(action => <button key={action.label} type="button" role="menuitem" className="compact" disabled={action.disabled}
        onClick={() => { onClose(); action.onClick(); }}><span><strong>{action.label}</strong></span></button>)}
      {actions.length > 0 && showPlacement && <div className="clip-context-separator" role="separator" />}
      {showPlacement && <div className="clip-context-heading">{t("已选择 {count} 个片段", { count: selectedCount })}</div>}
      {showPlacement && choices.map((choice) => (
        <button
          key={choice.mode}
          type="button"
          role="menuitemradio"
          aria-checked={mode === choice.mode}
          onClick={() => {
            onClose();
            onSelect(choice.mode);
          }}
        >
          <choice.Icon size={16} />
          <span>
            <strong>{choice.label}</strong>
            <small>{choice.detail}</small>
          </span>
          {mode === choice.mode && <Check size={15} />}
        </button>
      ))}
      {trackMode && onTrackModeChange && (
        <>
          {showPlacement && <div className="clip-context-separator" role="separator" />}
          <div className="clip-context-heading">{t("片段显示")}</div>
          {([["frames", t("画面"), PanelTop], ["wave", t("波形"), AudioLines]] as const).map(([value, label, Icon]) => (
            <button key={value} type="button" role="menuitemradio" aria-checked={trackMode === value} className="compact"
              onClick={() => { onClose(); onTrackModeChange(value); }}>
              <Icon size={15} />
              <span><strong>{label}</strong></span>
              {trackMode === value && <Check size={15} />}
            </button>
          ))}
        </>
      )}
    </div>,
    document.body,
  );
}
