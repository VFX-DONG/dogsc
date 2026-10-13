//! The project's sound from any output time on, mixed exactly as the export
//! mixes it (the same filter graph), streamed by FFmpeg as 48 kHz stereo f32
//! samples on its stdout: what the editor preview plays.
use crate::{command, MediaEngine, MediaInfo, Result};
use dogsc_core::Project;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, Stdio},
};

/// Samples per second and channels of the stream.
pub const RATE: u32 = 48_000;
pub const CHANNELS: u32 = 2;

/// The timeline from `from` on: clips cut there, in their order.
fn excerpt(p: &Project, from: f64) -> Project {
    let mut clock = 0.0_f64;
    let mut segments = Vec::new();
    for s in &p.segments {
        let duration = s.output_duration();
        let start = clock.max(from);
        let end = clock + duration;
        if end > start + 1e-9 {
            let mut piece = s.clone();
            piece.source_start = s.source_start + (start - clock) * s.playback_rate;
            piece.source_duration = (end - start) * s.playback_rate;
            segments.push(piece);
        }
        clock = end;
    }
    let mut out = p.clone();
    out.segments = segments;
    out
}

/// Starts preview sound streams; remembers what it learnt about the files.
#[derive(Default)]
pub struct AudioMix {
    probes: HashMap<PathBuf, MediaInfo>,
    spawned: u64,
}

impl AudioMix {
    fn probe(&mut self, engine: &MediaEngine, path: &Path) -> Result<MediaInfo> {
        if let Some(info) = self.probes.get(path) {
            return Ok(info.clone());
        }
        let info = engine.probe(path)?;
        self.probes.insert(path.to_path_buf(), info.clone());
        Ok(info)
    }

    /// Learn about every file the project's sound uses (ahead of `spawn`, so
    /// starting to play does not wait for that).
    pub fn warm(&mut self, engine: &MediaEngine, p: &Project) {
        for s in &p.segments {
            let asset = p.source_for_segment(s);
            let path = PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&p.source_path));
            let _ = self.probe(engine, &path);
            let audio = asset.map(|v| &v.audio).unwrap_or(&p.audio);
            if !audio.microphone_path.is_empty() {
                let _ = self.probe(engine, Path::new(&audio.microphone_path));
            }
        }
    }

    /// FFmpeg writing the sound of output time `from` onwards to its stdout,
    /// or None when the project is silent from there. `scratch` holds the
    /// filter graph file.
    pub fn spawn(&mut self, engine: &MediaEngine, p: &Project, from: f64, scratch: &Path) -> Result<Option<Child>> {
        let total = p.output_duration();
        if from >= total - 1e-3 {
            return Ok(None);
        }
        let slice = excerpt(p, from.max(0.0));
        // Each file once, seeked to the earliest time any clip needs (keeping
        // its timestamps, which the graph trims by).
        let mut files: Vec<(PathBuf, f64)> = Vec::new();
        let index = |files: &mut Vec<(PathBuf, f64)>, path: &Path, need: f64| -> usize {
            match files.iter().position(|(p, _)| p == path) {
                Some(i) => {
                    files[i].1 = files[i].1.min(need);
                    i
                }
                None => {
                    files.push((path.to_path_buf(), need));
                    files.len() - 1
                }
            }
        };
        let mut clips = Vec::new();
        for s in &slice.segments {
            let asset = slice.source_for_segment(s);
            let path = PathBuf::from(asset.map(|v| v.source_path.as_str()).unwrap_or(&slice.source_path));
            let audio = asset.map(|v| &v.audio).unwrap_or(&slice.audio);
            let info = self.probe(engine, &path)?;
            let screen = index(&mut files, &path, s.source_start);
            let (microphone, microphone_duration) = if audio.microphone_path.is_empty() {
                (None, 0.0)
            } else {
                let mic = PathBuf::from(&audio.microphone_path);
                let mic_info = self.probe(engine, &mic)?;
                (Some(index(&mut files, &mic, (s.source_start - audio.microphone_offset).max(0.0))), mic_info.duration)
            };
            clips.push(crate::effects::ClipInput {
                screen,
                has_audio: info.has_audio,
                microphone,
                microphone_offset: audio.microphone_offset,
                microphone_duration,
            });
        }
        // Clip times are on the whole timeline (the graph shifts them by `from`).
        let music: Vec<_> = crate::effects::music_clips(p).into_iter().filter(|c| c.start + c.duration > from).collect();
        if !clips.iter().any(|c| c.has_audio || c.microphone.is_some()) && music.is_empty() {
            return Ok(None);
        }
        let mut cmd = command(&engine.ffmpeg);
        cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-copyts"]);
        for (path, need) in &files {
            // A second early: room for the decoder to settle before the cut.
            let seek = (need - 1.0).max(0.0);
            if seek > 0.0 {
                cmd.args(["-ss", &format!("{seek:.6}")]);
            }
            cmd.arg("-i").arg(path);
        }
        let mut inputs = crate::effects::Inputs { clips, music_from: from, ..Default::default() };
        for clip in music {
            cmd.arg("-i").arg(&clip.source_path);
            inputs.music.push((files.len() + inputs.music.len(), clip));
        }
        let graph = crate::export::audio_graph(&slice, &inputs);
        fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
        self.spawned += 1;
        let graph_path = scratch.join(format!("preview-audio-{}.txt", self.spawned % 4));
        fs::write(&graph_path, graph).map_err(|e| e.to_string())?;
        cmd.arg("-/filter_complex").arg(&graph_path);
        cmd.args(["-map", "[aout]", "-f", "f32le", "-ac", &CHANNELS.to_string(), "-ar", &RATE.to_string(), "-t", &format!("{:.6}", total - from), "pipe:1"]);
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
        cmd.spawn().map(Some).map_err(|e| format!("Preview sound: {e}"))
    }
}
