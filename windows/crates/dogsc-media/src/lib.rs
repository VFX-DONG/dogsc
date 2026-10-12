//! Windows media services. Commands are invoked without a shell.
mod capture;
pub mod cursor;
#[cfg(windows)]
mod dpi;
mod effects;
mod export;
#[cfg(test)]
mod export_acceptance;
mod hardware;
mod job;
mod monitor;
#[cfg(windows)]
mod pipe;
mod pointer;
mod recovery;
mod sources;
pub use monitor::{MonitorOptions, MonitorStatus};
pub use recovery::RecoverableRecording;
#[cfg(windows)]
mod loopback;

pub use capture::{RecordingOptions, RecordingStatus, Region};
pub use export::{ExportOptions, ExportProgress};
use serde::{Deserialize, Serialize};
pub use sources::{CaptureSource, Device};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{atomic::AtomicBool, Arc},
};
pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub has_audio: bool,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub camera_path: Option<String>,
    pub microphone_path: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub ffmpeg: bool,
    pub ffprobe: bool,
    pub screen_recording: bool,
    pub system_audio: bool,
    pub microphone: bool,
    pub camera: bool,
    pub backend: String,
    pub limitations: Vec<String>,
}

pub struct MediaEngine {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub(crate) recording: Option<capture::RecordingSession>,
    pub(crate) monitor: Option<monitor::MonitorSession>,
    pub(crate) encoder: Option<String>,
    pub(crate) release_monitor_after_recording: bool,
}
impl Default for MediaEngine {
    fn default() -> Self {
        Self::new(
            std::env::var_os("DOGSC_FFMPEG").unwrap_or_else(|| "ffmpeg".into()),
            std::env::var_os("DOGSC_FFPROBE").unwrap_or_else(|| "ffprobe".into()),
        )
    }
}
impl MediaEngine {
    /// Render a PNG using exactly the same filter graph and scene data as export.
    pub fn render_project_frame(
        &self,
        project: &dogsc_core::Project,
        time: f64,
        output: &Path,
        width: u32,
        height: u32,
    ) -> Result<()> {
        self.render_project_frame_cancellable(project, time, output, width, height, Arc::new(AtomicBool::new(false)))
    }
    /// Same as `render_project_frame`; setting `cancel` stops the render (cursor
    /// and focus video generation included) when a newer request supersedes it.
    pub fn render_project_frame_cancellable(
        &self,
        project: &dogsc_core::Project,
        time: f64,
        output: &Path,
        width: u32,
        height: u32,
        cancel: Arc<AtomicBool>,
    ) -> Result<()> {
        if !time.is_finite() || time < 0.0 {
            return Err("Invalid preview time".into());
        }
        let fps = project.fps.round().clamp(1.0, 120.0) as u32;
        let time = time.min((project.output_duration() - 1.0 / fps as f64).max(0.0));
        let options = ExportOptions {
            output_path: output.to_string_lossy().into_owned(),
            width,
            height,
            fps,
            audio_only: false,
        };
        export::render(self, project, &options, cancel, |_| {}, Some(time)).map(|_| ())
    }
    /// The encoder a previous probe (recording or export) found working here, if any.
    pub fn cached_encoder(&self) -> Option<String> {
        self.encoder.clone()
    }
    /// Adopt an encoder another engine instance already verified on this machine.
    pub fn use_encoder(&mut self, encoder: String) {
        self.encoder = Some(encoder);
    }
    /// Verify the hardware encoders once (up to a few seconds) and remember the result.
    pub fn probe_encoder(&mut self) -> String {
        self.recording_encoder()
    }
    /// Encoder used by export: the verified hardware encoder, otherwise libx264.
    pub(crate) fn export_encoder(&self) -> String {
        self.encoder.clone().unwrap_or_else(|| "libx264".into())
    }
    /// A seekable H.264/AAC preview; project source media stays untouched.
    pub fn playback_proxy(&self, source: &Path, output: &Path) -> Result<()> {
        if output.exists() {
            return Err("Preview proxy destination already exists".into());
        }
        self.probe(source)?;
        prepare_parent(output)?;
        let staging = output.with_extension(format!("{}.proxy.mp4", std::process::id()));
        if staging.exists() {
            return Err("Preview proxy is already being created".into());
        }
        let result = run_checked(
            command(&self.ffmpeg)
                .args(["-hide_banner", "-loglevel", "error", "-n", "-i"])
                .arg(source)
                .args([
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0?",
                    "-vf",
                    "scale=w='min(1920,iw)':h=-2,pad=ceil(iw/2)*2:ceil(ih/2)*2",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "22",
                    // One keyframe per second keeps scrubbing the proxy snappy.
                    "-force_key_frames",
                    "expr:gte(t,n_forced*1)",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "128k",
                    "-movflags",
                    "+faststart",
                ])
                .arg(&staging),
        );
        if let Err(error) = result {
            let _ = fs::remove_file(&staging);
            return Err(error);
        }
        self.probe(&staging)?;
        if output.exists() {
            let _ = fs::remove_file(&staging);
            return Err("Preview proxy destination was created concurrently".into());
        }
        publish_file(&staging, output, false)
    }
    pub fn new(ffmpeg: impl Into<PathBuf>, ffprobe: impl Into<PathBuf>) -> Self {
        Self {
            ffmpeg: ffmpeg.into(),
            ffprobe: ffprobe.into(),
            recording: None,
            monitor: None,
            encoder: None,
            release_monitor_after_recording: false,
        }
    }
    pub fn capabilities(&self) -> Capabilities {
        let ffmpeg = command(&self.ffmpeg)
            .args(["-version"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        let ffprobe = command(&self.ffprobe)
            .args(["-version"])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        Capabilities{ffmpeg,ffprobe,screen_recording:cfg!(windows)&&ffmpeg,system_audio:cfg!(windows)&&ffmpeg,microphone:cfg!(windows)&&ffmpeg,camera:cfg!(windows)&&ffmpeg,backend:"Windows Graphics Capture + shared native MJPEG preview + hardware-preferred FFmpeg + WASAPI".into(),limitations:vec!["WGC GPU capture uses CPU readback for shared preview/encoder delivery; this is not a GPU zero-copy pipeline. HDR is not preserved.".into(),"Camera/microphone require DirectShow devices; source and device changes require pause, and recording FPS/output geometry remain fixed.".into(),"System audio captures the current default playback endpoint per segment. Minimized/protected/closed sources may not produce frames.".into()]}
    }
    pub fn list_sources(&self) -> Result<Vec<CaptureSource>> {
        sources::list_sources()
    }
    pub fn list_devices(&self) -> Result<Vec<Device>> {
        sources::list_devices(&self.ffmpeg)
    }
    pub fn read_pointer_events(
        &self,
        path: impl AsRef<Path>,
    ) -> Result<Vec<dogsc_core::PointerEvent>> {
        let sidecar = PathBuf::from(format!("{}.pointer.json", path.as_ref().display()));
        if !sidecar.exists() {
            return Ok(vec![]);
        }
        serde_json::from_slice(&fs::read(sidecar).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())
    }
    pub fn probe(&self, path: impl AsRef<Path>) -> Result<MediaInfo> {
        let path = path.as_ref();
        let output = command(&self.ffprobe)
            .args([
                "-v",
                "error",
                "-show_format",
                "-show_streams",
                "-of",
                "json",
            ])
            .arg(path)
            .output()
            .map_err(|e| format!("Cannot run ffprobe: {e}"))?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        let json: serde_json::Value =
            serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
        let streams = json["streams"].as_array().ok_or("No media streams")?;
        let video = streams.iter().find(|s| s["codec_type"] == "video");
        let audio = streams.iter().find(|s| s["codec_type"] == "audio");
        let duration = json["format"]["duration"]
            .as_str()
            .and_then(|s| s.parse().ok())
            .or_else(|| {
                video
                    .and_then(|v| v["duration"].as_str())
                    .and_then(|s| s.parse().ok())
            })
            .unwrap_or(0.0);
        let fps = video
            .and_then(|v| v["avg_frame_rate"].as_str())
            .map(parse_rate)
            .unwrap_or(30.0);
        let camera = PathBuf::from(format!("{}.camera.mp4", path.display()));
        let microphone = PathBuf::from(format!("{}.microphone.m4a", path.display()));
        Ok(MediaInfo {
            path: path.to_string_lossy().into_owned(),
            duration,
            width: video.and_then(|v| v["width"].as_u64()).unwrap_or(0) as u32,
            height: video.and_then(|v| v["height"].as_u64()).unwrap_or(0) as u32,
            fps,
            has_audio: audio.is_some(),
            video_codec: video
                .and_then(|v| v["codec_name"].as_str())
                .map(str::to_owned),
            audio_codec: audio
                .and_then(|v| v["codec_name"].as_str())
                .map(str::to_owned),
            camera_path: camera
                .exists()
                .then(|| camera.to_string_lossy().into_owned()),
            microphone_path: microphone
                .exists()
                .then(|| microphone.to_string_lossy().into_owned()),
        })
    }
    pub fn thumbnail(
        &self,
        path: impl AsRef<Path>,
        time: f64,
        output: impl AsRef<Path>,
        width: u32,
    ) -> Result<String> {
        if !time.is_finite() || time < 0.0 {
            return Err("Invalid thumbnail time".into());
        }
        let output = output.as_ref();
        prepare_parent(output)?;
        run_checked(
            command(&self.ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-ss",
                    &time.to_string(),
                    "-i",
                ])
                .arg(path.as_ref())
                .args([
                    "-frames:v",
                    "1",
                    "-vf",
                    &format!("scale={}: -2", width.clamp(32, 2048)),
                    "-update",
                    "1",
                ])
                .arg(output),
        )?;
        Ok(output.to_string_lossy().into_owned())
    }
    pub fn waveform(&self, path: impl AsRef<Path>, bins: usize) -> Result<Vec<f32>> {
        let output = command(&self.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-i"])
            .arg(path.as_ref())
            .args(["-vn", "-ac", "1", "-ar", "2000", "-f", "f32le", "pipe:1"])
            .output()
            .map_err(|e| e.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        let samples: Vec<f32> = output
            .stdout
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes(b.try_into().unwrap()).abs())
            .collect();
        let bins = bins.clamp(1, 10000);
        if samples.is_empty() {
            return Ok(vec![0.0; bins]);
        }
        Ok((0..bins)
            .map(|i| {
                let a = i * samples.len() / bins;
                let b = ((i + 1) * samples.len() / bins)
                    .max(a + 1)
                    .min(samples.len());
                samples[a..b].iter().copied().fold(0.0, f32::max).min(1.0)
            })
            .collect())
    }
    pub fn export_project(
        &self,
        project: &dogsc_core::Project,
        options: &ExportOptions,
        cancel: Arc<AtomicBool>,
        progress: impl Fn(ExportProgress),
    ) -> Result<String> {
        export::export(self, project, options, cancel, progress)
    }
}
impl MediaEngine {
    /// Rewrap streams into a standard container without re-encoding (e.g. a
    /// fragmented `.m4s` download into `.m4a`/`.mp4`).
    pub fn remux(&self, input: impl AsRef<Path>, output: impl AsRef<Path>) -> Result<()> {
        let output = output.as_ref();
        let result = command(&self.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
            .arg(input.as_ref())
            .args(["-map", "0", "-c", "copy", "-movflags", "+faststart"])
            .arg(output)
            .output()
            .map_err(|e| format!("Cannot run ffmpeg: {e}"))?;
        if !result.status.success() {
            let _ = std::fs::remove_file(output);
            return Err(String::from_utf8_lossy(&result.stderr).trim().to_owned());
        }
        Ok(())
    }
}
pub(crate) fn command(program: &Path) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    c.stdin(Stdio::null());
    c
}
pub(crate) fn prepare_parent(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    Ok(())
}
pub(crate) fn run_checked(command: &mut Command) -> Result<()> {
    let out = command.output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&out.stderr)
            .chars()
            .rev()
            .take(6000)
            .collect::<String>()
            .chars()
            .rev()
            .collect())
    }
}
/// Stage files next to their destination before publishing, so replacement is atomic.
pub(crate) fn publish_file(staged: &Path, target: &Path, replace: bool) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
        }
        let a = staged
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let b = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        if unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 8 | u32::from(replace)) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        if !replace && target.exists() {
            return Err("Destination already exists".into());
        }
        fs::rename(staged, target).map_err(|e| e.to_string())
    }
}
fn parse_rate(value: &str) -> f64 {
    let mut p = value.split('/');
    let n = p.next().and_then(|v| v.parse::<f64>().ok()).unwrap_or(30.0);
    let d = p.next().and_then(|v| v.parse::<f64>().ok()).unwrap_or(1.0);
    if d > 0.0 && n > 0.0 {
        n / d
    } else {
        30.0
    }
}
