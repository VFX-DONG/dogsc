import { t } from "./i18n";
import "./startup-screen.css";
import WindowControls, { dragWindow } from "./ui/WindowControls";

export default function StartupScreen({ message = "正在加载项目列表…", error, onRetry }: { message?: string; error?: string; onRetry?: () => void }) {
  return <div className="startup-cover" role={error ? "alert" : "status"}>
    <header className="startup-window-header" onMouseDown={dragWindow}><strong>DogSC · {t("项目管理")}</strong><WindowControls /></header>
    <p>{error || t(message)}</p>
    {error ? <button type="button" onClick={onRetry}>{t("重试")}</button> : <div className="startup-progress" />}
  </div>;
}
