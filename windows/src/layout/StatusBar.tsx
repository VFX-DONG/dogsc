import type { ReactNode } from "react";
import { t } from "../i18n";

export interface StatusItem { id: string; content: ReactNode; title?: string; tone?: "normal" | "muted" | "warning" | "recording" }

/** Bottom status strip: transient state on the left, environment facts on the right. */
export default function StatusBar({ start, end }: { start: StatusItem[]; end: StatusItem[] }) {
  const render = (item: StatusItem) => (
    <span key={item.id} data-status={item.id} className={`status-item ${item.tone || "normal"}`} title={item.title}>{item.content}</span>
  );
  return (
    <footer className="status-bar" role="status" aria-label={t("状态栏")} aria-live="polite">
      <div className="status-group start">{start.map(render)}</div>
      <div className="status-group end">{end.map(render)}</div>
    </footer>
  );
}
