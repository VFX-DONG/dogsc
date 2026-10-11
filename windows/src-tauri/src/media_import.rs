//! Files dropped or picked from outside the project are copied into the
//! workspace's `media` folder, so a project never depends on a Downloads or
//! Desktop path. Identical files are reused instead of copied twice.
use crate::workspace::Result;
use std::{
    fs,
    hash::{Hash, Hasher},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaKind {
    Video,
    Audio,
    Image,
}

/// Fragmented MP4 segments (common for downloaded audio/video) are rewrapped on import.
pub fn needs_remux(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("m4s"))
}

pub fn classify(path: &Path) -> Option<MediaKind> {
    let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "mov" | "mkv" | "webm" | "m4v" | "avi" => Some(MediaKind::Video),
        "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus" => Some(MediaKind::Audio),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => Some(MediaKind::Image),
        _ => None,
    }
}

/// Size plus three 1 MiB samples: enough to tell real-world media apart
/// without reading multi-gigabyte recordings end to end.
fn fingerprint(path: &Path) -> std::io::Result<(u64, u64)> {
    const SAMPLE: u64 = 1 << 20;
    let mut file = fs::File::open(path)?;
    let size = file.metadata()?.len();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    size.hash(&mut hasher);
    let mut buffer = vec![0u8; SAMPLE as usize];
    for offset in [0, size.saturating_sub(SAMPLE) / 2, size.saturating_sub(SAMPLE)] {
        file.seek(SeekFrom::Start(offset))?;
        let read = file.by_ref().take(SAMPLE).read(&mut buffer)?;
        buffer[..read].hash(&mut hasher);
    }
    Ok((size, hasher.finish()))
}

fn safe_stem(path: &Path) -> String {
    let stem: String = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .take(80)
        .collect();
    let stem = stem.trim_end_matches([' ', '.']).trim();
    if stem.is_empty() { "media".into() } else { stem.into() }
}

/// Copy `source` into `media_dir`, or return an identical file already there.
/// Returns the destination and whether an existing copy was reused.
pub fn copy_into(media_dir: &Path, source: &Path) -> Result<(PathBuf, bool)> {
    let source = source
        .canonicalize()
        .map_err(|e| format!("无法读取文件 {}：{e}", source.display()))?;
    if !source.is_file() {
        return Err(format!("不是文件：{}", source.display()));
    }
    fs::create_dir_all(media_dir).map_err(|e| format!("无法创建素材目录：{e}"))?;
    let media_dir = media_dir.canonicalize().map_err(|e| e.to_string())?;
    // Already inside the project media folder: use it in place.
    if source.parent() == Some(media_dir.as_path()) {
        return Ok((source, true));
    }
    let print = fingerprint(&source).map_err(|e| format!("无法读取文件：{e}"))?;
    if let Ok(entries) = fs::read_dir(&media_dir) {
        for entry in entries.flatten() {
            let candidate = entry.path();
            let same_size = entry.metadata().map(|m| m.is_file() && m.len() == print.0).unwrap_or(false);
            if same_size && fingerprint(&candidate).ok() == Some(print) {
                return Ok((candidate, true));
            }
        }
    }
    let ext = source
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_ascii_lowercase()))
        .unwrap_or_default();
    let stem = safe_stem(&source);
    let mut destination = media_dir.join(format!("{stem}{ext}"));
    let mut n = 2;
    while destination.exists() {
        destination = media_dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    // Copy to a temporary name first so a cancelled copy never looks complete.
    let partial = destination.with_extension(format!("{}.part", ext.trim_start_matches('.')));
    fs::copy(&source, &partial).map_err(|e| {
        let _ = fs::remove_file(&partial);
        format!("复制失败：{e}")
    })?;
    fs::rename(&partial, &destination).map_err(|e| {
        let _ = fs::remove_file(&partial);
        format!("复制失败：{e}")
    })?;
    Ok((destination, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("dogsc-import-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn classifies_by_extension() {
        assert_eq!(classify(Path::new("a/B.MP4")), Some(MediaKind::Video));
        assert_eq!(classify(Path::new("song.flac")), Some(MediaKind::Audio));
        assert_eq!(classify(Path::new("x.JPEG")), Some(MediaKind::Image));
        assert_eq!(classify(Path::new("notes.txt")), None);
        assert_eq!(classify(Path::new("noext")), None);
        assert!(needs_remux(Path::new("30280.M4S")));
        assert!(!needs_remux(Path::new("song.m4a")));
    }

    #[test]
    fn copies_once_reuses_identical_files_and_avoids_name_clashes() {
        let temp = Temp::new();
        let media = temp.0.join("project").join("media");
        let a = temp.0.join("clip.mp4");
        fs::write(&a, b"first file").unwrap();
        let (copied, reused) = copy_into(&media, &a).unwrap();
        assert!(!reused);
        assert_eq!(copied.file_name().unwrap(), "clip.mp4");
        assert_eq!(fs::read(&copied).unwrap(), b"first file");
        // The same content from another folder is reused, not copied again.
        let again = temp.0.join("other.mp4");
        fs::write(&again, b"first file").unwrap();
        let (same, reused) = copy_into(&media, &again).unwrap();
        assert!(reused);
        assert_eq!(same, copied);
        // Different content with the same name gets a numbered name.
        let other_dir = temp.0.join("b");
        fs::create_dir(&other_dir).unwrap();
        let b = other_dir.join("clip.mp4");
        fs::write(&b, b"second").unwrap();
        let (second, reused) = copy_into(&media, &b).unwrap();
        assert!(!reused);
        assert_eq!(second.file_name().unwrap(), "clip (2).mp4");
        // A file already in the media folder is used in place.
        assert_eq!(copy_into(&media, &second).unwrap(), (second.clone(), true));
        assert_eq!(fs::read_dir(&media).unwrap().count(), 2, "no partial files left");
        assert!(copy_into(&media, &temp.0.join("missing.mp4")).is_err());
    }
}
