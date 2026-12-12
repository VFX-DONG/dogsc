import { useState, type CSSProperties, type ReactNode } from "react";
import { Collapsible, Switch, Tabs } from "radix-ui";
import { ChevronRight, Info, AlertTriangle, RotateCcw, type LucideIcon } from "lucide-react";
import { t } from "../../i18n";
import { readSectionOpen, writeSectionOpen } from "./inspectorState";

export type InspectorScope = "project" | "clip" | "effect" | "layer";

const SCOPE_LABELS: Record<InspectorScope, string> = {
  project: "项目",
  clip: "所选片段",
  effect: "效果片段",
  layer: "图层",
};

export function ScopeBadge({
  scope,
  label,
}: {
  scope: InspectorScope;
  label?: string;
}) {
  return (
    <span className={`insp-scope-badge is-${scope}`}>
      {label ?? t(SCOPE_LABELS[scope])}
    </span>
  );
}

export function InspectorHeader({
  title,
  scope,
  scopeLabel,
  subtitle,
  modified = false,
  onReset,
  resetTitle,
  actions,
}: {
  title: string;
  scope?: InspectorScope;
  scopeLabel?: string;
  subtitle?: string;
  modified?: boolean;
  onReset?: () => void;
  resetTitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="insp-header">
      <div className="insp-header-main">
        <div className="insp-header-title">
          <strong>{title}</strong>
          {scope && <ScopeBadge scope={scope} label={scopeLabel} />}
        </div>
        {subtitle && <p className="insp-header-subtitle">{subtitle}</p>}
      </div>
      {(actions || onReset) && (
        <div className="insp-header-actions">
          {actions}
          {onReset && (
            <span className="insp-reset-slot">
              <button
                type="button"
                className={`insp-reset-btn ${modified ? "is-visible" : ""}`}
                disabled={!modified}
                tabIndex={modified ? 0 : -1}
                title={resetTitle ?? t("恢复默认")}
                aria-label={resetTitle ?? t("{label}恢复默认", { label: title })}
                onClick={onReset}
              >
                <RotateCcw size={11} />
              </button>
            </span>
          )}
        </div>
      )}
    </header>
  );
}

export function InspectorSection({
  title,
  sectionKey,
  icon: Icon,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  badge,
  modified = false,
  enabled,
  onEnabledChange,
  onReset,
  children,
}: {
  title: string;
  /** Optional explicit persistence key; defaults to `title` so collapse state survives switches. */
  sectionKey?: string;
  icon?: LucideIcon;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  badge?: string;
  modified?: boolean;
  /** Optional master switch mounted directly on the section header. */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  /** Optional section-level reset button shown in a fixed-width slot when modified. */
  onReset?: () => void;
  children: ReactNode;
}) {
  const persistId = sectionKey ?? title;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(() =>
    readSectionOpen(persistId, defaultOpen),
  );
  const isOpen = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
      writeSectionOpen(persistId, next);
    }
    onOpenChange?.(next);
  };
  const mutedBody = enabled === false;

  return (
    <Collapsible.Root
      className={`insp-section ${isOpen ? "is-open" : ""} ${mutedBody ? "is-disabled" : ""}`}
      open={isOpen}
      onOpenChange={setOpen}
    >
      <div className="insp-section-head">
        <Collapsible.Trigger asChild>
          <button type="button" className="insp-section-trigger">
            <ChevronRight size={13} className="insp-section-chevron" />
            {Icon && <Icon size={13} className="insp-section-icon" />}
            <span className="insp-section-title">{title}</span>
            {badge && <span className="insp-section-badge">{badge}</span>}
          </button>
        </Collapsible.Trigger>
        <div className="insp-section-tools">
          {onReset && (
            <span className="insp-reset-slot">
              <button
                type="button"
                className={`insp-reset-btn ${modified ? "is-visible" : ""}`}
                disabled={!modified}
                tabIndex={modified ? 0 : -1}
                title={t("恢复默认")}
                aria-label={t("{label}恢复默认", { label: title })}
                onClick={(e) => {
                  e.stopPropagation();
                  onReset();
                }}
              >
                <RotateCcw size={11} />
              </button>
            </span>
          )}
          {enabled !== undefined && onEnabledChange && (
            <Switch.Root
              className="insp-switch is-sm"
              checked={enabled}
              onCheckedChange={onEnabledChange}
              aria-label={title}
            >
              <Switch.Thumb className="insp-switch-thumb" />
            </Switch.Root>
          )}
        </div>
      </div>
      <Collapsible.Content className="insp-section-body">
        <div className="insp-section-content">{children}</div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

export function InspectorRow({
  label,
  hint,
  modified = false,
  stacked = false,
  align = "center",
  onReset,
  children,
}: {
  label: ReactNode;
  hint?: string;
  modified?: boolean;
  /** Use stacked layout for tall controls like 2D pads, grids or multi-line inputs. */
  stacked?: boolean;
  align?: "center" | "start";
  onReset?: () => void;
  children: ReactNode;
}) {
  if (stacked) {
    return (
      <div className={`insp-row is-stacked ${modified ? "is-modified" : ""}`}>
        <div className="insp-row-head">
          <div className="insp-row-label" title={hint}>
            <span
              className={onReset ? "insp-label-resettable" : undefined}
              onDoubleClick={onReset ? () => onReset() : undefined}
            >
              {label}
            </span>
          </div>
          {onReset && (
            <span className="insp-reset-slot">
              <button
                type="button"
                className={`insp-reset-btn ${modified ? "is-visible" : ""}`}
                disabled={!modified}
                tabIndex={modified ? 0 : -1}
                title={t("恢复默认")}
                onClick={onReset}
              >
                <RotateCcw size={11} />
              </button>
            </span>
          )}
        </div>
        <div className="insp-row-control">{children}</div>
      </div>
    );
  }

  return (
    <div
      className={`insp-row is-align-${align} ${modified ? "is-modified" : ""} ${onReset ? "has-reset" : ""}`}
    >
      <div className="insp-row-label" title={hint}>
        <span
          className={onReset ? "insp-label-resettable" : undefined}
          onDoubleClick={onReset ? () => onReset() : undefined}
        >
          {label}
        </span>
      </div>
      <div className="insp-row-control">{children}</div>
      {onReset && (
        <span className="insp-reset-slot">
          <button
            type="button"
            className={`insp-reset-btn ${modified ? "is-visible" : ""}`}
            disabled={!modified}
            tabIndex={modified ? 0 : -1}
            title={t("恢复默认")}
            onClick={onReset}
          >
            <RotateCcw size={11} />
          </button>
        </span>
      )}
    </div>
  );
}

export function InspectorTabs({
  value,
  onChange,
  items,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: string; icon?: LucideIcon }[];
  label?: string;
}) {
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );
  return (
    <Tabs.Root value={value} onValueChange={onChange} className="insp-tabs">
      <Tabs.List
        className="insp-tabs-list"
        aria-label={label}
        style={
          {
            "--seg-count": items.length,
            "--seg-index": activeIndex,
          } as CSSProperties
        }
      >
        <span className="insp-sliding-thumb" aria-hidden />
        {items.map(({ value: id, label: text, icon: Icon }) => (
          <Tabs.Trigger key={id} value={id} className="insp-tabs-trigger">
            {Icon && <Icon size={13} />}
            <span>{text}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}

export type InspectorButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function InspectorButton({
  variant = "secondary",
  size = "md",
  fullWidth = false,
  icon: Icon,
  active = false,
  disabled = false,
  title,
  onClick,
  children,
  type = "button",
}: {
  variant?: InspectorButtonVariant;
  size?: "sm" | "md";
  fullWidth?: boolean;
  icon?: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  onClick?: () => void;
  children?: ReactNode;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`insp-btn is-${variant} is-${size} ${fullWidth ? "is-full" : ""} ${active ? "is-active" : ""}`}
      disabled={disabled}
      title={title}
      aria-pressed={active || undefined}
      onClick={onClick}
    >
      {Icon && <Icon size={size === "sm" ? 13 : 14} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function HintText({
  tone = "muted",
  children,
}: {
  tone?: "muted" | "info" | "warning";
  children: ReactNode;
}) {
  return (
    <p className={`insp-hint is-${tone}`}>
      {tone === "info" && <Info size={12} />}
      {tone === "warning" && <AlertTriangle size={12} />}
      <span>{children}</span>
    </p>
  );
}

export function InspectorDivider() {
  return <hr className="insp-divider" />;
}
