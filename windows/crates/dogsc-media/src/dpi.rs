//! Physical desktop coordinates independent of the host process's DPI manifest.
use std::ffi::c_void;
#[link(name = "user32")]
unsafe extern "system" {
    fn SetThreadDpiAwarenessContext(context: *mut c_void) -> *mut c_void;
}
pub(crate) struct PhysicalCoordinates(*mut c_void);
impl PhysicalCoordinates {
    pub(crate) fn enter() -> Self {
        Self(unsafe { SetThreadDpiAwarenessContext(-4isize as *mut c_void) })
    }
}
impl Drop for PhysicalCoordinates {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                SetThreadDpiAwarenessContext(self.0);
            }
        }
    }
}
