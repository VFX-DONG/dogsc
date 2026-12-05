import { useEffect, useState, type MouseEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t } from "../i18n";

const native = () => "__TAURI_INTERNALS__" in window;
function report(error: unknown) { window.dispatchEvent(new CustomEvent("dogsc-window-error", { detail: String(error) })); }
/** Only empty header space starts a native drag; fields and buttons stay interactive. */
export function dragWindow(event: MouseEvent<HTMLElement>) {
  if (!native() || event.button !== 0 || (event.target as Element).closest("button,input,select,textarea,a,[role=button],[data-no-drag]")) return;
  event.preventDefault();
  const win = getCurrentWindow();
  void (event.detail === 2 ? win.toggleMaximize() : win.startDragging()).catch(report);
}
export default function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!native()) return;
    let alive = true;
    const win = getCurrentWindow();
    const refresh = () => void win.isMaximized().then(value => { if (alive) setMaximized(value); }).catch(report);
    refresh();
    const off = win.onResized(refresh);
    return () => { alive = false; void off.then(stop => stop()).catch(report); };
  }, []);
  const act = (action: "minimize" | "toggleMaximize" | "close") => { if (native()) void getCurrentWindow()[action]().catch(report); };
  return <div className="window-controls" data-no-drag>
    <button type="button" aria-label={t("最小化")} title={t("最小化")} onClick={() => act("minimize")}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg></button>
    <button type="button" aria-label={t(maximized ? "还原窗口" : "最大化")} title={t(maximized ? "还原窗口" : "最大化")} onClick={() => act("toggleMaximize")}><svg viewBox="0 0 16 16" aria-hidden="true">{maximized ? <path d="M5 5V3h8v8h-2M3 5h8v8H3z" /> : <path d="M3.5 3.5h9v9h-9z" />}</svg></button>
    <button type="button" className="window-close" aria-label={t("关闭窗口")} title={t("关闭窗口")} onClick={() => act("close")}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9" /></svg></button>
  </div>;
}
