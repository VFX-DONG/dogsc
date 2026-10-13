use dogsc_core::{Extra, PointerEvent};
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
/// One display of a screen group: its desktop rectangle (physical pixels) and
/// where it sits in the composed picture (normalized 0..1).
#[derive(Clone, Copy, Debug)]
pub struct PointerTile {
    pub desktop: (i32, i32, u32, u32),
    pub target: (f64, f64, f64, f64),
}
/// Map a cursor position to the composed picture of a screen group; `None`
/// when the cursor is on none of the recorded displays.
pub fn tile_position(tiles: &[PointerTile], px: i32, py: i32) -> Option<(f64, f64)> {
    let tile = tiles.iter().find(|t| {
        let (x, y, w, h) = t.desktop;
        px >= x && py >= y && px < x + w as i32 && py < y + h as i32
    })?;
    let (x, y, w, h) = tile.desktop;
    let u = (px - x) as f64 / w.max(1) as f64;
    let v = (py - y) as f64 / h.max(1) as f64;
    let (tx, ty, tw, th) = tile.target;
    Some((tx + u * tw, ty + v * th))
}
pub struct PointerRecorder {
    stop: Arc<AtomicBool>,
    worker: Option<JoinHandle<Vec<PointerEvent>>>,
}
impl PointerRecorder {
    pub fn start(
        x: i32,
        y: i32,
        width: u32,
        height: u32,
        journal: PathBuf,
        window: Option<usize>,
        tiles: Vec<PointerTile>,
    ) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let token = stop.clone();
        let worker = thread::spawn(move || {
            #[cfg(windows)]
            let _physical = crate::dpi::PhysicalCoordinates::enter();
            let origin = Instant::now();
            let mut result = vec![];
            let mut journal = File::create(journal).ok().map(BufWriter::new);
            let (mut left, mut right) = (false, false);
            // The last recorded position, outside state and cursor shape.
            let mut last: Option<(f64, f64, bool)> = None;
            let mut last_move = f64::NEG_INFINITY;
            let mut shape: Option<&'static str> = None;
            // Clears the "pressed since the last call" state of earlier clicks.
            let _ = sample();
            while !token.load(Ordering::Relaxed) {
                if let Some((px, py, l, r)) = sample() {
                    let (x, y, width, height) = window
                        .and_then(window_bounds)
                        .unwrap_or((x, y, width, height));
                    let time = origin.elapsed().as_secs_f64();
                    let grouped = (!tiles.is_empty()).then(|| tile_position(&tiles, px, py));
                    let (nx, ny) = match grouped {
                        Some(Some(position)) => position,
                        Some(None) => (0.5, 0.5),
                        None => (
                            ((px - x) as f64 / width as f64).clamp(0.0, 1.0),
                            ((py - y) as f64 / height as f64).clamp(0.0, 1.0),
                        ),
                    };
                    let outside = match grouped {
                        Some(position) => position.is_none(),
                        None => px < x || py < y || px >= x + width as i32 || py >= y + height as i32,
                    };
                    // As macOS records: a press (never its release), a move
                    // at most 240 times a second, and a change of the system
                    // cursor (unknown shapes keep the previous one).
                    let current = cursor_shape().or(shape);
                    let reshaped = current != shape;
                    shape = current;
                    let kind = if outside {
                        "hidden"
                    } else if l.pressed && !left {
                        "leftClick"
                    } else if r.pressed && !right {
                        "rightClick"
                    } else {
                        "move"
                    };
                    let changed = last != Some((nx, ny, outside));
                    let record = kind.ends_with("Click") || reshaped || (changed && time - last_move >= 1.0 / 240.0);
                    if record {
                        if !kind.ends_with("Click") {
                            last_move = time;
                        }
                        last = Some((nx, ny, outside));
                        let mut extra = Extra::new();
                        if let Some(id) = shape {
                            extra.insert("cursorAssetID".into(), id.into());
                        }
                        result.push(PointerEvent { time, x: nx, y: ny, kind: kind.into(), extra });
                        if let Some(file) = journal.as_mut() {
                            if let Some(event) = result.last() {
                                let _ = serde_json::to_writer(&mut *file, event);
                                let _ = file.write_all(b"\n");
                                if result.len().is_multiple_of(60) {
                                    let _ = file.flush();
                                }
                            }
                        }
                    }
                    left = l.down;
                    right = r.down;
                }
                thread::sleep(Duration::from_millis(4));
            }
            result
        });
        Self {
            stop,
            worker: Some(worker),
        }
    }
    pub fn finish(mut self) -> Vec<PointerEvent> {
        self.stop.store(true, Ordering::Relaxed);
        self.worker
            .take()
            .and_then(|t| t.join().ok())
            .unwrap_or_default()
    }
}
impl Drop for PointerRecorder {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn the_current_cursor_shape_is_read() {
        // Whatever shows now: a known system cursor, hidden, or (custom) none.
        let shape = cursor_shape();
        eprintln!("cursor shape: {shape:?}");
        assert!(shape.is_none_or(|s| s.starts_with("system.")));
    }
    #[test]
    fn group_pointer_lands_on_the_screen_it_is_on() {
        // 4K at x 0..3840 shown in the left half; 1080p at 3840..5760 shown in the right half.
        let tiles = [
            PointerTile { desktop: (0, 0, 3840, 2160), target: (0.0, 0.0, 0.5, 1.0) },
            PointerTile { desktop: (3840, 0, 1920, 1080), target: (0.5, 0.0, 0.5, 1.0) },
        ];
        assert_eq!(tile_position(&tiles, 1920, 1080), Some((0.25, 0.5)));
        assert_eq!(tile_position(&tiles, 3840 + 960, 540), Some((0.75, 0.5)));
        // Below the shorter display: on no recorded screen.
        assert_eq!(tile_position(&tiles, 3840 + 960, 1500), None);
        assert_eq!(tile_position(&tiles, -10, 10), None);
    }
}
/// A mouse button: held now, or pressed (and perhaps released) since the
/// last poll.
#[derive(Clone, Copy, Debug, Default)]
struct Button {
    down: bool,
    pressed: bool,
}
#[cfg(windows)]
fn sample() -> Option<(i32, i32, Button, Button)> {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCursorPos(point: *mut Point) -> i32;
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    let mut p = Point { x: 0, y: 0 };
    let button = |key: i32| {
        let state = unsafe { GetAsyncKeyState(key) };
        Button { down: state < 0, pressed: state < 0 || state & 1 != 0 }
    };
    unsafe {
        if GetCursorPos(&mut p) == 0 {
            return None;
        }
    }
    Some((p.x, p.y, button(1), button(2)))
}
#[cfg(not(windows))]
fn sample() -> Option<(i32, i32, Button, Button)> {
    None
}
/// The system cursor shown now, as a macOS cursor id (`CursorAssetID`);
/// `None` for a shape it has no counterpart for.
#[cfg(windows)]
fn cursor_shape() -> Option<&'static str> {
    use std::sync::OnceLock;
    #[repr(C)]
    struct CursorInfo {
        size: u32,
        flags: u32,
        cursor: isize,
        x: i32,
        y: i32,
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetCursorInfo(info: *mut CursorInfo) -> i32;
        fn LoadCursorW(instance: isize, name: usize) -> isize;
    }
    // The shared system cursors (IDC_*) and their macOS ids.
    static SYSTEM: OnceLock<Vec<(isize, &'static str)>> = OnceLock::new();
    let system = SYSTEM.get_or_init(|| {
        [
            (32512, "system.arrow"),
            (32650, "system.arrow"),
            (32514, "system.arrow"),
            (32513, "system.ibeam"),
            (32515, "system.crosshair"),
            (32649, "system.pointing-hand"),
            (32648, "system.not-allowed"),
        ]
        .iter()
        .map(|&(id, name)| (unsafe { LoadCursorW(0, id) }, name))
        .filter(|&(handle, _)| handle != 0)
        .collect()
    });
    let mut info = CursorInfo { size: std::mem::size_of::<CursorInfo>() as u32, flags: 0, cursor: 0, x: 0, y: 0 };
    if unsafe { GetCursorInfo(&mut info) } == 0 {
        return None;
    }
    // CURSOR_SHOWING: the application hid the cursor (typing, playback).
    if info.flags & 1 == 0 {
        return Some("system.hidden");
    }
    system.iter().find(|(handle, _)| *handle == info.cursor).map(|(_, name)| *name)
}
#[cfg(not(windows))]
fn cursor_shape() -> Option<&'static str> {
    None
}
#[cfg(windows)]
fn window_bounds(window: usize) -> Option<(i32, i32, u32, u32)> {
    crate::sources::window_bounds(window)
}
#[cfg(not(windows))]
fn window_bounds(_: usize) -> Option<(i32, i32, u32, u32)> {
    None
}
