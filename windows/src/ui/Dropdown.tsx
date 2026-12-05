import { Select } from "radix-ui";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

export interface DropdownOption<T extends string | number> { value: T; label: string; group?: string }

/** Keep typed values at the boundary; Radix values use indices, including empty paths. */
export function Dropdown<T extends string | number>({ value, options, onChange, label, disabled, placeholder, className = "" }: {
  value: T | null;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const selected = options.findIndex(option => option.value === value);
  const groups: { label?: string; options: { option: DropdownOption<T>; index: number }[] }[] = [];
  options.forEach((option, index) => {
    if (!groups.length || groups[groups.length - 1].label !== option.group) groups.push({ label: option.group, options: [] });
    groups[groups.length - 1].options.push({ option, index });
  });
  return <Select.Root value={selected < 0 ? "" : String(selected)} disabled={disabled}
    onValueChange={key => { const option = options[Number(key)]; if (option && option.value !== value) onChange(option.value); }}>
    <Select.Trigger className={`dropdown-button ${className}`} aria-label={label}>
      <Select.Value placeholder={placeholder ?? ""} /><Select.Icon><ChevronDown size={13} /></Select.Icon>
    </Select.Trigger>
    <Select.Portal><Select.Content className="graphite-select" position="popper" sideOffset={4} collisionPadding={8}>
      <Select.ScrollUpButton className="graphite-select-scroll"><ChevronUp size={13} /></Select.ScrollUpButton>
      <Select.Viewport>
        {groups.map((group, index) => <Select.Group key={index}>
          {group.label && <Select.Label className="dropdown-group">{group.label}</Select.Label>}
          {group.options.map(({ option, index }) => <Select.Item key={index} value={String(index)} className="dropdown-option">
            <Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator><Check size={13} /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Group>)}
      </Select.Viewport>
      <Select.ScrollDownButton className="graphite-select-scroll"><ChevronDown size={13} /></Select.ScrollDownButton>
    </Select.Content></Select.Portal>
  </Select.Root>;
}
