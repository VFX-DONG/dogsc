import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  Camera,
  Check,
  ChevronRight,
  Circle,
  Crop,
  Mic,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Square,
  StickyNote,
  Volume2,
  X,
  AppWindow,
  Gauge,
} from "lucide-react";
import type { CaptureSource, Device } from "./model";
import { t } from "./i18n";
import "./recorder.css";

export interface RecorderConfig {
  sourceId: string;
  sourceKind: "display" | "window" | "region";
  fps: number;
  systemAudio: boolean;
  microphone: string | null;
  camera: string | null;
  region?: { x: number; y: number; width: number; height: number };
  /** Extra displays recorded together with `sourceId` (screen group). */
  screens?: string[];
  windowCornerRadius?: number | null;
}
export interface RecorderPanelProps {
  config: RecorderConfig;
  onConfigChange: (next: RecorderConfig) => void | Promise<void>;
  sources: CaptureSource[];
  devices: Device[];
  recording: boolean;
  paused: boolean;
  elapsed: number;
  busy?: boolean;
  error?: string;
  capabilities?: {
    captureAvailable?: boolean;
    systemAudio?: boolean;
    microphone?: boolean;
    camera?: boolean;
    pauseSupported?: boolean;
  };
  onStart: () => void | Promise<void>;
  onPauseToggle: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  /** Delete the recording without processing it (asks for a second click). */
  onDiscard?: () => void | Promise<void>;
  onMarker: () => void | Promise<void>;
  onMemo: () => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  onClose: () => void | Promise<void>;
  onRegionSelect: (sourceId: string) => void | Promise<void>;
  onExpandedChange?: (expanded: boolean, recording?: boolean) => void;
}
type MenuPage =
  | "display"
  | "window"
  | "region"
  | "microphone"
  | "systemAudio"
  | "camera"
  | "fps";
const menuItems = [
  { id: "display", name: "显示器", icon: Monitor },
  { id: "window", name: "窗口", icon: AppWindow },
  { id: "region", name: "区域", icon: Crop },
  { id: "microphone", name: "麦克风", icon: Mic },
  { id: "systemAudio", name: "系统声音", icon: Volume2 },
  { id: "camera", name: "摄像头", icon: Camera },
  { id: "fps", name: "帧率", icon: Gauge },
] as const;
const timerText = (elapsed: number) => {
  const seconds = Math.max(0, Math.floor(elapsed || 0));
  const minutes = Math.floor(seconds / 60);
  return `${minutes.toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
};

function Choice({
  selected,
  busy,
  disabled,
  title,
  detail,
  onClick,
}: {
  selected?: boolean;
  busy?: boolean;
  disabled?: boolean;
  title: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`recorder-choice ${selected ? "is-selected" : ""}`}
      role="menuitemradio"
      aria-checked={!!selected}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <span className="recorder-choice-text">
        <span>{title}</span>
        {detail && <small>{detail}</small>}
      </span>
      {selected && <Check size={16} />}
    </button>
  );
}

export function RecorderSettingsList({
  config,
  sources,
  devices,
  capabilities = {},
  busy,
  onSelect,
  onMemo,
  activePage,
  onEnterSubmenu,
}: Pick<
  RecorderPanelProps,
  "config" | "sources" | "devices" | "capabilities" | "busy"
> & {
  onSelect: (page: MenuPage) => void;
  onMemo: () => void;
  activePage?: MenuPage | null;
  onEnterSubmenu?: (page: MenuPage) => void;
}) {
  const audioDevices = devices.filter((d) => d.kind === "audio");
  const videoDevices = devices.filter((d) => d.kind === "video");
  const microphoneAvailable =
    capabilities.microphone !== false && audioDevices.length > 0;
  const cameraAvailable =
    capabilities.camera !== false && videoDevices.length > 0;
  const activeSource = sources.find(
    (s) =>
      s.id === config.sourceId &&
      s.kind ===
        (config.sourceKind === "region" ? "display" : config.sourceKind),
  );
  const deviceLabel = (kind: "microphone" | "camera") => {
    const device = config[kind];
    const list = kind === "microphone" ? audioDevices : videoDevices;
    if (!(kind === "microphone" ? microphoneAvailable : cameraAvailable))
      return t("不可用");
    if (!device) return t("关闭");
    return list.some((d) => d.name === device) ? device : t("设备不可用");
  };
  const summary = (id: MenuPage) => {
    if (id === "microphone" || id === "camera") return deviceLabel(id);
    if (id === "systemAudio")
      return capabilities.systemAudio === false
        ? t("不可用")
        : config.systemAudio
          ? t("开启")
          : t("关闭");
    if (id === "fps") return `${config.fps} fps`;
    if (config.sourceKind !== id) return "";
    if (id === "region")
      return config.region
        ? `${config.region.width} × ${config.region.height}`
        : t("待框选");
    return activeSource?.name || t("采集源不可用");
  };

  return (
    <>
      {menuItems.map((item) => (
        <button
          key={item.id}
          className={`recorder-menu-item ${activePage === item.id ? "is-active" : ""}`}
          role="menuitem"
          data-menu-page={item.id}
          aria-haspopup="menu"
          aria-expanded={activePage === item.id}
          aria-controls="recorder-submenu"
          onPointerEnter={() => onSelect(item.id)}
          onFocus={() => onSelect(item.id)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              event.preventDefault();
              event.stopPropagation();
              onSelect(item.id);
              onEnterSubmenu?.(item.id);
            }
          }}
          onClick={() => onSelect(item.id)}
        >
          <item.icon size={17} />
          <span>{t(item.name)}</span>
          <small title={summary(item.id)}>{summary(item.id)}</small>
          <ChevronRight size={15} />
        </button>
      ))}
      <button
        className="recorder-menu-item"
        role="menuitem"
        disabled={busy}
        onClick={() => onMemo()}
      >
        <StickyNote size={17} />
        <span>{t("备忘录")}</span>
        <small>{t("打开悬浮便笺")}</small>
        <ChevronRight size={15} />
      </button>
    </>
  );
}

export default function RecorderPanel(props: RecorderPanelProps) {
  const {
    config,
    sources,
    devices,
    recording,
    paused,
    capabilities = {},
  } = props;
  const [expanded, setExpanded] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const menuArea = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelLeave = () => {
    if (leaveTimer.current !== null) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  };
  const closeMenu = () => {
    cancelLeave();
    setExpanded(false);
    setPage(null);
  };
  useEffect(() => () => cancelLeave(), []);
  const [page, setPage] = useState<MenuPage | null>(null);
  const [pending, setPending] = useState(false);
  const [localError, setLocalError] = useState("");
  const [dismissedError, setDismissedError] = useState("");
  const busy = props.busy || pending;
  const readOnly = recording;
  const error =
    localError || (props.error !== dismissedError ? props.error : "");
  const audioDevices = devices.filter((d) => d.kind === "audio");
  const videoDevices = devices.filter((d) => d.kind === "video");
  const activeSource = sources.find(
    (s) =>
      s.id === config.sourceId &&
      s.kind ===
        (config.sourceKind === "region" ? "display" : config.sourceKind),
  );
  const microphoneAvailable =
    capabilities.microphone !== false && audioDevices.length > 0;
  const cameraAvailable =
    capabilities.camera !== false && videoDevices.length > 0;
  const expandedWithError = expanded || !!error;
  useEffect(() => {
    props.onExpandedChange?.(expandedWithError, recording);
  }, [expandedWithError, recording, props.onExpandedChange]);

  // Discard needs a second click within 3 seconds.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  useEffect(() => {
    if (!confirmDiscard) return;
    const timer = setTimeout(() => setConfirmDiscard(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmDiscard]);
  useEffect(() => { if (!recording) setConfirmDiscard(false); }, [recording]);
  async function run(action: () => void | Promise<void>) {
    if (busy) return;
    setPending(true);
    setLocalError("");
    try {
      await action();
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  const update = (patch: Partial<RecorderConfig>) => {
    if (readOnly) return;
    const next = { ...config, ...patch };
    if (next.sourceKind !== "region") delete next.region;
    // Only whole displays form a screen group, never with the main display itself.
    const screens = next.sourceKind === "display" ? (next.screens || []).filter(id => id !== next.sourceId) : [];
    if (screens.length) next.screens = screens; else delete next.screens;
    return run(() => props.onConfigChange(next));
  };
  const toggleScreen = (id: string) => {
    const screens = config.screens || [];
    update({ screens: screens.includes(id) ? screens.filter(item => item !== id) : [...screens, id] });
  };
  const selectedDevices = page === "camera" ? videoDevices : audioDevices;
  const sourceChoices = sources.filter(
    (s) => s.kind === (page === "window" ? "window" : "display"),
  );
  return (
    <div
      className={`recorder-shell ${recording ? "is-recording" : "is-idle"}${error ? " has-error" : ""}`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          event.stopPropagation();
          closeMenu();
          settingsButton.current?.focus();
        }
      }}
    >
      <div
        className="recorder-bar"
        aria-label={t("录制控制")}
        data-tauri-drag-region
      >
        <div
          className={`recorder-clock ${recording ? (paused ? "is-paused" : "is-recording") : ""}`}
          data-tauri-drag-region
          title={paused ? t("录制已暂停") : recording ? t("正在录制") : t("准备录制")}
        >
          <span className="recorder-dot" data-tauri-drag-region />
          <span data-tauri-drag-region>
            {timerText(recording ? props.elapsed : 0)}
          </span>
        </div>
        <span className="recorder-divider" data-tauri-drag-region />
        {recording ? (
          <button
            className="recorder-action recorder-record-control"
            disabled={busy || capabilities.pauseSupported === false}
            onClick={() => void run(props.onPauseToggle)}
            title={
              capabilities.pauseSupported === false
                ? t("当前录制环境不支持暂停")
                : paused
                  ? t("继续录制")
                  : t("暂停录制")
            }
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
            {paused ? t("继续") : t("暂停")}
          </button>
        ) : (
          <button
            className="recorder-action recorder-start recorder-record-control"
            disabled={
              busy ||
              capabilities.captureAvailable === false ||
              !activeSource ||
              (config.sourceKind === "region" && !config.region)
            }
            onClick={() => void run(props.onStart)}
          >
            <Circle size={15} fill="currentColor" />
            {t("开始")}
          </button>
        )}
        <button
          ref={settingsButton}
          className={`recorder-icon ${expanded ? "is-active" : ""}`}
          aria-label={t("录制设置")}
          title={t("录制设置")}
          aria-expanded={expanded}
          onClick={() => {
            cancelLeave();
            setExpanded(!expanded);
            setPage(null);
          }}
        >
          <Settings size={18} />
        </button>
        <button
          className="recorder-icon"
          aria-label={t("添加录制书签")}
          title={recording ? t("添加书签 · Ctrl Alt M") : t("开始录制后可添加书签")}
          disabled={busy || !recording || paused}
          onClick={() => void run(props.onMarker)}
        >
          <Bookmark size={18} />
        </button>
        {recording && props.onDiscard && (
          <button
            className={`recorder-action recorder-discard${confirmDiscard ? " is-confirming" : ""}`}
            disabled={busy}
            title={confirmDiscard ? t("再次点击确认：删除本次录制，不保存") : t("放弃本次录制")}
            onClick={() => {
              if (!confirmDiscard) {
                setConfirmDiscard(true);
                return;
              }
              setConfirmDiscard(false);
              void run(props.onDiscard!);
            }}
          >
            {confirmDiscard ? t("确认放弃") : t("放弃")}
          </button>
        )}
        {recording ? (
          <button
            className="recorder-action recorder-stop"
            disabled={busy}
            onClick={() => void run(props.onStop)}
          >
            <Square size={12} fill="currentColor" />
            {t("结束")}
          </button>
        ) : (
          <button
            className="recorder-icon"
            aria-label={t("关闭录制器")}
            title={t("关闭")}
            disabled={busy}
            onClick={() => void run(props.onClose)}
          >
            <X size={18} />
          </button>
        )}
      </div>
      {expanded && (
        <div
          className="recorder-menu-area"
          ref={menuArea}
          onPointerEnter={cancelLeave}
          onPointerLeave={() => {
            cancelLeave();
            leaveTimer.current = setTimeout(closeMenu, 150);
          }}
          onKeyDown={(event) => {
            const target = event.target as HTMLElement;
            if (
              event.key === "ArrowLeft" &&
              target.closest(".recorder-submenu")
            ) {
              event.preventDefault();
              event.stopPropagation();
              menuArea.current
                ?.querySelector<HTMLButtonElement>(`[data-menu-page="${page}"]`)
                ?.focus();
              setPage(null);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              const menu = target.closest('[role="menu"]');
              if (!menu) return;
              const items = Array.from(
                menu.querySelectorAll<HTMLButtonElement>(
                  "button:not(:disabled)",
                ),
              );
              const index = items.indexOf(target as HTMLButtonElement);
              if (index >= 0 && items.length) {
                event.preventDefault();
                event.stopPropagation();
                items[
                  (index +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    items.length) %
                    items.length
                ]?.focus();
              }
            }
          }}
        >
          <section
            className="recorder-menu recorder-main-menu"
            aria-label={t("录制设置菜单")}
          >
            <header className="recorder-menu-header">
              <strong>{t("录制设置")}</strong>
              {props.onRefresh && (
                <button
                  className="recorder-icon small"
                  aria-label={t("刷新采集源和设备")}
                  title={t("刷新采集源和设备")}
                  disabled={busy || readOnly}
                  onClick={() => void run(props.onRefresh!)}
                >
                  <RefreshCw
                    size={15}
                    className={busy ? "recorder-spin" : ""}
                  />
                </button>
              )}
            </header>
            <div
              className="recorder-menu-content"
              role="menu"
              aria-label={t("录制设置分类")}
            >
              <RecorderSettingsList
                config={config}
                sources={sources}
                devices={devices}
                capabilities={capabilities}
                busy={busy}
                activePage={page}
                onSelect={setPage}
                onEnterSubmenu={() => {
                  requestAnimationFrame(() =>
                    menuArea.current
                      ?.querySelector<HTMLButtonElement>(
                        ".recorder-submenu button:not(:disabled)",
                      )
                      ?.focus(),
                  );
                }}
                onMemo={() => void run(props.onMemo)}
              />
            </div>
            <footer className="recorder-menu-footer">
              {readOnly
                ? t("本次录制设置已锁定，暂停时也不可修改；结束后可调整。")
                : t("设置自动记住，可连续调整。")}
            </footer>
          </section>
          {page && (
            <section
              className="recorder-menu recorder-submenu"
              aria-label={t(menuItems.find((item) => item.id === page)?.name ?? "")}
            >
              <header className="recorder-menu-header">
                <strong>
                  {t(menuItems.find((item) => item.id === page)?.name ?? "")}
                </strong>
                <small>{readOnly ? t("录制期间只读") : t("选择后继续设置")}</small>
              </header>
              <div
                className="recorder-menu-content"
                role="menu"
                id="recorder-submenu"
                aria-label={t(menuItems.find((item) => item.id === page)?.name ?? "")}
              >
                {(page === "display" ||
                  page === "window" ||
                  page === "region") && (
                  <>
                    {sourceChoices.length ? (
                      sourceChoices.map((source) => (
                        <Choice
                          busy={busy}
                          key={source.id}
                          title={source.name}
                          detail={
                            page === "region"
                              ? t("{width} × {height} · 在此显示器框选", { width: source.width, height: source.height })
                              : source.width > 0
                                ? `${source.width} × ${source.height}`
                                : undefined
                          }
                          selected={
                            config.sourceKind === page &&
                            config.sourceId === source.id
                          }
                          disabled={
                            readOnly || capabilities.captureAvailable === false
                          }
                          onClick={() => {
                            if (readOnly) return;
                            if (page === "region") {
                              void run(() => props.onRegionSelect(source.id));
                            } else
                              void update({
                                sourceKind: page!,
                                sourceId: source.id,
                              });
                          }}
                        />
                      ))
                    ) : (
                      <div className="recorder-empty">
                        {page === "window"
                          ? t("没有可采集的窗口")
                          : t("没有可用显示器")}
                        <small>{t("请刷新列表后重试。")}</small>
                      </div>
                    )}
                    {page === "display" && config.sourceKind === "display" && sourceChoices.length > 1 && (
                      <div className="recorder-screen-group" role="group" aria-label={t("同时录制其他显示器")}>
                        <p className="recorder-inline-note">{t("同时录制：勾选的显示器与主显示器同步录制，剪辑时作为一个屏幕组并排呈现。")}</p>
                        {sourceChoices.filter(source => source.id !== config.sourceId).map(source => (
                          <button key={source.id} type="button" role="menuitemcheckbox"
                            className={`recorder-choice ${config.screens?.includes(source.id) ? "is-selected" : ""}`}
                            aria-checked={!!config.screens?.includes(source.id)}
                            disabled={busy || readOnly || capabilities.captureAvailable === false || (!config.screens?.includes(source.id) && (config.screens?.length || 0) >= 3)}
                            onClick={() => toggleScreen(source.id)}>
                            <span className="recorder-choice-text">
                              <span>{t("同时录制 {name}", { name: source.name })}</span>
                              <small>{source.width} × {source.height}</small>
                            </span>
                            {config.screens?.includes(source.id) && <Check size={16} />}
                          </button>
                        ))}
                      </div>
                    )}
                    {(page === "window" || page === "region") && <div className="recorder-inline-note">
                      <label>{t("透明圆角")} <select aria-label={t("透明圆角")} disabled={busy || recording} value={config.windowCornerRadius == null ? 'auto' : config.windowCornerRadius === 0 ? 'square' : 'custom'} onChange={e=>void update({windowCornerRadius:e.target.value==='auto'?null:e.target.value==='square'?0:12})}>
                        <option value="auto">{t("自动识别")}</option><option value="square">{t("直角")}</option><option value="custom">{t("自定义圆角")}</option>
                      </select></label>
                      {!!config.windowCornerRadius && <input aria-label={t("圆角像素")} type="number" min={0} max={256} step="any" value={config.windowCornerRadius} disabled={busy || recording} onChange={e=>{const n=Number(e.target.value);if(Number.isFinite(n)&&n>=0&&n<=256)void update({windowCornerRadius:n});}}/>}
                      <p>{t("自动识别标准窗口圆角；自绘窗口可手动调整。按住Alt暂时关闭吸附。")}</p>
                    </div>}
                    {page === "region" && config.region && (
                      <p className="recorder-inline-note">
                        {t("当前区域 {width} × {height}，选择显示器可重新框选。", { width: config.region.width, height: config.region.height })}
                      </p>
                    )}
                  </>
                )}
                {(page === "microphone" || page === "camera") && (
                  <>
                    <Choice
                      busy={busy}
                      title={t("关闭")}
                      selected={!config[page]}
                      disabled={readOnly}
                      onClick={() => void update({ [page]: null })}
                    />
                    {selectedDevices.length &&
                    (page === "microphone"
                      ? microphoneAvailable
                      : cameraAvailable) ? (
                      selectedDevices.map((device) => (
                        <Choice
                          busy={busy}
                          key={device.id}
                          title={device.name}
                          selected={config[page] === device.name}
                          disabled={readOnly}
                          onClick={() => void update({ [page]: device.name })}
                        />
                      ))
                    ) : (
                      <div className="recorder-empty">
                        {page === "microphone"
                          ? t("没有可用的麦克风")
                          : t("没有可用的摄像头")}
                        <small>{t("连接设备后刷新列表。")}</small>
                      </div>
                    )}
                    {!!config[page] &&
                      !selectedDevices.some(
                        (device) => device.name === config[page],
                      ) && (
                        <p className="recorder-inline-note">
                          {t("之前选择的设备已不可用，请重新选择或关闭。")}
                        </p>
                      )}
                  </>
                )}
                {page === "systemAudio" && (
                  <>
                    <Choice
                      busy={busy}
                      title={t("开启系统声音")}
                      detail={t("录下电脑正在播放的声音")}
                      selected={
                        config.systemAudio && capabilities.systemAudio !== false
                      }
                      disabled={readOnly || capabilities.systemAudio === false}
                      onClick={() => void update({ systemAudio: true })}
                    />
                    <Choice
                      busy={busy}
                      title={t("关闭系统声音")}
                      selected={!config.systemAudio}
                      disabled={readOnly}
                      onClick={() => void update({ systemAudio: false })}
                    />
                    {capabilities.systemAudio === false && (
                      <p className="recorder-inline-note">
                        {t("当前环境无法采集系统声音。")}
                      </p>
                    )}
                  </>
                )}
                {page === "fps" && (
                  <>
                    {[24, 25, 30, 50, 60].map((fps) => (
                      <Choice
                        busy={busy}
                        key={fps}
                        title={`${fps} fps`}
                        detail={
                          fps === 30
                            ? t("日常录屏")
                            : fps >= 50
                              ? t("更流畅的动态画面")
                              : t("较小的文件体积")
                        }
                        selected={config.fps === fps}
                        disabled={recording}
                        onClick={() => void update({ fps })}
                      />
                    ))}
                    {recording && (
                      <p className="recorder-inline-note">
                        {t("帧率在本次录制中固定，结束后可调整。")}
                      </p>
                    )}
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      )}
      {error && (
        <div className="recorder-error" role="alert">
          <span className="error-details">{error}</span>
          <button
            className="recorder-icon small"
            aria-label={t("收起错误详情")}
            onClick={() => {
              setLocalError("");
              setDismissedError(props.error || "");
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
