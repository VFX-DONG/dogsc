//! Windows wallpaper library: system wallpapers, the 4K set, lock-screen images
//! and the current desktop picture. Items feed the existing `image:` background.

use serde::Serialize;
use std::{
    collections::{hash_map::DefaultHasher, BTreeMap},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Wallpaper {
    pub id: String,
    pub name: String,
    /// Stable group key: current, windows, theme, spotlight, lockscreen, other.
    pub group: String,
    pub path: String,
    pub current: bool,
    pub thumbnail: Option<String>,
}

const IMAGE_EXTENSIONS: [&str; 5] = ["jpg", "jpeg", "png", "bmp", "webp"];
const MIN_BYTES: u64 = 24 * 1024;

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        && fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() >= MIN_BYTES)
}

fn group_for(folder: &str) -> &'static str {
    match folder.to_ascii_lowercase().as_str() {
        "windows" => "windows",
        "spotlight" => "spotlight",
        "screen" => "lockscreen",
        f if f.starts_with("theme") => "theme",
        _ => "other",
    }
}

/// `img0_3840x2160` → (`img0`, rank). Landscape variants rank above portrait
/// ones because canvas backgrounds are usually wide; then larger wins.
fn resolution_variant(stem: &str) -> Option<(String, (bool, u64))> {
    let (base, size) = stem.rsplit_once('_')?;
    let (w, h) = size.split_once('x')?;
    let (w, h) = (w.parse::<u64>().ok()?, h.parse::<u64>().ok()?);
    Some((base.to_string(), (w >= h, w * h)))
}

fn id_for(path: &Path) -> String {
    let mut hash = DefaultHasher::new();
    path.to_string_lossy().to_ascii_lowercase().hash(&mut hash);
    format!("{:x}", hash.finish())
}

fn item(path: PathBuf, group: &str, name: String) -> Wallpaper {
    Wallpaper {
        id: id_for(&path),
        name,
        group: group.into(),
        path: path.to_string_lossy().into_owned(),
        current: false,
        thumbnail: None,
    }
}

/// Enumerate wallpapers under a Windows `Web` directory (normally `C:\Windows\Web`).
pub fn scan_web_directory(web: &Path) -> Vec<Wallpaper> {
    let mut items = Vec::new();
    // Wallpaper\<Folder>\img*.jpg
    if let Ok(folders) = fs::read_dir(web.join("Wallpaper")) {
        let mut folders: Vec<_> = folders.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        folders.sort();
        for folder in folders {
            let folder_name = folder.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            let Ok(entries) = fs::read_dir(&folder) else { continue };
            let mut files: Vec<_> = entries.flatten().map(|e| e.path()).filter(|p| is_image(p)).collect();
            files.sort_by_key(|p| natural_key(p));
            for file in files {
                let stem = file.file_stem().and_then(|n| n.to_str()).unwrap_or_default().to_string();
                items.push(item(file, group_for(&folder_name), format!("{folder_name} · {stem}")));
            }
        }
    }
    // 4K\Wallpaper\<Folder>\img0_<W>x<H>.jpg: keep the largest variant and let it
    // replace the lower-resolution copy of the same image from the ordinary set.
    if let Ok(folders) = fs::read_dir(web.join("4K").join("Wallpaper")) {
        for folder in folders.flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
            let folder_name = folder.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            let mut best: BTreeMap<String, ((bool, u64), PathBuf)> = BTreeMap::new();
            for file in fs::read_dir(&folder).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| is_image(p)) {
                let stem = file.file_stem().and_then(|n| n.to_str()).unwrap_or_default();
                if let Some((base, rank)) = resolution_variant(stem) {
                    if best.get(&base).is_none_or(|(current, _)| rank > *current) {
                        best.insert(base, (rank, file));
                    }
                }
            }
            for (base, (_, file)) in best {
                let name = format!("{folder_name} · {base}");
                if let Some(existing) = items.iter_mut().find(|w| w.name.eq_ignore_ascii_case(&name)) {
                    *existing = item(file, &existing.group.clone(), name);
                } else {
                    items.push(item(file, group_for(&folder_name), name));
                }
            }
        }
    }
    // Screen\img1xx.jpg lock-screen pictures.
    if let Ok(entries) = fs::read_dir(web.join("Screen")) {
        let mut files: Vec<_> = entries.flatten().map(|e| e.path()).filter(|p| is_image(p)).collect();
        files.sort_by_key(|p| natural_key(p));
        for file in files {
            let stem = file.file_stem().and_then(|n| n.to_str()).unwrap_or_default().to_string();
            items.push(item(file, "lockscreen", format!("Screen · {stem}")));
        }
    }
    items
}

fn natural_key(path: &Path) -> (String, u64) {
    let stem = path.file_stem().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
    let digits: String = stem.chars().filter(|c| c.is_ascii_digit()).collect();
    (stem.trim_end_matches(|c: char| c.is_ascii_digit()).to_string(), digits.parse().unwrap_or(0))
}

/// Parse `reg query "HKCU\Control Panel\Desktop" /v WallPaper` output.
pub fn parse_wallpaper_registry(output: &str) -> Option<PathBuf> {
    output.lines().find_map(|line| {
        let mut parts = line.trim().splitn(3, char::is_whitespace).filter(|p| !p.is_empty());
        let name = parts.next()?;
        if !name.eq_ignore_ascii_case("WallPaper") {
            return None;
        }
        let rest = line.trim()[name.len()..].trim_start();
        let value = rest.strip_prefix("REG_SZ").or_else(|| rest.strip_prefix("REG_EXPAND_SZ"))?.trim();
        (!value.is_empty()).then(|| PathBuf::from(value))
    })
}

fn registry_wallpaper() -> Option<PathBuf> {
    let mut command = std::process::Command::new("reg");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .args(["query", r"HKCU\Control Panel\Desktop", "/v", "WallPaper"])
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    let path = parse_wallpaper_registry(&String::from_utf8_lossy(&output.stdout))?;
    path.is_file().then_some(path)
}

/// Sniff an extension-less image (TranscodedWallpaper) by its magic bytes.
pub fn sniff_image_extension(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0xFF, 0xD8, 0xFF, ..] => Some("jpg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'B', b'M', ..] => Some("bmp"),
        _ => None,
    }
}

/// The current desktop picture. Windows keeps a transcoded copy even when the
/// original was moved, so that copy is snapshotted into the cache with a real
/// extension for the WebView and for project packages.
pub fn current_wallpaper(cache: &Path) -> Option<PathBuf> {
    if let Some(path) = registry_wallpaper() {
        if is_image(&path) {
            return Some(path);
        }
    }
    let transcoded = PathBuf::from(std::env::var_os("APPDATA")?).join(r"Microsoft\Windows\Themes\TranscodedWallpaper");
    let bytes = fs::read(&transcoded).ok()?;
    let extension = sniff_image_extension(&bytes)?;
    let mut hash = DefaultHasher::new();
    bytes.len().hash(&mut hash);
    bytes[..bytes.len().min(65536)].hash(&mut hash);
    fs::create_dir_all(cache).ok()?;
    let target = cache.join(format!("current-wallpaper-{:x}.{extension}", hash.finish()));
    if !target.is_file() {
        fs::write(&target, &bytes).ok()?;
    }
    Some(target)
}

/// Full library: the current wallpaper first, then the system sets.
pub fn library(web: &Path, cache: &Path) -> Vec<Wallpaper> {
    let mut items = scan_web_directory(web);
    if let Some(current) = current_wallpaper(cache) {
        let key = current.to_string_lossy().to_ascii_lowercase();
        if let Some(index) = items.iter().position(|w| w.path.to_ascii_lowercase() == key) {
            let mut entry = items.remove(index);
            entry.current = true;
            items.insert(0, entry);
        } else {
            let mut entry = item(current, "current", String::new());
            entry.current = true;
            items.insert(0, entry);
        }
    }
    items
}

/// Cache path for a wallpaper thumbnail; changes when the source file changes.
pub fn thumbnail_path(cache: &Path, source: &Path) -> PathBuf {
    let mut hash = DefaultHasher::new();
    source.to_string_lossy().to_ascii_lowercase().hash(&mut hash);
    if let Ok(meta) = fs::metadata(source) {
        meta.len().hash(&mut hash);
        meta.modified().ok().hash(&mut hash);
    }
    cache.join(format!("thumb-v1-{:x}.jpg", hash.finish()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("dogsc-wallpapers-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn image(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE0];
        bytes.resize(MIN_BYTES as usize + 10, 0);
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn scans_sets_prefers_largest_4k_variant_and_skips_tiny_files() {
        let web = temp("scan");
        image(&web.join(r"Wallpaper\Windows\img0.jpg"));
        image(&web.join(r"Wallpaper\Theme1\img2.jpg"));
        image(&web.join(r"Wallpaper\Theme1\img10.jpg"));
        image(&web.join(r"4K\Wallpaper\Windows\img0_1920x1200.jpg"));
        image(&web.join(r"4K\Wallpaper\Windows\img0_3840x2160.jpg"));
        image(&web.join(r"4K\Wallpaper\Windows\img0_2160x3840.jpg"));
        image(&web.join(r"Screen\img100.jpg"));
        fs::write(web.join(r"Wallpaper\Theme1\desktop.ini"), "x").unwrap();
        fs::write(web.join(r"Wallpaper\Theme1\tiny.jpg"), [0xFF, 0xD8, 0xFF]).unwrap();
        let items = scan_web_directory(&web);
        let names: Vec<_> = items.iter().map(|w| w.name.as_str()).collect();
        assert_eq!(names, ["Theme1 · img2", "Theme1 · img10", "Windows · img0", "Screen · img100"]);
        let windows = items.iter().find(|w| w.group == "windows").unwrap();
        assert!(windows.path.ends_with("img0_3840x2160.jpg"), "{}", windows.path);
        assert_eq!(items.iter().filter(|w| w.group == "lockscreen").count(), 1);
        let ids: std::collections::HashSet<_> = items.iter().map(|w| &w.id).collect();
        assert_eq!(ids.len(), items.len());
    }

    #[test]
    fn parses_registry_output_and_sniffs_transcoded_images() {
        let out = "\r\nHKEY_CURRENT_USER\\Control Panel\\Desktop\r\n    WallPaper    REG_SZ    c:\\windows\\web\\wallpaper\\theme1\\img2.jpg\r\n\r\n";
        assert_eq!(parse_wallpaper_registry(out), Some(PathBuf::from(r"c:\windows\web\wallpaper\theme1\img2.jpg")));
        assert_eq!(parse_wallpaper_registry("    WallPaper    REG_SZ    \r\n"), None);
        assert_eq!(parse_wallpaper_registry("    Pattern    REG_SZ    x\r\n"), None);
        assert_eq!(sniff_image_extension(&[0xFF, 0xD8, 0xFF, 0xE1]), Some("jpg"));
        assert_eq!(sniff_image_extension(b"\x89PNG\r\n"), Some("png"));
        assert_eq!(sniff_image_extension(b"RIFF"), None);
    }
}

#[cfg(test)]
mod machine {
    /// Manual check against this machine: `cargo test --lib wallpapers::machine -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn lists_this_machine() {
        let web = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into())).join("Web");
        for item in super::library(&web, &std::env::temp_dir().join("dogsc-wallpaper-check")) {
            println!("{:<10} {:<5} {:<24} {}", item.group, item.current, item.name, item.path);
        }
    }
}

#[cfg(test)]
mod machine_thumbnails {
    /// Manual: `cargo test --lib wallpapers::machine_thumbnails -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn thumbnails_like_the_command() {
        let web = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap()).join("Web");
        let cache = std::env::temp_dir().join("dogsc-wallpaper-thumbs");
        let _ = std::fs::remove_dir_all(&cache);
        std::fs::create_dir_all(&cache).unwrap();
        let ffmpeg = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join(r"DogSC Windows\runtime\ffmpeg.exe");
        let items = super::library(&web, &cache);
        let chunk = items.len().div_ceil(4).max(1);
        std::thread::scope(|scope| {
            for group in items.chunks(chunk) {
                let (cache, ffmpeg) = (&cache, &ffmpeg);
                scope.spawn(move || {
                    let engine = dogsc_media::MediaEngine::new(ffmpeg, ffmpeg);
                    for item in group {
                        let target = super::thumbnail_path(cache, std::path::Path::new(&item.path));
                        println!("{} -> {:?}", item.path, engine.thumbnail(&item.path, 0.0, &target, 320).map(|_| ()));
                    }
                });
            }
        });
    }
}
