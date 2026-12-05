use super::*;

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
