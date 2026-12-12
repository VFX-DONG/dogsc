//! Recursively compose sequence sound as one FFmpeg graph, without cached movies.
use crate::{effects::{Inputs, ClipInput}, MediaEngine, MediaInfo, Result};
use dogsc_core::Project;
use std::path::{Path, PathBuf};

pub(crate) struct Plan { pub files: Vec<PathBuf>, pub graph: String, pub audible: bool }
pub(crate) fn plan(engine: &MediaEngine, p: &Project) -> Result<Plan> {
    p.validate_timeline_graph()?;
    struct Builder<'a> { engine: &'a MediaEngine, files: Vec<(PathBuf, MediaInfo)>, graphs: Vec<String>, next: usize }
    impl Builder<'_> {
        fn file(&mut self, path: &str) -> Result<(usize, MediaInfo)> {
            let path = Path::new(path).canonicalize().map_err(|e| format!("Audio source {path}: {e}"))?;
            if let Some((i, (_, info))) = self.files.iter().enumerate().find(|(_, (f, _))| f == &path) { return Ok((i, info.clone())); }
            let info = self.engine.probe(&path)?;
            let i = self.files.len(); self.files.push((path, info.clone())); Ok((i, info))
        }
        fn node(&mut self, p: &Project) -> Result<Option<String>> {
            let node = self.next; self.next += 1;
            let mut inputs = Inputs::default();
            let mut labels = Vec::<String>::new();
            for s in &p.segments {
                // audio_graph synthesizes silence for a hold. Building its child
                // would leave a named FFmpeg output with no consumer.
                if s.is_freeze() {
                    inputs.clips.push(ClipInput {
                        screen: labels.len(), has_audio: false, microphone: None,
                        microphone_duration: 0.0, microphone_offset: 0.0,
                    });
                    continue;
                }
                let source = p.resolve_source(s.source_id.as_deref())?;
                let screen = labels.len();
                let has_audio = if let Some(id) = s.source_id.as_deref().filter(|id| p.is_timeline_object(id)) {
                    let child = self.node(&p.timeline_object(id)?)?;
                    labels.push(child.clone().unwrap_or_default()); child.is_some()
                } else {
                    let (index, info) = self.file(source.source_path)?;
                    labels.push(format!("{index}:a")); info.has_audio
                };
                let (microphone, microphone_duration) = if source.audio.microphone_path.is_empty() { (None, 0.0) } else {
                    let (index, info) = self.file(&source.audio.microphone_path)?;
                    let local = labels.len(); labels.push(format!("{index}:a")); (info.has_audio.then_some(local), info.duration)
                };
                inputs.clips.push(ClipInput { screen, has_audio, microphone, microphone_duration, microphone_offset: source.audio.microphone_offset });
            }
            for music in crate::effects::music_clips(p) {
                let (index, info) = self.file(&music.source_path)?;
                if info.has_audio { let local = labels.len(); labels.push(format!("{index}:a")); inputs.music.push((local, music)); }
            }
            let mut mix = Vec::new();
            for (i, sticker) in p.stickers.iter().enumerate() {
                let Some(id) = sticker.media_source_id() else { continue };
                let volume = sticker.media_volume();
                if volume == 0.0 { continue; }
                let Some(track) = self.node(&p.overlay_project(id)?)? else { continue };
                let start = sticker.media_time(sticker.start);
                let duration = sticker.duration;
                let rate = crate::export::atempo(sticker.media_rate());
                let delay = (sticker.start * 48000.0).round() as u64;
                let label = format!("n{node}_overlay{i}");
                self.graphs.push(format!("[{track}]atrim=start={start},asetpts=PTS-STARTPTS,{rate},atrim=duration={duration},volume={volume},aresample=48000,adelay={delay}S:all=1[{label}]"));
                mix.push(format!("[{label}]"));
            }
            if inputs.clips.iter().any(|c| c.has_audio || c.microphone.is_some()) || !inputs.music.is_empty() {
            let graph = crate::export::audio_graph(p, &inputs);
            let mut rewritten = String::new(); let mut rest = graph.as_str();
            while let Some(start) = rest.find('[') {
                rewritten.push_str(&rest[..start]);
                let end = rest[start..].find(']').ok_or("Invalid audio graph")? + start;
                let label = &rest[start+1..end];
                let mapped = if let Some(i) = label.strip_suffix(":a").and_then(|v| v.parse::<usize>().ok()) { labels[i].clone() } else { format!("n{node}_{label}") };
                rewritten.push_str(&format!("[{mapped}]")); rest = &rest[end+1..];
            }
            rewritten.push_str(rest); self.graphs.push(rewritten);
            if mix.is_empty() { return Ok(Some(format!("n{node}_aout"))); }
            mix.push(format!("[n{node}_aout]"));
            }
            if mix.is_empty() { return Ok(None); }
            let label = format!("n{node}_mix");
            self.graphs.push(format!("{}amix=inputs={}:normalize=0,apad,atrim=duration={}[{label}]", mix.join(""),mix.len(),p.output_duration()));
            Ok(Some(label))
        }
    }
    let mut b = Builder { engine, files: vec![], graphs: vec![], next: 0 };
    let output = b.node(p)?; let audible = output.is_some();
    if let Some(output) = output { b.graphs.push(format!("[{output}]anull[aout]")); }
    Ok(Plan { files: b.files.into_iter().map(|v| v.0).collect(), graph: b.graphs.join(";\n"), audible })
}
