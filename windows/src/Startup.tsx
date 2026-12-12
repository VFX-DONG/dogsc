import { useEffect, useState, type ComponentType } from "react";
import StartupScreen from "./StartupScreen";
import useLanguage from "./i18n/useLanguage";
import { invoke } from "@tauri-apps/api/core";
import { applyUiScale, setUiScale, useUiScale } from "./ui/uiScale";

/** Choose the window before loading the project hub or the editor. */
export default function Startup() {
  useLanguage();
  const view = new URLSearchParams(location.search).get("view");
  const uiScale = useUiScale();
  useEffect(() => { if (!view) applyUiScale(uiScale); }, [view, uiScale]);
  useEffect(() => {
    const theme = localStorage.getItem("dogsc-theme") || "dark";
    const media = matchMedia("(prefers-color-scheme: dark)");
    document.documentElement.dataset.theme = theme === "system" ? (media.matches ? "dark" : "light") : theme;
    if (view || !("__TAURI_INTERNALS__" in window)) return;
    let active = true;
    void invoke<{ uiScale?: number; theme?: string }>("load_preferences").then(p => {
      if (!active) return;
      if (p.uiScale !== undefined) setUiScale(p.uiScale, false);
      if (p.theme && !localStorage.getItem("dogsc-theme")) {
        localStorage.setItem("dogsc-theme", p.theme);
        document.documentElement.dataset.theme = p.theme === "system" ? (media.matches ? "dark" : "light") : p.theme;
      }
    }).catch(console.error);
    return () => { active = false; };
  }, [view]);
  const [WindowView, setWindowView] = useState<ComponentType | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError("");
    const loaded = view === "capture-frame" ? import("./CaptureFrame")
      : view === "region" ? import("./RegionSelector")
      : view === "monitor" ? import("./MonitorApp")
      : view === "ui-kit" ? import("./ui/inspector/InspectorShowcase")
      : view === "recorder" || view === "memo" ? import("./App")
      : import("./ProjectStartup");
    void loaded.then(module => { if (active) setWindowView(() => module.default); })
      .catch(error => { if (active) setError(String(error)); });
    return () => { active = false; };
  }, [view, retry]);
  if (WindowView) return <WindowView />;
  if (view && !error) return null;
  return <StartupScreen error={error} onRetry={() => setRetry(value => value + 1)} />;
}
