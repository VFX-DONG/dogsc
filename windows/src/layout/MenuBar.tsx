import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { t } from "../i18n";

export type MenuItem =
  | { type?: "item"; id: string; label: string; shortcut?: string; checked?: boolean; disabled?: boolean; onSelect: () => void }
  | { type: "separator"; id: string }
  | { type: "submenu"; id: string; label: string; disabled?: boolean; items: MenuItem[] };
export interface MenuDefinition { id: string; label: string; items: MenuItem[] }

const actionable = (item: MenuItem) => item.type !== "separator" && !item.disabled;

function MenuList({ items, onClose, onCloseAll, depth = 0, labelledBy }: { items: MenuItem[]; onClose: () => void; onCloseAll?: () => void; depth?: number; labelledBy?: string }) {
  const closeAll = onCloseAll || onClose;
  const [submenu, setSubmenu] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (depth > 0) (listRef.current?.querySelector("[role^=menuitem]:not([aria-disabled=true])") as HTMLElement | null)?.focus(); }, [depth]);
  const focusSibling = (from: HTMLElement, step: number) => {
    const entries = [...(listRef.current?.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]:not([aria-disabled=true])") || [])];
    const index = entries.indexOf(from);
    entries[(index + step + entries.length) % entries.length]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, item: MenuItem) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); event.stopPropagation(); focusSibling(event.currentTarget, event.key === "ArrowDown" ? 1 : -1); }
    else if (event.key === "ArrowRight" && item.type === "submenu" && !item.disabled) { event.preventDefault(); event.stopPropagation(); setSubmenu(item.id); }
    else if (event.key === "ArrowLeft" && depth > 0) { event.preventDefault(); event.stopPropagation(); (listRef.current?.parentElement?.querySelector(":scope > [role=menuitem]") as HTMLElement | null)?.focus(); onClose(); }
  };
  return (
    <div ref={listRef} className={`menu-list depth-${depth}`} role="menu" aria-labelledby={labelledBy}>
      {items.map(item => {
        if (item.type === "separator") return <div key={item.id} className="menu-separator" role="separator" />;
        if (item.type === "submenu") return (
          <div key={item.id} className="menu-submenu" onPointerEnter={() => !item.disabled && setSubmenu(item.id)} onPointerLeave={() => setSubmenu(value => value === item.id ? null : value)}>
            <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={submenu === item.id} aria-disabled={item.disabled || undefined}
              onClick={() => !item.disabled && setSubmenu(value => value === item.id ? null : item.id)} onKeyDown={event => onKeyDown(event, item)}>
              <span className="menu-check" /><span className="menu-label">{item.label}</span><ChevronRight size={13} />
            </button>
            {submenu === item.id && <MenuList items={item.items} depth={depth + 1} onClose={() => setSubmenu(null)} onCloseAll={closeAll} />}
          </div>
        );
        return (
          <button key={item.id} type="button" role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            onClick={() => { if (item.disabled) return; closeAll(); item.onSelect(); }} onKeyDown={event => onKeyDown(event, item)}>
            <span className="menu-check">{item.checked && <Check size={13} />}</span>
            <span className="menu-label">{item.label}</span>
            {item.shortcut && <kbd>{item.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

/** Application menu strip above the editor toolbar. */
export default function MenuBar({ menus, children, closeSignal }: { menus: MenuDefinition[]; children?: ReactNode; closeSignal?: unknown }) {
  const [open, setOpen] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(null), [closeSignal]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!barRef.current?.contains(event.target as Node)) setOpen(null); };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation();
      const id = open; setOpen(null);
      (barRef.current?.querySelector(`[data-menu-trigger="${id}"]`) as HTMLElement | null)?.focus();
    };
    const blur = () => setOpen(null);
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", escape, true); window.removeEventListener("blur", blur); };
  }, [open]);
  useEffect(() => {
    if (open) (barRef.current?.querySelector(`.menubar-menu.open > .menu-list > [role^=menuitem]:not([aria-disabled=true])`) as HTMLElement | null)?.focus();
  }, [open]);
  const move = (step: number) => {
    const index = menus.findIndex(menu => menu.id === open);
    const next = menus[(index + step + menus.length) % menus.length];
    setOpen(next.id);
  };
  return (
    <div className="menubar-region">
      <div ref={barRef} className="menubar" role="menubar" aria-label={t("菜单栏")}
        onKeyDown={event => {
          if (!open) return;
          if (event.key === "ArrowRight" && !(event.target as HTMLElement).closest(".menu-submenu")) { event.preventDefault(); move(1); }
          if (event.key === "ArrowLeft" && !(event.target as HTMLElement).closest(".menu-list.depth-1")) { event.preventDefault(); move(-1); }
        }}>
        {menus.map(menu => (
          <div key={menu.id} className={`menubar-menu ${open === menu.id ? "open" : ""}`}>
            <button type="button" id={`menu-${menu.id}`} data-menu-trigger={menu.id} role="menuitem" aria-haspopup="menu" aria-expanded={open === menu.id}
              onClick={() => setOpen(value => value === menu.id ? null : menu.id)}
              onPointerEnter={() => { if (open && open !== menu.id) setOpen(menu.id); }}
              onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") { event.preventDefault(); setOpen(menu.id); } }}>
              {menu.label}
            </button>
            {open === menu.id && <MenuList items={menu.items.filter(item => item.type === "separator" || actionable(item) || item.disabled)} labelledBy={`menu-${menu.id}`} onClose={() => setOpen(null)} />}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}
