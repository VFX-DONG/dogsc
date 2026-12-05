//! Project inventory and a two-step, file-by-file permanent cleanup.
use crate::workspace;
use dogsc_core::Project;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Serialize, Deserialize)]
pub struct Origin {
    managed: String,
    original: String,
    #[serde(default)]
    stamp: Option<Stamp>,
}
fn registry(root: &Path) -> Result<Vec<Origin>> {
    let file = root.join(".dogsc-resource-origins.json");
    if !file.exists() {
        return Ok(vec![]);
    }
    serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
fn key(path: &Path) -> String {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let text = path
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_owned();
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text
    }
}
pub fn remember(root: &Path, managed: &str, original: &str) -> Result<()> {
    if managed.is_empty() || original.is_empty() {
        return Ok(());
    }
    let mut entries = registry(root)?;
    if !entries.iter().any(|e| {
        key(Path::new(&e.managed)) == key(Path::new(managed))
            && key(Path::new(&e.original)) == key(Path::new(original))
    }) {
        entries.push(Origin {
            managed: managed.into(),
            original: original.into(),
            stamp: stamp(Path::new(original)),
        });
        workspace::atomic_json(&root.join(".dogsc-resource-origins.json"), &entries)?;
    }
    Ok(())
}
pub fn remember_saved(root: &Path, before: &Project, after: &Project) -> Result<()> {
    fn collect(value: &Value, at: String, out: &mut BTreeMap<String, String>) {
        match value {
            Value::Object(fields) => {
                for (k, v) in fields {
                    let name = format!("{at}/{k}");
                    if matches!(k.as_str(), "sourcePath" | "microphonePath" | "imagePath") {
                        if let Some(s) = v.as_str().filter(|s| !s.is_empty()) {
                            out.insert(name, s.into());
                        }
                    } else if k == "background" {
                        if let Some(s) = v.as_str().and_then(|s| {
                            s.strip_prefix("image:")
                                .or_else(|| s.strip_prefix("video:"))
                        }) {
                            out.insert(name, s.into());
                        }
                    } else if k != "legacyDocument" {
                        collect(v, name, out);
                    }
                }
            }
            Value::Array(items) => {
                for (i, v) in items.iter().enumerate() {
                    collect(v, format!("{at}/{i}"), out)
                }
            }
            _ => (),
        }
    }
    let mut a = BTreeMap::new();
    let mut b = BTreeMap::new();
    collect(
        &serde_json::to_value(before).map_err(|e| e.to_string())?,
        String::new(),
        &mut a,
    );
    collect(
        &serde_json::to_value(after).map_err(|e| e.to_string())?,
        String::new(),
        &mut b,
    );
    let mut entries = registry(root)?;
    let count = entries.len();
    for (at, managed) in b {
        let original = a.get(&at).unwrap_or(&managed);
        if Path::new(&managed).is_absolute()
            && Path::new(original).is_absolute()
            && !entries.iter().any(|e| {
                key(Path::new(&e.managed)) == key(Path::new(&managed))
                    && key(Path::new(&e.original)) == key(Path::new(original))
            })
        {
            entries.push(Origin {
                managed: managed.clone(),
                original: original.clone(),
                stamp: stamp(Path::new(original)),
            });
        }
    }
    if entries.len() != count {
        workspace::atomic_json(&root.join(".dogsc-resource-origins.json"), &entries)?;
    }
    Ok(())
}
pub fn forget_deleted(root: &Path, deleted: &[PathBuf]) -> Result<()> {
    let removed: BTreeSet<_> = deleted.iter().map(|p| key(p)).collect();
    let mut entries = registry(root)?;
    entries.retain_mut(|entry| {
        let a = removed.contains(&key(Path::new(&entry.managed)));
        let b = removed.contains(&key(Path::new(&entry.original)));
        if a && b {
            return false;
        }
        if a {
            entry.managed = entry.original.clone();
        }
        if b {
            entry.original = entry.managed.clone();
            entry.stamp = stamp(Path::new(&entry.original));
        }
        true
    });
    workspace::atomic_json(&root.join(".dogsc-resource-origins.json"), &entries)
}
fn paths(value: &Value, base: &Path, out: &mut BTreeMap<String, PathBuf>) {
    match value {
        Value::Object(fields) => {
            for (name, value) in fields {
                if matches!(
                    name.as_str(),
                    "sourcePath" | "microphonePath" | "imagePath" | "relativePath"
                ) {
                    if let Some(text) = value.as_str().filter(|s| !s.is_empty()) {
                        add_path(text, base, out);
                    }
                } else if name == "background" {
                    if let Some(text) = value.as_str().and_then(|s| {
                        s.strip_prefix("image:")
                            .or_else(|| s.strip_prefix("video:"))
                    }) {
                        add_path(text, base, out);
                    }
                } else if !matches!(
                    name.as_str(),
                    "legacyDocument" | "packageRoot" | "workspaceProjectPath"
                ) {
                    paths(value, base, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                paths(item, base, out);
            }
        }
        _ => (),
    }
}
fn add_path(text: &str, base: &Path, out: &mut BTreeMap<String, PathBuf>) {
    if text.contains("://") || text.starts_with("data:") {
        return;
    }
    let p = Path::new(text);
    let p = if p.is_absolute() {
        p.to_path_buf()
    } else {
        base.join(p)
    };
    out.insert(key(&p), p);
}
fn project_base(project: &Project, root: &Path) -> PathBuf {
    project
        .extra
        .get("workspaceProjectPath")
        .or_else(|| project.extra.get("packageRoot"))
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .unwrap_or_else(|| root.into())
}
pub fn resource_root(project: &Project, selected: Option<&Path>) -> Result<PathBuf> {
    if let Some(path) = project
        .extra
        .get("workspaceProjectPath")
        .or_else(|| project.extra.get("packageRoot"))
        .and_then(Value::as_str)
    {
        let package = workspace::package_directory(Path::new(path))?;
        if let Some(root) = selected {
            let root = root.canonicalize().map_err(|e| e.to_string())?;
            if package.starts_with(&root) {
                return Ok(root);
            }
        }
        return Ok(package);
    }
    selected
        .map(Path::to_path_buf)
        .ok_or_else(|| "请先打开项目。".into())
}
fn active(project: &Project) -> Result<Value> {
    let mut value = serde_json::to_value(project).map_err(|e| e.to_string())?;
    value.as_object_mut().unwrap().remove("mediaAssets");
    let mut ids: BTreeSet<_> = project
        .segments
        .iter()
        .filter_map(|s| s.source_id.as_deref())
        .collect();
    fn nested_ids<'a>(value: &'a Value, ids: &mut BTreeSet<&'a str>) {
        match value {
            Value::Object(fields) => for (name, value) in fields {
                if name == "sourceId" { if let Some(id) = value.as_str() { ids.insert(id); } }
                else { nested_ids(value, ids); }
            },
            Value::Array(items) => for item in items { nested_ids(item, ids); },
            _ => (),
        }
    }
    if let Some(library) = project.extra.get("timelineLibrary") { nested_ids(library, &mut ids); }
    value["sources"] = serde_json::to_value(
        project
            .sources
            .iter()
            .filter(|s| ids.contains(s.id.as_str()) || s.extra.get("libraryKind").and_then(Value::as_str) == Some("timeline"))
            .collect::<Vec<_>>(),
    )
    .unwrap();
    if !project.segments.iter().any(|s| s.source_id.is_none()) {
        value["sourcePath"] = json!("");
        value["screens"] = json!([]);
        value["camera"]["sourcePath"] = json!("");
        value["audio"]["microphonePath"] = json!("");
    }
    Ok(value)
}
// Never descend through junctions/symlinks, including a linked ancestor of an external file.
fn linked(path: &Path) -> bool {
    path.ancestors().any(|p| {
        fs::symlink_metadata(p).is_ok_and(|m| {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                m.file_attributes() & 0x400 != 0
            }
            #[cfg(not(windows))]
            {
                m.file_type().is_symlink()
            }
        })
    })
}
fn walk(root: &Path, files: &mut Vec<PathBuf>) -> Result<()> {
    if !root.exists() || linked(root) {
        return Ok(());
    }
    for entry in fs::read_dir(root).map_err(|e| format!("{}: {e}", root.display()))? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if linked(&path) {
            continue;
        }
        if path.is_dir() {
            walk(&path, files)?;
        } else {
            files.push(path);
        }
    }
    Ok(())
}
fn media(path: &Path) -> bool {
    crate::media_import::classify(path).is_some() || crate::media_import::needs_remux(path)
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Stamp {
    size: u64,
    modified: SystemTime,
    created: Option<SystemTime>,
}
fn stamp(path: &Path) -> Option<Stamp> {
    if linked(path) {
        return None;
    }
    let m = fs::metadata(path).ok()?;
    m.is_file().then(|| Stamp {
        size: m.len(),
        modified: m.modified().unwrap_or(SystemTime::UNIX_EPOCH),
        created: m.created().ok(),
    })
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    pub id: String,
    pub path: String,
    pub size: Option<u64>,
    pub external: bool,
    pub missing: bool,
    pub references: Vec<String>,
    pub candidate: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub material_count: usize,
    pub token: String,
    pub project_path: String,
    pub resource_directory: String,
    pub resources: Vec<Resource>,
}
pub struct Plan {
    pub root: PathBuf,
    pub project: Project,
    pub token: String,
    files: BTreeMap<String, (PathBuf, Stamp)>,
}

pub fn scan(root: &Path, project: &Project) -> Result<(Overview, Plan)> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let base = project_base(project, &root);
    let mut known = BTreeMap::new();
    let mut used = BTreeMap::new();
    paths(
        &serde_json::to_value(project).map_err(|e| e.to_string())?,
        &base,
        &mut known,
    );
    paths(&active(project)?, &base, &mut used);
    let mut references: BTreeMap<String, BTreeSet<String>> = used
        .keys()
        .map(|k| {
            (
                k.clone(),
                BTreeSet::from(["当前时间轴（含停用效果）".into()]),
            )
        })
        .collect();
    let mut files = vec![];
    for folder in ["media", "recordings", "projects"] {
        walk(&root.join(folder), &mut files)?;
    }
    for name in ["project.json", "windows-project.json"] {
        let path = root.join(name);
        if path.is_file() {
            files.push(path);
        }
    }
    for entry in fs::read_dir(&root).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.is_dir()
            && path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("dogscproject"))
        {
            walk(&path, &mut files)?;
        }
    }
    // Every other package, including recording takes, protects all its assets.
    for file in &files {
        let name = file.file_name().unwrap_or_default().to_string_lossy();
        if name == "project.json" || name == "windows-project.json" {
            let value: Value = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
                .map_err(|e| format!("{}: {e}", file.display()))?;
            if value.get("id").and_then(Value::as_str) == Some(&project.id)
                && key(file.parent().unwrap()) == key(&base)
            {
                continue;
            }
            let mut other = BTreeMap::new();
            paths(&value, file.parent().unwrap(), &mut other);
            if value.get("id").is_none() {
                for p in &files {
                    if p.starts_with(file.parent().unwrap()) && media(p) {
                        other.insert(key(p), p.clone());
                    }
                }
            }
            for (k, p) in other {
                references.entry(k.clone()).or_default().insert(format!(
                    "其他工程：{}",
                    file.parent()
                        .unwrap()
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                ));
                known.insert(k, p);
            }
        } else if media(file)
            && !name.starts_with("cover")
            && !name.starts_with(".cover.")
            && !name.starts_with("thumbnail")
        {
            known.insert(key(file), file.clone());
        }
    }
    let origins = registry(&root)?;
    for entry in &origins {
        add_path(&entry.managed, &root, &mut known);
        add_path(&entry.original, &root, &mut known);
        let original = Path::new(&entry.original);
        if original.exists()
            && !original
                .canonicalize()
                .unwrap_or(original.into())
                .starts_with(&root)
            && entry.stamp.is_some()
            && stamp(original) != entry.stamp
        {
            references
                .entry(key(original))
                .or_default()
                .insert("原文件已变化，保留".into());
        }
    }
    // Copies and originals form one provenance group; a live copy protects every original.
    loop {
        let before = references.len();
        for entry in &origins {
            let a = key(Path::new(&entry.managed));
            let b = key(Path::new(&entry.original));
            if references.contains_key(&a) || references.contains_key(&b) {
                references
                    .entry(a)
                    .or_default()
                    .insert("关联素材仍被引用".into());
                references
                    .entry(b)
                    .or_default()
                    .insert("关联素材仍被引用".into());
            }
        }
        if references.len() == before {
            break;
        }
    }
    let token = uuid::Uuid::new_v4().to_string();
    let mut candidates = BTreeMap::new();
    let resources = known
        .into_iter()
        .map(|(k, path)| {
            let refs = references.remove(&k).unwrap_or_default();
            let s = stamp(&path);
            let candidate = refs.is_empty() && s.is_some() && media(&path);
            let id = uuid::Uuid::new_v4().to_string();
            if candidate {
                candidates.insert(id.clone(), (path.clone(), s.clone().unwrap()));
            }
            Resource {
                id,
                path: path.to_string_lossy().trim_start_matches(r"\\?\").into(),
                size: s.map(|s| s.size),
                external: !path
                    .canonicalize()
                    .unwrap_or(path.clone())
                    .starts_with(&root),
                missing: !path.is_file(),
                references: refs.into_iter().collect(),
                candidate,
            }
        })
        .collect();
    Ok((
        Overview {
            material_count: project.sources.len()
                + project
                    .extra
                    .get("mediaAssets")
                    .and_then(Value::as_array)
                    .map_or(0, Vec::len)
                + usize::from(
                    project.sources.is_empty()
                        && !project.library_empty()
                        && !project.source_path.is_empty(),
                ),
            token: token.clone(),
            project_path: root.to_string_lossy().trim_start_matches(r"\\?\").into(),
            resource_directory: root
                .join("media")
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .into(),
            resources,
        },
        Plan {
            root,
            project: project.clone(),
            token,
            files: candidates,
        },
    ))
}
pub fn selected(plan: &Plan, ids: &[String], project: &Project) -> Result<Vec<PathBuf>> {
    if project != &plan.project {
        return Err("工程已变化，请重新扫描资源后清理。".into());
    }
    let (_, fresh) = scan(&plan.root, project)?;
    let allowed: BTreeSet<_> = fresh.files.values().map(|(p, _)| key(p)).collect();
    let mut result = vec![];
    for id in ids.iter().collect::<BTreeSet<_>>() {
        let (path, original) = plan.files.get(id).ok_or("清理清单已失效，请重新扫描。")?;
        if !allowed.contains(&key(path)) || stamp(path).as_ref() != Some(original) {
            return Err(format!("文件或引用已变化，请重新扫描：{}", path.display()));
        }
        result.push(path.clone());
    }
    Ok(result)
}
pub fn prune(project: &Project, deleted: &[PathBuf], root: &Path) -> Result<Project> {
    let removed: BTreeSet<_> = deleted.iter().map(|p| key(p)).collect();
    let base = project_base(project, root);
    let mut next = project.clone();
    next.sources.retain(|s| {
        let mut p = BTreeMap::new();
        paths(&serde_json::to_value(s).unwrap(), &base, &mut p);
        !p.keys().any(|k| removed.contains(k))
    });
    if let Some(Value::Array(items)) = next.extra.get_mut("mediaAssets") {
        items.retain(|item| {
            let mut p = BTreeMap::new();
            paths(item, &base, &mut p);
            !p.keys().any(|k| removed.contains(k))
        });
    }
    let mut primary = BTreeMap::new();
    add_path(&next.source_path, &base, &mut primary);
    if primary.keys().any(|k| removed.contains(k)) {
        next.source_path = next
            .sources
            .first()
            .map(|s| s.source_path.clone())
            .unwrap_or_default();
        next.camera.source_path.clear();
        next.audio.microphone_path.clear();
        next.screens.clear();
    }
    if removed.contains(&key(Path::new(&next.camera.source_path))) {
        next.camera.source_path.clear();
    }
    if removed.contains(&key(Path::new(&next.audio.microphone_path))) {
        next.audio.microphone_path.clear();
    }
    next.screens
        .retain(|s| !removed.contains(&key(Path::new(&s.source_path))));
    let ids: BTreeSet<_> = next.sources.iter().map(|s| s.id.as_str()).collect();
    next.markers
        .retain(|m| m.source_id.as_deref().is_none_or(|id| ids.contains(id)));
    if next.sources.is_empty() && next.segments.is_empty() {
        next.extra.insert("libraryEmpty".into(), json!(true));
    }
    next.validate()?;
    Ok(next)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cleanup {
    pub project: Project,
    pub project_path: String,
    pub deleted: usize,
    pub bytes: u64,
    pub failures: Vec<String>,
}
pub fn remove_files(paths: &[PathBuf], plan: &Plan) -> (usize, u64, Vec<String>, Vec<PathBuf>) {
    let mut count = 0;
    let mut bytes = 0;
    let mut failures = vec![];
    let mut deleted = vec![];
    for path in paths {
        let expected = plan.files.values().find(|(p, _)| p == path).map(|(_, s)| s);
        let current = stamp(path);
        if expected.is_none() || current.as_ref() != expected {
            failures.push(format!("{}: 文件已变化，跳过删除", path.display()));
            continue;
        }
        let size = current.unwrap().size;
        match fs::remove_file(path) {
            Ok(()) => {
                count += 1;
                bytes += size;
                deleted.push(path.clone())
            }
            Err(e) => failures.push(format!("{}: {e}", path.display())),
        }
    }
    (count, bytes, failures, deleted)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let p =
                std::env::temp_dir().join(format!("dogsc-resources-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(p.join("media")).unwrap();
            Self(p.canonicalize().unwrap())
        }
        fn file(&self, name: &str) -> PathBuf {
            let p = self.0.join(name);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, b"fixture media").unwrap();
            p
        }
        fn project(&self) -> Project {
            Project::new(
                "Test",
                self.file("media/used.mp4").to_string_lossy(),
                10.,
                1920,
                1080,
                30.,
            )
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            assert!(self
                .0
                .starts_with(std::env::temp_dir().canonicalize().unwrap()));
            assert!(self
                .0
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("dogsc-resources-test-"));
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn row<'a>(o: &'a Overview, p: &Path) -> &'a Resource {
        o.resources
            .iter()
            .find(|r| key(Path::new(&r.path)) == key(p))
            .unwrap()
    }
    #[test]
    fn only_unused_internal_and_registered_external_files_are_candidates() {
        let temp = Temp::new();
        let outside = Temp::new();
        let p = temp.project();
        let unused = temp.file("media/unused.png");
        let original = outside.file("original.png");
        let unrelated = outside.file("unrelated.png");
        remember(
            &temp.0,
            unused.to_str().unwrap(),
            original.to_str().unwrap(),
        )
        .unwrap();
        let (o, plan) = scan(&temp.0, &p).unwrap();
        assert!(!row(&o, Path::new(&p.source_path)).candidate);
        assert!(row(&o, &unused).candidate);
        assert!(row(&o, &original).candidate);
        assert!(row(&o, &original).external);
        assert!(!o
            .resources
            .iter()
            .any(|r| key(Path::new(&r.path)) == key(&unrelated)));
        let ids = vec![row(&o, &unused).id.clone(), row(&o, &original).id.clone()];
        let paths = selected(&plan, &ids, &p).unwrap();
        let result = remove_files(&paths, &plan);
        assert_eq!(result.0, 2);
        assert!(result.2.is_empty());
        assert!(!unused.exists());
        assert!(!original.exists());
        assert!(unrelated.exists());
        assert!(Path::new(&p.source_path).exists());
    }
    #[test]
    fn provenance_is_transitive_and_protects_originals_of_used_copies() {
        let temp = Temp::new();
        let p = temp.project();
        let a = temp.file("media/original.mp4");
        let b = temp.file("media/copy.mp4");
        remember(&temp.0, b.to_str().unwrap(), a.to_str().unwrap()).unwrap();
        remember(&temp.0, &p.source_path, b.to_str().unwrap()).unwrap();
        let (o, _) = scan(&temp.0, &p).unwrap();
        assert!(!row(&o, &a).candidate);
        assert!(!row(&o, &b).candidate);
    }
    #[test]
    fn disabled_background_music_and_missing_resources_are_reported() {
        let temp = Temp::new();
        let mut p = temp.project();
        let bg = temp.file("media/bg.png");
        let music = temp.file("media/music.mp3");
        p.canvas.background = format!("image:{}", bg.display());
        p.extra.insert(
            "music".into(),
            json!([{"sourcePath":music,"start":0,"duration":2}]),
        );
        p.extra.insert("disabledTracks".into(), json!(["music"]));
        let missing = temp.0.join("media/missing.png");
        p.extra
            .insert("mediaAssets".into(), json!([{"sourcePath":missing}]));
        let (o, _) = scan(&temp.0, &p).unwrap();
        assert!(!row(&o, &bg).candidate);
        assert!(!row(&o, &music).candidate);
        assert!(row(&o, &missing).missing);
        assert_eq!(row(&o, &missing).size, None);
    }
    #[test]
    fn root_level_recording_packages_protect_shared_media() {
        let temp = Temp::new();
        let p = temp.project();
        let used = temp.file("media/take.mp4");
        let file = temp.file("take.dogscproject/project.json");
        fs::write(
            file,
            serde_json::to_vec(&json!({"id":"another","sourcePath":used})).unwrap(),
        )
        .unwrap();
        let (o, _) = scan(&temp.0, &p).unwrap();
        assert!(!row(&o, &used).candidate);
        assert!(!row(&o, &used).references.is_empty());
    }
    #[test]
    fn revalidation_rejects_file_changes_project_changes_and_new_references() {
        let temp = Temp::new();
        let p = temp.project();
        let unused = temp.file("media/delete.png");
        let (o, plan) = scan(&temp.0, &p).unwrap();
        let ids = vec![row(&o, &unused).id.clone()];
        let mut edited = p.clone();
        edited.name = "Changed".into();
        assert!(selected(&plan, &ids, &edited).is_err());
        assert!(selected(&plan, &["invented".into()], &p).is_err());
        fs::write(&unused, b"changed content and size").unwrap();
        assert!(selected(&plan, &ids, &p).is_err());
        let (o, plan) = scan(&temp.0, &p).unwrap();
        let ids = vec![row(&o, &unused).id.clone()];
        let file = temp.file("projects/new.dogscproject/project.json");
        fs::write(
            file,
            serde_json::to_vec(&json!({"id":"new","sourcePath":unused})).unwrap(),
        )
        .unwrap();
        assert!(selected(&plan, &ids, &p).is_err());
        assert!(unused.exists());
    }
    #[test]
    fn removing_last_unused_source_can_save_and_reopen_empty_project() {
        let temp = Temp::new();
        let mut p = temp.project();
        p.promote_sources();
        p.segments.clear();
        let (o, plan) = scan(&temp.0, &p).unwrap();
        let ids = o
            .resources
            .iter()
            .filter(|r| r.candidate)
            .map(|r| r.id.clone())
            .collect::<Vec<_>>();
        let paths = selected(&plan, &ids, &p).unwrap();
        assert!(!paths.is_empty());
        let next = prune(&p, &paths, &temp.0).unwrap();
        assert!(next.source_path.is_empty());
        assert!(next.library_empty());
        let (saved, path) = workspace::autosave(&next, None, Some(&temp.0)).unwrap();
        assert!(saved.sources.is_empty());
        remove_files(&paths, &plan);
        let loaded =
            dogsc_core::load_project_package(Path::new(&path), |_| Err("unexpected probe".into()))
                .unwrap();
        assert!(loaded.project.source_path.is_empty());
        assert!(loaded.project.library_empty());
    }
    #[test]
    fn cleanup_prunes_only_unused_catalog_entries_and_keeps_active_sources() {
        let temp = Temp::new();
        let mut p = temp.project();
        p.promote_sources();
        let extra = temp.file("media/unused.mp4");
        let mut source = p.sources[0].clone();
        source.id = "unused".into();
        source.source_path = extra.to_string_lossy().into();
        p.sources.push(source);
        let next = prune(&p, &[extra], &temp.0).unwrap();
        assert_eq!(next.sources.len(), 1);
        assert_eq!(next.segments, p.segments);
        assert_eq!(next.sources[0], p.sources[0]);
    }
    #[test]
    fn saved_timelines_protect_their_cache_and_sources_even_when_main_is_empty() {
        let temp = Temp::new();
        let mut p = temp.project();
        p.promote_sources();
        let raw = p.sources[0].source_path.clone();
        let cache = temp.file("media/timeline-cache.mp4");
        let mut object = p.sources[0].clone();
        object.id = "timeline-object".into();
        object.source_path = cache.to_string_lossy().into();
        object.extra.insert("libraryKind".into(), json!("timeline"));
        p.sources.push(object);
        p.extra.insert("timelineLibrary".into(), json!({"objects":[{
            "id":"timeline-object","content":{"segments":p.segments}
        }]}));
        p.segments.clear();
        let (overview, _) = scan(&temp.0, &p).unwrap();
        assert!(!row(&overview, Path::new(&raw)).candidate);
        assert!(!row(&overview, &cache).candidate);
    }
    #[test]
    fn invalid_manifest_blocks_scan_instead_of_risking_used_files() {
        let temp = Temp::new();
        let p = temp.project();
        let file = temp.file("broken.dogscproject/project.json");
        fs::write(file, b"{broken").unwrap();
        assert!(scan(&temp.0, &p).is_err());
    }
    #[test]
    fn external_package_uses_its_own_resources_not_the_selected_workspace() {
        let selected = Temp::new();
        let external = Temp::new();
        let mut p = external.project();
        p.extra
            .insert("workspaceProjectPath".into(), json!(external.0));
        assert_eq!(resource_root(&p, Some(&selected.0)).unwrap(), external.0);
    }
    #[test]
    fn changed_external_original_is_retained_and_final_delete_checks_stamp_again() {
        let temp = Temp::new();
        let outside = Temp::new();
        let p = temp.project();
        let managed = temp.file("media/copy.png");
        let original = outside.file("original.png");
        remember(
            &temp.0,
            managed.to_str().unwrap(),
            original.to_str().unwrap(),
        )
        .unwrap();
        fs::write(&original, b"a replacement original").unwrap();
        let (o, _) = scan(&temp.0, &p).unwrap();
        assert!(!row(&o, &original).candidate);
        let unused = temp.file("media/new.png");
        let (o, plan) = scan(&temp.0, &p).unwrap();
        let paths = selected(&plan, &[row(&o, &unused).id.clone()], &p).unwrap();
        fs::write(&unused, b"changed after confirmation").unwrap();
        let result = remove_files(&paths, &plan);
        assert_eq!(result.0, 0);
        assert_eq!(result.2.len(), 1);
        assert!(unused.exists());
    }
    #[test]
    fn successful_cleanup_forgets_deleted_origins_but_keeps_unselected_copies() {
        let temp = Temp::new();
        let outside = Temp::new();
        let p = temp.project();
        let managed = temp.file("media/copy.png");
        let original = outside.file("original.png");
        remember(
            &temp.0,
            managed.to_str().unwrap(),
            original.to_str().unwrap(),
        )
        .unwrap();
        let (o, plan) = scan(&temp.0, &p).unwrap();
        let paths = selected(&plan, &[row(&o, &original).id.clone()], &p).unwrap();
        let result = remove_files(&paths, &plan);
        forget_deleted(&temp.0, &result.3).unwrap();
        let (o, _) = scan(&temp.0, &p).unwrap();
        assert!(row(&o, &managed).candidate);
        assert!(!o
            .resources
            .iter()
            .any(|r| key(Path::new(&r.path)) == key(&original)));
    }
}
