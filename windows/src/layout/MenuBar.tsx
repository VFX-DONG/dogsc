import { useEffect, useState, type ReactNode } from "react";
import { Menubar } from "radix-ui";
import { Check, ChevronRight } from "lucide-react";
import { t } from "../i18n";

export type MenuItem =
  | { type?: "item"; id: string; label: string; shortcut?: string; checked?: boolean; disabled?: boolean; onSelect: () => void }
  | { type: "separator"; id: string }
  | { type: "submenu"; id: string; label: string; disabled?: boolean; items: MenuItem[] };
export interface MenuDefinition { id: string; label: string; items: MenuItem[] }

function MenuItems({ items }: { items: MenuItem[] }) {
  return items.map(item => {
    if (item.type === "separator") return <Menubar.Separator key={item.id} className="menu-separator" />;
    if (item.type === "submenu") return (
      <Menubar.Sub key={item.id}>
        <Menubar.SubTrigger disabled={item.disabled} className="graphite-menu-item">
          <span className="menu-check" /><span className="menu-label">{item.label}</span><ChevronRight size={13} />
        </Menubar.SubTrigger>
        <Menubar.Portal><Menubar.SubContent className="graphite-menu" sideOffset={4} collisionPadding={8}>
          <MenuItems items={item.items} />
        </Menubar.SubContent></Menubar.Portal>
      </Menubar.Sub>
    );
    const content = <><span className="menu-check">{item.checked && <Check size={13} />}</span><span className="menu-label">{item.label}</span>{item.shortcut && <kbd>{item.shortcut}</kbd>}</>;
    return item.checked === undefined
      ? <Menubar.Item key={item.id} className="graphite-menu-item" disabled={item.disabled} onSelect={item.onSelect}>{content}</Menubar.Item>
      : <Menubar.CheckboxItem key={item.id} className="graphite-menu-item" checked={item.checked} disabled={item.disabled} onSelect={item.onSelect}>{content}</Menubar.CheckboxItem>;
  });
}

/** Radix owns menu focus, arrow navigation, typeahead and submenu dismissal. */
export default function MenuBar({ menus, children, closeSignal }: { menus: MenuDefinition[]; children?: ReactNode; closeSignal?: unknown }) {
  const [open, setOpen] = useState("");
  useEffect(() => setOpen(""), [closeSignal]);
  return <div className="menubar-region">
    <Menubar.Root className="menubar" aria-label={t("菜单栏")} value={open} onValueChange={setOpen}>
      {menus.map(menu => <Menubar.Menu key={menu.id} value={menu.id}>
        <Menubar.Trigger className="graphite-menu-trigger">{menu.label}</Menubar.Trigger>
        <Menubar.Portal><Menubar.Content className="graphite-menu" align="start" sideOffset={4} collisionPadding={8}>
          <MenuItems items={menu.items} />
        </Menubar.Content></Menubar.Portal>
      </Menubar.Menu>)}
    </Menubar.Root>
    {children}
  </div>;
}
