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
            while !token.load(Ordering::Relaxed) {
                if let Some((px, py, l, r)) = sample() {
                    let (x, y, width, height) = window
                        .and_then(window_bounds)
                        .unwrap_or((x, y, width, height));
                    let time = origin.elapsed().as_secs_f64();
                    let nx = ((px - x) as f64 / width as f64).clamp(0.0, 1.0);
                    let ny = ((py - y) as f64 / height as f64).clamp(0.0, 1.0);
                    let kind =
                        if px < x || py < y || px >= x + width as i32 || py >= y + height as i32 {
                            "hidden"
                        } else if l && !left {
                            "leftClick"
                        } else if r && !right {
                            "rightClick"
                        } else {
                            "move"
                        };
                    result.push(PointerEvent {
                        time,
                        x: nx,
                        y: ny,
                        kind: kind.into(),
                        extra: Extra::new(),
                    });
                    if let Some(file) = journal.as_mut() {
                        if let Some(event) = result.last() {
                            let _ = serde_json::to_writer(&mut *file, event);
                            let _ = file.write_all(b"\n");
                            if result.len().is_multiple_of(60) {
                                let _ = file.flush();
                            }
                        }
                    }
                    left = l;
                    right = r;
                }
                thread::sleep(Duration::from_millis(16));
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
#[cfg(windows)]
fn sample() -> Option<(i32, i32, bool, bool)> {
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
    unsafe {
        if GetCursorPos(&mut p) == 0 {
            return None;
        }
        Some((p.x, p.y, GetAsyncKeyState(1) < 0, GetAsyncKeyState(2) < 0))
    }
}
#[cfg(not(windows))]
fn sample() -> Option<(i32, i32, bool, bool)> {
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
