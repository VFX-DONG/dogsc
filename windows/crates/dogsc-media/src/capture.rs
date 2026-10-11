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
            feeder: None,
            pointer: None,
            events: vec![],
            #[cfg(windows)]
            loopback: None,
        };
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
        let result = if s.child.is_some() {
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
        if session.child.is_some() {
            return Err("Pause before changing sources or devices".into());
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
                    &serde_json::json!({"version":1,"cameraActiveRanges":s.camera_ranges}),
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
        let raw_listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let input_url = format!(
            "tcp://{}",
            raw_listener.local_addr().map_err(|e| e.to_string())?
        );
        let mut cmd = command(&self.ffmpeg);
        cmd.args([
            "-hide_banner",
            "-loglevel",
            "warning",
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
        let mut next = 2;
        let mic = s
            .options
            .microphone
            .as_ref()
            .filter(|v| !v.is_empty())
            .map(|name| {
                let index = next;
                next += 1;
                cmd.args([
                    "-thread_queue_size",
                    "512",
                    "-f",
                    "dshow",
                    "-i",
                    &format!("audio={name}"),
                ]);
                index
            });
        let camera = s
            .options
            .camera
            .as_ref()
            .filter(|v| !v.is_empty())
            .map(|name| {
                let index = next;
                cmd.args([
                    "-thread_queue_size",
                    "512",
                    "-f",
                    "dshow",
                    "-i",
                    &format!("video={name}"),
                ]);
                index
            });
        cmd.args(["-map","0:v","-vf",&format!("setpts=PTS-STARTPTS,fps={},scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1",s.options.fps,s.output_size.0,s.output_size.1,s.output_size.0,s.output_size.1),"-map","1:a","-c:a","aac","-ar","48000","-ac","2","-shortest"]);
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
        let camera_output = if let Some(cam) = camera {
            let camera_output = s.dir.join(format!("camera-{}.mp4", s.parts.len()));
            cmd.args([
                "-map",
                &format!("{cam}:v"),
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
            Some(camera_output)
        } else {
            None
        };
        let microphone_output = if let Some(mic) = mic {
            let microphone_output = s.dir.join(format!("microphone-{}.m4a", s.parts.len()));
            cmd.args([
                "-map",
                &format!("{mic}:a"),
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
            Some(microphone_output)
        } else {
            None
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
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                #[cfg(windows)]
                {
                    s.loopback.take();
                }
                return Err(format!("Cannot start FFmpeg: {e}"));
            }
        };
        s.job = match crate::job::ProcessJob::attach(&child) {
            Ok(job) => Some(job),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Cannot isolate capture process: {e}"));
            }
        };
        s.started = Instant::now();
        s.feeder = Some(FrameFeeder::start(
            raw_listener,
            self.monitor
                .as_ref()
                .ok_or("Missing shared capture")?
                .latest
                .clone(),
            s.options.fps,
            (monitor.width, monitor.height),
        ));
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
        ));
        thread::sleep(Duration::from_millis(120));
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            s.pointer.take();
            #[cfg(windows)]
            {
                s.loopback.take();
            }
            return Err(format!(
                "Capture exited ({status}): {}",
                fs::read_to_string(&s.log).unwrap_or_default()
            ));
        }
        s.child = Some(child);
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
        let Some(mut child) = s.child.take() else {
            return Ok(());
        };
        if let Some(feeder) = &s.feeder {
            feeder
                .stop
                .store(true, std::sync::atomic::Ordering::Release);
        }
        // EOF drains the video queue before stopping. Sending q immediately drops queued 4K frames.
        s.feeder.take();
        self.lock_window_view(false);
        let auxiliary = s.options.camera.as_ref().is_some_and(|v| !v.is_empty())
            || s.options.microphone.as_ref().is_some_and(|v| !v.is_empty());
        let close_auxiliary = Instant::now() + Duration::from_millis(750);
        let mut quit_sent = false;
        let deadline = Instant::now() + Duration::from_secs(15);
        let status = loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                break status;
            }
            if auxiliary && !quit_sent && Instant::now() >= close_auxiliary {
                if let Some(input) = child.stdin.as_mut() {
                    let _ = input.write_all(b"q\n");
                }
                quit_sent = true;
            }
            if Instant::now() > deadline {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "Capture did not finalize; recoverable files: {}",
                    s.dir.display()
                ));
            }
            thread::sleep(Duration::from_millis(50));
        };
        s.elapsed += s.started.elapsed().as_secs_f64();
        s.feeder.take();
        s.job.take();
        #[cfg(windows)]
        if let Some(loopback) = s.loopback.take() {
            loopback.stop()?;
        }
        if !status.success() {
            return Err(format!(
                "Capture failed: {}",
                fs::read_to_string(&s.log).unwrap_or_default()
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
    fn status(&self) -> RecordingStatus {
        RecordingStatus {
            state: if self.child.is_some() {
                "recording"
            } else {
                "paused"
            }
            .into(),
            output_path: self.options.output_path.clone(),
            elapsed: self.elapsed
                + if self.child.is_some() {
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

struct FrameFeeder {
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl FrameFeeder {
    fn start(
        listener: std::net::TcpListener,
        latest: std::sync::Arc<std::sync::Mutex<crate::monitor::Latest>>,
        fps: u32,
        size: (u32, u32),
    ) -> Self {
        use std::sync::{
            atomic::{AtomicBool, Ordering},
            Arc,
        };
        let stop = Arc::new(AtomicBool::new(false));
        let halted = stop.clone();
        let thread = thread::spawn(move || {
            let _ = listener.set_nonblocking(true);
            let mut input = loop {
                if halted.load(Ordering::Acquire) {
                    return;
                }
                match listener.accept() {
                    Ok((stream, _)) => break stream,
                    Err(_) => thread::sleep(Duration::from_millis(10)),
                }
            };
            let _ = input.set_nonblocking(false);
            let _ = input.set_nodelay(true);
            let _ = input.set_write_timeout(Some(Duration::from_secs(3)));
            let start = Instant::now();
            let mut count = 0u64;
            while !halted.load(Ordering::Acquire) {
                let deadline = start + Duration::from_secs_f64(count as f64 / f64::from(fps));
                if deadline > Instant::now() {
                    thread::sleep((deadline - Instant::now()).min(Duration::from_millis(20)));
                    continue;
                }
                let frame = {
                    let state = latest.lock().unwrap();
                    if state.error.is_some() {
                        break;
                    }
                    state.frame.clone()
                };
                if let Some(frame) = frame {
                    if (frame.width, frame.height) != size {
                        latest.lock().unwrap().error = Some(
                            "Source size changed; pause and reselect source before resuming".into(),
                        );
                        break;
                    }
                    if let Err(error) = input.write_all(&frame.pixels) {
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
        });
        Self {
            stop,
            thread: Some(thread),
        }
    }
}
impl Drop for FrameFeeder {
    fn drop(&mut self) {
        self.stop.store(true, std::sync::atomic::Ordering::Release);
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
            })),
            count: 1,
            error: None,
            ..Default::default()
        }));
        let feeder = FrameFeeder::start(listener, latest.clone(), 60, (2048, 1024));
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
