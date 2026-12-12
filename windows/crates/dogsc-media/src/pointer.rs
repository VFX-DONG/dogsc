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
            let (mut left, mut right, mut middle) = (false, false, false);
            let mut prev_keys = [false; 256];
            // The last recorded position, outside state and cursor shape.
            let mut last: Option<(f64, f64, bool)> = None;
            let mut last_move = f64::NEG_INFINITY;
            let mut shape: Option<&'static str> = None;
            // Clears the "pressed since the last call" state of earlier clicks & keys.
            let _ = sample();
            let _ = sample_pressed_keys(&mut prev_keys);
            while !token.load(Ordering::Relaxed) {
                if let Some((px, py, l, r, m)) = sample() {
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
                    } else if m.pressed && !middle {
                        "middleClick"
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
                        if kind.ends_with("Click") {
                            let mods = active_modifiers();
                            if !mods.is_empty() {
                                extra.insert("modifiers".into(), serde_json::json!(mods));
                            }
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
                    // Record keyboard presses & shortcuts (non-destructive metadata for Keystroke HUD)
                    for (label, is_shortcut) in sample_pressed_keys(&mut prev_keys) {
                        let mut extra = Extra::new();
                        extra.insert("label".into(), label.into());
                        extra.insert("shortcut".into(), is_shortcut.into());
                        if let Some(id) = shape {
                            extra.insert("cursorAssetID".into(), id.into());
                        }
                        result.push(PointerEvent { time, x: nx, y: ny, kind: "key".into(), extra });
                        if let Some(file) = journal.as_mut() {
                            if let Some(event) = result.last() {
                                let _ = serde_json::to_writer(&mut *file, event);
                                let _ = file.write_all(b"\n");
                            }
                        }
                    }
                    left = l.down;
                    right = r.down;
                    middle = m.down;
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
fn sample() -> Option<(i32, i32, Button, Button, Button)> {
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
    Some((p.x, p.y, button(1), button(2), button(4)))
}
#[cfg(not(windows))]
fn sample() -> Option<(i32, i32, Button, Button, Button)> {
    None
}
#[cfg(windows)]
fn active_modifiers() -> Vec<&'static str> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    let held = |vk: i32| unsafe { GetAsyncKeyState(vk) < 0 };
    let mut mods = Vec::new();
    if held(0x11) { mods.push("Ctrl"); }
    if held(0x12) { mods.push("Alt"); }
    if held(0x10) { mods.push("Shift"); }
    if held(0x5B) || held(0x5C) { mods.push("Win"); }
    mods
}
#[cfg(not(windows))]
fn active_modifiers() -> Vec<&'static str> {
    Vec::new()
}
#[cfg(windows)]
fn sample_pressed_keys(prev: &mut [bool; 256]) -> Vec<(String, bool)> {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
    }
    const KEYS: &[(usize, &str, bool)] = &[
        (0x08, "Backspace", true), (0x09, "Tab", true), (0x0D, "Enter", true),
        (0x1B, "Esc", true), (0x20, "Space", true), (0x21, "PgUp", true),
        (0x22, "PgDn", true), (0x23, "End", true), (0x24, "Home", true),
        (0x25, "←", true), (0x26, "↑", true), (0x27, "→", true), (0x28, "↓", true),
        (0x2E, "Del", true),
        (0x30, "0", false), (0x31, "1", false), (0x32, "2", false), (0x33, "3", false),
        (0x34, "4", false), (0x35, "5", false), (0x36, "6", false), (0x37, "7", false),
        (0x38, "8", false), (0x39, "9", false),
        (0x41, "A", false), (0x42, "B", false), (0x43, "C", false), (0x44, "D", false),
        (0x45, "E", false), (0x46, "F", false), (0x47, "G", false), (0x48, "H", false),
        (0x49, "I", false), (0x4A, "J", false), (0x4B, "K", false), (0x4C, "L", false),
        (0x4D, "M", false), (0x4E, "N", false), (0x4F, "O", false), (0x50, "P", false),
        (0x51, "Q", false), (0x52, "R", false), (0x53, "S", false), (0x54, "T", false),
        (0x55, "U", false), (0x56, "V", false), (0x57, "W", false), (0x58, "X", false),
        (0x59, "Y", false), (0x5A, "Z", false),
        (0x70, "F1", true), (0x71, "F2", true), (0x72, "F3", true), (0x73, "F4", true),
        (0x74, "F5", true), (0x75, "F6", true), (0x76, "F7", true), (0x77, "F8", true),
        (0x78, "F9", true), (0x79, "F10", true), (0x7A, "F11", true), (0x7B, "F12", true),
        (0xBA, ";", false), (0xBB, "=", false), (0xBC, ",", false), (0xBD, "-", false),
        (0xBE, ".", false), (0xBF, "/", false), (0xDB, "[", false), (0xDD, "]", false),
    ];
    let mods = active_modifiers();
    let has_cmd_mod = mods.iter().any(|m| matches!(*m, "Ctrl" | "Alt" | "Win"));
    let mut pressed = Vec::new();
    for &(vk, name, special) in KEYS {
        let down = unsafe { GetAsyncKeyState(vk as i32) < 0 };
        if down && !prev[vk] {
            let label = if mods.is_empty() {
                name.to_string()
            } else {
                format!("{} + {name}", mods.join(" + "))
            };
            let is_shortcut = has_cmd_mod || special || (!mods.is_empty() && name.len() == 1 && !name.chars().all(|c| c.is_ascii_alphabetic()));
            pressed.push((label, is_shortcut));
        }
        prev[vk] = down;
    }
    pressed
}
#[cfg(not(windows))]
fn sample_pressed_keys(_prev: &mut [bool; 256]) -> Vec<(String, bool)> {
    Vec::new()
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
