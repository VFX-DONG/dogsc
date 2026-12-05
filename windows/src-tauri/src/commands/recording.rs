use super::*;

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
