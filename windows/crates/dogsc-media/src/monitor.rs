//! One capture producer, bounded latest-frame delivery to native HTTP preview and recording.
use crate::{MediaEngine, RecordingOptions, Region, Result};
use serde::{Deserialize, Serialize};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorOptions {
    pub source_id: String,
    pub source_kind: String,
    pub region: Option<Region>,
    pub fps: u32,
    /// Further whole displays shown (and recorded) next to the main one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screens: Vec<String>,
}
impl From<&RecordingOptions> for MonitorOptions {
    fn from(v: &RecordingOptions) -> Self {
        Self {
            source_id: v.source_id.clone(),
            source_kind: v.source_kind.clone(),
            region: v.region.clone(),
            fps: v.fps,
            screens: v.screens.clone(),
        }
    }
}
impl MonitorOptions {
    /// Same main capture; the further displays may differ.
    fn same_source(&self, other: &Self) -> bool {
        self.source_id == other.source_id
            && self.source_kind == other.source_kind
            && self.region == other.region
            && self.fps == other.fps
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorStatus {
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub backend: String,
    pub encoder: String,
    pub shared_capture: bool,
    pub fps: u32,
    pub state: String,
    pub error: Option<String>,
    pub frames: u64,
    pub preview_clients: usize,
    /// Screen group: the main display and the further displays laid out as
    /// they will be recorded (`url` above is the first tile).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub group: Option<MonitorGroup>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorGroup {
    pub width: u32,
    pub height: u32,
    pub tiles: Vec<MonitorTile>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorTile {
    pub id: String,
    pub name: String,
    pub url: String,
    pub width: u32,
    pub height: u32,
    /// Placement in the composed picture, in its pixels.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub error: Option<String>,
}
/// A further display of the live monitor, with its own preview stream. A
/// recording shares its capture.
pub(crate) struct MonitorScreen {
    pub id: String,
    pub name: String,
    pub desktop: (i32, i32, u32, u32),
    pub capture: Arc<DisplayCapture>,
    url: String,
    stop: Arc<AtomicBool>,
}
impl Drop for MonitorScreen {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}
pub(crate) struct Frame {
    /// BGRA rows (CPU pictures; empty for a GPU picture).
    pub pixels: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// The picture in video memory (captures): recorded without leaving it.
    pub gpu: Option<GpuPicture>,
}

/// A captured picture in a texture of the capture device (BGRA, the frame's size).
#[cfg(windows)]
pub(crate) struct GpuPicture {
    pub texture: dogsc_gpu::ID3D11Texture2D,
    pub context: Arc<GpuContext>,
}
#[cfg(not(windows))]
pub(crate) struct GpuPicture;

// The texture is only used on its device, whose calls are thread-safe
// (multithread-protected) and whose drawing is serialized by `Gpu::lock`.
#[cfg(windows)]
unsafe impl Send for GpuPicture {}
#[cfg(windows)]
unsafe impl Sync for GpuPicture {}

/// The device screen captures, conversion and recording share, and its
/// converter (one for the process).
#[cfg(windows)]
pub(crate) struct GpuContext {
    pub gpu: dogsc_gpu::Gpu,
    pub converter: dogsc_gpu::capture::Converter,
}
#[cfg(windows)]
unsafe impl Send for GpuContext {}
#[cfg(windows)]
unsafe impl Sync for GpuContext {}

#[cfg(windows)]
pub(crate) fn gpu_context() -> Result<Arc<GpuContext>> {
    static CONTEXT: std::sync::OnceLock<Arc<GpuContext>> = std::sync::OnceLock::new();
    if let Some(context) = CONTEXT.get() {
        return Ok(context.clone());
    }
    let gpu = dogsc_gpu::Gpu::nvidia()?;
    let converter = dogsc_gpu::capture::Converter::new(&gpu)?;
    Ok(CONTEXT.get_or_init(|| Arc::new(GpuContext { gpu, converter })).clone())
}

impl Frame {
    /// The picture as BGRA rows at most `edge` pixels on its longer side
    /// (a GPU picture is shrunk on the GPU and read back).
    fn cpu(&self, edge: u32) -> Result<std::borrow::Cow<'_, Frame>> {
        #[cfg(windows)]
        if let Some(picture) = &self.gpu {
            let (pixels, width, height) = picture.context.converter.shrink(&picture.context.gpu, &picture.texture, edge)?;
            return Ok(std::borrow::Cow::Owned(Frame { pixels, width, height, gpu: None }));
        }
        let _ = edge;
        Ok(std::borrow::Cow::Borrowed(self))
    }
}

impl Clone for Frame {
    /// A CPU copy (only CPU pictures are cloned).
    fn clone(&self) -> Self {
        Frame { pixels: self.pixels.clone(), width: self.width, height: self.height, gpu: None }
    }
}
#[derive(Default)]
pub(crate) struct Latest {
    pub frame: Option<Arc<Frame>>,
    pub count: u64,
    pub error: Option<String>,
    /// Window capture: on-screen part of the window (relative to its visible
    /// frame) that the latest frame shows. Off-screen parts are cropped away.
    pub view: Option<(u32, u32, u32, u32)>,
    /// While recording, the view is frozen so every frame keeps one size.
    pub lock_view: bool,
    /// Frame-time grid (origin, period in seconds) shared with the recording
    /// feeder. Capture keeps the first frame of every grid slot, so each
    /// output frame gets a fresh picture instead of drifting between clocks.
    pub grid: Option<(Instant, f64)>,
    /// Grid origin and slot of `frame`.
    pub slot: Option<(Instant, i64)>,
    /// Frames kept by the capture handler and their processing time.
    pub stats: CaptureStats,
}
#[derive(Default, Clone, Copy)]
pub(crate) struct CaptureStats {
    pub frames: u64,
    pub handler_ms_total: f64,
    pub handler_ms_max: f64,
}
pub(crate) struct MonitorSession {
    pub options: MonitorOptions,
    pub latest: Arc<Mutex<Latest>>,
    status: MonitorStatus,
    stop: Arc<AtomicBool>,
    clients: Arc<AtomicUsize>,
    #[cfg(windows)]
    capture: Option<wgc::Control>,
    /// Name and desktop rectangle of the main display (screen groups only).
    main: (String, (i32, i32, u32, u32)),
    pub screens: Vec<MonitorScreen>,
}
impl Drop for MonitorSession {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        #[cfg(windows)]
        if let Some(c) = self.capture.take() {
            let _ = c.stop();
        }
    }
}
impl MonitorSession {
    pub(crate) fn status(&self) -> MonitorStatus {
        let mut s = self.status.clone();
        if let Ok(latest) = self.latest.lock() {
            s.frames = latest.count;
            s.error = latest.error.clone();
            if let Some(frame) = &latest.frame {
                s.width = frame.width;
                s.height = frame.height;
            }
        }
        #[cfg(windows)]
        if self.capture.as_ref().is_some_and(|c| c.is_finished()) && s.error.is_none() {
            s.error = Some("Capture source closed or capture thread stopped".into());
        }
        #[cfg(windows)]
        if let Some(hwnd) = self
            .options
            .source_id
            .strip_prefix("window:")
            .and_then(|v| v.parse::<usize>().ok())
        {
            #[link(name = "user32")]
            unsafe extern "system" {
                fn IsWindow(hwnd: *mut std::ffi::c_void) -> i32;
                fn IsIconic(hwnd: *mut std::ffi::c_void) -> i32;
            }
            if unsafe { IsWindow(hwnd as *mut _) == 0 || IsIconic(hwnd as *mut _) != 0 } {
                s.error = Some(
                    "Selected window is closed or minimized; end recording and reselect a visible source"
                        .into(),
                );
            }
        }
        if let Some(error) = &s.error {
            if let Ok(mut latest) = self.latest.lock() {
                latest.error = Some(error.clone());
            }
        }
        s.state = if s.error.is_some() { "error" } else { "live" }.into();
        s.preview_clients = self.clients.load(Ordering::Relaxed);
        s.group = self.group(&s);
        s
    }
}
/// A capture of one additional display for a screen-group recording. It is
/// separate from the shared monitor (which also feeds the live preview).
pub(crate) struct DisplayCapture {
    pub latest: Arc<Mutex<Latest>>,
    pub width: u32,
    pub height: u32,
    #[cfg(windows)]
    control: Option<wgc::Control>,
}
impl DisplayCapture {
    /// Capture stopped or the display reported an error.
    pub fn error(&self) -> Option<String> {
        let error = self.latest.lock().ok().and_then(|l| l.error.clone());
        #[cfg(windows)]
        if error.is_none() && self.control.as_ref().is_some_and(|c| c.is_finished()) {
            return Some("Display capture stopped".into());
        }
        error
    }
}
impl Drop for DisplayCapture {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(control) = self.control.take() {
            let _ = control.stop();
        }
    }
}
impl MonitorSession {
    fn group(&self, main: &MonitorStatus) -> Option<MonitorGroup> {
        if self.screens.is_empty() {
            return None;
        }
        let captured: Vec<_> = std::iter::once(dogsc_core::CapturedScreen {
            name: self.main.0.clone(),
            source_path: String::new(),
            desktop: self.main.1,
            width: main.width & !1,
            height: main.height & !1,
        })
        .chain(self.screens.iter().map(|s| dogsc_core::CapturedScreen {
            name: s.name.clone(),
            source_path: String::new(),
            desktop: s.desktop,
            width: s.capture.width & !1,
            height: s.capture.height & !1,
        }))
        .collect();
        let (tiles, width, height) = dogsc_core::layout_screens(&captured, 0.0);
        let ids = std::iter::once((self.options.source_id.clone(), main.url.clone(), None))
            .chain(self.screens.iter().map(|s| (s.id.clone(), s.url.clone(), s.capture.error())));
        Some(MonitorGroup {
            width,
            height,
            tiles: tiles
                .into_iter()
                .zip(ids)
                .map(|(t, (id, url, error))| MonitorTile {
                    id,
                    name: t.name,
                    url,
                    width: t.width,
                    height: t.height,
                    x: t.x,
                    y: t.y,
                    w: t.w,
                    h: t.h,
                    error,
                })
                .collect(),
        })
    }
}
impl MediaEngine {
    /// Captures and preview streams of the further displays in `options`,
    /// reusing working ones from `old`.
    fn monitor_screens(&mut self, options: &MonitorOptions, mut old: Vec<MonitorScreen>) -> Result<Vec<MonitorScreen>> {
        let mut screens: Vec<MonitorScreen> = vec![];
        if options.screens.is_empty() {
            return Ok(screens);
        }
        if options.source_kind != "display" || options.region.is_some() {
            return Err("Only whole displays can be recorded together".into());
        }
        if options.screens.len() > 3 {
            return Err("Up to four displays can be recorded together".into());
        }
        let sources = self.list_sources()?;
        for id in &options.screens {
            if id == &options.source_id || screens.iter().any(|s| &s.id == id) {
                return Err("Invalid display selection for a multi-screen recording".into());
            }
            if let Some(k) = old.iter().position(|s| &s.id == id && s.capture.error().is_none()) {
                screens.push(old.remove(k));
                continue;
            }
            let source = sources
                .iter()
                .find(|s| &s.id == id && s.kind == "display")
                .ok_or("A selected display is no longer available")?;
            let capture = Arc::new(self.start_display_capture(id, options.fps)?);
            let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
            let token = dogsc_core::new_id();
            let url = format!(
                "http://127.0.0.1:{}/{token}/stream.mjpg",
                listener.local_addr().map_err(|e| e.to_string())?.port()
            );
            let stop = Arc::new(AtomicBool::new(false));
            serve(
                listener,
                format!("/{token}/stream.mjpg"),
                capture.latest.clone(),
                stop.clone(),
                Arc::new(AtomicUsize::new(0)),
            );
            screens.push(MonitorScreen {
                id: source.id.clone(),
                name: source.name.clone(),
                desktop: (source.x, source.y, source.width, source.height),
                capture,
                url,
                stop,
            });
        }
        Ok(screens)
    }
    /// Start capturing a whole display and wait for its first frame.
    pub(crate) fn start_display_capture(&mut self, source_id: &str, fps: u32) -> Result<DisplayCapture> {
        let source = self
            .list_sources()?
            .into_iter()
            .find(|s| s.id == source_id && s.kind == "display")
            .ok_or("A selected display is no longer available")?;
        let options = MonitorOptions { source_id: source.id.clone(), source_kind: "display".into(), region: None, fps, screens: vec![] };
        let latest = Arc::new(Mutex::new(Latest::default()));
        #[cfg(not(windows))]
        {
            let _ = (options, latest);
            return Err("Windows Graphics Capture requires Windows".into());
        }
        #[cfg(windows)]
        {
            let capture = wgc::start(&options, source.x, source.y, latest.clone())?;
            let deadline = Instant::now() + Duration::from_secs(6);
            while latest.lock().unwrap().frame.is_none() {
                if capture.is_finished() || Instant::now() > deadline {
                    let error = latest.lock().unwrap().error.clone();
                    let _ = capture.stop();
                    return Err(error.unwrap_or_else(|| format!("{} produced no frame", source.name)));
                }
                thread::sleep(Duration::from_millis(20));
            }
            let frame = latest.lock().unwrap().frame.clone().unwrap();
            Ok(DisplayCapture { latest, width: frame.width, height: frame.height, control: Some(capture) })
        }
    }
    pub fn start_monitor(&mut self, options: MonitorOptions) -> Result<MonitorStatus> {
        self.release_monitor_after_recording = false;
        let recording = self
            .recording_status()
            .is_some_and(|s| s.state == "recording");
        if let Some(m) = &self.monitor {
            if m.options.same_source(&options) && m.status().error.is_none() {
                let settled = m.options.screens == options.screens
                    && m.screens.iter().all(|s| s.capture.error().is_none());
                if settled {
                    return Ok(m.status());
                }
                if recording {
                    return Err("Pause recording before changing the capture source".into());
                }
                // Only the further displays change: the main capture keeps running.
                let old = std::mem::take(&mut self.monitor.as_mut().unwrap().screens);
                let screens = self.monitor_screens(&options, old);
                let m = self.monitor.as_mut().unwrap();
                m.options.screens.clear();
                m.screens = screens?;
                m.options = options;
                return Ok(m.status());
            }
        }
        if recording {
            return Err("Pause recording before changing the capture source".into());
        }
        if !(1..=120).contains(&options.fps) {
            return Err("Monitor FPS must be between 1 and 120".into());
        }
        let source = self
            .list_sources()?
            .into_iter()
            .find(|s| s.id == options.source_id)
            .ok_or("Selected capture source no longer exists")?;
        if let Some(r) = &options.region {
            if source.kind == "window"
                || r.width < 2
                || r.height < 2
                || r.x < source.x
                || r.y < source.y
                || i64::from(r.x) + i64::from(r.width)
                    > i64::from(source.x) + i64::from(source.width)
                || i64::from(r.y) + i64::from(r.height)
                    > i64::from(source.y) + i64::from(source.height)
            {
                return Err("Region must be inside the selected display".into());
            }
        }
        // Keep the previous source alive until replacement successfully starts.
        let latest = Arc::new(Mutex::new(Latest::default()));
        #[cfg(windows)]
        let capture = wgc::start(&options, source.x, source.y, latest.clone())?;
        #[cfg(not(windows))]
        return Err("Windows Graphics Capture requires Windows".into());
        #[cfg(windows)]
        {
            let deadline = Instant::now() + Duration::from_secs(6);
            while latest.lock().unwrap().frame.is_none() {
                if capture.is_finished() || Instant::now() > deadline {
                    let source_error = latest.lock().unwrap().error.clone();
                    let _ = capture.stop();
                    return Err(source_error.unwrap_or_else(|| "Windows Graphics Capture produced no frame; source may be minimized, protected, or unavailable".into()));
                }
                thread::sleep(Duration::from_millis(20));
            }
            let frame = latest.lock().unwrap().frame.clone().unwrap();
            // Further displays at the same rate keep their captures.
            let old = match self.monitor.as_mut() {
                Some(m) if m.options.fps == options.fps => std::mem::take(&mut m.screens),
                _ => vec![],
            };
            let screens = match self.monitor_screens(&options, old) {
                Ok(screens) => screens,
                Err(error) => {
                    let _ = capture.stop();
                    return Err(error);
                }
            };
            // Recordings encode on the GPU (NVENC), from the captured textures.
            let encoder = String::from("h264_nvenc (GPU)");
            let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
            let token = dogsc_core::new_id();
            let url = format!(
                "http://127.0.0.1:{}/{token}/stream.mjpg",
                listener.local_addr().map_err(|e| e.to_string())?.port()
            );
            let stop = Arc::new(AtomicBool::new(false));
            let clients = Arc::new(AtomicUsize::new(0));
            serve(
                listener,
                format!("/{token}/stream.mjpg"),
                latest.clone(),
                stop.clone(),
                clients.clone(),
            );
            let status = MonitorStatus {
                url,
                width: frame.width,
                height: frame.height,
                backend: "Windows Graphics Capture (GPU, zero copy)".into(),
                encoder,
                shared_capture: true,
                fps: options.fps,
                state: "live".into(),
                error: None,
                frames: 0,
                preview_clients: 0,
                group: None,
            };
            self.monitor = Some(MonitorSession {
                options,
                latest,
                status,
                stop,
                clients,
                capture: Some(capture),
                main: (source.name.clone(), (source.x, source.y, source.width, source.height)),
                screens,
            });
            Ok(self.monitor.as_ref().unwrap().status())
        }
    }
    /// Freeze (or release) the cropped window view so a recording part keeps
    /// one frame size even if the window is dragged further on/off screen.
    pub(crate) fn lock_window_view(&self, lock: bool) {
        if let Some(m) = &self.monitor {
            if let Ok(mut latest) = m.latest.lock() {
                latest.lock_view = lock;
            }
        }
    }
    pub fn stop_monitor(&mut self) -> Result<()> {
        if self
            .recording_status()
            .is_some_and(|s| s.state == "recording")
        {
            self.release_monitor_after_recording = true;
            return Ok(());
        }
        self.monitor.take();
        Ok(())
    }
    pub fn monitor_status(&self) -> Option<MonitorStatus> {
        self.monitor.as_ref().map(MonitorSession::status)
    }
}
fn serve(
    listener: TcpListener,
    path: String,
    latest: Arc<Mutex<Latest>>,
    stop: Arc<AtomicBool>,
    clients: Arc<AtomicUsize>,
) {
    let _ = listener.set_nonblocking(true);
    thread::spawn(move || {
        while !stop.load(Ordering::Acquire) {
            match listener.accept() {
                Ok((stream, _)) => {
                    if clients.load(Ordering::Relaxed) >= 4 {
                        continue;
                    }
                    let (path, latest, stop, clients) =
                        (path.clone(), latest.clone(), stop.clone(), clients.clone());
                    thread::spawn(move || {
                        let _ = stream_client(stream, &path, latest, stop, clients);
                    });
                }
                Err(_) => thread::sleep(Duration::from_millis(20)),
            }
        }
    });
}
fn stream_client(
    mut stream: TcpStream,
    path: &str,
    latest: Arc<Mutex<Latest>>,
    stop: Arc<AtomicBool>,
    clients: Arc<AtomicUsize>,
) -> std::io::Result<()> {
    // Accepted sockets inherit the listener's nonblocking mode on Windows.
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(2)))?;
    let mut request = [0u8; 8192];
    let len = stream.read(&mut request)?;
    let request = String::from_utf8_lossy(&request[..len]);
    if request.lines().next() != Some(&format!("GET {path} HTTP/1.1")) {
        stream.write_all(
            b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        )?;
        return Ok(());
    }
    clients.fetch_add(1, Ordering::Relaxed);
    struct Client(Arc<AtomicUsize>);
    impl Drop for Client {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::Relaxed);
        }
    }
    let _client = Client(clients);
    stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=dogsc-frame\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n")?;
    stream.set_read_timeout(Some(Duration::from_millis(1)))?;
    let mut previous = 0;
    while !stop.load(Ordering::Acquire) {
        let mut probe = [0u8; 1];
        match stream.peek(&mut probe) {
            Ok(0) => break,
            Err(error)
                if !matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                break
            }
            _ => {}
        }
        let tick = std::time::Instant::now();
        let (frame, count, error) = {
            let guard = latest.lock().unwrap();
            (guard.frame.clone(), guard.count, guard.error.is_some())
        };
        if error {
            break;
        }
        if count != previous {
            if let Some(frame) = frame {
                let small = frame.cpu(PREVIEW_MAX_EDGE).map_err(std::io::Error::other)?;
                let jpeg = preview_jpeg(&small).map_err(std::io::Error::other)?;
                write!(
                    stream,
                    "--dogsc-frame\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n",
                    jpeg.len()
                )?;
                stream.write_all(&jpeg)?;
                stream.write_all(b"\r\n")?;
                previous = count;
            }
        }
        // Pace at ~30 fps including the encode time, so a sharper frame does not lower the rate.
        thread::sleep(Duration::from_millis(33).saturating_sub(tick.elapsed()).max(Duration::from_millis(4)));
    }
    Ok(())
}
/// Longest edge of the live preview stream. Larger sources are averaged down.
const PREVIEW_MAX_EDGE: u32 = 1600;
const PREVIEW_QUALITY: u8 = 82;

/// Area-averaged downscale to RGB. Nearest-neighbour sampling made text and
/// thin UI lines shimmer and alias in the live view.
pub(crate) fn preview_rgb(frame: &Frame, max_edge: u32) -> (Vec<u8>, u32, u32) {
    let (sw, sh) = (frame.width.max(1), frame.height.max(1));
    let scale = (f64::from(max_edge) / f64::from(sw.max(sh))).min(1.0);
    let width = ((f64::from(sw) * scale).round() as u32).max(1);
    let height = ((f64::from(sh) * scale).round() as u32).max(1);
    let mut rgb = Vec::with_capacity((width * height * 3) as usize);
    if width == sw && height == sh {
        for pixel in frame.pixels.chunks_exact(4).take((sw * sh) as usize) {
            rgb.extend_from_slice(&[pixel[2], pixel[1], pixel[0]]);
        }
        return (rgb, width, height);
    }
    let stride = sw as usize * 4;
    for y in 0..height {
        let y0 = (u64::from(y) * u64::from(sh) / u64::from(height)) as usize;
        let y1 = ((u64::from(y + 1) * u64::from(sh) / u64::from(height)) as usize).max(y0 + 1);
        for x in 0..width {
            let x0 = (u64::from(x) * u64::from(sw) / u64::from(width)) as usize;
            let x1 = ((u64::from(x + 1) * u64::from(sw) / u64::from(width)) as usize).max(x0 + 1);
            let (mut r, mut g, mut b) = (0u32, 0u32, 0u32);
            for row in y0..y1 {
                let line = &frame.pixels[row * stride + x0 * 4..row * stride + x1 * 4];
                for pixel in line.chunks_exact(4) {
                    b += u32::from(pixel[0]);
                    g += u32::from(pixel[1]);
                    r += u32::from(pixel[2]);
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            rgb.extend_from_slice(&[((r + n / 2) / n) as u8, ((g + n / 2) / n) as u8, ((b + n / 2) / n) as u8]);
        }
    }
    (rgb, width, height)
}

fn preview_jpeg(frame: &Frame) -> Result<Vec<u8>> {
    let (rgb, width, height) = preview_rgb(frame, PREVIEW_MAX_EDGE);
    let mut out = Vec::new();
    jpeg_encoder::Encoder::new(&mut out, PREVIEW_QUALITY)
        .encode(&rgb, width as u16, height as u16, jpeg_encoder::ColorType::Rgb)
        .map_err(|e| e.to_string())?;
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn preview_encode_cost() {
        for (w, h) in [(1920u32, 1080u32), (2560, 1440), (3840, 2160)] {
            let pixels: Vec<u8> = (0..w * h * 4).map(|i| (i * 7 % 251) as u8).collect();
            let frame = Frame { pixels, width: w, height: h, gpu: None };
            let start = std::time::Instant::now();
            for _ in 0..10 { preview_jpeg(&frame).unwrap(); }
            println!("{w}x{h}: {:.1} ms/frame", start.elapsed().as_secs_f64() * 100.0);
        }
    }

    #[test]
    fn preview_downscale_averages_and_keeps_aspect() {
        // 4×2 BGRA: left half black, right half white; scaled to 2×1 by area averaging.
        let mut pixels = Vec::new();
        for _ in 0..2 {
            for x in 0..4 {
                let v = if x < 2 { 0 } else { 255 };
                pixels.extend_from_slice(&[v, v, v, 255]);
            }
        }
        let frame = Frame { pixels, width: 4, height: 2, gpu: None };
        let (rgb, w, h) = preview_rgb(&frame, 2);
        assert_eq!((w, h), (2, 1));
        assert_eq!(rgb, vec![0, 0, 0, 255, 255, 255]);
        // A thin one-pixel line survives as grey instead of vanishing.
        let mut pixels = vec![0u8; 4 * 4 * 4];
        for y in 0..4 { pixels[(y * 4 + 1) * 4..(y * 4 + 1) * 4 + 3].copy_from_slice(&[255, 255, 255]); }
        let frame = Frame { pixels, width: 4, height: 4, gpu: None };
        let (rgb, w, _) = preview_rgb(&frame, 2);
        assert_eq!(w, 2);
        assert_eq!(rgb[0], 128, "half of each 2×2 block is the white line");
        // Small sources are passed through unscaled; BGRA becomes RGB.
        let frame = Frame { pixels: vec![10, 20, 30, 255], width: 1, height: 1, gpu: None };
        assert_eq!(preview_rgb(&frame, 1600), (vec![30, 20, 10], 1, 1));
    }
    #[test]
    fn http_preview_requires_token_and_releases_disconnected_static_client() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        assert!(address.ip().is_loopback());
        let latest = Arc::new(Mutex::new(Latest {
            frame: Some(Arc::new(Frame {
                pixels: [40, 100, 220, 255].repeat(16 * 12),
                width: 16,
                height: 12,
                gpu: None,
            })),
            count: 1,
            error: None,
            ..Default::default()
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let clients = Arc::new(AtomicUsize::new(0));
        serve(
            listener,
            "/secret/stream.mjpg".into(),
            latest,
            stop.clone(),
            clients.clone(),
        );
        let mut invalid = TcpStream::connect(address).unwrap();
        invalid
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        invalid
            .write_all(b"GET /bad/stream.mjpg HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .unwrap();
        let mut buf = [0; 4096];
        let n = invalid.read(&mut buf).unwrap();
        assert!(String::from_utf8_lossy(&buf[..n]).contains("404"));
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        stream
            .write_all(b"GET /secret/stream.mjpg HTTP/1.1\r\nHost: localhost\r\n\r\n")
            .unwrap();
        let mut bytes = vec![];
        while !bytes.windows(2).any(|w| w == [255, 217]) {
            let n = stream.read(&mut buf).unwrap();
            assert!(n > 0);
            bytes.extend_from_slice(&buf[..n]);
        }
        assert!(String::from_utf8_lossy(&bytes[..100]).contains("multipart/x-mixed-replace"));
        assert_eq!(clients.load(Ordering::Relaxed), 1);
        drop(stream);
        let deadline = Instant::now() + Duration::from_secs(2);
        while clients.load(Ordering::Relaxed) != 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        stop.store(true, Ordering::Release);
        assert_eq!(clients.load(Ordering::Relaxed), 0);
    }
}
/// Index of the grid slot containing `now` (slot 0 starts at `origin`).
pub(crate) fn grid_slot(origin: Instant, period: f64, now: Instant) -> i64 {
    match now.checked_duration_since(origin) {
        Some(elapsed) => (elapsed.as_secs_f64() / period).floor() as i64,
        None => -1,
    }
}
#[cfg(windows)]
mod wgc {
    use super::*;
    use dogsc_gpu::capture::{Capture, PictureRing, Target};
    /// A running capture: stops when stopped or dropped.
    pub(super) struct Control {
        capture: Option<Capture>,
        closed: Arc<AtomicBool>,
    }
    impl Control {
        pub(super) fn stop(mut self) -> Result<()> {
            self.capture.take();
            Ok(())
        }
        pub(super) fn is_finished(&self) -> bool {
            self.closed.load(Ordering::Acquire)
        }
    }
    /// What one picture keeps of the captured texture: the region, the
    /// visible part of a window, or all of it.
    fn crop(
        latest: &Mutex<Latest>,
        region: Option<(u32, u32, u32, u32)>,
        window: Option<usize>,
        width: u32,
        height: u32,
    ) -> Result<(u32, u32, u32, u32)> {
        if let Some(region) = region {
            let (x, y, w, h) = region;
            if x + w > width || y + h > height {
                return Err("Capture region is outside the display".into());
            }
            return Ok(region);
        }
        if let Some(window) = window {
            let (x, y, w, h) = crate::sources::window_capture_crop(window, width, height)?;
            let (vx, vy, vw, vh) = {
                let mut latest = latest.lock().unwrap();
                match latest.view {
                    Some(view) if latest.lock_view => view,
                    _ => *latest.view.insert(crate::sources::window_view(window, w, h)),
                }
            };
            if vx + vw > w || vy + vh > h {
                return Err("Capture window shrank while recording; end recording and reselect the window".into());
            }
            crate::sources::set_window_view(window, (vx, vy, vw, vh));
            return Ok((x + vx, y + vy, vw, vh));
        }
        // The full visible window or display, matching source bounds and
        // pointer coordinates from DWMWA_EXTENDED_FRAME_BOUNDS.
        Ok((0, 0, width, height))
    }
    pub(super) fn start(
        options: &MonitorOptions,
        x: i32,
        y: i32,
        latest: Arc<Mutex<Latest>>,
    ) -> Result<Control> {
        let context = gpu_context()?;
        let window: Option<usize> = options.source_id.strip_prefix("window:").and_then(|handle| handle.parse().ok());
        let region = options.region.as_ref().map(|r| ((r.x - x) as u32, (r.y - y) as u32, r.width, r.height));
        let target = match window {
            Some(handle) => Target::Window(handle as isize),
            None => {
                let index = options
                    .source_id
                    .strip_prefix("display:")
                    .ok_or("Invalid display")?
                    .parse::<usize>()
                    .map_err(|_| "Invalid display index")?;
                Target::Display(crate::sources::display_handle(index).ok_or("Selected display is no longer available")?)
            }
        };
        let fps = options.fps;
        let closed = Arc::new(AtomicBool::new(false));
        let (origin, mut kept_slot, mut ring, mut failed) = (Instant::now(), i64::MIN, PictureRing::default(), false);
        let (shared, device) = (latest.clone(), context.clone());
        let on_closed = {
            let (latest, closed) = (latest.clone(), closed.clone());
            move || {
                latest.lock().unwrap().error = Some("Capture source was closed".into());
                closed.store(true, Ordering::Release);
            }
        };
        let capture = Capture::start(
            &context.gpu,
            target,
            move |texture, width, height| {
                if failed {
                    return;
                }
                // Keep the first picture that arrives in each slot of the
                // frame grid (see Latest::grid).
                let now = Instant::now();
                let (origin, period) = shared.lock().unwrap().grid.unwrap_or((origin, 1.0 / f64::from(fps)));
                let slot = grid_slot(origin, period, now);
                if slot == kept_slot {
                    return;
                }
                kept_slot = slot;
                let started = Instant::now();
                let kept = crop(&shared, region, window, width, height)
                    .and_then(|(x, y, w, h)| ring.copy(&device.gpu, texture, (x, y, w, h)).map(|picture| (picture, w, h)));
                let mut latest = shared.lock().unwrap();
                match kept {
                    Ok((texture, width, height)) => {
                        latest.frame = Some(Arc::new(Frame { pixels: Vec::new(), width, height, gpu: Some(GpuPicture { texture, context: device.clone() }) }));
                        latest.slot = Some((origin, slot));
                        let elapsed = started.elapsed().as_secs_f64() * 1000.0;
                        latest.stats.frames += 1;
                        latest.stats.handler_ms_total += elapsed;
                        latest.stats.handler_ms_max = latest.stats.handler_ms_max.max(elapsed);
                        latest.count += 1;
                    }
                    Err(error) => {
                        latest.error = Some(error);
                        failed = true;
                    }
                }
            },
            on_closed,
        )?;
        Ok(Control { capture: Some(capture), closed })
    }
}
