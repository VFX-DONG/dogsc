use crate::{command, prepare_parent, run_checked, MediaEngine, MediaInfo, Result};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Stdio},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
/// One additional display of a screen-group recording: its own capture,
/// encoder process and per-part files. The main display keeps the shared
/// monitor capture, audio and pointer.
pub(crate) struct ScreenTrack {
    id: String,
    name: String,
    desktop: (i32, i32, u32, u32),
    /// Encoded size, fixed at the first part.
    size: (u32, u32),
    /// Shared with the live monitor when it shows this display.
    capture: Option<std::sync::Arc<crate::monitor::DisplayCapture>>,
    parts: Vec<PathBuf>,
    child: Option<Child>,
    job: Option<crate::job::ProcessJob>,
    input: Option<FrameInput>,
    feeder: Option<FrameFeeder>,
    log: PathBuf,
}
impl Drop for ScreenTrack {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
fn stop_screens(screens: &mut [ScreenTrack]) {
    for track in screens {
        if let Some(feeder) = &track.feeder {
            feeder.stop.store(true, std::sync::atomic::Ordering::Release);
        }
        if let Some(mut child) = track.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        track.feeder.take();
        track.input.take();
        track.job.take();
    }
}
/// Close each display's frame input (EOF) and wait for its encoder to finish the part.
fn finish_screens(screens: &mut [ScreenTrack]) -> Result<()> {
    let mut failure = None;
    for track in screens.iter_mut() {
        let failed = track.feeder.as_ref().map(|f| f.failure.clone());
        track.feeder.take();
        track.input.take();
        if let Some(error) = failed.and_then(|f| f.lock().unwrap().take()) {
            failure.get_or_insert(format!("{} capture failed: {error}", track.name));
        }
    }
    let deadline = Instant::now() + Duration::from_secs(15);
    for track in screens.iter_mut() {
        let Some(mut child) = track.child.take() else { continue };
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(30)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
            }
        };
        track.job.take();
        if !status.is_some_and(|s| s.success()) && failure.is_none() {
            failure = Some(format!(
                "{} capture failed: {}",
                track.name,
                fs::read_to_string(&track.log).unwrap_or_default()
            ));
        }
    }
    failure.map_or(Ok(()), Err)
}
impl MediaEngine {
    /// Resolve the extra displays of a screen-group recording.
    fn screen_tracks(&mut self, options: &RecordingOptions) -> Result<Vec<ScreenTrack>> {
        if options.screens.is_empty() {
            return Ok(vec![]);
        }
        if options.source_kind != "display" {
            return Err("Only whole displays can be recorded together".into());
        }
        if options.screens.len() > 3 {
            return Err("Up to four displays can be recorded together".into());
        }
        let sources = self.list_sources()?;
        options
            .screens
            .iter()
            .map(|id| {
                let source = sources
                    .iter()
                    .find(|s| &s.id == id && s.kind == "display")
                    .ok_or_else(|| format!("Display {id} is no longer available"))?;
                Ok(ScreenTrack {
                    id: source.id.clone(),
                    name: source.name.clone(),
                    desktop: (source.x, source.y, source.width, source.height),
                    size: (0, 0),
                    capture: None,
                    parts: vec![],
                    child: None,
                    job: None,
                    input: None,
                    feeder: None,
                    log: PathBuf::new(),
                })
            })
            .collect()
    }
    /// Start each extra display's capture (if needed) and encoder for the next part.
    /// Their feeders start after the main one, following its frame clock.
    fn start_screen_parts(&mut self, s: &mut RecordingSession) -> Result<()> {
        let part = s.parts.len();
        for k in 0..s.screens.len() {
            // The monitor (started for this part) already captures the display.
            let id = s.screens[k].id.clone();
            let shared = self
                .monitor
                .as_ref()
                .and_then(|m| m.screens.iter().find(|v| v.id == id))
                .map(|v| v.capture.clone())
                .filter(|c| c.error().is_none());
            let needs_capture = s.screens[k].capture.as_ref().is_none_or(|c| c.error().is_some());
            if let Some(capture) = shared {
                s.screens[k].capture = Some(capture);
            } else if needs_capture {
                s.screens[k].capture = None;
                s.screens[k].capture = Some(std::sync::Arc::new(self.start_display_capture(&id, s.options.fps)?));
            }
            let track = &mut s.screens[k];
            let capture = track.capture.as_ref().unwrap();
            if track.size == (0, 0) {
                track.size = (capture.width & !1, capture.height & !1);
            }
            let output = s.dir.join(format!("display{}-{part}.mp4", k + 2));
            track.log = s.dir.join(format!("display{}-{part}.log", k + 2));
            #[allow(unused_variables)]
            let log = File::create(&track.log).map_err(|e| e.to_string())?;
            // Encoded on the GPU like the main display.
            #[cfg(windows)]
            {
                let sink = gpu_sink(self, &output, s.options.fps, (capture.width, capture.height), track.size)?;
                let track = &mut s.screens[k];
                track.input = Some(FrameInput::Gpu(sink));
                track.parts.push(output);
                continue;
            }
            #[allow(unreachable_code)]
            let (input, url) = FrameInput::open()?;
            let mut cmd = command(&self.ffmpeg);
            // Frame-count timestamps: frame N is slot N of the shared clock, so the
            // displays stay aligned without wall-clock jitter.
            cmd.args(["-hide_banner", "-loglevel", "warning", "-y", "-thread_queue_size", "8"])
                .args(["-probesize", "32", "-analyzeduration", "0", "-fpsprobesize", "0"])
                .args(["-f", "rawvideo", "-pixel_format", "bgra", "-video_size"])
                .arg(format!("{}x{}", capture.width, capture.height))
                .args(["-framerate", &s.options.fps.to_string(), "-i", &url])
                .args(["-map", "0:v", "-vf", &recording_filter(s.options.fps, (capture.width, capture.height), track.size), "-an"]);
            crate::hardware::encoder_args(&mut cmd, &self.recording_encoder());
            cmd.args([
                "-r", &s.options.fps.to_string(), "-g", &s.options.fps.to_string(),
                "-movflags", "+frag_keyframe+empty_moov", "-frag_duration", "1000000", "-flush_packets", "1",
            ])
            .arg(&output);
            cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::from(log));
            let child = cmd.spawn().map_err(|e| format!("Cannot start display capture: {e}"))?;
            let job = crate::job::ProcessJob::attach(&child).ok();
            let track = &mut s.screens[k];
            track.child = Some(child);
            track.job = job;
            track.input = Some(input);
            track.parts.push(output);
        }
        Ok(())
    }
    /// Pointer mapping for a screen group, and its composed layout (fixed at the first part).
    fn group_pointer_tiles(
        &self,
        s: &mut RecordingSession,
        main: &crate::CaptureSource,
        main_size: (u32, u32),
    ) -> Vec<crate::pointer::PointerTile> {
        if s.screens.is_empty() {
            return vec![];
        }
        if s.group.is_none() {
            let mut captured = vec![dogsc_core::CapturedScreen {
                name: main.name.clone(),
                source_path: String::new(),
                desktop: (main.x, main.y, main.width, main.height),
                width: main_size.0 & !1,
                height: main_size.1 & !1,
            }];
            captured.extend(s.screens.iter().map(|t| dogsc_core::CapturedScreen {
                name: t.name.clone(),
                source_path: String::new(),
                desktop: t.desktop,
                width: t.size.0,
                height: t.size.1,
            }));
            s.group = Some(dogsc_core::layout_screens(&captured, 0.0));
        }
        let (tiles, width, height) = s.group.as_ref().unwrap();
        let desktops: Vec<_> = std::iter::once((main.x, main.y, main.width, main.height))
            .chain(s.screens.iter().map(|t| t.desktop))
            .collect();
        tiles
            .iter()
            .zip(desktops)
            .map(|(t, desktop)| crate::pointer::PointerTile {
                desktop,
                target: (t.x / *width as f64, t.y / *height as f64, t.w / *width as f64, t.h / *height as f64),
            })
            .collect()
    }
}
/// Kill device capture processes (startup failure or a stuck stop).
fn stop_devices(devices: &mut Vec<(Child, Option<crate::job::ProcessJob>)>) {
    for (mut device, _) in devices.drain(..) {
        let _ = device.kill();
        let _ = device.wait();
    }
}
/// Wait for device processes to finalize their files after "q"; kill stragglers.
fn wait_devices(devices: &mut Vec<(Child, Option<crate::job::ProcessJob>)>, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    for (device, _) in devices.iter_mut() {
        while device.try_wait().ok().flatten().is_none() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
    }
    stop_devices(devices);
}
/// Last `lines` lines of an ffmpeg log. Progress lines end in a carriage
/// return, so those count as separate lines too.
fn log_tail(log: &str, lines: usize) -> Vec<String> {
    let all: Vec<&str> = log.split(['\r', '\n']).map(str::trim).filter(|l| !l.is_empty()).collect();
    all[all.len().saturating_sub(lines)..].iter().map(|l| l.to_string()).collect()
}
/// Video filter for a recording part. When the part already has the output
/// size (the usual case) only an even-size crop is applied, which costs nothing;
/// scaling and padding 4K frames on the CPU is reserved for parts whose source
/// size changed after a pause.
fn recording_filter(fps: u32, source: (u32, u32), output: (u32, u32)) -> String {
    if (source.0 & !1, source.1 & !1) == output {
        format!("setpts=PTS-STARTPTS,fps={fps},crop={}:{}:0:0", output.0, output.1)
    } else {
        format!(
            "setpts=PTS-STARTPTS,fps={fps},scale={w}:{h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1",
            w = output.0,
            h = output.1
        )
    }
}
const RAW_CLOCK_OPTIONS: &[&str] = &[
    "-probesize",
    "32",
    "-analyzeduration",
    "0",
    "-fpsprobesize",
    "0",
    "-use_wallclock_as_timestamps",
    "1",
];
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Region {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingOptions {
    pub source_id: String,
    pub source_kind: String,
    pub output_path: String,
    #[serde(default = "default_fps")]
    pub fps: u32,
    #[serde(default)]
    pub system_audio: bool,
    #[serde(default)]
    pub microphone: Option<String>,
    #[serde(default)]
    pub camera: Option<String>,
    #[serde(default)]
    pub region: Option<Region>,
    /// Additional displays recorded together with `source_id` (screen group).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screens: Vec<String>,
    /// None detects standard window corners; zero keeps square corners.
    #[serde(default)]
    pub window_corner_radius: Option<f64>,
}
fn default_fps() -> u32 {
    30
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub state: String,
    pub output_path: String,
    pub elapsed: f64,
}
pub(crate) struct RecordingSession {
    options: RecordingOptions,
    pub(crate) dir: PathBuf,
    parts: Vec<PathBuf>,
    camera_parts: Vec<PathBuf>,
    microphone_parts: Vec<PathBuf>,
    child: Option<Child>,
    job: Option<crate::job::ProcessJob>,
    /// Microphone/camera ffmpeg processes. They run separately from the video
    /// encoder: inside one ffmpeg, live device inputs throttled the 4K frame
    /// input (frames waited ~300 ms each, recordings played at 3-4 fps).
    devices: Vec<(Child, Option<crate::job::ProcessJob>)>,
    log: PathBuf,
    started: Instant,
    elapsed: f64,
    source_elapsed: f64,
    output_size: (u32, u32),
    source_size: (u32, u32),
    durations: Vec<f64>,
    camera_ranges: Vec<serde_json::Value>,
    audio_started: Instant,
    /// Fragments whose system audio is muxed at stop: (part index, audio trim).
    /// Pausing only closes the fragment, so pause/resume stay fast.
    pending_mix: Vec<(usize, f64)>,
    /// Per-part capture/encode measurements, written as a report at stop.
    diagnostics: Vec<serde_json::Value>,
    /// Additional displays of a screen-group recording.
    screens: Vec<ScreenTrack>,
    /// Composed layout of a screen group (tiles, width, height), fixed at the first part.
    group: Option<(Vec<dogsc_core::ScreenTile>, u32, u32)>,
    feeder: Option<FrameFeeder>,
    pointer: Option<crate::pointer::PointerRecorder>,
    events: Vec<dogsc_core::PointerEvent>,
    #[cfg(windows)]
    loopback: Option<crate::loopback::Loopback>,
}
impl Drop for RecordingSession {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        for (mut device, _) in self.devices.drain(..) {
            let _ = device.kill();
            let _ = device.wait();
        }
    }
}
impl MediaEngine {
    pub fn start_recording(&mut self, options: RecordingOptions) -> Result<RecordingStatus> {
        if self.recording.is_some() {
            return Err("A recording is already active".into());
        }
        if !(1..=120).contains(&options.fps) {
            return Err("FPS must be between 1 and 120".into());
        }
        if Path::new(&options.output_path).exists() {
            return Err("Recording output already exists. Choose a new filename.".into());
        }
        prepare_parent(Path::new(&options.output_path))?;
        let screens = self.screen_tracks(&options)?;
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("dogsc-recording-{}-{nonce}", std::process::id()));
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let mut session = RecordingSession {
            options,
            dir,
            parts: vec![],
            camera_parts: vec![],
            microphone_parts: vec![],
            child: None,
            job: None,
            devices: vec![],
            log: PathBuf::new(),
            started: Instant::now(),
            elapsed: 0.0,
            source_elapsed: 0.0,
            output_size: (0, 0),
            source_size: (0, 0),
            durations: vec![],
            camera_ranges: vec![],
            audio_started: Instant::now(),
            pending_mix: vec![],
            diagnostics: vec![],
            screens: vec![],
            group: None,
            feeder: None,
            pointer: None,
            events: vec![],
            #[cfg(windows)]
            loopback: None,
        };
        session.screens = screens;
        fs::write(
            session.dir.join("options.json"),
            serde_json::to_vec_pretty(&session.options).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        self.start_part(&mut session)?;
        let status = session.status();
        self.recording = Some(session);
        Ok(status)
    }
    pub fn pause_recording(&mut self) -> Result<RecordingStatus> {
        let mut s = self.recording.take().ok_or("No recording active")?;
        let result = self.finish_part(&mut s).map(|_| s.status());
        self.recording = Some(s);
        result
    }
    pub fn resume_recording(&mut self) -> Result<RecordingStatus> {
        let mut s = self.recording.take().ok_or("No recording active")?;
        let result = if s.active() {
            Err("Recording is not paused".into())
        } else {
            self.start_part(&mut s).map(|_| s.status())
        };
        self.recording = Some(s);
        result
    }
    pub fn update_recording_options(
        &mut self,
        options: RecordingOptions,
    ) -> Result<RecordingStatus> {
        let session = self.recording.as_ref().ok_or("No recording active")?;
        if session.active() {
            return Err("Pause before changing sources or devices".into());
        }
        if session.options.screens != options.screens {
            return Err("The displays of a multi-screen recording cannot change while it records".into());
        }
        if session.options.fps != options.fps || session.options.output_path != options.output_path
        {
            return Err("FPS and output path cannot change during a recording".into());
        }
        let old_monitor = self.monitor.as_ref().map(|m| m.options.clone());
        let target = session.dir.join("options.json");
        let temporary = session.dir.join("options.next.json");
        fs::write(
            &temporary,
            serde_json::to_vec_pretty(&options).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        if let Err(error) = self.start_monitor((&options).into()) {
            let _ = fs::remove_file(temporary);
            return Err(error);
        }
        if let Err(error) = crate::publish_file(&temporary, &target, true) {
            if let Some(old) = old_monitor {
                let _ = self.start_monitor(old);
            }
            return Err(error);
        }
        let session = self.recording.as_mut().unwrap();
        session.options = options;
        Ok(session.status())
    }
    pub fn recording_status(&self) -> Option<RecordingStatus> {
        self.recording.as_ref().map(RecordingSession::status)
    }
    pub fn stop_recording(&mut self) -> Result<MediaInfo> {
        let mut session = self.recording.take().ok_or("No recording active")?;
        let result = self
            .finish_part(&mut session)
            .and_then(|_| self.finish_pending(&mut session))
            .and_then(|_| self.finalize_recording(&session));
        match result {
            Ok(info) => {
                self.write_diagnostics(&session);
                if std::env::var_os("DOGSC_KEEP_CAPTURE_OUTPUT").is_some() {
                    eprintln!("Capture fragments retained: {}", session.dir.display());
                } else {
                    let _ = fs::remove_dir_all(&session.dir);
                }
                if self.release_monitor_after_recording
                    || self
                        .monitor_status()
                        .is_some_and(|m| m.preview_clients == 0)
                {
                    self.monitor.take();
                }
                self.release_monitor_after_recording = false;
                Ok(info)
            }
            Err(error) => {
                self.recording = Some(session);
                Err(error)
            }
        }
    }
    fn collect_part_diagnostics(&self, s: &mut RecordingSession) {
        let seconds = s.started.elapsed().as_secs_f64().max(0.001);
        let feed = s.feeder.as_ref().map(|f| *f.stats.lock().unwrap()).unwrap_or_default();
        let (capture, encoder, preview_clients) = match &self.monitor {
            Some(m) => {
                let status = m.status();
                (m.latest.lock().unwrap().stats, status.encoder, status.preview_clients)
            }
            None => (Default::default(), String::new(), 0),
        };
        let avg = |total: f64, n: u64| if n == 0 { 0.0 } else { (total / n as f64 * 10.0).round() / 10.0 };
        s.diagnostics.push(serde_json::json!({
            "part": s.parts.len(),
            "seconds": (seconds * 100.0).round() / 100.0,
            "encoder": encoder,
            "encoderRejected": self.encoder_notes,
            "sourceSize": [s.source_size.0, s.source_size.1],
            "outputSize": [s.output_size.0, s.output_size.1],
            "previewClients": preview_clients,
            "capture": {
                "framesPerSecond": (capture.frames as f64 / seconds * 10.0).round() / 10.0,
                "handlerMsAvg": avg(capture.handler_ms_total, capture.frames),
                "handlerMsMax": (capture.handler_ms_max * 10.0).round() / 10.0,
            },
            "encoderFeed": {
                "frames": feed.frames,
                "repeated": feed.stale,
                "late": feed.late,
                "writeMsAvg": avg(feed.write_ms_total, feed.frames),
                "writeMsMax": (feed.write_ms_max * 10.0).round() / 10.0,
            },
        }));
    }
    /// Write the recording's diagnostics to %TEMP%/DogSC-diagnostics so a
    /// stutter report can be checked against real numbers.
    fn write_diagnostics(&self, s: &RecordingSession) {
        let dir = std::env::temp_dir().join("DogSC-diagnostics");
        if fs::create_dir_all(&dir).is_err() {
            return;
        }
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let report = serde_json::json!({
            "createdUnix": stamp,
            "source": { "id": s.options.source_id, "kind": s.options.source_kind, "region": s.options.region },
            "systemAudio": s.options.system_audio,
            "microphone": s.options.microphone,
            "camera": s.options.camera,
            "fps": s.options.fps,
            // Identifies the capture pipeline that produced this report.
            "pipeline": if cfg!(windows) { "named-pipe, separate device processes" } else { "tcp" },
            "cpuThreads": thread::available_parallelism().map_or(0, |n| n.get()),
            "displays": crate::sources::display_modes(),
            "parts": s.diagnostics,
        });
        if let Ok(json) = serde_json::to_vec_pretty(&report) {
            let _ = fs::write(dir.join(format!("recording-{stamp}.json")), json);
        }
    }
    /// Abandon the recording: stop capture without finalizing or processing
    /// anything and delete every fragment. The output file is never written.
    pub fn discard_recording(&mut self) -> Result<()> {
        let mut s = self.recording.take().ok_or("No recording active")?;
        if let Some(feeder) = &s.feeder {
            feeder.stop.store(true, std::sync::atomic::Ordering::Release);
        }
        if let Some(mut child) = s.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        stop_devices(&mut s.devices);
        stop_screens(&mut s.screens);
        s.feeder.take();
        s.job.take();
        s.pointer.take();
        #[cfg(windows)]
        if let Some(loopback) = s.loopback.take() {
            let _ = loopback.stop();
        }
        self.lock_window_view(false);
        let dir = s.dir.clone();
        drop(s);
        let _ = fs::remove_dir_all(&dir);
        if self.release_monitor_after_recording
            || self.monitor_status().is_some_and(|m| m.preview_clients == 0)
        {
            self.monitor.take();
        }
        self.release_monitor_after_recording = false;
        Ok(())
    }
    fn finalize_recording(&self, s: &RecordingSession) -> Result<MediaInfo> {
        if s.parts.is_empty() {
            return Err("Recording contains no frames".into());
        }
        if s.parts.len() != s.durations.len() {
            return Err(format!(
                "An interrupted fragment needs recovery: {}",
                s.dir.display()
            ));
        }
        let target = PathBuf::from(&s.options.output_path);
        let pointer = PathBuf::from(format!("{}.pointer.json", target.display()));
        let tracks = PathBuf::from(format!("{}.tracks.json", target.display()));
        let camera = PathBuf::from(format!("{}.camera.mp4", target.display()));
        let microphone = PathBuf::from(format!("{}.microphone.m4a", target.display()));
        let camera_active = s.camera_parts.iter().any(|p| !p.as_os_str().is_empty());
        let microphone_active = s.microphone_parts.iter().any(|p| !p.as_os_str().is_empty());
        let mut targets = vec![target.clone(), pointer.clone(), tracks.clone()];
        if camera_active {
            targets.push(camera.clone());
        }
        if microphone_active {
            targets.push(microphone.clone());
        }
        if let Some(existing) = targets.iter().find(|p| p.exists()) {
            return Err(format!(
                "Recording destination already exists: {}",
                existing.display()
            ));
        }
        let nonce = dogsc_core::new_id();
        let staging = |path: &Path| {
            path.with_file_name(format!(
                ".{nonce}-{}",
                path.file_name().unwrap().to_string_lossy()
            ))
        };
        let mut staged = Vec::<(PathBuf, PathBuf)>::new();
        let mut published = Vec::<PathBuf>::new();
        let result = (|| {
            let screen_stage = staging(&target);
            staged.push((screen_stage.clone(), target.clone()));
            concat_tracks(
                &self.ffmpeg,
                &s.dir,
                &s.parts,
                &screen_stage,
                "screen",
                &s.durations,
                s.options.fps,
            )?;
            let mut info = self.probe(&screen_stage)?;
            let mut display_paths = Vec::new();
            for (k, track) in s.screens.iter().enumerate() {
                let destination = PathBuf::from(format!("{}.display{}.mp4", target.display(), k + 2));
                if destination.exists() {
                    return Err(format!("Recording destination already exists: {}", destination.display()));
                }
                let path = staging(&destination);
                staged.push((path.clone(), destination.clone()));
                concat_tracks(&self.ffmpeg, &s.dir, &track.parts, &path, &format!("display{}", k + 2), &s.durations, s.options.fps)?;
                display_paths.push(destination);
            }
            if camera_active {
                let path = staging(&camera);
                staged.push((path.clone(), camera.clone()));
                concat_tracks(
                    &self.ffmpeg,
                    &s.dir,
                    &s.camera_parts,
                    &path,
                    "camera",
                    &s.durations,
                    s.options.fps,
                )?;
            }
            if microphone_active {
                let path = staging(&microphone);
                staged.push((path.clone(), microphone.clone()));
                concat_tracks(
                    &self.ffmpeg,
                    &s.dir,
                    &s.microphone_parts,
                    &path,
                    "microphone",
                    &s.durations,
                    s.options.fps,
                )?;
            }
            let path = staging(&pointer);
            staged.push((path.clone(), pointer.clone()));
            fs::write(
                path,
                serde_json::to_vec(&s.events).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            let path = staging(&tracks);
            staged.push((path.clone(), tracks.clone()));
            fs::write(
                path,
                serde_json::to_vec_pretty(
                    &serde_json::json!({"version":1,"cameraActiveRanges":s.camera_ranges,"captureCornerRadius":s.options.window_corner_radius}),
                )
                .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            // Publish the screen last: its presence means all companion files are ready.
            for (source, destination) in staged.iter().skip(1).chain(staged.iter().take(1)) {
                crate::publish_file(source, destination, false)?;
                published.push(destination.clone());
            }
            info.path = target.to_string_lossy().into_owned();
            info.camera_path = camera_active.then(|| camera.to_string_lossy().into_owned());
            info.microphone_path =
                microphone_active.then(|| microphone.to_string_lossy().into_owned());
            if let Some((tiles, width, height)) = &s.group {
                let mut tiles = tiles.clone();
                for (tile, path) in tiles.iter_mut().skip(1).zip(&display_paths) {
                    tile.source_path = path.to_string_lossy().into_owned();
                }
                tiles[0].source_path.clear();
                info.screens = tiles;
                info.width = *width;
                info.height = *height;
            }
            Ok(info)
        })();
        if result.is_err() {
            for path in published {
                let _ = fs::remove_file(path);
            }
        }
        for (path, _) in staged {
            let _ = fs::remove_file(path);
        }
        result
    }

    fn start_part(&mut self, s: &mut RecordingSession) -> Result<()> {
        let monitor = self.start_monitor((&s.options).into())?;
        self.lock_window_view(true);
        if let Some(m) = &self.monitor {
            m.latest.lock().unwrap().stats = Default::default();
        }
        s.source_size = (monitor.width, monitor.height);
        if s.output_size == (0, 0) {
            s.output_size = (monitor.width & !1, monitor.height & !1);
        }
        let sources = self.list_sources()?;
        let source = sources
            .iter()
            .find(|v| v.id == s.options.source_id)
            .ok_or("Selected capture source is no longer available")?;
        let output = s.dir.join(format!("part-{}.mp4", s.parts.len()));
        s.log = s.dir.join(format!("part-{}.log", s.parts.len()));
        let log = File::create(&s.log).map_err(|e| e.to_string())?;
        // Pictures stay in video memory: captured, converted and encoded on the GPU.
        #[cfg(windows)]
        let gpu_input = Some(FrameInput::Gpu(gpu_sink(self, &output, s.options.fps, s.source_size, s.output_size)?));
        #[cfg(not(windows))]
        let gpu_input: Option<FrameInput> = None;
        let (frame_input, input_url) = match gpu_input {
            Some(input) => (input, String::new()),
            None => FrameInput::open()?,
        };
        let gpu = input_url.is_empty();
        let mut cmd = command(&self.ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "warning",
            // Periodic frame/fps/speed lines in the part log feed the diagnostics report.
            "-stats",
            "-stats_period",
            "2",
            "-y",
            "-thread_queue_size",
            "8",
        ]);
        cmd.args(RAW_CLOCK_OPTIONS);
        cmd.args([
            "-f",
            "rawvideo",
            "-pixel_format",
            "bgra",
            "-video_size",
            &format!("{}x{}", monitor.width, monitor.height),
            "-framerate",
            &s.options.fps.to_string(),
            "-i",
            &input_url,
        ]);
        cmd.args(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]);
        // Colour conversion of 4K frames is the heaviest CPU step; spread it.
        let filter_threads = thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
        cmd.args(["-filter_threads", &filter_threads.to_string()]);
        cmd.args(["-map","0:v","-vf",&recording_filter(s.options.fps, s.source_size, s.output_size),"-map","1:a","-c:a","aac","-ar","48000","-ac","2","-shortest"]);
        crate::hardware::encoder_args(&mut cmd, &monitor.encoder);
        cmd.args([
            "-r",
            &s.options.fps.to_string(),
            "-g",
            &s.options.fps.to_string(),
            "-movflags",
            "+frag_keyframe+empty_moov",
            "-frag_duration",
            "1000000",
            "-flush_packets",
            "1",
        ])
        .arg(&output);
        let device_log = |kind: &str| File::create(s.dir.join(format!("{kind}-{}.log", s.parts.len())));
        let mut device_commands = Vec::new();
        let camera_output = match s.options.camera.as_ref().filter(|v| !v.is_empty()) {
            Some(name) => {
                let camera_output = s.dir.join(format!("camera-{}.mp4", s.parts.len()));
                let mut device = command(&self.ffmpeg);
                device
                    .args(["-hide_banner", "-loglevel", "warning", "-y", "-thread_queue_size", "512", "-f", "dshow", "-i"])
                    .arg(format!("video={name}"))
                    .args([
                        "-an",
                        "-c:v",
                        "libx264",
                        "-preset",
                        "ultrafast",
                        "-crf",
                        "20",
                        "-pix_fmt",
                        "yuv420p",
                        "-vf",
                        "scale=640:480:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:480:(ow-iw)/2:(oh-ih)/2,setsar=1",
                        "-r",
                        &s.options.fps.to_string(),
                        "-g",
                        &(s.options.fps * 2).to_string(),
                        "-movflags",
                        "+frag_keyframe+empty_moov",
                        "-frag_duration",
                        "1000000",
                        "-flush_packets",
                        "1",
                    ])
                    .arg(&camera_output);
                device_commands.push((device, device_log("camera").map_err(|e| e.to_string())?));
                Some(camera_output)
            }
            None => None,
        };
        let microphone_output = match s.options.microphone.as_ref().filter(|v| !v.is_empty()) {
            Some(name) => {
                let microphone_output = s.dir.join(format!("microphone-{}.m4a", s.parts.len()));
                let mut device = command(&self.ffmpeg);
                device
                    .args(["-hide_banner", "-loglevel", "warning", "-y", "-thread_queue_size", "512", "-f", "dshow", "-i"])
                    .arg(format!("audio={name}"))
                    .args([
                        "-vn",
                        "-c:a",
                        "aac",
                        "-af",
                        "aresample=48000:async=1:first_pts=0",
                        "-ac",
                        "2",
                        "-movflags",
                        "+frag_keyframe+empty_moov",
                        "-frag_duration",
                        "1000000",
                        "-flush_packets",
                        "1",
                    ])
                    .arg(&microphone_output);
                device_commands.push((device, device_log("microphone").map_err(|e| e.to_string())?));
                Some(microphone_output)
            }
            None => None,
        };
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::from(log));
        s.audio_started = Instant::now();
        #[cfg(windows)]
        if s.options.system_audio {
            s.loopback = Some(crate::loopback::Loopback::start(
                &s.dir.join(format!("system-{}.wav", s.parts.len())),
            )?);
        }
        for (mut device, log) in device_commands {
            device.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::from(log));
            match device.spawn() {
                Ok(mut child) => {
                    let job = crate::job::ProcessJob::attach(&child).ok();
                    if job.is_none() {
                        let _ = child.kill();
                        let _ = child.wait();
                        stop_devices(&mut s.devices);
                        return Err("Cannot isolate the device capture process".into());
                    }
                    s.devices.push((child, job));
                }
                Err(e) => {
                    stop_devices(&mut s.devices);
                    #[cfg(windows)]
                    {
                        s.loopback.take();
                    }
                    return Err(format!("Cannot start device capture: {e}"));
                }
            }
        }
        let clock = std::sync::Arc::new(std::sync::OnceLock::new());
        if let Err(error) = self.start_screen_parts(s) {
            stop_devices(&mut s.devices);
            #[cfg(windows)]
            {
                s.loopback.take();
            }
            return Err(error);
        }
        let mut child = if gpu {
            None
        } else {
            match cmd.spawn() {
                Ok(c) => Some(c),
                Err(e) => {
                    stop_screens(&mut s.screens);
                    stop_devices(&mut s.devices);
                    #[cfg(windows)]
                    {
                        s.loopback.take();
                    }
                    return Err(format!("Cannot start FFmpeg: {e}"));
                }
            }
        };
        if let Some(process) = &mut child {
            s.job = match crate::job::ProcessJob::attach(process) {
                Ok(job) => Some(job),
                Err(e) => {
                    let _ = process.kill();
                    let _ = process.wait();
                    stop_screens(&mut s.screens);
                    stop_devices(&mut s.devices);
                    return Err(format!("Cannot isolate capture process: {e}"));
                }
            };
        }
        s.started = Instant::now();
        s.feeder = Some(FrameFeeder::start(
            frame_input,
            self.monitor
                .as_ref()
                .ok_or("Missing shared capture")?
                .latest
                .clone(),
            s.options.fps,
            (monitor.width, monitor.height),
            if s.screens.is_empty() { FeedClock::Own } else { FeedClock::Lead(clock.clone()) },
        ));
        for track in &mut s.screens {
            if let (Some(input), Some(capture)) = (track.input.take(), track.capture.as_ref()) {
                track.feeder = Some(FrameFeeder::start(
                    input,
                    capture.latest.clone(),
                    s.options.fps,
                    (capture.width, capture.height),
                    FeedClock::Follow(clock.clone()),
                ));
            }
        }
        let pointer_tiles = self.group_pointer_tiles(s, source, (monitor.width, monitor.height));
        let bounds = s
            .options
            .region
            .as_ref()
            .map(|r| (r.x, r.y, r.width, r.height))
            .unwrap_or((source.x, source.y, source.width, source.height));
        s.pointer = Some(crate::pointer::PointerRecorder::start(
            bounds.0,
            bounds.1,
            bounds.2,
            bounds.3,
            s.dir.join(format!("pointer-{}.jsonl", s.parts.len())),
            source
                .id
                .strip_prefix("window:")
                .and_then(|s| s.parse().ok()),
            pointer_tiles,
        ));
        thread::sleep(Duration::from_millis(120));
        if let Some(status) = match &mut child {
            Some(process) => process.try_wait().map_err(|e| e.to_string())?,
            None => None,
        } {
            s.pointer.take();
            stop_screens(&mut s.screens);
            #[cfg(windows)]
            {
                s.loopback.take();
            }
            return Err(format!(
                "Capture exited ({status}): {}",
                fs::read_to_string(&s.log).unwrap_or_default()
            ));
        }
        s.child = child;
        s.parts.push(output);
        if let Some(camera_output) = camera_output {
            s.camera_parts.push(camera_output);
        } else {
            s.camera_parts.push(PathBuf::new());
        }
        if let Some(microphone_output) = microphone_output {
            s.microphone_parts.push(microphone_output);
        } else {
            s.microphone_parts.push(PathBuf::new());
        }
        s.save_manifest()?;
        Ok(())
    }
    fn finish_part(&self, s: &mut RecordingSession) -> Result<()> {
        if !s.active() {
            return Ok(());
        }
        let child = s.child.take();
        if let Some(feeder) = &s.feeder {
            feeder
                .stop
                .store(true, std::sync::atomic::Ordering::Release);
        }
        for track in &s.screens {
            if let Some(feeder) = &track.feeder {
                feeder.stop.store(true, std::sync::atomic::Ordering::Release);
            }
        }
        self.collect_part_diagnostics(s);
        // EOF drains the video queue before stopping (sending q drops queued
        // 4K frames); the GPU encoder finishes its file as the feeder stops.
        let failure = s.feeder.as_ref().map(|f| f.failure.clone());
        s.feeder.take();
        let encoding_failed = failure.and_then(|f| f.lock().unwrap().take());
        self.lock_window_view(false);
        // Devices stop with "q" (their live inputs never end on their own);
        // the video encoder finishes by itself once the frame input closes.
        for (device, _) in &mut s.devices {
            if let Some(input) = device.stdin.as_mut() {
                let _ = input.write_all(b"q\n");
            }
        }
        let deadline = Instant::now() + Duration::from_secs(15);
        let succeeded = match child {
            Some(mut child) => loop {
                if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                    break status.success();
                }
                if Instant::now() > deadline {
                    stop_devices(&mut s.devices);
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "Capture did not finalize; recoverable files: {}",
                        s.dir.display()
                    ));
                }
                thread::sleep(Duration::from_millis(50));
            },
            None => encoding_failed.is_none(),
        };
        s.elapsed += s.started.elapsed().as_secs_f64();
        s.feeder.take();
        s.job.take();
        wait_devices(&mut s.devices, Duration::from_secs(5));
        finish_screens(&mut s.screens)?;
        #[cfg(windows)]
        if let Some(loopback) = s.loopback.take() {
            loopback.stop()?;
        }
        // Attach the encoder's own speed lines and warnings to this part's diagnostics.
        if let (Some(last), Ok(log)) = (s.diagnostics.last_mut(), fs::read_to_string(&s.log)) {
            last["ffmpegLog"] = serde_json::json!(log_tail(&log, 30));
        }
        if !succeeded {
            return Err(format!(
                "Capture failed: {}",
                encoding_failed.unwrap_or_else(|| fs::read_to_string(&s.log).unwrap_or_default())
            ));
        }
        let duration = packet_duration(
            &self.ffprobe,
            s.parts.last().ok_or("Missing capture part")?,
            s.options.fps,
        )?;
        if !s.camera_parts.last().unwrap().as_os_str().is_empty() {
            s.camera_ranges.push(
                serde_json::json!({"start":s.source_elapsed,"end":s.source_elapsed+duration}),
            );
        }
        s.durations.push(duration);
        if let Some(pointer) = s.pointer.take() {
            let offset = s.source_elapsed;
            s.events.extend(
                pointer
                    .finish()
                    .into_iter()
                    .filter(|e| e.time <= duration)
                    .map(|mut e| {
                        e.time += offset;
                        let scale = (f64::from(s.output_size.0) / f64::from(s.source_size.0))
                            .min(f64::from(s.output_size.1) / f64::from(s.source_size.1));
                        let width = (f64::from(s.source_size.0) * scale / 2.0).floor() * 2.0;
                        let height = (f64::from(s.source_size.1) * scale / 2.0).floor() * 2.0;
                        e.x = ((f64::from(s.output_size.0) - width) / 2.0 + e.x * width)
                            / f64::from(s.output_size.0);
                        e.y = ((f64::from(s.output_size.1) - height) / 2.0 + e.y * height)
                            / f64::from(s.output_size.1);
                        e
                    }),
            );
        }
        s.source_elapsed += duration;
        let index = s.parts.len() - 1;
        let trim = s.started.saturating_duration_since(s.audio_started).as_secs_f64();
        s.pending_mix.push((index, trim));
        s.save_manifest()
    }
    /// Mux each paused fragment with its system audio (deferred from pause).
    fn finish_pending(&self, s: &mut RecordingSession) -> Result<()> {
        while let Some(&(index, trim)) = s.pending_mix.first() {
            self.mix_fragment(s, index, trim)?;
            s.pending_mix.remove(0);
        }
        self.complete_auxiliary_parts(s)?;
        s.save_manifest()
    }
    fn mix_fragment(&self, s: &mut RecordingSession, index: usize, trim: f64) -> Result<()> {
        let duration = *s.durations.get(index).ok_or("Missing fragment duration")?;
        #[cfg(windows)]
        if !s.parts[index].file_name().unwrap().to_string_lossy().contains("mixed") {
            let part = &s.parts[index];
            let mixed = part.with_extension("mixed.mp4");
            let mut cmd = command(&self.ffmpeg);
            cmd.args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
                .arg(part);
            let audio = s.dir.join(format!("system-{index}.wav"));
            let trim = if audio.exists() {
                cmd.arg("-i").arg(audio);
                trim
            } else {
                cmd.args(["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]);
                0.0
            };
            cmd.args([
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-af",
                &format!("atrim=start={trim},asetpts=PTS-STARTPTS,apad"),
                "-ar",
                "48000",
                "-ac",
                "2",
            ]);
            cmd.args([
                "-bsf:v",
                &format!(
                    "setts=ts=N/({}*TB):duration=1/({}*TB)",
                    s.options.fps, s.options.fps
                ),
            ]);
            cmd.args([
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-t",
                &duration.to_string(),
                "-movflags",
                "+faststart",
            ])
            .arg(&mixed);
            run_checked(&mut cmd)?;
            s.parts[index] = mixed;
        }
        #[cfg(not(windows))]
        let _ = (duration, trim);
        Ok(())
    }
    fn complete_auxiliary_parts(&self, s: &mut RecordingSession) -> Result<()> {
        for (kind, parts) in [
            ("camera", &mut s.camera_parts),
            ("microphone", &mut s.microphone_parts),
        ] {
            if !parts.iter().any(|p| !p.as_os_str().is_empty()) {
                continue;
            }
            for (index, duration) in s.durations.iter().enumerate() {
                if parts[index]
                    .file_name()
                    .is_some_and(|p| p.to_string_lossy().contains("aligned"))
                {
                    continue;
                }
                let output = s.dir.join(format!(
                    "{kind}-{index}.aligned.{}",
                    if kind == "camera" { "mp4" } else { "m4a" }
                ));
                align_track(
                    &self.ffmpeg,
                    &parts[index],
                    &output,
                    *duration,
                    s.options.fps,
                    kind == "camera",
                )?;
                parts[index] = output;
            }
        }
        Ok(())
    }
}
pub(crate) fn align_track(
    ffmpeg: &Path,
    input: &Path,
    output: &Path,
    duration: f64,
    fps: u32,
    camera: bool,
) -> Result<()> {
    let mut cmd = command(ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "error", "-y"]);
    if input.as_os_str().is_empty() {
        cmd.args([
            "-f",
            "lavfi",
            "-i",
            &if camera {
                format!("color=c=black:s=640x480:r={fps}")
            } else {
                "anullsrc=r=48000:cl=stereo".into()
            },
        ]);
    } else {
        cmd.arg("-i").arg(input);
    }
    if camera {
        cmd.args(["-an","-vf",&format!("scale=640:480:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=640:480:(ow-iw)/2:(oh-ih)/2,setsar=1,tpad=stop_mode=clone:stop_duration={duration},trim=duration={duration},setpts=PTS-STARTPTS"),"-c:v","libx264","-preset","ultrafast","-crf","20","-pix_fmt","yuv420p","-r",&fps.to_string(),"-g",&fps.to_string()]);
    } else {
        cmd.args([
            "-vn",
            "-af",
            "aresample=48000:async=1:first_pts=0,apad",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
        ]);
    }
    cmd.args(["-t", &duration.to_string(), "-movflags", "+faststart"])
        .arg(output);
    run_checked(&mut cmd)
}
fn concat_tracks(
    ffmpeg: &Path,
    dir: &Path,
    parts: &[PathBuf],
    output: &Path,
    kind: &str,
    durations: &[f64],
    fps: u32,
) -> Result<()> {
    if parts.len() == 1 {
        if fs::hard_link(&parts[0], output).is_ok() {
            return Ok(());
        }
        let mut target = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(output)
            .map_err(|e| e.to_string())?;
        std::io::copy(
            &mut File::open(&parts[0]).map_err(|e| e.to_string())?,
            &mut target,
        )
        .map_err(|e| e.to_string())?;
        return target.sync_all().map_err(|e| e.to_string());
    }
    let manifest = dir.join(format!("{kind}-concat.txt"));
    let content = parts
        .iter()
        .zip(durations)
        .map(|(p, d)| {
            format!(
                "file '{}'\nduration {d}\n",
                p.to_string_lossy()
                    .replace('\\', "/")
                    .replace('\'', "'\\''")
            )
        })
        .collect::<String>();
    fs::write(&manifest, content).map_err(|e| e.to_string())?;
    let mut cmd = command(ffmpeg);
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
    .arg(manifest)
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
pub(crate) fn packet_duration(ffprobe: &Path, path: &Path, fps: u32) -> Result<f64> {
    let output = command(ffprobe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-count_packets",
            "-show_entries",
            "stream=nb_read_packets",
            "-of",
            "csv=p=0",
        ])
        .arg(path)
        .output()
        .map_err(|e| e.to_string())?;
    let count = String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<u64>()
        .map_err(|_| "Capture has no encoded video packets")?;
    if count == 0 {
        return Err("Capture contains no video frames".into());
    }
    Ok(count as f64 / f64::from(fps))
}
impl RecordingSession {
    /// A part is being recorded (encoder process or GPU feeder running).
    fn active(&self) -> bool {
        self.child.is_some() || self.feeder.is_some()
    }
    fn status(&self) -> RecordingStatus {
        RecordingStatus {
            state: if self.active() {
                "recording"
            } else {
                "paused"
            }
            .into(),
            output_path: self.options.output_path.clone(),
            elapsed: self.elapsed
                + if self.active() {
                    self.started.elapsed().as_secs_f64()
                } else {
                    0.0
                },
        }
    }
    fn save_manifest(&self) -> Result<()> {
        let json = serde_json::json!({"outputPath":self.options.output_path,"parts":self.parts,"cameraParts":self.camera_parts,"microphoneParts":self.microphone_parts,"pointerEvents":self.events,"durations":self.durations,"cameraActiveRanges":self.camera_ranges});
        fs::write(
            self.dir.join("recovery.json"),
            serde_json::to_vec_pretty(&json).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    }
}

/// What the feeder delivered to the encoder during one recording part.
#[derive(Default, Clone, Copy)]
struct FeedStats {
    frames: u64,
    /// Frames written without a new picture for their slot (repeats).
    stale: u64,
    /// Frames written more than 40 ms after their slot started (encoder backlog).
    late: u64,
    write_ms_total: f64,
    write_ms_max: f64,
}
struct FrameFeeder {
    stats: std::sync::Arc<std::sync::Mutex<FeedStats>>,
    /// Why encoding failed (GPU encoder), once the feeder has stopped.
    failure: std::sync::Arc<std::sync::Mutex<Option<String>>>,
    /// Named pipe still waiting for ffmpeg, woken on drop so the thread can exit.
    pipe_name: Option<String>,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}
/// Where the feeder sends frames: raw frames to an ffmpeg process, or (the
/// recording) the GPU encoder, the picture never leaving video memory.
enum FrameInput {
    #[cfg(windows)]
    Gpu(GpuSink),
    /// Loopback TCP (kept for tests and non-Windows builds).
    #[cfg_attr(windows, allow(dead_code))]
    Tcp(std::net::TcpListener),
    /// Windows named pipe: a direct channel that network filters cannot slow down.
    #[cfg(windows)]
    Pipe(crate::pipe::FramePipe),
}
/// Recording on the GPU: captured pictures (textures of the capture device)
/// cropped or fitted into `fit`, converted to NV12 and encoded by NVENC.
#[cfg(windows)]
struct GpuSink {
    encoder: dogsc_gpu::Encoder,
    context: std::sync::Arc<crate::monitor::GpuContext>,
    size: (u32, u32),
    crop: [f32; 4],
    fit: [f32; 4],
}
// The encoder is used by the feeder thread alone; its device is
// multithread-protected.
#[cfg(windows)]
unsafe impl Send for GpuSink {}

/// NVENC for recordings: low latency, constant quality 20, no B-frames, a
/// keyframe a second; fragmented MP4 (1 s fragments) so a crash loses at most
/// the last second.
#[cfg(windows)]
fn gpu_sink(engine: &MediaEngine, output: &Path, fps: u32, source: (u32, u32), size: (u32, u32)) -> Result<GpuSink> {
    let runtime = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()).ok_or("Recording needs the bundled FFmpeg runtime")?;
    dogsc_gpu::load(runtime)?;
    let context = crate::monitor::gpu_context()?;
    let encoder = dogsc_gpu::Encoder::open_with(
        &context.gpu,
        output,
        "h264_nvenc",
        &format!("preset=p2:tune=ll:rc=vbr:cq=20:b=0:bf=0:g={fps}"),
        "movflags=frag_keyframe+empty_moov:frag_duration=1000000:flush_packets=1",
        size.0,
        size.1,
        fps,
    )?;
    // As recording_filter: the same size is an even crop; another (the
    // source changed size after a pause) is fitted inside, centred.
    let (sw, sh) = (source.0 as f64, source.1 as f64);
    let (crop, fit) = if (source.0 & !1, source.1 & !1) == size {
        ([0.0, 0.0, size.0 as f32, size.1 as f32], [0.0, 0.0, size.0 as f32, size.1 as f32])
    } else {
        let scale = (size.0 as f64 / sw).min(size.1 as f64 / sh);
        let (w, h) = (((sw * scale) as u32 & !1).max(2) as f64, ((sh * scale) as u32 & !1).max(2) as f64);
        let (x, y) = (((size.0 as f64 - w) / 2.0).floor(), ((size.1 as f64 - h) / 2.0).floor());
        ([0.0, 0.0, sw as f32, sh as f32], [x as f32, y as f32, w as f32, h as f32])
    };
    Ok(GpuSink { encoder, context, size, crop, fit })
}

#[cfg(windows)]
impl GpuSink {
    fn encode(&mut self, frame: &crate::monitor::Frame) -> Result<()> {
        let picture = frame.gpu.as_ref().ok_or("Capture picture is not on the GPU")?;
        let (texture, slice) = self.encoder.frame()?;
        self.context.converter.to_nv12(&self.context.gpu, &picture.texture, self.crop, (&texture, slice), self.size, self.fit)?;
        self.encoder.submit()
    }
}

impl FrameInput {
    /// The production input and the ffmpeg `-i` argument that reads it.
    fn open() -> Result<(Self, String)> {
        #[cfg(windows)]
        {
            let pipe = crate::pipe::FramePipe::create()?;
            let name = pipe.name().to_owned();
            Ok((Self::Pipe(pipe), name))
        }
        #[cfg(not(windows))]
        {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
            // A large receive buffer lets ffmpeg read while it converts.
            let url = format!("tcp://{}?recv_buffer_size=67108864", listener.local_addr().map_err(|e| e.to_string())?);
            Ok((Self::Tcp(listener), url))
        }
    }
}
/// Frame clock of a feeder. Screens recorded together share one origin so the
/// Nth frame of every display shows the same instant: the main display's
/// feeder leads (sets the origin once ffmpeg connects), the others follow.
#[derive(Clone)]
enum FeedClock {
    Own,
    Lead(std::sync::Arc<std::sync::OnceLock<Instant>>),
    Follow(std::sync::Arc<std::sync::OnceLock<Instant>>),
}
impl FrameFeeder {
    fn start(
        input: FrameInput,
        latest: std::sync::Arc<std::sync::Mutex<crate::monitor::Latest>>,
        fps: u32,
        size: (u32, u32),
        clock: FeedClock,
    ) -> Self {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            Arc,
        };
        let stop = Arc::new(AtomicBool::new(false));
        let halted = stop.clone();
        let stats = Arc::new(std::sync::Mutex::new(FeedStats::default()));
        let counters = stats.clone();
        let failure = Arc::new(std::sync::Mutex::new(None));
        let failed = failure.clone();
        #[cfg(windows)]
        let pipe_name = match &input {
            FrameInput::Pipe(pipe) => Some(pipe.name().to_owned()),
            _ => None,
        };
        #[cfg(not(windows))]
        let pipe_name: Option<String> = None;
        let thread = thread::spawn(move || {
            /// Frames go to a byte stream (ffmpeg) or the GPU encoder.
            enum Output {
                Bytes(Box<dyn Write + Send>),
                #[cfg(windows)]
                Gpu(GpuSink),
            }
            let mut input: Output = match input {
                #[cfg(windows)]
                FrameInput::Gpu(sink) => Output::Gpu(sink),
                FrameInput::Tcp(listener) => {
                    let _ = listener.set_nonblocking(true);
                    let stream = loop {
                        if halted.load(Ordering::Acquire) {
                            return;
                        }
                        match listener.accept() {
                            Ok((stream, _)) => break stream,
                            Err(_) => thread::sleep(Duration::from_millis(10)),
                        }
                    };
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_nodelay(true);
                    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                    Output::Bytes(Box::new(stream))
                }
                #[cfg(windows)]
                FrameInput::Pipe(pipe) => {
                    // Blocks until ffmpeg opens the pipe; Drop wakes it if ffmpeg never does.
                    if pipe.connect().is_err() || halted.load(Ordering::Acquire) {
                        return;
                    }
                    Output::Bytes(Box::new(pipe))
                }
            };
            let start = match &clock {
                FeedClock::Own => Instant::now(),
                FeedClock::Lead(origin) => *origin.get_or_init(Instant::now),
                FeedClock::Follow(origin) => loop {
                    if let Some(start) = origin.get() {
                        break *start;
                    }
                    if halted.load(Ordering::Acquire) {
                        return;
                    }
                    thread::sleep(Duration::from_millis(2));
                },
            };
            let period = 1.0 / f64::from(fps);
            // Capture keeps the first frame of each slot of this grid; output
            // frame N waits for slot N's frame (or repeats the last picture
            // once the slot is over, e.g. when the screen is static).
            latest.lock().unwrap().grid = Some((start, period));
            let mut count = 0u64;
            while !halted.load(Ordering::Acquire) {
                let slot_start = start + Duration::from_secs_f64(count as f64 * period);
                let now = Instant::now();
                if slot_start > now {
                    thread::sleep((slot_start - now).min(Duration::from_millis(20)));
                    continue;
                }
                let (frame, fresh) = {
                    let state = latest.lock().unwrap();
                    if state.error.is_some() {
                        break;
                    }
                    let fresh = state
                        .slot
                        .is_some_and(|(origin, slot)| origin == start && slot >= count as i64);
                    (state.frame.clone(), fresh)
                };
                if !fresh && now < slot_start + Duration::from_secs_f64(period) {
                    thread::sleep(Duration::from_millis(1));
                    continue;
                }
                if let Some(frame) = frame {
                    if (frame.width, frame.height) != size {
                        latest.lock().unwrap().error = Some(
                            "Source size changed; pause and reselect source before resuming".into(),
                        );
                        break;
                    }
                    let writing = Instant::now();
                    let result = match &mut input {
                        Output::Bytes(bytes) => bytes.write_all(&frame.pixels).map_err(|e| e.to_string()),
                        #[cfg(windows)]
                        Output::Gpu(sink) => sink.encode(&frame),
                    };
                    {
                        let write_ms = writing.elapsed().as_secs_f64() * 1000.0;
                        let mut c = counters.lock().unwrap();
                        c.frames += 1;
                        c.stale += u64::from(!fresh);
                        c.late += u64::from(writing.saturating_duration_since(slot_start) > Duration::from_millis(40));
                        c.write_ms_total += write_ms;
                        c.write_ms_max = c.write_ms_max.max(write_ms);
                    }
                    if let Err(error) = result {
                        eprintln!("Capture feeder write failed after {count} frames: {error}");
                        if !halted.load(Ordering::Acquire) {
                            latest.lock().unwrap().error =
                                Some(format!("Recording frame delivery failed: {error}"));
                        }
                        break;
                    }
                    count += 1;
                } else {
                    thread::sleep(Duration::from_millis(5));
                }
            }
            // The GPU encoder writes out what it still holds and closes the file.
            #[cfg(windows)]
            if let Output::Gpu(sink) = input {
                if let Err(error) = sink.encoder.finish() {
                    *failed.lock().unwrap() = Some(error);
                }
            }
        });
        Self {
            stats,
            failure,
            stop,
            pipe_name,
            thread: Some(thread),
        }
    }
}
impl Drop for FrameFeeder {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
        #[cfg(windows)]
        if let Some(name) = &self.pipe_name {
            // Harmless once ffmpeg is connected (the single pipe instance is busy).
            crate::pipe::FramePipe::wake(name);
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod shared_capture_tests {
    use super::*;
    #[test]
    fn slow_frame_delivery_preserves_wall_clock_duration_at_fixed_output_fps() {
        let engine = MediaEngine::default();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let sender = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection.set_nodelay(true).unwrap();
            let bytes = [12u8, 80, 200, 255].repeat(64 * 64);
            let start = Instant::now();
            for i in 0..12 {
                let target = start + Duration::from_millis(i * 100);
                if target > Instant::now() {
                    thread::sleep(target - Instant::now());
                }
                connection.write_all(&bytes).unwrap();
            }
        });
        let output =
            std::env::temp_dir().join(format!("dogsc-wallclock-{}.mp4", dogsc_core::new_id()));
        let mut cmd = command(&engine.ffmpeg);
        cmd.args(["-hide_banner", "-loglevel", "error", "-n"])
            .args(RAW_CLOCK_OPTIONS)
            .args([
                "-f",
                "rawvideo",
                "-pixel_format",
                "bgra",
                "-video_size",
                "64x64",
                "-framerate",
                "60",
                "-i",
                &format!("tcp://{address}"),
                "-vf",
                "setpts=PTS-STARTPTS,fps=60",
                "-an",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&output);
        run_checked(&mut cmd).unwrap();
        sender.join().unwrap();
        let info = engine.probe(&output).unwrap();
        assert!((info.fps - 60.0).abs() < 0.01);
        assert!(
            (1.0..1.3).contains(&info.duration),
            "slow input must not compress 1.1 seconds to 12/60 seconds: {}",
            info.duration
        );
        fs::remove_file(output).unwrap();
    }
    /// The production frame input (a named pipe on Windows) feeding a real
    /// ffmpeg: every 4K frame arrives and the output has the full duration.
    #[test]
    fn production_frame_input_feeds_ffmpeg_at_full_rate() {
        use std::sync::{Arc, Mutex};
        let engine = MediaEngine::default();
        let (input, url) = FrameInput::open().unwrap();
        let output = std::env::temp_dir().join(format!("dogsc-pipe-{}.mp4", dogsc_core::new_id()));
        let mut child = command(&engine.ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-y"])
            .args(["-f", "rawvideo", "-pixel_format", "bgra", "-video_size", "3840x2160", "-framerate", "30", "-i", &url])
            .args(["-frames:v", "60", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"])
            .arg(&output)
            .spawn()
            .unwrap();
        let latest = Arc::new(Mutex::new(crate::monitor::Latest {
            frame: Some(Arc::new(crate::monitor::Frame { pixels: [30, 90, 200, 255].repeat(3840 * 2160), width: 3840, height: 2160, gpu: None })),
            count: 1,
            ..Default::default()
        }));
        let feeder = FrameFeeder::start(input, latest, 30, (3840, 2160), FeedClock::Own);
        let status = child.wait().unwrap();
        let stats = *feeder.stats.lock().unwrap();
        drop(feeder);
        assert!(status.success());
        let info = engine.probe(&output).unwrap();
        assert!((info.duration - 2.0).abs() < 0.1, "duration {}", info.duration);
        assert!(stats.frames >= 60, "{} frames written", stats.frames);
        // Each 33 MB frame must go through well within a 30 fps frame time.
        assert!(stats.write_ms_total / stats.frames as f64 <= 30.0, "avg write {:.1} ms", stats.write_ms_total / stats.frames as f64);
        fs::remove_file(output).unwrap();
    }
    #[test]
    fn log_tail_splits_progress_lines() {
        let log = "warn one\nframe=  10 fps=5.0 speed=0.2x\rframe=  20 fps=5.1 speed=0.2x\r\nlast\n";
        assert_eq!(log_tail(log, 2), ["frame=  20 fps=5.1 speed=0.2x", "last"]);
        assert_eq!(log_tail(log, 10).len(), 4);
        assert!(log_tail("", 5).is_empty());
    }
    #[test]
    fn same_size_parts_skip_cpu_scaling() {
        // Usual case: only an even-size crop, no scale or pad on 4K frames.
        let filter = recording_filter(30, (3840, 2160), (3840, 2160));
        assert_eq!(filter, "setpts=PTS-STARTPTS,fps=30,crop=3840:2160:0:0");
        // Odd window sizes crop the last row/column instead of rescaling.
        assert_eq!(
            recording_filter(30, (1281, 721), (1280, 720)),
            "setpts=PTS-STARTPTS,fps=30,crop=1280:720:0:0"
        );
        // A part whose source size changed after a pause is fitted and padded.
        let resized = recording_filter(60, (1920, 1080), (2560, 1440));
        assert!(resized.contains("scale=2560:1440") && resized.contains("pad=2560:1440"), "{resized}");
    }
    /// A 60 Hz display with vsync jitter feeding a 30 fps recording: every
    /// output frame must be a new picture (the old minimum-interval throttle
    /// repeated roughly every other frame, so recordings looked like ~15 fps).
    #[test]
    fn jittery_60hz_display_fills_every_30fps_frame_with_a_new_picture() {
        use std::{
            io::Read,
            net::{TcpListener, TcpStream},
            sync::{
                atomic::{AtomicBool, Ordering},
                Arc, Mutex,
            },
        };
        let latest = Arc::new(Mutex::new(crate::monitor::Latest::default()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let feeder = FrameFeeder::start(FrameInput::Tcp(listener), latest.clone(), 30, (8, 8), FeedClock::Own);
        let running = Arc::new(AtomicBool::new(true));
        let display = {
            let (latest, running) = (latest.clone(), running.clone());
            thread::spawn(move || {
                // Same acceptance rule as the WGC handler.
                let (origin, mut last_slot, mut picture) = (Instant::now(), i64::MIN, 0u8);
                let start = Instant::now();
                let mut vsync = 0u64;
                while running.load(Ordering::Acquire) {
                    vsync += 1;
                    let jitter = [0i64, 3, -2, 4, -3, 1][vsync as usize % 6];
                    let due = start + Duration::from_micros((vsync * 16_667) as u64)
                        + Duration::from_millis(5);
                    let due = if jitter >= 0 { due + Duration::from_millis(jitter as u64) } else { due - Duration::from_millis((-jitter) as u64) };
                    if due > Instant::now() {
                        thread::sleep(due - Instant::now());
                    }
                    picture = picture.wrapping_add(1); // the screen changes every vsync
                    let now = Instant::now();
                    let (grid_origin, period) = latest.lock().unwrap().grid.unwrap_or((origin, 1.0 / 30.0));
                    let slot = crate::monitor::grid_slot(grid_origin, period, now);
                    if slot == last_slot {
                        continue;
                    }
                    last_slot = slot;
                    let mut state = latest.lock().unwrap();
                    state.frame = Some(Arc::new(crate::monitor::Frame {
                        pixels: [picture, 0, 0, 255].repeat(64),
                        width: 8,
                        height: 8,
                        gpu: None,
                    }));
                    state.slot = Some((grid_origin, slot));
                }
            })
        };
        let mut reader = TcpStream::connect(address).unwrap();
        let mut pictures = vec![];
        let mut buffer = vec![0u8; 8 * 8 * 4];
        for _ in 0..45 {
            reader.read_exact(&mut buffer).unwrap();
            pictures.push(buffer[0]);
        }
        running.store(false, Ordering::Release);
        drop(feeder);
        display.join().unwrap();
        // Skip the first frames written before the display produced anything.
        let steady = &pictures[3..];
        let repeats = steady.windows(2).filter(|w| w[0] == w[1]).count();
        assert_eq!(repeats, 0, "repeated output frames: {pictures:?}");
        // Each output frame advances by about two vsyncs (60 Hz -> 30 fps).
        let steps: Vec<u8> = steady.windows(2).map(|w| w[1].wrapping_sub(w[0])).collect();
        assert!(steps.iter().all(|s| (1..=3).contains(s)), "uneven cadence: {steps:?}");
    }
    #[test]
    fn slow_tcp_reader_preserves_whole_frames_and_reports_no_false_disconnect() {
        use std::{
            io::Read,
            net::{TcpListener, TcpStream},
            sync::{atomic::Ordering, Arc, Mutex},
        };
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let pixels = [17, 42, 255, 0].repeat(2048 * 1024);
        let frame_size = pixels.len();
        let latest = Arc::new(Mutex::new(crate::monitor::Latest {
            frame: Some(Arc::new(crate::monitor::Frame {
                pixels: pixels.clone(),
                width: 2048,
                height: 1024,
                gpu: None,
            })),
            count: 1,
            error: None,
            ..Default::default()
        }));
        let feeder = FrameFeeder::start(FrameInput::Tcp(listener), latest.clone(), 60, (2048, 1024), FeedClock::Own);
        let mut receiver = TcpStream::connect(address).unwrap();
        receiver
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        // An 8-MiB frame exceeds the Windows socket buffer: the old inherited
        // nonblocking sender returned WSAEWOULDBLOCK and truncated this frame.
        thread::sleep(Duration::from_millis(250));
        let mut received = Vec::new();
        let mut block = [0u8; 65536];
        loop {
            let n = receiver.read(&mut block).unwrap();
            if n == 0 {
                break;
            }
            received.extend_from_slice(&block[..n]);
            if received.len() >= frame_size * 2 {
                feeder.stop.store(true, Ordering::Release);
            }
        }
        drop(feeder);
        assert!(latest.lock().unwrap().error.is_none());
        assert!(received.len() >= frame_size * 2);
        assert_eq!(
            received.len() % frame_size,
            0,
            "shutdown must drain the complete in-flight frame"
        );
        for frame in received.chunks(frame_size) {
            assert_eq!(frame, pixels);
        }
    }
    #[test]
    fn switched_device_gaps_keep_their_timeline_and_fixed_fps() {
        let engine = MediaEngine::default();
        assert!(command(&engine.ffmpeg)
            .arg("-version")
            .output()
            .unwrap()
            .status
            .success());
        let dir =
            std::env::temp_dir().join(format!("dogsc-device-gap-test-{}", dogsc_core::new_id()));
        fs::create_dir_all(&dir).unwrap();
        let tone = dir.join("tone.wav");
        run_checked(
            command(&engine.ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000",
                    "-t",
                    "0.5",
                ])
                .arg(&tone),
        )
        .unwrap();
        let mut microphone = vec![];
        for i in 0..3 {
            let output = dir.join(format!("mic-{i}.m4a"));
            align_track(
                &engine.ffmpeg,
                if i == 1 { Path::new("") } else { &tone },
                &output,
                0.5,
                60,
                false,
            )
            .unwrap();
            microphone.push(output);
        }
        let audio = dir.join("joined.m4a");
        concat_tracks(
            &engine.ffmpeg,
            &dir,
            &microphone,
            &audio,
            "microphone",
            &[0.5, 0.5, 0.5],
            60,
        )
        .unwrap();
        let info = engine.probe(&audio).unwrap();
        assert!((info.duration - 1.5).abs() < 0.08);
        let waveform = engine.waveform(&audio, 30).unwrap();
        assert!(waveform.iter().take(8).any(|v| *v > 0.05));
        assert!(
            waveform[12..18].iter().all(|v| *v < 0.02),
            "disabled mic segment must stay silent"
        );
        assert!(waveform.iter().skip(22).any(|v| *v > 0.05));
        let mut camera = vec![];
        for i in 0..3 {
            let output = dir.join(format!("camera-{i}.mp4"));
            align_track(&engine.ffmpeg, Path::new(""), &output, 0.5, 60, true).unwrap();
            camera.push(output);
        }
        let video = dir.join("joined.mp4");
        concat_tracks(
            &engine.ffmpeg,
            &dir,
            &camera,
            &video,
            "camera",
            &[0.5, 0.5, 0.5],
            60,
        )
        .unwrap();
        let info = engine.probe(&video).unwrap();
        assert_eq!((info.width, info.height), (640, 480));
        assert!((info.duration - 1.5).abs() < 0.02);
        assert!((info.fps - 60.0).abs() < 0.01);
        fs::remove_dir_all(dir).unwrap();
    }
}
