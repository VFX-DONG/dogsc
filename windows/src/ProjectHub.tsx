import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  ArrowLeft, Clock3, Film, FolderOpen, FolderSearch, LoaderCircle, MoreHorizontal, Pencil, Plus, Search, Trash2, Video, X,
} from "lucide-react";
import { DEFAULT_FORMAT, FORMAT_PRESETS, FPS_OPTIONS, formatRatioLabel, loadCustomPresets, normalizeFormat, type ProjectFormat } from "./projectFormat";
import { t } from "./i18n";
import { Dropdown } from "./ui/Dropdown";
import "./project-hub.css";

export interface ProjectSummary {
  id: string;
  name: string;
  directory: string;
  temporary: boolean;
  lastOpenedAt: number;
  modifiedAt: number;
  available: boolean;
  recent: boolean;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  duration?: number | null;
  recordings: number;
}
export interface NewProjectOptions { name: string; directory: string; format: ProjectFormat }
export interface ProjectHubProps {
  projects: ProjectSummary[];
  loading?: boolean;
  currentId?: string;
  defaultDirectory?: string;
  native: boolean;
  /** Present when an editor session exists: the hub can return to it. */
  onClose?: () => void;
  onOpen: (project: ProjectSummary) => Promise<void>;
  onCreate: (options: NewProjectOptions) => Promise<void>;
  onTemporary: () => Promise<void>;
  onBrowseProject: () => Promise<void>;
  onBrowseDirectory: () => Promise<string | null>;
  onRename: (project: ProjectSummary, name: string) => Promise<void>;
  onForget: (project: ProjectSummary) => Promise<void>;
  onTrash: (project: ProjectSummary) => Promise<void>;
  onReveal: (project: ProjectSummary) => Promise<void>;
  /** Cover frame and preview video of a project (native only). */
  loadCover?: (project: ProjectSummary) => Promise<{ cover: string; video: string; duration: number } | null>;
}

/** Filter by name or folder and keep the most recently modified first. */
export function filterProjects(projects: ProjectSummary[], query: string) {
  const needle = query.trim().toLowerCase();
  return projects
    .filter(project => !needle || project.name.toLowerCase().includes(needle) || project.directory.toLowerCase().includes(needle))
    .sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
}

export function projectFormatText(project: Pick<ProjectSummary, "width" | "height" | "fps">) {
  if (!project.width || !project.height) return t("尚无时间线");
  return `${project.width} × ${project.height}${project.fps ? ` · ${Math.round(project.fps)} fps` : ""}`;
}

export function relativeTime(at: number, now = Date.now()) {
  if (!at) return "—";
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return t("刚刚");
  if (minutes < 60) return t("{count} 分钟前", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("{count} 小时前", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("{count} 天前", { count: days });
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function durationText(seconds?: number | null) {
  if (!seconds || seconds <= 0) return "";
  const total = Math.round(seconds), m = Math.floor(total / 60), s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Startup project manager, modelled on DaVinci Resolve's project manager. */
export default function ProjectHub(props: ProjectHubProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [menu, setMenu] = useState<{ project: ProjectSummary; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirmTrash, setConfirmTrash] = useState<ProjectSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const rows = useMemo(() => filterProjects(props.projects, query), [props.projects, query]);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => { rootRef.current?.focus(); }, []);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("blur", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("blur", close); };
  }, [menu]);
  async function run(key: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(key); setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(""); }
  }
  const open = (project: ProjectSummary) => {
    if (!project.available) { setError(t("找不到项目文件夹：{path}", { path: project.directory })); return; }
    void run(`open:${project.id}`, () => props.onOpen(project));
  };
  return (
    <div className="project-hub" ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t("项目管理")}
      onKeyDown={event => {
        if (event.key === "Escape" && !renaming && !creating && !confirmTrash && props.onClose) { event.preventDefault(); props.onClose(); }
      }}>
      <header className="project-hub-header">
        <div className="project-hub-brand"><Film size={18} /><strong>DogSC</strong><span>{t("项目管理")}</span></div>
        <label className="project-hub-search">
          <Search size={14} />
          <input aria-label={t("搜索项目")} placeholder={t("搜索项目")} value={query} onChange={event => setQuery(event.target.value)} />
          {query && <button type="button" aria-label={t("清除搜索")} onClick={() => setQuery("")}><X size={12} /></button>}
        </label>
        {props.onClose && (
          <button type="button" className="button subtle" onClick={props.onClose}><ArrowLeft size={14} />{t("返回编辑器")}</button>
        )}
      </header>
      <div className="project-hub-actions">
        <button type="button" className="project-hub-action primary" disabled={!!busy} onClick={() => setCreating(true)}>
          <Plus size={20} /><strong>{t("新建项目")}</strong><small>{t("设置名称、位置与项目格式")}</small>
        </button>
        <button type="button" className="project-hub-action" disabled={!!busy} onClick={() => void run("temporary", props.onTemporary)}>
          {busy === "temporary" ? <LoaderCircle size={20} className="spin" /> : <Video size={20} />}
          <strong>{t("临时录制")}</strong><small>{t("自动创建临时项目并打开录制条")}</small>
        </button>
        <button type="button" className="project-hub-action" disabled={!!busy || !props.native} onClick={() => void run("browse", props.onBrowseProject)}>
          <FolderSearch size={20} /><strong>{t("打开其他位置")}</strong><small>{t("选择已有的 DogSC 项目文件夹")}</small>
        </button>
      </div>
      {error && <p className="project-hub-error" role="alert">{error}<button type="button" aria-label={t("关闭")} onClick={() => setError("")}><X size={12} /></button></p>}
      <section className="project-hub-list" aria-label={t("项目列表")}>
        <h2>{t("项目")} <span>{rows.length}</span>{props.loading && <LoaderCircle size={13} className="spin" />}</h2>
        {!rows.length ? (
          <div className="project-hub-empty">
            <Clock3 size={26} />
            <p>{query ? t("没有匹配的项目") : props.native ? t("还没有项目。新建一个项目，或直接开始临时录制。") : t("浏览器预览不读取本机项目，可使用临时录制进入编辑器。")}</p>
          </div>
        ) : (
          <div className="project-hub-grid" role="listbox" aria-label={t("项目")}>
            {rows.map(project => {
              const ratio = project.width && project.height ? project.width / project.height : 16 / 9;
              const isRenaming = renaming?.id === project.id;
              return (
                <div key={project.id + project.directory} role="option" aria-selected={selected === project.id} tabIndex={0}
                  className={`project-card ${selected === project.id ? "selected" : ""} ${project.available ? "" : "unavailable"}`}
                  title={displayPath(project.directory)}
                  onClick={() => setSelected(project.id)}
                  onDoubleClick={() => !isRenaming && open(project)}
                  onKeyDown={event => { if (event.key === "Enter" && !isRenaming) open(project); if (event.key === "F2") setRenaming({ id: project.id, name: project.name }); }}
                  onContextMenu={event => { event.preventDefault(); setSelected(project.id); setMenu({ project, x: event.clientX, y: event.clientY }); }}>
                  <div className="project-card-thumb">
                    <ProjectPreview project={project} loadCover={props.loadCover} fallback={
                      <span className="project-card-frame" style={{ aspectRatio: String(Math.min(3, Math.max(0.4, ratio))) }}>
                        {project.width && project.height ? formatRatioLabel({ width: project.width, height: project.height }) : <Film size={18} />}
                      </span>
                    } />
                    {durationText(project.duration) && <span className="project-card-duration">{durationText(project.duration)}</span>}
                    {busy === `open:${project.id}` && <span className="project-card-busy"><LoaderCircle size={18} className="spin" /></span>}
                    <button type="button" className="project-card-more" aria-label={t("更多操作")}
                      onPointerDown={event => event.stopPropagation()}
                      onClick={event => { event.stopPropagation(); const r = event.currentTarget.getBoundingClientRect(); setMenu({ project, x: r.left, y: r.bottom + 4 }); }}>
                      <MoreHorizontal size={14} />
                    </button>
                  </div>
                  {isRenaming ? (
                    <form onSubmit={event => {
                      event.preventDefault();
                      const name = renaming.name.trim();
                      setRenaming(null);
                      if (name && name !== project.name) void run(`rename:${project.id}`, () => props.onRename(project, name));
                    }}>
                      <input className="project-card-rename" aria-label={t("项目名称")} autoFocus value={renaming.name} maxLength={120}
                        onChange={event => setRenaming({ id: project.id, name: event.target.value })}
                        onBlur={event => event.currentTarget.form?.requestSubmit()}
                        onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setRenaming(null); } }} />
                    </form>
                  ) : (
                    <strong className="project-card-name">{project.name}</strong>
                  )}
                  <span className="project-card-meta">
                    {project.available ? projectFormatText(project) : t("找不到文件夹")}
                    {project.temporary && <em>{t("临时")}</em>}
                    {project.id === props.currentId && <em className="current">{t("当前")}</em>}
                  </span>
                  <span className="project-card-time">{relativeTime(project.modifiedAt)}{project.recordings ? ` · ${t("{count} 段录制", { count: project.recordings })}` : ""}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>
      {menu && (
        <div className="project-hub-menu" role="menu" style={{ left: Math.min(menu.x, window.innerWidth - 220), top: Math.min(menu.y, window.innerHeight - 200) }}
          onPointerDown={event => event.stopPropagation()}>
          <button role="menuitem" disabled={!menu.project.available} onClick={() => { setMenu(null); open(menu.project); }}><FolderOpen size={13} />{t("打开")}</button>
          <button role="menuitem" disabled={!menu.project.available} onClick={() => { setMenu(null); setRenaming({ id: menu.project.id, name: menu.project.name }); }}><Pencil size={13} />{t("重命名")}</button>
          <button role="menuitem" disabled={!menu.project.available || !props.native} onClick={() => { setMenu(null); void run("reveal", () => props.onReveal(menu.project)); }}><FolderSearch size={13} />{t("在资源管理器中显示")}</button>
          <hr />
          <button role="menuitem" disabled={!menu.project.recent} onClick={() => { setMenu(null); void run("forget", () => props.onForget(menu.project)); }}><X size={13} />{t("从最近列表中移除")}</button>
          <button role="menuitem" className="danger" disabled={!menu.project.available || !props.native || menu.project.id === props.currentId}
            onClick={() => { setMenu(null); setConfirmTrash(menu.project); }}><Trash2 size={13} />{t("移到回收站…")}</button>
        </div>
      )}
      {confirmTrash && (
        <div className="project-hub-sheet" role="alertdialog" aria-label={t("移到回收站")}>
          <div>
            <h3>{t("将「{name}」移到回收站？", { name: confirmTrash.name })}</h3>
            <p>{t("整个项目文件夹（含录制素材）会移到 Windows 回收站，可从回收站还原。")}</p>
            <code>{confirmTrash.directory}</code>
            <footer>
              <button type="button" className="button" autoFocus onClick={() => setConfirmTrash(null)}>{t("取消")}</button>
              <button type="button" className="button danger" onClick={() => { const target = confirmTrash; setConfirmTrash(null); void run("trash", () => props.onTrash(target)); }}>{t("移到回收站")}</button>
            </footer>
          </div>
        </div>
      )}
      {creating && (
        <NewProjectSheet defaultDirectory={props.defaultDirectory || ""} locations={commonLocations(props.defaultDirectory || "", props.projects)}
          native={props.native} busy={busy === "create"}
          onBrowseDirectory={props.onBrowseDirectory}
          onCancel={() => setCreating(false)}
          onCreate={options => run("create", async () => { await props.onCreate(options); setCreating(false); })} />
      )}
    </div>
  );
}

/** Cover frame; hovering plays the first video, moving across the card scrubs it. */
function ProjectPreview({ project, loadCover, fallback }: {
  project: ProjectSummary;
  loadCover?: ProjectHubProps["loadCover"];
  fallback: ReactNode;
}) {
  const [cover, setCover] = useState<{ cover: string; video: string; duration: number } | null>(null);
  const [hover, setHover] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const resume = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    let active = true;
    if (project.available && loadCover) void loadCover(project).then(value => { if (active) setCover(value); }).catch(() => {});
    return () => { active = false; };
  }, [project.directory, project.modifiedAt]);
  if (!cover) return <>{fallback}</>;
  return (
    <span className="project-card-preview"
      onPointerEnter={() => { setHover(true); }}
      onPointerLeave={() => { setHover(false); if (resume.current) clearTimeout(resume.current); }}
      onPointerMove={event => {
        const element = video.current;
        if (!element || !cover.duration) return;
        const r = event.currentTarget.getBoundingClientRect();
        element.currentTime = Math.max(0, Math.min(0.999, (event.clientX - r.left) / r.width)) * cover.duration;
        element.pause();
        if (resume.current) clearTimeout(resume.current);
        resume.current = setTimeout(() => void element.play().catch(() => {}), 400);
      }}>
      <img src={convertFileSrc(cover.cover)} alt="" draggable={false} />
      {hover && <video ref={video} src={convertFileSrc(cover.video)} muted autoPlay loop playsInline preload="auto" />}
    </span>
  );
}

/** Windows paths without the `\\?\` verbatim prefix, for display and comparison. */
export function displayPath(path: string) {
  return path.replace(/^\\\\\?\\/, "");
}
/** Default folder first, then the folders holding recent projects. */
export function commonLocations(defaultDirectory: string, projects: Pick<ProjectSummary, "directory">[]) {
  const result: string[] = [];
  const add = (path: string) => {
    const clean = displayPath(path).replace(/[\\/]+$/, "");
    if (clean && !result.some(item => item.toLowerCase() === clean.toLowerCase())) result.push(clean);
  };
  add(defaultDirectory);
  for (const project of projects) add(displayPath(project.directory).replace(/[\\/][^\\/]+$/, ""));
  return result.slice(0, 8);
}

function NewProjectSheet({ defaultDirectory, locations, native, busy, onBrowseDirectory, onCancel, onCreate }: {
  defaultDirectory: string; locations: string[]; native: boolean; busy: boolean;
  onBrowseDirectory: () => Promise<string | null>; onCancel: () => void; onCreate: (options: NewProjectOptions) => void;
}) {
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState(displayPath(defaultDirectory));
  const [browsed, setBrowsed] = useState<string[]>([]);
  const choices = [...new Set([...locations, ...browsed])];
  const presets = useMemo(() => [...FORMAT_PRESETS, ...loadCustomPresets()], []);
  const [presetId, setPresetId] = useState("qhd");
  const [fps, setFps] = useState(DEFAULT_FORMAT.fps);
  const preset = presets.find(item => item.id === presetId) || FORMAT_PRESETS[1];
  const format = normalizeFormat({ width: preset.width, height: preset.height, fps }) || DEFAULT_FORMAT;
  return (
    <div className="project-hub-sheet" role="dialog" aria-label={t("新建项目")}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onCancel(); } }}>
      <form onSubmit={event => { event.preventDefault(); if (name.trim()) onCreate({ name: name.trim(), directory, format }); }}>
        <h3>{t("新建项目")}</h3>
        <label>{t("项目名称")}<input autoFocus maxLength={120} value={name} placeholder={t("例如：产品演示")} onChange={event => setName(event.target.value)} /></label>
        <div className="project-hub-field">{t("保存位置")}
          <span className="project-hub-path">
            <Dropdown label={t("保存位置")} value={directory || null} placeholder={t("默认项目目录")} className="grow"
              options={choices.map((path, index) => ({ value: path, label: path, group: index === 0 && path === displayPath(defaultDirectory) ? t("默认目录") : t("常用位置") }))}
              onChange={setDirectory} />
            <button type="button" className="button" disabled={!native} onClick={async () => {
              const path = await onBrowseDirectory();
              if (path) { const clean = displayPath(path); setBrowsed(items => [...items, clean]); setDirectory(clean); }
            }}>{t("浏览…")}</button>
          </span>
        </div>
        <div className="project-hub-field">{t("项目格式")}
          <span className="project-hub-format">
            <Dropdown label={t("项目格式")} value={presetId} className="grow"
              options={presets.map(item => ({ value: item.id, group: t(item.group), label: `${t(item.name)} · ${item.width}×${item.height}${item.custom ? ` · ${item.fps}fps` : ""}` }))}
              onChange={id => { setPresetId(id); const next = presets.find(item => item.id === id); if (next?.custom) setFps(next.fps); }} />
            <Dropdown label={t("帧率")} value={fps} className="fps"
              options={FPS_OPTIONS.map(value => ({ value: value as number, label: `${value} fps` }))}
              onChange={setFps} />
          </span>
        </div>
        <p className="fine-print">{t("项目格式之后可在右侧画面栏随时修改。")}</p>
        <footer>
          <button type="button" className="button" onClick={onCancel}>{t("取消")}</button>
          <button type="submit" className="button primary" disabled={busy || !name.trim()}>{busy && <LoaderCircle size={13} className="spin" />}{t("创建并打开")}</button>
        </footer>
      </form>
    </div>
  );
}
