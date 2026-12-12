use crate::{
    capture_settings::CaptureSettings,
    commands::{commit_capture_settings_from_frame, AppState},
    workspace::Result,
};
use dogsc_media::{CaptureSource, Region};
use serde::Serialize;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, Copy, serde::Deserialize)]
pub struct PointerAnchor {
    pub x: f64,
    pub y: f64,
}

#[derive(Default)]
pub struct Controller {
    pub settings: Mutex<Option<CaptureSettings>>,
    pub snapshot: Mutex<Option<FrameState>>,
    running: AtomicBool,
    dragging: AtomicBool,
    lifecycle: Mutex<()>,
    dirty: AtomicBool,
}
impl Controller {
    pub fn is_dragging(&self) -> bool {
        self.dragging.load(Ordering::Acquire)
    }
    pub fn invalidate(&self) {
        self.dirty.store(true, Ordering::Release);
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameState {
    pub rect: Region,
    pub source_id: String,
    pub source_kind: String,
    pub source_name: String,
    pub locked: bool,
    pub recording_state: String,
    pub border_width: u32,
    pub corner_radius: f64,
}
fn rect(source: &CaptureSource) -> Region {
    Region {
        x: source.x,
        y: source.y,
        width: source.width,
        height: source.height,
    }
}
fn matches(a: &Region, b: &Region, tolerance: i64) -> bool {
    [
        (a.x as i64, b.x as i64),
        (a.y as i64, b.y as i64),
        (a.x as i64 + a.width as i64, b.x as i64 + b.width as i64),
        (a.y as i64 + a.height as i64, b.y as i64 + b.height as i64),
    ]
    .iter()
    .all(|(x, y)| (x - y).abs() <= tolerance)
}
pub fn recognize(
    settings: &CaptureSettings,
    bounds: Region,
    sources: &[CaptureSource],
    scale: f64,
) -> Result<CaptureSettings> {
    recognize_excluding(settings, bounds, sources, scale, None)
}
fn recognize_excluding(
    settings: &CaptureSettings,
    bounds: Region,
    sources: &[CaptureSource],
    scale: f64,
    excluded: Option<&str>,
) -> Result<CaptureSettings> {
    if bounds.width < 16 || bounds.height < 16 || !scale.is_finite() || scale <= 0.0 {
        return Err("录制区域过小或缩放无效。".into());
    }
    let tolerance = (8.0 * scale).round() as i64;
    let mut next = settings.clone();
    for kind in ["display", "window"] {
        if let Some(source) = sources.iter().find(|s| {
            s.kind == kind
                && excluded != Some(s.id.as_str())
                && matches(&bounds, &rect(s), tolerance)
        }) {
            next.source_id = source.id.clone();
            next.source_kind = kind.into();
            next.region = None;
            return Ok(next);
        }
    }
    let monitor = sources
        .iter()
        .find(|s| {
            s.kind == "display"
                && bounds.x >= s.x
                && bounds.y >= s.y
                && bounds.x as i64 + bounds.width as i64 <= s.x as i64 + s.width as i64
                && bounds.y as i64 + bounds.height as i64 <= s.y as i64 + s.height as i64
        })
        .ok_or("自定义录制区域必须完整位于一个显示器内。")?;
    next.source_id = monitor.id.clone();
    next.source_kind = "region".into();
    next.region = Some(Region {
        width: bounds.width & !1,
        height: bounds.height & !1,
        ..bounds
    });
    Ok(next)
}

/// Height of the band at a display's top edge that selects the whole display.
const DISPLAY_SNAP_BAND: f64 = 8.0;
/// Height of a window's title-bar band that selects the window.
const TITLE_SNAP_BAND: f64 = 40.0;

/// While the frame is moved, the pointer decides a dynamic snap target:
/// touching a display's top edge selects that display; resting on the title
/// bar of the topmost window under the pointer selects that window. Windows
/// arrive in z-order (topmost first), so a title bar hidden under another
/// window is never chosen. Coordinates are physical pixels.
pub(crate) fn snap_target(sources: &[CaptureSource], x: i32, y: i32, scale: f64) -> Option<&CaptureSource> {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let inside = |s: &CaptureSource| {
        let (x, y) = (i64::from(x), i64::from(y));
        x >= i64::from(s.x) && x < i64::from(s.x) + i64::from(s.width) && y >= i64::from(s.y) && y < i64::from(s.y) + i64::from(s.height)
    };
    let display_band = (DISPLAY_SNAP_BAND * scale).round() as i64;
    if let Some(display) = sources
        .iter()
        .find(|s| s.kind == "display" && inside(s) && i64::from(y) - i64::from(s.y) < display_band)
    {
        return Some(display);
    }
    let window = sources.iter().find(|s| s.kind == "window" && inside(s))?;
    let band = ((TITLE_SNAP_BAND * scale).round() as i64).min(i64::from(window.height) / 3);
    (i64::from(y) - i64::from(window.y) < band).then_some(window)
}

/// Leaving a whole display or window while moving starts from a frame at three
/// quarters of that size, keeping the grab point under the pointer, so the
/// region fits on one display instead of dragging a full-screen frame across.
fn unsnapped_frame(settings: &CaptureSettings, initial: &Region, grab: gesture::Point, direction: &str) -> Region {
    if direction != "Move" || settings.source_kind == "region" || initial.width < 64 || initial.height < 64 {
        return initial.clone();
    }
    let width = (initial.width * 3 / 4) & !1;
    let height = (initial.height * 3 / 4) & !1;
    let fraction = (f64::from(grab.x) - f64::from(initial.x)) / f64::from(initial.width);
    let top = (i64::from(grab.y) - i64::from(initial.y)).clamp(0, i64::from(height) - 1);
    Region {
        x: grab.x - (fraction.clamp(0.0, 1.0) * f64::from(width)).round() as i32,
        y: grab.y - top as i32,
        width,
        height,
    }
}

/// Settings for a snap target chosen during the gesture.
fn snapped_settings(settings: &CaptureSettings, target: &CaptureSource) -> CaptureSettings {
    let mut next = settings.clone();
    next.source_id = target.id.clone();
    next.source_kind = target.kind.clone();
    next.region = None;
    // Only whole displays form a screen group, and never with themselves.
    if target.kind == "display" {
        next.screens.retain(|id| id != &target.id);
    } else {
        next.screens.clear();
    }
    next
}

/// Explicit resizing must leave the old display/window even within snap tolerance.
/// Moving a free region still matches all current sources normally.
fn recognize_adjustment(
    settings: &CaptureSettings,
    bounds: Region,
    sources: &[CaptureSource],
    scale: f64,
    direction: &str,
) -> Result<CaptureSettings> {
    let resized = direction != "Move"
        && settings.source_kind != "region"
        && sources
            .iter()
            .find(|source| source.id == settings.source_id)
            .is_some_and(|source| bounds.width != source.width || bounds.height != source.height);
    recognize_excluding(
        settings,
        bounds,
        sources,
        scale,
        resized.then_some(settings.source_id.as_str()),
    )
}

pub fn adjustment_settings(
    settings: &CaptureSettings,
    source_id: &str,
    sources: &[CaptureSource],
) -> Result<CaptureSettings> {
    let monitor = sources
        .iter()
        .find(|source| source.id == source_id && source.kind == "display")
        .ok_or("请选择一个可用显示器。")?;
    if settings.source_kind == "region" && settings.source_id == source_id {
        settings.validate()?;
        return Ok(settings.clone());
    }
    let width = (monitor.width * 3 / 4) & !1;
    let height = (monitor.height * 3 / 4) & !1;
    let mut next = settings.clone();
    next.source_id = source_id.into();
    next.source_kind = "region".into();
    next.region = Some(Region {
        x: monitor.x + ((monitor.width - width) / 2) as i32,
        y: monitor.y + ((monitor.height - height) / 2) as i32,
        width,
        height,
    });
    next.validate()?;
    Ok(next)
}

fn ensure_adjustable(recording: bool, transitioning: bool) -> Result<()> {
    if recording || transitioning {
        Err("录制及暂停期间范围已锁定。".into())
    } else {
        Ok(())
    }
}

fn drag_hit(direction: &str) -> Result<usize> {
    match direction {
        "Move" => Ok(2),
        "West" => Ok(10),
        "East" => Ok(11),
        "North" => Ok(12),
        "NorthWest" => Ok(13),
        "NorthEast" => Ok(14),
        "South" => Ok(15),
        "SouthWest" => Ok(16),
        "SouthEast" => Ok(17),
        _ => Err("无效的调整方向。".into()),
    }
}

/// A drag preview never writes capture configuration or the last committed
/// snapshot. Keep the physical, unsnapped rectangle so the size badge follows
/// the native gesture even when it briefly crosses a monitor boundary.
fn drag_preview(
    settings: &CaptureSettings,
    bounds: Region,
    sources: &[CaptureSource],
    scale: f64,
    direction: &str,
    snapped: Option<&CaptureSource>,
) -> FrameState {
    let candidate = match snapped {
        Some(target) => Ok(snapped_settings(settings, target)),
        None => recognize_adjustment(settings, bounds.clone(), sources, scale, direction),
    };
    let corner_radius=candidate.as_ref().map(|v|v.resolved_corner_radius()).unwrap_or(0.0);
    let (source_id, source_kind, source_name) = match candidate {
        Ok(candidate) => {
            let name = if candidate.source_kind == "region" {
                "自定义区域".into()
            } else {
                sources
                    .iter()
                    .find(|source| source.id == candidate.source_id)
                    .map(|source| source.name.clone())
                    .unwrap_or_else(|| "录制范围".into())
            };
            (candidate.source_id, candidate.source_kind, name)
        }
        Err(_) => (
            settings.source_id.clone(),
            "region".into(),
            "自定义区域（须位于单个显示器内）".into(),
        ),
    };
    FrameState {
        rect: bounds,
        source_id,
        source_kind,
        source_name,
        locked: false,
        recording_state: "idle".into(),
        border_width: 8,
        corner_radius,
    }
}

pub fn start(
    app: &AppHandle,
    state: &Arc<AppState>,
    settings: Option<CaptureSettings>,
) -> Result<()> {
    let _lifecycle = state
        .capture_frame
        .lifecycle
        .lock()
        .map_err(|e| e.to_string())?;
    *state
        .capture_frame
        .settings
        .lock()
        .map_err(|e| e.to_string())? = settings;
    if state.capture_frame.running.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    let app = app.clone();
    let state = state.clone();
    std::thread::spawn(move || {
        let mut previous = String::new();
        loop {
            // Never wait on encoder startup/finalization while holding a frame
            // update: the existing border stays visible and locked meanwhile.
            let status = state.recorder.try_lock().ok().map(|r| r.recording_status());
            let locked = status.as_ref().is_none_or(|s| s.is_some())
                || state.recording_transition.load(Ordering::Acquire);
            if app.get_webview_window("recorder").is_none() && !locked {
                let _lifecycle = state.capture_frame.lifecycle.lock().unwrap();
                if app.get_webview_window("recorder").is_some() {
                    continue;
                }
                if let Some(window) = app.get_webview_window("capture-frame") {
                    let _ = window.close();
                }
                *state.capture_frame.snapshot.lock().unwrap() = None;
                state.capture_frame.running.store(false, Ordering::Release);
                return;
            }
            if state.capture_frame.dragging.load(Ordering::Acquire) {
                std::thread::sleep(std::time::Duration::from_millis(80));
                continue;
            }
            let settings = state
                .capture_frame
                .settings
                .lock()
                .ok()
                .and_then(|s| s.clone());
            if let Some(settings) = settings {
                let source = if settings.source_kind == "window" {
                    state.engine().window_source(&settings.source_id)
                } else {
                    state.engine().list_sources().and_then(|sources| {
                        sources
                            .into_iter()
                            .find(|s| s.id == settings.source_id)
                            .ok_or("录制来源已不可用。".into())
                    })
                };
                match source {
                    Ok(source) => {
                        let frame = FrameState {
                            rect: settings.region.clone().unwrap_or_else(|| rect(&source)),
                            source_id: settings.source_id.clone(),
                            source_kind: settings.source_kind.clone(),
                            source_name: if settings.source_kind == "region" {
                                "自定义区域".into()
                            } else {
                                source.name
                            },
                            locked,
                            recording_state: status.flatten().map(|s| s.state).unwrap_or_else(
                                || {
                                    if locked {
                                        "recording".into()
                                    } else {
                                        "idle".into()
                                    }
                                },
                            ),
                            border_width: 8,
        corner_radius: settings.resolved_corner_radius(),
                        };
                        let key = serde_json::to_string(&frame).unwrap_or_default();
                        // Recording a whole display: the frame lies inside the
                        // captured pixels, so the window itself is hidden (an
                        // emptied but visible window can still show up black).
                        if hidden_while_recording(&frame) {
                            if key != previous {
                                if let Some(window) = app.get_webview_window("capture-frame") {
                                    let _ = window.hide();
                                }
                                *state.capture_frame.snapshot.lock().unwrap() = Some(frame.clone());
                                let _ = app.emit("capture-frame-state", &frame);
                                previous = key;
                            }
                        } else if key != previous
                            || state.capture_frame.dirty.swap(false, Ordering::AcqRel)
                            || app.get_webview_window("capture-frame").is_none()
                        {
                            match show(&app, &frame) {
                                Ok(()) => {
                                    previous = key;
                                    *state.capture_frame.snapshot.lock().unwrap() =
                                        Some(frame.clone());
                                    let _ = app.emit("capture-frame-state", &frame);
                                }
                                Err(error) => {
                                    let _ = app.emit(
                                        "capture-frame-error",
                                        serde_json::json!({"error":error}),
                                    );
                                }
                            }
                        }
                    }
                    Err(_) => {
                        if let Some(window) = app.get_webview_window("capture-frame") {
                            let _ = window.hide();
                        }
                        previous.clear();
                    }
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(150));
        }
    });
    Ok(())
}
/// A display recording captures the frame's own screen area: hide the frame.
fn hidden_while_recording(frame: &FrameState) -> bool {
    frame.recording_state != "idle" && frame.source_kind == "display"
}
/// Whether the frame currently surrounds the region from outside (no label).
static CORNER_RADIUS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static OUTSIDE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Physical window bounds: the region itself, or the region grown by one border width.
fn frame_window_bounds(rect: &Region, outside: bool, scale: f64) -> [i32; 4] {
    let border = if outside { (8.0 * scale).round().max(1.0) as i32 } else { 0 };
    [
        rect.x - border,
        rect.y - border,
        rect.width as i32 + 2 * border,
        rect.height as i32 + 2 * border,
    ]
}
fn show(app: &AppHandle, frame: &FrameState) -> Result<()> {
    CORNER_RADIUS.store(frame.corner_radius.round() as u32, Ordering::Relaxed);
    let window = if let Some(window) = app.get_webview_window("capture-frame") {
        window
    } else {
        tauri::WebviewWindowBuilder::new(
            app,
            "capture-frame",
            tauri::WebviewUrl::App("index.html?view=capture-frame".into()),
        )
        .title("DogSC · 录制范围")
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .background_color(tauri::webview::Color(0, 0, 0, 0))
        .always_on_top(true)
        .content_protected(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        // Gestures update physical bounds directly; never enter the system's
        // modal sizing loop or temporarily reintroduce nonclient hit testing.
        .resizable(false)
        .min_inner_size(16.0, 16.0)
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                reinforce_capture_exclusion(&webview);
            }
        })
        .build()
        .map_err(|e| e.to_string())?
    };
    crate::recorder_panel::native_frame::install(&window)?;
    // Tao defaults undecorated shadows to true. That mode reserves native
    // left/right/bottom insets, so client pixels are not window-region pixels.
    window.set_shadow(false).map_err(|e| e.to_string())?;
    // While a region records, the captured pixels are a crop of the screen, so
    // the border moves outside the region and the label is dropped: nothing of
    // the frame lies inside the recorded area even if capture exclusion fails.
    let outside = frame.recording_state != "idle" && frame.source_kind == "region";
    let scale = window.scale_factor().unwrap_or(1.0);
    let [x, y, width, height] = frame_window_bounds(&frame.rect, outside, scale);
    window
        .set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(tauri::PhysicalSize::new(width.max(1) as u32, height.max(1) as u32))
        .map_err(|e| e.to_string())?;
    OUTSIDE.store(outside, std::sync::atomic::Ordering::Release);
    hollow(&window)?;
    window
        .set_ignore_cursor_events(frame.locked)
        .map_err(|e| e.to_string())?;
    show_without_focus(&window)?;
    reinforce_capture_exclusion(&window);
    Ok(())
}

/// Re-apply capture exclusion once the WebView's visuals exist. The builder sets
/// it before WebView2 attaches its composition content; on Windows 10 that
/// content was then blacked out in screen captures instead of being excluded.
/// The recorder bar re-applies on every resize and was excluded correctly.
pub(crate) fn reinforce_capture_exclusion(window: &tauri::WebviewWindow) {
    if let Err(error) = window.set_content_protected(true) {
        trace_gesture(&format!("content protection failed for {}: {error}", window.label()));
    }
}
#[cfg(windows)]
fn show_without_focus(window: &tauri::WebviewWindow) -> Result<()> {
    use std::ffi::c_void;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowLongPtrW(window: *mut c_void, index: i32) -> isize;
        fn SetWindowLongPtrW(window: *mut c_void, index: i32, value: isize) -> isize;
        fn ShowWindow(window: *mut c_void, command: i32) -> i32;
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        let style = GetWindowLongPtrW(hwnd.0, -20);
        SetWindowLongPtrW(hwnd.0, -20, style | 0x08000000);
        ShowWindow(hwnd.0, 4);
    }
    Ok(())
}
#[cfg(not(windows))]
fn show_without_focus(window: &tauri::WebviewWindow) -> Result<()> {
    window.show().map_err(|e| e.to_string())
}
#[cfg(windows)]
#[derive(Debug)]
struct RingGeometry {
    outer: [i32; 4],
    inner: [i32; 4],
    label: [i32; 4],
}
/// SetWindowRgn uses coordinates relative to the *outer* window. CSS and
/// WebView rendering use the client origin, which is not always (0,0).
#[cfg(windows)]
fn ring_geometry(outer: [i32; 4], client: [i32; 4], scale: f64) -> Result<RingGeometry> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err("录制框DPI无效。".into());
    }
    let convert = |value: i32, origin: i32| {
        i32::try_from(i64::from(value) - i64::from(origin))
            .map_err(|_| "录制框坐标超出范围。".to_owned())
    };
    let width = convert(outer[2], outer[0])?;
    let height = convert(outer[3], outer[1])?;
    if width <= 0 || height <= 0 {
        return Err("录制框尺寸无效。".into());
    }
    let left = convert(client[0], outer[0])?.clamp(0, width);
    let top = convert(client[1], outer[1])?.clamp(0, height);
    let right = convert(client[2], outer[0])?.clamp(left, width);
    let bottom = convert(client[3], outer[1])?.clamp(top, height);
    let border = (8.0 * scale).round().max(1.0) as i32;
    let bx = border.min((right - left) / 2);
    let by = border.min((bottom - top) / 2);
    let badge = (240.0 * scale).round() as i32;
    let center = left + (right - left) / 2;
    Ok(RingGeometry {
        outer: [left, top, right, bottom],
        inner: [left + bx, top + by, right - bx, bottom - by],
        label: [
            (center - badge / 2).max(left),
            top,
            (center + (badge + 1) / 2).min(right),
            (top + (28.0 * scale).round() as i32).min(bottom),
        ],
    })
}
#[cfg(windows)]
fn native_ring_geometry(hwnd: *mut std::ffi::c_void) -> Result<RingGeometry> {
    use std::ffi::c_void;
    #[repr(C)]
    #[derive(Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
        fn GetClientRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
        fn ClientToScreen(hwnd: *mut c_void, point: *mut Point) -> i32;
        fn GetDpiForWindow(hwnd: *mut c_void) -> u32;
        fn SetThreadDpiAwarenessContext(context: *mut c_void) -> *mut c_void;
    }
    struct DpiGuard(*mut c_void);
    impl Drop for DpiGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    SetThreadDpiAwarenessContext(self.0);
                }
            }
        }
    }
    let _dpi = DpiGuard(unsafe { SetThreadDpiAwarenessContext(-4isize as *mut c_void) });
    let mut outer = Rect::default();
    let mut client = Rect::default();
    let mut origin = Point::default();
    unsafe {
        if GetWindowRect(hwnd, &mut outer) == 0
            || GetClientRect(hwnd, &mut client) == 0
            || ClientToScreen(hwnd, &mut origin) == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        ring_geometry(
            [outer.left, outer.top, outer.right, outer.bottom],
            [
                origin.x,
                origin.y,
                origin.x + client.right,
                origin.y + client.bottom,
            ],
            f64::from(GetDpiForWindow(hwnd)) / 96.0,
        )
    }
}
#[cfg(windows)]
fn hollow(window: &tauri::WebviewWindow) -> Result<()> {
    hollow_hwnd(window.hwnd().map_err(|e| e.to_string())?.0)
}
#[cfg(windows)]
fn hollow_hwnd(hwnd: *mut std::ffi::c_void) -> Result<()> {
    use std::ffi::c_void;
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateRectRgn(a: i32, b: i32, c: i32, d: i32) -> *mut c_void;
        fn CreateRoundRectRgn(left:i32,top:i32,right:i32,bottom:i32,width:i32,height:i32)->*mut c_void;
        fn CombineRgn(dest: *mut c_void, a: *mut c_void, b: *mut c_void, mode: i32) -> i32;
        fn DeleteObject(object: *mut c_void) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowRgn(window: *mut c_void, region: *mut c_void, redraw: i32) -> i32;
    }
    let geometry = native_ring_geometry(hwnd)?;
    unsafe {
        let [left, top, right, bottom] = geometry.outer;
        let radius=CORNER_RADIUS.load(Ordering::Relaxed) as i32;
        let outer = if radius>0 {CreateRoundRectRgn(left,top,right+1,bottom+1,2*radius,2*radius)}else{CreateRectRgn(left, top, right, bottom)};
        let [left, top, right, bottom] = geometry.inner;
        let r=(radius-(left-geometry.outer[0])).max(0);
        let inner = if r>0 {CreateRoundRectRgn(left,top,right+1,bottom+1,2*r,2*r)}else{CreateRectRgn(left, top, right, bottom)};
        let [left, top, right, bottom] = geometry.label;
        let label = CreateRectRgn(left, top, right, bottom);
        if outer.is_null() || inner.is_null() || label.is_null() {
            for r in [outer, inner, label] {
                if !r.is_null() {
                    DeleteObject(r);
                }
            }
            return Err("无法创建镂空录制框。".into());
        }
        CombineRgn(outer, outer, inner, 4); // RGN_DIFF
        if !OUTSIDE.load(std::sync::atomic::Ordering::Acquire) {
            CombineRgn(outer, outer, label, 2); // RGN_OR
        }
        DeleteObject(inner);
        DeleteObject(label);
        if SetWindowRgn(hwnd, outer, 1) == 0 {
            DeleteObject(outer);
            return Err("无法应用镂空录制框。".into());
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn hollow(_: &tauri::WebviewWindow) -> Result<()> {
    Err("录制范围框仅支持Windows。".into())
}
#[cfg(windows)]
fn mouse_down() -> bool {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    unsafe { GetAsyncKeyState(1) < 0 }
}
#[cfg(not(windows))]
fn mouse_down() -> bool {
    false
}

#[cfg(windows)]
#[path = "capture_gesture.rs"]
mod gesture;

#[cfg(windows)]
fn on_window_thread<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    operation: impl FnOnce(&tauri::WebviewWindow) -> Result<T> + Send + 'static,
) -> Result<T> {
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = send.send(operation(&target));
        })
        .map_err(|e| e.to_string())?;
    receive
        .recv_timeout(std::time::Duration::from_secs(3))
        .map_err(|e| format!("录制框窗口线程未响应：{e}"))?
}

fn trace_gesture(message: &str) {
    use std::io::Write;
    static LOG_LOCK: Mutex<()> = Mutex::new(());
    let Ok(_guard) = LOG_LOCK.lock() else {
        return;
    };
    let path = std::env::temp_dir().join("DogSC-capture-frame.log");
    let rotate = std::fs::metadata(&path).is_ok_and(|metadata| metadata.len() >= 128 * 1024);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!rotate)
        .truncate(rotate)
        .open(path)
    {
        let millis = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let _ = writeln!(file, "{millis} {message}");
    }
}

#[cfg(windows)]
pub fn begin_drag(
    app: &AppHandle,
    state: &Arc<AppState>,
    window: &tauri::WebviewWindow,
    direction: &str,
    pointer: Option<PointerAnchor>,
) -> Result<()> {
    trace_gesture(&format!(
        "request window={} direction={direction}",
        window.label()
    ));
    if window.label() != "capture-frame" {
        return Err("仅录制范围框可调整边界。".into());
    }
    if app.get_webview_window("recorder").is_none() {
        return Err("请先打开录制控制条。".into());
    }
    let recorder = state
        .recorder
        .try_lock()
        .map_err(|_| "录制状态正在切换，范围已锁定。")?;
    ensure_adjustable(
        recorder.recording_status().is_some(),
        state.recording_transition.load(Ordering::Acquire),
    )?;
    drag_hit(direction)?;
    let baseline = state
        .capture_frame
        .settings
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("尚未设置录制来源。")?;
    if state.capture_frame.dragging.swap(true, Ordering::AcqRel) {
        return Err("范围正在调整。".into());
    }
    let acquired = on_window_thread(window, move |window| {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
        // A pointer-down already supplies the origin. Reading the desktop
        // cursor here can fail in an inactive session or pick up later motion.
        let initial = gesture::acquire(hwnd)?;
        let anchored = match pointer {
            Some(point) => window.scale_factor().map_err(|e| e.to_string())
                .and_then(|scale| gesture::local_anchor(&initial, point, scale)),
            None => gesture::cursor(),
        };
        match anchored {
            Ok(anchor) => Ok((hwnd, anchor, initial)),
            Err(error) => {
                let _ = gesture::release(hwnd);
                Err(error)
            }
        }
    });
    drop(recorder);
    let (hwnd, cursor, initial) = match acquired {
        Ok(value) => value,
        Err(error) => {
            state.capture_frame.dragging.store(false, Ordering::Release);
            trace_gesture(&format!("acquire failed direction={direction}: {error}"));
            return Err(error);
        }
    };
    trace_gesture(&format!(
        "start hwnd={hwnd:x} direction={direction} bounds={},{},{},{}",
        initial.x, initial.y, initial.width, initial.height
    ));
    let app = app.clone();
    let state = state.clone();
    let window = window.clone();
    let cleanup_window = window.clone();
    let cleanup_state = state.clone();
    let direction = direction.to_owned();
    let worker = std::thread::Builder::new().name("capture-frame-pointer".into()).spawn(move || {
        let enumerated = std::time::Instant::now();
        let preview_sources = state.engine().list_sources().unwrap_or_default();
        trace_gesture(&format!("source-snapshot count={} elapsed-ms={}", preview_sources.len(), enumerated.elapsed().as_millis()));
        let mut updates = 0usize;
        let mut last_point = cursor;
        let mut snapped: Option<CaptureSource> = None;
        let free_initial = unsnapped_frame(&baseline, &initial, cursor, &direction);
        let mut last_preview = std::time::Instant::now() - std::time::Duration::from_millis(100);
        let result = (|| -> Result<bool> {
            loop {
                if app.get_webview_window("recorder").is_none() || app.get_webview_window("capture-frame").is_none() || gesture::escape_pressed() { return Ok(false); }
                let pressed = mouse_down();
                let point = gesture::cursor()?;
                if point != last_point {
                    let scale = window.scale_factor().map_err(|e| e.to_string())?;
                    // Moving the frame snaps dynamically to a display top edge or a window title bar.
                    let free=gesture::adjusted(&free_initial,cursor,point,&direction)?;
                    let target = if gesture::alt_pressed() {None} else if direction == "Move" { snap_target(&preview_sources, point.x, point.y, scale).cloned() } else {
                        preview_sources.iter().find(|s|s.kind=="window" && matches(&free,&rect(s),(12.0*scale).ceil() as i64)).cloned()
                    };
                    let next = match &target {
                        Some(source) => rect(source),
                        None => gesture::adjusted(&free_initial, cursor, point, &direction)?,
                    };
                    if target.as_ref().map(|s| &s.id) != snapped.as_ref().map(|s| &s.id) {
                        trace_gesture(&format!("snap {:?}", target.as_ref().map(|s| (&s.kind, &s.name))));
                        last_preview = std::time::Instant::now() - std::time::Duration::from_millis(100);
                    }
                    CORNER_RADIUS.store(target.as_ref().map(|s|snapped_settings(&baseline,s).resolved_corner_radius()).unwrap_or(baseline.window_corner_radius.unwrap_or(0.0)).round() as u32,Ordering::Relaxed);
                    snapped = target;
                    on_window_thread(&window, move |window| { gesture::apply(hwnd, &next)?; hollow(window) })?;
                    last_point = point;
                    updates += 1;
                }
                if updates > 0 && last_preview.elapsed() >= std::time::Duration::from_millis(100) {
                    let bounds = gesture::bounds(hwnd)?;
                    let preview = drag_preview(&baseline, bounds, &preview_sources, window.scale_factor().map_err(|e| e.to_string())?, &direction, snapped.as_ref());
                    let _ = app.emit("capture-frame-state", &preview);
                    last_preview = std::time::Instant::now();
                }
                if !pressed { break; }
                std::thread::sleep(std::time::Duration::from_millis(16));
            }
            if updates == 0 { return Ok(false); }
            let current = state.engine().list_sources()?;
            // A snap commits that exact source, provided it still exists.
            if let Some(target) = snapped.as_ref().and_then(|t| current.iter().find(|s| s.id == t.id)) {
                commit_capture_settings_from_frame(&app, &state, snapped_settings(&baseline, target))?;
                return Ok(true);
            }
            let next = recognize_adjustment(&baseline, gesture::bounds(hwnd)?, &current, window.scale_factor().map_err(|e| e.to_string())?, &direction)?;
            commit_capture_settings_from_frame(&app, &state, next)?;
            Ok(true)
        })();
        let release = on_window_thread(&window, move |_| gesture::release(hwnd));
        trace_gesture(&format!("finish hwnd={hwnd:x} direction={direction} updates={updates} bounds={:?} result={result:?} release={release:?}", gesture::bounds(hwnd).map(|r| (r.x,r.y,r.width,r.height))));
        if let Err(error) = &result {
            let _ = app.emit("capture-frame-error", serde_json::json!({"error":error}));
        }
        if !matches!(result, Ok(true)) && app.get_webview_window("recorder").is_some() {
            if let Some(frame) = state.capture_frame.snapshot.lock().ok().and_then(|s| s.clone()) { let _ = show(&app, &frame); }
        }
        state.capture_frame.dragging.store(false, Ordering::Release);
        state.capture_frame.invalidate();
    });
    if let Err(error) = worker {
        let _ = on_window_thread(&cleanup_window, move |_| gesture::release(hwnd));
        cleanup_state
            .capture_frame
            .dragging
            .store(false, Ordering::Release);
        cleanup_state.capture_frame.invalidate();
        return Err(format!("无法启动录制范围调整：{error}"));
    }
    Ok(())
}
#[cfg(not(windows))]
pub fn begin_drag(
    _: &AppHandle,
    _: &Arc<AppState>,
    _: &tauri::WebviewWindow,
    _: &str,
    _: Option<PointerAnchor>,
) -> Result<()> {
    Err("录制范围框仅支持Windows。".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn region_uses_client_offset_in_outer_coordinates_at_fractional_dpi() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let inset = (8.0_f64 * scale).round() as i32;
            let outer = [-1920, -300, -320, 900];
            let client = [
                outer[0] + inset,
                outer[1],
                outer[2] - inset,
                outer[3] - inset,
            ];
            let geometry = ring_geometry(outer, client, scale).unwrap();
            assert_eq!(geometry.outer, [inset, 0, 1600 - inset, 1200 - inset]);
            assert_eq!(geometry.inner[0] - geometry.outer[0], inset);
            assert_eq!(geometry.outer[2] - geometry.inner[2], inset);
            assert_eq!(geometry.outer[3] - geometry.inner[3], inset);
            let borderless = ring_geometry(outer, outer, scale).unwrap();
            assert_eq!(borderless.outer, [0, 0, 1600, 1200]);
            assert_eq!(borderless.inner[2], 1600 - inset);
            assert_eq!(borderless.label[1], 0);
        }
        assert!(ring_geometry([0, 0, 0, 10], [0, 0, 0, 10], 1.0).is_err());
    }
    #[cfg(windows)]
    #[test]
    fn display_recording_hides_the_frame_window() {
        let mut frame = FrameState {
            rect: Region { x: 0, y: 0, width: 1920, height: 1080 },
            source_id: "display:0".into(),
            source_kind: "display".into(),
            source_name: "Display 1".into(),
            locked: true,
            recording_state: "recording".into(),
            border_width: 8,
        corner_radius: 0.0,
        };
        assert!(hidden_while_recording(&frame));
        frame.recording_state = "paused".into();
        assert!(hidden_while_recording(&frame));
        frame.recording_state = "idle".into();
        assert!(!hidden_while_recording(&frame), "visible while choosing the source");
        frame.recording_state = "recording".into();
        for kind in ["window", "region"] {
            frame.source_kind = kind.into();
            assert!(!hidden_while_recording(&frame), "{kind} recordings keep their frame");
        }
    }
    #[test]
    fn recording_region_frame_sits_outside_the_region() {
        let region = Region { x: 100, y: 50, width: 640, height: 360 };
        assert_eq!(frame_window_bounds(&region, false, 1.5), [100, 50, 640, 360]);
        // 8px at 150% = 12 physical pixels on every side.
        assert_eq!(frame_window_bounds(&region, true, 1.5), [88, 38, 664, 384]);
    }
    #[test]
    fn physical_native_geometry_excludes_nonclient_border_and_keeps_right_edge() {
        use std::ffi::c_void;
        #[link(name = "user32")]
        unsafe extern "system" {
            fn CreateWindowExW(
                exstyle: u32,
                class: *const u16,
                name: *const u16,
                style: u32,
                x: i32,
                y: i32,
                w: i32,
                h: i32,
                parent: *mut c_void,
                menu: *mut c_void,
                instance: *mut c_void,
                param: *mut c_void,
            ) -> *mut c_void;
            fn DestroyWindow(window: *mut c_void) -> i32;
        }
        #[link(name = "gdi32")]
        unsafe extern "system" {
            fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> *mut c_void;
    
        fn CombineRgn(dest: *mut c_void, a: *mut c_void, b: *mut c_void, mode: i32) -> i32;
            fn PtInRegion(region: *mut c_void, x: i32, y: i32) -> i32;
            fn DeleteObject(object: *mut c_void) -> i32;
        }
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        unsafe {
            let null = std::ptr::null_mut();
            let hwnd = CreateWindowExW(
                0,
                class.as_ptr(),
                class.as_ptr(),
                0x00CF0000,
                100,
                100,
                800,
                600,
                null,
                null,
                null,
                null,
            );
            assert!(!hwnd.is_null());
            let geometry = native_ring_geometry(hwnd).unwrap();
            let [l, t, r, b] = geometry.outer;
            let [il, it, ir, ib] = geometry.inner;
            assert!(l > 0 && t > 0, "fixture has real Win32 nonclient insets");
            let region = CreateRectRgn(l, t, r, b);
            let hole = CreateRectRgn(il, it, ir, ib);
            assert_ne!(CombineRgn(region, region, hole, 4), 0);
            assert_ne!(PtInRegion(region, l, (t + b) / 2), 0);
            assert_ne!(PtInRegion(region, r - 1, (t + b) / 2), 0);
            assert_eq!(PtInRegion(region, l - 1, (t + b) / 2), 0);
            assert_eq!(PtInRegion(region, (l + r) / 2, (t + b) / 2), 0);
            DeleteObject(hole);
            DeleteObject(region);
            DestroyWindow(hwnd);
        }
    }
    fn source(id: &str, kind: &str, x: i32, y: i32, width: u32, height: u32) -> CaptureSource {
        CaptureSource {
            id: id.into(),
            name: id.into(),
            kind: kind.into(),
            x,
            y,
            width,
            height,
        }
    }
    fn settings() -> CaptureSettings {
        CaptureSettings {
            source_id: "display:0".into(),
            source_kind: "display".into(),
            fps: 60,
            system_audio: true,
            microphone: None,
            camera: None,
            region: None,
            screens: vec![],
            window_corner_radius: None,
        }
    }
    #[test]
    fn moving_pointer_snaps_to_display_top_edge_and_topmost_window_title_bar() {
        // Two displays; windows are listed topmost first, as EnumWindows returns them.
        let sources = vec![
            source("display:0", "display", 0, 0, 1920, 1080),
            source("display:1", "display", -2560, -200, 2560, 1440),
            source("window:front", "window", 300, 300, 800, 500),
            source("window:back", "window", 200, 200, 1200, 800),
            source("window:max", "window", 0, 0, 1920, 1040),
        ];
        let id = |x: i32, y: i32, scale: f64| snap_target(&sources, x, y, scale).map(|s| s.id.as_str());
        // Display top edge band: 8 px at 100 %, 10 px at 125 %; negative origins work.
        assert_eq!(id(900, 0, 1.0), Some("display:0"));
        assert_eq!(id(900, 7, 1.0), Some("display:0"));
        assert_eq!(id(-1000, -191, 1.25), Some("display:1"));
        // Just below the band, the maximized window's title bar wins.
        assert_eq!(id(900, 9, 1.0), Some("window:max"));
        // The front window's title bar; its body is not a snap zone.
        assert_eq!(id(600, 310, 1.0), Some("window:front"));
        assert_eq!(id(600, 500, 1.0), None);
        // The back window's title bar is visible beside the front window...
        assert_eq!(id(250, 220, 1.0), Some("window:back"));
        // ...but hidden under the front window, the back title bar is not chosen.
        let covered = vec![source("window:cover", "window", 150, 150, 600, 600), sources[3].clone()];
        assert_eq!(snap_target(&covered, 250, 210, 1.0).map(|s| s.id.as_str()), None);
        // Title band scales with DPI and never exceeds a third of a short window.
        assert_eq!(id(600, 345, 1.0), None);
        assert_eq!(id(600, 345, 1.25), Some("window:front"));
        let short = vec![source("window:short", "window", 0, 500, 400, 60)];
        assert_eq!(snap_target(&short, 10, 519, 1.0).map(|s| s.id.as_str()), Some("window:short"));
        assert!(snap_target(&short, 10, 521, 1.0).is_none());
        // A snapped preview names the exact target and uses its kind.
        let preview = drag_preview(&settings(), rect(&sources[2]), &sources, 1.0, "Move", Some(&sources[2]));
        assert_eq!((preview.source_id.as_str(), preview.source_kind.as_str()), ("window:front", "window"));
        // Leaving a whole display shrinks around the grab point; regions keep their size.
        let mut whole = settings();
        whole.source_kind = "display".into();
        let grab = gesture::Point { x: 960, y: 12 };
        let free = unsnapped_frame(&whole, &rect(&sources[0]), grab, "Move");
        assert_eq!((free.width, free.height), (1440, 810));
        assert_eq!((free.x, free.y), (960 - 720, 0));
        assert_eq!(unsnapped_frame(&whole, &rect(&sources[0]), grab, "East").width, 1920);
        let mut region = settings();
        region.source_kind = "region".into();
        assert_eq!(unsnapped_frame(&region, &rect(&sources[2]), grab, "Move").width, 800);
        let display = snapped_settings(&settings(), &sources[1]);
        assert_eq!((display.source_kind.as_str(), display.region), ("display", None));
    }

    #[test]
    fn gesture_preview_identifies_sources_without_snapping_or_mutating_settings() {
        let settings = settings();
        let original = serde_json::to_value(&settings).unwrap();
        let sources = vec![
            source("display:0", "display", -1920, 0, 1920, 1080),
            source("window:1", "window", -1700, 100, 800, 600),
        ];
        let display = drag_preview(
            &settings,
            Region {
                x: -1918,
                y: 2,
                width: 1916,
                height: 1076,
            },
            &sources,
            1.25,
            "Move",
            None,
        );
        assert_eq!(display.source_kind, "display");
        assert_eq!((display.rect.x, display.rect.width), (-1918, 1916));
        let window = drag_preview(
            &settings,
            Region {
                x: -1704,
                y: 103,
                width: 805,
                height: 598,
            },
            &sources,
            1.25,
            "Move",
            None,
        );
        assert_eq!(window.source_kind, "window");
        assert_eq!(window.source_id, "window:1");
        let outside = drag_preview(
            &settings,
            Region {
                x: -100,
                y: 20,
                width: 801,
                height: 603,
            },
            &sources,
            1.25,
            "Move",
            None,
        );
        assert_eq!(outside.source_kind, "region");
        assert_eq!(
            (outside.rect.x, outside.rect.width, outside.rect.height),
            (-100, 801, 603)
        );
        assert!(!outside.locked);
        assert_eq!(serde_json::to_value(&settings).unwrap(), original);
    }
    #[test]
    fn physical_negative_origin_and_dpi_snap_without_double_scaling() {
        let sources = vec![
            source("display:0", "display", -1920, 0, 1920, 1080),
            source("window:1", "window", -1800, 100, 800, 600),
        ];
        let display = recognize(
            &settings(),
            Region {
                x: -1914,
                y: 5,
                width: 1908,
                height: 1070,
            },
            &sources,
            1.5,
        )
        .unwrap();
        assert_eq!(display.source_kind, "display");
        let window = recognize(
            &settings(),
            Region {
                x: -1790,
                y: 108,
                width: 780,
                height: 583,
            },
            &sources,
            1.5,
        )
        .unwrap();
        assert_eq!(window.source_id, "window:1");
        assert!(window.region.is_none());
        let region = recognize(
            &settings(),
            Region {
                x: -1700,
                y: 200,
                width: 301,
                height: 203,
            },
            &sources,
            1.5,
        )
        .unwrap();
        let r = region.region.unwrap();
        assert_eq!((r.x, r.y, r.width, r.height), (-1700, 200, 300, 202));
    }
    #[test]
    fn custom_regions_cannot_span_monitors_or_escape_with_overflow() {
        let sources = vec![
            source("display:0", "display", -1920, 0, 1920, 1080),
            source("display:1", "display", 0, 0, 1920, 1080),
        ];
        for r in [
            Region {
                x: -100,
                y: 10,
                width: 200,
                height: 400,
            },
            Region {
                x: i32::MAX,
                y: 0,
                width: u32::MAX,
                height: 400,
            },
            Region {
                x: 0,
                y: 0,
                width: 2,
                height: 2,
            },
        ] {
            assert!(recognize(&settings(), r, &sources, 1.0).is_err());
        }
    }

    #[test]
    fn every_edge_resize_leaves_window_even_inside_snap_tolerance() {
        let sources = vec![
            source("display:0", "display", -1920, -1080, 1920, 1080),
            source("window:1", "window", -1700, -900, 800, 600),
        ];
        let mut current = settings();
        current.source_id = "window:1".into();
        current.source_kind = "window".into();
        for scale in [1.0, 1.25, 1.5, 2.0] {
            for direction in [
                "North",
                "NorthEast",
                "East",
                "SouthEast",
                "South",
                "SouthWest",
                "West",
                "NorthWest",
            ] {
                let mut bounds = rect(&sources[1]);
                if direction.contains("North") {
                    bounds.y += 2;
                    bounds.height -= 2;
                }
                if direction.contains("South") {
                    bounds.height -= 2;
                }
                if direction.contains("West") {
                    bounds.x += 2;
                    bounds.width -= 2;
                }
                if direction.contains("East") {
                    bounds.width -= 2;
                }
                let preview = drag_preview(&current, bounds.clone(), &sources, scale, direction, None);
                assert_eq!(preview.source_kind, "region", "{direction} @ {scale}");
                let committed =
                    recognize_adjustment(&current, bounds.clone(), &sources, scale, direction)
                        .unwrap();
                assert_eq!(committed.source_kind, "region");
                assert_eq!(committed.source_id, "display:0");
                assert_eq!(
                    serde_json::to_value(committed.region).unwrap(),
                    serde_json::to_value(bounds).unwrap()
                );
            }
        }
    }

    #[test]
    fn display_can_shrink_and_region_can_snap_back_to_window_or_display() {
        let sources = vec![
            source("display:0", "display", -2560, 0, 2560, 1440),
            source("window:1", "window", -2400, 100, 800, 600),
        ];
        let shrunk = Region {
            x: -2560,
            y: 0,
            width: 2558,
            height: 1440,
        };
        let free = recognize_adjustment(&settings(), shrunk, &sources, 1.5, "East").unwrap();
        assert_eq!(free.source_kind, "region");
        let matched = recognize_adjustment(
            &free,
            Region {
                x: -2395,
                y: 104,
                width: 800,
                height: 600,
            },
            &sources,
            1.5,
            "Move",
        )
        .unwrap();
        assert_eq!(matched.source_kind, "window");
        assert_eq!(matched.source_id, "window:1");
        assert!(matched.region.is_none());
        let display =
            recognize_adjustment(&free, rect(&sources[0]), &sources, 1.5, "SouthEast").unwrap();
        assert_eq!(display.source_kind, "display");
        // Moving a selected window keeps normal 8 CSS px edge tolerance.
        assert_eq!(
            recognize_adjustment(&matched, rect(&sources[1]), &sources, 2.0, "Move")
                .unwrap()
                .source_kind,
            "window"
        );
    }

    #[test]
    fn region_entry_initializes_once_in_physical_pixels_without_changing_devices() {
        let sources = vec![source("display:1", "display", -2560, -1440, 2560, 1440)];
        let initial = adjustment_settings(&settings(), "display:1", &sources).unwrap();
        let bounds = initial.region.as_ref().unwrap();
        assert_eq!(
            (bounds.x, bounds.y, bounds.width, bounds.height),
            (-2240, -1260, 1920, 1080)
        );
        assert_eq!(initial.fps, 60);
        assert!(initial.system_audio);
        assert_eq!(
            serde_json::to_value(adjustment_settings(&initial, "display:1", &sources).unwrap())
                .unwrap(),
            serde_json::to_value(initial).unwrap()
        );
        assert!(adjustment_settings(&settings(), "missing", &sources).is_err());
    }

    #[test]
    fn every_native_handle_is_available_only_while_idle() {
        let hits = [
            "Move",
            "West",
            "East",
            "North",
            "NorthWest",
            "NorthEast",
            "South",
            "SouthWest",
            "SouthEast",
        ]
        .map(|direction| drag_hit(direction).unwrap());
        assert_eq!(hits, [2, 10, 11, 12, 13, 14, 15, 16, 17]);
        assert!(drag_hit("Confirm").is_err());
        assert!(ensure_adjustable(false, false).is_ok());
        assert!(ensure_adjustable(true, false).is_err()); // recording or paused both own a session
        assert!(ensure_adjustable(false, true).is_err());
        assert!(ensure_adjustable(true, true).is_err());
    }
}

