import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export interface PresetCardItem<T extends string = string> {
  id: T;
  label: string;
  description?: string;
  /** Optional visual preview swatch (CSS background value, e.g. gradient/color). */
  swatch?: string;
  /** Optional swatch inner frame accent for stage/device preview. */
  swatchFrame?: boolean;
  icon?: LucideIcon;
  badge?: string;
  disabled?: boolean;
}

export interface PresetGridProps<T extends string = string> {
  items: readonly PresetCardItem<T>[];
  /** Currently matching preset id, if any. */
  activeId?: T | null;
  onSelect: (id: T) => void;
  columns?: 2 | 3 | 4;
  compact?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** Optional trailing slot (e.g. save custom preset button). */
  footer?: ReactNode;
}

/**
 * Unified one-click preset card grid shared by stage themes, camera/focus motions,
 * 3D presets, and emphasis/mask styles. Matches the DCC surface language of CurveField.
 */
export function PresetGrid<T extends string = string>({
  items,
  activeId,
  onSelect,
  columns = 2,
  compact = false,
  disabled = false,
  ariaLabel,
  footer,
}: PresetGridProps<T>) {
  return (
    <div className="insp-preset-wrap">
      <div
        className={`insp-preset-grid cols-${columns} ${compact ? "is-compact" : ""}`}
        role="group"
        aria-label={ariaLabel}
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = activeId != null && item.id === activeId;
          const swatchStyle: CSSProperties | undefined = item.swatch
            ? { background: item.swatch }
            : undefined;
          return (
            <button
              key={item.id}
              type="button"
              className={`insp-preset-card ${active ? "is-active" : ""}`}
              aria-pressed={active}
              disabled={disabled || item.disabled}
              onClick={() => onSelect(item.id)}
              title={item.description ? `${item.label} — ${item.description}` : item.label}
            >
              {item.swatch && (
                <span className="insp-preset-swatch" style={swatchStyle} aria-hidden>
                  {item.swatchFrame && <span className="insp-preset-swatch-screen" />}
                </span>
              )}
              <span className="insp-preset-meta">
                <span className="insp-preset-title">
                  {Icon && <Icon size={13} strokeWidth={1.85} aria-hidden />}
                  <span className="insp-preset-label">{item.label}</span>
                  {item.badge && <span className="insp-preset-badge">{item.badge}</span>}
                </span>
                {item.description && (
                  <span className="insp-preset-desc">{item.description}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {footer && <div className="insp-preset-footer">{footer}</div>}
    </div>
  );
}
