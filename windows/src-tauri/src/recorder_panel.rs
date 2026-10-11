use crate::workspace::Result;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};

pub const WIDTH: f64 = 328.0;
pub const RECORDING_WIDTH: f64 = 444.0;
pub const EXPANDED_WIDTH: f64 = 608.0;
pub const COLLAPSED_HEIGHT: f64 = 80.0;
pub const EXPANDED_HEIGHT: f64 = 482.0;
static RECORDING: AtomicBool = AtomicBool::new(false);

fn panel_size(expanded: bool, recording: bool) -> (f64, f64) {
    if expanded {
        (EXPANDED_WIDTH, EXPANDED_HEIGHT)
    } else {
        (
            if recording { RECORDING_WIDTH } else { WIDTH },
            COLLAPSED_HEIGHT,
        )
    }
}

/// Coordinates and outer sizes are already physical pixels. DPI only scales
/// the breathing room; multiplying the window size again would overcorrect on
/// mixed-DPI desktops, especially monitors with a negative virtual origin.
fn constrained_position(
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    origin: tauri::PhysicalPosition<i32>,
    bounds: tauri::PhysicalSize<u32>,
    scale: f64,
) -> tauri::PhysicalPosition<i32> {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    let margin = (8.0 * scale).round() as i64;
    let clamp_axis = |value: i32, extent: u32, start: i32, available: u32| {
        let gap = if i64::from(extent) + 2 * margin <= i64::from(available) {
            margin
        } else {
            0
        };
        let minimum = i64::from(start) + gap;
        let maximum =
            (i64::from(start) + i64::from(available) - i64::from(extent) - gap).max(minimum);
        i64::from(value)
            .clamp(minimum, maximum)
            .clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
    };
    tauri::PhysicalPosition::new(
        clamp_axis(position.x, size.width, origin.x, bounds.width),
        clamp_axis(position.y, size.height, origin.y, bounds.height),
    )
}

pub fn resize(app: &AppHandle, expanded: bool) -> Result<()> {
    resize_with_state(app, expanded, RECORDING.load(Ordering::Relaxed))
}

pub fn resize_with_state(app: &AppHandle, expanded: bool, recording: bool) -> Result<()> {
    RECORDING.store(recording, Ordering::Relaxed);
    let Some(window) = app.get_webview_window("recorder") else {
        return Ok(());
    };
    native_frame::install(&window)?;
    let (width, height) = panel_size(expanded, recording);
    window.set_shadow(false).map_err(|e| e.to_string())?;
    // Resolve the monitor before expansion so growing across a monitor edge
    // cannot unexpectedly select its neighbor as the destination.
    let monitor = if expanded {
        window.current_monitor().map_err(|e| e.to_string())?
    } else {
        None
    };
    // Lower the old constraint before shrinking a previously expanded window.
    window
        .set_min_size(Some(tauri::LogicalSize::new(WIDTH, COLLAPSED_HEIGHT)))
        .map_err(|e| e.to_string())?;
    window.unmaximize().map_err(|e| e.to_string())?;
    window
        .set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    window.set_resizable(false).map_err(|e| e.to_string())?;
    window.set_maximizable(false).map_err(|e| e.to_string())?;
    window.set_always_on_top(true).map_err(|e| e.to_string())?;
    window
        .set_content_protected(true)
        .map_err(|e| e.to_string())?;
    if let Some(monitor) = monitor {
        let position = window.outer_position().map_err(|e| e.to_string())?;
        let size = window.outer_size().map_err(|e| e.to_string())?;
        let work = monitor.work_area();
        // Prefer the usable work area so the expanded controls do not hide
        // underneath the taskbar. Fall back to monitor bounds if unavailable.
        let (origin, bounds) = if work.size.width > 0 && work.size.height > 0 {
            (work.position, work.size)
        } else {
            (*monitor.position(), *monitor.size())
        };
        let adjusted = constrained_position(position, size, origin, bounds, monitor.scale_factor());
        if adjusted != position {
            window.set_position(adjusted).map_err(|e| e.to_string())?;
        }
    }
    apply_shape(&window, expanded)?;
    Ok(())
}

pub fn open(app: &AppHandle, expanded: bool) -> Result<()> {
    // One label for setup, recording, pause and stop. A second creation with the
    // same label is rejected by Tauri; no duplicate control window is spawned.
    if let Some(window) = app.get_webview_window("recorder") {
        resize(app, expanded)?;
        window.show().map_err(|e| e.to_string())?;
        return window.set_focus().map_err(|e| e.to_string());
    }
    let (width, height) = panel_size(expanded, RECORDING.load(Ordering::Relaxed));
    let window = tauri::WebviewWindowBuilder::new(
        app,
        "recorder",
        tauri::WebviewUrl::App("index.html?view=recorder".into()),
    )
    // No caption is ever shown; an empty title also keeps a stray frame blank.
    .title("")
    .visible(false)
    .center()
    .inner_size(width, height)
    .min_inner_size(WIDTH, COLLAPSED_HEIGHT)
    .decorations(false)
    .shadow(false)
    .transparent(true)
    .background_color(tauri::webview::Color(0, 0, 0, 0))
    .always_on_top(true)
    .content_protected(true)
    .resizable(false)
    .maximizable(false)
    .build()
    .map_err(|e| e.to_string())?;
    native_frame::install(&window)?;
    apply_shape(&window, expanded)?;
    let shaped = window.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            if let (Ok(size), Ok(scale)) = (shaped.inner_size(), shaped.scale_factor()) {
                let expanded = size.height as f64 > COLLAPSED_HEIGHT * scale + 2.0;
                let _ = apply_shape(&shaped, expanded);
            }
        }
    });
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

/// Tao 0.37 rebuilds top-level WS_CAPTION/WS_SYSMENU even when decorations are
/// disabled. Its NCCALCSIZE handler hides the client inset, but native frame
/// painting and hit testing can still expose a title bar. Keep the actual HWND
/// borderless, including subsequent style writes for focus/topmost/passthrough.
pub(crate) mod native_frame {
    use crate::workspace::Result;

    #[cfg(windows)]
    pub fn install(window: &tauri::WebviewWindow) -> Result<()> {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as usize;
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        // SetWindowSubclass must run on the HWND's owning thread. Tauri executes
        // this inline when already on that thread, so creation is safe as well.
        window
            .run_on_main_thread(move || {
                let _ = sender.send(unsafe { win32::install_hwnd(hwnd as *mut _) });
            })
            .map_err(|e| e.to_string())?;
        receiver
            .recv_timeout(std::time::Duration::from_secs(10))
            .map_err(|e| format!("无法设置悬浮窗无标题栏样式：{e}"))?
    }

    #[cfg(not(windows))]
    pub fn install(_: &tauri::WebviewWindow) -> Result<()> {
        Ok(())
    }

    #[cfg(windows)]
    pub(super) mod win32 {
        use super::Result;
        use std::ffi::c_void;
        pub const STYLE: i32 = -16;
        pub const EXSTYLE: i32 = -20;
        // CAPTION (BORDER | DLGFRAME), THICKFRAME, SYSMENU, MIN/MAXIMIZEBOX.
        pub const FRAME_STYLE: u32 = 0x00c0_0000 | 0x0004_0000 | 0x0008_0000 | 0x0003_0000;
        // DLGMODALFRAME, WINDOWEDGE, CLIENTEDGE, STATICEDGE. Preserve layered,
        // transparent, noactivate, topmost and toolwindow flags from the caller.
        pub const FRAME_EXSTYLE: u32 = 0x1 | 0x100 | 0x200 | 0x20000;
        const SUBCLASS_ID: usize = 0x4453_4346;
        const WM_STYLECHANGING: u32 = 0x7c;
        const WM_NCDESTROY: u32 = 0x82;
        const WM_NCPAINT: u32 = 0x85;
        const WM_NCACTIVATE: u32 = 0x86;
        #[repr(C)]
        struct StyleStruct {
            old: u32,
            new: u32,
        }
        type Subclass =
            unsafe extern "system" fn(*mut c_void, u32, usize, isize, usize, usize) -> isize;
        #[link(name = "comctl32")]
        unsafe extern "system" {
            fn SetWindowSubclass(
                hwnd: *mut c_void,
                callback: Subclass,
                id: usize,
                data: usize,
            ) -> i32;
            fn RemoveWindowSubclass(hwnd: *mut c_void, callback: Subclass, id: usize) -> i32;
            fn DefSubclassProc(hwnd: *mut c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
        }
        #[link(name = "user32")]
        unsafe extern "system" {
            pub fn GetWindowLongW(hwnd: *mut c_void, index: i32) -> i32;
            pub fn SetWindowLongW(hwnd: *mut c_void, index: i32, value: i32) -> i32;
            pub fn SetWindowPos(
                hwnd: *mut c_void,
                after: *mut c_void,
                x: i32,
                y: i32,
                width: i32,
                height: i32,
                flags: u32,
            ) -> i32;
        }
        unsafe extern "system" fn borderless_proc(
            hwnd: *mut c_void,
            msg: u32,
            wparam: usize,
            lparam: isize,
            _: usize,
            _: usize,
        ) -> isize {
            if msg == WM_NCDESTROY {
                RemoveWindowSubclass(hwnd, borderless_proc, SUBCLASS_ID);
            }
            // Never paint a non-client area: activation changes otherwise redraw
            // a native caption ("DogSC · 录制" on the accent colour) over the bar.
            if msg == WM_NCPAINT {
                return 0;
            }
            if msg == WM_NCACTIVATE {
                // lParam -1 keeps activation semantics without repainting the frame.
                return DefSubclassProc(hwnd, msg, wparam, -1);
            }
            let result = DefSubclassProc(hwnd, msg, wparam, lparam);
            if msg == WM_STYLECHANGING && lparam != 0 {
                // Sanitize after other subclass handlers, before USER32 commits
                // the STYLESTRUCT. No recursive style changes or paint masking.
                let change = &mut *(lparam as *mut StyleStruct);
                match wparam as i32 {
                    STYLE => change.new &= !FRAME_STYLE,
                    EXSTYLE => change.new &= !FRAME_EXSTYLE,
                    _ => {}
                }
            }
            result
        }
        pub unsafe fn install_hwnd(hwnd: *mut c_void) -> Result<()> {
            if SetWindowSubclass(hwnd, borderless_proc, SUBCLASS_ID, 0) == 0 {
                return Err("无法保护悬浮窗的无标题栏样式。".into());
            }
            let style = GetWindowLongW(hwnd, STYLE) as u32;
            let exstyle = GetWindowLongW(hwnd, EXSTYLE) as u32;
            if style & FRAME_STYLE != 0 || exstyle & FRAME_EXSTYLE != 0 {
                SetWindowLongW(hwnd, STYLE, (style & !FRAME_STYLE) as i32);
                SetWindowLongW(hwnd, EXSTYLE, (exstyle & !FRAME_EXSTYLE) as i32);
                // FRAMECHANGED | NOMOVE | NOSIZE | NOZORDER | NOACTIVATE.
                if SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, 0, 0, 0x37) == 0 {
                    return Err("无法刷新悬浮窗原生边框。".into());
                }
            }
            if GetWindowLongW(hwnd, STYLE) as u32 & FRAME_STYLE != 0
                || GetWindowLongW(hwnd, EXSTYLE) as u32 & FRAME_EXSTYLE != 0
            {
                return Err("悬浮窗仍包含原生标题栏样式。".into());
            }
            Ok(())
        }
    }
}

#[cfg(windows)]
fn capsule_bounds(scale: f64, logical_width: f64) -> ([i32; 4], i32) {
    let px = |value: f64| (value * scale).round() as i32;
    // CSS: 12px shell, 56px capsule, 28px corners and 0 3px 8px shadow.
    // Keep a rounded 10px halo around the capsule instead of clipping its
    // shadow at the visible border or restoring a rectangular native shadow.
    (
        [px(2.0), px(2.0), px(logical_width - 2.0), px(79.0)],
        px(76.0),
    )
}
#[cfg(windows)]
fn apply_shape(window: &tauri::WebviewWindow, expanded: bool) -> Result<()> {
    use std::ffi::c_void;
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateRoundRectRgn(
            left: i32,
            top: i32,
            right: i32,
            bottom: i32,
            ellipse_width: i32,
            ellipse_height: i32,
        ) -> *mut c_void;
        fn DeleteObject(object: *mut c_void) -> i32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SetWindowRgn(window: *mut c_void, region: *mut c_void, redraw: i32) -> i32;
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let ([left, top, right, bottom], diameter) =
        capsule_bounds(scale, f64::from(size.width) / scale);
    // SetWindowRgn uses outer-window coordinates; CSS uses client coordinates.
    let inner_position = window.inner_position().map_err(|e| e.to_string())?;
    let outer_position = window.outer_position().map_err(|e| e.to_string())?;
    let dx = inner_position.x - outer_position.x;
    let dy = inner_position.y - outer_position.y;
    unsafe {
        let region = if expanded {
            std::ptr::null_mut()
        } else {
            CreateRoundRectRgn(
                left + dx,
                top + dy,
                right + dx,
                bottom + dy,
                diameter,
                diameter,
            )
        };
        if !expanded && region.is_null() {
            return Err("无法创建录制胶囊窗口区域。".into());
        }
        if SetWindowRgn(hwnd.0, region, 1) == 0 {
            if !region.is_null() {
                DeleteObject(region);
            }
            return Err("无法应用录制胶囊窗口区域。".into());
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn apply_shape(_: &tauri::WebviewWindow, _: bool) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn real_hwnd_stays_borderless_after_tao_style_rewrites_without_any_region() {
        use native_frame::win32::*;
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
            fn CreateWindowExW(
                exstyle: u32,
                class: *const u16,
                title: *const u16,
                style: u32,
                x: i32,
                y: i32,
                width: i32,
                height: i32,
                parent: *mut c_void,
                menu: *mut c_void,
                instance: *mut c_void,
                param: *mut c_void,
            ) -> *mut c_void;
            fn DestroyWindow(hwnd: *mut c_void) -> i32;
            fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
            fn GetClientRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
            fn ClientToScreen(hwnd: *mut c_void, point: *mut Point) -> i32;
        }
        struct OwnedWindow(*mut c_void);
        impl Drop for OwnedWindow {
            fn drop(&mut self) {
                unsafe {
                    DestroyWindow(self.0);
                }
            }
        }
        unsafe {
            let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let title: Vec<u16> = "DogSC borderless HWND regression\0"
                .encode_utf16()
                .collect();
            // A genuine hidden top-level HWND, initially with all frame styles.
            // Never use SetWindowRgn: clipping must not make this test pass.
            let hwnd = CreateWindowExW(
                0x100,
                class.as_ptr(),
                title.as_ptr(),
                FRAME_STYLE | 0x0400_0000,
                50,
                50,
                328,
                80,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            );
            assert!(
                !hwnd.is_null(),
                "CreateWindowExW: {}",
                std::io::Error::last_os_error()
            );
            let _owned = OwnedWindow(hwnd);
            assert_ne!(GetWindowLongW(hwnd, STYLE) as u32 & FRAME_STYLE, 0);
            install_hwnd(hwnd).unwrap();
            // TOPMOST is controlled by SetWindowPos, not SetWindowLongW.
            assert_ne!(
                SetWindowPos(hwnd, -1_isize as *mut c_void, 0, 0, 0, 0, 0x13),
                0
            );
            for (width, height) in [(328, 80), (608, 482), (364, 80), (456, 100), (328, 80)] {
                // Tao rewrites a complete style on flag changes, rather than
                // merely toggling one bit. Include the pass-through flags used
                // by capture_frame so the guard cannot silently erase them.
                let passthrough = 0x80000 | 0x20 | 0x0800_0000 | 0x8;
                SetWindowLongW(hwnd, STYLE, (FRAME_STYLE | 0x0400_0000) as i32);
                SetWindowLongW(hwnd, EXSTYLE, (FRAME_EXSTYLE | passthrough) as i32);
                assert_ne!(
                    SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, width, height, 0x36),
                    0
                );
                assert_eq!(GetWindowLongW(hwnd, STYLE) as u32 & FRAME_STYLE, 0);
                assert_eq!(GetWindowLongW(hwnd, EXSTYLE) as u32 & FRAME_EXSTYLE, 0);
                // WS_EX_TOPMOST (0x8) follows the z-order set by SetWindowPos, not
                // SetWindowLongW, so only the guard-relevant pass-through bits are compared.
                let preserved = passthrough & !0x8;
                assert_eq!(
                    GetWindowLongW(hwnd, EXSTYLE) as u32 & preserved,
                    preserved
                );
                let (mut outer, mut client, mut origin) =
                    (Rect::default(), Rect::default(), Point::default());
                assert_ne!(GetWindowRect(hwnd, &mut outer), 0);
                assert_ne!(GetClientRect(hwnd, &mut client), 0);
                assert_ne!(ClientToScreen(hwnd, &mut origin), 0);
                assert_eq!((origin.x, origin.y), (outer.left, outer.top));
                assert_eq!(
                    (client.right, client.bottom),
                    (outer.right - outer.left, outer.bottom - outer.top)
                );
                install_hwnd(hwnd).unwrap(); // Reusing an existing window is safe.
            }
        }
    }
    #[cfg(windows)]
    #[test]
    fn collapsed_capsule_matches_css_insets_and_roundness_at_every_dpi() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            for width in [WIDTH, RECORDING_WIDTH] {
                let ([left, top, right, bottom], diameter) = capsule_bounds(scale, width);
                assert_eq!(left, (2.0_f64 * scale).round() as i32);
                assert_eq!(top, left);
                assert!(((right - left) as f64 - (width - 4.0) * scale).abs() <= 1.0);
                assert!(((bottom - top) as f64 - 77.0 * scale).abs() <= 1.0);
                assert_eq!(diameter, (76.0 * scale).round() as i32);
                // Every visible border and the shadow's non-negligible halo are retained.
                assert!(left < (12.0 * scale).round() as i32);
                assert!(right > ((width - 12.0) * scale).round() as i32);
                assert!(bottom > (68.0 * scale).round() as i32);
                assert!(right < (width * scale).round() as i32);
                assert!(bottom < (COLLAPSED_HEIGHT * scale).round() as i32);
            }
        }
    }
    #[test]
    fn idle_and_recording_sizes_reserve_identical_shadow_padding() {
        assert_eq!(panel_size(false, false), (304.0 + 24.0, 56.0 + 24.0));
        assert_eq!(panel_size(false, true), (420.0 + 24.0, 56.0 + 24.0));
        assert_eq!(panel_size(true, false), (608.0, 482.0));
        assert_eq!(panel_size(true, true), panel_size(true, false));
    }
    #[test]
    fn bottom_docked_panel_expands_above_taskbar_and_retains_valid_x() {
        let result = constrained_position(
            tauri::PhysicalPosition::new(1380, 956),
            tauri::PhysicalSize::new(EXPANDED_WIDTH as u32, EXPANDED_HEIGHT as u32),
            tauri::PhysicalPosition::new(0, 0),
            tauri::PhysicalSize::new(1920, 1040),
            1.0,
        );
        assert_eq!(result, tauri::PhysicalPosition::new(1304, 550));
    }
    #[test]
    fn negative_monitor_origin_and_fractional_dpi_use_physical_size_once() {
        let result = constrained_position(
            tauri::PhysicalPosition::new(-10, 600),
            tauri::PhysicalSize::new(912, 723),
            tauri::PhysicalPosition::new(-1920, -400),
            tauri::PhysicalSize::new(1920, 1080),
            1.5,
        );
        assert_eq!(result, tauri::PhysicalPosition::new(-924, -55));
    }
    #[test]
    fn oversized_panel_keeps_drag_handle_on_screen_without_clamp_panic() {
        let result = constrained_position(
            tauri::PhysicalPosition::new(500, 800),
            tauri::PhysicalSize::new(1040, 880),
            tauri::PhysicalPosition::new(0, 0),
            tauri::PhysicalSize::new(800, 600),
            2.0,
        );
        assert_eq!(result, tauri::PhysicalPosition::new(0, 0));
        let inside = tauri::PhysicalPosition::new(40, 80);
        assert_eq!(
            constrained_position(
                inside,
                tauri::PhysicalSize::new(520, 440),
                tauri::PhysicalPosition::new(0, 0),
                tauri::PhysicalSize::new(1920, 1080),
                1.25
            ),
            inside
        );
    }
}
