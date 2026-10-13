use crate::{command, Result};
use serde::{Deserialize, Serialize};
use std::path::Path;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSource {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub kind: String,
}
pub fn list_devices(ffmpeg: &Path) -> Result<Vec<Device>> {
    let output = command(ffmpeg)
        .args([
            "-hide_banner",
            "-list_devices",
            "true",
            "-f",
            "dshow",
            "-i",
            "dummy",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    let mut devices = vec![];
    for line in String::from_utf8_lossy(&output.stderr).lines() {
        let kind = if line.contains("(audio)") {
            "audio"
        } else if line.contains("(video)") {
            "video"
        } else {
            continue;
        };
        if let Some(start) = line.find('"') {
            if let Some(end) = line[start + 1..].rfind('"') {
                let name = line[start + 1..start + 1 + end].to_owned();
                devices.push(Device {
                    id: name.clone(),
                    name,
                    kind: kind.into(),
                });
            }
        }
    }
    Ok(devices)
}
#[cfg(not(windows))]
pub fn list_sources() -> Result<Vec<CaptureSource>> {
    Err("Screen capture is only supported on Windows".into())
}
#[cfg(windows)]
pub fn list_sources() -> Result<Vec<CaptureSource>> {
    let _physical = crate::dpi::PhysicalCoordinates::enter();
    native::list()
}
impl crate::MediaEngine {
    /// Query a window's current physical, visible frame rectangle. This matches
    /// full-window WGC capture, including its title bar. Hidden, minimized,
    /// cloaked and DogSC auxiliary windows are unavailable capture targets.
    pub fn window_source(&self, id: &str) -> Result<CaptureSource> {
        #[cfg(windows)]
        {
            let handle = id
                .strip_prefix("window:")
                .and_then(|value| value.parse::<usize>().ok())
                .filter(|value| *value != 0)
                .ok_or("Invalid window source ID")?;
            let _physical = crate::dpi::PhysicalCoordinates::enter();
            native::source(handle)
        }
        #[cfg(not(windows))]
        {
            let _ = id;
            Err("Window capture is only supported on Windows".into())
        }
    }
}
/// The native handle (HMONITOR) of display `display:{index}`.
#[cfg(windows)]
pub(crate) fn display_handle(index: usize) -> Option<isize> {
    native::display_handle(index)
}
/// Displays with refresh rates, for recording diagnostics.
#[cfg(windows)]
pub(crate) fn display_modes() -> Vec<serde_json::Value> {
    let _physical = crate::dpi::PhysicalCoordinates::enter();
    native::display_modes()
}
#[cfg(not(windows))]
pub(crate) fn display_modes() -> Vec<serde_json::Value> {
    Vec::new()
}
/// Window-relative part of each captured window that recording shows.
#[cfg(windows)]
static WINDOW_VIEWS: std::sync::Mutex<Vec<(usize, (u32, u32, u32, u32))>> =
    std::sync::Mutex::new(Vec::new());
#[cfg(windows)]
pub(crate) fn set_window_view(handle: usize, view: (u32, u32, u32, u32)) {
    let mut views = WINDOW_VIEWS.lock().unwrap();
    views.retain(|(h, _)| *h != handle);
    views.push((handle, view));
}
/// On-screen bounds of a captured window: its visible frame minus any part
/// outside every display (the same pixels the recording keeps).
#[cfg(windows)]
pub(crate) fn window_bounds(handle: usize) -> Option<(i32, i32, u32, u32)> {
    let _physical = crate::dpi::PhysicalCoordinates::enter();
    let (x, y, w, h) = native::bounds(handle).ok()?;
    let view = WINDOW_VIEWS.lock().unwrap().iter().find(|(h, _)| *h == handle).map(|(_, v)| *v);
    Some(match view {
        Some((vx, vy, vw, vh)) => (x + vx as i32, y + vy as i32, vw, vh),
        None => (x, y, w, h),
    })
}
/// The part of a window (relative to its visible frame of `width`×`height`)
/// that lies on a display. Windows dragged partly off-screen render black
/// there, so recordings crop it away, like OBS's window crop.
#[cfg(windows)]
pub(crate) fn window_view(handle: usize, width: u32, height: u32) -> (u32, u32, u32, u32) {
    let _physical = crate::dpi::PhysicalCoordinates::enter();
    let full = (0, 0, width, height);
    let Ok((x, y, ..)) = native::bounds(handle) else { return full };
    let displays: Vec<_> = native::displays()
        .into_iter()
        .map(|s| (s.x, s.y, s.width, s.height))
        .collect();
    visible_view((x, y, width, height), &displays)
}
#[cfg(windows)]
/// Bounding box of the window's intersections with each display, relative to
/// the window. A window entirely off-screen keeps its full frame.
fn visible_view(window: (i32, i32, u32, u32), displays: &[(i32, i32, u32, u32)]) -> (u32, u32, u32, u32) {
    let (wx, wy) = (i64::from(window.0), i64::from(window.1));
    let (wr, wb) = (wx + i64::from(window.2), wy + i64::from(window.3));
    let mut bounds: Option<(i64, i64, i64, i64)> = None;
    for &(dx, dy, dw, dh) in displays {
        let (dx, dy) = (i64::from(dx), i64::from(dy));
        let (l, t) = (wx.max(dx), wy.max(dy));
        let (r, b) = (wr.min(dx + i64::from(dw)), wb.min(dy + i64::from(dh)));
        if r - l < 2 || b - t < 2 {
            continue;
        }
        bounds = Some(match bounds {
            Some((bl, bt, br, bb)) => (bl.min(l), bt.min(t), br.max(r), bb.max(b)),
            None => (l, t, r, b),
        });
    }
    let Some((l, t, r, b)) = bounds else { return (0, 0, window.2, window.3) };
    // Even sizes keep the encoder from rescaling by a pixel.
    let (w, h) = (((r - l) as u32).max(2) & !1, ((b - t) as u32).max(2) & !1);
    ((l - wx) as u32, (t - wy) as u32, w, h)
}
#[cfg(windows)]
pub(crate) fn window_capture_crop(
    handle: usize,
    frame_width: u32,
    frame_height: u32,
) -> Result<(u32, u32, u32, u32)> {
    let _physical = crate::dpi::PhysicalCoordinates::enter();
    let visible = native::bounds(handle)?;
    let raw = native::raw_bounds(handle)?;
    capture_crop(raw, visible, frame_width, frame_height)
}
#[cfg(windows)]
fn capture_crop(
    raw: (i32, i32, u32, u32),
    visible: (i32, i32, u32, u32),
    frame_width: u32,
    frame_height: u32,
) -> Result<(u32, u32, u32, u32)> {
    let x = i64::from(visible.0) - i64::from(raw.0);
    let y = i64::from(visible.1) - i64::from(raw.1);
    if x < 0
        || y < 0
        || x + i64::from(visible.2) > i64::from(raw.2)
        || y + i64::from(visible.3) > i64::from(raw.3)
        || visible.2 < 2
        || visible.3 < 2
    {
        return Err(
            "Physical window frame does not fit the captured pixels; select the source again"
                .into(),
        );
    }
    // WGC's initial GraphicsCaptureItem::Size may include resize borders,
    // while subsequent frame ContentSize can already be the DWM visible frame.
    // Match either exact known rectangle; never infer a scale or title height.
    if (visible.2, visible.3) == (frame_width, frame_height) {
        return Ok((0, 0, frame_width, frame_height));
    }
    if (raw.2, raw.3) != (frame_width, frame_height) {
        return Err(format!("Capture window changed size (surface {frame_width}x{frame_height}, window {}x{}); end recording and reselect the window",raw.2,raw.3));
    }
    Ok((x as u32, y as u32, visible.2, visible.3))
}

#[cfg(windows)]
fn auxiliary_window(same_process: bool, title: &str) -> bool {
    same_process
        && ["DogSC · 录制", "DogSC · 选择录制区域", "DogSC · 备忘录"]
            .iter()
            .any(|prefix| title.starts_with(prefix))
}
#[cfg(windows)]
mod native {
    use super::*;
    use std::ffi::c_void;
    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        monitor: Rect,
        work: Rect,
        flags: u32,
        device: [u16; 32],
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumDisplayMonitors(
            hdc: Handle,
            clip: *const Rect,
            callback: unsafe extern "system" fn(Handle, Handle, *mut Rect, isize) -> i32,
            data: isize,
        ) -> i32;
        fn GetMonitorInfoW(monitor: Handle, info: *mut MonitorInfo) -> i32;
        fn EnumDisplaySettingsW(device: *const u16, mode: u32, devmode: *mut u16) -> i32;
        fn EnumWindows(
            callback: unsafe extern "system" fn(Handle, isize) -> i32,
            data: isize,
        ) -> i32;
        fn IsWindowVisible(window: Handle) -> i32;
        fn IsIconic(window: Handle) -> i32;
        fn GetWindowTextW(window: Handle, text: *mut u16, max: i32) -> i32;
        fn GetWindowThreadProcessId(window: Handle, process_id: *mut u32) -> u32;
        fn GetWindowRect(window: Handle, rect: *mut Rect) -> i32;
        #[cfg(target_pointer_width = "64")]
        fn GetWindowLongPtrW(window: Handle, index: i32) -> isize;
        #[cfg(target_pointer_width = "32")]
        fn GetWindowLongW(window: Handle, index: i32) -> i32;
    }
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmGetWindowAttribute(
            window: Handle,
            attribute: u32,
            value: *mut c_void,
            size: u32,
        ) -> i32;
    }
    unsafe extern "system" fn monitor(h: Handle, _: Handle, _: *mut Rect, data: isize) -> i32 {
        let out = &mut *(data as *mut Vec<CaptureSource>);
        let mut i = MonitorInfo {
            size: std::mem::size_of::<MonitorInfo>() as u32,
            monitor: Rect::default(),
            work: Rect::default(),
            flags: 0,
            device: [0; 32],
        };
        if GetMonitorInfoW(h, &mut i) != 0 {
            out.push(CaptureSource {
                id: format!("display:{}", out.len()),
                name: format!(
                    "Display {}{}",
                    out.len() + 1,
                    if i.flags & 1 != 0 { " (Primary)" } else { "" }
                ),
                kind: "display".into(),
                width: (i.monitor.right - i.monitor.left) as u32,
                height: (i.monitor.bottom - i.monitor.top) as u32,
                x: i.monitor.left,
                y: i.monitor.top,
            });
        }
        1
    }
    unsafe extern "system" fn window(h: Handle, data: isize) -> i32 {
        if let Ok(source) = source(h as usize) {
            let out = &mut *(data as *mut Vec<CaptureSource>);
            out.push(source);
        }
        1
    }
    pub(super) fn bounds(handle: usize) -> Result<(i32, i32, u32, u32)> {
        let h = handle as Handle;
        unsafe {
            if IsWindowVisible(h) == 0 {
                return Err("Capture window is hidden or closed".into());
            }
            if IsIconic(h) != 0 {
                return Err("Capture window is minimized".into());
            }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(h, 14, (&mut cloaked as *mut u32).cast(), 4) < 0 {
                return Err("Cannot determine capture window visibility".into());
            }
            if cloaked != 0 {
                return Err("Capture window is cloaked (not on the visible desktop)".into());
            }
            let mut r = Rect::default();
            // DWMWA_EXTENDED_FRAME_BOUNDS is already in physical pixels. Never
            // substitute a DPI-virtualized/client rectangle on failure.
            if DwmGetWindowAttribute(
                h,
                9,
                (&mut r as *mut Rect).cast(),
                std::mem::size_of::<Rect>() as u32,
            ) < 0
            {
                return Err("Cannot read the physical capture window frame".into());
            }
            let width = i64::from(r.right) - i64::from(r.left);
            let height = i64::from(r.bottom) - i64::from(r.top);
            if width < 2
                || height < 2
                || width > i64::from(u32::MAX)
                || height > i64::from(u32::MAX)
            {
                return Err("Capture window has no usable visible frame".into());
            }
            Ok((r.left, r.top, width as u32, height as u32))
        }
    }
    pub(super) fn raw_bounds(handle: usize) -> Result<(i32, i32, u32, u32)> {
        let mut rect = Rect::default();
        if unsafe { GetWindowRect(handle as Handle, &mut rect) } == 0
            || rect.right <= rect.left
            || rect.bottom <= rect.top
        {
            return Err("Cannot read the physical capture surface rectangle".into());
        }
        Ok((
            rect.left,
            rect.top,
            (i64::from(rect.right) - i64::from(rect.left)) as u32,
            (i64::from(rect.bottom) - i64::from(rect.top)) as u32,
        ))
    }
    pub(super) fn source(handle: usize) -> Result<CaptureSource> {
        let (x, y, width, height) = bounds(handle)?;
        let h = handle as Handle;
        #[cfg(target_pointer_width = "64")]
        let (style, extended) = unsafe { (GetWindowLongPtrW(h, -16), GetWindowLongPtrW(h, -20)) };
        #[cfg(target_pointer_width = "32")]
        let (style, extended) = unsafe {
            (
                GetWindowLongW(h, -16) as isize,
                GetWindowLongW(h, -20) as isize,
            )
        };
        if style & 0x40000000 != 0 || extended & 0x80 != 0 {
            return Err("Child and tool windows are not capture targets".into());
        }
        let mut text = [0u16; 1024];
        let mut process_id = 0;
        let len = unsafe { GetWindowTextW(h, text.as_mut_ptr(), text.len() as i32) };
        if len <= 0 {
            return Err("Capture window has no title".into());
        }
        let name = String::from_utf16_lossy(&text[..len as usize]);
        unsafe {
            GetWindowThreadProcessId(h, &mut process_id);
        }
        if auxiliary_window(process_id == std::process::id(), &name) {
            return Err("DogSC auxiliary windows cannot be capture targets".into());
        }
        Ok(CaptureSource {
            id: format!("window:{handle}"),
            name,
            kind: "window".into(),
            width,
            height,
            x,
            y,
        })
    }
    /// Every display with its device name, primary flag and current refresh rate.
    pub(super) fn display_modes() -> Vec<serde_json::Value> {
        unsafe extern "system" fn collect(h: Handle, _: Handle, _: *mut Rect, data: isize) -> i32 {
            let out = &mut *(data as *mut Vec<serde_json::Value>);
            let mut i = MonitorInfo {
                size: std::mem::size_of::<MonitorInfo>() as u32,
                monitor: Rect::default(),
                work: Rect::default(),
                flags: 0,
                device: [0; 32],
            };
            if GetMonitorInfoW(h, &mut i) == 0 {
                return 1;
            }
            // DEVMODEW is 220 bytes: dmSize at byte 68, dmDisplayFrequency at 184.
            let mut mode = [0u16; 110];
            mode[34] = 220;
            let refresh = if EnumDisplaySettingsW(i.device.as_ptr(), u32::MAX, mode.as_mut_ptr()) != 0 {
                u32::from(mode[92]) | (u32::from(mode[93]) << 16)
            } else {
                0
            };
            let end = i.device.iter().position(|c| *c == 0).unwrap_or(32);
            out.push(serde_json::json!({
                "id": format!("display:{}", out.len()),
                "device": String::from_utf16_lossy(&i.device[..end]),
                "primary": i.flags & 1 != 0,
                "x": i.monitor.left,
                "y": i.monitor.top,
                "width": i.monitor.right - i.monitor.left,
                "height": i.monitor.bottom - i.monitor.top,
                "refreshHz": refresh,
                // Mode size read from the same DEVMODEW, as a layout check.
                "modeSize": [
                    u32::from(mode[86]) | (u32::from(mode[87]) << 16),
                    u32::from(mode[88]) | (u32::from(mode[89]) << 16),
                ],
            }));
            1
        }
        let mut out = Vec::new();
        unsafe {
            EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), collect, &mut out as *mut _ as isize);
        }
        out
    }
    /// The HMONITOR of `display:{index}` (the same enumeration as `monitor`).
    pub(super) fn display_handle(index: usize) -> Option<isize> {
        unsafe extern "system" fn collect(h: Handle, _: Handle, _: *mut Rect, data: isize) -> i32 {
            let out = &mut *(data as *mut Vec<isize>);
            let mut i = MonitorInfo { size: std::mem::size_of::<MonitorInfo>() as u32, monitor: Rect::default(), work: Rect::default(), flags: 0, device: [0; 32] };
            if GetMonitorInfoW(h, &mut i) != 0 {
                out.push(h as isize);
            }
            1
        }
        let mut out: Vec<isize> = Vec::new();
        unsafe {
            EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), collect, &mut out as *mut _ as isize);
        }
        out.get(index).copied()
    }
    pub(super) fn displays() -> Vec<CaptureSource> {
        let mut out = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                monitor,
                &mut out as *mut _ as isize,
            );
        }
        out
    }
    pub(super) fn list() -> Result<Vec<CaptureSource>> {
        let mut out = Vec::new();
        unsafe {
            if EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                monitor,
                &mut out as *mut _ as isize,
            ) == 0
            {
                return Err("Cannot enumerate displays".into());
            }
            if EnumWindows(window, &mut out as *mut _ as isize) == 0 {
                return Err("Cannot enumerate windows".into());
            }
        }
        // Keep IDs bound to native enumeration; only presentation order changes.
        out.sort_by_key(|s: &CaptureSource| (s.kind != "display", !s.name.contains("(Primary)")));
        Ok(out)
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn only_our_auxiliary_windows_are_excluded() {
        for title in [
            "DogSC · 录制",
            "DogSC · 录制范围",
            "DogSC · 选择录制区域",
            "DogSC · 备忘录",
        ] {
            assert!(auxiliary_window(true, title));
            assert!(!auxiliary_window(false, title));
        }
        for title in ["DogSC", "DogSC · 主编辑器", "My Recording", "录制范围"] {
            assert!(!auxiliary_window(true, title));
        }
    }

    #[test]
    fn display_modes_report_the_current_mode_of_every_display() {
        let modes = display_modes();
        assert!(!modes.is_empty());
        for mode in &modes {
            let size = mode["modeSize"].as_array().unwrap();
            // The DEVMODEW layout is right when its size matches the monitor rectangle.
            assert_eq!(size[0].as_i64(), mode["width"].as_i64(), "{mode}");
            assert_eq!(size[1].as_i64(), mode["height"].as_i64(), "{mode}");
            let hz = mode["refreshHz"].as_u64().unwrap();
            assert!((1..=1000).contains(&hz), "{mode}");
        }
    }
    #[test]
    fn off_screen_parts_of_a_window_are_cropped() {
        let displays = [(0, 0, 1920, 1080), (1920, 0, 2560, 1440)];
        // Fully on one display: unchanged.
        assert_eq!(visible_view((100, 100, 800, 600), &displays), (0, 0, 800, 600));
        // Hanging off the left and top edges of the desktop.
        assert_eq!(visible_view((-300, -50, 800, 600), &displays), (300, 50, 500, 550));
        // Spanning both displays and off the right edge of the second.
        assert_eq!(visible_view((1500, 200, 3200, 600), &displays), (0, 0, 2980, 600));
        // Below the shorter display but still on the taller one: bounding box.
        assert_eq!(visible_view((1800, 1000, 400, 300), &displays), (0, 0, 400, 300));
        // Off the bottom of everything: odd remainder rounds down to even.
        assert_eq!(visible_view((10, 900, 800, 600), &displays[..1]), (0, 0, 800, 180));
        assert_eq!(visible_view((10, 901, 800, 600), &displays[..1]), (0, 0, 800, 178));
        // Entirely off-screen keeps the full frame instead of an empty one.
        assert_eq!(visible_view((5000, 5000, 800, 600), &displays), (0, 0, 800, 600));
    }

    #[test]
    fn invalid_and_closed_window_handles_are_unavailable() {
        let engine = crate::MediaEngine::default();
        for id in [
            "",
            "display:0",
            "window:",
            "window:-1",
            "window:0",
            "window:nope",
            "window:1",
        ] {
            assert!(engine.window_source(id).is_err(), "{id}");
        }
    }

    #[test]
    fn physical_crop_excludes_only_invisible_borders_and_preserves_title_bar() {
        // Native 150%-DPI evidence: 11 physical pixels at each edge. These are
        // already physical coordinates, so multiplying by 1.5 would be wrong.
        assert_eq!(
            capture_crop((-11, -11, 3769, 2182), (0, 0, 3747, 2160), 3769, 2182).unwrap(),
            (11, 11, 3747, 2160)
        );
        assert_eq!(
            capture_crop((-11, -11, 3769, 2182), (0, 0, 3747, 2160), 3747, 2160).unwrap(),
            (0, 0, 3747, 2160)
        );
        // Moving to a display left of the primary does not change the crop.
        assert_eq!(
            capture_crop(
                (-3851, 89, 3769, 2182),
                (-3840, 100, 3747, 2160),
                3769,
                2182
            )
            .unwrap(),
            (11, 11, 3747, 2160)
        );
        // Borderless windows are not given a guessed title-bar crop.
        assert_eq!(
            capture_crop((80, 100, 800, 600), (80, 100, 800, 600), 800, 600).unwrap(),
            (0, 0, 800, 600)
        );
        // Changing DPI changes physical dimensions; only the exact new frame is accepted.
        assert!(capture_crop((0, 0, 1600, 1200), (16, 16, 1568, 1168), 800, 600).is_err());
        assert_eq!(
            capture_crop((0, 0, 1600, 1200), (16, 16, 1568, 1168), 1600, 1200).unwrap(),
            (16, 16, 1568, 1168)
        );
        assert!(capture_crop((0, 0, 800, 600), (-1, 0, 800, 600), 800, 600).is_err());
        assert!(capture_crop((0, 0, 800, 600), (1, 0, 800, 600), 800, 600).is_err());
    }

    #[test]
    #[ignore = "Opt-in Windows desktop check creates capture items for existing visible windows; does not record"]
    fn window_capture_items_match_physical_frame_bounds() {
        #[link(name = "runtimeobject")]
        unsafe extern "system" {
            fn RoInitialize(kind: u32) -> i32;
            fn RoUninitialize();
        }
        struct Apartment(bool);
        impl Drop for Apartment {
            fn drop(&mut self) {
                if self.0 {
                    unsafe {
                        RoUninitialize();
                    }
                }
            }
        }
        let _apartment = Apartment(unsafe { RoInitialize(1) } >= 0);
        let mut engine = crate::MediaEngine::default();
        let sources = engine.list_sources().unwrap();
        let mut checked = 0;
        let mut capture_candidate: Option<CaptureSource> = None;
        for source in sources
            .iter()
            .filter(|source| source.kind == "window")
            .take(8)
        {
            let handle = source
                .id
                .strip_prefix("window:")
                .unwrap()
                .parse::<usize>()
                .unwrap();
            let Ok((width, height)) = dogsc_gpu::capture::target_size(dogsc_gpu::capture::Target::Window(handle as isize)) else {
                eprintln!(
                    "{} rejected by WGC (protected or disappearing window)",
                    source.id
                );
                continue;
            };
            let current = engine.window_source(&source.id).unwrap();
            let _physical = crate::dpi::PhysicalCoordinates::enter();
            eprintln!("DWM {}x{} WGC {width}x{height}", current.width, current.height);
            let crop = window_capture_crop(handle, width, height).unwrap();
            assert_eq!((crop.2, crop.3), (current.width, current.height));
            assert_eq!(
                window_bounds(handle),
                Some((current.x, current.y, current.width, current.height))
            );
            eprintln!(
                "{} physical=({},{} {}x{}) WGC={}x{}",
                source.id,
                current.x,
                current.y,
                current.width,
                current.height,
                width,
                height
            );
            checked += 1;
            if capture_candidate
                .as_ref()
                .is_none_or(|candidate| current.width < candidate.width)
            {
                capture_candidate = Some(current);
            }
        }
        assert!(
            checked > 0,
            "No visible windows available for the opt-in desktop check"
        );
        let source = capture_candidate.unwrap();
        let status = engine
            .start_monitor(crate::MonitorOptions {
                source_id: source.id.clone(),
                source_kind: "window".into(),
                region: None,
                fps: 10,
                screens: vec![],
            })
            .unwrap();
        engine.stop_monitor().unwrap();
        assert_eq!((status.width, status.height), (source.width, source.height));
        assert!(status.frames > 0);
        eprintln!(
            "Actual WGC frame: {}x{}; {} frames received; monitor released",
            status.width, status.height, status.frames
        );
    }
}
