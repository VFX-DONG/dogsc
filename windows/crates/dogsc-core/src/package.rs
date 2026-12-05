use crate::*;
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

/// Load a directory package or its JSON manifest. A supplied media probe is
/// invoked only for a Swift project, whose manifest has no source duration.
pub fn load_project_package(
    path: &Path,
    probe: impl FnOnce(&Path) -> CoreResult<SourceMetadata>,
) -> CoreResult<ImportResult> {
    let root = if path.is_dir() {
        path
    } else {
        path.parent().ok_or("Project has no parent directory")?
    };
    let windows = root.join("windows-project.json");
    let manifest = if windows.exists() {
        windows
    } else if path.is_file() {
        path.to_owned()
    } else {
        root.join("project.json")
    };
    let text =
        fs::read_to_string(&manifest).map_err(|e| format!("Read {}: {e}", manifest.display()))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let mut result = if value.get("sourcePath").is_some() && value.get("segments").is_some() {
        ImportResult {
            project: Project::from_json(&text)?,
            warnings: vec![],
        }
    } else {
        let relative = value["media"]["screen"]["relativePath"]
            .as_str()
            .ok_or("macOS project has no recorded screen media")?;
        let source = package_asset_path(root, relative)?;
        let mut metadata = probe(&source)?;
        metadata.source_path = source.to_string_lossy().into_owned();
        let mut imported = import_swift_project(value, metadata)?;
        if let Some(relative) = imported
            .project
            .legacy_document
            .as_ref()
            .and_then(|v| v["media"]["pointerEvents"]["relativePath"].as_str())
        {
            let events = package_asset_path(root, relative)?;
            if events.exists() {
                imported.project.pointer_events =
                    import_pointer_events(&fs::read_to_string(events).map_err(|e| e.to_string())?)?;
            } else {
                imported
                    .warnings
                    .push("Recorded pointer event file is missing.".into());
            }
        }
        imported
    };
    let source = Path::new(&result.project.source_path);
    if !result.project.source_path.is_empty() && !source.is_absolute() {
        result.project.source_path = package_asset_path(root, &result.project.source_path)?
            .to_string_lossy()
            .into_owned();
    }
    if !(result.project.source_path.is_empty() && result.project.segments.iter().all(|s| s.source_id.is_some())) && !Path::new(&result.project.source_path).is_file() {
        return Err(format!(
            "Project source media is missing: {}",
            result.project.source_path
        ));
    }
    for path in effect_paths_mut(&mut result.project) {
        if !path.is_empty() && !Path::new(path).is_absolute() {
            *path = package_asset_path(root, path)?
                .to_string_lossy()
                .into_owned();
        }
        if !path.is_empty() && !Path::new(path).is_file() {
            result
                .warnings
                .push(format!("Project auxiliary asset is missing: {path}"));
        }
    }
    for source in &result.project.sources {
        if !result.project.is_timeline_object(&source.id) && !Path::new(&source.source_path).is_file() {
            return Err(format!(
                "Project source media is missing: {}",
                source.source_path
            ));
        }
    }
    for background in nested_backgrounds_mut(&mut result.project) {
        if let Some((prefix, path)) = background.split_once(':') {
            if matches!(prefix, "image" | "video") && !Path::new(path).is_absolute() {
                *background = format!("{prefix}:{}", package_asset_path(root, path)?.to_string_lossy());
            }
        }
    }
    if let Some((prefix, path)) = result.project.canvas.background_file() {
        let path = if Path::new(path).is_absolute() {
            Path::new(path).to_path_buf()
        } else {
            package_asset_path(root, path)?
        };
        if !path.is_file() {
            result.warnings.push(format!(
                "Project background media is missing: {}",
                path.display()
            ));
        }
        result.project.canvas.background = format!("{prefix}{}", path.to_string_lossy());
    }
    result.project.extra.insert(
        "packageRoot".into(),
        Value::String(
            root.canonicalize()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .into_owned(),
        ),
    );
    result.project.validate()?;
    Ok(result)
}

/// Save a portable package. Imported packages retain their unmodified macOS
/// manifest and every asset; Windows edits live in windows-project.json. A
/// different existing asset is never overwritten. The returned source path is
/// absolute for playback, while the persisted source path is package-relative.
pub fn save_project_package(project: &Project, destination: &Path) -> CoreResult<Project> {
    project.validate()?;
    fs::create_dir_all(destination).map_err(|e| e.to_string())?;
    let destination = destination.canonicalize().map_err(|e| e.to_string())?;
    let empty = project.source_path.is_empty() && project.segments.iter().all(|s| s.source_id.is_some());
    let source = if empty { std::path::PathBuf::new() } else { Path::new(&project.source_path).canonicalize().map_err(|e| format!("Source media: {e}"))? };
    if let Some(root) = project.extra.get("packageRoot").and_then(Value::as_str) {
        let root = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
        if root != destination {
            if destination.starts_with(&root) || root.starts_with(&destination) {
                return Err(
                    "Save As destination must not contain, or be inside, the original package"
                        .into(),
                );
            }
            copy_package(&root, &destination)?;
        }
    }
    let relative = if empty { String::new() } else if source.starts_with(&destination) {
        source
            .strip_prefix(&destination)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/")
    } else if let Some(root) = project.extra.get("packageRoot").and_then(Value::as_str) {
        let root = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
        if source.starts_with(&root) {
            source
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/")
        } else {
            copy_source(&source, &destination, project)?
        }
    } else {
        copy_source(&source, &destination, project)?
    };
    let mut persisted = project.clone();
    persisted.source_path = relative.clone();
    persisted.extra.remove("packageRoot");
    let mut relocated = std::collections::HashMap::new();
    relocated.insert(project.source_path.clone(), relative.clone());
    for path in effect_paths_mut(&mut persisted) {
        if path.is_empty() {
            continue;
        }
        let original = path.clone();
        *path = match relocated.get(&original) {
            Some(path) => path.clone(),
            None => portable_auxiliary_path(&original, &destination, project)?,
        };
        relocated.insert(original, path.clone());
    }
    if let Some((prefix, path)) = persisted.canvas.background_file() {
        persisted.canvas.background = format!(
            "{prefix}{}",
            portable_auxiliary_path(path, &destination, project)?
        );
    }
    for background in nested_backgrounds_mut(&mut persisted) {
        if let Some((prefix, path)) = background.split_once(':') {
            if matches!(prefix, "image" | "video") {
                *background = format!("{prefix}:{}", portable_auxiliary_path(path, &destination, project)?);
            }
        }
    }
    let file = if project.legacy_document.is_some() {
        "windows-project.json"
    } else {
        "project.json"
    };
    if let Some(legacy) = &project.legacy_document {
        if !destination.join("project.json").exists() {
            atomic_write(
                &destination.join("project.json"),
                &serde_json::to_vec_pretty(legacy).map_err(|e| e.to_string())?,
            )?;
        }
    }
    atomic_write(&destination.join(file), persisted.to_json()?.as_bytes())?;
    persisted.source_path = if empty { String::new() } else { package_asset_path(&destination, &relative)?.to_string_lossy().into_owned() };
    for path in effect_paths_mut(&mut persisted) {
        if !path.is_empty() {
            *path = package_asset_path(&destination, path)?
                .to_string_lossy()
                .into_owned();
        }
    }
    if let Some((prefix, path)) = persisted.canvas.background_file() {
        persisted.canvas.background = format!(
            "{prefix}{}",
            package_asset_path(&destination, path)?.to_string_lossy()
        );
    }
    persisted.extra.insert(
        "packageRoot".into(),
        Value::String(destination.to_string_lossy().into_owned()),
    );
    for background in nested_backgrounds_mut(&mut persisted) {
        if let Some((prefix, path)) = background.split_once(':') {
            if matches!(prefix, "image" | "video") {
                *background = format!("{prefix}:{}", package_asset_path(&destination, path)?.to_string_lossy());
            }
        }
    }
    Ok(persisted)
}

fn effect_paths_mut(project: &mut Project) -> Vec<&mut String> {
    let mut paths = vec![
        &mut project.camera.source_path,
        &mut project.audio.microphone_path,
    ];
    paths.extend(project.stickers.iter_mut().map(|s| &mut s.source_path));
    // Screen-group tiles: the first tile is the source's own media (empty path).
    paths.extend(project.screens.iter_mut().skip(1).map(|t| &mut t.source_path));
    for source in &mut project.sources {
        paths.push(&mut source.source_path);
        paths.push(&mut source.camera.source_path);
        paths.push(&mut source.audio.microphone_path);
        paths.extend(source.screens.iter_mut().skip(1).map(|t| &mut t.source_path));
    }
    for (key, value) in &mut project.extra {
        if matches!(key.as_str(), "timelineLibrary" | "music" | "mediaAssets" | "subtitles") {
            extra_paths_mut(value, false, &mut paths);
        }
    }
    paths
}
fn extra_paths_mut<'a>(value: &'a mut Value, backgrounds: bool, paths: &mut Vec<&'a mut String>) {
    match value {
        Value::Object(fields) => for (key, value) in fields {
            let path_key = if backgrounds { key == "background" } else { matches!(key.as_str(), "sourcePath" | "microphonePath" | "imagePath") };
            if path_key {
                if let Value::String(path) = value { if !path.is_empty() { paths.push(path); } }
            } else { extra_paths_mut(value, backgrounds, paths); }
        },
        Value::Array(items) => for item in items { extra_paths_mut(item, backgrounds, paths); },
        _ => (),
    }
}
fn nested_backgrounds_mut(project: &mut Project) -> Vec<&mut String> {
    let mut paths = vec![];
    if let Some(value) = project.extra.get_mut("timelineLibrary") { extra_paths_mut(value, true, &mut paths); }
    paths
}
fn portable_auxiliary_path(
    path: &str,
    destination: &Path,
    project: &Project,
) -> CoreResult<String> {
    let source = Path::new(path)
        .canonicalize()
        .map_err(|e| format!("Auxiliary asset {path}: {e}"))?;
    if source.starts_with(destination) {
        return Ok(source
            .strip_prefix(destination)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/"));
    }
    if let Some(root) = project.extra.get("packageRoot").and_then(Value::as_str) {
        let root = Path::new(root).canonicalize().map_err(|e| e.to_string())?;
        if source.starts_with(&root) {
            return Ok(source
                .strip_prefix(root)
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .replace('\\', "/"));
        }
    }
    use std::hash::{Hash, Hasher};
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    source.hash(&mut hash);
    let metadata = fs::metadata(&source).map_err(|e| e.to_string())?;
    metadata.len().hash(&mut hash);
    metadata.modified().ok().hash(&mut hash);
    let extension = source.extension().and_then(|s| s.to_str()).unwrap_or("bin");
    let relative = format!("media/asset-{:016x}.{extension}", hash.finish());
    let target = package_asset_path(destination, &relative)?;
    copy_without_replacing(&source, &target, destination)?;
    Ok(relative)
}

fn copy_source(source: &Path, destination: &Path, project: &Project) -> CoreResult<String> {
    let extension = source.extension().and_then(|s| s.to_str()).unwrap_or("mp4");
    // IDs come from imported files and cannot become path components unchecked.
    let safe_id: String = project
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(80)
        .collect();
    let relative = format!(
        "media/screen-{}.{}",
        if safe_id.is_empty() {
            "recording"
        } else {
            &safe_id
        },
        extension
    );
    let target = package_asset_path(destination, &relative)?;
    copy_without_replacing(source, &target, destination)?;
    Ok(relative)
}
fn copy_package(source: &Path, destination: &Path) -> CoreResult<()> {
    copy_package_into(source, destination, destination)
}
fn copy_package_into(source: &Path, destination: &Path, package_root: &Path) -> CoreResult<()> {
    ensure_owned_path(package_root, destination)?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        // The destination manifest is regenerated below. Copying an older
        // manifest here would make a retry fail after the first successful save.
        if destination == package_root
            && matches!(
                entry.file_name().to_str(),
                Some("project.json" | "windows-project.json")
            )
        {
            continue;
        }
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_symlink() {
            return Err(format!(
                "Cannot copy linked package asset: {}",
                path.display()
            ));
        }
        let target = destination.join(entry.file_name());
        if kind.is_dir() {
            ensure_owned_path(package_root, &target)?;
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            ensure_owned_path(package_root, &target)?;
            copy_package_into(&path, &target, package_root)?;
        } else if kind.is_file() {
            copy_without_replacing(&path, &target, package_root)?;
        }
    }
    Ok(())
}
/// Reject linked destination ancestors even if the final asset does not exist yet.
/// Checking only the final file would let a pre-existing media junction redirect writes.
fn ensure_owned_path(root: &Path, target: &Path) -> CoreResult<()> {
    if !target.starts_with(root) {
        return Err("Destination asset escapes its package".into());
    }
    for ancestor in target.ancestors() {
        if ancestor == root {
            break;
        }
        match fs::symlink_metadata(ancestor) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() {
                    return Err(format!(
                        "Destination package contains a linked path: {}",
                        ancestor.display()
                    ));
                }
                let resolved = ancestor.canonicalize().map_err(|e| e.to_string())?;
                if !resolved.starts_with(root) {
                    return Err("Destination asset parent escapes its package".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}
fn copy_without_replacing(source: &Path, target: &Path, root: &Path) -> CoreResult<()> {
    ensure_owned_path(root, target)?;
    if target.exists() {
        if files_equal(source, target)? {
            return Ok(());
        }
        return Err(format!(
            "Destination contains a different asset: {}",
            target.display()
        ));
    }
    let parent = target.parent().ok_or("Destination asset has no parent")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    ensure_owned_path(root, target)?;
    let mut source = fs::File::open(source).map_err(|e| e.to_string())?;
    write_asset_atomically(target, |file| std::io::copy(&mut source, file).map(|_| ()))
}
/// The final asset name is never visible until its complete contents are synced.
/// Publication must not replace a file another save created in the meantime.
fn write_asset_atomically(
    target: &Path,
    write: impl FnOnce(&mut fs::File) -> std::io::Result<()>,
) -> CoreResult<()> {
    let temporary = target.with_extension(format!("{}.asset.tmp", new_id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|e| e.to_string())?;
    struct PendingAsset(std::path::PathBuf);
    impl Drop for PendingAsset {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }
    let _pending = PendingAsset(temporary.clone());
    let result = write(&mut file).and_then(|_| file.sync_all());
    drop(file);
    result.map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
        }
        let source = temporary
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let destination = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        // WRITE_THROUGH without REPLACE_EXISTING preserves another writer's file.
        if unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 8) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(&temporary, target).map_err(|e| e.to_string())?;
    }
    Ok(())
}
fn files_equal(a: &Path, b: &Path) -> CoreResult<bool> {
    if fs::metadata(a).map_err(|e| e.to_string())?.len()
        != fs::metadata(b).map_err(|e| e.to_string())?.len()
    {
        return Ok(false);
    }
    let (mut a, mut b) = (
        fs::File::open(a).map_err(|e| e.to_string())?,
        fs::File::open(b).map_err(|e| e.to_string())?,
    );
    let (mut x, mut y) = ([0u8; 65536], [0u8; 65536]);
    loop {
        let n = a.read(&mut x).map_err(|e| e.to_string())?;
        b.read_exact(&mut y[..n]).map_err(|e| e.to_string())?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
        if n == 0 {
            return Ok(true);
        }
    }
}
fn atomic_write(path: &Path, bytes: &[u8]) -> CoreResult<()> {
    let temporary = path.with_extension(format!("{}.tmp", new_id()));
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, path)
    })()
    .map_err(|e: std::io::Error| e.to_string());
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

#[cfg(test)]
mod atomic_asset_tests {
    use super::*;
    #[test]
    fn failed_copy_leaves_no_partial_asset_and_retry_succeeds() {
        let root = std::env::temp_dir().join(format!("dogsc-asset-write-test-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        let target = root.join("screen.mp4");
        let failed = write_asset_atomically(&target, |file| {
            file.write_all(b"incomplete")?;
            Err(std::io::Error::new(
                std::io::ErrorKind::WriteZero,
                "simulated disk full",
            ))
        });
        assert!(failed.is_err());
        assert!(!target.exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        write_asset_atomically(&target, |file| file.write_all(b"complete recording")).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"complete recording");
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn atomic_asset_publication_does_not_overwrite_a_concurrent_save() {
        let root = std::env::temp_dir().join(format!("dogsc-asset-race-test-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        let target = root.join("screen.mp4");
        let result = write_asset_atomically(&target, |file| {
            file.write_all(b"our recording")?;
            fs::write(&target, b"another completed recording")
        });
        assert!(result.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"another completed recording");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
