use crate::{command, prepare_parent, run_checked, MediaEngine, MediaInfo, Result};
use serde::Serialize;
use std::{
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverableRecording {
    pub directory: String,
    pub output_path: String,
    pub part_count: usize,
    /// When the interrupted recording was last written (ms since the epoch).
    pub modified_at: u64,
    pub size_bytes: u64,
    /// Already recovered once; the fragments are only kept as a backup.
    pub recovered: bool,
}
fn folder_stats(dir: &Path) -> (u64, u64) {
    let (mut size, mut modified) = (0u64, 0u64);
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        if let Ok(meta) = entry.metadata() {
            size += meta.len();
            if let Some(ms) = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()) {
                modified = modified.max(ms.as_millis().min(u64::MAX as u128) as u64);
            }
        }
    }
    (size, modified)
}
const RECOVERED_MARK: &str = ".recovered";
impl MediaEngine {
    pub fn list_recoverable_recordings(&self) -> Result<Vec<RecoverableRecording>> {
        let mut out = vec![];
        for entry in fs::read_dir(std::env::temp_dir())
            .map_err(|e| e.to_string())?
            .flatten()
        {
            let dir = entry.path();
            if self.recording.as_ref().is_some_and(|s| s.dir == dir) {
                continue;
            }
            if !entry
                .file_name()
                .to_string_lossy()
                .starts_with("dogsc-recording-")
                || !dir.is_dir()
            {
                continue;
            }
            let Some(doc) = fs::read(dir.join("recovery.json"))
                .ok()
                .and_then(|v| serde_json::from_slice::<serde_json::Value>(&v).ok())
            else {
                continue;
            };
            let count = doc["parts"].as_array().map(Vec::len).unwrap_or(0);
            if count > 0 {
                let (size_bytes, modified_at) = folder_stats(&dir);
                out.push(RecoverableRecording {
                    directory: dir.to_string_lossy().into_owned(),
                    output_path: doc["outputPath"].as_str().unwrap_or("").into(),
                    part_count: count,
                    modified_at,
                    size_bytes,
                    recovered: dir.join(RECOVERED_MARK).is_file(),
                });
            }
        }
        out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
        Ok(out)
    }
    /// Permanently remove interrupted-recording fragments. Only DogSC recording
    /// folders directly inside the temp directory qualify, never the active one.
    pub fn discard_recoverable_recording(&self, directory: impl AsRef<Path>) -> Result<()> {
        let dir = fs::canonicalize(directory).map_err(|e| format!("找不到中断的录制：{e}"))?;
        let temp = fs::canonicalize(std::env::temp_dir()).map_err(|e| e.to_string())?;
        let is_recording_folder = dir.parent() == Some(temp.as_path())
            && dir.file_name().is_some_and(|name| name.to_string_lossy().starts_with("dogsc-recording-"))
            && dir.join("recovery.json").is_file();
        if !is_recording_folder {
            return Err("只能删除 DogSC 中断录制的临时片段。".into());
        }
        if self.recording.as_ref().is_some_and(|s| fs::canonicalize(&s.dir).ok().as_ref() == Some(&dir)) {
            return Err("正在录制，无法删除。".into());
        }
        fs::remove_dir_all(&dir).map_err(|e| format!("删除失败：{e}"))
    }
    /// Recover validated fragments to a new destination. The recovery directory is retained.
    pub fn recover_recording(
        &self,
        directory: impl AsRef<Path>,
        output: impl AsRef<Path>,
    ) -> Result<MediaInfo> {
        let dir = fs::canonicalize(directory).map_err(|e| e.to_string())?;
        let output = output.as_ref();
        if output.exists() {
            return Err("Recovery destination already exists".into());
        }
        prepare_parent(output)?;
        let doc: serde_json::Value = serde_json::from_slice(
            &fs::read(dir.join("recovery.json")).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        if self
            .recording
            .as_ref()
            .is_some_and(|s| fs::canonicalize(&s.dir).ok().as_ref() == Some(&dir))
        {
            return Err("Cannot recover an active recording".into());
        }
        let mut parts = self.recovery_parts(&dir, &doc, "parts")?;
        if parts.is_empty() {
            return Err("No playable recording fragments were found".into());
        }
        let mut recovered_events = doc
            .get("pointerEvents")
            .and_then(|v| serde_json::from_value::<Vec<dogsc_core::PointerEvent>>(v.clone()).ok())
            .unwrap_or_default();
        let completed = doc["durations"].as_array().map(Vec::len).unwrap_or(0);
        let mut time_offset = 0.0;
        for part in &parts {
            let duration = self.probe(part)?.duration;
            let number = part
                .file_name()
                .and_then(|s| s.to_str())
                .and_then(|s| s.strip_prefix("part-"))
                .and_then(|s| s.split('.').next())
                .and_then(|s| s.parse::<usize>().ok());
            if let Some(number) = number.filter(|number| *number >= completed) {
                if let Ok(file) = fs::File::open(dir.join(format!("pointer-{number}.jsonl"))) {
                    for line in BufReader::new(file)
                        .lines()
                        .map_while(std::result::Result::ok)
                    {
                        if let Ok(mut event) =
                            serde_json::from_str::<dogsc_core::PointerEvent>(&line)
                        {
                            if event.time <= duration {
                                event.time += time_offset;
                                recovered_events.push(event);
                            }
                        }
                    }
                }
            }
            time_offset += duration;
        }
        for part in &mut parts {
            let info = self.probe(&part)?;
            let number = part
                .file_stem()
                .and_then(|s| s.to_str())
                .and_then(|s| s.strip_prefix("part-"))
                .and_then(|s| s.parse::<usize>().ok());
            if let Some(number) = number {
                let audio = dir.join(format!("system-{number}.wav"));
                if audio.is_file() && audio.metadata().map(|m| m.len() > 44).unwrap_or(false) {
                    let mixed = dir.join(format!("recovered-system-{number}.mp4"));
                    run_checked(
                        command(&self.ffmpeg)
                            .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
                            .arg(&*part)
                            .args(["-ignore_length", "1", "-i"])
                            .arg(audio)
                            .args([
                                "-map",
                                "0:v",
                                "-map",
                                "1:a",
                                "-c:v",
                                "copy",
                                "-c:a",
                                "aac",
                                "-af",
                                "apad",
                                "-t",
                                &info.duration.to_string(),
                                "-movflags",
                                "+faststart",
                            ])
                            .arg(&mixed),
                    )?;
                    *part = mixed;
                }
            }
        }
        self.recover_concat(&dir, &parts, output, "screen")?;
        if let Some(ranges) = doc.get("cameraActiveRanges") {
            fs::write(
                format!("{}.tracks.json", output.display()),
                serde_json::to_vec(&serde_json::json!({"version":1,"cameraActiveRanges":ranges,"captureCornerRadius":doc.get("captureCornerRadius")}))
                    .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        }
        let camera = self.recovery_parts(&dir, &doc, "cameraParts")?;
        if !camera.is_empty() {
            self.recover_concat(
                &dir,
                &camera,
                &PathBuf::from(format!("{}.camera.mp4", output.display())),
                "camera",
            )?;
        }
        let microphone = self.recovery_parts(&dir, &doc, "microphoneParts")?;
        if !microphone.is_empty() {
            self.recover_concat(
                &dir,
                &microphone,
                &PathBuf::from(format!("{}.microphone.m4a", output.display())),
                "microphone",
            )?;
        }
        if !recovered_events.is_empty() {
            fs::write(
                format!("{}.pointer.json", output.display()),
                serde_json::to_vec(&recovered_events).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        } else if let Some(events) = doc.get("pointerEvents") {
            fs::write(
                format!("{}.pointer.json", output.display()),
                serde_json::to_vec(events).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
        }
        let info = self.probe(output)?;
        let _ = fs::write(dir.join(RECOVERED_MARK), output.to_string_lossy().as_bytes());
        Ok(info)
    }
    fn recovery_parts(
        &self,
        dir: &Path,
        doc: &serde_json::Value,
        key: &str,
    ) -> Result<Vec<PathBuf>> {
        let mut out = vec![];
        if let Some(parts) = doc[key].as_array() {
            for item in parts {
                let Some(path) = item.as_str() else { continue };
                if path.is_empty() {
                    continue;
                }
                let Ok(path) = fs::canonicalize(path) else {
                    continue;
                };
                if !path.starts_with(dir) {
                    return Err(
                        "Recovery manifest refers to a path outside its session directory".into(),
                    );
                }
                if self
                    .probe(&path)
                    .map(|info| info.duration > 0.0)
                    .unwrap_or(false)
                {
                    out.push(path);
                }
            }
        }
        Ok(out)
    }
    fn recover_concat(
        &self,
        dir: &Path,
        parts: &[PathBuf],
        output: &Path,
        kind: &str,
    ) -> Result<()> {
        let list = dir.join(format!("recover-{kind}.txt"));
        let fps = fs::read(dir.join("options.json"))
            .ok()
            .and_then(|v| serde_json::from_slice::<serde_json::Value>(&v).ok())
            .and_then(|v| v["fps"].as_u64())
            .unwrap_or(30) as u32;
        let durations = parts
            .iter()
            .map(|p| {
                if kind == "microphone" {
                    self.probe(p).map(|v| v.duration)
                } else {
                    crate::capture::packet_duration(&self.ffprobe, p, fps)
                }
            })
            .collect::<Result<Vec<_>>>()?;
        let content = parts
            .iter()
            .zip(&durations)
            .map(|(p, duration)| {
                format!(
                    "file '{}'\nduration {duration}\n",
                    p.to_string_lossy()
                        .replace('\\', "/")
                        .replace('\'', "'\\''")
                )
            })
            .collect::<String>();
        fs::write(&list, content).map_err(|e| e.to_string())?;
        let mut cmd = command(&self.ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-n",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
        ])
        .arg(list)
        .args([
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            "-t",
            &durations.iter().sum::<f64>().to_string(),
        ]);
        if kind != "microphone" {
            cmd.args([
                "-bsf:v",
                &format!("setts=ts=N/({fps}*TB):duration=1/({fps}*TB)"),
            ]);
        }
        run_checked(cmd.arg(output))
    }
}

#[cfg(test)]
mod discard_tests {
    use super::*;
    #[test]
    fn only_dogsc_recording_folders_in_temp_can_be_discarded() {
        let engine = MediaEngine::default();
        let temp = std::env::temp_dir();
        let good = temp.join(format!("dogsc-recording-test-{}", std::process::id()));
        fs::create_dir_all(&good).unwrap();
        fs::write(good.join("recovery.json"), br#"{"parts":["part-0.mp4"]}"#).unwrap();
        fs::write(good.join("part-0.mp4"), b"x").unwrap();
        let listed = engine.list_recoverable_recordings().unwrap();
        let item = listed.iter().find(|r| Path::new(&r.directory) == good).unwrap();
        assert!(!item.recovered && item.size_bytes > 0 && item.modified_at > 0);
        // Not a recording folder: refused and left alone.
        let other = temp.join(format!("not-dogsc-{}", std::process::id()));
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("recovery.json"), b"{}").unwrap();
        assert!(engine.discard_recoverable_recording(&other).is_err());
        assert!(other.is_dir());
        fs::remove_dir_all(&other).unwrap();
        engine.discard_recoverable_recording(&good).unwrap();
        assert!(!good.exists());
        assert!(engine.discard_recoverable_recording(&good).is_err());
    }
}
