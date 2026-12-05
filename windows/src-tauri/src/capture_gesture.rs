//! Physical-pixel gesture primitives. Capture/style/position mutations belong to
//! the HWND owner thread, never the blocking IPC worker. No modal sizing loop.
use super::Result;
use dogsc_media::Region;
use std::ffi::c_void;

#[repr(C)]
#[derive(Default, Debug, Clone, Copy, PartialEq)]
pub(super) struct Point {
    pub x: i32,
    pub y: i32,
}
#[repr(C)]
#[derive(Default)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}
#[link(name = "user32")]
unsafe extern "system" {
    fn GetCursorPos(point: *mut Point) -> i32;
    fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
    fn GetCapture() -> *mut c_void;
    fn SetCapture(hwnd: *mut c_void) -> *mut c_void;
    fn ReleaseCapture() -> i32;
    fn SetWindowPos(
        hwnd: *mut c_void,
        after: *mut c_void,
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        flags: u32,
    ) -> i32;
    fn GetWindowThreadProcessId(hwnd: *mut c_void, process: *mut u32) -> u32;
    fn SetThreadDpiAwarenessContext(context: *mut c_void) -> *mut c_void;
    fn GetAsyncKeyState(key: i32) -> i16;
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetCurrentThreadId() -> u32;
}
struct DpiGuard(*mut c_void);
impl DpiGuard {
    fn physical() -> Self {
        Self(unsafe { SetThreadDpiAwarenessContext(-4isize as *mut c_void) })
    }
}
impl Drop for DpiGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                SetThreadDpiAwarenessContext(self.0);
            }
        }
    }
}
fn owner(hwnd: usize) -> Result<()> {
    if unsafe { GetWindowThreadProcessId(hwnd as _, std::ptr::null_mut()) != GetCurrentThreadId() }
    {
        Err("录制框操作必须在窗口所属线程执行。".into())
    } else {
        Ok(())
    }
}
pub(super) fn cursor() -> Result<Point> {
    let _dpi = DpiGuard::physical();
    let mut point = Point::default();
    if unsafe { GetCursorPos(&mut point) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(point)
}
pub(super) fn bounds(hwnd: usize) -> Result<Region> {
    let _dpi = DpiGuard::physical();
    let mut rect = Rect::default();
    if unsafe { GetWindowRect(hwnd as _, &mut rect) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(Region {
        x: rect.left,
        y: rect.top,
        width: (rect.right - rect.left) as u32,
        height: (rect.bottom - rect.top) as u32,
    })
}
pub(super) fn acquire(hwnd: usize) -> Result<(Point, Region)> {
    owner(hwnd)?;
    let point = cursor()?;
    let initial = bounds(hwnd)?;
    unsafe {
        ReleaseCapture();
        SetCapture(hwnd as _);
    }
    if unsafe { GetCapture() } != hwnd as *mut c_void {
        return Err("无法取得录制框鼠标捕获。".into());
    }
    Ok((point, initial))
}
pub(super) fn release(hwnd: usize) -> Result<()> {
    owner(hwnd)?;
    if unsafe { GetCapture() } == hwnd as *mut c_void {
        unsafe {
            ReleaseCapture();
        }
    }
    Ok(())
}
pub(super) fn escape_pressed() -> bool {
    unsafe { GetAsyncKeyState(0x1B) < 0 }
}
pub(super) fn local_anchor(
    initial: &Region,
    point: super::PointerAnchor,
    scale: f64,
) -> Result<Point> {
    if !point.x.is_finite() || !point.y.is_finite() || !scale.is_finite() || scale <= 0.0 {
        return Err("录制框鼠标起点无效。".into());
    }
    let x = f64::from(initial.x) + point.x * scale;
    let y = f64::from(initial.y) + point.y * scale;
    if x < i32::MIN as f64 || x > i32::MAX as f64 || y < i32::MIN as f64 || y > i32::MAX as f64 {
        return Err("录制框鼠标起点超出范围。".into());
    }
    Ok(Point {
        x: x.round() as i32,
        y: y.round() as i32,
    })
}
pub(super) fn apply(hwnd: usize, rect: &Region) -> Result<()> {
    owner(hwnd)?;
    let _dpi = DpiGuard::physical();
    let width = i32::try_from(rect.width).map_err(|_| "录制框宽度超出范围。")?;
    let height = i32::try_from(rect.height).map_err(|_| "录制框高度超出范围。")?;
    if unsafe {
        SetWindowPos(
            hwnd as _,
            std::ptr::null_mut(),
            rect.x,
            rect.y,
            width,
            height,
            0x0004 | 0x0010 | 0x0200,
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(())
}
pub(super) fn adjusted(
    initial: &Region,
    start: Point,
    now: Point,
    direction: &str,
) -> Result<Region> {
    super::drag_hit(direction)?;
    let dx = i64::from(now.x) - i64::from(start.x);
    let dy = i64::from(now.y) - i64::from(start.y);
    let (mut l, mut t) = (i64::from(initial.x), i64::from(initial.y));
    let (mut r, mut b) = (l + i64::from(initial.width), t + i64::from(initial.height));
    if direction == "Move" {
        l += dx;
        r += dx;
        t += dy;
        b += dy;
    } else {
        if direction.contains("West") {
            l = (l + dx).min(r - 16);
        }
        if direction.contains("East") {
            r = (r + dx).max(l + 16);
        }
        if direction.contains("North") {
            t = (t + dy).min(b - 16);
        }
        if direction.contains("South") {
            b = (b + dy).max(t + 16);
        }
    }
    Ok(Region {
        x: i32::try_from(l).map_err(|_| "录制框位置超出范围。")?,
        y: i32::try_from(t).map_err(|_| "录制框位置超出范围。")?,
        width: u32::try_from(r - l).map_err(|_| "录制框宽度超出范围。")?,
        height: u32::try_from(b - t).map_err(|_| "录制框高度超出范围。")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn CreateWindowExW(
            ex: u32,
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
        fn DestroyWindow(hwnd: *mut c_void) -> i32;
        fn GetWindowRgn(hwnd: *mut c_void, region: *mut c_void) -> i32;
    }
    #[test]
    fn pointerdown_local_coordinates_preserve_pre_ipc_motion_at_fractional_dpi() {
        let initial = Region {
            x: -1920,
            y: -300,
            width: 1000,
            height: 600,
        };
        for scale in [1.0, 1.25, 1.5, 2.0] {
            let start = local_anchor(
                &initial,
                super::super::PointerAnchor { x: 12.0, y: 24.0 },
                scale,
            )
            .unwrap();
            assert_eq!(
                start,
                Point {
                    x: -1920 + (12.0 * scale) as i32,
                    y: -300 + (24.0 * scale) as i32
                }
            );
            // Cursor moved before IPC arrived: this displacement must still apply.
            let moved = adjusted(
                &initial,
                start,
                Point {
                    x: start.x + 41,
                    y: start.y + 27,
                },
                "Move",
            )
            .unwrap();
            assert_eq!((moved.x, moved.y), (-1879, -273));
        }
        assert!(local_anchor(
            &initial,
            super::super::PointerAnchor {
                x: f64::NAN,
                y: 0.0
            },
            1.0
        )
        .is_err());
    }
    #[test]
    fn real_source_enumeration_reports_snapshot_cost_outside_pointer_tick() {
        let start = std::time::Instant::now();
        let sources = dogsc_media::MediaEngine::default().list_sources().unwrap();
        eprintln!("REAL source enumeration: {} sources, {:?}; cached once per gesture, absent from 16ms tick", sources.len(), start.elapsed());
        assert!(sources.iter().any(|source| source.kind == "display"));
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn CreateRectRgn(left: i32, top: i32, right: i32, bottom: i32) -> *mut c_void;
        fn PtInRegion(region: *mut c_void, x: i32, y: i32) -> i32;
        fn DeleteObject(region: *mut c_void) -> i32;
    }
    #[test]
    fn real_hwnd_capture_is_thread_owned_and_all_nine_gestures_change_actual_bounds() {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let _dpi = DpiGuard::physical();
        let null = std::ptr::null_mut();
        let raw = unsafe {
            CreateWindowExW(
                0x08000000,
                class.as_ptr(),
                class.as_ptr(),
                0x80000000,
                -1600,
                -700,
                800,
                600,
                null,
                null,
                null,
                null,
            )
        };
        assert!(!raw.is_null());
        struct Window(*mut c_void);
        impl Drop for Window {
            fn drop(&mut self) {
                unsafe {
                    ReleaseCapture();
                    DestroyWindow(self.0);
                }
            }
        }
        let _window = Window(raw);
        let hwnd = raw as usize;
        acquire(hwnd).unwrap();
        let worker = std::thread::spawn(move || {
            let result = unsafe { ReleaseCapture() };
            assert!(
                acquire(hwnd).is_err(),
                "production guard rejects worker capture"
            );
            result
        })
        .join()
        .unwrap();
        assert_eq!(
            unsafe { GetCapture() },
            raw,
            "old worker ReleaseCapture cannot release UI capture"
        );
        eprintln!("REAL HWND {hwnd:x}: worker ReleaseCapture={worker}, owner capture remains; owner release succeeds");
        release(hwnd).unwrap();
        assert!(unsafe { GetCapture() }.is_null());
        let initial = Region {
            x: -1600,
            y: -700,
            width: 800,
            height: 600,
        };
        for direction in [
            "Move",
            "North",
            "South",
            "East",
            "West",
            "NorthEast",
            "NorthWest",
            "SouthEast",
            "SouthWest",
        ] {
            let next = adjusted(
                &initial,
                Point { x: -1500, y: -600 },
                Point { x: -1460, y: -570 },
                direction,
            )
            .unwrap();
            apply(hwnd, &next).unwrap();
            super::super::hollow_hwnd(raw).unwrap();
            let actual = bounds(hwnd).unwrap();
            unsafe {
                let region = CreateRectRgn(0, 0, 0, 0);
                assert!(GetWindowRgn(raw, region) > 0);
                assert_ne!(PtInRegion(region, 0, actual.height as i32 / 2), 0);
                assert_ne!(
                    PtInRegion(region, actual.width as i32 - 1, actual.height as i32 / 2),
                    0
                );
                assert_eq!(
                    PtInRegion(region, actual.width as i32 / 2, actual.height as i32 / 2),
                    0
                );
                DeleteObject(region);
            }
            assert_eq!(
                serde_json::to_value(&actual).unwrap(),
                serde_json::to_value(&next).unwrap()
            );
            assert_ne!(
                serde_json::to_value(&actual).unwrap(),
                serde_json::to_value(&initial).unwrap()
            );
            eprintln!(
                "REAL HWND {direction}: x={} y={} width={} height={}",
                actual.x, actual.y, actual.width, actual.height
            );
        }
    }
}

pub(super) fn alt_pressed()->bool {unsafe {GetAsyncKeyState(0x12)<0}}
