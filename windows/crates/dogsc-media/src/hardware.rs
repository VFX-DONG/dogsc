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
                .stderr(Stdio::piped())
                .spawn()
            else {
                self.encoder_notes.push(format!("{encoder}: FFmpeg did not start"));
                continue;
            };
            // Read the error output while waiting so a chatty failure cannot block.
            let stderr = child.stderr.take().map(|mut pipe| {
                thread::spawn(move || {
                    let mut text = String::new();
                    let _ = std::io::Read::read_to_string(&mut pipe, &mut text);
                    text
                })
            });
            let deadline = Instant::now() + Duration::from_secs(8);
            let outcome = loop {
                match child.try_wait() {
                    Ok(Some(status)) => break status.success().then_some(()).ok_or("failed"),
                    Ok(None) if Instant::now() < deadline => {
                        thread::sleep(Duration::from_millis(25))
                    }
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break Err("timed out");
                    }
                }
            };
            let output = stderr.and_then(|t| t.join().ok()).unwrap_or_default();
            if outcome.is_ok() {
                self.encoder = Some(encoder.into());
                return encoder.into();
            }
            self.encoder_notes.push(probe_note(encoder, outcome.unwrap_err(), &output));
        }
        self.encoder = Some("libx264".into());
        "libx264".into()
    }
}
/// One line on why `encoder` was rejected: the most telling FFmpeg message
/// (e.g. "Driver does not support the required nvenc API version").
fn probe_note(encoder: &str, outcome: &str, stderr: &str) -> String {
    let lines: Vec<&str> = stderr.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let telling = lines
        .iter()
        .find(|l| ["driver", "nvenc api", "no capable devices", "not supported", "cannot load"].iter().any(|k| l.to_lowercase().contains(k)))
        .or(lines.first());
    match telling {
        Some(line) => format!("{encoder}: {outcome}: {line}"),
        None => format!("{encoder}: {outcome}"),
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

#[cfg(test)]
mod tests {
    #[test]
    fn probe_note_keeps_the_telling_line() {
        let stderr = "[h264_nvenc @ 0x1] Loaded Nvenc version 13.0\n[h264_nvenc @ 0x1] Driver does not support the required nvenc API version. Required: 13.1 Found: 13.0\n[vost#0:0] Error while opening encoder";
        assert_eq!(
            super::probe_note("h264_nvenc", "failed", stderr),
            "h264_nvenc: failed: [h264_nvenc @ 0x1] Driver does not support the required nvenc API version. Required: 13.1 Found: 13.0"
        );
        assert_eq!(super::probe_note("h264_qsv", "timed out", ""), "h264_qsv: timed out");
    }
}
