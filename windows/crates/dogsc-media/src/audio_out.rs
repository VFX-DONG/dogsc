//! Plays a stream of 48 kHz stereo f32 samples (an `audio_stream` mix) on the
//! default output device with WASAPI, and tells how much of it has been heard:
//! the clock the editor preview's pictures follow.
use crate::{
    audio_stream::{CHANNELS, RATE},
    Result,
};
use std::{
    io::Read,
    process::Child,
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{sync_channel, Receiver, TryRecvError},
        Arc, Condvar, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use windows::Win32::{Media::Audio::*, System::Com::*};

/// Samples (both channels) per chunk read from the mix: about 43 ms.
const CHUNK: usize = 2048 * CHANNELS as usize;

/// How long the output device took, the last time, from starting to playing
/// (microseconds; some take hundreds of milliseconds). A late start skips it
/// too, so its sound comes out where the pictures are.
static START_LATENCY: AtomicU32 = AtomicU32::new(50_000);

#[derive(Clone, Copy)]
enum Start {
    Waiting,
    Play(Option<Instant>),
    Cancelled,
}

// The device may already be full when the first picture starts. Wake it
// directly, without a 1 ms polling sleep that can cost a whole Windows tick.
struct StartGate(Mutex<Start>, Condvar);
impl StartGate {
    fn new(value: Start) -> Self {
        Self(Mutex::new(value), Condvar::new())
    }

    fn signal(&self, value: Start) {
        *self.0.lock().unwrap() = value;
        self.1.notify_one();
    }

    fn wait(&self) -> Start {
        *self.1.wait_while(self.0.lock().unwrap(), |s| matches!(s, Start::Waiting)).unwrap()
    }
}

struct Shared {
    /// Seconds of the stream heard at the last reading of the device clock,
    /// and when that was; None before sound comes out.
    played: Mutex<Option<(f64, Instant)>>,
    gain: AtomicU32,
    ended: AtomicBool,
    stop: AtomicBool,
    start: StartGate,
    error: Mutex<Option<String>>,
}

pub struct Player {
    shared: Arc<Shared>,
    child: Child,
    threads: Vec<JoinHandle<()>>,
}

impl Player {
    /// Play what `child` (FFmpeg) writes to its stdout, at `gain`.
    pub fn start(child: Child, gain: f32) -> Result<Self> {
        Self::open(child, gain, true, None)
    }

    /// Like `start` for a stream whose time began now, while the mix is still
    /// starting: what would have been heard by the time it comes is skipped,
    /// so the sound joins in step (the pictures need not wait for it).
    pub fn start_late(child: Child, gain: f32) -> Result<Self> {
        Self::open(child, gain, true, Some(Instant::now()))
    }

    /// Open the device and fill it from `child`, but stay silent until `begin`:
    /// playing then starts at once.
    pub fn prepare(child: Child, gain: f32) -> Result<Self> {
        Self::open(child, gain, false, None)
    }

    /// Let a prepared player's sound out.
    pub fn begin(&self) {
        self.begin_at(Instant::now());
    }

    /// Join a running preview at its original wall-clock anchor.
    pub fn begin_at(&self, began: Instant) {
        self.shared.start.signal(Start::Play(Some(began)));
    }

    /// Silence and wake the device now. The caller can hand the player to a
    /// cleanup worker to reap FFmpeg and join the audio threads there.
    pub fn request_stop(&self) {
        self.shared.stop.store(true, Ordering::Relaxed);
        self.shared.start.signal(Start::Cancelled);
    }

    fn open(mut child: Child, gain: f32, begin: bool, late: Option<Instant>) -> Result<Self> {
        let stdout = child.stdout.take().ok_or("Preview sound has no output")?;
        let shared = Arc::new(Shared {
            played: Mutex::new(None),
            gain: AtomicU32::new(gain.to_bits()),
            ended: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            start: StartGate::new(if begin { Start::Play(late) } else { Start::Waiting }),
            error: Mutex::new(None),
        });
        // About three seconds ahead at most: FFmpeg waits while the queue is full.
        let (tx, rx) = sync_channel::<Vec<f32>>(64);
        let reader = thread::Builder::new()
            .name("preview-sound-read".into())
            .spawn(move || {
                let mut stdout = stdout;
                let mut bytes = vec![0u8; CHUNK * 4];
                loop {
                    let mut filled = 0;
                    while filled < bytes.len() {
                        match stdout.read(&mut bytes[filled..]) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => filled += n,
                        }
                    }
                    let usable = filled - filled % (4 * CHANNELS as usize);
                    if usable > 0 {
                        let samples = bytes[..usable].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
                        if tx.send(samples).is_err() {
                            return;
                        }
                    }
                    if filled < bytes.len() {
                        return; // end of the stream; dropping `tx` says so
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        let state = shared.clone();
        let player = thread::Builder::new()
            .name("preview-sound".into())
            .spawn(move || {
                if let Err(e) = unsafe { play(rx, &state) } {
                    *state.error.lock().unwrap() = Some(e);
                }
                state.ended.store(true, Ordering::Relaxed);
            })
            .map_err(|e| e.to_string())?;
        Ok(Self { shared, child, threads: vec![reader, player] })
    }

    /// Seconds of the stream heard so far; None until sound comes out (the
    /// device playing, not just started). The
    /// device clock moves in steps of some milliseconds; between readings the
    /// time runs on with the wall clock (smooth pictures), never far.
    pub fn played(&self) -> Option<f64> {
        let (heard, at) = (*self.shared.played.lock().unwrap())?;
        if self.ended() {
            return Some(heard);
        }
        Some(heard + at.elapsed().as_secs_f64().min(0.05))
    }

    pub fn set_gain(&self, gain: f32) {
        self.shared.gain.store(gain.to_bits(), Ordering::Relaxed);
    }

    /// The stream played to its end (or failed: see `error`).
    pub fn ended(&self) -> bool {
        self.shared.ended.load(Ordering::Relaxed)
    }

    pub fn error(&self) -> Option<String> {
        self.shared.error.lock().unwrap().clone()
    }
}

/// Play a moment of silence to learn how long the output device takes to
/// start (see START_LATENCY), so the first late start is in step too.
pub fn warm_up() {
    let _ = thread::Builder::new().name("preview-sound-warm".into()).spawn(|| {
        let (tx, rx) = sync_channel::<Vec<f32>>(4);
        let _ = tx.send(vec![0.0; RATE as usize / 2 * CHANNELS as usize]);
        drop(tx);
        let shared = Shared {
            played: Mutex::new(None),
            gain: AtomicU32::new(0f32.to_bits()),
            ended: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            start: StartGate::new(Start::Play(None)),
            error: Mutex::new(None),
        };
        let _ = unsafe { play(rx, &shared) };
    });
}

impl Drop for Player {
    fn drop(&mut self) {
        self.request_stop();
        let _ = self.child.kill();
        let _ = self.child.wait();
        for t in self.threads.drain(..) {
            let _ = t.join();
        }
    }
}

unsafe fn play(rx: Receiver<Vec<f32>>, shared: &Shared) -> Result<()> {
    CoInitializeEx(None, COINIT_MULTITHREADED).ok().map_err(|e| e.to_string())?;
    struct ComGuard;
    impl Drop for ComGuard {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    let _guard = ComGuard;
    let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())?;
    let device = enumerator.GetDefaultAudioEndpoint(eRender, eConsole).map_err(|e| format!("No sound output: {e}"))?;
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let block = 4 * CHANNELS;
    let format = WAVEFORMATEX {
        wFormatTag: 3, // IEEE float
        nChannels: CHANNELS as u16,
        nSamplesPerSec: RATE,
        nAvgBytesPerSec: RATE * block,
        nBlockAlign: block as u16,
        wBitsPerSample: 32,
        cbSize: 0,
    };
    // 100 ms of buffer; Windows converts to the device's own format.
    client
        .Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, 1_000_000, 0, &format, None)
        .map_err(|e| format!("Sound output: {e}"))?;
    let size = client.GetBufferSize().map_err(|e| e.to_string())?;
    let render: IAudioRenderClient = client.GetService().map_err(|e| e.to_string())?;
    let clock: IAudioClock = client.GetService().map_err(|e| e.to_string())?;
    let frequency = clock.GetFrequency().map_err(|e| e.to_string())? as f64;

    let mut queue: std::collections::VecDeque<f32> = std::collections::VecDeque::new();
    let mut finished = false;
    // More samples from the reader (waiting a little if asked); false once
    // the stream has ended.
    let take = |queue: &mut std::collections::VecDeque<f32>, wait: bool| -> Next {
        let next = if wait {
            rx.recv_timeout(Duration::from_millis(20)).map_err(|e| matches!(e, std::sync::mpsc::RecvTimeoutError::Disconnected))
        } else {
            rx.try_recv().map_err(|e| matches!(e, TryRecvError::Disconnected))
        };
        match next {
            Ok(chunk) => {
                queue.extend(chunk);
                Next::Got
            }
            Err(true) => Next::Done,
            Err(false) => Next::Empty,
        }
    };
    // Fill the device before starting it: 50 ms, or all there is.
    while queue.len() < (RATE as usize / 20) * CHANNELS as usize && !finished && !shared.stop.load(Ordering::Relaxed) {
        finished = matches!(take(&mut queue, true), Next::Done);
    }
    // A prepared player waits here, full, for the word.
    let Start::Play(late) = shared.start.wait() else { return Ok(()) };
    // Started late: drop what would have been heard by now, so the sound
    // starts where the pictures are.
    let mut skipped = 0usize; // frames
    if let Some(began) = late {
        let latency = START_LATENCY.load(Ordering::Relaxed) as f64 / 1e6;
        loop {
            let due = ((began.elapsed().as_secs_f64() + latency) * RATE as f64) as usize;
            if skipped >= due || finished || shared.stop.load(Ordering::Relaxed) {
                break;
            }
            if queue.is_empty() {
                finished = matches!(take(&mut queue, true), Next::Done);
                continue;
            }
            let frames = (due - skipped).min(queue.len() / CHANNELS as usize);
            queue.drain(..frames * CHANNELS as usize);
            skipped += frames;
        }
    }
    let mut silence = 0u64; // frames of silence written when the mix fell behind
    let mut started: Option<Instant> = None;
    let mut audible = false;
    loop {
        if shared.stop.load(Ordering::Relaxed) {
            break;
        }
        // Keep a device buffer's worth queued, taking only what is ready.
        while queue.len() < size as usize * CHANNELS as usize && !finished {
            match take(&mut queue, false) {
                Next::Got => {}
                Next::Empty => break,
                Next::Done => finished = true,
            }
        }
        let padding = client.GetCurrentPadding().map_err(|e| e.to_string())?;
        let free = size - padding;
        if free > 0 {
            let frames = (queue.len() / CHANNELS as usize).min(free as usize);
            let gain = f32::from_bits(shared.gain.load(Ordering::Relaxed));
            if frames > 0 {
                let buffer = render.GetBuffer(frames as u32).map_err(|e| e.to_string())? as *mut f32;
                let out = std::slice::from_raw_parts_mut(buffer, frames * CHANNELS as usize);
                for v in out.iter_mut() {
                    *v = queue.pop_front().unwrap_or(0.0) * gain;
                }
                render.ReleaseBuffer(frames as u32, 0).map_err(|e| e.to_string())?;
            } else if !finished && started.is_some() && padding < size / 4 {
                // The mix fell behind: keep the device fed, and the clock honest.
                let gap = (RATE / 100).min(free);
                render.GetBuffer(gap).map_err(|e| e.to_string())?;
                render.ReleaseBuffer(gap, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32).map_err(|e| e.to_string())?;
                silence += gap as u64;
            }
        }
        if started.is_none() {
            client.Start().map_err(|e| e.to_string())?;
            started = Some(Instant::now());
        }
        let (mut position, mut qpc) = (0u64, 0u64);
        clock.GetPosition(&mut position, Some(&mut qpc)).map_err(|e| e.to_string())?;
        let played = position as f64 / frequency;
        if !audible && played > 0.0 {
            audible = true;
            let latency = started.unwrap().elapsed().as_secs_f64() - played;
            START_LATENCY.store((latency.clamp(0.0, 1.0) * 1e6) as u32, Ordering::Relaxed);
        }
        if audible || finished {
            let heard = (played - silence as f64 / RATE as f64).max(0.0) + skipped as f64 / RATE as f64;
            *shared.played.lock().unwrap() = Some((heard, Instant::now()));
        }
        if finished && queue.is_empty() && client.GetCurrentPadding().map_err(|e| e.to_string())? == 0 {
            break;
        }
        thread::sleep(Duration::from_millis(4));
    }
    let _ = client.Stop();
    Ok(())
}

enum Next {
    Got,
    Empty,
    Done,
}

#[cfg(test)]
mod gate_tests {
    use super::*;

    #[test]
    fn play_before_device_priming_preserves_the_original_anchor() {
        let gate = StartGate::new(Start::Waiting);
        let began = Instant::now();
        gate.signal(Start::Play(Some(began)));
        assert!(matches!(gate.wait(), Start::Play(Some(t)) if t == began));
    }

    #[test]
    fn cancelled_preparation_wakes_the_device_without_playing() {
        let gate = Arc::new(StartGate::new(Start::Waiting));
        let waiter = gate.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let worker = thread::spawn(move || tx.send(matches!(waiter.wait(), Start::Cancelled)).unwrap());
        assert!(rx.try_recv().is_err());
        gate.signal(Start::Cancelled);
        assert!(rx.recv_timeout(Duration::from_secs(2)).unwrap());
        worker.join().unwrap();
    }
}
