use crate::{command, MediaEngine};
use std::{
    process::Stdio,
    thread,
    time::{Duration, Instant},
};
impl MediaEngine {
    /// An encoder is selected only after it successfully encodes real frames on this machine.
    pub(crate) fn recording_encoder(&mut self) -> String {
        if let Some(encoder) = &self.encoder {
            return encoder.clone();
        }
        for encoder in ["h264_nvenc", "h264_qsv", "h264_amf"] {
            let Ok(mut child) = command(&self.ffmpeg)
                .args([
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=size=320x180:rate=30",
                    "-frames:v",
                    "3",
                    "-an",
                    "-c:v",
                    encoder,
                    "-pix_fmt",
                    "nv12",
                    "-f",
                    "null",
                    "-",
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            else {
                continue;
            };
            let deadline = Instant::now() + Duration::from_secs(8);
            loop {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        if status.success() {
                            self.encoder = Some(encoder.into());
                            return encoder.into();
                        }
                        break;
                    }
                    Ok(None) if Instant::now() < deadline => {
                        thread::sleep(Duration::from_millis(25))
                    }
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break;
                    }
                }
            }
        }
        self.encoder = Some("libx264".into());
        "libx264".into()
    }
}
pub(crate) fn encoder_args(command: &mut std::process::Command, encoder: &str) {
    command.args(["-c:v", encoder]);
    match encoder {
        "h264_nvenc" => {
            command.args([
                "-preset", "p2", "-tune", "ll", "-rc", "vbr", "-cq", "20", "-b:v", "0",
            ]);
        }
        "h264_qsv" => {
            command.args(["-preset", "veryfast", "-global_quality", "20"]);
        }
        "h264_amf" => {
            command.args([
                "-quality", "speed", "-rc", "cqp", "-qp_i", "20", "-qp_p", "20",
            ]);
        }
        _ => {
            command.args(["-preset", "ultrafast", "-crf", "20", "-tune", "zerolatency"]);
        }
    }
    command.args(["-bf", "0", "-pix_fmt", "yuv420p"]);
}

/// Export trades the recorder's low-latency settings for quality. The software
/// fallback keeps CRF 18; the hardware encoders use their equivalent constant
/// quality modes.
pub(crate) fn export_encoder_args(command: &mut std::process::Command, encoder: &str) {
    command.args(["-c:v", encoder]);
    match encoder {
        "h264_nvenc" => {
            command.args([
                "-preset", "p5", "-tune", "hq", "-rc", "vbr", "-cq", "19", "-b:v", "0", "-pix_fmt", "yuv420p",
            ]);
        }
        "h264_qsv" => {
            command.args(["-preset", "medium", "-global_quality", "19", "-pix_fmt", "nv12"]);
        }
        "h264_amf" => {
            command.args([
                "-quality", "quality", "-rc", "cqp", "-qp_i", "19", "-qp_p", "19", "-pix_fmt", "yuv420p",
            ]);
        }
        _ => {
            command.args(["-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p"]);
        }
    }
}
