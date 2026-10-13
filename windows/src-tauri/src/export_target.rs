//! Where an export is written: the project's 渲染输出 folder by default, with
//! `_v02`, `_v03`… added when the name is already taken, so an export never
//! replaces an earlier one.
use std::path::{Path, PathBuf};

/// Folder inside the project directory that receives exports.
pub const OUTPUT_FOLDER: &str = "渲染输出";

/// A file name Windows accepts: reserved characters replaced, trailing dots
/// and spaces removed, never empty.
pub fn clean_name(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() { "导出".into() } else { cleaned }
}

/// Name without a trailing `_vNN` version.
fn base_name(name: &str) -> &str {
    match name.rfind("_v") {
        Some(i) if name.len() >= i + 4 && name[i + 2..].bytes().all(|b| b.is_ascii_digit()) => &name[..i],
        _ => name,
    }
}

/// `directory/name.extension` if free, otherwise the next `_vNN` after the
/// highest version already there.
pub fn next_export_path(directory: &Path, name: &str, extension: &str) -> PathBuf {
    let name = clean_name(name);
    let first = directory.join(format!("{name}.{extension}"));
    if !first.exists() {
        return first;
    }
    let base = base_name(&name).to_string();
    let prefix = format!("{base}_v").to_lowercase();
    let suffix = format!(".{extension}").to_lowercase();
    let highest = std::fs::read_dir(directory)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let file = entry.file_name().to_string_lossy().to_lowercase();
            let digits = file.strip_prefix(&prefix)?.strip_suffix(&suffix)?;
            (digits.len() >= 2 && digits.bytes().all(|b| b.is_ascii_digit())).then(|| digits.parse::<u32>().ok())?
        })
        .max()
        .unwrap_or(1);
    let mut version = highest.max(1) + 1;
    loop {
        let path = directory.join(format!("{base}_v{version:02}.{extension}"));
        if !path.exists() {
            return path;
        }
        version += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_cleaned() {
        assert_eq!(clean_name("  a/b:c*?.  "), "a_b_c__");
        assert_eq!(clean_name("..."), "导出");
        assert_eq!(clean_name("演示 视频"), "演示 视频");
    }

    #[test]
    fn repeated_exports_get_versions() {
        let dir = std::env::temp_dir().join(format!("dogsc-export-target-{}", dogsc_core::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let touch = |path: &Path| std::fs::write(path, b"x").unwrap();
        let first = next_export_path(&dir, "演示", "mp4");
        assert_eq!(first, dir.join("演示.mp4"), "the first export has no version");
        touch(&first);
        let second = next_export_path(&dir, "演示", "mp4");
        assert_eq!(second, dir.join("演示_v02.mp4"));
        touch(&second);
        assert_eq!(next_export_path(&dir, "演示", "mp4"), dir.join("演示_v03.mp4"));
        // A typed version continues the series; other extensions are separate.
        touch(&dir.join("演示_v07.mp4"));
        assert_eq!(next_export_path(&dir, "演示_v02", "mp4"), dir.join("演示_v08.mp4"));
        assert_eq!(next_export_path(&dir, "演示", "m4a"), dir.join("演示.m4a"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
