import { DropdownMenu } from "radix-ui";
import { MoreHorizontal } from "lucide-react";
import { t } from "../i18n";
export default function ToolbarActions({ items }: { items: { label: string; disabled?: boolean; action: () => void }[] }) {
  return <DropdownMenu.Root><DropdownMenu.Trigger asChild><button type="button" className="icon-button" title={t("更多操作")} aria-label={t("更多操作")}><MoreHorizontal size={18} /></button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="graphite-menu toolbar-actions" align="end" sideOffset={6} collisionPadding={8}>
      {items.map(item => <DropdownMenu.Item key={item.label} className="toolbar-action" disabled={item.disabled} onSelect={item.action}>{item.label}</DropdownMenu.Item>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
