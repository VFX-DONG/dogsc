use super::*;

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
