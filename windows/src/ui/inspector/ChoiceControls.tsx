import type { CSSProperties, ReactNode } from "react";
import { Select, Switch, ToggleGroup } from "radix-ui";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import { InspectorRow } from "./InspectorLayout";

export function ToggleField({
  label,
  checked,
  onChange,
  hint,
  defaultValue,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  defaultValue?: boolean;
  disabled?: boolean;
}) {
  const modified = defaultValue !== undefined && checked !== defaultValue;
  return (
    <InspectorRow
      label={label}
      hint={hint}
      modified={modified}
      onReset={
        defaultValue !== undefined && !disabled
          ? () => onChange(defaultValue)
          : undefined
      }
    >
      <Switch.Root
        className="insp-switch"
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={label}
      >
        <Switch.Thumb className="insp-switch-thumb" />
      </Switch.Root>
    </InspectorRow>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  title?: string;
}

export function SegmentedField<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled = false,
  stacked = true,
  defaultValue,
}: {
  label?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  disabled?: boolean;
  stacked?: boolean;
  defaultValue?: T;
}) {
  const activeIndex = options.findIndex((item) => item.value === value);
  const control = (
    <ToggleGroup.Root
      type="single"
      className="insp-segmented"
      value={value}
      disabled={disabled}
      aria-label={label}
      style={
        {
          "--seg-count": options.length,
          "--seg-index": Math.max(0, activeIndex),
        } as CSSProperties
      }
      onValueChange={(next) => {
        if (next) onChange(next as T);
      }}
    >
      {activeIndex >= 0 && <span className="insp-sliding-thumb" aria-hidden />}
      {options.map(({ value: id, label: text, icon: Icon, title }) => (
        <ToggleGroup.Item
          key={id}
          value={id}
          title={title}
          className="insp-segmented-item"
        >
          {Icon && <Icon size={13} />}
          <span>{text}</span>
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );

  if (!label) return control;
  const modified = defaultValue !== undefined && value !== defaultValue;
  return (
    <InspectorRow
      label={label}
      stacked={stacked}
      modified={modified}
      onReset={
        defaultValue !== undefined && !disabled
          ? () => onChange(defaultValue)
          : undefined
      }
    >
      {control}
    </InspectorRow>
  );
}

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  group?: string;
  detail?: string;
  disabled?: boolean;
}

export function SelectField<T extends string = string>({
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  defaultValue,
  stacked = false,
}: {
  label?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  placeholder?: string;
  disabled?: boolean;
  defaultValue?: T;
  stacked?: boolean;
}) {
  const grouped: { group?: string; items: SelectOption<T>[] }[] = [];
  for (const option of options) {
    const existing = grouped.find((entry) => entry.group === option.group);
    if (existing) existing.items.push(option);
    else grouped.push({ group: option.group, items: [option] });
  }

  const control = (
    <Select.Root
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
    >
      <Select.Trigger className="insp-select-trigger" aria-label={label}>
        <Select.Value placeholder={placeholder} />
        <Select.Icon className="insp-select-chevron">
          <ChevronDown size={13} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="insp-select-content"
          position="popper"
          sideOffset={4}
          collisionPadding={8}
        >
          <Select.Viewport className="insp-select-viewport">
            {grouped.map(({ group, items }, idx) =>
              group ? (
                <Select.Group key={group} className="insp-select-group">
                  {idx > 0 && <Select.Separator className="insp-select-sep" />}
                  <Select.Label className="insp-select-group-label">
                    {group}
                  </Select.Label>
                  {items.map((item) => (
                    <Select.Item
                      key={item.value}
                      value={item.value}
                      disabled={item.disabled}
                      className="insp-select-item"
                    >
                      <Select.ItemText>{item.label}</Select.ItemText>
                      {item.detail && (
                        <span className="insp-select-detail">{item.detail}</span>
                      )}
                      <Select.ItemIndicator className="insp-select-check">
                        <Check size={12} />
                      </Select.ItemIndicator>
                    </Select.Item>
                  ))}
                </Select.Group>
              ) : (
                items.map((item) => (
                  <Select.Item
                    key={item.value}
                    value={item.value}
                    disabled={item.disabled}
                    className="insp-select-item"
                  >
                    <Select.ItemText>{item.label}</Select.ItemText>
                    {item.detail && (
                      <span className="insp-select-detail">{item.detail}</span>
                    )}
                    <Select.ItemIndicator className="insp-select-check">
                      <Check size={12} />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))
              ),
            )}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );

  if (!label) return control;
  const modified = defaultValue !== undefined && value !== defaultValue;
  return (
    <InspectorRow
      label={label}
      stacked={stacked}
      modified={modified}
      onReset={
        defaultValue !== undefined && !disabled
          ? () => onChange(defaultValue)
          : undefined
      }
    >
      {control}
    </InspectorRow>
  );
}

export interface ChoiceGridItem<T extends string> {
  value: T;
  label: string;
  preview?: ReactNode;
  /** Full-bleed background CSS (color / gradient / checkerboard) for swatch variant. */
  fill?: string;
  transparentPattern?: boolean;
  icon?: LucideIcon;
  badge?: string;
  title?: string;
}

export function ChoiceGrid<T extends string>({
  label,
  value,
  onChange,
  items,
  columns = 3,
  variant = "card",
  disabled = false,
}: {
  label?: string;
  value: T;
  onChange: (value: T) => void;
  items: readonly ChoiceGridItem<T>[];
  columns?: 2 | 3 | 4;
  variant?: "card" | "swatch";
  disabled?: boolean;
}) {
  const grid = (
    <div
      className={`insp-choice-grid cols-${columns} is-${variant}`}
      role="radiogroup"
      aria-label={label}
    >
      {items.map(
        ({
          value: id,
          label: text,
          preview,
          fill,
          transparentPattern,
          icon: Icon,
          badge,
          title,
        }) => {
          const selected = id === value;
          if (variant === "swatch") {
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                title={title || text}
                className={`insp-swatch-tile ${transparentPattern ? "is-checker" : ""} ${selected ? "is-selected" : ""}`}
                style={fill ? { background: fill } : undefined}
                onClick={() => onChange(id)}
              >
                {selected && (
                  <span className="insp-swatch-check" aria-hidden>
                    <Check size={10} strokeWidth={2.6} />
                  </span>
                )}
                <span className="insp-swatch-caption">{text}</span>
              </button>
            );
          }
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              title={title || text}
              className={`insp-choice-card ${selected ? "is-selected" : ""}`}
              onClick={() => onChange(id)}
            >
              {badge && <span className="insp-choice-badge">{badge}</span>}
              <span className="insp-choice-visual">
                {preview ?? (Icon && <Icon size={16} />)}
              </span>
              <span className="insp-choice-label">{text}</span>
            </button>
          );
        },
      )}
    </div>
  );

  if (!label) return grid;
  return (
    <InspectorRow label={label} stacked>
      {grid}
    </InspectorRow>
  );
}

export interface OptionListItem<T extends string> {
  value: T;
  title: string;
  detail?: string;
  icon?: LucideIcon;
  trailing?: ReactNode;
  disabled?: boolean;
}

export function OptionList<T extends string>({
  label,
  value,
  onChange,
  items,
  disabled = false,
}: {
  label?: string;
  value: T;
  onChange: (value: T) => void;
  items: readonly OptionListItem<T>[];
  disabled?: boolean;
}) {
  const list = (
    <div className="insp-option-list" role="listbox" aria-label={label}>
      {items.map(
        ({
          value: id,
          title,
          detail,
          icon: Icon,
          trailing,
          disabled: itemDisabled,
        }) => {
          const selected = id === value;
          return (
            <button
              key={id}
              type="button"
              role="option"
              aria-selected={selected}
              disabled={disabled || itemDisabled}
              className={`insp-option-row ${selected ? "is-selected" : ""}`}
              onClick={() => onChange(id)}
            >
              {Icon && <Icon size={14} className="insp-option-icon" />}
              <span className="insp-option-text">
                <strong>{title}</strong>
                {detail && <small>{detail}</small>}
              </span>
              {trailing}
              {selected && <Check size={13} className="insp-option-check" />}
            </button>
          );
        },
      )}
    </div>
  );

  if (!label) return list;
  return (
    <InspectorRow label={label} stacked>
      {list}
    </InspectorRow>
  );
}
