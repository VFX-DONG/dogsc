//! Presentation telemetry. Successful swap-chain submissions, desktop timing,
//! and DXGI display counters are distinct. A remote client may display fewer.
use dogsc_gpu::Surface;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

#[cfg(windows)]
fn desktop() -> (Option<f64>, bool) {
    use windows::Win32::{
        Foundation::HWND,
        Graphics::Dwm::{DwmGetCompositionTimingInfo, DWM_TIMING_INFO},
        UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION},
    };
    let remote = unsafe { GetSystemMetrics(SM_REMOTESESSION) != 0 };
    let mut info = DWM_TIMING_INFO {
        cbSize: std::mem::size_of::<DWM_TIMING_INFO>() as u32,
        ..Default::default()
    };
    let hz = unsafe { DwmGetCompositionTimingInfo(HWND::default(), &mut info) }
        .ok()
        .and_then(|_| {
            [info.rateCompose, info.rateRefresh]
                .into_iter()
                .find_map(|r| {
                    (r.uiNumerator > 0 && r.uiDenominator > 0)
                        .then(|| r.uiNumerator as f64 / r.uiDenominator as f64)
                })
        });
    (hz, remote)
}

#[cfg(not(windows))]
fn desktop() -> (Option<f64>, bool) {
    (None, false)
}

fn dxgi(view: Option<&Surface>) -> Option<Value> {
    view?.frame_counters().map(|(present, refresh, sync)| {
        json!({
            "presentCount": present, "refreshCount": refresh, "syncRefreshCount": sync
        })
    })
}

#[derive(Default)]
pub(super) struct FrameTimes {
    pub configure: Duration,
    pub render: Duration,
    pub present: Duration,
    pub emit: Duration,
    pub main: bool,
    pub monitor: bool,
}

#[derive(Default)]
struct Sample {
    frames: u32,
    exact: u32,
    main: u32,
    monitor: u32,
    total: f64,
    max: f64,
    render: f64,
    render_max: f64,
    present: f64,
    present_max: f64,
    configure_max: f64,
    emit_max: f64,
    intervals: Vec<f64>,
}

pub(super) struct PresentationStats {
    start: Instant,
    window: Instant,
    last: Option<Instant>,
    first_ms: Option<f64>,
    sound_pending_ms: Option<f64>,
    audio_ms: Option<f64>,
    unpaced: usize,
    sample: Sample,
}

impl PresentationStats {
    pub fn new(now: Instant) -> Self {
        Self {
            start: now,
            window: now,
            last: None,
            first_ms: None,
            sound_pending_ms: None,
            audio_ms: None,
            unpaced: 0,
            sample: Sample::default(),
        }
    }

    pub fn sound(&mut self, prepared: bool, audible: bool) {
        if prepared && self.sound_pending_ms.is_none() {
            self.sound_pending_ms = Some(ms(self.start.elapsed()));
        }
        if audible && self.audio_ms.is_none() {
            self.audio_ms = Some(ms(self.start.elapsed()));
        }
    }

    pub fn record(&mut self, at: Instant, drawn: Duration, frame: &FrameTimes, exact: bool) {
        let s = &mut self.sample;
        self.first_ms
            .get_or_insert(ms(at.duration_since(self.start)));
        if let Some(last) = self.last.replace(at) {
            s.intervals.push(ms(at.duration_since(last)));
        }
        // Normally Present(1) is the only pacing mechanism. If a hidden
        // driver stops blocking for many successive frames, avoid busy looping.
        self.unpaced =
            if frame.present < Duration::from_millis(1) && drawn < Duration::from_millis(3) {
                self.unpaced + 1
            } else {
                0
            };
        s.frames += 1;
        s.exact += u32::from(exact);
        s.main += u32::from(frame.main);
        s.monitor += u32::from(frame.monitor);
        s.total += ms(drawn);
        s.max = s.max.max(ms(drawn));
        s.render += ms(frame.render);
        s.render_max = s.render_max.max(ms(frame.render));
        s.present += ms(frame.present);
        s.present_max = s.present_max.max(ms(frame.present));
        s.configure_max = s.configure_max.max(ms(frame.configure));
        s.emit_max = s.emit_max.max(ms(frame.emit));
    }
    pub fn needs_backoff(&self) -> bool {
        self.unpaced >= 12
    }
    pub fn due(&self) -> bool {
        self.window.elapsed() >= Duration::from_secs(1)
    }
    pub fn report(
        &mut self,
        session: u64,
        playing: bool,
        time: f64,
        exact: bool,
        main: Option<&Surface>,
        monitor: Option<&Surface>,
    ) -> Option<Value> {
        let now = Instant::now();
        let seconds = now.duration_since(self.window).as_secs_f64();
        self.window = now;
        let mut s = std::mem::take(&mut self.sample);
        if s.frames == 0 {
            return None;
        }
        s.intervals.sort_by(f64::total_cmp);
        let (desktop_hz, remote) = desktop();
        let n = f64::from(s.frames);
        let p95 = s
            .intervals
            .get((s.intervals.len() * 95).div_ceil(100).saturating_sub(1));
        Some(json!({
            "session":session, "playing":playing,"time":time,"exact":exact,
            "frames":s.frames,"seconds":seconds,"averageMs":s.total/n,"maxMs":s.max,
            "exactFrames":s.exact,"firstPresentMs":self.first_ms,
            "intervalP95Ms":p95,"intervalMaxMs":s.intervals.last(),
            "renderAverageMs":s.render/n,"renderMaxMs":s.render_max,
            "presentAverageMs":s.present/n,"presentMaxMs":s.present_max,
            "configureMaxMs":s.configure_max,"emitMaxMs":s.emit_max,
            "soundReadyMs":self.sound_pending_ms,"audioClockMs":self.audio_ms,
            "mainPresents":s.main,"monitorPresents":s.monitor,
            "mainDxgi":dxgi(main),"monitorDxgi":dxgi(monitor),
            "desktopHz":desktop_hz,"remoteSession":remote
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_unpaced_swap_chains_back_off() {
        let now = Instant::now();
        let mut s = PresentationStats::new(now);
        for i in 1..=12 {
            s.record(
                now + Duration::from_millis(i),
                Duration::ZERO,
                &FrameTimes::default(),
                true,
            );
        }
        assert!(s.needs_backoff());
        let frame = FrameTimes {
            present: Duration::from_millis(8),
            main: true,
            ..Default::default()
        };
        s.record(now + Duration::from_millis(20), frame.present, &frame, true);
        assert!(!s.needs_backoff());
    }
    #[test]
    fn reports_include_start_and_cross_window_intervals() {
        let start = Instant::now() - Duration::from_secs(2);
        let mut s = PresentationStats::new(start);
        let frame = FrameTimes {
            present: Duration::from_millis(12),
            render: Duration::from_millis(4),
            main: true,
            monitor: true,
            ..Default::default()
        };
        for i in [20, 36, 52] {
            s.record(
                start + Duration::from_millis(i),
                Duration::from_millis(16),
                &frame,
                i != 36,
            );
        }
        let r = s.report(42, true, 1., true, None, None).unwrap();
        assert_eq!(r["frames"], 3);
        assert_eq!(r["exactFrames"], 2);
        assert_eq!(r["mainPresents"], 3);
        assert_eq!(r["monitorPresents"], 3);
        assert_eq!(r["firstPresentMs"], 20.);
        assert_eq!(r["intervalP95Ms"], 16.);
        assert_eq!(r["presentAverageMs"], 12.);
        assert_eq!(r["renderAverageMs"], 4.);
        assert!(r["mainDxgi"].is_null());
        println!(
            "desktopHz={} remoteSession={}",
            r["desktopHz"], r["remoteSession"]
        );
        s.record(
            start + Duration::from_millis(100),
            Duration::from_millis(16),
            &frame,
            true,
        );
        let r = s.report(42, false, 1.1, true, None, None).unwrap();
        assert_eq!(r["intervalMaxMs"], 48.);
        assert_eq!(r["firstPresentMs"], 20.);
        assert_eq!(r["frames"], 1);
        assert!(s.report(42, false, 1.1, true, None, None).is_none());
    }
}
