import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Clock3,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  Sparkles,
  X,
} from "lucide-react";
import { t } from "./i18n";
import "./recorder.css";

export interface WorkspaceProject {
  id: string;
  name: string;
  directory: string;
  temporary: boolean;
  lastOpenedAt: number;
}
export interface ProjectChooserProps {
  recent: WorkspaceProject[];
  defaultDirectory?: string;
  busy?: boolean;
  error?: string;
  onCreate: (options: {
    name: string;
    directory: string;
  }) => void | Promise<void>;
  onBrowseDirectory: () => Promise<string | null>;
  onChoose: (project: WorkspaceProject) => void | Promise<void>;
  onBrowseProject: () => void | Promise<void>;
  onTemporary: () => void | Promise<void>;
  onCancel: () => void;
}
export default function ProjectChooser(props: ProjectChooserProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<"home" | "new" | "recent">("home");
  const [name, setName] = useState("");
  const [directory, setDirectory] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const targetDirectory = directory || props.defaultDirectory || "";
  const busy = props.busy || pending;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  async function run(action: () => void | Promise<void>) {
    if (busy) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      className="project-chooser"
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-chooser-title"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) props.onCancel();
        }
        if (event.key === "Tab") {
          const elements = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
            ),
          );
          const first = elements[0],
            last = elements.at(-1);
          if (!first) {
            event.preventDefault();
            return;
          }
          if (
            event.shiftKey &&
            (document.activeElement === first ||
              document.activeElement === event.currentTarget)
          ) {
            event.preventDefault();
            last?.focus();
          } else if (
            !event.shiftKey &&
            (document.activeElement === last ||
              document.activeElement === event.currentTarget)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }}
    >
      <header className="project-chooser-header">
        <div>
          {page !== "home" && (
            <button
              className="recorder-icon"
              aria-label={t("返回项目选择")}
              disabled={busy}
              onClick={() => {
                setPage("home");
                setError("");
              }}
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <span>
            <strong id="project-chooser-title">
              {page === "new"
                ? t("新建项目")
                : page === "recent"
                  ? t("最近项目")
                  : t("选择项目")}
            </strong>
            <small>
              {page === "new"
                ? t("给新项目取个名字")
                : page === "recent"
                  ? t("继续已有项目，或浏览本机文件夹")
                  : t("视频与工程会保存在同一个项目目录")}
            </small>
          </span>
        </div>
        <button
          className="recorder-icon"
          aria-label={t("取消项目选择")}
          disabled={busy}
          onClick={props.onCancel}
        >
          <X size={18} />
        </button>
      </header>
      {page === "home" && (
        <div className="project-chooser-options">
          <button
            disabled={busy}
            className="project-choice-card"
            onClick={() => setPage("new")}
          >
            <span className="project-choice-icon">
              <FolderPlus size={23} />
            </span>
            <span>
              <strong>{t("新建项目")}</strong>
              <small>{t("命名并选择保存位置")}</small>
            </span>
            <ArrowRight size={18} />
          </button>
          <button
            disabled={busy}
            className="project-choice-card"
            onClick={() => setPage("recent")}
          >
            <span className="project-choice-icon">
              <Clock3 size={23} />
            </span>
            <span>
              <strong>{t("最近项目")}</strong>
              <small>{t("继续整理已有录制")}</small>
            </span>
            <ArrowRight size={18} />
          </button>
          <button
            disabled={busy}
            className="project-choice-card"
            onClick={() => void run(props.onTemporary)}
          >
            <span className="project-choice-icon">
              <Sparkles size={23} />
            </span>
            <span>
              <strong>{t("临时录制")}</strong>
              <small>{t("自动命名，保存到默认位置")}</small>
            </span>
            <ArrowRight size={18} />
          </button>
          <p className="project-choice-note">
            {t("临时录制也会保留，之后可以继续编辑。")}
          </p>
        </div>
      )}
      {page === "new" && (
        <form
          className="project-create-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && targetDirectory)
              void run(() =>
                props.onCreate({
                  name: name.trim(),
                  directory: targetDirectory,
                }),
              );
          }}
        >
          <label htmlFor="workspace-project-name">{t("项目名称")}</label>
          <input
            id="workspace-project-name"
            autoFocus
            value={name}
            maxLength={100}
            placeholder={t("例如：产品演示")}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          <label htmlFor="workspace-project-directory">{t("保存位置")}</label>
          <div className="project-directory-field">
            <input
              id="workspace-project-directory"
              readOnly
              value={targetDirectory}
              placeholder={t("选择项目保存位置")}
              title={targetDirectory}
            />
            <button
              disabled={busy}
              type="button"
              onClick={() =>
                void run(async () => {
                  const selected = await props.onBrowseDirectory();
                  if (selected) setDirectory(selected);
                })
              }
            >
              <FolderOpen size={17} />
              {t("选择")}
            </button>
          </div>
          <p>{t("会在此位置创建独立项目文件夹，保存视频和编辑工程。")}</p>
          <button
            type="submit"
            className="project-primary-button"
            disabled={busy || !name.trim() || !targetDirectory}
          >
            {busy ? (
              <LoaderCircle size={17} className="recorder-spin" />
            ) : (
              <FolderPlus size={17} />
            )}
            {t("创建项目")}
          </button>
        </form>
      )}
      {page === "recent" && (
        <div className="project-recent-panel">
          <div className="project-recent-list">
            {props.recent.length ? (
              [...props.recent]
                .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
                .map((project) => (
                  <button
                    className="project-recent-item"
                    key={project.id}
                    disabled={busy}
                    onClick={() => void run(() => props.onChoose(project))}
                    title={project.directory}
                  >
                    <FolderOpen size={20} />
                    <span>
                      <strong>
                        {project.name}
                        {project.temporary && <em>{t("临时")}</em>}
                      </strong>
                      <small>{project.directory}</small>
                    </span>
                    <time
                      dateTime={new Date(project.lastOpenedAt).toISOString()}
                    >
                      {new Date(project.lastOpenedAt).toLocaleDateString(
                        "zh-CN",
                        { month: "numeric", day: "numeric" },
                      )}
                    </time>
                  </button>
                ))
            ) : (
              <div className="project-recent-empty">
                <Clock3 size={30} />
                <strong>{t("还没有最近项目")}</strong>
                <span>{t("可以浏览本机项目，或返回新建。")}</span>
              </div>
            )}
          </div>
          <button
            className="project-browse-button"
            disabled={busy}
            onClick={() => void run(props.onBrowseProject)}
          >
            <FolderOpen size={17} />
            {t("浏览项目文件夹")}
          </button>
        </div>
      )}
      {(error || props.error) && (
        <p className="project-chooser-error error-details" role="alert">
          {error || props.error}
        </p>
      )}
      <footer className="project-chooser-footer">
        <span>{busy ? t("正在准备项目…") : t("视频与工程保存在本机")}</span>
        <button disabled={busy} onClick={props.onCancel}>
          {t("取消")}
        </button>
      </footer>
    </div>
  );
}
