//! Named pipe that carries raw recording frames to ffmpeg.
//!
//! Loopback TCP passes through the network stack, where VPNs, proxies and
//! antivirus filters can inspect it: on such machines a 33 MB 4K frame took
//! ~250 ms to send and recordings dropped to 3-4 fps. A named pipe is a direct
//! kernel channel between the two processes.
use crate::Result;
use std::{ffi::c_void, io::Write};

type Handle = *mut c_void;
const INVALID_HANDLE: Handle = -1isize as Handle;
const PIPE_ACCESS_OUTBOUND: u32 = 0x0000_0002;
const FILE_FLAG_FIRST_PIPE_INSTANCE: u32 = 0x0008_0000;
const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x0000_0008;
const ERROR_PIPE_CONNECTED: u32 = 535;
const GENERIC_READ: u32 = 0x8000_0000;
const OPEN_EXISTING: u32 = 3;
/// Kernel buffer for queued frame bytes (advisory; the writer blocks when full).
const BUFFER: u32 = 16 << 20;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateNamedPipeW(
        name: *const u16,
        open_mode: u32,
        pipe_mode: u32,
        max_instances: u32,
        out_buffer: u32,
        in_buffer: u32,
        timeout: u32,
        security: *const c_void,
    ) -> Handle;
    fn ConnectNamedPipe(pipe: Handle, overlapped: *mut c_void) -> i32;
    fn WriteFile(file: Handle, buffer: *const u8, length: u32, written: *mut u32, overlapped: *mut c_void) -> i32;
    fn CreateFileW(
        name: *const u16,
        access: u32,
        share: u32,
        security: *const c_void,
        disposition: u32,
        flags: u32,
        template: Handle,
    ) -> Handle;
    fn CloseHandle(handle: Handle) -> i32;
    fn GetLastError() -> u32;
}

fn wide(name: &str) -> Vec<u16> {
    name.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Server end of a one-client, write-only byte pipe.
pub(crate) struct FramePipe {
    handle: Handle,
    name: String,
}
unsafe impl Send for FramePipe {}

impl FramePipe {
    /// A fresh pipe name ffmpeg can open as an input file.
    pub fn create() -> Result<Self> {
        let name = format!(r"\\.\pipe\dogsc-frames-{}-{}", std::process::id(), dogsc_core::new_id());
        let handle = unsafe {
            CreateNamedPipeW(
                wide(&name).as_ptr(),
                PIPE_ACCESS_OUTBOUND | FILE_FLAG_FIRST_PIPE_INSTANCE,
                PIPE_REJECT_REMOTE_CLIENTS,
                1,
                BUFFER,
                0,
                0,
                std::ptr::null(),
            )
        };
        if handle == INVALID_HANDLE || handle.is_null() {
            return Err(format!("Cannot create the frame pipe (error {})", unsafe { GetLastError() }));
        }
        Ok(Self { handle, name })
    }
    pub fn name(&self) -> &str {
        &self.name
    }
    /// Block until the reader (ffmpeg) opens the pipe.
    pub fn connect(&self) -> std::io::Result<()> {
        if unsafe { ConnectNamedPipe(self.handle, std::ptr::null_mut()) } != 0 {
            return Ok(());
        }
        match unsafe { GetLastError() } {
            ERROR_PIPE_CONNECTED => Ok(()),
            code => Err(std::io::Error::from_raw_os_error(code as i32)),
        }
    }
    /// Unblock a pending `connect` (e.g. ffmpeg failed to start) by briefly
    /// opening the pipe as a client.
    pub fn wake(name: &str) {
        let client = unsafe {
            CreateFileW(wide(name).as_ptr(), GENERIC_READ, 0, std::ptr::null(), OPEN_EXISTING, 0, std::ptr::null_mut())
        };
        if client != INVALID_HANDLE && !client.is_null() {
            unsafe { CloseHandle(client) };
        }
    }
}

impl Write for FramePipe {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let chunk = buf.len().min(u32::MAX as usize) as u32;
        let mut written = 0u32;
        if unsafe { WriteFile(self.handle, buf.as_ptr(), chunk, &mut written, std::ptr::null_mut()) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(written as usize)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Drop for FramePipe {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.handle) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, thread, time::Instant};

    #[test]
    fn pipe_carries_4k_frames_fast_to_a_reader() {
        let pipe = FramePipe::create().unwrap();
        let name = pipe.name().to_owned();
        let frame = vec![7u8; 3840 * 2160 * 4];
        let frames = 30;
        let reader = thread::spawn(move || {
            let mut file = std::fs::File::open(&name).unwrap();
            let mut buffer = vec![0u8; 1 << 20];
            let mut total = 0usize;
            loop {
                let n = file.read(&mut buffer).unwrap();
                if n == 0 {
                    break;
                }
                total += n;
            }
            total
        });
        let mut pipe = pipe;
        pipe.connect().unwrap();
        let start = Instant::now();
        for _ in 0..frames {
            pipe.write_all(&frame).unwrap();
        }
        drop(pipe);
        let total = reader.join().unwrap();
        let seconds = start.elapsed().as_secs_f64();
        assert_eq!(total, frame.len() * frames);
        // Far above the 30-60 fps a recording needs.
        assert!(frames as f64 / seconds > 60.0, "{:.1} fps", frames as f64 / seconds);
    }

    #[test]
    fn wake_releases_a_connect_that_has_no_reader() {
        let pipe = FramePipe::create().unwrap();
        let name = pipe.name().to_owned();
        let waiter = thread::spawn(move || pipe.connect().is_ok());
        thread::sleep(std::time::Duration::from_millis(100));
        FramePipe::wake(&name);
        assert!(waiter.join().unwrap());
    }
}
