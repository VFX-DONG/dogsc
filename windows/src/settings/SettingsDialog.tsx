import { useState, type ReactNode } from "react";
import { Tabs, Switch } from "radix-ui";
import {
  Bug, ChevronRight, Code2, Coffee, Compass, ExternalLink, FileVideo, FolderOpen, Info, Keyboard, Languages,
  LayoutPanelTop, LoaderCircle, Monitor, Moon, RefreshCw, Settings, SlidersHorizontal, Sun, type LucideIcon,
} from "lucide-react";
import { t, type LanguagePreference } from "../i18n";
import { Dialog } from "../ui/primitives";
import { APP_EDITION, APP_NAME, APP_VERSION, ISSUES_URL, REPOSITORY_URL, UPSTREAM_URL } from "../appInfo";
import type { UpdateResult } from "./updates";
import "./settings.css";
import { UI_SCALE_OPTIONS } from "../ui/uiScale";

export type SettingsTab = "general" | "editor" | "shortcuts" | "about";
export type ThemePreference = "system" | "light" | "dark";
export interface UpdateState { checking: boolean; automatic: boolean; result?: UpdateResult; error?: string }

const tabs: { id: SettingsTab; label: string; icon: LucideIcon }[] = [
  { id: "general", label: "通用", icon: Settings },
  { id: "editor", label: "编辑器", icon: SlidersHorizontal },
  { id: "shortcuts", label: "快捷键", icon: Keyboard },
  { id: "about", label: "关于", icon: Info },
];

export const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "Ctrl + U", action: "监视器模式" },
  { keys: "Space", action: "播放 / 暂停" },
  { keys: "← →", action: "逐帧前进 / 后退" },
  { keys: "Shift + ← →", action: "前进 / 后退 1 秒" },
  { keys: "Home / End", action: "跳到开头 / 结尾" },
  { keys: "I / O", action: "设置工作区入点 / 出点（播放与导出范围）" },
  { keys: "Alt + X", action: "清除工作区范围" },
  { keys: "[ / ]", action: "将当前片段剪辑入点 / 出点裁至播放头" },
  { keys: "S", action: "分割片段" },
  { keys: "F", action: "在播放头插入定格帧 (2秒)" },
  { keys: "Delete / Backspace", action: "删除并留空" },
  { keys: "Shift + Delete", action: "波纹删除" },
  { keys: "M", action: "添加书签" },
  { keys: "T", action: "添加字幕" },
  { keys: "Ctrl + A", action: "全选片段" },
  { keys: "Ctrl + C", action: "复制所选片段或效果" },
  { keys: "Ctrl + V", action: "粘贴片段或效果" },
  { keys: "Ctrl + Shift + V", action: "粘贴效果属性" },
  { keys: "Ctrl + S", action: "保存项目" },
  { keys: "Ctrl + O", action: "导入视频" },
  { keys: "Ctrl + Z", action: "撤销" },
  { keys: "Ctrl + Shift + Z / Ctrl + Y", action: "重做" },
  { keys: "Alt + ← →", action: "移动所选片段位置" },
  { keys: "Alt + 拖动", action: "拖动复制片段或效果" },
  { keys: "Ctrl / Alt + 滚轮", action: "缩放时间线" },
  { keys: "Shift + 滚轮", action: "横向滚动时间线" },
  { keys: "Ctrl + Alt + M", action: "录制中添加标记" },
  { keys: "Esc", action: "关闭弹层或退出工具" },
];

function Row({ icon: Icon, title, detail, children }: { icon: LucideIcon; title: ReactNode; detail?: string; children?: ReactNode }) {
  return (
    <div className="settings-row">
      <Icon size={18} className="settings-row-icon" />
      <div className="settings-row-text"><strong>{title}</strong>{detail && <small>{detail}</small>}</div>
      {children && <div className="settings-row-controls">{children}</div>}
    </div>
  );
}

function LinkRow({ icon: Icon, title, detail, onClick, chevron = false }: { icon: LucideIcon; title: string; detail?: string; onClick: () => void; chevron?: boolean }) {
  const Trailing = chevron ? ChevronRight : ExternalLink;
  return (
    <button type="button" className="settings-row settings-link-row" onClick={onClick}>
      <Icon size={18} className="settings-row-icon" />
      <div className="settings-row-text"><strong>{title}</strong>{detail && <small>{detail}</small>}</div>
      <Trailing size={15} className="settings-link-trailing" />
    </button>
  );
}

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <Switch.Root checked={checked} onCheckedChange={onChange} aria-label={label} disabled={disabled} className="settings-toggle"><Switch.Thumb /></Switch.Root>;
}

function Card({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
  return (
    <section className="settings-card-group">
      {title && <h3>{title}</h3>}
      <div className="settings-card">{children}</div>
      {footer && <p className="settings-card-footer">{footer}</p>}
    </section>
  );
}

function formatBytes(size: number) {
  return size > 0 ? `${(size / 1024 / 1024).toFixed(1)} MB` : "";
}

export function updateSummary(update: UpdateState) {
  const result = update.result;
  if (update.error) return update.error;
  if (update.checking) return t("正在检查 GitHub Releases…");
  if (result?.status === "available") return t("发现新版本 {version}", { version: result.release.version });
  if (result?.status === "current") return result.latest ? t("已是最新版本（最新发布 {version}）", { version: result.latest.version }) : t("已是最新版本，尚无 Windows 发布版");
  return update.automatic ? t("每天自动检查 GitHub Releases；发现新版后打开下载页面手动安装。") : t("自动检查已关闭；仍可随时手动检查。");
}

export default function SettingsDialog(props: {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  native: boolean;
  recording: boolean;
  defaultDirectory: string;
  currentProject: string;
  onChooseDirectory: () => void;
  onSwitchProject: () => void;
  recoveries: { directory: string; partCount: number; modifiedAt?: number; sizeBytes?: number; recovered?: boolean }[];
  onRecover: (directory: string) => void;
  onDiscardRecoveries?: (directories: string[]) => Promise<void>;
  onReplayGuide: () => void;
  theme: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
  language: LanguagePreference;
  onLanguageChange: (language: LanguagePreference) => void;
  onResetLayout: () => void;
  uiScale: number;
  onUiScaleChange: (value: number) => void;
  layoutOptions: { id: string; label: string; checked: boolean; onChange: () => void }[];
  showTimelineCache: boolean;
  onTimelineCacheChange: (value: boolean) => void;
  onOpenDiagnostics: () => void;
  mediaEngine: "ready" | "checking" | "browser";
  update: UpdateState;
  onCheckUpdate: () => void;
  onAutomaticUpdateChange: (value: boolean) => void;
  onOpenUrl: (url: string) => void;
  onOpenSupport: () => void;
}) {
  const { tab, update } = props;
  const [layoutReset, setLayoutReset] = useState(false);
  const result = update.result;
  return (
    <Dialog title={t("设置")} subtitle={`${APP_NAME} for ${APP_EDITION} · ${APP_VERSION}`} icon={Settings} onClose={props.onClose} className="settings-dialog">
      <Tabs.Root className="graphite-settings-content" value={tab} onValueChange={value => props.onTabChange(value as SettingsTab)}>
      <Tabs.List className="settings-tabs" aria-label={t("设置分类")}>
        {tabs.map(({ id, label, icon: Icon }) => (
          <Tabs.Trigger key={id} value={id} className={tab === id ? "selected" : ""}>
            <Icon size={15} />{t(label)}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <Tabs.Content className="settings-pages" value={tab} key={tab}>
        {tab === "general" && <>
          <Card title={t("存储")}>
            <Row icon={FolderOpen} title={t("临时项目目录")} detail={props.defaultDirectory || t("系统视频文件夹 / DogSC")}>
              <button className="settings-pill" onClick={props.onChooseDirectory}>{t("更改…")}</button>
            </Row>
            <div className="settings-divider" />
            <Row icon={FileVideo} title={t("当前项目")} detail={props.currentProject || t("尚未选择项目")}>
              <button className="settings-pill" disabled={props.recording} onClick={props.onSwitchProject}>{t("创建或切换")}</button>
            </Row>
          </Card>
          <p className="settings-note">{t("临时项目自动命名并保存在此处。修改默认位置不会移动已有项目。")}</p>
          {props.recoveries.length > 0 && (
            <RecoveryCard recoveries={props.recoveries} onRecover={props.onRecover} onDiscard={props.onDiscardRecoveries} />
          )}
          <Card title={t("引导")}>
            <Row icon={Compass} title={t("首次使用引导")} detail={t("重看启动动画与功能教学")}>
              <button className="settings-pill" disabled={props.recording} onClick={props.onReplayGuide}>{t("重新开始")}</button>
            </Row>
          </Card>
          <Card title={t("运行状态")}>
            <Row icon={Monitor} title={t("运行环境")} detail={props.native ? t("Windows 桌面应用") : t("浏览器界面预览")} />
            <div className="settings-divider" />
            <Row icon={RefreshCw} title={t("媒体引擎")} detail={props.mediaEngine === "ready" ? t("已就绪") : props.mediaEngine === "checking" ? t("检查中 / 未配置") : t("桌面应用可用")} />
          </Card>
        </>}
        {tab === "editor" && <>
          <Card title={t("界面外观")}>
            <Row icon={Sun} title={t("外观偏好")}>
              <div className="settings-segmented" role="radiogroup" aria-label={t("外观偏好")}>
                {([["system", "跟随系统", Monitor], ["light", "浅色", Sun], ["dark", "深色", Moon]] as const).map(([value, label, Icon]) => (
                  <button key={value} type="button" role="radio" aria-checked={props.theme === value} className={props.theme === value ? "selected" : ""} onClick={() => props.onThemeChange(value)}><Icon size={13} />{t(label)}</button>
                ))}
              </div>
            </Row>
            <div className="settings-divider" />
            <Row icon={Monitor} title={t("界面大小")} detail={t("立即调整文字、按钮和面板大小，不改变导出画面。") }>
              <select className="settings-scale" aria-label={t("界面大小")} value={props.uiScale} onChange={event => props.onUiScaleChange(Number(event.target.value))}>
                {UI_SCALE_OPTIONS.map(value => <option key={value} value={value}>{value}%{value === 100 ? " · " + t("默认") : ""}</option>)}
              </select>
              <button className="settings-pill" disabled={props.uiScale === 100} onClick={() => props.onUiScaleChange(100)}>{t("重置")}</button>
            </Row>
            <div className="settings-divider" />
            <Row icon={Languages} title={t("界面语言")} detail={t("更改立即生效，录制条与备忘录同步切换。")}>
              <div className="settings-segmented" role="radiogroup" aria-label={t("界面语言")}>
                {([["system", "跟随系统"], ["zh", "简体中文"], ["en", "English"]] as const).map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={props.language === value} className={props.language === value ? "selected" : ""} onClick={() => props.onLanguageChange(value)}>{value === "system" ? t(label) : label}</button>
                ))}
              </div>
            </Row>
          </Card>
          <Card title={t("编辑窗口布局")}>
            <Row icon={LayoutPanelTop} title={t("区域布局")} detail={layoutReset ? t("已恢复默认区域与尺寸") : t("选择要显示的面板，随时可以恢复默认布局。")}>
              <button className="settings-pill" onClick={() => { props.onResetLayout(); setLayoutReset(true); }}>{layoutReset ? t("已重置") : t("重置布局")}</button>
            </Row>
            {props.layoutOptions.map(option => <Row key={option.id} icon={LayoutPanelTop} title={option.label}><Toggle label={option.label} checked={option.checked} onChange={option.onChange} /></Row>)}
            <Row icon={Monitor} title={t("显示时间轴缓存范围")}><Toggle label={t("显示时间轴缓存范围")} checked={props.showTimelineCache} onChange={props.onTimelineCacheChange} /></Row>
          </Card>
        </>}
        {tab === "shortcuts" && (
          <Card title={t("快捷键速查")}>
            <div className="settings-shortcuts">
              {SHORTCUTS.map(item => <div key={item.keys}><span>{t(item.action)}</span><kbd>{t(item.keys)}</kbd></div>)}
            </div>
          </Card>
        )}
        {tab === "about" && <>
          <Card>
            <div className="settings-identity">
              <img src="/brand/app-icon.png" alt="" width={56} height={56} />
              <div>
                <strong>{APP_NAME}</strong>
                <span className="settings-version">{APP_EDITION} {APP_VERSION}</span>
                <p>{t("丝滑、优雅的高性能屏幕录制工具")}</p>
              </div>
            </div>
            <div className="settings-divider" />
            <Row icon={RefreshCw} title={t("自动检查更新")} detail={updateSummary(update)}>
              <button className="settings-pill" disabled={update.checking || !props.native} title={props.native ? undefined : t("浏览器预览不检查更新")} onClick={props.onCheckUpdate}>
                {update.checking && <LoaderCircle size={13} className="spin" />}{t("检查更新")}
              </button>
              <Toggle checked={update.automatic} label={t("自动检查更新")} onChange={props.onAutomaticUpdateChange} />
            </Row>
            {result?.status === "available" && (
              <div className="settings-update-available">
                <div>
                  <strong>{result.release.name}</strong>
                  <small>{[result.release.publishedAt && new Date(result.release.publishedAt).toLocaleDateString(), result.release.installer && `${result.release.installer.name} ${formatBytes(result.release.installer.size)}`].filter(Boolean).join(" · ")}</small>
                  {result.release.notes && <pre>{result.release.notes.slice(0, 1200)}</pre>}
                </div>
                <button className="button primary" onClick={() => props.onOpenUrl(result.release.url)}><ExternalLink size={15} />{t("打开下载页面")}</button>
              </div>
            )}
          </Card>
          <p className="settings-note">{t("Windows 测试版尚未签名，不会自动替换安装文件。下载新安装包后运行即可覆盖安装，项目与设置会保留。")}</p>
          <Card title={t("开源与支持")}>
            <LinkRow icon={Code2} title={t("Windows 移植版源码 (GitHub)")} detail={REPOSITORY_URL.replace("https://", "")} onClick={() => props.onOpenUrl(REPOSITORY_URL)} />
            <div className="settings-divider" />
            <LinkRow icon={Code2} title={t("DogSC 原版源码 (macOS)")} detail={UPSTREAM_URL.replace("https://", "")} onClick={() => props.onOpenUrl(UPSTREAM_URL)} />
            <div className="settings-divider" />
            <LinkRow icon={Bug} title={t("录制诊断报告…")} detail={t("查看录制日志与运行信息")} onClick={props.onOpenDiagnostics} />
            <div className="settings-divider" />
            <LinkRow icon={Bug} title={t("反馈与建议")} detail={t("提交 Issue、Bug 反馈或新功能想法")} onClick={() => props.onOpenUrl(ISSUES_URL)} />
            <div className="settings-divider" />
            <LinkRow icon={Coffee} title={t("自愿赞赏支持")} detail={t("请原作者喝杯咖啡")} chevron onClick={props.onOpenSupport} />
          </Card>
        </>}
      </Tabs.Content>
      </Tabs.Root>
      <footer>
        <span className="fine-print">{t("沿用 DogSC 的录制与剪辑体验")}</span>
        <button className="button primary" onClick={props.onClose}>{t("完成")}</button>
      </footer>
    </Dialog>
  );
}

/** Voluntary-support sheet with the original author's appreciation code. */
export function SupportSheet({ onClose }: { onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <Dialog title={t("请我喝杯咖啡")} icon={Coffee} onClose={onClose} className="support-sheet">
        {failed ? <div className="support-fallback">{t("赞赏码暂时无法显示")}</div>
          : <img src="/support/appreciation-code.jpg" alt={t("赞赏码")} title={t("使用手机扫描图片中的赞赏码")} onError={() => setFailed(true)} />}
        <p>{t("免费开源 · 自愿支持")}</p>
    </Dialog>
  );
}

type RecoveryItem = { directory: string; partCount: number; modifiedAt?: number; sizeBytes?: number; recovered?: boolean };
function recoverySize(bytes?: number) {
  if (!bytes) return "";
  return bytes >= 1 << 30 ? `${(bytes / (1 << 30)).toFixed(1)} GB` : `${Math.max(0.1, bytes / (1 << 20)).toFixed(1)} MB`;
}
function recoveryDate(ms?: number) {
  if (!ms) return "";
  const d = new Date(ms), pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Interrupted recordings: recover one, or select several and delete them (two-step confirm). */
function RecoveryCard({ recoveries, onRecover, onDiscard }: {
  recoveries: RecoveryItem[];
  onRecover: (directory: string) => void;
  onDiscard?: (directories: string[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = selected.filter(directory => recoveries.some(item => item.directory === directory));
  const all = live.length === recoveries.length;
  const toggle = (directory: string) => { setConfirming(false); setSelected(value => value.includes(directory) ? value.filter(item => item !== directory) : [...value, directory]); };
  const discard = async (directories: string[]) => {
    if (!onDiscard || !directories.length) return;
    setBusy(true);
    try { await onDiscard(directories); setSelected(value => value.filter(item => !directories.includes(item))); }
    finally { setBusy(false); setConfirming(false); }
  };
  return (
    <Card title={t("恢复中断的录制")}>
      {onDiscard && (
        <div className="recovery-toolbar">
          <label className="recovery-check"><input type="checkbox" checked={all} onChange={() => { setConfirming(false); setSelected(all ? [] : recoveries.map(item => item.directory)); }} />{t("全选")}</label>
          {recoveries.some(item => item.recovered) && (
            <button className="settings-link" onClick={() => { setConfirming(false); setSelected(recoveries.filter(item => item.recovered).map(item => item.directory)); }}>{t("选择已恢复的")}</button>
          )}
          <span className="recovery-spacer" />
          {confirming ? (
            <>
              <button className="settings-pill" disabled={busy} onClick={() => setConfirming(false)}>{t("取消")}</button>
              <button className="settings-pill danger" disabled={busy} onClick={() => void discard(live)}>{t("确认删除 {count} 项", { count: live.length })}</button>
            </>
          ) : (
            <button className="settings-pill" disabled={!live.length || busy} onClick={() => setConfirming(true)}>{t("删除所选 ({count})", { count: live.length })}</button>
          )}
        </div>
      )}
      {recoveries.map((recovery, index) => (
        <Row key={recovery.directory} icon={FileVideo}
          title={<span className="recovery-title">
            {onDiscard && <input type="checkbox" aria-label={t("选择录制 {n}", { n: index + 1 })} checked={live.includes(recovery.directory)} onChange={() => toggle(recovery.directory)} />}
            {recoveryDate(recovery.modifiedAt) || t("录制 {n}", { n: index + 1 })}
            {recovery.recovered && <em className="recovery-badge">{t("已恢复")}</em>}
          </span>}
          detail={[t("{count} 个片段", { count: recovery.partCount }), recoverySize(recovery.sizeBytes)].filter(Boolean).join(" · ")}>
          <button className="settings-pill" disabled={busy} onClick={() => onRecover(recovery.directory)}>{recovery.recovered ? t("再次恢复") : t("恢复")}</button>
        </Row>
      ))}
      <p className="settings-note recovery-note">{t("恢复后原始片段仍会保留作为备份；删除后无法找回。")}</p>
    </Card>
  );
}
