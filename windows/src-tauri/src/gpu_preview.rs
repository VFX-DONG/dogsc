//! The editor preview on the GPU: the export's compositor draws the frame at
//! the playhead into a swap chain under the main window's webview, where the
//! page leaves the preview area transparent. One thread owns the GPU, the
//! decoders and the sound; the page sends it the project, the preview
//! rectangle, the playhead and play/pause, and it draws the newest state at the
//! display's refresh rate. While playing, the sound card's clock is the time
//! (the pictures follow the sound) and the page is told where the playhead is.
use dogsc_core::Project;
use dogsc_media::{audio_out::Player, audio_stream::AudioMix, compositor::Compositor, MediaEngine};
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

enum Message {
    Project(Box<Project>),
    /// The preview rectangle in the window's client area, physical pixels.
    Place { x: f64, y: f64, width: u32, height: u32, visible: bool },
    /// Show this time (paused: the playhead or the hovered time).
    Time(f64),
    Play(f64),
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
pub fn gpu_status() -> serde_json::Value {
    static STATUS: std::sync::OnceLock<serde_json::Value> = std::sync::OnceLock::new();
    STATUS
        .get_or_init(|| match dogsc_gpu::Gpu::new() {
            Ok(gpu) => json!({ "nvidia": gpu.vendor == dogsc_gpu::NVIDIA, "adapter": gpu.adapter }),
            Err(error) => json!({ "nvidia": false, "adapter": "", "error": error }),
        })
        .clone()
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
pub fn gpu_preview_project(project: Project, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Project(Box::new(project)))
}

#[tauri::command]
pub fn gpu_preview_place(x: f64, y: f64, width: u32, height: u32, visible: bool, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Place { x, y, width, height, visible })
}

#[tauri::command]
pub fn gpu_preview_time(time: f64, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Time(time))
}

#[tauri::command]
pub fn gpu_preview_play(from: f64, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::Play(from))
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
pub fn gpu_preview_monitor(window: WebviewWindow, width: u32, height: u32, preview: State<'_, GpuPreview>) -> Result<()> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0))).map_err(|e| e.to_string())?;
    preview.send(Message::Monitor(Some((hwnd, width, height))))
}

#[tauri::command]
pub fn gpu_preview_monitor_size(width: u32, height: u32, preview: State<'_, GpuPreview>) -> Result<()> {
    preview.send(Message::MonitorSize(width, height))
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
    Ok(())
}

/// The monitor window showing the viewer's frame.
struct Monitor {
    hwnd: isize,
    size: (u32, u32),
    surface: Option<dogsc_gpu::Surface>,
}

/// Playing from `from`: the sound (if the project has any from there) is the
/// clock. Until it is heard the pictures go by the wall clock (the sound,
/// started late, joins where they are); they never step back.
struct Playback {
    from: f64,
    began: Instant,
    player: Option<Player>,
    /// The last time given: the clock only moves forward.
    last: f64,
    /// Once the sound has stopped (played out, failed, never came): the time
    /// then and when; the clock runs on from there by itself.
    alone: Option<(f64, Instant)>,
}

/// Longer than this without sound, the pictures go on by the wall clock.
const SOUND_GRACE: Duration = Duration::from_millis(1500);
/// Decoding time a frame may take; past it the nearest decoded pictures show
/// and decoding goes on with the next frame (scrubbing stays responsive).
const DECODE_BUDGET: Duration = Duration::from_millis(12);
/// Idle decoding ahead, between looks for news.
const PREFETCH_SLICE: Duration = Duration::from_millis(8);
/// Paused this long at one time, the sound from there is made ready to play.
const SETTLE: Duration = Duration::from_millis(150);

impl Playback {
    fn new(from: f64, player: Option<Player>) -> Self {
        let alone = player.is_none().then(|| (from, Instant::now()));
        Self { from, began: Instant::now(), player, alone, last: from }
    }

    fn now(&mut self) -> f64 {
        let t = self.clock().max(self.last);
        self.last = t;
        t
    }

    fn clock(&mut self) -> f64 {
        if let Some((t, at)) = self.alone {
            return t + at.elapsed().as_secs_f64();
        }
        let player = self.player.as_ref().unwrap();
        let heard = player.played();
        if player.ended() || player.error().is_some() {
            let t = self.from + heard.unwrap_or(0.0);
            self.alone = Some((t, Instant::now()));
            return t;
        }
        match heard {
            Some(heard) => self.from + heard,
            None if self.began.elapsed() < SOUND_GRACE => self.from + self.began.elapsed().as_secs_f64(),
            None => {
                let t = self.from + self.began.elapsed().as_secs_f64();
                self.alone = Some((t, Instant::now()));
                t
            }
        }
    }
}

/// What the sound depends on: a project change touching it restarts the sound.
fn sound_key(p: &Project) -> String {
    sound_value(p).to_string()
}

fn sound_value(p: &Project) -> serde_json::Value {
    let sources: Vec<_> = p.sources.iter().map(|s| (&s.id, &s.source_path, &s.audio)).collect();
    serde_json::to_value((&p.segments, &p.audio, &p.source_path, &sources, p.extra.get("music"))).unwrap_or_default()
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
    let mix = std::sync::Arc::new(Mutex::new(AudioMix::default()));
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
    // Sound made ready while paused (its time and what it was mixed from):
    // pressing play there starts at once. `settle`: when the paused time last
    // changed, until the sound is made ready.
    let mut prepared: Option<(f64, String, Player)> = None;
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
    // Frames drawn, their total and longest drawing time, since the last report.
    let mut stats = (0u32, 0.0f64, 0.0f64, Instant::now());
    let start_sound = |mix: &Mutex<AudioMix>, p: &Project, from: f64, gain: f32| -> Option<Player> {
        let spawned = mix.lock().map_err(|e| e.to_string()).and_then(|mut m| m.spawn(&engine, p, from, &scratch));
        match spawned {
            Ok(Some(child)) => match Player::start_late(child, gain) {
                Ok(player) => Some(player),
                Err(e) => {
                    let _ = app.emit("gpu-preview-error-sound", e);
                    None
                }
            },
            Ok(None) => None,
            Err(e) => {
                let _ = app.emit("gpu-preview-error-sound", e);
                None
            }
        }
    };
    loop {
        // Paused: wait for news. Playing: take what came and draw the next frame
        // (presenting waits for the display, which paces the loop).
        let mut messages = Vec::new();
        if playback.is_none() && (!exact || prefetching) {
            // Paused with work left: the right picture still decoding (draw
            // again), or decoding ahead while idle. News comes first.
            messages.extend(rx.try_iter());
            if messages.is_empty() && exact {
                prefetching = compositor.prefetch(PREFETCH_SLICE).unwrap_or(false);
                continue;
            }
        } else if playback.is_none() {
            let ready = prepared.is_none() && project.is_some();
            match settle.filter(|_| ready) {
                Some(at) => match rx.recv_timeout(SETTLE.saturating_sub(at.elapsed())) {
                    Ok(m) => messages.push(m),
                    Err(RecvTimeoutError::Timeout) => {
                        // Settled: get the sound from here ready, silently.
                        settle = None;
                        let p = project.as_ref().unwrap();
                        let spawned = mix.lock().map_err(|e| e.to_string()).and_then(|mut m| m.spawn(&engine, p, time, &scratch));
                        if let Ok(Some(child)) = spawned {
                            if let Ok(player) = Player::prepare(child, gain) {
                                prepared = Some((time, sound.clone(), player));
                            }
                        }
                        continue;
                    }
                    Err(RecvTimeoutError::Disconnected) => return Err("GPU preview closed".into()),
                },
                None => messages.push(rx.recv().map_err(|_| "GPU preview closed".to_string())?),
            }
        } else {
            match rx.recv_timeout(Duration::from_millis(1)) {
                Ok(m) => messages.push(m),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Err("GPU preview closed".into()),
            }
        }
        messages.extend(rx.try_iter());
        let (mut reconfigure, mut moved) = (false, false);
        for message in messages {
            match message {
                Message::Project(p) => {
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
                            playback = Some(Playback::new(current, start_sound(&mix, &p, current, gain)));
                        }
                        // Look at the files now, not when play is pressed.
                        let (warming, engine, project) = (mix.clone(), MediaEngine::new(&engine.ffmpeg, &engine.ffprobe), p.clone());
                        std::thread::spawn(move || {
                            if let Ok(mut m) = warming.lock() {
                                m.warm(&engine, &project);
                            }
                        });
                    }
                    project = Some(*p);
                    reconfigure = true;
                }
                Message::Place { x, y, width, height, visible: shown } => {
                    place = (x, y, width, height);
                    visible = shown;
                    moved = true;
                }
                Message::Time(t) => {
                    if playback.is_none() && t != time {
                        time = t;
                        settle = Some(Instant::now());
                    }
                }
                Message::Play(from) => {
                    playback = None; // stops the sound playing before
                    volume_restart = None;
                    if let Some(p) = &project {
                        time = from.clamp(0.0, p.output_duration());
                        let ready = prepared.take().filter(|(t, key, _)| (t - time).abs() < 1e-6 && *key == sound);
                        let player = match ready {
                            Some((_, _, player)) => {
                                player.begin();
                                Some(player)
                            }
                            None => start_sound(&mix, p, time, gain),
                        };
                        playback = Some(Playback::new(time, player));
                    }
                }
                Message::Pause => {
                    volume_restart = None;
                    if let Some(mut p) = playback.take() {
                        time = p.now();
                        settle = Some(Instant::now());
                        let _ = app.emit("gpu-preview-time", json!({ "time": time, "playing": false }));
                    }
                }
                Message::Gain(g) => {
                    gain = g;
                    if let Some((_, _, player)) = &prepared {
                        player.set_gain(g);
                    }
                    if let Some(player) = playback.as_ref().and_then(|p| p.player.as_ref()) {
                        player.set_gain(g);
                    }
                }
                Message::Reset => {
                    project = None;
                    playback = None;
                    prepared = None;
                    sound.clear();
                    shape.clear();
                    volume_restart = None;
                    announced = false;
                    last_error.clear();
                }
                Message::Monitor(view) => {
                    if let Some(m) = monitor.take() {
                        if let Some(s) = m.surface {
                            compositor.release_output(s.back_buffer());
                        }
                    }
                    monitor = view.map(|(hwnd, width, height)| Monitor { hwnd, size: (width, height), surface: None });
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
                playback = Some(Playback::new(current, start_sound(&mix, p, current, gain)));
            }
        }
        if let (Some(p), Some(play)) = (&project, &mut playback) {
            time = play.now();
            let end = p.output_duration();
            if time >= end {
                time = end;
                playback = None;
            }
            let _ = app.emit("gpu-preview-time", json!({ "time": time, "playing": playback.is_some() }));
        }
        let (x, y, width, height) = place;
        let main_on = visible && width >= 2 && height >= 2;
        let monitor_on = monitor.as_ref().is_some_and(|m| m.size.0 >= 2 && m.size.1 >= 2);
        if moved && !main_on {
            if let Some(surface) = &surface {
                let _ = surface.place(0.0, 0.0, false);
            }
        }
        if !main_on && !monitor_on {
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
                compositor.configure(&engine, p, size.0, size.1, p.fps.round().max(1.0) as u32, &scratch)?;
            }
            let picture = &frame.as_ref().unwrap().0;
            let begun = Instant::now();
            exact = compositor.render(time, dogsc_gpu::Output::Rgba(picture), Some(DECODE_BUDGET))?;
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
                    target.present(!main_on)
                })();
                if shown.is_err() {
                    if let Some(s) = m.surface.take() {
                        compositor.release_output(s.back_buffer());
                    }
                    monitor = None;
                }
            }
            if main_on {
                surface.as_ref().unwrap().present(true)?;
            }
            let drawn = begun.elapsed().as_secs_f64() * 1000.0;
            stats.0 += 1;
            stats.1 += drawn;
            stats.2 = stats.2.max(drawn);
            Ok(())
        })();
        if stats.3.elapsed().as_secs_f64() >= 1.0 {
            if stats.0 > 0 {
                let _ = app.emit("gpu-preview-stats", json!({ "frames": stats.0, "seconds": stats.3.elapsed().as_secs_f64(), "averageMs": stats.1 / stats.0 as f64, "maxMs": stats.2 }));
            }
            stats = (0, 0.0, 0.0, Instant::now());
        }
        match result {
            Ok(()) if project.is_some() && main_on && !announced => {
                announced = true;
                let _ = app.emit("gpu-preview-ready", json!({ "adapter": gpu.adapter }));
            }
            Err(error) if error != last_error => {
                last_error = error.clone();
                let _ = app.emit("gpu-preview-error", error);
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
    use super::preview_size;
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
