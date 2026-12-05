import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Monitor, RefreshCw } from "lucide-react";
import type { CaptureSettings } from "./useCaptureConfiguration";
import type { CaptureSource } from "./model";
import { t } from "./i18n";

interface MonitorTile { id: string; name: string; url: string; width: number; height: number; x: number; y: number; w: number; h: number; error?: string | null }
interface MonitorInfo {
  url: string; width: number; height: number; backend: string;
  encoder: string; fps: number; sharedCapture: boolean; error?: string;
  /** Displays recorded together, laid out as the recording will be. */
  group?: { width: number; height: number; tiles: MonitorTile[] };
}
// Serialize start/stop across unmounts: a delayed stop must never kill a newer monitor.
let monitorQueue: Promise<unknown> = Promise.resolve();
/** Label for the current capture target, including windows and custom regions. */
export function captureTargetLabel(config: CaptureSettings, sources: CaptureSource[]) {
  const source = sources.find(item => item.id === config.sourceId);
  if (config.sourceKind === "region") {
    const size = config.region ? `${config.region.width} × ${config.region.height}` : "";
    return t("自定义区域 {size} · {display}", { size, display: source?.name || config.sourceId });
  }
  return source?.name || config.sourceId;
}

export default function LiveMonitor({ config, native, visible, sourceName, onSelect, sources = [], locked = false, onSourceChange }: {
  config: CaptureSettings; native: boolean; visible: boolean; sourceName: string; onSelect: () => void;
  /** Displays offered in the header switcher. */
  sources?: CaptureSource[];
  /** Recording locks the capture target. */
  locked?: boolean;
  onSourceChange?: (displayId: string) => void;
}) {
  const [info, setInfo] = useState<MonitorInfo | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  const latest = useRef(0);
  const screens = config.sourceKind === "display" ? (config.screens || []).filter(id => id !== config.sourceId) : [];
  const options = JSON.stringify({ sourceId: config.sourceId, sourceKind: config.sourceKind, fps: config.fps, region: config.region, ...(screens.length ? { screens } : {}) });
  useEffect(() => {
    if (!native || !visible || !config.sourceId) return;
    const generation = ++latest.current;
    let disposed = false;
    setError(""); setLoaded(false); setInfo(null);
    monitorQueue = monitorQueue.catch(() => {}).then(async () => {
      if (disposed) return;
      const value = await invoke<MonitorInfo>("start_monitor", { options: JSON.parse(options) });
      if (!disposed && latest.current === generation) setInfo(value);
    }).catch(error => { if (!disposed) setError(String(error)); });
    const timer = setInterval(() => {
      if (disposed) return;
      void invoke<MonitorInfo | null>("monitor_status").then(value => {
        if (disposed) return;
        if (value?.error) setError(value.error);
      }).catch(error => { if (!disposed) setError(String(error)); });
    }, 2000);
    return () => {
      disposed = true; clearInterval(timer);
      monitorQueue = monitorQueue.catch(() => {}).then(() => invoke("stop_monitor")).catch(() => {});
    };
  }, [native, visible, options, retry]);
  if (!visible) return null;
  return <section className="live-monitor" aria-label={t("实时监看")}>
    <header><span className="live-badge">● {t("实时")}</span>
      {native && onSourceChange && sources.some(source => source.kind === "display") ? (
        <label className="live-source-switch" title={locked ? t("录制期间来源已锁定") : t("切换监看屏幕")}>
          <select aria-label={t("切换监看屏幕")} disabled={locked}
            value={config.sourceKind === "display" ? config.sourceId : "__current"}
            onChange={event => { if (event.target.value !== "__current") onSourceChange(event.target.value); }}>
            {config.sourceKind !== "display" && <option value="__current">{captureTargetLabel(config, sources)}</option>}
            {sources.filter(source => source.kind === "display").map(source => (
              <option key={source.id} value={source.id}>{source.name} · {source.width} × {source.height}</option>
            ))}
          </select>
        </label>
      ) : <span>{sourceName || t("尚未选择来源")}</span>}
      {screens.length > 0 && <span className="live-screen-names">{t("同时录制 {name}", { name: screens.map(id => sources.find(source => source.id === id)?.name || id).join("、") })}</span>}
    </header>
    <div className="live-monitor-stage">
      {info && !error && !info.group && <img className="live-monitor-picture" style={{ ["--live-ratio" as string]: info.width / Math.max(1, info.height), aspectRatio: `${info.width} / ${info.height}` }} src={info.url} alt={t("实时采集画面")} onLoad={() => setLoaded(true)} onError={() => setError(t("实时画面连接已中断，请检查采集目标后重试。"))} />}
      {info && !error && info.group && (
        <div className="live-monitor-group" style={{ aspectRatio: `${info.group.width} / ${info.group.height}`, ["--group-ratio" as string]: info.group.width / info.group.height }}>
          {info.group.tiles.map((tile, index) => {
            const style = { left: `${tile.x / info.group!.width * 100}%`, top: `${tile.y / info.group!.height * 100}%`, width: `${tile.w / info.group!.width * 100}%`, height: `${tile.h / info.group!.height * 100}%` };
            return tile.error
              ? <div key={tile.id} className="live-monitor-tile is-error" style={style}>{tile.name}: {tile.error}</div>
              : <img key={tile.id} className="live-monitor-tile" style={style} src={tile.url} alt={tile.name}
                  onLoad={index === 0 ? () => setLoaded(true) : undefined}
                  onError={index === 0 ? () => setError(t("实时画面连接已中断，请检查采集目标后重试。")) : undefined} />;
          })}
        </div>
      )}
      {(!info || error) && <div className="live-monitor-placeholder">
        <Monitor size={34} />
        <p>{error || (!native ? t("实时监看需要 Windows 桌面应用") : config.sourceId ? t("正在连接采集画面…") : t("选择显示器、窗口或区域，即可实时监看"))}</p>
        {error ? <button className="button" onClick={() => setRetry(value => value + 1)}><RefreshCw size={15} />{t("重新连接")}</button> : !config.sourceId && <button className="button" onClick={onSelect}>{t("选择录制来源")}</button>}
      </div>}
    </div>
    <footer>{info ? `${info.group ? `${info.group.width} × ${info.group.height}` : `${info.width} × ${info.height}`} · ${info.fps} FPS · ${loaded ? t("正在监看") : t("等待首帧")}` : t("监看不会开始录制")}<span>{t("时间轴操作将切回素材预览")}</span></footer>
  </section>;
}
