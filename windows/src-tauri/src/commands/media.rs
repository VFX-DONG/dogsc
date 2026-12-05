use super::*;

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
