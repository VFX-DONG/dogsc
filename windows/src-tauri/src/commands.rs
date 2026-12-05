use crate::capture_settings::CaptureSettings;
use crate::project_manager::{self, WorkspaceProject, WorkspaceState};
use crate::workspace::{self, EditorSession, RecordingProject, Workspace};
use dogsc_core::{Marker, Project};
use dogsc_media::{ExportOptions, MediaEngine, MediaInfo, RecordingOptions};
use serde_json::{json, Value};
use std::{
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager, State};

type Result<T> = std::result::Result<T, String>;

#[tauri::command]
pub async fn project_resources_overview(app: AppHandle, state: State<'_, Arc<AppState>>, project: Project) -> Result<crate::project_resources::Overview> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let selected = selected_project_directory(&app, &state)?;
        let root = crate::project_resources::resource_root(&project, selected.as_deref())?;
        let (overview, plan) = crate::project_resources::scan(&root, &project)?;
        *state.resource_plan.lock().map_err(|e| e.to_string())? = Some(plan);
        Ok(overview)
    }).await
}
#[tauri::command]
pub async fn cleanup_project_resources(app: AppHandle, state: State<'_, Arc<AppState>>, project: Project, token: String, ids: Vec<String>) -> Result<crate::project_resources::Cleanup> {
    let state = state.inner().clone();
    blocking(move || {
        let _recorder = require_idle_project_switch(&state)?;
        let exporting = state.export_cancel.lock().map_err(|e| e.to_string())?;
        if exporting.is_some() { return Err("请等待导出结束后清理资源。".into()) }
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let selected = selected_project_directory(&app, &state)?;
        let root = crate::project_resources::resource_root(&project, selected.as_deref())?;
        let mut plans = state.resource_plan.lock().map_err(|e| e.to_string())?;
        let plan = plans.as_ref().ok_or("请先扫描资源。")?;
        if plan.token != token || plan.root != root.canonicalize().map_err(|e|e.to_string())? { return Err("项目或清理清单已变化，请重新扫描。".into()) }
        let paths = crate::project_resources::selected(plan, &ids, &project)?;
        if paths.is_empty() { return Err("请选择需要清理的文件。".into()) }
        let cleaned = crate::project_resources::prune(&project, &paths, &root)?;
        crate::project_resources::remember_saved(&root, &project, &project)?;
        // Commit the manifest and recovery snapshot before irreversible file removal.
        let (saved, project_path) = workspace::autosave(&cleaned, None, Some(&root))?;
        let _session = state.session_lock.lock().map_err(|e| e.to_string())?;
        workspace::save_session(&session_path(&app)?, &EditorSession { project: saved.clone(), project_path: Some(project_path.clone()), time: 0.0, saved_at: workspace::epoch_millis() })?;
        let (deleted, bytes, mut failures, removed) = crate::project_resources::remove_files(&paths, plan);
        if let Err(e) = crate::project_resources::forget_deleted(&root, &removed) { failures.push(e); }
        *plans = None;
        Ok(crate::project_resources::Cleanup { project: saved, project_path, deleted, bytes, failures })
    }).await
}
#[tauri::command]
pub async fn open_project_resources(app: AppHandle, state: State<'_, Arc<AppState>>, project: Project) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let state = state.inner().clone();
    blocking(move || {
        let selected = selected_project_directory(&app, &state)?;
        let root = crate::project_resources::resource_root(&project, selected.as_deref())?;
        let media = root.join("media");
        fs::create_dir_all(&media).map_err(|e|e.to_string())?;
        app.opener().open_path(media.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
    }).await
}

pub struct AppState {
    pub resource_plan: Mutex<Option<crate::project_resources::Plan>>,
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub recorder: Mutex<MediaEngine>,
    pub export_cancel: Mutex<Option<Arc<AtomicBool>>>,
    pub markers: Mutex<Vec<Marker>>,
    pub marker_shortcut_available: AtomicBool,
    pub preferences_lock: Mutex<()>,
    pub workspace: Mutex<Workspace>,
    pub session_lock: Mutex<()>,
    pub recorder_panel_expanded: AtomicBool,
    pub recorder_panel_lock: Mutex<()>,
    pub capture_frame: crate::capture_frame::Controller,
    pub recording_transition: AtomicBool,
}
impl AppState {
    pub fn new(ffmpeg: PathBuf, ffprobe: PathBuf) -> Self {
        Self {
            recorder: Mutex::new(MediaEngine::new(&ffmpeg, &ffprobe)),
            resource_plan: Mutex::new(None),
            ffmpeg,
            ffprobe,
            export_cancel: Mutex::new(None),
            markers: Mutex::new(vec![]),
            marker_shortcut_available: AtomicBool::new(false),
            preferences_lock: Mutex::new(()),
            workspace: Mutex::new(Workspace::default()),
            session_lock: Mutex::new(()),
            recorder_panel_expanded: AtomicBool::new(false),
            recorder_panel_lock: Mutex::new(()),
            capture_frame: crate::capture_frame::Controller::default(),
            recording_transition: AtomicBool::new(false),
        }
    }
    pub(crate) fn engine(&self) -> MediaEngine {
        MediaEngine::new(&self.ffmpeg, &self.ffprobe)
    }
}
struct RecordingTransition<'a>(&'a AtomicBool);
impl<'a> RecordingTransition<'a> {
    fn begin(state: &'a AppState) -> Result<Self> {
        state
            .recording_transition
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| "录制正在启动或保存，请稍候。")?;
        Ok(Self(&state.recording_transition))
    }
}
impl Drop for RecordingTransition<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}
fn preferences_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("preferences.json"))
}
fn session_path(app: &AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("editor-session.json"))
}
fn selected_project_directory(app: &AppHandle, state: &AppState) -> Result<Option<PathBuf>> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    let (_, value) = workspace_state_locked(app)?;
    value
        .current
        .map(|p| workspace::existing_directory(Path::new(&p.directory)))
        .transpose()
}

// Caller owns preferences_lock; project metadata and registry changes serialize
// with ordinary preferences without retaining the slow recording-package lock.
fn workspace_state_locked(app: &AppHandle) -> Result<(Value, WorkspaceState)> {
    let path = preferences_path(app)?;
    let mut preferences = workspace::read_preferences(&path)?;
    let before = preferences.clone();
    let fallback = app
        .path()
        .video_dir()
        .map_err(|e| format!("无法定位系统视频目录：{e}"))?
        .join("DogSC");
    let state = project_manager::state(&mut preferences, &fallback)?;
    if preferences != before {
        workspace::atomic_json(&path, &preferences)?;
    }
    Ok((preferences, state))
}
fn emit_workspace_project(app: &AppHandle, project: &WorkspaceProject) -> Result<()> {
    app.emit("workspace-project-changed", json!({"project":project}))
        .map_err(|e| e.to_string())?;
    app.emit(
        "project-directory-changed",
        json!({"directory":project.directory}),
    )
    .map_err(|e| e.to_string())
}
fn require_idle_project_switch(state: &AppState) -> Result<std::sync::MutexGuard<'_, MediaEngine>> {
    let recorder = state.recorder.lock().map_err(|e| e.to_string())?;
    if recorder.recording_status().is_some() || state.recording_transition.load(Ordering::Acquire) {
        return Err("请先停止当前录制，再切换项目。".into());
    }
    Ok(recorder)
}
#[tauri::command]
pub async fn get_workspace_state(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<WorkspaceState> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
        Ok(workspace_state_locked(&app)?.1)
    })
    .await
}
#[tauri::command]
pub async fn create_workspace_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    name: String,
    directory: Option<String>,
    format: Option<Value>,
) -> Result<WorkspaceProject> {
    let state = state.inner().clone();
    blocking(move || {
        let recorder_guard = require_idle_project_switch(&state)?;
        let project = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            let parent = directory.as_deref().unwrap_or(&registry.default_directory);
            let mut project = project_manager::create(Path::new(parent), &name, false)?;
            if let Some(format) = format.filter(|f| {
                ["width", "height", "fps"].iter().all(|k| f.get(k).and_then(Value::as_f64).is_some_and(|v| v > 0.0))
            }) {
                project.format = Some(format);
                workspace::atomic_json(&Path::new(&project.directory).join(".dogsc-workspace.json"), &project)?;
            }
            project_manager::activate(&mut registry, project.clone());
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
            project
        };
        state
            .workspace
            .lock()
            .map_err(|e| e.to_string())?
            .clear_pending();
        drop(recorder_guard);
        emit_workspace_project(&app, &project)?;
        Ok(project)
    })
    .await
}
#[tauri::command]
pub async fn create_temporary_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<WorkspaceProject> {
    let state = state.inner().clone();
    blocking(move || {
        let recorder_guard = require_idle_project_switch(&state)?;
        let project = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            let project = project_manager::create(
                Path::new(&registry.default_directory),
                &format!("临时录制-{}", workspace::epoch_millis()),
                true,
            )?;
            project_manager::activate(&mut registry, project.clone());
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
            project
        };
        state
            .workspace
            .lock()
            .map_err(|e| e.to_string())?
            .clear_pending();
        drop(recorder_guard);
        emit_workspace_project(&app, &project)?;
        Ok(project)
    })
    .await
}
#[tauri::command]
pub async fn list_workspace_projects(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    quick: Option<bool>,
) -> Result<Vec<project_manager::ProjectSummary>> {
    let state = state.inner().clone();
    blocking(move || {
        let registry = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            workspace_state_locked(&app)?.1
        };
        Ok(if quick.unwrap_or(false) {
            project_manager::summaries_with_detail(&registry, true)
        } else {
            project_manager::summaries(&registry)
        })
    })
    .await
}
#[tauri::command]
pub async fn rename_workspace_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
    name: String,
) -> Result<WorkspaceProject> {
    let state = state.inner().clone();
    blocking(move || {
        let (project, current) = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            let project = project_manager::rename(&mut registry, Path::new(&directory), &name)?;
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
            (project, registry.current)
        };
        app.emit("workspace-state-changed", json!({})).map_err(|e| e.to_string())?;
        if current.is_some_and(|c| c.id == project.id) {
            emit_workspace_project(&app, &project)?;
        }
        Ok(project)
    })
    .await
}
#[tauri::command]
pub async fn make_workspace_project_permanent(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<WorkspaceProject> {
    let state = state.inner().clone();
    blocking(move || {
        let project = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            let project = project_manager::make_permanent(&mut registry, Path::new(&directory))?;
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
            project
        };
        app.emit("workspace-state-changed", json!({})).map_err(|e| e.to_string())?;
        Ok(project)
    })
    .await
}
#[tauri::command]
pub async fn forget_workspace_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            project_manager::forget(&mut registry, &directory);
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
        }
        app.emit("workspace-state-changed", json!({})).map_err(|e| e.to_string())
    })
    .await
}
/// Move a whole workspace folder to the Windows Recycle Bin (restorable there).
#[tauri::command]
pub async fn trash_workspace_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let recorder_guard = require_idle_project_switch(&state)?;
        trash_workspace_directory(&app, &state, &directory, false)?;
        drop(recorder_guard);
        app.emit("workspace-state-changed", json!({})).map_err(|e| e.to_string())
    })
    .await
}
// Caller holds the recorder lock; keep promotion/rename and the current-project
// registry stable between validation and the Shell operation.
fn trash_workspace_directory(app: &AppHandle, state: &AppState, directory: &str, temporary_only: bool) -> Result<()> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    let (mut preferences, mut registry) = workspace_state_locked(app)?;
    let path = workspace::existing_directory(Path::new(directory))?;
    project_manager::validate_trash(&path, registry.current.as_ref(), temporary_only)?;
    crate::recycle::directory(&path)?;
    project_manager::forget(&mut registry, directory);
    project_manager::forget(&mut registry, &path.to_string_lossy());
    project_manager::store(&mut preferences, &registry);
    workspace::atomic_json(&preferences_path(app)?, &preferences)
        .map_err(|e| format!("项目已移到回收站，但更新项目列表失败：{e}"))
}

#[derive(serde::Serialize)]
pub struct TrashProjectResult {
    directory: String,
    error: Option<String>,
}

/// Only the explicit, reviewed paths are processed; never rescan and expand the
/// deletion set after confirmation. One failure must not hide the other results.
#[tauri::command]
pub async fn trash_temporary_workspace_projects(
    app: AppHandle, state: State<'_, Arc<AppState>>, directories: Vec<String>,
) -> Result<Vec<TrashProjectResult>> {
    let state = state.inner().clone();
    blocking(move || {
        let _recorder = require_idle_project_switch(&state)?;
        let mut seen = std::collections::HashSet::new();
        let directories: Vec<_> = directories.into_iter().filter(|directory| {
            let key = Path::new(directory).canonicalize().unwrap_or_else(|_| PathBuf::from(directory));
            seen.insert(key)
        }).collect();
        let mut results = Vec::new();
        for directory in directories {
            let error = trash_workspace_directory(&app, &state, &directory, true).err();
            results.push(TrashProjectResult { directory, error });
        }
        // Results are still returned if another window has already closed.
        let _ = app.emit("workspace-state-changed", json!({}));
        Ok(results)
    }).await
}
/// Show a file or folder selected in Explorer.
/// Open the folder holding per-recording diagnostics reports.
#[tauri::command]
pub async fn open_recording_diagnostics() -> Result<String> {
    blocking(move || {
        let dir = std::env::temp_dir().join("DogSC-diagnostics");
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建诊断文件夹：{e}"))?;
        #[cfg(windows)]
        std::process::Command::new("explorer.exe")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}
#[tauri::command]
pub async fn reveal_path(path: String) -> Result<()> {
    blocking(move || {
        let target = Path::new(&path)
            .canonicalize()
            .map_err(|e| format!("找不到该文件或文件夹：{e}"))?;
        let display = target.to_string_lossy().trim_start_matches(r"\\?\").to_owned();
        if display.contains('"') {
            return Err("路径包含不支持的字符。".into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            std::process::Command::new("explorer.exe")
                .raw_arg(format!("/select,\"{display}\""))
                .spawn()
                .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        }
        Ok(())
    })
    .await
}
/// Play an exported video or sound in the system's default player. Only
/// existing media files: the page cannot launch anything else this way.
#[tauri::command]
pub async fn open_export_file(app: AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let target = Path::new(&path);
    let media = target.extension().and_then(|e| e.to_str()).is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "mp4" | "m4a" | "mov" | "gif"));
    if !media || !target.is_file() {
        return Err("找不到该导出文件。".into());
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| format!("无法打开播放器：{e}"))
}

/// Size (bytes) and modification time (ms since 1970) of exported files;
/// None for those no longer there.
#[tauri::command]
pub async fn export_files_info(paths: Vec<String>) -> Result<Vec<Option<(u64, u64)>>> {
    blocking(move || {
        Ok(paths
            .iter()
            .map(|path| {
                let meta = fs::metadata(path).ok().filter(|m| m.is_file())?;
                let modified = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64;
                Some((meta.len(), modified))
            })
            .collect())
    })
    .await
}
#[tauri::command]
pub async fn open_workspace_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<WorkspaceProject> {
    let state = state.inner().clone();
    blocking(move || adopt_workspace(&app, &state, Path::new(&directory))).await
}
#[tauri::command]
pub async fn list_workspace_recordings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: Option<String>,
) -> Result<Vec<project_manager::WorkspaceRecording>> {
    let state = state.inner().clone();
    blocking(move || {
        let directory = match directory {
            Some(path) => PathBuf::from(path),
            None => selected_project_directory(&app, &state)?.ok_or("请先选择项目。")?,
        };
        project_manager::list_recordings(&directory)
    })
    .await
}
#[tauri::command]
pub async fn rename_workspace_recording(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project_path: String,
    name: String,
) -> Result<project_manager::WorkspaceRecording> {
    let state = state.inner().clone();
    blocking(move || {
        let _preferences = state.preferences_lock.lock().map_err(|e| e.to_string())?;
        let directory = workspace_state_locked(&app)?
            .1
            .current
            .ok_or("请先选择项目。")?
            .directory;
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let recording = project_manager::rename_recording(
            Path::new(&directory),
            Path::new(&project_path),
            &name,
        )?;
        let _ = app.emit(
            "workspace-recordings-changed",
            json!({"directory":directory}),
        );
        Ok(recording)
    })
    .await
}
#[tauri::command]
pub async fn trash_workspace_recording(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project_path: String,
) -> Result<project_manager::TrashedRecording> {
    let state = state.inner().clone();
    blocking(move || {
        let _preferences = state.preferences_lock.lock().map_err(|e| e.to_string())?;
        let directory = workspace_state_locked(&app)?
            .1
            .current
            .ok_or("请先选择项目。")?
            .directory;
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let result =
            project_manager::trash_recording(Path::new(&directory), Path::new(&project_path))?;
        let _ = app.emit(
            "workspace-recordings-changed",
            json!({"directory":directory}),
        );
        Ok(result)
    })
    .await
}
#[tauri::command]
pub async fn get_workspace_main_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: Option<String>,
) -> Result<Option<String>> {
    let state = state.inner().clone();
    blocking(move || {
        let directory = match directory {
            Some(path) => workspace::existing_directory(Path::new(&path))?,
            None => selected_project_directory(&app, &state)?.ok_or("请先选择项目。")?,
        };
        let path = directory.join("main.dogscproject");
        Ok(
            (path.join("project.json").is_file() || path.join("windows-project.json").is_file())
                .then(|| path.to_string_lossy().into_owned()),
        )
    })
    .await
}
#[tauri::command]
pub async fn append_recording(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project: Option<Project>,
    recording: Project,
) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let current = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            workspace_state_locked(&app)?.1.current
        };
        let main = current
            .as_ref()
            .map(|current| Path::new(&current.directory).join("main.dogscproject"));
        if current.as_ref().is_some_and(|current| {
            recording
                .extra
                .get("workspaceId")
                .and_then(Value::as_str)
                .is_some_and(|id| id != current.id)
        }) {
            return Err("这条录制属于另一个项目，已保留原素材；请切换回该项目后追加。".into());
        }
        if project.is_none()
            && main.as_ref().is_some_and(|main| {
                main.join("project.json").exists() || main.join("windows-project.json").exists()
            })
        {
            return Err("当前项目已有主时间线，请先打开主工程再追加，避免覆盖已有剪辑。".into());
        }
        let mut merged = if let Some(project) = project {
            if current.as_ref().is_some_and(|current| {
                project
                    .extra
                    .get("workspaceId")
                    .and_then(Value::as_str)
                    .is_some_and(|id| id != current.id)
            }) {
                return Err("当前编辑器属于另一个项目，请先切换到当前主工程。".into());
            }
            project.append_recording(&recording)?
        } else {
            recording.validate()?;
            let mut first = recording;
            first.promote_sources();
            first
        };
        if let (Some(current), Some(main)) = (current, main) {
            merged.id = current.id.clone();
            merged.name = current.name;
            merged.extra.insert("workspaceId".into(), json!(current.id));
            merged.extra.insert("workspaceMain".into(), json!(true));
            merged
                .extra
                .insert("workspaceProjectPath".into(), json!(main.to_string_lossy()));
        }
        merged.extra.remove("autoSaveError");
        workspace::check_media_readable(&merged)?;
        allow_project_media(&app, &merged)?;
        Ok(merged)
    })
    .await
}
fn adopt_workspace(
    app: &AppHandle,
    state: &AppState,
    directory: &Path,
) -> Result<WorkspaceProject> {
    let recorder_guard = require_idle_project_switch(state)?;
    let project = {
        let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
        let (mut preferences, mut registry) = workspace_state_locked(app)?;
        let project = project_manager::open(directory)?;
        project_manager::activate(&mut registry, project.clone());
        project_manager::store(&mut preferences, &registry);
        workspace::atomic_json(&preferences_path(app)?, &preferences)?;
        project
    };
    state
        .workspace
        .lock()
        .map_err(|e| e.to_string())?
        .clear_pending();
    drop(recorder_guard);
    emit_workspace_project(app, &project)?;
    Ok(project)
}
#[tauri::command]
pub async fn set_default_project_directory(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<WorkspaceState> {
    let state = state.inner().clone();
    blocking(move || {
        let directory = workspace::existing_directory(Path::new(&directory))?
            .to_string_lossy()
            .into_owned();
        let registry = {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let (mut preferences, mut registry) = workspace_state_locked(&app)?;
            registry.default_directory = directory;
            project_manager::store(&mut preferences, &registry);
            workspace::atomic_json(&preferences_path(&app)?, &preferences)?;
            registry
        };
        app.emit("workspace-state-changed", &registry)
            .map_err(|e| e.to_string())?;
        Ok(registry)
    })
    .await
}

#[tauri::command]
pub fn get_project_directory(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value> {
    let directory = selected_project_directory(&app, &state)?;
    Ok(json!({"directory":directory.map(|p|p.to_string_lossy().into_owned())}))
}
#[tauri::command]
pub async fn set_project_directory(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let project = adopt_workspace(&app, &state, Path::new(&path))?;
        Ok(json!({"directory":project.directory}))
    })
    .await
}
#[tauri::command]
pub async fn prepare_recording_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<RecordingProject> {
    let state = state.inner().clone();
    blocking(move || {
        let directory =
            selected_project_directory(&app, &state)?.ok_or("录制前请先选择项目目录。")?;
        state
            .workspace
            .lock()
            .map_err(|e| e.to_string())?
            .prepare(&directory)
    })
    .await
}
#[tauri::command]
pub async fn autosave_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    mut project: Project,
    path: Option<String>,
) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        // Projects created empty and then given media by drop/import had no
        // primary media path, and every save failed with "Source media".
        let repaired = adopt_primary_source(&mut project);
        let has_path = path.as_deref().is_some_and(|s| !s.is_empty())
            || project
                .extra
                .get("workspaceProjectPath")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty());
        let directory = if has_path {
            None
        } else {
            selected_project_directory(&app, &state)?
        };
        let (saved, project_path) =
            workspace::autosave(&project, path.as_deref(), directory.as_deref())?;
        let selected = selected_project_directory(&app, &state)?;
        let root = crate::project_resources::resource_root(&saved, selected.as_deref())?;
        crate::project_resources::remember_saved(&root, &project, &saved)?;
        allow_project_media(&app, &saved)?;
        // Only the first save of a project rewrites media paths. Returning an
        // identical project would make the editor replace its state, re-render
        // everything and re-seek the preview after every autosave.
        let changed = repaired || saved != project;
        Ok(json!({"projectPath":project_path,"project":changed.then_some(saved)}))
    })
    .await
}
/// Give a project without primary media the path of its first source.
fn adopt_primary_source(project: &mut Project) -> bool {
    match project.sources.first() {
        Some(first) if project.source_path.is_empty() => {
            project.source_path = first.source_path.clone();
            true
        }
        _ => false,
    }
}
#[tauri::command]
pub async fn save_editor_session(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    mut project: Project,
    project_path: Option<String>,
    time: f64,
    saved_at: Option<u64>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.session_lock.lock().map_err(|e| e.to_string())?;
        let project_path = project_path.or_else(|| {
            project
                .extra
                .get("workspaceProjectPath")
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        if let Some(path) = &project_path {
            workspace::check_project_identity(Path::new(path), &project)?;
            project
                .extra
                .insert("workspaceProjectPath".into(), json!(path));
        }
        let session = EditorSession {
            project,
            project_path,
            time,
            saved_at: saved_at.unwrap_or_else(workspace::epoch_millis),
        };
        workspace::save_session(&session_path(&app)?, &session)
    })
    .await
}
#[tauri::command]
pub async fn load_editor_session(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<EditorSession>> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.session_lock.lock().map_err(|e| e.to_string())?;
        let session = workspace::load_session(&session_path(&app)?)?;
        if let Some(session) = &session {
            workspace::check_media_readable(&session.project)?;
            allow_project_media(&app, &session.project)?;
        }
        Ok(session)
    })
    .await
}
#[tauri::command]
pub async fn clear_editor_session(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    saved_at: Option<u64>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.session_lock.lock().map_err(|e| e.to_string())?;
        workspace::clear_session(
            &session_path(&app)?,
            saved_at.unwrap_or_else(workspace::epoch_millis),
        )
    })
    .await
}
fn allow_media(app: &AppHandle, path: &str) -> Result<()> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn get_media_properties(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<crate::media_properties::MediaProperties> {
    let state = state.inner().clone();
    blocking(move || {
        let path = crate::media_properties::authorized_path(Path::new(&path), |path| {
            app.asset_protocol_scope().is_allowed(path)
        })?;
        crate::media_properties::probe(&state.ffprobe, &path)
    })
    .await
}
fn allow_project_media(app: &AppHandle, project: &Project) -> Result<()> {
    if !project.source_path.is_empty() { allow_media(app, &project.source_path)?; }
    if let Some((_, path)) = project.canvas.background_file() {
        allow_media(app, path)?;
    }
    for path in std::iter::once(&project.camera.source_path)
        .chain(std::iter::once(&project.audio.microphone_path))
        .chain(project.stickers.iter().map(|s| &s.source_path))
    {
        if !path.is_empty() {
            allow_media(app, path)?;
        }
    }
    for key in ["mediaAssets", "music"] {
        for item in project.extra.get(key).and_then(Value::as_array).into_iter().flatten() {
            if let Some(path) = item.get("sourcePath").and_then(Value::as_str).filter(|p| !p.is_empty()) {
                allow_media(app, path)?;
            }
        }
    }
    for tile in &project.screens {
        if !tile.source_path.is_empty() {
            allow_media(app, &tile.source_path)?;
        }
    }
    for source in &project.sources {
        for path in [
            &source.source_path,
            &source.camera.source_path,
            &source.audio.microphone_path,
        ]
        .into_iter()
        .chain(source.screens.iter().map(|t| &t.source_path))
        {
            if !path.is_empty() {
                allow_media(app, path)?;
            }
        }
    }
    Ok(())
}
fn restore_main_editor(app: &AppHandle) -> Result<()> {
    let window = app
        .get_webview_window("main")
        .ok_or("主编辑器窗口不可用。")?;
    window.show().map_err(|e| e.to_string())?;
    window.unminimize().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}
fn project_from_media(info: MediaInfo) -> Result<Project> {
    if info.width == 0 || info.height == 0 || info.duration <= 0.0 {
        return Err("请选择包含有效视频轨道的媒体文件。".into());
    }
    let name = Path::new(&info.path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "未命名项目".into());
    let mut project = Project::new(
        name,
        info.path,
        info.duration,
        info.width,
        info.height,
        info.fps,
    );
    project
        .extra
        .insert("hasAudio".into(), json!(info.has_audio));
    if let Some(camera_path) = info.camera_path {
        project.camera.source_path = camera_path;
        project.camera.enabled = true;
    }
    if let Some(microphone_path) = info.microphone_path {
        project.audio.microphone_path = microphone_path;
    }
    // Screen group: width/height are already the composed size.
    project.screens = info.screens;
    let tracks = PathBuf::from(format!("{}.tracks.json", project.source_path));
    if let Some(tracks) = workspace::read_json(&tracks)? {
        if let Some(radius)=tracks.get("captureCornerRadius").and_then(|v|v.as_f64()).filter(|v|v.is_finite()&&*v>0.0) {
            project.extra.insert("captureCornerRadius".into(),json!(radius));
        }
        if let Some(ranges) = tracks.get("cameraActiveRanges").filter(|v| !v.is_null()) {
            project.camera.active_ranges =
                Some(serde_json::from_value(ranges.clone()).map_err(|e| {
                    format!(
                        "摄像头分段索引损坏，原始视频仍保留于 {}：{e}",
                        project.source_path
                    )
                })?);
            project.validate()?;
        }
    }
    Ok(project)
}

#[tauri::command]
pub async fn get_capabilities(state: State<'_, Arc<AppState>>) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let c = state.engine().capabilities();
        Ok(json!({"ffmpegAvailable":c.ffmpeg,"captureAvailable":c.screen_recording,
            "ffprobeAvailable":c.ffprobe,"systemAudio":c.system_audio,"microphone":c.microphone,"camera":c.camera,
            "pauseSupported":true,"markerShortcutAvailable":state.marker_shortcut_available.load(Ordering::Relaxed),"backend":c.backend,"limitations":c.limitations,
            "ffmpegPath":state.ffmpeg.to_string_lossy(),"version":env!("CARGO_PKG_VERSION")}))
    }).await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedMedia {
    kind: crate::media_import::MediaKind,
    name: String,
    source_path: String,
    original_path: String,
    reused: bool,
    duration: f64,
    width: u32,
    height: u32,
    fps: f64,
    has_audio: bool,
    /// Video files come back as a ready-to-append single-source project.
    project: Option<Project>,
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaImportResult {
    imported: Vec<ImportedMedia>,
    skipped: Vec<String>,
}
/// Copy external files into the current project's `media` folder and probe them.
#[tauri::command]
pub async fn import_media_files(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    paths: Vec<String>,
) -> Result<MediaImportResult> {
    let state = state.inner().clone();
    blocking(move || {
        let directory = selected_project_directory(&app, &state)?
            .ok_or("请先在项目列表中新建或打开项目，再导入素材。")?;
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let media = directory.join("media");
        let mut result = MediaImportResult { imported: Vec::new(), skipped: Vec::new() };
        let total = paths.len();
        for (index, path) in paths.iter().enumerate() {
            let source = Path::new(path);
            let name = source
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.clone());
            let _ = app.emit("media-import-progress", json!({"index": index, "total": total, "name": name}));
            // .m4s: rewrap without re-encoding into .m4a (audio only) or .mp4.
            let mut remux_dir = None;
            let (source, kind) = if crate::media_import::needs_remux(source) {
                let info = state.engine().probe(source)?;
                let video = info.width > 0 && info.height > 0;
                if !video && !info.has_audio {
                    result.skipped.push(path.clone());
                    continue;
                }
                let dir = std::env::temp_dir().join(format!("dogsc-remux-{}", uuid::Uuid::new_v4()));
                fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                let output = dir.join(format!("{name}.{}", if video { "mp4" } else { "m4a" }));
                state.engine().remux(source, &output).map_err(|e| format!("无法转换 {path}：{e}"))?;
                remux_dir = Some(dir);
                (output, if video { crate::media_import::MediaKind::Video } else { crate::media_import::MediaKind::Audio })
            } else {
                let Some(kind) = crate::media_import::classify(source) else {
                    result.skipped.push(path.clone());
                    continue;
                };
                (source.to_path_buf(), kind)
            };
            let copy = crate::media_import::copy_into(&media, &source);
            if let Some(dir) = remux_dir { let _ = fs::remove_dir_all(dir); }
            let (copied, reused) = copy?;
            let copied_text = copied.to_string_lossy().trim_start_matches(r"\\?\").to_owned();
            let info = state.engine().probe(&copied_text)?;
            let project = match kind {
                crate::media_import::MediaKind::Video => {
                    let mut project = project_from_media(info.clone())?;
                    project.name = name.clone();
                    allow_project_media(&app, &project)?;
                    Some(project)
                }
                _ => {
                    if kind == crate::media_import::MediaKind::Audio && info.duration <= 0.0 {
                        return Err(format!("无法读取音频时长：{path}"));
                    }
                    allow_media(&app, &copied_text)?;
                    None
                }
            };
            crate::project_resources::remember(&directory, &copied_text, path)?;
            result.imported.push(ImportedMedia {
                kind,
                name,
                source_path: copied_text,
                original_path: path.clone(),
                reused,
                duration: info.duration,
                width: info.width,
                height: info.height,
                fps: info.fps,
                has_audio: info.has_audio,
                project,
            });
        }
        let _ = app.emit("media-import-progress", json!({"index": total, "total": total, "done": true}));
        Ok(result)
    })
    .await
}
/// Installed font families (as Windows names them), for the subtitle font picker.
#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<String>> {
    blocking(|| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let output = std::process::Command::new("powershell.exe")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object { $_.Name }",
                ])
                .creation_flags(0x0800_0000)
                .stdin(std::process::Stdio::null())
                .output()
                .map_err(|e| format!("无法读取系统字体：{e}"))?;
            let mut names: Vec<String> = String::from_utf8_lossy(&output.stdout)
                .lines()
                .map(|line| line.trim().trim_start_matches('\u{feff}').to_owned())
                .filter(|name| !name.is_empty() && !name.starts_with('@'))
                .collect();
            names.sort();
            names.dedup();
            Ok(names)
        }
        #[cfg(not(windows))]
        Ok(Vec::new())
    })
    .await
}
/// Subtitle pictures live in the cache, named by what they show (the editor
/// hashes text, style and size): drawn once, used by every preview and export.
fn subtitle_images_dir(app: &AppHandle) -> Result<PathBuf> {
    Ok(app.path().app_cache_dir().map_err(|e| e.to_string())?.join("subtitle-images"))
}

fn subtitle_image_path(app: &AppHandle, key: &str) -> Result<PathBuf> {
    if key.is_empty() || key.len() > 64 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("字幕图像名称无效".into());
    }
    Ok(subtitle_images_dir(app)?.join(format!("{key}.png")))
}

/// Which of the subtitle pictures `keys` are stored already.
#[tauri::command]
pub async fn subtitle_images_present(app: AppHandle, keys: Vec<String>) -> Result<Vec<bool>> {
    blocking(move || keys.iter().map(|key| Ok(subtitle_image_path(&app, key)?.is_file())).collect()).await
}

/// Store a subtitle picture: the body is its RGBA pixels (raw, no encoding on
/// the page's side), the headers `x-key`, `x-width`, `x-height`.
#[tauri::command]
pub async fn store_subtitle_image(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<()> {
    let tauri::ipc::InvokeBody::Raw(pixels) = request.body() else {
        return Err("字幕图像应为二进制数据".into());
    };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_owned).ok_or(format!("缺少 {name}"));
    let (key, width, height) = (header("x-key")?, header("x-width")?, header("x-height")?);
    let width: u32 = width.parse().map_err(|_| "字幕图像宽度无效".to_string())?;
    let height: u32 = height.parse().map_err(|_| "字幕图像高度无效".to_string())?;
    if width == 0 || height == 0 || width > 8192 || height > 8192 || pixels.len() != width as usize * height as usize * 4 {
        return Err("字幕图像尺寸与数据不符".into());
    }
    let pixels = pixels.clone();
    blocking(move || {
        let path = subtitle_image_path(&app, &key)?;
        fs::create_dir_all(path.parent().unwrap()).map_err(|e| format!("无法准备字幕：{e}"))?;
        let staged = path.with_extension(format!("{}.part", uuid::Uuid::new_v4()));
        dogsc_media::save_png(&staged, &pixels, width, height).map_err(|e| format!("无法写入字幕图像：{e}"))?;
        fs::rename(&staged, &path).map_err(|e| format!("无法写入字幕图像：{e}"))
    })
    .await
}

/// One subtitle of a track: when it shows (seconds), its stored picture and
/// where it goes (x, y, width, height as fractions of the frame).
#[derive(serde::Deserialize, serde::Serialize)]
pub struct SubtitleEntry {
    start: f64,
    end: f64,
    key: String,
    rect: [f64; 4],
}

/// Write the subtitle track the compositor reads (preview and export): a
/// manifest of the subtitles in drawing order. Returns its path.
#[tauri::command]
pub async fn prepare_subtitle_track(app: AppHandle, entries: Vec<SubtitleEntry>) -> Result<String> {
    blocking(move || {
        let tracks = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("subtitle-track");
        fs::create_dir_all(&tracks).map_err(|e| format!("无法准备字幕：{e}"))?;
        let mut list = Vec::new();
        for entry in entries.iter().filter(|e| e.start.is_finite() && e.end.is_finite() && e.end > e.start) {
            let image = subtitle_image_path(&app, &entry.key)?;
            if !image.is_file() {
                return Err("字幕图像缺失，请重试".into());
            }
            list.push(json!({ "start": entry.start, "end": entry.end, "image": image.to_string_lossy(), "rect": entry.rect }));
        }
        let path = tracks.join(format!("{}.json", uuid::Uuid::new_v4()));
        fs::write(&path, json!({ "entries": list }).to_string()).map_err(|e| format!("无法写入字幕：{e}"))?;
        prune_subtitles(&tracks, &subtitle_images_dir(&app)?);
        Ok(path.to_string_lossy().into_owned())
    })
    .await
}

/// The preview makes a track after every subtitle edit: keep the newest few
/// (one on screen, one exporting) and anything younger than an hour; pictures
/// no kept track uses go after a month.
fn prune_subtitles(tracks: &Path, images: &Path) {
    let age = |entry: &fs::DirEntry| entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).unwrap_or_default();
    let Ok(listing) = fs::read_dir(tracks) else { return };
    let mut all: Vec<_> = listing.flatten().map(|e| (age(&e), e.path())).collect();
    all.sort_by_key(|(age, _)| *age);
    let mut used = std::collections::HashSet::new();
    for (k, (age, path)) in all.into_iter().enumerate() {
        if k >= 16 && age > std::time::Duration::from_secs(3600) {
            let _ = if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
            continue;
        }
        let manifest = fs::read_to_string(&path).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
        for entry in manifest.iter().flat_map(|m| m["entries"].as_array().cloned().unwrap_or_default()) {
            if let Some(image) = entry["image"].as_str() {
                used.insert(PathBuf::from(image));
            }
        }
    }
    let Ok(listing) = fs::read_dir(images) else { return };
    for entry in listing.flatten() {
        if age(&entry) > std::time::Duration::from_secs(30 * 24 * 3600) && !used.contains(&entry.path()) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Save subtitles as an .srt file chosen by the user.
#[tauri::command]
pub async fn write_srt_file(path: String, contents: String) -> Result<()> {
    blocking(move || {
        if !path.to_ascii_lowercase().ends_with(".srt") {
            return Err("只能保存为 .srt 字幕文件。".into());
        }
        fs::write(&path, format!("\u{feff}{contents}")).map_err(|e| format!("无法保存字幕文件：{e}"))
    })
    .await
}
/// Read an .srt file chosen by the user.
#[tauri::command]
pub async fn read_srt_file(path: String) -> Result<String> {
    blocking(move || {
        if !path.to_ascii_lowercase().ends_with(".srt") {
            return Err("请选择 .srt 字幕文件。".into());
        }
        let bytes = fs::read(&path).map_err(|e| format!("无法读取字幕文件：{e}"))?;
        String::from_utf8(bytes).map_err(|_| "字幕文件需要 UTF-8 编码。".into())
    })
    .await
}
#[cfg(test)]
mod project_cover_tests {
    /// Machine check: every real workspace with recordings finds a cover video.
    #[test]
    #[ignore]
    fn real_workspaces_find_cover_videos() {
        let root = std::path::PathBuf::from(std::env::var("USERPROFILE").unwrap()).join("Videos").join("DogSC");
        for entry in std::fs::read_dir(root).unwrap().flatten() {
            let found = super::project_cover_video(&entry.path());
            println!("{} -> {:?}", entry.path().display(), found);
        }
    }
    #[test]
    fn finds_timeline_video_relative_to_its_package() {
        let root = std::env::temp_dir().join(format!("dogsc-cover-{}", uuid::Uuid::new_v4()));
        let main = root.join("main.dogscproject");
        std::fs::create_dir_all(main.join("media")).unwrap();
        std::fs::write(main.join("media").join("b.mp4"), b"x").unwrap();
        std::fs::write(main.join("project.json"), serde_json::json!({
            "sourcePath": "media/missing.mp4",
            "segments": [{"sourceId": "b"}],
            "sources": [{"id": "a", "sourcePath": "media/a.mp4"}, {"id": "b", "sourcePath": "media/b.mp4"}]
        }).to_string()).unwrap();
        let found = super::project_cover_video(&root).unwrap();
        assert!(found.replace(char::from(92), "/").ends_with("main.dogscproject/media/b.mp4"), "{found}");
        std::fs::remove_dir_all(&root).unwrap();
        assert!(super::project_cover_video(&root).is_none());
    }
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCover {
    cover: String,
    video: String,
    duration: f64,
}
/// The first video of a project's timeline (or its newest recording), and a cover frame.
fn project_cover_video(directory: &Path) -> Option<String> {
    let read = |package: &Path| {
        [package.join("windows-project.json"), package.join("project.json")]
            .iter()
            .find_map(|p| workspace::read_json(p).ok().flatten())
    };
    // Package manifests store media paths relative to the package folder.
    let first_source = |package: &Path, value: &Value| -> Option<String> {
        let segment = value.get("segments")?.as_array()?.first();
        let source_id = segment.and_then(|s| s.get("sourceId")).and_then(Value::as_str);
        let from_sources = value.get("sources").and_then(Value::as_array).and_then(|sources| {
            sources
                .iter()
                .find(|s| source_id.is_none() || s.get("id").and_then(Value::as_str) == source_id)
                .and_then(|s| s.get("sourcePath")?.as_str().map(str::to_owned))
        });
        from_sources
            .or_else(|| value.get("sourcePath")?.as_str().map(str::to_owned))
            .filter(|path| !path.is_empty())
            .map(|path| {
                let path = Path::new(&path);
                if path.is_absolute() { path.to_path_buf() } else { package.join(path) }
            })
            .filter(|path| path.is_file())
            .and_then(|path| path.canonicalize().ok())
            .map(|path| path.to_string_lossy().trim_start_matches(r"\\?\").to_owned())
    };
    let main = directory.join("main.dogscproject");
    if let Some(path) = read(&main).as_ref().and_then(|value| first_source(&main, value)) {
        return Some(path);
    }
    project_manager::list_recordings(directory)
        .ok()?
        .iter()
        .find_map(|take| {
            let package = Path::new(&take.project_path);
            read(package).as_ref().and_then(|value| first_source(package, value))
        })
}
/// The cover stored in a project package: a frame of its latest export.
fn stored_cover(package: &Path) -> PathBuf {
    package.join(COVER_FILE)
}
const COVER_FILE: &str = "cover.jpg";
#[tauri::command]
pub async fn project_cover(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
) -> Result<Option<ProjectCover>> {
    let state = state.inner().clone();
    blocking(move || {
        let Some(video) = project_cover_video(Path::new(&directory)) else {
            return Ok(None);
        };
        let stored = stored_cover(&Path::new(&directory).join("main.dogscproject"));
        if stored.is_file() {
            let info = state.engine().probe(&video)?;
            let cover = stored.to_string_lossy().into_owned();
            allow_media(&app, &cover)?;
            allow_media(&app, &video)?;
            return Ok(Some(ProjectCover { cover, video, duration: info.duration }));
        }
        let engine = state.engine();
        let info = engine.probe(&video)?;
        let meta = fs::metadata(&video).map_err(|e| e.to_string())?;
        let mut hash = DefaultHasher::new();
        video.hash(&mut hash);
        meta.len().hash(&mut hash);
        meta.modified().ok().hash(&mut hash);
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("project-covers");
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        let cover = cache.join(format!("{:x}.jpg", hash.finish()));
        if !cover.exists() {
            engine.thumbnail(&video, (info.duration * 0.2).min(3.0), &cover, 480)?;
        }
        let cover = cover.to_string_lossy().into_owned();
        allow_media(&app, &cover)?;
        allow_media(&app, &video)?;
        Ok(Some(ProjectCover { cover, video, duration: info.duration }))
    })
    .await
}
/// The cover of the project package `package` for the export dialog: the stored
/// one, otherwise a frame of its first video, stored for next time.
#[tauri::command]
pub async fn project_cover_image(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    package: String,
) -> Result<Option<String>> {
    let state = state.inner().clone();
    blocking(move || {
        let package = PathBuf::from(&package);
        let cover = stored_cover(&package);
        if !cover.is_file() {
            let directory = package.parent().unwrap_or(&package);
            let Some(video) = project_cover_video(directory) else {
                return Ok(None);
            };
            let duration = state.engine().probe(&video)?.duration;
            state.engine().thumbnail(&video, (duration * 0.2).min(3.0), &cover, 960)?;
        }
        let cover = cover.to_string_lossy().into_owned();
        allow_media(&app, &cover)?;
        Ok(Some(cover))
    })
    .await
}
/// Store a frame of a finished export as the project's cover.
#[tauri::command]
pub async fn save_project_cover(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    package: String,
    video: String,
    time: f64,
) -> Result<String> {
    let state = state.inner().clone();
    blocking(move || {
        let package = PathBuf::from(&package);
        if !package.is_dir() {
            return Err("项目尚未保存，无法存储封面。".into());
        }
        let engine = state.engine();
        let duration = engine.probe(&video)?.duration;
        let time = if time.is_finite() { time.clamp(0.0, (duration - 0.05).max(0.0)) } else { 0.0 };
        let staged = package.join(".cover.next.jpg");
        engine.thumbnail(&video, time, &staged, 960)?;
        let cover = stored_cover(&package);
        fs::rename(&staged, &cover).map_err(|e| e.to_string())?;
        let cover = cover.to_string_lossy().into_owned();
        allow_media(&app, &cover)?;
        Ok(cover)
    })
    .await
}
#[tauri::command]
pub async fn import_video(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let path = fs::canonicalize(&path).map_err(|e| e.to_string())?;
        let p = project_from_media(state.engine().probe(&path)?)?;
        allow_project_media(&app, &p)?;
        Ok(p)
    })
    .await
}

#[tauri::command]
pub async fn open_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let mut result = dogsc_core::load_project_package(Path::new(&path), |media_path| {
            let info = state.engine().probe(media_path)?;
            Ok(dogsc_core::SourceMetadata {
                source_path: info.path,
                duration: info.duration,
                width: info.width,
                height: info.height,
                fps: info.fps,
            })
        })?;
        let package = workspace::package_directory(Path::new(&path))?;
        result.project.extra.insert(
            "workspaceProjectPath".into(),
            json!(package.to_string_lossy()),
        );
        allow_project_media(&app, &result.project)?;
        if !result.warnings.is_empty() {
            result
                .project
                .extra
                .insert("importWarnings".into(), json!(result.warnings));
        }
        Ok(result.project)
    })
    .await
}

#[tauri::command]
pub async fn save_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project: Project,
    path: String,
) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        let mut project = project;
        if project.extra.get("workspaceMain").and_then(Value::as_bool) == Some(true)
            && project
                .extra
                .get("workspaceProjectPath")
                .and_then(Value::as_str)
                != Some(path.as_str())
        {
            // Explicit Save As creates a standalone copy; background autosave
            // must continue to ignore stale take paths for the workspace main.
            project.extra.remove("workspaceMain");
            project.extra.remove("workspaceId");
        }
        let (saved, _) = workspace::autosave(&project, Some(&path), None)?;
        allow_project_media(&app, &saved)?;
        Ok(saved)
    })
    .await
}

#[tauri::command]
pub async fn list_capture_sources(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<dogsc_media::CaptureSource>> {
    let state = state.inner().clone();
    blocking(move || state.engine().list_sources()).await
}
#[tauri::command]
pub async fn list_capture_devices(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<dogsc_media::Device>> {
    let state = state.inner().clone();
    blocking(move || state.engine().list_devices()).await
}
#[tauri::command]
pub fn get_capture_settings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<CaptureSettings>> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    let preferences = workspace::read_preferences(&preferences_path(&app)?)?;
    preferences
        .get("captureSettings")
        .filter(|v| !v.is_null())
        .map(|v| serde_json::from_value(v.clone()).map_err(|e| format!("录制设置格式无效：{e}")))
        .transpose()
}
#[tauri::command]
pub async fn set_capture_settings(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    settings: CaptureSettings,
) -> Result<CaptureSettings> {
    let state = state.inner().clone();
    blocking(move || commit_capture_settings(&app, &state, settings)).await
}
pub(crate) fn read_capture_settings(
    app: &AppHandle,
    state: &AppState,
) -> Result<Option<CaptureSettings>> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    let preferences = workspace::read_preferences(&preferences_path(app)?)?;
    preferences
        .get("captureSettings")
        .filter(|v| !v.is_null())
        .map(|v| serde_json::from_value(v.clone()).map_err(|e| format!("录制设置格式无效：{e}")))
        .transpose()
}
pub(crate) fn commit_capture_settings(
    app: &AppHandle,
    state: &AppState,
    settings: CaptureSettings,
) -> Result<CaptureSettings> {
    commit_capture_settings_inner(app, state, settings, false)
}
pub(crate) fn commit_capture_settings_from_frame(
    app: &AppHandle,
    state: &AppState,
    settings: CaptureSettings,
) -> Result<CaptureSettings> {
    commit_capture_settings_inner(app, state, settings, true)
}
fn commit_capture_settings_inner(
    app: &AppHandle,
    state: &AppState,
    settings: CaptureSettings,
    from_frame: bool,
) -> Result<CaptureSettings> {
    settings.validate()?;
    let recorder = state.recorder.lock().map_err(|e| e.to_string())?;
    if !from_frame && state.capture_frame.is_dragging() {
        return Err("请先完成录制范围拖动，再更改设置。".into());
    }
    if recorder.recording_status().is_some() || state.recording_transition.load(Ordering::Acquire) {
        return Err("录制及暂停期间来源和设备已锁定，请结束录制后修改。".into());
    }
    {
        let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
        let path = preferences_path(app)?;
        let mut preferences = workspace::read_preferences(&path)?;
        preferences["captureSettings"] = json!(settings);
        workspace::atomic_json(&path, &preferences)?;
    }
    *state
        .capture_frame
        .settings
        .lock()
        .map_err(|e| e.to_string())? = Some(settings.clone());
    drop(recorder);
    app.emit("capture-settings-changed", &settings)
        .map_err(|e| e.to_string())?;
    Ok(settings)
}
#[tauri::command]
pub async fn start_monitor(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    options: dogsc_media::MonitorOptions,
) -> Result<dogsc_media::MonitorStatus> {
    let state = state.inner().clone();
    blocking(move || {
        let mut recorder = state.recorder.lock().map_err(|e| e.to_string())?;
        if recorder.recording_status().is_some()
            || state.recording_transition.load(Ordering::Acquire)
        {
            let current = read_capture_settings(&app, &state)?.ok_or("录制来源已锁定。")?;
            if options.source_id != current.source_id
                || options.source_kind != current.source_kind
                || options.fps != current.fps
                || options.screens != current.screens
                || serde_json::to_value(&options.region).ok()
                    != serde_json::to_value(&current.region).ok()
            {
                return Err("录制及暂停期间不能更改预览采集来源。".into());
            }
        }
        let status = recorder.start_monitor(options)?;
        app.emit("monitor-state", &status)
            .map_err(|e| e.to_string())?;
        Ok(status)
    })
    .await
}
#[tauri::command]
pub async fn stop_monitor(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .stop_monitor()?;
        app.emit("monitor-state", json!({"state":"stopped"}))
            .map_err(|e| e.to_string())
    })
    .await
}
#[tauri::command]
pub async fn monitor_status(
    state: State<'_, Arc<AppState>>,
) -> Result<Option<dogsc_media::MonitorStatus>> {
    let state = state.inner().clone();
    blocking(move || {
        Ok(state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .monitor_status())
    })
    .await
}
#[tauri::command]
pub async fn start_recording(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    options: RecordingOptions,
) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let _transition = RecordingTransition::begin(&state)?;
        let settings = CaptureSettings::from(&options);
        settings.validate()?;
        let options = settings.recording_options(options.output_path);
        if state.capture_frame.is_dragging() {
            return Err("请先完成录制范围调整，再开始录制。".into());
        }
        let mut recorder = state.recorder.lock().map_err(|e| e.to_string())?;
        let directory =
            selected_project_directory(&app, &state)?.ok_or("录制前请先选择项目目录。")?;
        if recorder.recording_status().is_some() {
            return Err("已有录制正在运行。".into());
        }
        if state.capture_frame.is_dragging() {
            return Err("请先完成录制范围调整，再开始录制。".into());
        }
        {
            let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
            let path = preferences_path(&app)?;
            let mut preferences = workspace::read_preferences(&path)?;
            preferences["captureSettings"] = json!(settings);
            workspace::atomic_json(&path, &preferences)?;
        }
        *state
            .capture_frame
            .settings
            .lock()
            .map_err(|e| e.to_string())? = Some(settings.clone());
        if let Some(region) = app.get_webview_window("region") {
            region.close().map_err(|e| e.to_string())?;
        }
        if let Some(frame) = app.get_webview_window("capture-frame") {
            state.capture_frame.invalidate();
            frame
                .set_ignore_cursor_events(true)
                .map_err(|e| e.to_string())?;
        }
        state
            .workspace
            .lock()
            .map_err(|e| e.to_string())?
            .begin(&options.output_path, &directory)?;
        let status = match recorder.start_recording(options) {
            Ok(status) => status,
            Err(error) => {
                let _ = state
                    .workspace
                    .lock()
                    .map_err(|e| e.to_string())?
                    .take_active();
                let _ = app.emit("recording-state", json!({"state":"stopped","error":error}));
                return Err(error);
            }
        };
        state.markers.lock().map_err(|e| e.to_string())?.clear();
        let _ = app.emit("capture-settings-changed", &settings);
        let _ = app.emit("recording-state", &status);
        serde_json::to_value(status).map_err(|e| e.to_string())
    })
    .await
}
#[tauri::command]
pub async fn pause_recording(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let status = state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .pause_recording()?;
        let _ = app.emit("recording-state", &status);
        serde_json::to_value(status).map_err(|e| e.to_string())
    })
    .await
}
#[tauri::command]
pub async fn resume_recording(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let status = state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .resume_recording()?;
        let _ = app.emit("recording-state", &status);
        serde_json::to_value(status).map_err(|e| e.to_string())
    })
    .await
}
#[tauri::command]
pub fn add_recording_marker(state: State<'_, Arc<AppState>>) -> Result<Marker> {
    record_marker(state.inner())
}
pub fn record_marker(state: &AppState) -> Result<Marker> {
    let recorder = state.recorder.lock().map_err(|e| e.to_string())?;
    let status = recorder.recording_status().ok_or("当前未在录制。")?;
    let mut markers = state.markers.lock().map_err(|e| e.to_string())?;
    let m = Marker {
        id: uuid::Uuid::new_v4().to_string(),
        source_id: None,
        source_time: status.elapsed,
        number: markers.len() as u32 + 1,
        extra: Default::default(),
    };
    markers.push(m.clone());
    Ok(m)
}
#[tauri::command]
pub async fn stop_recording(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let _transition = RecordingTransition::begin(&state)?;
        let mut recorder = state.recorder.lock().map_err(|e| e.to_string())?;
        let info = recorder.stop_recording();
        if let (Err(error), Some(status)) = (&info, recorder.recording_status()) {
            let mut event = serde_json::to_value(&status).map_err(|e| e.to_string())?;
            event["error"] = json!(error);
            let _ = app.emit("recording-state", event);
            return Err(format!("结束录制失败，素材仍保留且会话可重试：{error}"));
        }
        let _ = app.emit("recording-state", json!({"state":"stopped"}));
        let recording = state
            .workspace
            .lock()
            .map_err(|e| e.to_string())?
            .take_active();
        // Capture the finished session before another start clears its markers.
        let markers = state.markers.lock().map_err(|e| e.to_string())?.clone();
        drop(recorder);
        let info = info.map_err(|error| match &recording {
            Some(r) => format!(
                "录制已停止，原始录制文件仍保留于 {}。{error}",
                r.output_path
            ),
            None => error,
        })?;
        let mut p = project_from_media(info)?;
        if let Some(id) = recording.as_ref().and_then(|r| r.workspace_id.as_ref()) {
            p.extra.insert("workspaceId".into(), json!(id));
        }
        p.markers = markers
            .into_iter()
            .filter(|m| m.source_time <= p.duration)
            .collect();
        match state.engine().read_pointer_events(&p.source_path) {
            Ok(events) => p.pointer_events = events,
            Err(error) => {
                p.extra.insert(
                    "recordingWarnings".into(),
                    json!([format!("光标事件读取失败：{error}")]),
                );
            }
        }
        allow_project_media(&app, &p)?;
        let save_result = (|| {
            let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
            // A directory preference changed during recording must not reroute it.
            let directory = if recording.is_some() {
                None
            } else {
                selected_project_directory(&app, &state)?
            };
            workspace::autosave(
                &p,
                recording.as_ref().map(|r| r.project_path.as_str()),
                directory.as_deref(),
            )
        })();
        match save_result {
            Ok((mut saved, project_path)) => {
                allow_project_media(&app, &saved)?;
                // Show the user's minimized/hidden editor only once the new
                // footage and its editable package are ready. Window-manager
                // failures must not misreport a successful recording as lost.
                if let Err(error) = restore_main_editor(&app) {
                    let warning = format!("工程已保存，但无法恢复主编辑器窗口：{error}");
                    if let Some(warnings) = saved
                        .extra
                        .entry("recordingWarnings")
                        .or_insert_with(|| json!([]))
                        .as_array_mut()
                    {
                        warnings.push(json!(warning));
                    }
                    let _ = app.emit("recording-warning", json!({"warning":warning}));
                }
                let _ = app.emit(
                    "recording-complete",
                    json!({"project":saved,"projectPath":project_path}),
                );
                Ok(saved)
            }
            Err(error) => {
                let message = format!(
                    "录制视频已保留于 {}，工程自动保存失败：{error}",
                    p.source_path
                );
                p.extra.insert("autoSaveError".into(), json!(message));
                let _ = app.emit(
                    "recording-complete",
                    json!({"project":p,"projectPath":null,"error":message}),
                );
                Err(message)
            }
        }
    })
    .await
}
/// Drop the current recording entirely: no file, no project, no processing.
#[tauri::command]
pub async fn discard_recording(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _transition = RecordingTransition::begin(&state)?;
        state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .discard_recording()?;
        state.markers.lock().map_err(|e| e.to_string())?.clear();
        state.workspace.lock().map_err(|e| e.to_string())?.take_active();
        let _ = app.emit("recording-state", json!({"state":"stopped","discarded":true}));
        Ok(())
    })
    .await
}
#[tauri::command]
pub fn recording_status(state: State<'_, Arc<AppState>>) -> Result<Value> {
    serde_json::to_value(
        state
            .recorder
            .lock()
            .map_err(|e| e.to_string())?
            .recording_status(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_recoverable_recordings(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<dogsc_media::RecoverableRecording>> {
    let state = state.inner().clone();
    blocking(move || state.engine().list_recoverable_recordings()).await
}

/// Delete interrupted-recording fragments the user no longer needs.
#[tauri::command]
pub async fn discard_recoverable_recordings(
    state: State<'_, Arc<AppState>>,
    directories: Vec<String>,
) -> Result<usize> {
    let state = state.inner().clone();
    blocking(move || {
        let recorder = state.recorder.lock().map_err(|e| e.to_string())?;
        let mut removed = 0;
        for directory in &directories {
            recorder.discard_recoverable_recording(directory)?;
            removed += 1;
        }
        Ok(removed)
    })
    .await
}
#[tauri::command]
pub async fn recover_recording(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    directory: String,
    output_path: String,
) -> Result<Project> {
    let state = state.inner().clone();
    blocking(move || {
        let recorder = state.recorder.lock().map_err(|e| e.to_string())?;
        if recorder.recording_status().is_some() {
            return Err("请先结束当前录制，再恢复中断的录制。".into());
        }
        let info = recorder.recover_recording(&directory, &output_path)?;
        let mut project = project_from_media(info)?;
        project.pointer_events = recorder.read_pointer_events(&project.source_path)?;
        allow_project_media(&app, &project)?;
        let _ = app.emit("recording-complete", json!({"project":project}));
        Ok(project)
    })
    .await
}

#[tauri::command]
pub async fn list_system_wallpapers(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<crate::wallpapers::Wallpaper>> {
    let state = state.inner().clone();
    blocking(move || {
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join("wallpapers");
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        let web = std::env::var_os("SystemRoot")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
            .join("Web");
        let mut items = crate::wallpapers::library(&web, &cache);
        // The asset protocol compares canonical paths case-sensitively; %SystemRoot%
        // may be lower-case ("C:\windows"), so publish the canonical spelling.
        for item in &mut items {
            if let Ok(canonical) = fs::canonicalize(&item.path) {
                item.path = canonical.to_string_lossy().into_owned();
            }
        }
        let workers = 4usize;
        let chunk = items.len().div_ceil(workers).max(1);
        std::thread::scope(|scope| {
            for group in items.chunks_mut(chunk) {
                let (state, cache) = (&state, &cache);
                scope.spawn(move || {
                    let engine = state.engine();
                    for item in group {
                        let target = crate::wallpapers::thumbnail_path(cache, Path::new(&item.path));
                        let ready = target.is_file() || match engine.thumbnail(&item.path, 0.0, &target, 320) {
                            Ok(_) => true,
                            Err(error) => {
                                eprintln!("Wallpaper thumbnail failed for {}: {error}", item.path);
                                false
                            }
                        };
                        if ready {
                            item.thumbnail = fs::canonicalize(&target).ok().map(|p| p.to_string_lossy().into_owned());
                        }
                    }
                });
            }
        });
        for item in &items {
            allow_media(&app, &item.path)?;
            if let Some(thumbnail) = &item.thumbnail {
                allow_media(&app, thumbnail)?;
            }
        }
        Ok(items)
    })
    .await
}

// A child edit changes its parents' covers. Unrelated sequences can keep theirs.
fn timeline_cover_key(project: &Project, id: &str) -> u64 {
    let mut hash = DefaultHasher::new();
    let mut pending = vec![id.to_owned()];
    let mut seen = std::collections::HashSet::new();
    while let Some(id) = pending.pop() {
        if !seen.insert(id.clone()) { continue; }
        id.hash(&mut hash);
        if let Some(object) = project.timeline_objects().iter().find(|v| v["id"] == id) {
            let content = &object["content"];
            content.hash(&mut hash);
            if let Some(segments) = content["segments"].as_array() {
                for segment in segments {
                    pending.push(segment["sourceId"].as_str().unwrap_or(&project.id).to_owned());
                }
            }
        } else {
            let source = project.sources.iter().find(|s| s.id == id);
            let path = source.map_or(&project.source_path, |s| &s.source_path);
            path.hash(&mut hash);
            fs::metadata(path).and_then(|m| m.modified()).ok().hash(&mut hash);
        }
    }
    hash.finish()
}

#[tauri::command]
pub async fn timeline_previews(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project: Project,
) -> Result<Value> {
    let engine = state.engine();
    blocking(move || {
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("timeline-previews");
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        project.validate_timeline_graph()?;
        let mut previews = serde_json::Map::new();
        for object in project.timeline_objects() {
            let Some(id) = object["id"].as_str() else { continue };
            let output = cache.join(format!("{:016x}.png", timeline_cover_key(&project, id)));
            if !output.is_file() {
                let Ok(child) = project.timeline_object(id) else { continue };
                let scale = 384.0 / child.width.max(child.height).max(1) as f64;
                let dimension = |size: u32| ((size as f64 * scale / 2.0).round() as u32).max(1) * 2;
                let time = (child.output_duration() * 0.25).min(2.0);
                let temp = cache.join(format!("{}.png", dogsc_core::new_id()));
                if engine.render_project_frame(&child, time, &temp, dimension(child.width), dimension(child.height)).is_err()
                    || fs::rename(&temp, &output).is_err() {
                    let _ = fs::remove_file(&temp);
                }
            }
            let path = output.to_string_lossy().into_owned();
            if output.is_file() && allow_media(&app, &path).is_ok() {
                previews.insert(id.to_owned(), Value::String(path));
            }
        }
        Ok(Value::Object(previews))
    }).await
}

#[tauri::command]
pub async fn get_media_preview(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
    // Screen group: the displays and the composed size; thumbnails show them side by side.
    screens: Option<Vec<dogsc_core::ScreenTile>>,
    group_size: Option<(u32, u32)>,
) -> Result<Value> {
    let state = state.inner().clone();
    blocking(move || {
        let engine = state.engine();
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        let mut hash = DefaultHasher::new();
        path.hash(&mut hash);
        let group = screens.filter(|s| s.len() > 1).zip(group_size);
        if let Some((tiles, size)) = &group {
            serde_json::to_string(tiles).unwrap_or_default().hash(&mut hash);
            size.hash(&mut hash);
        }
        meta.len().hash(&mut hash);
        meta.modified().ok().hash(&mut hash);
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|e| e.to_string())?
            .join(format!("media-{:x}", hash.finish()));
        fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        // The probe result lives next to the cached thumbnails, so reopening a
        // project does not start ffprobe for media whose previews already exist.
        let info_path = cache.join("info.json");
        let info: dogsc_media::MediaInfo = match fs::read(&info_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        {
            Some(info) => info,
            None => {
                let info = engine.probe(&path)?;
                if let Ok(bytes) = serde_json::to_vec(&info) {
                    let _ = fs::write(&info_path, bytes);
                }
                info
            }
        };
        let mut thumbnails = vec![];
        for i in 0..12 {
            let output = cache.join(format!("thumb-{i}.jpg"));
            if !output.exists() {
                let time = info.duration * i as f64 / 12.0;
                match &group {
                    Some((tiles, size)) => engine.group_thumbnail(&path, tiles, *size, time, &output, 480)?,
                    None => engine.thumbnail(&path, time, &output, 320)?,
                };
            }
            let output = output.to_string_lossy().into_owned();
            allow_media(&app, &output)?;
            thumbnails.push(output);
        }
        let wave_path = cache.join("waveform.json");
        let waveform: Vec<f32> = if !info.has_audio {
            vec![]
        } else if wave_path.exists() {
            serde_json::from_slice(&fs::read(&wave_path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?
        } else {
            let wave = engine.waveform(&path, 256)?;
            fs::write(
                &wave_path,
                serde_json::to_vec(&wave).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            wave
        };
        Ok(json!({"thumbnails":thumbnails,"waveform":waveform}))
    })
    .await
}

/// Path for the next export: `directory` (default: the 渲染输出 folder of the
/// project directory, else of Videos/DogSC), created if needed, with a `_vNN`
/// version when the name is taken.
#[tauri::command]
pub async fn open_export_directory(
    app: AppHandle,
    directory: String,
    project_directory: String,
) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    // Resolve and create the folder with the same defaults as an actual export.
    let target = export_target(app.clone(), directory, project_directory, "导出".into(), "mp4".into()).await?;
    let folder = Path::new(&target).parent().ok_or("找不到导出文件夹。")?;
    app.opener().open_path(folder.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn export_target(
    app: AppHandle,
    directory: String,
    project_directory: String,
    name: String,
    extension: String,
) -> Result<String> {
    if !matches!(extension.as_str(), "mp4" | "m4a" | "mov" | "gif") {
        return Err("导出格式无效。".into());
    }
    let folder = if !directory.trim().is_empty() {
        PathBuf::from(directory.trim())
    } else if !project_directory.trim().is_empty() {
        PathBuf::from(project_directory.trim()).join(crate::export_target::OUTPUT_FOLDER)
    } else {
        app.path()
            .video_dir()
            .map_err(|e| format!("无法定位系统视频目录：{e}"))?
            .join("DogSC")
            .join(crate::export_target::OUTPUT_FOLDER)
    };
    blocking(move || {
        fs::create_dir_all(&folder).map_err(|e| format!("无法创建导出文件夹：{e}"))?;
        Ok(crate::export_target::next_export_path(&folder, &name, &extension)
            .to_string_lossy()
            .into_owned())
    })
    .await
}
#[tauri::command]
pub async fn timeline_object_target(project: Project) -> Result<String> {
    blocking(move || {
        let path = project.extra.get("workspaceProjectPath")
            .or_else(|| project.extra.get("packageRoot"))
            .and_then(Value::as_str).ok_or("请先保存项目，再保存时间轨道。")?;
        let package = workspace::package_directory(Path::new(path))?;
        let media = package.join("media");
        fs::create_dir_all(&media).map_err(|e| e.to_string())?;
        Ok(media.join(format!("timeline-{}.{}", uuid::Uuid::new_v4(), if project.canvas.background == "transparent" { "mov" } else { "mp4" })).to_string_lossy().into_owned())
    }).await
}
#[tauri::command]
pub async fn export_project(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    project: Project,
    options: ExportOptions,
    job_id: Option<String>,
) -> Result<String> {
    project.validate()?;
    let state = state.inner().clone();
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.export_cancel.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("已有导出任务正在运行。".into());
        }
        *active = Some(cancel.clone());
    }
    blocking(move || {
        // Pictures go through NVENC on the NVIDIA GPU: no encoder to choose.
        let engine = state.engine();
        let result = engine.export_project(&project, &options, cancel.clone(), |progress| {
            if let Ok(mut payload) = serde_json::to_value(progress) {
                payload["jobId"] = json!(job_id);
                let _ = app.emit("export-progress", payload);
            }
        });
        if let Ok(mut active) = state.export_cancel.lock() {
            *active = None;
        }
        match &result {
            Ok(path) => {
                let _ = app.emit(
                    "export-progress",
                    json!({"progress":1.0,"done":true,"message":"导出完成","outputPath":path,"jobId":job_id}),
                );
            }
            Err(error) => {
                let _ = app.emit(
                    "export-progress",
                    json!({"error":error,"cancelled":cancel.load(Ordering::Relaxed),"done":true,"jobId":job_id}),
                );
            }
        }
        result
    })
    .await
}
#[tauri::command]
pub fn cancel_export(state: State<'_, Arc<AppState>>) -> Result<()> {
    if let Some(cancel) = state
        .export_cancel
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
    {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[tauri::command]
pub fn load_preferences(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<Value> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    workspace::read_preferences(&preferences_path(&app)?)
}
#[tauri::command]
pub fn save_preferences(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    preferences: Value,
) -> Result<()> {
    let _guard = state.preferences_lock.lock().map_err(|e| e.to_string())?;
    let target = preferences_path(&app)?;
    let mut merged = workspace::read_preferences(&target)?;
    let updates = preferences
        .as_object()
        .ok_or("Preferences must be an object")?;
    let map = merged.as_object_mut().ok_or("Invalid stored preferences")?;
    // Directory ownership belongs to set_project_directory; an older settings
    // window must not restore its stale directory when saving another preference.
    map.extend(
        updates
            .iter()
            .filter(|(key, _)| {
                !matches!(
                    key.as_str(),
                    "projectDirectory"
                        | "workspaceDefaultDirectory"
                        | "workspaceCurrent"
                        | "workspaceRecent"
                        | "captureSettings"
                )
            })
            .map(|(key, value)| (key.clone(), value.clone())),
    );
    workspace::atomic_json(&target, &merged)
}

/// Editing clones and validates the whole project (including every source's pointer
/// events); long recordings take tens of milliseconds, so this runs off the main thread.
#[tauri::command]
pub async fn edit_project(project: Project, action: dogsc_core::EditAction) -> Result<Project> {
    blocking(move || dogsc_core::apply_edit(&project, action)).await
}
#[tauri::command]
pub async fn evaluate_scene(project: Project, time: f64) -> Result<Value> {
    blocking(move || {
        project.validate()?;
        serde_json::to_value(project.scene_at(time)).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub fn import_asset(app: AppHandle, state: State<'_ , Arc<AppState>>, path: String) -> Result<String> {
    let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
    if !path.is_file() {
        return Err("请选择素材文件。".into());
    }
    let path = path.to_string_lossy().into_owned();
    allow_media(&app, &path)?;
    if let Some(root) = selected_project_directory(&app, &state)? {
        let _guard = state.workspace.lock().map_err(|e| e.to_string())?;
        crate::project_resources::remember(&root, &path, &path)?;
    }
    Ok(path)
}

#[tauri::command]
pub async fn open_recorder_window(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        crate::recorder_panel::open(&app, state.recorder_panel_expanded.load(Ordering::Relaxed))?;
        crate::capture_frame::start(&app, &state, read_capture_settings(&app, &state)?)
    })
    .await
}
#[tauri::command]
pub async fn resize_recorder_panel(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    expanded: bool,
    recording: Option<bool>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || {
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        if let Some(recording) = recording {
            crate::recorder_panel::resize_with_state(&app, expanded, recording)?;
        } else {
            crate::recorder_panel::resize(&app, expanded)?;
        }
        state
            .recorder_panel_expanded
            .store(expanded, Ordering::Relaxed);
        app.emit("recorder-panel-changed", json!({"expanded":expanded}))
            .map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn open_memo_window(app: AppHandle) -> Result<()> {
    if let Some(window) = app.get_webview_window("memo") {
        window.show().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    tauri::WebviewWindowBuilder::new(
        &app,
        "memo",
        tauri::WebviewUrl::App("index.html?view=memo".into()),
    )
    .title("DogSC · 备忘录")
    .transparent(true)
    .background_color(tauri::webview::Color(0, 0, 0, 0))
    .inner_size(440.0, 400.0)
    .min_inner_size(300.0, 200.0)
    .always_on_top(true)
    .content_protected(true)
    .resizable(true)
    .on_page_load(|webview, payload| {
        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
            crate::capture_frame::reinforce_capture_exclusion(&webview);
        }
    })
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Floating monitor: an independent borderless window (a copy of the viewer)
/// that can be moved to any screen and made fullscreen there. Toggles.
#[tauri::command]
pub async fn toggle_monitor_window(app: AppHandle, width: Option<f64>, height: Option<f64>) -> Result<bool> {
    if let Some(window) = app.get_webview_window("monitor") {
        // The GPU preview stops drawing into it first.
        crate::gpu_preview::detach_monitor(&app.state::<crate::gpu_preview::GpuPreview>());
        // Destroy, not close: closing waits on the page's close handler.
        window.destroy().map_err(|e| e.to_string())?;
        return Ok(false);
    }
    let (width, height) = (width.unwrap_or(640.0).clamp(240.0, 4000.0), height.unwrap_or(360.0).clamp(135.0, 4000.0));
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        "monitor",
        tauri::WebviewUrl::App("index.html?view=monitor".into()),
    )
    .title("")
    .decorations(false)
    .shadow(false)
    .resizable(true)
    .always_on_top(true)
    // The monitor is an output view: screenshots and screen capture must see it.
    .content_protected(false)
    .inner_size(width, height)
    .min_inner_size(240.0, 135.0)
    .background_color(tauri::webview::Color(0, 0, 0, 255))
    .build()
    .map_err(|e| e.to_string())?;
    crate::recorder_panel::native_frame::install(&window)?;
    Ok(true)
}
#[tauri::command]
pub async fn open_region_selector(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    source_id: String,
) -> Result<()> {
    // Compatibility command: one permanent hollow frame, never a second selector.
    let state = state.inner().clone();
    blocking(move || {
        let previous = read_capture_settings(&app, &state)?.ok_or("请先选择录制来源。")?;
        let next = crate::capture_frame::adjustment_settings(
            &previous,
            &source_id,
            &state.engine().list_sources()?,
        )?;
        let applied = commit_capture_settings(&app, &state, next)?;
        if let Some(old) = app.get_webview_window("region") {
            old.close().map_err(|e| e.to_string())?;
        }
        let _guard = state
            .recorder_panel_lock
            .lock()
            .map_err(|e| e.to_string())?;
        crate::recorder_panel::open(&app, state.recorder_panel_expanded.load(Ordering::Relaxed))?;
        crate::capture_frame::start(&app, &state, Some(applied))?;
        state.capture_frame.invalidate();
        Ok(())
    })
    .await
}

#[derive(serde::Deserialize)]
pub struct SelectionRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[tauri::command]
pub fn complete_region_selection(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    window: tauri::WebviewWindow,
    rect: SelectionRect,
) -> Result<()> {
    if window.label() != "region" {
        return Err("区域选择只能由框选窗口提交。".into());
    }
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let position = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let region = selection_to_region(rect, scale, position, size)?;
    let previous = read_capture_settings(&app, &state)?.ok_or("请先选择录制来源。")?;
    let settings =
        crate::capture_frame::recognize(&previous, region, &state.engine().list_sources()?, scale)?;
    commit_capture_settings(&app, &state, settings)?;
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_region_selection_context(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Value> {
    Ok(
        json!({"sources":state.engine().list_sources()?,"settings":read_capture_settings(&app,&state)?}),
    )
}
#[tauri::command]
pub fn get_capture_frame_state(
    state: State<'_, Arc<AppState>>,
) -> Result<Option<crate::capture_frame::FrameState>> {
    Ok(state
        .capture_frame
        .snapshot
        .lock()
        .map_err(|e| e.to_string())?
        .clone())
}
#[tauri::command]
pub async fn begin_capture_frame_drag(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    window: tauri::WebviewWindow,
    direction: String,
    pointer: Option<crate::capture_frame::PointerAnchor>,
) -> Result<()> {
    let state = state.inner().clone();
    blocking(move || crate::capture_frame::begin_drag(&app, &state, &window, &direction, pointer)).await
}

fn selection_to_region(
    rect: SelectionRect,
    scale: f64,
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
) -> Result<dogsc_media::Region> {
    if [rect.x, rect.y, rect.width, rect.height]
        .iter()
        .any(|v| !v.is_finite() || *v < 0.0)
        || rect.width < 16.0
        || rect.height < 16.0
    {
        return Err("录制区域过小或坐标无效。".into());
    }
    if !scale.is_finite() || scale <= 0.0 {
        return Err("显示器缩放比例无效。".into());
    }
    if (rect.x + rect.width) * scale > size.width as f64 + 1.0
        || (rect.y + rect.height) * scale > size.height as f64 + 1.0
    {
        return Err("录制区域超出显示器范围。".into());
    }
    let x = (rect.x * scale).round() as u32;
    let y = (rect.y * scale).round() as u32;
    Ok(dogsc_media::Region {
        x: position.x + x as i32,
        y: position.y + y as i32,
        width: (rect.width * scale)
            .round()
            .min(size.width.saturating_sub(x) as f64) as u32
            & !1,
        height: (rect.height * scale)
            .round()
            .min(size.height.saturating_sub(y) as f64) as u32
            & !1,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn empty_project_adopts_first_source_as_primary_media() {
        let take = Project::new("take", "C:/media/take.mp4", 4.0, 1920, 1080, 30.0);
        let mut project = Project::new("empty", "", 0.0, 2560, 1440, 30.0);
        assert!(!adopt_primary_source(&mut project), "nothing to adopt without sources");
        project.sources.push(dogsc_core::SourceAsset::from_project(&take));
        assert!(adopt_primary_source(&mut project));
        assert_eq!(project.source_path, "C:/media/take.mp4");
        assert!(!adopt_primary_source(&mut project), "existing primary media is kept");
    }
    #[test]
    fn recording_transition_blocks_overlapping_start_and_workspace_switch_and_releases_on_error() {
        let state = AppState::new("ffmpeg".into(), "ffprobe".into());
        {
            let _first = RecordingTransition::begin(&state).unwrap();
            assert!(RecordingTransition::begin(&state).is_err());
            assert!(require_idle_project_switch(&state).is_err());
            assert!(state.recording_transition.load(Ordering::Acquire));
        }
        assert!(!state.recording_transition.load(Ordering::Acquire));
        assert!(require_idle_project_switch(&state).is_ok());
        assert!(RecordingTransition::begin(&state).is_ok());
    }
    #[test]
    fn recording_tracks_keep_camera_off_intervals_when_opened() {
        let directory = std::env::temp_dir().join(format!("dogsc-tracks-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let path = directory
            .join("recording.mp4")
            .to_string_lossy()
            .into_owned();
        let info = MediaInfo {
            path: path.clone(),
            duration: 5.0,
            width: 1280,
            height: 720,
            fps: 30.0,
            has_audio: false,
            video_codec: Some("h264".into()),
            audio_codec: None,
            camera_path: Some(directory.join("camera.mp4").to_string_lossy().into_owned()),
            microphone_path: None,
            screens: vec![],
        };
        assert!(project_from_media(info.clone())
            .unwrap()
            .camera
            .active_ranges
            .is_none());
        workspace::atomic_json(
            Path::new(&format!("{path}.tracks.json")),
            &json!({"version":1,"cameraActiveRanges":[{"start":1.0,"end":3.0}]}),
        )
        .unwrap();
        let project = project_from_media(info.clone()).unwrap();
        assert_eq!(project.camera.active_ranges.as_ref().unwrap().len(), 1);
        assert_eq!(
            project
                .scene_at(0.5)
                .unwrap()
                .effects
                .camera
                .unwrap()
                .opacity,
            0.0
        );
        assert_eq!(
            project
                .scene_at(2.0)
                .unwrap()
                .effects
                .camera
                .unwrap()
                .opacity,
            1.0
        );
        fs::write(format!("{path}.tracks.json"), b"corrupt").unwrap();
        assert!(project_from_media(info).is_err());
        fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn region_handles_negative_monitor_origin_and_fractional_dpi() {
        let region = selection_to_region(
            SelectionRect {
                x: 10.0,
                y: 20.0,
                width: 101.0,
                height: 81.0,
            },
            1.25,
            tauri::PhysicalPosition::new(-1920, 0),
            tauri::PhysicalSize::new(1920, 1080),
        )
        .unwrap();
        assert_eq!(
            (region.x, region.y, region.width, region.height),
            (-1907, 25, 126, 100)
        );
    }
    #[test]
    fn region_rejects_invalid_bounds_and_keeps_even_encoder_dimensions() {
        let origin = tauri::PhysicalPosition::new(0, 0);
        let size = tauri::PhysicalSize::new(1920, 1080);
        for rect in [
            SelectionRect {
                x: -1.0,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: f64::NAN,
                height: 100.0,
            },
            SelectionRect {
                x: 1900.0,
                y: 0.0,
                width: 40.0,
                height: 100.0,
            },
        ] {
            assert!(selection_to_region(rect, 1.0, origin, size).is_err());
        }
        let region = selection_to_region(
            SelectionRect {
                x: 0.0,
                y: 0.0,
                width: 1919.0,
                height: 1079.0,
            },
            1.0,
            origin,
            size,
        )
        .unwrap();
        assert_eq!((region.width, region.height), (1918, 1078));
    }
}
