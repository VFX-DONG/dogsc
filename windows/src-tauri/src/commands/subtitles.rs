use super::*;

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
    #[serde(default, rename="beforeStickerId", skip_serializing_if="Option::is_none")]
    before_sticker_id: Option<String>,
    rect: [f64; 4],
    #[serde(default)]
    motion: Option<serde_json::Value>,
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
            list.push(json!({ "start": entry.start, "end": entry.end, "image": image.to_string_lossy(), "rect": entry.rect, "motion": entry.motion, "beforeStickerId": entry.before_sticker_id }));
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
mod file_tests {
    use super::*;
    #[test]
    fn srt_round_trip_preserves_utf8_and_rejects_other_extensions() {
        let path=std::env::temp_dir().join(format!("dogsc-{}.SRT",uuid::Uuid::new_v4()));
        let file=path.to_string_lossy().into_owned();
        let text="1\n00:00:00,125 --> 00:00:01,250\n第一行\nSecond line\n";
        tauri::async_runtime::block_on(async {
            write_srt_file(file.clone(),text.into()).await.unwrap();
            assert_eq!(read_srt_file(file.clone()).await.unwrap(),format!("\u{feff}{text}"));
            assert!(write_srt_file(format!("{file}.txt"),text.into()).await.is_err());
            assert!(read_srt_file(format!("{file}.txt")).await.is_err());
        });
        fs::remove_file(path).unwrap();
    }
}
