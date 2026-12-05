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


mod export;
mod media;
mod projects;
mod recording;
mod subtitles;
mod windows;

pub use export::*;
pub use media::*;
pub use projects::*;
pub use recording::*;
pub use subtitles::*;
pub use windows::*;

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

fn allow_media(app: &AppHandle, path: &str) -> Result<()> {
    app.asset_protocol_scope()
        .allow_file(path)
        .map_err(|e| e.to_string())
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
}
