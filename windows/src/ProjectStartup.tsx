import { useEffect, useRef, useState, type ComponentType } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import ProjectHub, { type ProjectSummary, type TrashProjectResult } from "./ProjectHub";
import type { WorkspaceState } from "./useWorkspace";
import type { StartupRequest } from "./startupRequest";
import StartupScreen from "./StartupScreen";
import { loadProjectCover } from "./projectCovers";
import { t } from "./i18n";
import useLanguage from "./i18n/useLanguage";

// The editor is downloaded and initialized only after an explicit project action.
let editorModule: Promise<typeof import("./App")> | undefined;
function loadEditor() {
  return editorModule ??= import("./App").catch(error => { editorModule = undefined; throw error; });
}

export default function ProjectStartup() {
  useLanguage();
  const native = "__TAURI_INTERNALS__" in window;
  const [Editor, setEditor] = useState<ComponentType<{ startup?: StartupRequest }> | null>(null);
  const [request, setRequest] = useState<StartupRequest>();
  const [entering, setEntering] = useState(false);
  const [ready, setReady] = useState(!native);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceState>({ defaultDirectory: "", current: null, recent: [] });
  const generation = useRef(0);
  useEffect(() => {
    if (!native) return;
    const version = ++generation.current;
    let timer: ReturnType<typeof setTimeout>;
    setError("");
    void Promise.all([
      invoke<WorkspaceState>("get_workspace_state"),
      invoke<ProjectSummary[]>("list_workspace_projects", { quick: true }),
    ]).then(([state, rows]) => {
      if (version !== generation.current) return;
      setWorkspace(state); setProjects(rows); setReady(true);
      timer = setTimeout(() => {
        if (version !== generation.current) return;
        void invoke<ProjectSummary[]>("list_workspace_projects").then(full => {
          if (version === generation.current) setProjects(full);
        }).catch(() => {}); // The usable quick list stays available on a detail-read failure.
      }, 250);
    }).catch(e => { if (version === generation.current) setError(String(e)); });
    return () => { generation.current++; clearTimeout(timer); };
  }, [retry]);

  async function enter(next: StartupRequest) {
    ++generation.current; // Opening a project supersedes pending list enrichment.
    setError(""); setRequest(next); setEntering(true);
    try { const module = await loadEditor(); setEditor(() => module.default); }
    catch (e) { setError(String(e)); setEntering(false); }
  }
  async function refresh() {
    ++generation.current; // A late background detail response cannot undo a rename/promotion.
    const [state, rows] = await Promise.all([
      invoke<WorkspaceState>("get_workspace_state"), invoke<ProjectSummary[]>("list_workspace_projects"),
    ]);
    setWorkspace(state); setProjects(rows);
  }
  async function browse() {
    if (!native) throw Error(t("请在 Windows 桌面应用中选择目录"));
    return open({ directory: true, multiple: false, title: t("选择项目所在目录"), defaultPath: workspace.defaultDirectory || undefined });
  }
  if (Editor) return <Editor startup={request} />;
  if (entering) return <StartupScreen message="正在加载编辑器…" />;
  return <div className="project-startup">
    {error && <div className="startup-error" role="alert">{error}<button onClick={() => { setError(""); setRetry(value => value + 1); }}>{t("重试")}</button></div>}
    <ProjectHub standalone loading={!ready} native={native} projects={projects} defaultDirectory={workspace.defaultDirectory}
      onOpen={project => enter({ kind: "open", project })}
      onCreate={options => enter({ kind: "create", options })}
      onTemporary={() => enter({ kind: "temporary" })}
      onBrowseDirectory={browse}
      onBrowseProject={async () => { const directory = await browse(); if (directory) await enter({ kind: "browse", directory }); }}
      onRename={async (project, name) => { await invoke("rename_workspace_project", { directory: project.directory, name }); await refresh(); }}
      onMakePermanent={async project => { await invoke("make_workspace_project_permanent", { directory: project.directory }); await refresh(); }}
      onForget={async project => { await invoke("forget_workspace_project", { directory: project.directory }); await refresh(); }}
      onTrash={async project => { await invoke("trash_workspace_project", { directory: project.directory }); await refresh(); }}
      onTrashTemporary={async projects => {
        ++generation.current;
        const results = await invoke<TrashProjectResult[]>("trash_temporary_workspace_projects", { directories: projects.map(project => project.directory) });
        setProjects(items => items.filter(item => !results.some(result => result.directory === item.directory && !result.error)));
        await refresh().catch(console.error);
        return results;
      }}
      onReveal={project => invoke("reveal_path", { path: project.directory })}
      loadCover={native ? loadProjectCover : undefined} />
  </div>;
}
