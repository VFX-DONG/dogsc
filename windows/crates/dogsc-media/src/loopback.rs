//! Capture the default render endpoint using WASAPI loopback.
use crate::Result;
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};
use windows::Win32::{
    Media::Audio::*,
    System::{Com::*, Performance::*},
};
pub struct Loopback {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<Result<()>>>,
    pub path: PathBuf,
}
impl Loopback {
    pub fn start(path: &Path) -> Result<Self> {
        let path = path.to_owned();
        let target = path.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let token = stop.clone();
        let (tx, rx) = mpsc::channel();
        let handle = thread::spawn(move || unsafe { capture(&target, token, tx) });
        match rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                thread: Some(handle),
                path,
            }),
            Ok(Err(e)) => {
                let _ = handle.join();
                Err(e)
            }
            Err(e) => {
                stop.store(true, Ordering::Relaxed);
                Err(format!("System audio startup: {e}"))
            }
        }
    }
    pub fn stop(mut self) -> Result<PathBuf> {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            t.join().map_err(|_| "System audio worker panicked")??;
        }
        Ok(self.path.clone())
    }
}
impl Drop for Loopback {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}
unsafe fn capture(
    path: &Path,
    stop: Arc<AtomicBool>,
    ready: mpsc::Sender<Result<()>>,
) -> Result<()> {
    if let Err(e) = CoInitializeEx(None, COINIT_MULTITHREADED).ok() {
        let msg = e.to_string();
        let _ = ready.send(Err(msg.clone()));
        return Err(msg);
    }
    struct ComGuard;
    impl Drop for ComGuard {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    let _guard = ComGuard;
    let setup = (|| -> Result<_> {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| e.to_string())?;
        let client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| e.to_string())?;
        let format = WAVEFORMATEX {
            wFormatTag: 1,
            nChannels: 2,
            nSamplesPerSec: 48000,
            nAvgBytesPerSec: 192000,
            nBlockAlign: 4,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                1_000_000,
                0,
                &format,
                None,
            )
            .map_err(|e| format!("WASAPI initialization: {e}"))?;
        let capture: IAudioCaptureClient = client.GetService().map_err(|e| e.to_string())?;
        let writer = hound::WavWriter::create(
            path,
            hound::WavSpec {
                channels: 2,
                sample_rate: 48000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .map_err(|e| e.to_string())?;
        client.Start().map_err(|e| e.to_string())?;
        Ok((client, capture, writer))
    })();
    let (client, capture, mut writer) = match setup {
        Ok(v) => {
            let _ = ready.send(Ok(()));
            v
        }
        Err(e) => {
            let _ = ready.send(Err(e.clone()));
            return Err(e);
        }
    };
    let mut frequency = 0i64;
    let mut start = 0i64;
    QueryPerformanceFrequency(&mut frequency).map_err(|e| e.to_string())?;
    QueryPerformanceCounter(&mut start).map_err(|e| e.to_string())?;
    let origin = start as f64 / frequency as f64 * 10_000_000.0;
    let mut frames_written = 0u64;
    let result = (|| -> Result<()> {
        while !stop.load(Ordering::Relaxed) {
            while capture.GetNextPacketSize().map_err(|e| e.to_string())? > 0 {
                let mut data = std::ptr::null_mut();
                let mut frames = 0;
                let mut flags = 0;
                let mut qpc = 0;
                capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut qpc))
                    .map_err(|e| e.to_string())?;
                // Device timestamps include silent gaps. Insert zeros to retain the recording clock.
                let target = if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 == 0 {
                    ((qpc as f64 - origin).max(0.0) * 48000.0 / 10_000_000.0) as u64
                } else {
                    frames_written
                };
                let gap = target.saturating_sub(frames_written).min(48000 * 60);
                for _ in 0..gap * 2 {
                    writer.write_sample(0i16).map_err(|e| e.to_string())?;
                }
                frames_written += gap;
                let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null();
                for i in 0..frames as usize * 2 {
                    let sample = if silent {
                        0
                    } else {
                        std::ptr::read_unaligned(data.add(i * 2) as *const i16)
                    };
                    writer.write_sample(sample).map_err(|e| e.to_string())?;
                }
                frames_written += frames as u64;
                capture.ReleaseBuffer(frames).map_err(|e| e.to_string())?;
            }
            thread::sleep(Duration::from_millis(5));
        }
        // A completely silent endpoint may never deliver packets; preserve elapsed silence.
        let mut now = 0i64;
        QueryPerformanceCounter(&mut now).map_err(|e| e.to_string())?;
        let target = ((now - start) as f64 / frequency as f64 * 48000.0) as u64;
        for _ in 0..target.saturating_sub(frames_written) * 2 {
            writer.write_sample(0i16).map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    let _ = client.Stop();
    writer.finalize().map_err(|e| e.to_string())?;
    result
}
