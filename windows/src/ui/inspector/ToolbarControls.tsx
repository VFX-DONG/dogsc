import type { ReactNode } from "react";
import { DropdownMenu, Select } from "radix-ui";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";

export interface ToolbarButtonProps {
  icon?: LucideIcon;
  label?: string;
  title?: string;
  ariaLabel?: string;
  variant?: "ghost" | "subtle" | "accent" | "danger";
  active?: boolean;
  disabled?: boolean;
  className?: string;
  onClick?: () => void;
  children?: ReactNode;
}

/** Compact 26px toolbar button matching the DCC inspector token language. */
export function ToolbarButton({
  icon: Icon,
  label,
  title,
  ariaLabel,
  variant = "ghost",
  active = false,
  disabled = false,
  className = "",
  onClick,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      className={`insp-tb-btn is-${variant} ${active ? "is-active" : ""} ${!label && !children ? "is-icon-only" : ""} ${className}`.trim()}
      title={title ?? label ?? ariaLabel}
      aria-label={ariaLabel ?? label ?? title}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {Icon && <Icon size={13.5} strokeWidth={1.85} aria-hidden />}
      {label && <span className="insp-tb-label">{label}</span>}
      {children}
    </button>
  );
}

export interface ToolbarMenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: LucideIcon;
  accent?: string;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ToolbarMenuGroup {
  label?: string;
  items: readonly ToolbarMenuItem[];
}

export interface ToolbarMenuProps {
  icon?: LucideIcon;
  label: string;
  title?: string;
  variant?: "ghost" | "subtle" | "accent";
  disabled?: boolean;
  align?: "start" | "center" | "end";
  groups: readonly ToolbarMenuGroup[];
  className?: string;
}

/** Radix DropdownMenu-powered action launcher for timeline & preview toolbars. */
export function ToolbarMenu({
  icon: Icon,
  label,
  title,
  variant = "subtle",
  disabled = false,
  align = "start",
  groups,
  className = "",
}: ToolbarMenuProps) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className={`insp-tb-btn is-${variant} ${className}`.trim()}
          title={title ?? label}
          aria-label={title ?? label}
          disabled={disabled}
        >
          {Icon && <Icon size={13.5} strokeWidth={1.9} aria-hidden />}
          <span className="insp-tb-label">{label}</span>
          <ChevronDown size={11.5} className="insp-tb-caret" aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="insp-tb-menu"
          align={align}
          sideOffset={6}
          collisionPadding={8}
        >
          {groups.map((group, gIdx) => (
            <DropdownMenu.Group key={group.label ?? gIdx}>
              {gIdx > 0 && <DropdownMenu.Separator className="insp-tb-menu-sep" />}
              {group.label && (
                <DropdownMenu.Label className="insp-tb-menu-heading">
                  {group.label}
                </DropdownMenu.Label>
              )}
              {group.items.map((item) => {
                const ItemIcon = item.icon;
                return (
                  <DropdownMenu.Item
                    key={item.id}
                    className="insp-tb-menu-item"
                    disabled={item.disabled}
                    onSelect={() => item.onSelect()}
                  >
                    {item.accent && (
                      <span
                        className="insp-tb-menu-dot"
                        style={{ background: item.accent }}
                        aria-hidden
                      />
                    )}
                    {ItemIcon && <ItemIcon size={13} strokeWidth={1.85} aria-hidden />}
                    <span className="insp-tb-menu-text">{item.label}</span>
                    {item.hint && <span className="insp-tb-menu-hint">{item.hint}</span>}
                  </DropdownMenu.Item>
                );
              })}
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export interface ToolbarSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ToolbarSelectProps {
  value: string;
  displayLabel?: string;
  options: readonly ToolbarSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  title?: string;
  prefix?: string;
  disabled?: boolean;
  className?: string;
}

/** Compact Radix Select for timeline playback rate & preview quality controls. */
export function ToolbarSelect({
  value,
  displayLabel,
  options,
  onChange,
  ariaLabel,
  title,
  prefix,
  disabled = false,
  className = "",
}: ToolbarSelectProps) {
  const current = options.find((o) => o.value === value);
  return (
    <Select.Root value={value} onValueChange={onChange} disabled={disabled}>
      <Select.Trigger
        className={`insp-tb-select ${className}`.trim()}
        aria-label={ariaLabel}
        title={title ?? ariaLabel}
      >
        {prefix && <span className="insp-tb-select-prefix">{prefix}</span>}
        <span className="insp-tb-select-val">{displayLabel ?? current?.label ?? value}</span>
        <Select.Icon className="insp-tb-caret">
          <ChevronDown size={11} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="insp-select-content" position="popper" sideOffset={4}>
          <Select.Viewport className="insp-select-viewport">
            {options.map((opt) => (
              <Select.Item
                key={opt.value}
                value={opt.value}
                disabled={opt.disabled}
                className="insp-select-item"
              >
                <Select.ItemText>{opt.label}</Select.ItemText>
                <Select.ItemIndicator className="insp-select-check">
                  <Check size={12} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
