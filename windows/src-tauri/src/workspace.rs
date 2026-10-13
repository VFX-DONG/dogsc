//! Directory-first recording reservations and crash-safe editor snapshots.
//! UI commands serialize project writes with AppState.workspace and serialize
//! session writes independently, so a media copy cannot discard a new snapshot.
use dogsc_core::Project;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecordingProject {
    pub output_path: String,
    pub project_path: String,
    pub directory: String,
    #[serde(default)]
    pub workspace_id: Option<String>,
}

#[derive(Default)]
pub struct Workspace {
    pending: Option<RecordingProject>,
    active: Option<RecordingProject>,
}
impl Workspace {
    pub fn prepare(&mut self, directory: &Path) -> Result<RecordingProject> {
        let directory = existing_directory(directory)?;
        if let Some(active) = &self.active {
            return Ok(active.clone());
        }
        if let Some(pending) = &self.pending {
            if Path::new(&pending.directory) == directory
                && !Path::new(&pending.output_path).exists()
            {
                return Ok(pending.clone());
            }
        }
        let stem = format!(
            "DogSC-{}-{}",
            epoch_millis(),
            &uuid::Uuid::new_v4().simple().to_string()[..8]
        );
        let prepared = allocate_recording(&directory, &stem)?;
        self.pending = Some(prepared.clone());
        Ok(prepared)
    }
    pub fn begin(&mut self, output: &str, directory: &Path) -> Result<RecordingProject> {
        if self.active.is_some() {
            return Err("已有录制正在运行。".into());
        }
        let directory = existing_directory(directory)?;
        let prepared = self
            .pending
            .as_ref()
            .ok_or("请先选择项目目录并准备录制项目。")?;
        if Path::new(&prepared.directory) != directory
            || Path::new(output) != Path::new(&prepared.output_path)
        {
            return Err("录制目录或输出路径已改变，请重新准备录制项目。".into());
        }
        if Path::new(output).exists() {
            return Err("录制文件已经存在，为避免覆盖请重新准备录制项目。".into());
        }
        let prepared = self.pending.take().unwrap();
        self.active = Some(prepared.clone());
        Ok(prepared)
    }
    pub fn take_active(&mut self) -> Option<RecordingProject> {
        self.active.take()
    }
    pub fn clear_pending(&mut self) {
        self.pending = None;
    }
}

pub fn epoch_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

pub fn existing_directory(path: &Path) -> Result<PathBuf> {
    let path = path
        .canonicalize()
        .map_err(|e| format!("项目目录不可访问：{e}"))?;
    if !path.is_dir() {
        return Err("请选择有效的项目文件夹。".into());
    }
    Ok(path)
}
pub fn prepare_directory(path: &Path) -> Result<PathBuf> {
    let path = existing_directory(path)?;
    for child in ["recordings", "projects"] {
        fs::create_dir_all(path.join(child)).map_err(|e| format!("项目目录不可写入：{e}"))?;
    }
    let probe = path.join(format!(".dogsc-write-check-{}", uuid::Uuid::new_v4()));
    let file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .map_err(|e| format!("项目目录不可写入：{e}"))?;
    drop(file);
    fs::remove_file(&probe).map_err(|e| format!("项目目录写入检查未完成：{e}"))?;
    Ok(path)
}

fn allocate_recording(directory: &Path, stem: &str) -> Result<RecordingProject> {
    let directory = prepare_directory(directory)?;
    let workspace_id = read_json(&directory.join(".dogsc-workspace.json"))?
        .as_ref()
        .and_then(|v| v.get("id"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    // Generated stems never contain user-supplied path components.
    if stem.is_empty() || !stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Invalid recording name".into());
    }
    for suffix in 1..10_000 {
        let name = if suffix == 1 {
            stem.to_owned()
        } else {
            format!("{stem}-{suffix}")
        };
        let output = directory.join("recordings").join(format!("{name}.mp4"));
        let project = directory
            .join("projects")
            .join(format!("{name}.dogscproject"));
        if output.exists() {
            continue;
        }
        match fs::create_dir(&project) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法准备工程目录：{e}")),
        }
        // A second process could have written the matching output meanwhile.
        // Keep the reservation rather than ever overwriting that file.
        if output.exists() {
            continue;
        }
        return Ok(RecordingProject {
            output_path: output.to_string_lossy().into_owned(),
            project_path: project.to_string_lossy().into_owned(),
            directory: directory.to_string_lossy().into_owned(),
            workspace_id,
        });
    }
    Err("无法分配不冲突的录制文件名。".into())
}

pub fn read_json(path: &Path) -> Result<Option<Value>> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| format!("无法读取 {}：{e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法读取 {}：{e}", path.display())),
    }
}
pub fn atomic_json(path: &Path, value: &impl Serialize) -> Result<()> {
    atomic_json_with(path, value, true, true)
}
/// `pretty` formats for people; `durable` flushes to disk before the rename.
/// The editor's recovery journal is rewritten after every pause in editing, so
/// it skips both: a crash loses at most the latest journal entry, and the
/// autosaved project package is the durable copy.
fn atomic_json_with(path: &Path, value: &impl Serialize, pretty: bool, durable: bool) -> Result<()> {
    let parent = path.parent().ok_or("保存路径缺少父目录。")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let temporary = parent.join(format!(".dogsc-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)?;
        let bytes = if pretty {
            serde_json::to_vec_pretty(value)
        } else {
            serde_json::to_vec(value)
        }
        .map_err(std::io::Error::other)?;
        file.write_all(&bytes)?;
        if durable {
            file.sync_all()?;
        }
        drop(file);
        fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|e| format!("无法保存 {}：{e}", path.display()))
}
pub fn read_preferences(path: &Path) -> Result<Value> {
    let preferences = read_json(path)?.unwrap_or_else(|| json!({"theme":"system","memo":""}));
    if !preferences.is_object() {
        return Err("设置文件格式无效。".into());
    }
    Ok(preferences)
}
/// Uses stable project identity, never its editable display name. Full-byte FNV
/// prevents distinct IDs with the same sanitized text colliding silently.
pub fn stable_project_path(directory: &Path, id: &str) -> Result<PathBuf> {
    if id.is_empty() {
        return Err("项目缺少稳定标识。".into());
    }
    let mut hash = 0xcbf29ce484222325u64;
    for byte in id.bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let name: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(40)
        .collect();
    Ok(existing_directory(directory)?
        .join("projects")
        .join(format!("Project-{name}-{hash:016x}.dogscproject")))
}

pub fn package_directory(path: &Path) -> Result<PathBuf> {
    let path = if path.is_file() {
        path.parent().ok_or("工程路径无效。")?
    } else {
        path
    };
    if !path.is_absolute() {
        return Err("工程保存路径必须是绝对路径。".into());
    }
    if path.exists() {
        return existing_directory(path);
    }
    let parent = path
        .parent()
        .ok_or("工程路径无效。")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    Ok(parent.join(path.file_name().ok_or("工程路径无效。")?))
}

/// Size and modification time of a file; `None` when it does not exist.
fn file_stamp(path: &Path) -> Option<(SystemTime, u64)> {
    let metadata = fs::metadata(path).ok()?;
    Some((metadata.modified().ok()?, metadata.len()))
}

/// Project ids of manifests this process has read or written, keyed by file and
/// validated by the file's stamp. Autosave checks the manifest before every
/// write; parsing a long recording's manifest (megabytes of pointer events)
/// into a `Value` just to read its id cost more than the save itself.
static MANIFEST_IDS: Mutex<Option<HashMap<PathBuf, ((SystemTime, u64), String)>>> =
    Mutex::new(None);

fn cached_manifest_id(file: &Path, stamp: (SystemTime, u64)) -> Option<String> {
    let guard = MANIFEST_IDS.lock().ok()?;
    let (cached_stamp, id) = guard.as_ref()?.get(file)?;
    (*cached_stamp == stamp).then(|| id.clone())
}
fn remember_manifest_id(file: &Path, id: &str) {
    let Some(stamp) = file_stamp(file) else { return };
    if let Ok(mut guard) = MANIFEST_IDS.lock() {
        guard
            .get_or_insert_with(HashMap::new)
            .insert(file.to_path_buf(), (stamp, id.to_owned()));
    }
}

#[derive(Deserialize)]
struct ManifestIdentity {
    id: Option<String>,
}

pub fn check_project_identity(path: &Path, project: &Project) -> Result<()> {
    for name in ["windows-project.json", "project.json"] {
        let file = path.join(name);
        let Some(stamp) = file_stamp(&file) else {
            continue;
        };
        let id = match cached_manifest_id(&file, stamp) {
            Some(id) => Some(id),
            None => {
                let bytes = fs::read(&file).map_err(|e| format!("无法读取 {}：{e}", file.display()))?;
                let manifest: ManifestIdentity = serde_json::from_slice(&bytes)
                    .map_err(|e| format!("无法读取 {}：{e}", file.display()))?;
                match manifest.id {
                    Some(id) => {
                        remember_manifest_id(&file, &id);
                        Some(id)
                    }
                    None => {
                        if name == "project.json" {
                            let value: Value = serde_json::from_slice(&bytes)
                                .map_err(|e| format!("无法读取 {}：{e}", file.display()))?;
                            if project.legacy_document.as_ref() != Some(&value) {
                                return Err("目标文件夹包含另一个 macOS 工程；已阻止覆盖。".into());
                            }
                        }
                        None
                    }
                }
            }
        };
        if id.is_some_and(|id| id != project.id) {
            return Err("目标文件夹属于另一个工程；已阻止覆盖，请使用新的工程路径。".into());
        }
        return Ok(());
    }
    Ok(())
}

pub fn autosave(
    project: &Project,
    explicit: Option<&str>,
    directory: Option<&Path>,
) -> Result<(Project, String)> {
    project.validate()?;
    let carried = project
        .extra
        .get("workspaceProjectPath")
        .and_then(Value::as_str);
    let main = project.extra.get("workspaceMain").and_then(Value::as_bool) == Some(true);
    let target = if main {
        carried.ok_or("主工程缺少固定保存路径。")?.into()
    } else {
        explicit.filter(|s| !s.is_empty()).or(carried)
    };
    let path = match target {
        Some(path) => package_directory(Path::new(path))?,
        None => {
            let directory =
                directory.ok_or("请先选择项目目录，编辑快照仍会保存在应用数据目录。")?;
            fs::create_dir_all(directory.join("projects")).map_err(|e| e.to_string())?;
            stable_project_path(directory, &project.id)?
        }
    };
    check_project_identity(&path, project)?;
    let mut saving = project.clone();
    let path_string = path.to_string_lossy().into_owned();
    saving
        .extra
        .insert("workspaceProjectPath".into(), json!(path_string));
    let saved = dogsc_core::save_project_package(&saving, &path)?;
    for name in ["windows-project.json", "project.json"] {
        if path.join(name).exists() {
            remember_manifest_id(&path.join(name), &project.id);
            break;
        }
    }
    Ok((saved, path_string))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorSession {
    pub project: Project,
    pub project_path: Option<String>,
    pub time: f64,
    pub saved_at: u64,
}
impl EditorSession {
    pub fn validate(&self) -> Result<()> {
        self.project.validate()?;
        if !self.time.is_finite() || self.time < 0.0 {
            return Err("编辑播放位置无效。".into());
        }
        Ok(())
    }
}
/// The two timestamps a journal write must respect, kept per file so that a
/// save does not re-read and validate the previous snapshot (a whole project)
/// only to compare them. The stamp detects files changed by anything else.
#[derive(Clone, Copy)]
struct SessionMarks {
    saved_at: Option<u64>,
    cleared_at: Option<u64>,
    stamp: Option<(SystemTime, u64)>,
}
static SESSION_MARKS: Mutex<Option<HashMap<PathBuf, SessionMarks>>> = Mutex::new(None);

fn session_marks(path: &Path) -> Result<SessionMarks> {
    let stamp = file_stamp(path);
    let mut guard = SESSION_MARKS.lock().map_err(|e| e.to_string())?;
    let cache = guard.get_or_insert_with(HashMap::new);
    if let Some(marks) = cache.get(path) {
        if marks.stamp == stamp {
            return Ok(*marks);
        }
    }
    let marks = match read_json(path)? {
        Some(value) => SessionMarks {
            saved_at: value.get("savedAt").and_then(Value::as_u64),
            cleared_at: value.get("clearedAt").and_then(Value::as_u64),
            stamp,
        },
        None => SessionMarks {
            saved_at: None,
            cleared_at: None,
            stamp,
        },
    };
    cache.insert(path.to_path_buf(), marks);
    Ok(marks)
}
fn remember_session_marks(path: &Path, saved_at: Option<u64>, cleared_at: Option<u64>) {
    if let Ok(mut guard) = SESSION_MARKS.lock() {
        guard.get_or_insert_with(HashMap::new).insert(
            path.to_path_buf(),
            SessionMarks {
                saved_at,
                cleared_at,
                stamp: file_stamp(path),
            },
        );
    }
}

pub fn save_session(path: &Path, session: &EditorSession) -> Result<()> {
    session.validate()?;
    let marks = session_marks(path)?;
    if marks.cleared_at.is_some_and(|cleared_at| session.saved_at <= cleared_at) {
        return Ok(());
    }
    if marks.saved_at.is_some_and(|saved_at| saved_at > session.saved_at) {
        return Ok(());
    }
    atomic_json_with(path, session, false, false)?;
    remember_session_marks(path, Some(session.saved_at), None);
    Ok(())
}
pub fn load_session(path: &Path) -> Result<Option<EditorSession>> {
    let Some(value) = read_json(path)? else {
        return Ok(None);
    };
    if value.get("clearedAt").is_some() {
        if value.get("clearedAt").and_then(Value::as_u64).is_none() {
            return Err("清空编辑快照的时间标记无效。".into());
        }
        return Ok(None);
    }
    let session: EditorSession =
        serde_json::from_value(value).map_err(|e| format!("编辑恢复快照格式无效：{e}"))?;
    session.validate()?;
    Ok(Some(session))
}
/// A tombstone prevents an already queued older save from resurrecting the
/// editor after the user switches to an empty workspace.
pub fn clear_session(path: &Path, cleared_at: u64) -> Result<()> {
    let marks = session_marks(path)?;
    if marks.saved_at.or(marks.cleared_at).unwrap_or(0) > cleared_at {
        return Ok(());
    }
    atomic_json(path, &json!({"clearedAt":cleared_at}))?;
    remember_session_marks(path, None, Some(cleared_at));
    Ok(())
}
pub fn check_media_readable(project: &Project) -> Result<()> {
    for path in std::iter::once(project.source_path.as_str())
        .chain(std::iter::once(project.camera.source_path.as_str()))
        .chain(std::iter::once(project.audio.microphone_path.as_str()))
        .chain(project.stickers.iter().map(|s| s.source_path.as_str()))
        .chain(project.canvas.background_file().map(|(_, path)| path))
        .chain(project.sources.iter().flat_map(|s| {
            [
                s.source_path.as_str(),
                s.camera.source_path.as_str(),
                s.audio.microphone_path.as_str(),
            ]
        }))
        .filter(|path| !path.is_empty())
    {
        fs::File::open(path).map_err(|e| format!("无法恢复素材 {path}：{e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let p =
                std::env::temp_dir().join(format!("dogsc-workspace-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            Self(p.canonicalize().unwrap())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn project(root: &Path) -> Project {
        let source = root.join("source.mp4");
        fs::write(&source, b"original recording").unwrap();
        Project::new("Untitled", source.to_string_lossy(), 10.0, 1920, 1080, 30.0)
    }
    #[test]
    fn recording_allocations_never_overwrite_and_reuse_pending() {
        let temp = Temp::new();
        let first = allocate_recording(&temp.0, "same-name").unwrap();
        fs::write(&first.output_path, b"previous recording").unwrap();
        let second = allocate_recording(&temp.0, "same-name").unwrap();
        assert_ne!(first.output_path, second.output_path);
        assert_eq!(fs::read(first.output_path).unwrap(), b"previous recording");
        let mut workspace = Workspace::default();
        let pending = workspace.prepare(&temp.0).unwrap();
        assert_eq!(workspace.prepare(&temp.0).unwrap(), pending);
        assert_eq!(
            workspace.begin(&pending.output_path, &temp.0).unwrap(),
            pending
        );
        assert_eq!(workspace.prepare(&temp.0).unwrap(), pending);
        assert!(workspace.begin(&pending.output_path, &temp.0).is_err());
    }
    #[test]
    fn recording_keeps_original_workspace_identity_after_preferences_change() {
        let first = Temp::new();
        let second = Temp::new();
        atomic_json(
            &first.0.join(".dogsc-workspace.json"),
            &json!({"id":"first"}),
        )
        .unwrap();
        atomic_json(
            &second.0.join(".dogsc-workspace.json"),
            &json!({"id":"second"}),
        )
        .unwrap();
        let mut workspace = Workspace::default();
        let pending = workspace.prepare(&first.0).unwrap();
        workspace.begin(&pending.output_path, &first.0).unwrap();
        assert_eq!(
            workspace
                .prepare(&second.0)
                .unwrap()
                .workspace_id
                .as_deref(),
            Some("first")
        );
        assert_eq!(
            workspace.take_active().unwrap().workspace_id.as_deref(),
            Some("first")
        );
        assert_eq!(
            workspace
                .prepare(&second.0)
                .unwrap()
                .workspace_id
                .as_deref(),
            Some("second")
        );
    }
    #[test]
    fn rename_keeps_stable_autosave_path_and_rejects_other_project() {
        let temp = Temp::new();
        let p = project(&temp.0);
        let (mut saved, path) = autosave(&p, None, Some(&temp.0)).unwrap();
        saved.name = "Renamed".into();
        let (_, same) = autosave(&saved, None, Some(&temp.0)).unwrap();
        assert_eq!(path, same);
        let mut other = saved.clone();
        other.id = uuid::Uuid::new_v4().to_string();
        assert!(autosave(&other, Some(&path), Some(&temp.0)).is_err());
        let manifest = read_json(&Path::new(&path).join("project.json"))
            .unwrap()
            .unwrap();
        assert_eq!(manifest["id"], p.id);
    }
    #[test]
    fn stable_names_do_not_collide_after_sanitizing_ids() {
        let temp = Temp::new();
        assert_ne!(
            stable_project_path(&temp.0, "a/b").unwrap(),
            stable_project_path(&temp.0, "a?b").unwrap()
        );
    }
    #[test]
    fn refresh_snapshot_preserves_unsaved_edits_without_selected_directory() {
        let temp = Temp::new();
        let p = project(&temp.0);
        let path = temp.0.join("app-data/editor-session.json");
        let mut session = EditorSession {
            project: p.clone(),
            project_path: None,
            time: 3.5,
            saved_at: 100,
        };
        save_session(&path, &session).unwrap();
        session.project.name = "Latest unsaved edit".into();
        session.saved_at = 200;
        save_session(&path, &session).unwrap();
        let stale = EditorSession {
            project: p,
            project_path: None,
            time: 0.0,
            saved_at: 150,
        };
        save_session(&path, &stale).unwrap();
        let restored = load_session(&path).unwrap().unwrap();
        assert_eq!(restored.project.name, "Latest unsaved edit");
        assert_eq!(restored.time, 3.5);
        assert_eq!(restored.saved_at, 200);
        session.time = f64::NAN;
        assert!(save_session(&path, &session).is_err());
        assert_eq!(load_session(&path).unwrap().unwrap().saved_at, 200);
    }
    #[test]
    fn no_directory_prevents_autosave_but_does_not_touch_recording() {
        let temp = Temp::new();
        let p = project(&temp.0);
        assert!(autosave(&p, None, None).is_err());
        assert_eq!(fs::read(&p.source_path).unwrap(), b"original recording");
    }
    #[test]
    fn known_project_path_saves_without_directory_preferences() {
        let temp = Temp::new();
        let p = project(&temp.0);
        let (mut saved, path) = autosave(&p, None, Some(&temp.0)).unwrap();
        saved.name = "Updated after switching workspace".into();
        let (updated, same_path) = autosave(&saved, None, None).unwrap();
        assert_eq!(same_path, path);
        assert_eq!(updated.name, saved.name);
    }
    #[test]
    fn workspace_main_append_keeps_independent_takes_and_ignores_stale_take_path() {
        let temp = Temp::new();
        let a = project(&temp.0);
        let (take, take_path) = autosave(&a, None, Some(&temp.0)).unwrap();
        let mut main = take.clone();
        main.promote_sources();
        main.id = "workspace-id".into();
        let main_path = temp
            .0
            .join("main.dogscproject")
            .to_string_lossy()
            .into_owned();
        main.extra.insert("workspaceMain".into(), json!(true));
        main.extra
            .insert("workspaceProjectPath".into(), json!(main_path));
        let (saved, path) = autosave(&main, Some(&take_path), None).unwrap();
        assert!(Path::new(&path).ends_with("main.dogscproject"));
        let mut b = a.clone();
        b.id = "second-take".into();
        b.name = "Second take".into();
        let (second, _) = autosave(&b, None, Some(&temp.0)).unwrap();
        let appended = saved.append_recording(&second).unwrap();
        let (updated, same_path) = autosave(&appended, Some(&take_path), None).unwrap();
        assert_eq!(path, same_path);
        assert_eq!(updated.sources.len(), 2);
        assert_eq!(updated.segments.len(), 2);
        let original = read_json(&Path::new(&take_path).join("project.json"))
            .unwrap()
            .unwrap();
        assert_eq!(original["id"], a.id);
        assert_eq!(original["segments"].as_array().unwrap().len(), 1);
        let recordings = crate::project_manager::list_recordings(&temp.0).unwrap();
        assert_eq!(recordings.len(), 2);
        assert!(recordings.iter().all(|r| r.id != "workspace-id"));
        check_media_readable(&updated).unwrap();
    }
    #[test]
    fn failed_atomic_serialization_preserves_existing_snapshot() {
        struct Unserializable;
        impl Serialize for Unserializable {
            fn serialize<S: serde::Serializer>(
                &self,
                _: S,
            ) -> std::result::Result<S::Ok, S::Error> {
                Err(serde::ser::Error::custom("simulated serialization failure"))
            }
        }
        let temp = Temp::new();
        let path = temp.0.join("editor-session.json");
        atomic_json(&path, &json!({"savedAt":123})).unwrap();
        assert!(atomic_json(&path, &Unserializable).is_err());
        assert_eq!(read_json(&path).unwrap().unwrap()["savedAt"], 123);
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 1);
    }
    #[test]
    fn clearing_session_rejects_queued_old_save_but_accepts_new_project() {
        let temp = Temp::new();
        let path = temp.0.join("editor-session.json");
        let mut snapshot = EditorSession {
            project: project(&temp.0),
            project_path: None,
            time: 2.0,
            saved_at: 100,
        };
        save_session(&path, &snapshot).unwrap();
        clear_session(&path, 200).unwrap();
        save_session(&path, &snapshot).unwrap();
        assert!(load_session(&path).unwrap().is_none());
        snapshot.saved_at = 201;
        snapshot.project.name = "New workspace take".into();
        save_session(&path, &snapshot).unwrap();
        clear_session(&path, 200).unwrap();
        assert_eq!(
            load_session(&path).unwrap().unwrap().project.name,
            "New workspace take"
        );
    }
}
