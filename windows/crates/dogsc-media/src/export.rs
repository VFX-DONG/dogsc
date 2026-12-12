use crate::{command, prepare_parent, MediaEngine, Result};
use dogsc_core::Project;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader},
    path::Path,
    process::Stdio,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub output_path: String,
    #[serde(default = "default_width")]
    pub width: u32,
    #[serde(default = "default_height")]
    pub height: u32,
    #[serde(default = "default_fps")]
    pub fps: u32,
    #[serde(default)]
    pub audio_only: bool,
    #[serde(default)]
    pub quality: ExportQuality,
}

/// How the picture is encoded: balanced (high quality, what DogSC always
/// made) or compact (smaller files for sharing, still clean for screen work).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportQuality {
    #[default]
    Balanced,
    Compact,
}
fn default_width() -> u32 {
    1920
}
fn default_height() -> u32 {
    1080
}
fn default_fps() -> u32 {
    30
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub progress: f64,
    pub message: String,
    pub done: bool,
}

/// Export the project: pictures on the NVIDIA GPU (decoded, composed and
/// encoded in video memory, see gpu_export), sound mixed by FFmpeg. A
/// sound-only export is FFmpeg's mix alone.
pub fn export(
    engine: &MediaEngine,
    project: &Project,
    options: &ExportOptions,
    cancel: Arc<AtomicBool>,
    progress: impl Fn(ExportProgress),
) -> Result<String> {
    project.validate()?;
    if project.output_duration() <= 0.0 {
        return Err("The timeline is empty".into());
    }
    if options.width < 2
        || options.height < 2
        || options.width > 7680
        || options.height > 7680
        || !options.width.is_multiple_of(2)
        || !options.height.is_multiple_of(2)
        || !(1..=120).contains(&options.fps)
    {
        return Err("Export dimensions must be even, between 2 and 7680; FPS between 1 and 120".into());
    }
    check_target(project, Path::new(&options.output_path))?;
    if options.audio_only {
        return mix_audio(engine, project, options, cancel, &progress);
    }
    #[cfg(windows)]
    if Path::new(&options.output_path).extension().is_some_and(|e| e.eq_ignore_ascii_case("mov") || e.eq_ignore_ascii_case("gif")) {
        return crate::rgba_export::export(engine, project, options, cancel, &progress);
    }
    #[cfg(windows)]
    return crate::gpu_export::export(engine, project, options, cancel, &progress);
    #[cfg(not(windows))]
    Err("Exporting pictures needs Windows and an NVIDIA graphics card".into())
}

/// An export must not replace any file the project reads.
fn check_target(p: &Project, target: &Path) -> Result<()> {
    let same = |path: &str| {
        let path = Path::new(path);
        !path.as_os_str().is_empty()
            && (path == target || fs::canonicalize(path).ok().zip(fs::canonicalize(target).ok()).is_some_and(|(a, b)| a == b))
    };
    let mut sources = vec![p.source_path.as_str(), p.audio.microphone_path.as_str(), p.camera.source_path.as_str()];
    sources.extend(p.screens.iter().map(|s| s.source_path.as_str()));
    for v in &p.sources {
        sources.extend([v.source_path.as_str(), v.audio.microphone_path.as_str(), v.camera.source_path.as_str()]);
        sources.extend(v.screens.iter().map(|s| s.source_path.as_str()));
    }
    sources.extend(p.stickers.iter().map(|s| s.source_path.as_str()));
    if sources.into_iter().any(same) {
        return Err("Export cannot overwrite a timeline source or its recording tracks".into());
    }
    if crate::effects::music_clips(p).iter().any(|c| same(&c.source_path)) {
        return Err("Export cannot overwrite a music source".into());
    }
    Ok(())
}

/// Resolve the requested export `[start, end]` range (timeline Work Area I/O),
/// falling back to the full timeline `[0, output_duration]`.
pub(crate) fn export_range(project: &Project) -> Result<(f64, f64)> {
    let total = project.output_duration();
    let start = project
        .extra
        .get("exportRangeStart")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let end = project
        .extra
        .get("exportRangeEnd")
        .and_then(|v| v.as_f64())
        .unwrap_or(total);
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start || end > total + 1e-6 {
        return Err("Invalid export range".into());
    }
    Ok((start, end.min(total)))
}

// Both flat and nested mixes terminate at [aout]. Keep the filter and map together.
fn range_audio_graph(mut graph: String, range: Option<(f64, f64)>) -> (String, &'static str) {
    let Some((start, end)) = range else { return (graph, "[aout]") };
    graph.push_str(&format!(
        ";[aout]atrim=start={start:.6}:end={end:.6},asetpts=PTS-STARTPTS[aout_range]"
    ));
    (graph, "[aout_range]")
}

/// The project's sound alone (AAC), mixed by FFmpeg: the clips' system sound
/// and microphone at their volumes and speeds, and the music track.
pub(crate) fn mix_audio(
    engine: &MediaEngine,
    project: &Project,
    options: &ExportOptions,
    cancel: Arc<AtomicBool>,
    progress: &impl Fn(ExportProgress),
) -> Result<String> {
    let (range_start, range_end) = export_range(project)?;
    let export_duration = (range_end - range_start).max(0.001);
    let trimmed = range_start > 1e-6 || range_end < project.output_duration() - 1e-6;
    let target = Path::new(&options.output_path);
    prepare_parent(target)?;
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let temp = target.parent().unwrap_or(Path::new(".")).join(format!(".dogsc-export-{nonce}"));
    fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(temp.clone());
    let stage = temp.join("output.m4a");
    let log_path = temp.join("ffmpeg.log");
    let log = File::create(&log_path).map_err(|e| e.to_string())?;
    let mut cmd = command(&engine.ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "warning", "-y"]);
    let graph = if project.has_nested_timeline() {
        let plan = crate::nested_audio::plan(engine, project)?;
        if !plan.audible { return Err("Sources have no audio track".into()); }
        for file in &plan.files { cmd.arg("-i").arg(file); }
        plan.graph
    } else {
    let mut inputs = crate::effects::Inputs::default();
    let mut registry = Vec::<(std::path::PathBuf, crate::MediaInfo)>::new();
    for segment in &project.segments {
        let asset = project.source_for_segment(segment);
        let path = asset.map(|v| v.source_path.as_str()).unwrap_or(&project.source_path);
        let audio = asset.map(|v| &v.audio).unwrap_or(&project.audio);
        let (screen, info) = register_input(engine, &mut cmd, &mut registry, Path::new(path))?;
        let microphone = if audio.microphone_path.is_empty() {
            None
        } else {
            Some(register_input(engine, &mut cmd, &mut registry, Path::new(&audio.microphone_path))?)
        };
        inputs.clips.push(crate::effects::ClipInput {
            screen,
            has_audio: info.has_audio,
            microphone: microphone.as_ref().map(|v| v.0),
            microphone_offset: audio.microphone_offset,
            microphone_duration: microphone.as_ref().map(|v| v.1.duration).unwrap_or(0.0),
        });
    }
    let mut next = registry.len();
    for clip in crate::effects::music_clips(project) {
        engine.probe(&clip.source_path)?;
        cmd.arg("-i").arg(&clip.source_path);
        inputs.music.push((next, clip));
        next += 1;
    }
    if !inputs.clips.iter().any(|v| v.has_audio || v.microphone.is_some()) && inputs.music.is_empty() {
        return Err("Sources have no audio track".into());
    }
    audio_graph(project, &inputs)
    };
    let (graph, output) = range_audio_graph(graph, trimmed.then_some((range_start, range_end)));
    let graph_path = temp.join("filters.txt");
    fs::write(&graph_path, graph).map_err(|e| e.to_string())?;
    cmd.arg("-/filter_complex").arg(graph_path);
    cmd.args([
        "-map",
        output,
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
    ]);
    cmd.args(["-t", &export_duration.to_string(), "-movflags", "+faststart"]);
    cmd.args(["-progress", "pipe:1", "-nostats"]).arg(&stage).stdout(Stdio::piped()).stderr(Stdio::from(log));
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let _job = crate::job::ProcessJob::attach(&child)?;
    let stdout = child.stdout.take().ok_or("FFmpeg progress pipe unavailable")?;
    let (tx, rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(std::result::Result::ok) {
            if let Some(time) = line.strip_prefix("out_time_us=").and_then(|v| v.parse::<f64>().ok()) {
                let _ = tx.send(time / 1_000_000.0);
            }
        }
    });
    let report = |value: f64| progress(ExportProgress { progress: value, message: "Mixing audio".into(), done: false });
    report(0.0);
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err("Export cancelled".into());
        }
        if let Some(t) = rx.try_iter().last() {
            report((t / export_duration).clamp(0.0, 0.999));
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        thread::sleep(Duration::from_millis(100));
    };
    let _ = reader.join();
    if !status.success() {
        return Err(format!("Export failed: {}", fs::read_to_string(&log_path).unwrap_or_default()));
    }
    engine.probe(&stage)?;
    crate::publish_file(&stage, target, true)?;
    progress(ExportProgress { progress: 1.0, message: "Export complete".into(), done: true });
    Ok(options.output_path.clone())
}

fn register_input(
    engine: &MediaEngine,
    cmd: &mut std::process::Command,
    registry: &mut Vec<(std::path::PathBuf, crate::MediaInfo)>,
    path: &Path,
) -> Result<(usize, crate::MediaInfo)> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Cannot read source {}: {e}", path.display()))?;
    if let Some((index, (_, info))) = registry.iter().enumerate().find(|(_, v)| v.0 == canonical) {
        return Ok((index, info.clone()));
    }
    let info = engine.probe(&canonical)?;
    let index = registry.len();
    cmd.arg("-i").arg(&canonical);
    registry.push((canonical, info.clone()));
    Ok((index, info))
}
/// The FFmpeg filter graph mixing the sound of `p` into `[aout]`: each clip
/// cut, sped and padded to its exact length, system sound and microphone at
/// their volumes, then the music track.
pub(crate) fn audio_graph(p: &Project, extra: &crate::effects::Inputs) -> String {
    let mut graph = Vec::new();
    let mut audio_inputs = String::new();
    let has_audio = extra.clips.iter().any(|v| v.has_audio);
    let has_microphone = extra.clips.iter().any(|v| v.microphone.is_some());
    // With music, the voice mix becomes [abase] and is mixed with the music into [aout].
    let voice = "[voice]";
    // Insert silence after tempo conversion, on the final 48 kHz clock.
    // Round absolute boundaries so fractional samples cannot accumulate.
    let mut end = 0.0;
    let samples = |time: f64| (time * 48000.0).round() as u64;
    let timing: Vec<_> = p.segments.iter().map(|s| {
        let start = s.timeline_start(end);
        let gap = samples(start) - samples(end);
        end = start + s.output_duration();
        let length = samples(end) - samples(start);
        let delay = if gap > 0 { format!(",adelay={gap}S:all=1") } else { String::new() };
        let gain=if s.extra.get("mediaMuted").and_then(|v|v.as_bool())==Some(true){0.0}
            else{s.extra.get("mediaVolume").and_then(|v|v.as_f64()).unwrap_or(1.0).clamp(0.0,2.0)};
        let volume=if gain==1.0{String::new()}else{format!(",volume={gain}")};
        format!("atrim=end_sample={length}{volume}{delay}")
    }).collect();
    let total = (p.output_duration() - extra.music_from).max(p.video_duration());
    for (i, s) in p.segments.iter().enumerate() {
        let input = &extra.clips[i];
        let screen = input.screen;
        if has_audio {
            graph.push(if input.has_audio && !s.is_freeze(){format!("[{screen}:a]atrim=start={}:duration={},asetpts=PTS-STARTPTS,{},aresample=48000,aformat=channel_layouts=stereo,apad,{}[a{i}]",s.source_start,s.source_duration,atempo(s.playback_rate),timing[i])}else{format!("anullsrc=r=48000:cl=stereo,{}[a{i}]",timing[i])});
            audio_inputs.push_str(&format!("[a{i}]"));
        }
    }
    if has_audio {
        graph.push(format!("{audio_inputs}concat=n={}:v=0:a=1[systemedited]", p.segments.len()));
    }
    if has_audio {
        graph.push(format!(
            "[systemedited]volume={}[systemaudio]",
            if p.audio.system_muted {
                0.0
            } else {
                p.audio.system_volume
            }
        ));
    }
    if has_microphone {
        let mut refs = String::new();
        for (i, s) in p.segments.iter().enumerate() {
            let input = &extra.clips[i];
            let start = (s.source_start - input.microphone_offset).max(0.0);
            let delay = (input.microphone_offset - s.source_start).max(0.0) / s.playback_rate;
            let available = (s.source_start + s.source_duration - input.microphone_offset)
                .min(input.microphone_duration)
                - start;
            graph.push(if let Some(mic)=input.microphone.filter(|_|!s.is_freeze() && available>0.0){format!("[{mic}:a]atrim=start={start}:duration={available},asetpts=PTS-STARTPTS,{},adelay={}:all=1,aresample=48000,aformat=channel_layouts=stereo,apad,{}[mic{i}]",atempo(s.playback_rate),delay*1000.0,timing[i])}else{format!("anullsrc=r=48000:cl=stereo,{}[mic{i}]",timing[i])});
            refs.push_str(&format!("[mic{i}]"));
        }
        graph.push(format!(
            "{refs}concat=n={}:v=0:a=1,volume={}[micaudio]",
            p.segments.len(),
            if p.audio.microphone_muted {
                0.0
            } else {
                p.audio.microphone_volume
            }
        ));
        if has_audio {
            graph.push(
                format!("[systemaudio][micaudio]amix=inputs=2:duration=longest:normalize=0{voice}"),
            );
        } else {
            graph.push(format!("[micaudio]anull{voice}"));
        }
    } else if has_audio {
        graph.push(format!("[systemaudio]anull{voice}"));
    }
    let base = if extra.music.is_empty() { "[aout]" } else { "[abase]" };
    if has_audio || has_microphone {
        graph.push(format!("{voice}apad,atrim=duration={total}{base}"));
    } else {
        graph.push(format!("anullsrc=r=48000:cl=stereo,atrim=duration={total}{base}"));
    }
    if !extra.music.is_empty() {
        let mut refs = String::from("[abase]");
        for (j, (input, clip)) in extra.music.iter().enumerate() {
            let mut chain = format!(
                "[{input}:a]atrim=start={}:duration={},asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume={}",
                clip.source_start, clip.duration, clip.volume
            );
            if clip.fade_in > 0.0 {
                chain.push_str(&format!(",afade=t=in:st=0:d={}", clip.fade_in));
            }
            if clip.fade_out > 0.0 {
                chain.push_str(&format!(",afade=t=out:st={}:d={}", (clip.duration - clip.fade_out).max(0.0), clip.fade_out));
            }
            // Mixing from the middle: cut what came before, after the fades.
            let skip = extra.music_from - clip.start;
            if skip > 0.0 {
                chain.push_str(&format!(",atrim=start={skip},asetpts=PTS-STARTPTS[music{j}]"));
            } else {
                chain.push_str(&format!(",adelay={}:all=1[music{j}]", (-skip * 1000.0).round()));
            }
            graph.push(chain);
            refs.push_str(&format!("[music{j}]"));
        }
        graph.push(format!(
            "{refs}amix=inputs={}:duration=first:normalize=0[aout]",
            extra.music.len() + 1
        ));
    }
    graph.join(";\n")
}
pub(crate) fn atempo(mut rate: f64) -> String {
    // Even at 1x, atempo can move the first audible sample across a silent
    // boundary. Avoid compounding that shift in nested timelines.
    if rate == 1.0 {
        return "anull".into();
    }
    // FFmpeg can fail while draining atempo when a cut is shorter than its
    // analysis window. Top up only short inputs, including intermediate
    // stages of fast playback. Both audio paths trim back to the clip length.
    const PAD: &str = "apad=whole_dur=0.1";
    let mut filters = vec![];
    while rate > 2.0 {
        filters.push(format!("{PAD},atempo=2"));
        rate /= 2.0;
    }
    while rate < 0.5 {
        filters.push(format!("{PAD},atempo=0.5"));
        rate /= 0.5;
    }
    filters.push(format!("{PAD},atempo={rate}"));
    filters.join(",")
}
/// Round both boundaries on the same frame clock, including gaps.
pub(crate) fn segment_frames(p: &Project, fps: u32) -> Vec<(u64, u64)> {
    let mut end = 0.0;
    p.segments.iter().map(|s| {
        let start = s.timeline_start(end);
        end = start + s.output_duration();
        ((start * fps as f64).round() as u64, (end * fps as f64).round() as u64)
    }).collect()
}

/// Zoom scale and focus (fractions of the cropped frame) at output time `t`;
/// later zooms take precedence (same timing as the editor).
/// Background blur in output pixels. The project stores it relative to a
/// 1080-pixel short edge; only image backgrounds are blurred.
pub(crate) fn background_blur_sigma(p: &Project, width: u32, height: u32) -> f64 {
    if !p.canvas.background.starts_with("image:") {
        return 0.0;
    }
    background_blur_sigma_for(p.canvas.background_blur, width, height)
}
/// A background blur (pixels at a 1080-pixel short side) at `width` × `height`.
pub(crate) fn background_blur_sigma_for(blur: f64, width: u32, height: u32) -> f64 {
    if !blur.is_finite() {
        return 0.0;
    }
    blur.clamp(0.0, 96.0) * f64::from(width.min(height)) / 1080.0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_mix_trims_and_maps_the_same_output() {
        let nested = "[n0_aout]anull[aout]";
        assert_eq!(range_audio_graph(nested.into(), None), (nested.into(), "[aout]"));
        let (graph, output) = range_audio_graph(nested.into(), Some((10.25, 20.0)));
        assert_eq!(graph, "[n0_aout]anull[aout];[aout]atrim=start=10.250000:end=20.000000,asetpts=PTS-STARTPTS[aout_range]");
        assert_eq!(output, "[aout_range]");
    }
    #[test]
    fn ffmpeg_versions_are_read_from_release_and_development_builds() {
        assert_eq!(crate::ffmpeg_major_of("ffmpeg version n8.1.3-18-g46d899d7a0-20261012 Copyright"), 8);
        assert_eq!(crate::ffmpeg_major_of("ffmpeg version 9.0.2-essentials_build-www.gyan.dev Copyright"), 9);
        assert_eq!(crate::ffmpeg_major_of("ffmpeg version n7.1.5-12-g1fdbca85aa-20260731"), 7);
        assert_eq!(crate::ffmpeg_major_of("ffmpeg version N-118000-gabcdef Copyright"), 99);
        assert_eq!(crate::ffmpeg_major_of("garbage"), 0);
    }
    #[test]
    fn atempo_handles_extremes() {
        assert_eq!(atempo(8.0), ["apad=whole_dur=0.1,atempo=2"; 3].join(","));
        assert_eq!(atempo(0.125), ["apad=whole_dur=0.1,atempo=0.5"; 3].join(","));
    }
    #[test]
    fn subframe_audio_survives_tempo_and_concat_without_extending_the_cut() {
        let engine = MediaEngine::default();
        if !engine.capabilities().ffmpeg {
            return;
        }
        let mut p = Project::new("Short cut", "screen.mp4", 1.0, 320, 180, 30.0);
        let mut next = p.segments[0].clone();
        p.segments[0].source_start = 0.55;
        p.segments[0].source_duration = 0.003875;
        p.segments[0].playback_rate = 1.25;
        next.source_duration = 0.5;
        next.playback_rate = 1.5;
        p.segments.push(next);
        let mut inputs = crate::effects::Inputs::default();
        for _ in &p.segments {
            inputs.clips.push(crate::effects::ClipInput {
                screen: 0, has_audio: true, microphone: None,
                microphone_offset: 0.0, microphone_duration: 0.0,
            });
        }
        let result = std::process::Command::new(&engine.ffmpeg)
            .args(["-v", "error", "-f", "lavfi", "-i", "sine=sample_rate=48000:duration=1",
                "-filter_complex", &audio_graph(&p, &inputs), "-map", "[aout]",
                "-ac", "1", "-f", "s16le", "pipe:1"])
            .output().unwrap();
        assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
        // 149 samples for the short cut, then 16,000 for the following clip.
        assert_eq!(result.stdout.len(), (149 + 16_000) * 2);
        assert!(result.stdout[..149 * 2].iter().any(|&b| b != 0));
        assert!(result.stdout[15_000 * 2..].iter().any(|&b| b != 0));
    }
    #[test]
    fn music_clips_are_mixed_with_fades_and_offsets() {
        let mut p = Project::new("Music", "screen.mp4", 10.0, 1920, 1080, 30.0);
        p.extra.insert("music".into(), serde_json::json!([
            {"sourcePath": "song.mp3", "start": 2.0, "duration": 20.0, "sourceStart": 1.5, "volume": 0.8, "fadeIn": 1.0, "fadeOut": 2.0},
            {"sourcePath": "muted.mp3", "start": 0.0, "duration": 3.0, "muted": true},
            {"sourcePath": "", "start": 0.0, "duration": 3.0},
            {"sourcePath": "late.mp3", "start": 12.0, "duration": 3.0}
        ]));
        let clips = crate::effects::music_clips(&p);
        assert_eq!(clips.len(), 2, "muted and pathless clips are dropped; late music extends the timeline");
        assert_eq!(clips[0].duration, 20.0, "music retains its authored duration");
        let mut inputs = crate::effects::Inputs::default();
        inputs.clips.push(crate::effects::ClipInput { screen: 0, has_audio: false, microphone: None, microphone_offset: 0.0, microphone_duration: 0.0 });
        inputs.music.push((1, clips[0].clone()));
        let graph = audio_graph(&p, &inputs);
        assert!(graph.contains("anullsrc=r=48000:cl=stereo,atrim=duration=22[abase]"), "{graph}");
        assert!(graph.contains("[1:a]atrim=start=1.5:duration=20,"), "{graph}");
        assert!(graph.contains("volume=0.8,afade=t=in:st=0:d=1,afade=t=out:st=18:d=2,adelay=2000:all=1[music0]"), "{graph}");
        assert!(graph.contains("[abase][music0]amix=inputs=2:duration=first:normalize=0[aout]"), "{graph}");
    }
}
