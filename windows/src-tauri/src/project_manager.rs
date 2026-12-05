//! A workspace groups independent recording takes and their editable packages.
//! Temporary workspaces are persistent too; their name describes how they were
//! created, never a permission to delete the user's footage.
use crate::workspace::{self, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, path::Path};

const MANIFEST: &str = ".dogsc-workspace.json";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProject {
    pub id: String,
    pub name: String,
    pub directory: String,
    pub temporary: bool,
    pub last_opened_at: u64,
    /// Format chosen when the project was created; applied to its first timeline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceState {
    pub default_directory: String,
    pub current: Option<WorkspaceProject>,
    pub recent: Vec<WorkspaceProject>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceRecording {
    pub id: String,
    pub name: String,
    pub project_path: String,
    pub modified_at: u64,
}

pub fn list_recordings(directory: &Path) -> Result<Vec<WorkspaceRecording>> {
    let directory = workspace::existing_directory(directory)?;
    let mut recordings = Vec::new();
    for parent in [directory.clone(), directory.join("projects")] {
        if !parent.is_dir() {
            continue;
        }
        for entry in fs::read_dir(&parent).map_err(|e| format!("无法读取工程列表：{e}"))? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case("main.dogscproject"))
            {
                continue;
            }
            if !path.is_dir()
                || path
                    .extension()
                    .is_none_or(|s| !s.eq_ignore_ascii_case("dogscproject"))
            {
                continue;
            }
            let windows = path.join("windows-project.json");
            let manifest = if windows.exists() {
                windows
            } else {
                path.join("project.json")
            };
            let Some(value) = workspace::read_json(&manifest)? else {
                continue;
            }; // unused recording reservation
            let metadata = fs::metadata(&manifest).map_err(|e| e.to_string())?;
            let modified_at = metadata
                .modified()
                .map_err(|e| e.to_string())?
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
                .min(u64::MAX as u128) as u64;
            let project_path = plain_path(&path.to_string_lossy());
            let id = value
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or(&project_path)
                .to_owned();
            let name = value
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    path.file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned()
                });
            recordings.push(WorkspaceRecording {
                id,
                name,
                project_path,
                modified_at,
            });
        }
    }
    recordings.sort_by(|a, b| {
        b.modified_at
            .cmp(&a.modified_at)
            .then_with(|| a.project_path.cmp(&b.project_path))
    });
    Ok(recordings)
}

/// Only actual, immediate take packages belonging to this workspace are mutable.
/// Canonical containment alone is insufficient: a projects junction could point
/// outside the workspace, and a manifest link could redirect an atomic rename.
fn owned_recording(
    directory: &Path,
    requested: &Path,
) -> Result<(std::path::PathBuf, WorkspaceRecording)> {
    let root = workspace::existing_directory(directory)?;
    if requested
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("素材路径不能包含父目录跳转。".into());
    }
    let target = requested
        .canonicalize()
        .map_err(|e| format!("素材工程不可访问：{e}"))?;
    if target == root || !target.starts_with(&root) {
        return Err("只能修改当前项目内的录制素材。".into());
    }
    for path in [requested, requested.parent().ok_or("素材路径缺少父目录。")?] {
        if fs::symlink_metadata(path)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("不能修改链接指向的素材工程。".into());
        }
    }
    let recording = list_recordings(&root)?
        .into_iter()
        .find(|r| Path::new(&r.project_path).canonicalize().ok().as_ref() == Some(&target))
        .ok_or("这不是当前项目素材列表中的录制，主工程和外部文件不可修改。")?;
    for name in ["project.json", "windows-project.json"] {
        if let Ok(meta) = fs::symlink_metadata(target.join(name)) {
            if meta.file_type().is_symlink() {
                return Err("素材清单不能是链接。".into());
            }
        }
    }
    Ok((target, recording))
}

pub fn rename_recording(
    directory: &Path,
    project_path: &Path,
    name: &str,
) -> Result<WorkspaceRecording> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 || name.chars().any(char::is_control) {
        return Err("素材名称须为 1 到 200 个可见字符。".into());
    }
    let (package, mut recording) = owned_recording(directory, project_path)?;
    let native = package.join("windows-project.json");
    let manifest = if native.exists() {
        native
    } else {
        package.join("project.json")
    };
    let mut value = workspace::read_json(&manifest)?.ok_or("素材工程清单已消失。")?;
    let object = value.as_object_mut().ok_or("素材工程清单格式无效。")?;
    object.insert("name".into(), json!(name));
    workspace::atomic_json(&manifest, &value)?;
    recording.name = name.to_owned();
    recording.modified_at = workspace::epoch_millis();
    Ok(recording)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashedRecording {
    pub trash_path: String,
}

pub fn trash_recording(directory: &Path, project_path: &Path) -> Result<TrashedRecording> {
    let root = workspace::existing_directory(directory)?;
    let (package, recording) = owned_recording(&root, project_path)?;
    let trash = root.join(".trash");
    if let Ok(meta) = fs::symlink_metadata(&trash) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err("项目回收目录不能是链接或文件。".into());
        }
    }
    fs::create_dir_all(&trash).map_err(|e| format!("无法建立项目回收目录：{e}"))?;
    if !trash
        .canonicalize()
        .map_err(|e| e.to_string())?
        .starts_with(&root)
    {
        return Err("回收目录超出当前项目。".into());
    }
    let entry = trash.join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&entry).map_err(|e| e.to_string())?;
    let destination = entry.join(package.file_name().ok_or("无效的素材目录。")?);
    workspace::atomic_json(
        &entry.join("restore.json"),
        &json!({
            "version":1,"id":recording.id,"name":recording.name,
            "originalPath":package,"trashedAt":workspace::epoch_millis()
        }),
    )?;
    // Rename on the same filesystem is atomic. Original recording files and
    // copies in main.dogscproject deliberately remain available for undo.
    fs::rename(&package, &destination)
        .map_err(|e| format!("素材未移入回收目录，原工程仍保留：{e}"))?;
    Ok(TrashedRecording {
        trash_path: destination.to_string_lossy().into_owned(),
    })
}

/// Paths are stored and shown without the Windows verbatim prefix.
pub fn plain_path(path: &str) -> String {
    path.strip_prefix(r"\\?\").unwrap_or(path).to_owned()
}

pub fn state(preferences: &mut Value, fallback: &Path) -> Result<WorkspaceState> {
    let configured_default = preferences
        .get("workspaceDefaultDirectory")
        .and_then(Value::as_str)
        .filter(|p| !p.is_empty());
    // A disconnected custom default must not prevent opening a different saved
    // workspace, or prevent the user from changing that default in settings.
    let default_directory = if let Some(path) = configured_default {
        path.to_owned()
    } else {
        fs::create_dir_all(fallback).map_err(|e| format!("默认项目目录不可访问：{e}"))?;
        workspace::existing_directory(fallback)?
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_owned()
    };
    let mut current: Option<WorkspaceProject> = preferences
        .get("workspaceCurrent")
        .map(|value| {
            serde_json::from_value(value.clone()).map_err(|e| format!("当前项目信息损坏：{e}"))
        })
        .transpose()?
        .flatten();
    let mut recent: Vec<WorkspaceProject> = preferences
        .get("workspaceRecent")
        .map(|value| {
            serde_json::from_value(value.clone()).map_err(|e| format!("最近项目信息损坏：{e}"))
        })
        .transpose()?
        .unwrap_or_default();
    // 0.1.2's chosen directory already contains takes. Adopt it in place.
    // The presence of workspaceCurrent:null means this migration already ran.
    if !preferences
        .as_object()
        .is_some_and(|p| p.contains_key("workspaceCurrent"))
    {
        if let Some(path) = preferences
            .get("projectDirectory")
            .and_then(Value::as_str)
            .filter(|p| !p.is_empty())
        {
            let adopted = open(Path::new(path))?;
            recent.retain(|p| p.id != adopted.id);
            recent.insert(0, adopted.clone());
            current = Some(adopted);
        }
    }
    // Older versions stored canonical `\?\` paths; normalize them once here.
    let default_directory = plain_path(&default_directory);
    if let Some(project) = current.as_mut() {
        project.directory = plain_path(&project.directory);
    }
    for project in &mut recent {
        project.directory = plain_path(&project.directory);
    }
    let state = WorkspaceState {
        default_directory,
        current,
        recent,
    };
    store(preferences, &state);
    Ok(state)
}

pub fn store(preferences: &mut Value, state: &WorkspaceState) {
    preferences["workspaceDefaultDirectory"] = json!(state.default_directory);
    preferences["workspaceCurrent"] = json!(state.current);
    preferences["workspaceRecent"] = json!(state.recent);
    preferences["projectDirectory"] = json!(state.current.as_ref().map(|p| &p.directory));
}

pub fn activate(state: &mut WorkspaceState, project: WorkspaceProject) {
    state
        .recent
        .retain(|p| p.id != project.id && p.directory != project.directory);
    state.recent.insert(0, project.clone());
    state.recent.truncate(30);
    state.current = Some(project);
}

pub fn create(parent: &Path, name: &str, temporary: bool) -> Result<WorkspaceProject> {
    let name = name.trim();
    if name.is_empty() {
        return Err("请输入项目名称。".into());
    }
    if name.chars().count() > 120 {
        return Err("项目名称最多120个字符。".into());
    }
    let parent = workspace::existing_directory(parent)?;
    let id = uuid::Uuid::new_v4().to_string();
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(64)
        .collect();
    let safe = safe.trim_end_matches([' ', '.']);
    // Prefix avoids Windows reserved device names; UUID avoids same-name loss.
    let directory = parent.join(format!("DogSC-{safe}-{}", &id[..8]));
    fs::create_dir(&directory).map_err(|e| format!("无法创建项目：{e}"))?;
    let directory = workspace::prepare_directory(&directory)?;
    let project = WorkspaceProject {
        id,
        name: name.into(),
        directory: plain_path(&directory.to_string_lossy()),
        temporary,
        last_opened_at: workspace::epoch_millis(),
        format: None,
    };
    workspace::atomic_json(&directory.join(MANIFEST), &project)?;
    Ok(project)
}

pub fn open(directory: &Path) -> Result<WorkspaceProject> {
    if directory
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("dogscproject"))
    {
        return Err(
            "这是单次录制工程包，请选择其所属的项目工作区文件夹；编辑该工程请使用打开工程。".into(),
        );
    }
    let directory = workspace::prepare_directory(directory)?;
    let manifest = directory.join(MANIFEST);
    let mut project = match workspace::read_json(&manifest)? {
        Some(value) => {
            let p: WorkspaceProject = serde_json::from_value(value)
                .map_err(|e| format!("项目索引损坏，原始文件未修改：{e}"))?;
            if p.id.is_empty() || p.name.trim().is_empty() {
                return Err("项目索引缺少名称或标识，原始文件未修改。".into());
            }
            p
        }
        None => WorkspaceProject {
            id: uuid::Uuid::new_v4().to_string(),
            name: directory
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| "DogSC 项目".into()),
            directory: String::new(),
            temporary: false,
            last_opened_at: 0,
            format: None,
        },
    };
    project.directory = plain_path(&directory.to_string_lossy());
    project.last_opened_at = workspace::epoch_millis();
    workspace::atomic_json(&manifest, &project)?;
    Ok(project)
}

/// One row of the startup project list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    #[serde(flatten)]
    pub project: WorkspaceProject,
    pub modified_at: u64,
    pub available: bool,
    pub recent: bool,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub fps: Option<f64>,
    pub duration: Option<f64>,
    pub recordings: usize,
}

fn modified_millis(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(0)
}

fn directory_key(path: &str) -> String {
    let path = Path::new(path);
    path.canonicalize()
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .trim_end_matches(['\\', '/'])
        .to_lowercase()
}

/// Format, duration and modification time from a workspace's main timeline.
fn summarize(project: WorkspaceProject, recent: bool, quick: bool) -> ProjectSummary {
    let directory = Path::new(&project.directory);
    let available = directory.is_dir();
    let main = directory.join("main.dogscproject");
    let manifest = [main.join("windows-project.json"), main.join("project.json")]
        .into_iter()
        .find(|p| p.is_file());
    let value = manifest.as_ref().filter(|_| !quick)
        .and_then(|p| workspace::read_json(p).ok().flatten());
    let format = value.as_ref().and_then(|v| v.pointer("/canvas/format")).or(project.format.as_ref());
    let number = |key: &str| {
        format
            .and_then(|f| f.get(key))
            .or_else(|| value.as_ref().and_then(|v| v.get(key)))
            .and_then(Value::as_f64)
    };
    let duration = value
        .as_ref()
        .and_then(|v| v.get("segments"))
        .and_then(Value::as_array)
        .map(|segments| {
            segments
                .iter()
                .map(|s| {
                    let length = s.get("sourceDuration").and_then(Value::as_f64).unwrap_or(0.0);
                    let rate = s
                        .get("playbackRate")
                        .and_then(Value::as_f64)
                        .filter(|r| *r > 0.0)
                        .unwrap_or(1.0);
                    length / rate
                })
                .sum()
        });
    let modified_at = manifest
        .as_deref()
        .map(modified_millis)
        .unwrap_or(0)
        .max(modified_millis(&directory.join(MANIFEST)))
        .max(project.last_opened_at);
    let recordings = if available && !quick {
        list_recordings(directory).map(|r| r.len()).unwrap_or(0)
    } else {
        0
    };
    ProjectSummary {
        modified_at,
        available,
        recent,
        width: number("width").map(|v| v as u64),
        height: number("height").map(|v| v as u64),
        fps: number("fps"),
        duration,
        recordings,
        project,
    }
}

/// Recently opened projects plus every workspace in the default directory,
/// without duplicates, most recently modified first.
pub fn summaries(state: &WorkspaceState) -> Vec<ProjectSummary> {
    summaries_with_detail(state, false)
}

/// Startup only needs identity and file metadata; defer parsing every timeline/take.
pub fn summaries_with_detail(state: &WorkspaceState, quick: bool) -> Vec<ProjectSummary> {
    let mut seen = std::collections::HashSet::new();
    let mut rows = Vec::new();
    for project in &state.recent {
        if seen.insert(directory_key(&project.directory)) {
            rows.push(summarize(project.clone(), true, quick));
        }
    }
    if let Ok(entries) = fs::read_dir(&state.default_directory) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(value) = workspace::read_json(&path.join(MANIFEST)).ok().flatten() else {
                continue;
            };
            let Ok(mut project) = serde_json::from_value::<WorkspaceProject>(value) else {
                continue;
            };
            if project.id.is_empty() || project.name.trim().is_empty() {
                continue;
            }
            project.directory = path.to_string_lossy().into_owned();
            if seen.insert(directory_key(&project.directory))
                && !state.recent.iter().any(|r| r.id == project.id)
            {
                rows.push(summarize(project, false, quick));
            }
        }
    }
    rows.sort_by(|a, b| {
        b.modified_at
            .cmp(&a.modified_at)
            .then_with(|| a.project.name.cmp(&b.project.name))
    });
    rows
}

/// Rename a workspace in its manifest and in the recent list.
pub fn rename(state: &mut WorkspaceState, directory: &Path, name: &str) -> Result<WorkspaceProject> {
    let name = name.trim();
    if name.is_empty() {
        return Err("请输入项目名称。".into());
    }
    if name.chars().count() > 120 {
        return Err("项目名称最多120个字符。".into());
    }
    let directory = workspace::existing_directory(directory)?;
    let manifest = directory.join(MANIFEST);
    let value = workspace::read_json(&manifest)?.ok_or("这不是 DogSC 项目文件夹。")?;
    let mut project: WorkspaceProject =
        serde_json::from_value(value).map_err(|e| format!("项目索引损坏，原始文件未修改：{e}"))?;
    project.name = name.into();
    project.directory = plain_path(&directory.to_string_lossy());
    workspace::atomic_json(&manifest, &project)?;
    let key = directory_key(&project.directory);
    for entry in state.recent.iter_mut().chain(state.current.iter_mut()) {
        if entry.id == project.id || directory_key(&entry.directory) == key {
            entry.name = project.name.clone();
        }
    }
    Ok(project)
}

/// Promote in place, preserving the workspace's identity, name and media paths.
pub fn make_permanent(state: &mut WorkspaceState, directory: &Path) -> Result<WorkspaceProject> {
    let directory = workspace::existing_directory(directory)?;
    let manifest = directory.join(MANIFEST);
    let value = workspace::read_json(&manifest)?.ok_or("这不是 DogSC 项目文件夹。")?;
    let mut project: WorkspaceProject =
        serde_json::from_value(value).map_err(|e| format!("项目索引损坏，原始文件未修改：{e}"))?;
    project.temporary = false;
    project.directory = plain_path(&directory.to_string_lossy());
    workspace::atomic_json(&manifest, &project)?;
    let key = directory_key(&project.directory);
    for entry in state.recent.iter_mut().chain(state.current.iter_mut()) {
        if entry.id == project.id || directory_key(&entry.directory) == key {
            entry.temporary = false;
        }
    }
    Ok(project)
}

/// Remove a workspace from the recent list; its files are untouched.
pub fn forget(state: &mut WorkspaceState, directory: &str) {
    let key = directory_key(directory);
    state.recent.retain(|p| directory_key(&p.directory) != key);
    if state
        .current
        .as_ref()
        .is_some_and(|p| directory_key(&p.directory) == key)
    {
        state.current = None;
    }
}

/// Whether a folder is a DogSC workspace (guards destructive commands).
pub fn is_workspace(directory: &Path) -> bool {
    directory.join(MANIFEST).is_file()
}

/// Re-read the manifest at execution time: a reviewed temporary project may have
/// since been promoted. Never recycle the active project or a folder containing it.
pub fn validate_trash(directory: &Path, current: Option<&WorkspaceProject>, temporary_only: bool) -> Result<()> {
    let directory = workspace::existing_directory(directory)?;
    if !is_workspace(&directory) { return Err("只能把 DogSC 项目文件夹移到回收站。".into()); }
    let value = workspace::read_json(&directory.join(MANIFEST))?.ok_or("只能把 DogSC 项目文件夹移到回收站。")?;
    let project: WorkspaceProject = serde_json::from_value(value).map_err(|e| format!("项目索引损坏：{e}"))?;
    if let Some(current) = current {
        let active = workspace::existing_directory(Path::new(&current.directory))?;
        if current.id == project.id || active.starts_with(&directory) {
            return Err("已跳过当前项目，请先切换到其他项目。".into());
        }
    }
    if temporary_only && !project.temporary {
        return Err("项目已转为正式项目，已跳过。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(std::path::PathBuf);
    impl Temp {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("dogsc-projects-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn saved_take(root: &Path) -> WorkspaceRecording {
        fs::create_dir_all(root.join("projects")).unwrap();
        fs::write(root.join("original.mp4"), b"original-video").unwrap();
        let project = dogsc_core::Project::new(
            "take",
            root.join("original.mp4").to_string_lossy(),
            2.0,
            640,
            360,
            30.0,
        );
        workspace::autosave(
            &project,
            Some(&root.join("projects/take.dogscproject").to_string_lossy()),
            None,
        )
        .unwrap();
        list_recordings(root).unwrap().remove(0)
    }
    #[test]
    fn recording_rename_preserves_identity_unknown_metadata_and_media() {
        let temp = Temp::new();
        let take = saved_take(&temp.0);
        let manifest = Path::new(&take.project_path).join("project.json");
        let mut value = workspace::read_json(&manifest).unwrap().unwrap();
        value["futureFeature"] = json!({"unknown":true});
        workspace::atomic_json(&manifest, &value).unwrap();
        let renamed =
            rename_recording(&temp.0, Path::new(&take.project_path), "  新名称  ").unwrap();
        assert_eq!(renamed.id, take.id);
        assert_eq!(renamed.project_path, take.project_path);
        let after = workspace::read_json(&manifest).unwrap().unwrap();
        assert_eq!(after["name"], "新名称");
        assert_eq!(after["futureFeature"], value["futureFeature"]);
        assert_eq!(after["sourcePath"], value["sourcePath"]);
        assert!(rename_recording(&temp.0, Path::new(&take.project_path), "\n").is_err());
        assert_eq!(
            fs::read(temp.0.join("original.mp4")).unwrap(),
            b"original-video"
        );
    }
    #[test]
    fn trash_keeps_recoverable_package_and_rejects_main_root_and_external_paths() {
        let temp = Temp::new();
        let external = Temp::new();
        let take = saved_take(&temp.0);
        let outside = saved_take(&external.0);
        assert!(trash_recording(&temp.0, &temp.0).is_err());
        assert!(trash_recording(&temp.0, Path::new(&outside.project_path)).is_err());
        fs::create_dir(temp.0.join("main.dogscproject")).unwrap();
        fs::write(temp.0.join("main.dogscproject/project.json"), b"{}").unwrap();
        assert!(trash_recording(&temp.0, &temp.0.join("main.dogscproject")).is_err());
        let result = trash_recording(&temp.0, Path::new(&take.project_path)).unwrap();
        assert!(!Path::new(&take.project_path).exists());
        assert!(Path::new(&result.trash_path).join("project.json").is_file());
        let restore = workspace::read_json(
            &Path::new(&result.trash_path)
                .parent()
                .unwrap()
                .join("restore.json"),
        )
        .unwrap()
        .unwrap();
        assert_eq!(restore["id"], take.id);
        assert!(list_recordings(&temp.0).unwrap().is_empty());
        assert_eq!(
            fs::read(temp.0.join("original.mp4")).unwrap(),
            b"original-video"
        );
        fs::rename(&result.trash_path, &take.project_path).unwrap();
        assert_eq!(list_recordings(&temp.0).unwrap()[0].id, take.id);
    }
    #[cfg(windows)]
    #[test]
    fn trash_rejects_junction_escape() {
        let temp = Temp::new();
        let external = Temp::new();
        let take = saved_take(&temp.0);
        // Junctions can be created without developer-mode symlink permission.
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(temp.0.join(".trash"))
            .arg(&external.0)
            .output()
            .unwrap();
        assert!(status.status.success());
        assert!(trash_recording(&temp.0, Path::new(&take.project_path)).is_err());
        assert!(Path::new(&take.project_path).is_dir());
        fs::remove_dir(temp.0.join(".trash")).unwrap();
    }
    #[test]
    fn first_launch_has_no_project_and_temporary_is_persistent() {
        let temp = Temp::new();
        let mut prefs = json!({});
        let initial = state(&mut prefs, &temp.0).unwrap();
        assert!(initial.current.is_none());
        let p = create(&temp.0, "临时录制", true).unwrap();
        let reopened = open(Path::new(&p.directory)).unwrap();
        assert_eq!(p.id, reopened.id);
        assert!(reopened.temporary);
        assert!(Path::new(&reopened.directory).join("recordings").is_dir());
    }
    #[test]
    fn same_names_and_path_characters_cannot_overwrite_another_project() {
        let temp = Temp::new();
        let a = create(&temp.0, "../CON:demo", false).unwrap();
        let b = create(&temp.0, "../CON:demo", false).unwrap();
        assert_ne!(a.directory, b.directory);
        assert_ne!(a.id, b.id);
        assert_eq!(
            Path::new(&a.directory).parent().unwrap().canonicalize().unwrap(),
            temp.0.canonicalize().unwrap()
        );
    }
    #[test]
    fn legacy_root_is_adopted_without_moving_recordings() {
        let temp = Temp::new();
        fs::create_dir(temp.0.join("recordings")).unwrap();
        fs::write(temp.0.join("recordings/old.mp4"), b"original").unwrap();
        let mut prefs = json!({"projectDirectory":temp.0});
        let one = state(&mut prefs, &temp.0).unwrap();
        let two = state(&mut prefs, &temp.0).unwrap();
        assert_eq!(one.current.unwrap().id, two.current.unwrap().id);
        assert_eq!(
            fs::read(temp.0.join("recordings/old.mp4")).unwrap(),
            b"original"
        );
    }
    #[test]
    fn corrupt_project_index_is_never_replaced() {
        let temp = Temp::new();
        fs::write(temp.0.join(MANIFEST), b"broken").unwrap();
        assert!(open(&temp.0).is_err());
        assert_eq!(fs::read(temp.0.join(MANIFEST)).unwrap(), b"broken");
    }
    #[test]
    fn multiple_recordings_remain_in_one_workspace_and_packages_are_not_adopted() {
        let temp = Temp::new();
        let p = create(&temp.0, "My workspace", false).unwrap();
        let mut session = workspace::Workspace::default();
        let root = Path::new(&p.directory);
        for label in ["take one", "take two"] {
            let reserved = session.prepare(root).unwrap();
            session.begin(&reserved.output_path, root).unwrap();
            fs::write(&reserved.output_path, label.as_bytes()).unwrap();
            let clip = dogsc_core::Project::new(label, &reserved.output_path, 1.0, 1280, 720, 30.0);
            workspace::autosave(&clip, Some(&reserved.project_path), None).unwrap();
            session.take_active();
        }
        let clips = list_recordings(root).unwrap();
        assert_eq!(clips.len(), 2);
        assert_ne!(clips[0].id, clips[1].id);
        assert!(clips
            .iter()
            .all(|c| Path::new(&c.project_path).starts_with(root)));
        assert!(open(Path::new(&clips[0].project_path)).is_err());
        assert!(!Path::new(&clips[0].project_path).join(MANIFEST).exists());
    }

    #[test]
    fn trash_validation_protects_current_and_promoted_projects() {
        let temp = Temp::new();
        let temporary = create(&temp.0, "Temporary", true).unwrap();
        let formal = create(&temp.0, "Formal", false).unwrap();
        let path = Path::new(&temporary.directory);
        assert!(validate_trash(path, Some(&formal), true).is_ok());
        assert!(validate_trash(path, Some(&temporary), true).is_err());
        assert!(validate_trash(Path::new(&formal.directory), None, true).is_err());
        assert!(validate_trash(Path::new(&formal.directory), None, false).is_ok());
        assert!(validate_trash(&temp.0, None, true).is_err());
        let child = create(path, "Nested current", true).unwrap();
        assert!(validate_trash(path, Some(&child), true).is_err());
        let mut registry = WorkspaceState { default_directory: temp.0.to_string_lossy().into_owned(), current: None, recent: vec![temporary.clone()] };
        make_permanent(&mut registry, path).unwrap();
        // The original candidate still says temporary; the disk manifest wins.
        assert!(temporary.temporary);
        assert!(validate_trash(path, None, true).is_err());
        assert!(path.exists());
    }

    #[test]
    fn summaries_merge_recent_and_default_directory_without_duplicates() {
        let temp = Temp::new();
        let a = create(&temp.0, "Alpha", false).unwrap();
        let b = create(&temp.0, "Beta", false).unwrap();
        let mut state = WorkspaceState {
            default_directory: temp.0.to_string_lossy().into_owned(),
            current: None,
            recent: vec![a.clone()],
        };
        let rows = summaries(&state);
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|r| r.project.id == a.id && r.recent));
        assert!(rows.iter().any(|r| r.project.id == b.id && !r.recent));
        // The main timeline's format and duration are reported.
        let main = Path::new(&b.directory).join("main.dogscproject");
        fs::create_dir_all(&main).unwrap();
        workspace::atomic_json(
            &main.join("windows-project.json"),
            &json!({
                "width": 1920, "height": 1080, "fps": 30,
                "canvas": {"format": {"width": 2560, "height": 1440, "fps": 60}},
                "segments": [{"sourceDuration": 4.0, "playbackRate": 2.0}, {"sourceDuration": 1.0}]
            }),
        )
        .unwrap();
        let row = summaries(&state)
            .into_iter()
            .find(|r| r.project.id == b.id)
            .unwrap();
        assert_eq!(
            (row.width, row.height, row.fps, row.duration),
            (Some(2560), Some(1440), Some(60.0), Some(3.0))
        );
        // Rename updates the manifest and recent entries; forget only edits the list.
        let renamed = rename(&mut state, Path::new(&a.directory), "  Gamma ").unwrap();
        assert_eq!(renamed.name, "Gamma");
        assert_eq!(state.recent[0].name, "Gamma");
        assert_eq!(open(Path::new(&a.directory)).unwrap().name, "Gamma");
        assert!(rename(&mut state, Path::new(&a.directory), " ").is_err());
        forget(&mut state, &a.directory);
        assert!(state.recent.is_empty());
        assert!(Path::new(&a.directory).is_dir());
        assert!(is_workspace(Path::new(&a.directory)));
        assert!(!is_workspace(&temp.0));
        // A missing recent directory is still listed, as unavailable.
        state.recent.push(WorkspaceProject {
            directory: temp.0.join("gone").to_string_lossy().into_owned(),
            ..a
        });
        assert!(summaries(&state).iter().any(|r| !r.available));
    }
}
