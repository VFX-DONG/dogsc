import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface DropdownOption<T extends string | number> { value: T; label: string; group?: string }

/** Rounded, theme-aware replacement for a native select (whose popup ignores the dark theme). */
export function Dropdown<T extends string | number>({ value, options, onChange, label, disabled, placeholder, className = "" }: {
  value: T | null;
  options: DropdownOption<T>[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const selected = options.find(option => option.value === value);
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < 220 && above > below;
    const maxHeight = Math.min(360, up ? above : below);
    setPlace({ left: r.left, width: Math.max(r.width, 180), top: up ? r.top - 4 - Math.min(maxHeight, options.length * 30 + 40) : r.bottom + 4, maxHeight });
  }, [open, options.length]);
  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex(option => option.value === value)));
    const close = (event: PointerEvent) => {
      if (!list.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    const blur = () => setOpen(false);
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("blur", blur);
    window.addEventListener("resize", blur);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("blur", blur); window.removeEventListener("resize", blur); };
  }, [open]);
  useEffect(() => { if (open) list.current?.querySelector<HTMLElement>("[data-active=true]")?.scrollIntoView({ block: "nearest" }); }, [open, active]);
  const choose = (option: DropdownOption<T>) => { setOpen(false); button.current?.focus(); if (option.value !== value) onChange(option.value); };
  let lastGroup: string | undefined;
  return (
    <>
      <button ref={button} type="button" className={`dropdown-button ${className}`} aria-label={label} aria-haspopup="listbox" aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(value => !value)}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) { setOpen(true); return; }
            setActive(index => Math.max(0, Math.min(options.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))));
          } else if ((event.key === "Enter" || event.key === " ") && open) { event.preventDefault(); if (options[active]) choose(options[active]); }
          else if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        }}>
        <span>{selected?.label ?? placeholder ?? ""}</span>
        <ChevronDown size={13} />
      </button>
      {open && place && createPortal(
        <div ref={list} className="dropdown-list" role="listbox" aria-label={label}
          style={{ left: place.left, top: place.top, minWidth: place.width, maxHeight: place.maxHeight }}>
          {options.map((option, index) => {
            const heading = option.group && option.group !== lastGroup ? option.group : null;
            lastGroup = option.group;
            return (
              <div key={String(option.value)}>
                {heading && <div className="dropdown-group">{heading}</div>}
                <div role="option" aria-selected={option.value === value} data-active={index === active}
                  className={`dropdown-option ${option.group ? "grouped" : ""}`}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => choose(option)}>
                  <span>{option.label}</span>
                  {option.value === value && <Check size={13} />}
                </div>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
