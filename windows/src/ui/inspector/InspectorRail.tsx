import type { LucideIcon } from "lucide-react";

export interface RailItem<T extends string = string> {
  id: T;
  label: string;
  icon: LucideIcon;
  /** Optional divider placed above this item to separate functional groups. */
  dividerBefore?: boolean;
  badge?: number | string;
}

export interface InspectorRailProps<T extends string = string> {
  value: T;
  onChange: (id: T) => void;
  items: readonly RailItem<T>[];
  ariaLabel: string;
  disabled?: boolean;
}

/**
 * Compact 44px vertical category rail with higher structural hierarchy than the inspector body.
 * Instant, crisp switching with zero distracting motion, calibrated for both light and dark themes.
 */
export function InspectorRail<T extends string = string>({
  value,
  onChange,
  items,
  ariaLabel,
  disabled = false,
}: InspectorRailProps<T>) {
  return (
    <nav
      className={`insp-rail ${disabled ? "is-disabled" : ""}`}
      aria-label={ariaLabel}
    >
      {items.map(({ id, label, icon: Icon, dividerBefore, badge }) => {
        const active = id === value;
        return (
          <div key={id} className="insp-rail-slot">
            {dividerBefore && <span className="insp-rail-divider" aria-hidden />}
            <button
              type="button"
              className={`insp-rail-item ${active ? "is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              disabled={disabled}
              title={label}
              onClick={() => onChange(id)}
            >
              <Icon size={16} strokeWidth={active ? 1.9 : 1.55} />
              <span>{label}</span>
              {badge !== undefined && badge !== 0 && badge !== "" && (
                <em className={`insp-rail-badge ${badge === "●" ? "is-dot" : ""}`}>
                  {typeof badge === "number" && badge > 99 ? "99+" : badge}
                </em>
              )}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
