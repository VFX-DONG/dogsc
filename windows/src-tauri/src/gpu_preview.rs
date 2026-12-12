//! The editor preview on the GPU: the export's compositor draws the frame at
//! the playhead into a swap chain under the main window's webview, where the
//! page leaves the preview area transparent. One thread owns the GPU, the
//! decoders and the playback clock; the page sends it the project, the preview
//! rectangle, the playhead and play/pause, and it draws the newest state at the
//! display's refresh rate. While playing, the sound card's clock is the time
//! (the pictures follow the sound) and the page is told where the playhead is.
use dogsc_core::{PointerEvent, Project};
use crate::preview_project::{PointerBindings, PointerCache};
use dogsc_media::{audio_out::Player, audio_stream::{AudioMix, sound_value}, compositor::Compositor, MediaEngine};
use serde_json::json;
use std::{
    path::PathBuf,
    sync::{
        mpsc::{channel, Receiver, RecvTimeoutError, Sender},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

type Result<T> = std::result::Result<T, String>;
mod timing;
use timing::{FrameTimes, PresentationStats};

#[tauri::command]
pub fn monitor_double_click_ms() -> u32 {
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" { fn GetDoubleClickTime() -> u32; }
        // This parameterless Win32 query reads the user's configured interval.
        unsafe { GetDoubleClickTime() }
    }
    #[cfg(not(windows))]
    { 500 }
}

// Both WebViews project the same native sample to their own animation-frame
// timestamps. Estimate the picture speed once, independent of IPC delivery order,
// refresh rate and whether a window was opened halfway through playback.
#[derive(Clone, Copy, serde::Serialize)]
struct DisplayAnchor {
    ms: f64,
    time: f64,
    rate: f64,
}

impl DisplayAnchor {
    fn next(previous: Option<Self>, ms: f64, sample: f64) -> Self {
        // Playback::now already smooths audio drift. Preserve the exact time
        // used for this picture, extrapolating only between native samples.
        let rate = match previous {
            Some(prev) if ms - prev.ms >= 1.0 => {
                ((sample - prev.time) * 1000.0 / (ms - prev.ms)).clamp(0.92, 1.08)
            }
            _ => 1.0,
        };
        Self { ms, time: sample, rate }
    }
}

enum Message {
    Project(Box<Project>, Option<f64>),
    /// The preview rectangle in the window's client area, physical pixels.
    Place { x: f64, y: f64, width: u32, height: u32, visible: bool },
    /// Show this time (paused: the playhead or the hovered time).
    Time(f64),
    Play(f64, u64, Instant),
    Pause,
    /// Preview volume (0 when muted).
    Gain(f32),
    /// The monitor window (its handle and client size, physical pixels), or none.
    Monitor(Option<(isize, u32, u32)>),
    MonitorSize(u32, u32),
    /// Preview quality: the fraction of the full preview size drawn (1, ½, ¼).
    Quality(f64),
    /// A (re)loaded page: forget the project and announce the next frame.
    Reset,
    Stop,
}

#[derive(Default)]
pub struct GpuPreview {
    sender: Mutex<Option<Sender<Message>>>,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
    pointer_cache: Mutex<PointerCache>,
}

impl GpuPreview {
    fn send(&self, message: Message) -> Result<()> {
        let sender = self.sender.lock().map_err(|e| e.to_string())?;
        sender.as_ref().ok_or("GPU preview not started")?.send(message).map_err(|_| "GPU preview stopped".to_string())
    }
}

/// Whether this computer has the NVIDIA graphics card DogSC needs, and the
/// card DogSC would use: `{ nvidia, adapter }`. Checked once.
#[tauri::command]
pub async fn gpu_status() -> serde_json::Value {
    tauri::async_runtime::spawn_blocking(|| {
        static STATUS: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
        STATUS
            .get_or_init(|| match dogsc_gpu::Gpu::new() {
                Ok(gpu) => json!({ "nvidia": gpu.vendor == dogsc_gpu::NVIDIA, "adapter": gpu.adapter }),
                Err(error) => json!({ "nvidia": false, "adapter": "", "error": error }),
            })
            .clone()
    }).await.unwrap_or_else(|error| json!({ "nvidia": false, "adapter": "", "error": error.to_string() }))
}

/// Start drawing the preview in `window`. A page loaded again finds the
/// thread running and only resets it; a thread that failed is started anew.
#[tauri::command]
pub fn gpu_preview_start(app: AppHandle, window: WebviewWindow, preview: State<'_, GpuPreview>) -> Result<()> {
    let mut sender = preview.sender.lock().map_err(|e| e.to_string())?;
    let mut thread = preview.thread.lock().map_err(|e| e.to_string())?;
    let running = thread.as_ref().is_some_and(|t| !t.is_finished());
    if let (true, Some(tx)) = (running, sender.as_ref()) {
        if tx.send(Message::Reset).is_ok() {
            return Ok(());
        }
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    // The page paints everything but the preview area; under it the frames show.
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0))).map_err(|e| e.to_string())?;
    let state = app.state::<std::sync::Arc<crate::commands::AppState>>();
    let engine = state.engine();
    let scratch = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("gpu-preview");
    std::fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
    let (tx, rx) = channel();
    let events = app.clone();
    let handle = std::thread::Builder::new()
        .name("gpu-preview".into())
        .spawn(move || {
            if let Err(error) = run(&events, hwnd, engine, scratch, rx) {
                let _ = events.emit("gpu-preview-error", error);
            }
        })
        .map_err(|e| e.to_string())?;
    *sender = Some(tx);
    *thread = Some(handle);
    Ok(())
}

#[tauri::command]
pub fn gpu_preview_project(
    project: Option<Project>, time: Option<f64>,
    pointer_bindings: Option<PointerBindings>,
    pointer_tracks: Option<std::collections::HashMap<String, Vec<PointerEvent>>>,
    preview: State<'_, GpuPreview>,
) -> Result<()> {
    let mut cache = preview.pointer_cache.lock().map_err(|e| e.to_string())?;
    let (project, next) = cache.prepare(project, pointer_bindings, pointer_tracks.unwrap_or_default())?;
    let message = match project_message(project) {
        Message::Project(p, _) => Message::Project(p, time.filter(|t| t.is_finite())),
        message => message,
    };
    preview.send(message)?;
    *cache = next;
    Ok(())
}

fn project_message(project: Option<Project>) -> Message {
    // A library-only project is a normal editor state, not a render failure.
    match project.filter(|p| (p.output_duration() * p.fps.round().max(1.0)).round() >= 1.0) {
        Some(project) => Message::Project(Box::new(project), None),
        None => Message::Reset,
    }
}

#[tauri::command]
pub fn gpu_preview_place(x: f64, y: f64, width: u32, height: u32, visible: bool, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Place { x, y, width, height, visible })
}

#[tauri::command]
pub fn gpu_preview_time(time: f64, preview: State<'_, GpuPreview>) -> Result<()> {
    if !time.is_finite() { return Err("Invalid preview time".into()); }
    preview.send(Message::Time(time))
}

#[tauri::command]
pub fn gpu_preview_play(from: f64, session: u64, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Play(from, session, Instant::now()))
}

#[tauri::command]
pub fn gpu_preview_pause(preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Pause)
}

/// Draw the preview at `scale` (1, 0.5 or 0.25) of its full size.
#[tauri::command]
pub fn gpu_preview_quality(scale: f64, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Quality(if scale.is_finite() { scale.clamp(0.125, 1.0) } else { 1.0 }))
}

#[tauri::command]
pub fn gpu_preview_gain(gain: f32, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Gain(gain.clamp(0.0, 4.0)))
}

/// The calling window (the monitor) shows the viewer's frames from now on,
/// over its whole client area of `width` x `height` physical pixels.
#[tauri::command]
pub fn gpu_preview_monitor(window: WebviewWindow, preview: State<'_, GpuPreview>) -> Result<()> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0))).map_err(|e| e.to_string())?;
    preview.send(Message::Monitor(Some((hwnd, size.width, size.height))))
}

#[tauri::command]
pub fn gpu_preview_monitor_size(window: WebviewWindow, preview: State<'_, GpuPreview>) -> Result<()> {
    let size = window.inner_size().map_err(|e| e.to_string())?;
    preview.send(Message::MonitorSize(size.width, size.height))
}

pub fn refresh_monitor(window: &tauri::Window) {
    if let Ok(size) = window.inner_size() {
        let _ = window.state::<GpuPreview>().send(Message::MonitorSize(size.width, size.height));
    }
}

/// The monitor window is going away.
pub fn detach_monitor(preview: &GpuPreview) {
    let _ = preview.send(Message::Monitor(None));
}

#[tauri::command]
pub fn gpu_preview_stop(preview: State<'_, GpuPreview>) -> Result<()> {
    let sender = preview.sender.lock().map_err(|e| e.to_string())?.take();
    if let Some(sender) = sender {
        let _ = sender.send(Message::Stop);
    }
    *preview.pointer_cache.lock().map_err(|e| e.to_string())? = PointerCache::default();
    Ok(())
}

/// The monitor window showing the viewer's frame.
struct Monitor {
    hwnd: isize,
    size: (u32, u32),
    surface: Option<dogsc_gpu::Surface>,
    announced: bool,
}

// Keep probing, filter planning and process startup off the presentation thread.
// A cancelled seek drops its receiver, so stale players can never start.
// A stale prepared reply can be dropped on the render thread too. Signal the
// device immediately, then reap the process and join its threads elsewhere.
struct PreviewSound {
    player: Option<Player>,
    retire: Sender<Player>,
}
impl std::ops::Deref for PreviewSound {
    type Target = Player;
    fn deref(&self) -> &Player { self.player.as_ref().unwrap() }
}
impl Drop for PreviewSound {
    fn drop(&mut self) {
        if let Some(player) = self.player.take() {
            player.request_stop();
            let _ = self.retire.send(player);
        }
    }
}
type PendingSound = Receiver<Result<Option<PreviewSound>>>;
fn sound_worker(engine: MediaEngine, scratch: PathBuf) -> Result<impl Fn(&Project, f64) -> PendingSound> {
    let (retire, retired) = channel::<Player>();
    std::thread::Builder::new().name("preview-mix-cleanup".into()).spawn(move || {
        for player in retired { drop(player); }
    }).map_err(|e| e.to_string())?;
    let (tx, rx) = channel::<(Project, f64, Sender<Result<Option<PreviewSound>>>)>();
    std::thread::Builder::new().name("preview-mix".into()).spawn(move || {
        let mut mix = AudioMix::default();
        while let Ok(first) = rx.recv() {
            let (project, time, reply) = rx.try_iter().last().unwrap_or(first);
            let result = mix.spawn(&engine, &project, time, &scratch)
                .and_then(|child| child.map(|c| Player::prepare(c, 1.0)).transpose())
                .map(|player| player.map(|player| PreviewSound { player: Some(player), retire: retire.clone() }));
            let _ = reply.send(result);
        }
    }).map_err(|e| e.to_string())?;
    Ok(move |project: &Project, time| {
        let (reply, result) = channel();
        let _ = tx.send((project.clone(), time, reply));
        result
    })
}

/// Playing from `from`: the sound (if the project has any from there) is the
/// clock. Until it is heard the pictures go by the wall clock (the sound,
/// started late, joins where they are); they never step back.
struct Playback {
    from: f64,
    began: Instant,
    player: Option<PreviewSound>,
    pending: Option<PendingSound>,
    /// The last time given: the clock only moves forward.
    last: f64,
    elapsed: f64,
}

/// Follow the device gradually. Switching directly to the first device sample
/// can repeat several pictures when the device starts behind the wall clock.
fn advance_picture(last: f64, dt: f64, audio: Option<f64>) -> f64 {
    let predicted = last + dt;
    let Some(target) = audio else { return predicted };
    let error = target - predicted;
    // Correct ordinary clock jitter gently, but bound drift on real underruns.
    let adjusted = predicted + (error * (dt * 5.0).min(1.0)).clamp(-0.08 * dt, 0.08 * dt);
    adjusted.clamp(target - 0.15, target + 0.15).max(last)
}

/// Decoding time a frame may take; past it the nearest decoded pictures show
/// and decoding goes on with the next frame (scrubbing stays responsive).
const DECODE_BUDGET: Duration = Duration::from_millis(12);
/// Idle decoding ahead, between looks for news.
const PREFETCH_SLICE: Duration = Duration::from_millis(8);
/// Paused this long at one time, the sound from there is made ready to play.
const SETTLE: Duration = Duration::from_millis(150);

impl Playback {
    fn new(from: f64, pending: PendingSound) -> Self {
        Self { from, began: Instant::now(), player: None, pending: Some(pending), elapsed: 0.0, last: from }
    }

    fn poll_sound(&mut self, gain: f32) -> Result<()> {
        let Some(pending) = &self.pending else { return Ok(()) };
        let result = match pending.try_recv() {
            Ok(result) => result,
            Err(std::sync::mpsc::TryRecvError::Empty) => return Ok(()),
            Err(std::sync::mpsc::TryRecvError::Disconnected) => Err("Preview audio worker stopped".into()),
        };
        self.pending = None;
        if let Some(player) = result? {
            player.set_gain(gain);
            player.begin_at(self.began);
            self.player = Some(player);
        }
        Ok(())
    }

    fn now(&mut self) -> f64 {
        let elapsed = self.began.elapsed().as_secs_f64();
        let audio = self.player.as_ref()
            .filter(|p| !p.ended() && p.error().is_none())
            .and_then(|p| p.played())
            .map(|heard| self.from + heard);
        self.last = advance_picture(self.last, elapsed - self.elapsed, audio);
        self.elapsed = elapsed;
        self.last
    }
}

/// What the sound depends on: a project change touching it restarts the sound.
fn sound_key(p: &Project) -> String {
    sound_value(p).to_string()
}

/// The sound key without the volumes: equal keys here mean only volumes
/// changed (a slider being dragged).
fn sound_shape(p: &Project) -> String {
    fn strip(v: &mut serde_json::Value) {
        match v {
            serde_json::Value::Object(map) => {
                map.retain(|k, _| k != "volume" && !k.ends_with("Volume"));
                map.values_mut().for_each(strip);
            }
            serde_json::Value::Array(items) => items.iter_mut().for_each(strip),
            _ => {}
        }
    }
    let mut value = sound_value(p);
    strip(&mut value);
    value.to_string()
}

/// Volumes changing while playing restart the sound once they rest this long
/// (a dragged slider would otherwise restart it at every step).
const VOLUME_SETTLE: Duration = Duration::from_millis(250);

fn run(app: &AppHandle, hwnd: isize, engine: MediaEngine, scratch: PathBuf, rx: Receiver<Message>) -> Result<()> {
    let runtime = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()).ok_or("The GPU preview needs the bundled FFmpeg runtime")?;
    dogsc_gpu::load(runtime)?;
    let gpu = dogsc_gpu::Gpu::nvidia()?;
    let mut compositor = Compositor::new(gpu.clone());
    let prepare_sound = sound_worker(MediaEngine::new(&engine.ffmpeg, &engine.ffprobe), scratch.clone())?;
    dogsc_media::audio_out::warm_up();
    let mut surface: Option<dogsc_gpu::Surface> = None;
    let mut project: Option<Project> = None;
    let mut sound = String::new();
    let mut shape = String::new();
    // Playing: when to restart the sound for volumes that changed.
    let mut volume_restart: Option<Instant> = None;
    let (mut place, mut visible) = ((0.0, 0.0, 0u32, 0u32), false);
    let mut time = 0.0;
    let mut gain = 1.0f32;
    let mut playback: Option<Playback> = None;
    let mut session = 0_u64;
    // performance.timeOrigin + RAF timestamps share this epoch. Sample wall
    // time once so NTP or a manual clock change cannot move playback.
    let origin_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default().as_secs_f64() * 1000.0;
    let origin = Instant::now();
    let mut anchor = None;
    // Sound made ready while paused (its time and what it was mixed from):
    // pressing play there starts at once. `settle`: when the paused time last
    // changed, until the sound is made ready.
    let mut prepared: Option<(f64, String, PendingSound)> = None;
    let mut settle: Option<Instant> = None;
    let mut announced = false;
    let mut last_error = String::new();
    let mut monitor: Option<Monitor> = None;
    let mut quality = 1.0f64;
    // Whether the last frame drawn showed the right pictures, and whether
    // idle decoding ahead has more to do.
    let (mut exact, mut prefetching) = (true, false);
    // The frame every view shows, and its size.
    let mut frame: Option<(dogsc_gpu::ID3D11Texture2D, (u32, u32))> = None;
    // Keep edits pending while both views are hidden, and after configure fails.
    let mut reconfigure = true;
    let mut stats = PresentationStats::new(Instant::now());
    let publish = |stats: &mut PresentationStats, session, playing, time, exact,
                   main: &Option<dogsc_gpu::Surface>, monitor: &Option<Monitor>| {
        if let Some(sample) = stats.report(session, playing, time, exact, main.as_ref(),
            monitor.as_ref().and_then(|m| m.surface.as_ref())) {
            let _ = app.emit("gpu-preview-stats", sample);
        }
    };
    let mut cache_reported = Instant::now();
    let report_cache = |compositor: &mut Compositor, reported: &mut Instant, force: bool| {
        if force || reported.elapsed() >= Duration::from_millis(250) {
            let _ = app.emit("gpu-preview-cache", &compositor.cached_sources());
            *reported = Instant::now();
        }
    };
    loop {
        if project.is_some() && !reconfigure {
            report_cache(&mut compositor, &mut cache_reported, false);
        }
        // Start preparing sound even while paused video decoding is still busy.
        if playback.is_none() && prepared.is_none() && settle.is_some_and(|at| at.elapsed() >= SETTLE) {
            settle = None;
            if let Some(p) = &project {
                prepared = Some((time, sound.clone(), prepare_sound(p, time)));
            }
        }
        // Paused: wait for news. Playing: take what came and draw the next frame
        // (presenting waits for the display, which paces the loop).
        let mut messages = Vec::new();
        if playback.is_none() && !reconfigure && (!exact || prefetching) {
            // Paused with work left: the right picture still decoding (draw
            // again), or decoding ahead while idle. News comes first.
            messages.extend(rx.try_iter());
            if messages.is_empty() && exact {
                prefetching = compositor.prefetch(PREFETCH_SLICE).unwrap_or(false);
                report_cache(&mut compositor, &mut cache_reported, !prefetching);
                continue;
            }
        } else if playback.is_none() {
            let ready = prepared.is_none() && project.is_some();
            match settle.filter(|_| ready) {
                Some(at) => match rx.recv_timeout(SETTLE.saturating_sub(at.elapsed())) {
                    Ok(m) => messages.push(m),
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => return Err("GPU preview closed".into()),
                },
                None if project.is_some() && compositor.preparing_sources() => match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(m) => messages.push(m),
                    Err(RecvTimeoutError::Timeout) => continue, // Report newly prepared cache without rendering a paused frame.
                    Err(RecvTimeoutError::Disconnected) => return Err("GPU preview closed".into()),
                },
                None => messages.push(rx.recv().map_err(|_| "GPU preview closed".to_string())?),
            }
        } else if stats.needs_backoff() || !last_error.is_empty() {
            match rx.recv_timeout(Duration::from_millis(8)) {
                Ok(m) => messages.push(m),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err("GPU preview closed".into()),
            }
        } else {
            // Present(1) already waits for the compositor. A second nominal
            // 1 ms wait can consume ~15.6 ms and miss the next vertical blank.
            match rx.try_recv() {
                Ok(m) => messages.push(m),
                Err(std::sync::mpsc::TryRecvError::Empty) => {}
                Err(std::sync::mpsc::TryRecvError::Disconnected) => return Err("GPU preview closed".into()),
            }
        }
        messages.extend(rx.try_iter());
        let mut moved = false;
        for message in messages {
            match message {
                Message::Project(p, frame_time) => {
                    // One message owns the edited timeline and its trim frame;
                    // the viewer and monitor can never draw mismatched clocks.
                    if playback.is_none() {
                        if let Some(t) = frame_time {
                            time = t.clamp(0.0, p.output_duration());
                            settle = Some(Instant::now());
                        }
                    }
                    let key = sound_key(&p);
                    if key != sound {
                        let new_shape = sound_shape(&p);
                        let volumes_only = new_shape == shape;
                        (sound, shape) = (key, new_shape);
                        prepared = None;
                        settle = Some(Instant::now());
                        // Edits to what is heard restart the sound where it is;
                        // volumes once they rest.
                        if volumes_only && playback.is_some() {
                            volume_restart = Some(Instant::now() + VOLUME_SETTLE);
                        } else if let Some(current) = playback.as_mut().map(Playback::now) {
                            volume_restart = None;
                            playback = Some(Playback::new(current, prepare_sound(&p, current)));
                        }
                    }
                    moved |= project.is_none();
                    project = Some(*p);
                    reconfigure = true;
                }
                Message::Place { x, y, width, height, visible: shown } => {
                    place = (x, y, width, height);
                    visible = shown;
                    moved = true;
                }
                Message::Time(t) => {
                    // A scrub is an atomic pause + seek. Separate IPC pause/time
                    // calls may arrive in either order; never discard the target
                    // because the native playback clock has not paused yet.
                    if playback.is_some() {
                        publish(&mut stats, session, false, time, exact, &surface, &monitor);
                        stats = PresentationStats::new(Instant::now());
                    }
                    playback = None;
                    volume_restart = None;
                    time = project.as_ref().map_or(t.max(0.0), |p| t.clamp(0.0, p.output_duration()));
                    settle = Some(Instant::now());
                }
                Message::Play(from, id, requested) => {
                    session = id;
                    anchor = None;
                    stats = PresentationStats::new(requested);
                    playback = None; // stops the sound playing before
                    volume_restart = None;
                    if let Some(p) = &project {
                        time = from.clamp(0.0, p.output_duration());
                        let ready = prepared.take().filter(|(t, key, _)| (t - time).abs() < 1e-6 && *key == sound);
                        let pending = ready.map(|(_, _, pending)| pending).unwrap_or_else(|| prepare_sound(p,time));
                        playback = Some(Playback::new(time, pending));
                    } else {
                        let _ = app.emit("gpu-preview-time", json!({ "session": session, "time": from, "playing": false }));
                    }
                }
                Message::Pause => {
                    publish(&mut stats, session, false, time, exact, &surface, &monitor);
                    stats = PresentationStats::new(Instant::now());
                    volume_restart = None;
                    if let Some(mut p) = playback.take() {
                        time = p.now();
                        settle = Some(Instant::now());
                        let _ = app.emit("gpu-preview-time", json!({ "session": session, "time": time, "playing": false }));
                    }
                }
                Message::Gain(g) => {
                    gain = g;
                    if let Some(player) = playback.as_ref().and_then(|p| p.player.as_ref()) {
                        player.set_gain(g);
                    }
                }
                Message::Reset => {
                    let _ = app.emit("gpu-preview-cache", json!([]));
                    project = None;
                    playback = None;
                    prepared = None;
                    sound.clear();
                    shape.clear();
                    volume_restart = None;
                    announced = false;
                    last_error.clear();
                    settle = None;
                    exact = true;
                    prefetching = false;
                    reconfigure = true;
                    // Release the previous project's decoders and hide its last
                    // frame in both views when the last clip is removed/closed.
                    compositor = Compositor::new(gpu.clone());
                    frame = None;
                    if let Some(s) = &surface {
                        let _ = s.place(0.0, 0.0, false);
                    }
                    if let Some(m) = &mut monitor {
                        if let Some(s) = m.surface.take() {
                            let _ = s.place(0.0, 0.0, false);
                        }
                    }
                    let _ = app.emit("gpu-preview-idle", ());
                }
                Message::Monitor(view) => {
                    if let Some(m) = monitor.take() {
                        if let Some(s) = m.surface {
                            compositor.release_output(s.back_buffer());
                        }
                    }
                    monitor = view.map(|(hwnd, width, height)| Monitor { hwnd, size: (width, height), surface: None, announced: false });
                }
                Message::MonitorSize(width, height) => {
                    if let Some(m) = &mut monitor {
                        m.size = (width, height);
                    }
                }
                Message::Quality(scale) => quality = scale,
                Message::Stop => {
                    if let Some(surface) = &surface {
                        let _ = surface.place(0.0, 0.0, false);
                    }
                    return Ok(());
                }
            }
        }
        if prepared.as_ref().is_some_and(|(t, _, _)| (t - time).abs() > 1e-6) {
            prepared = None;
        }
        if volume_restart.is_some_and(|at| Instant::now() >= at) {
            volume_restart = None;
            if let (Some(p), Some(current)) = (&project, playback.as_mut().map(Playback::now)) {
                playback = Some(Playback::new(current, prepare_sound(p, current)));
            }
        }
        let mut timings = FrameTimes::default();
        let was_playing = playback.is_some();
        if let (Some(p), Some(play)) = (&project, &mut playback) {
            if let Err(error) = play.poll_sound(gain) {
                let _ = app.emit("gpu-preview-error-sound", error);
            }
            time = play.now();
            stats.sound(play.player.is_some(), play.player.as_ref().is_some_and(|p| p.played().is_some()));
            anchor = Some(DisplayAnchor::next(anchor, origin_ms + origin.elapsed().as_secs_f64() * 1000.0, time));
            let end = p.output_duration();
            if time >= end {
                time = end;
                playback = None;
            }
            let emitted = Instant::now();
            let _ = app.emit("gpu-preview-time", json!({ "session": session, "time": time, "playing": playback.is_some(), "anchor": anchor, "end": end }));
            timings.emit = emitted.elapsed();
        }
        let (x, y, width, height) = place;
        // Native move/resize events wake a paused monitor too. Measure again
        // here so a fast drag across DPI boundaries cannot leave a smaller
        // swap chain inside a larger black client area.
        if let Some(m) = &mut monitor {
            if let Ok(size) = dogsc_gpu::Surface::client_size(m.hwnd) {
                m.size = size;
            }
        }
        if project.is_none() {
            continue;
        }
        let main_on = visible && width >= 2 && height >= 2;
        let monitor_on = monitor.as_ref().is_some_and(|m| m.size.0 >= 2 && m.size.1 >= 2);
        if moved && !main_on {
            if let Some(surface) = &surface {
                let _ = surface.place(0.0, 0.0, false);
            }
        }
        if !main_on && !monitor_on {
            exact = true;
            prefetching = false;
            if playback.is_some() {
                std::thread::sleep(Duration::from_millis(15));
            }
            continue;
        }
        let monitor_size = monitor.as_ref().map(|m| m.size).unwrap_or((0, 0));
        let result = (|| -> Result<()> {
            if main_on && surface.is_none() {
                surface = Some(dogsc_gpu::Surface::new(&gpu, hwnd, width, height)?);
                moved = true;
            }
            if let (true, Some(target)) = (moved && main_on, &surface) {
                target.place(x as f32, y as f32, true)?;
            }
            let Some(p) = &project else { return Ok(()) };
            let views = [main_on.then_some((width, height)), monitor_on.then_some(monitor_size)];
            let size = preview_size(views.into_iter().flatten(), (p.width, p.height), quality);
            if frame.as_ref().is_none_or(|(_, s)| *s != size) {
                if let Some((old, _)) = frame.take() {
                    compositor.release_output(&old);
                }
                frame = Some((gpu.render_target(size.0, size.1)?, size));
                reconfigure = true;
            }
            if reconfigure {
                let started = Instant::now();
                compositor.configure(&engine, p, size.0, size.1, p.fps.round().max(1.0) as u32, &scratch)?;
                timings.configure = started.elapsed();
                reconfigure = false;
            }
            let picture = &frame.as_ref().unwrap().0;
            let begun = Instant::now();
            exact = compositor.render(time, dogsc_gpu::Output::Rgba(picture), Some(DECODE_BUDGET))?;
            timings.render = begun.elapsed();
            prefetching = exact && playback.is_none();
            if main_on {
                let target = surface.as_mut().unwrap();
                if (target.width, target.height) != (width, height) {
                    compositor.release_output(target.back_buffer());
                    target.resize(width, height)?;
                }
                compositor.blit(picture, target.back_buffer())?;
            }
            // The monitor window can go away at any moment: then it is dropped.
            if let Some(m) = monitor.as_mut().filter(|_| monitor_on) {
                let shown = (|| -> Result<()> {
                    if m.surface.is_none() {
                        let s = dogsc_gpu::Surface::new(&gpu, m.hwnd, m.size.0, m.size.1)?;
                        s.place(0.0, 0.0, true)?;
                        m.surface = Some(s);
                    }
                    let target = m.surface.as_mut().unwrap();
                    if (target.width, target.height) != m.size {
                        compositor.release_output(target.back_buffer());
                        target.resize(m.size.0, m.size.1)?;
                    }
                    compositor.blit(picture, target.back_buffer())?;
                    // Only one view waits for the display, or each frame would wait twice.
                    let presenting = Instant::now();
                    target.present(!main_on)?;
                    timings.present += presenting.elapsed();
                    timings.monitor = true;
                    Ok::<(), String>(())
                })();
                if let Err(error) = shown {
                    let _ = app.emit_to("monitor", "gpu-monitor-error", &error);
                    if let Some(s) = m.surface.take() {
                        compositor.release_output(s.back_buffer());
                    }
                    monitor = None;
                } else if !m.announced {
                    m.announced = true;
                    let _ = app.emit_to("monitor", "gpu-monitor-ready", ());
                }
            }
            if main_on {
                let presenting = Instant::now();
                surface.as_ref().unwrap().present(true)?;
                timings.present += presenting.elapsed();
                timings.main = true;
            }
            let presented = Instant::now();
            stats.record(presented, presented.duration_since(begun), &timings, exact);
            Ok(())
        })();
        if stats.due() || (was_playing && playback.is_none()) {
            publish(&mut stats, session, playback.is_some(), time, exact && result.is_ok(), &surface, &monitor);
        }
        match result {
            Ok(()) if !announced => {
                announced = true;
                last_error.clear();
                let _ = app.emit("gpu-preview-ready", json!({ "adapter": gpu.adapter }));
            }
            Err(error) => {
                // A later successful frame must announce recovery. Wait for
                // news instead of spinning on a failed paused frame.
                announced = false;
                exact = true;
                prefetching = false;
                if error != last_error {
                    last_error = error.clone();
                    let _ = app.emit("gpu-preview-error", error);
                }
            }
            _ => {}
        }
    }
}

/// The size of the frame every view shows (each letterboxes it): the
/// project's picture fitted into the largest view, never larger than the
/// project itself (its export), times `quality`; whole even pixels.
fn preview_size(views: impl Iterator<Item = (u32, u32)>, project: (u32, u32), quality: f64) -> (u32, u32) {
    let (pw, ph) = (project.0.max(2) as f64, project.1.max(2) as f64);
    let fitted = views
        .map(|(w, h)| (w as f64 / pw).min(h as f64 / ph))
        .fold(0.0f64, f64::max);
    let scale = fitted.min(1.0) * quality.clamp(0.125, 1.0);
    let even = |v: f64| ((v * scale / 2.0).round() as u32 * 2).max(2);
    (even(pw), even(ph))
}

#[cfg(test)]
mod size_tests {
    use super::{preview_size, project_message, Message, Project};
    #[test]
    fn display_anchor_preserves_picture_time_and_measures_native_speed() {
        use super::DisplayAnchor;
        let first = DisplayAnchor::next(None, 1000.0, 3.0);
        assert_eq!(first.rate, 1.0);
        let next = DisplayAnchor::next(Some(first), 1100.0, 3.095);
        assert_eq!(next.time, 3.095);
        assert!((next.rate - 0.95).abs() < 1e-9);
        assert_eq!(DisplayAnchor::next(Some(next), 1110.0, 5.0).rate, 1.08);
        assert_eq!(DisplayAnchor::next(None, 1110.0, 0.0).rate, 1.0);
    }
    #[test]
    fn sound_handoff_does_not_freeze_or_jump() {
        for offset in [-0.055, 0.045] {
            let mut time = 0.0;
            for i in 1..=120 {
                let wall = i as f64 / 60.0;
                let audio = (i >= 5).then_some(wall + offset);
                let next = super::advance_picture(time, 1.0 / 60.0, audio);
                assert!((0.015..0.019).contains(&(next - time)));
                time = next;
            }
            assert!((time - 2.0 - offset).abs() < 0.001);
            assert!((super::advance_picture(time, 0.016, None) - time - 0.016).abs() < 1e-8);
        }
    }

    #[test]
    fn playback_advances_while_sound_is_pending() {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut play = super::Playback::new(2.0, rx);
        play.began -= std::time::Duration::from_millis(80);
        play.poll_sound(1.0).unwrap();
        assert!(play.now() >= 2.08);
        tx.send(Ok(None)).unwrap();
        play.poll_sound(1.0).unwrap();
        assert!(play.pending.is_none() && play.now() >= 2.08);
    }

    #[test]
    fn empty_and_closed_projects_reset_preview_and_populated_projects_resume() {
        let mut project = Project::new("Preview", "fixture.mp4", 10.0, 1920, 1080, 30.0);
        assert!(matches!(project_message(Some(project.clone())), Message::Project(_, _)));
        let segments = std::mem::take(&mut project.segments);
        assert!(matches!(project_message(Some(project.clone())), Message::Reset));
        assert!(matches!(project_message(None), Message::Reset));
        project.segments = segments;
        assert!(matches!(project_message(Some(project.clone())), Message::Project(_, _)));
        // Even a nonempty list can round to zero output frames.
        project.segments[0].source_duration = 0.001;
        assert!(matches!(project_message(Some(project)), Message::Reset));
    }
    #[test]
    fn preview_fits_the_project_and_never_exceeds_it() {
        // 2K project on a 4K monitor: drawn at 2K, not 4K.
        assert_eq!(preview_size([(3840, 2160)].into_iter(), (2560, 1440), 1.0), (2560, 1440));
        // 16:9 project on a 16:10 fullscreen: 16:9, letterboxed.
        assert_eq!(preview_size([(2560, 1600)].into_iter(), (3840, 2160), 1.0), (2560, 1440));
        // The larger of the viewer and the monitor, at half quality.
        assert_eq!(preview_size([(960, 540), (1920, 1080)].into_iter(), (3840, 2160), 0.5), (960, 540));
    }
}
