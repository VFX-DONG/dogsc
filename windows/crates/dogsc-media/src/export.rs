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

pub fn export(
    engine: &MediaEngine,
    project: &Project,
    options: &ExportOptions,
    cancel: Arc<AtomicBool>,
    progress: impl Fn(ExportProgress),
) -> Result<String> {
    let encoder = engine.export_encoder();
    match render(engine, project, options, cancel.clone(), &progress, None) {
        // A hardware encoder that passed the probe can still reject a real
        // export (driver limits, resolution); software encoding is always available.
        Err(error)
            if encoder != "libx264" && !options.audio_only && !cancel.load(Ordering::Relaxed) =>
        {
            progress(ExportProgress {
                progress: 0.0,
                message: format!("{encoder} failed; retrying with software encoding"),
                done: false,
            });
            let software = MediaEngine::new(&engine.ffmpeg, &engine.ffprobe);
            render(&software, project, options, cancel, &progress, None)
                .map_err(|retry| format!("{error}\n{retry}"))
        }
        result => result,
    }
}
pub(crate) fn render(
    engine: &MediaEngine,
    project: &Project,
    options: &ExportOptions,
    cancel: Arc<AtomicBool>,
    progress: impl Fn(ExportProgress),
    frame_time: Option<f64>,
) -> Result<String> {
    project.validate()?;
    if project.segments.is_empty() {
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
        return Err(
            "Export dimensions must be even, between 2 and 7680; FPS between 1 and 120".into(),
        );
    }
    let source = Path::new(&project.source_path);
    let target = Path::new(&options.output_path);
    if source == target
        || fs::canonicalize(source)
            .ok()
            .zip(fs::canonicalize(target).ok())
            .map(|(a, b)| a == b)
            .unwrap_or(false)
    {
        return Err("Export cannot overwrite the source recording".into());
    }
    prepare_parent(target)?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let temp = target
        .parent()
        .unwrap_or(Path::new("."))
        .join(format!(".dogsc-export-{nonce}"));
    fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    struct Cleanup(std::path::PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(temp.clone());
    let stage = temp.join(if frame_time.is_some() {
        "output.png"
    } else if options.audio_only {
        "output.m4a"
    } else {
        "output.mp4"
    });
    let log_path = temp.join("ffmpeg.log");
    let log = File::create(&log_path).map_err(|e| e.to_string())?;
    let mut cmd = command(&engine.ffmpeg);
    cmd.args(["-hide_banner", "-loglevel", "warning", "-y"]);
    let mut inputs = crate::effects::Inputs::default();
    let mut registry = Vec::<(std::path::PathBuf, crate::MediaInfo)>::new();
    for segment in &project.segments {
        let asset = project.source_for_segment(segment);
        let path = asset
            .map(|v| v.source_path.as_str())
            .unwrap_or(&project.source_path);
        let camera = asset.map(|v| &v.camera).unwrap_or(&project.camera);
        let audio = asset.map(|v| &v.audio).unwrap_or(&project.audio);
        let (screen, info) =
            register_input(engine, &mut cmd, &mut registry, Path::new(path), target)?;
        let microphone = if audio.microphone_path.is_empty() {
            None
        } else {
            Some(register_input(
                engine,
                &mut cmd,
                &mut registry,
                Path::new(&audio.microphone_path),
                target,
            )?)
        };
        let camera_input =
            if options.audio_only || !project.camera.enabled || camera.source_path.is_empty() {
                None
            } else {
                Some(register_input(
                    engine,
                    &mut cmd,
                    &mut registry,
                    Path::new(&camera.source_path),
                    target,
                )?)
            };
        inputs.clips.push(crate::effects::ClipInput {
            screen,
            has_audio: info.has_audio,
            microphone: microphone.as_ref().map(|v| v.0),
            microphone_offset: audio.microphone_offset,
            microphone_duration: microphone.as_ref().map(|v| v.1.duration).unwrap_or(0.0),
            camera: camera_input.as_ref().map(|v| v.0),
            camera_duration: camera_input.as_ref().map(|v| v.1.duration).unwrap_or(0.0),
            camera_timing: camera.clone(),
        });
    }
    let has_audio = inputs
        .clips
        .iter()
        .any(|v| v.has_audio || v.microphone.is_some());
    if options.audio_only && !has_audio && crate::effects::music_clips(project).is_empty() {
        return Err("Sources have no audio track".into());
    }
    let mut next = registry.len();
    if !options.audio_only {
        if let Some(path) = crate::effects::prepare_background(
            &project.canvas.background,
            options.width,
            options.height,
            &temp,
        )? {
            cmd.args(["-loop", "1", "-framerate", &options.fps.to_string(), "-i"])
                .arg(path);
            inputs.background = Some(next);
            next += 1;
        }
        for sticker in &project.stickers {
            engine.probe(&sticker.source_path)?;
            let image = Path::new(&sticker.source_path)
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| {
                    matches!(
                        s.to_ascii_lowercase().as_str(),
                        "png" | "jpg" | "jpeg" | "webp" | "bmp"
                    )
                })
                .unwrap_or(false);
            if image {
                cmd.args(["-loop", "1", "-framerate", &options.fps.to_string()]);
            } else {
                cmd.args(["-stream_loop", "-1"]);
            }
            cmd.arg("-i").arg(&sticker.source_path);
            inputs.stickers.push(next);
            next += 1;
        }
        if (!project.pointer_events.is_empty()
            || project.sources.iter().any(|v| !v.pointer_events.is_empty()))
            && (project.cursor.visible || project.cursor.click_effect)
        {
            progress(ExportProgress {
                progress: 0.0,
                message: "Preparing cursor animation".into(),
                done: false,
            });
            let (movie, commands) =
                crate::effects::cursor_movie(&engine.ffmpeg, project, options.fps, &temp, &cancel)?;
            cmd.arg("-i").arg(movie);
            inputs.cursor = Some((next, crate::effects::ffpath(&commands)));
            next += 1;
        }
        if project.zooms.iter().any(|z| z.focus_effect.is_some())
            || project
                .screen_motions
                .iter()
                .any(|m| m.focus_effect.is_some())
        {
            progress(ExportProgress {
                progress: 0.0,
                message: "Preparing focus effect".into(),
                done: false,
            });
            let (movie, commands) =
                crate::effects::focus_movie(&engine.ffmpeg, project, options.fps, &temp, &cancel)?;
            cmd.arg("-i").arg(movie);
            inputs.focus = Some((next, crate::effects::ffpath(&commands)));
            next += 1;
        }
    }
    if !options.audio_only {
        if let Some(list) = crate::effects::subtitle_track(project) {
            cmd.args(["-f", "concat", "-safe", "0", "-i"]).arg(list);
            inputs.subtitles = Some(next);
            next += 1;
        }
    }
    for clip in crate::effects::music_clips(project) {
        let path = Path::new(&clip.source_path);
        if target == path || target.canonicalize().ok().zip(path.canonicalize().ok()).is_some_and(|(a, b)| a == b) {
            return Err("Export cannot overwrite a music source".into());
        }
        engine.probe(path)?;
        cmd.arg("-i").arg(path);
        inputs.music.push((next, clip));
        next += 1;
    }
    let _ = next;
    let has_audio = has_audio || !inputs.music.is_empty();
    let mut graph = filter_graph_with_inputs(project, options, &inputs)?;
    if frame_time.is_some() && has_audio {
        graph.push_str(";[aout]anullsink");
    }
    let graph_path = temp.join("filters.txt");
    fs::write(&graph_path, graph).map_err(|e| e.to_string())?;
    cmd.arg("-/filter_complex").arg(graph_path);
    if let Some(time) = frame_time {
        cmd.args([
            "-map",
            "[vout]",
            "-an",
            "-ss",
            &time.to_string(),
            "-frames:v",
            "1",
            "-c:v",
            "png",
            "-f",
            "image2",
            "-update",
            "1",
        ]);
    } else if options.audio_only {
        cmd.args(["-map", "[aout]", "-vn", "-c:a", "aac", "-b:a", "192k"]);
    } else {
        cmd.args(["-map", "[vout]"]);
        crate::hardware::export_encoder_args(&mut cmd, &engine.export_encoder());
        cmd.args(["-r", &options.fps.to_string()]);
        if has_audio {
            cmd.args(["-map", "[aout]", "-c:a", "aac", "-b:a", "192k"]);
        } else {
            cmd.arg("-an");
        }
    }
    if frame_time.is_none() {
        cmd.args([
            "-t",
            &project.output_duration().to_string(),
            "-movflags",
            "+faststart",
        ]);
    }
    cmd.args(["-progress", "pipe:1", "-nostats"])
        .arg(&stage)
        .stdout(Stdio::piped())
        .stderr(Stdio::from(log));
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let _job = crate::job::ProcessJob::attach(&child)?;
    let stdout = child
        .stdout
        .take()
        .ok_or("FFmpeg progress pipe unavailable")?;
    let (tx, rx) = mpsc::channel();
    let reader = thread::spawn(move || {
        for line in BufReader::new(stdout)
            .lines()
            .map_while(std::result::Result::ok)
        {
            if let Some(time) = line
                .strip_prefix("out_time_us=")
                .and_then(|v| v.parse::<f64>().ok())
            {
                let _ = tx.send(time / 1_000_000.0);
            }
        }
    });
    progress(ExportProgress {
        progress: 0.0,
        message: "Rendering timeline".into(),
        done: false,
    });
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err("Export cancelled".into());
        }
        let mut latest = None;
        for time in rx.try_iter() {
            latest = Some(time)
        }
        if let Some(t) = latest {
            progress(ExportProgress {
                progress: (t / project.output_duration()).clamp(0.0, 0.999),
                message: "Rendering timeline".into(),
                done: false,
            });
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        thread::sleep(Duration::from_millis(100));
    };
    let _ = reader.join();
    if !status.success() {
        return Err(format!(
            "Export failed: {}",
            fs::read_to_string(&log_path).unwrap_or_default()
        ));
    }
    engine.probe(&stage)?;
    crate::publish_file(&stage, target, true)?;
    progress(ExportProgress {
        progress: 1.0,
        message: "Export complete".into(),
        done: true,
    });
    Ok(options.output_path.clone())
}

fn register_input(
    engine: &MediaEngine,
    cmd: &mut std::process::Command,
    registry: &mut Vec<(std::path::PathBuf, crate::MediaInfo)>,
    path: &Path,
    target: &Path,
) -> Result<(usize, crate::MediaInfo)> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Cannot read source {}: {e}", path.display()))?;
    if target == path || target.canonicalize().ok().is_some_and(|p| p == canonical) {
        return Err("Export cannot overwrite a timeline source or its recording tracks".into());
    }
    if let Some((index, (_, info))) = registry.iter().enumerate().find(|(_, v)| v.0 == canonical) {
        return Ok((index, info.clone()));
    }
    let info = engine.probe(&canonical)?;
    let index = registry.len();
    cmd.arg("-i").arg(&canonical);
    registry.push((canonical, info.clone()));
    Ok((index, info))
}
pub(crate) fn filter_graph_with_inputs(
    p: &Project,
    o: &ExportOptions,
    extra: &crate::effects::Inputs,
) -> Result<String> {
    let mut graph = Vec::new();
    let mut inputs = String::new();
    let has_audio = extra.clips.iter().any(|v| v.has_audio);
    let has_microphone = extra.clips.iter().any(|v| v.microphone.is_some());
    // With music, the voice mix becomes [abase] and is mixed with the music into [aout].
    let voice = if extra.music.is_empty() { "[aout]" } else { "[abase]" };
    for (i, s) in p.segments.iter().enumerate() {
        let input = &extra.clips[i];
        let screen = input.screen;
        if !o.audio_only {
            let placement = p.segment_layout(s)?;
            let width = placement.width.round().max(1.0) as u32;
            let height = placement.height.round().max(1.0) as u32;
            let left = placement.left.round() as i64;
            let top = placement.top.round() as i64;
            // Normalize each source into a transparent project plane, retaining
            // its own aspect ratio and pixel placement. Crop oversized sources.
            graph.push(format!(
                "[{screen}:v]trim=start={}:duration={},setpts=(PTS-STARTPTS)/{},fps={},format=rgba,scale={width}:{height},crop={}:{}:{}:{}:exact=1,pad={}:{}:{}:{}:color=black@0,setsar=1,format=rgba,settb=AVTB[v{i}]",
                s.source_start, s.source_duration, s.playback_rate, o.fps,
                width.min(p.width),height.min(p.height),(-left).max(0),(-top).max(0),
                p.width,p.height,left.max(0),top.max(0)
            ));
            inputs.push_str(&format!("[v{i}]"));
        }
        if has_audio {
            graph.push(if input.has_audio{format!("[{screen}:a]atrim=start={}:duration={},asetpts=PTS-STARTPTS,{},aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration={}[a{i}]",s.source_start,s.source_duration,atempo(s.playback_rate),s.output_duration())}else{format!("anullsrc=r=48000:cl=stereo,atrim=duration={}[a{i}]",s.output_duration())});
            inputs.push_str(&format!("[a{i}]"));
        }
    }
    let outv = if o.audio_only { "" } else { "[edited]" };
    let outa = if has_audio { "[systemedited]" } else { "" };
    if !o.audio_only || has_audio {
        graph.push(format!(
            "{inputs}concat=n={}:v={}:a={}{}{}",
            p.segments.len(),
            if o.audio_only { 0 } else { 1 },
            if has_audio { 1 } else { 0 },
            outv,
            outa
        ));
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
            graph.push(if let Some(mic)=input.microphone.filter(|_|available>0.0){format!("[{mic}:a]atrim=start={start}:duration={available},asetpts=PTS-STARTPTS,{},adelay={}:all=1,aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration={}[mic{i}]",atempo(s.playback_rate),delay*1000.0,s.output_duration())}else{format!("anullsrc=r=48000:cl=stereo,atrim=duration={}[mic{i}]",s.output_duration())});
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
    if !extra.music.is_empty() {
        let total = p.output_duration();
        if !has_audio && !has_microphone {
            graph.push(format!("anullsrc=r=48000:cl=stereo,atrim=duration={total}[abase]"));
        }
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
            chain.push_str(&format!(",adelay={}:all=1[music{j}]", (clip.start * 1000.0).round()));
            graph.push(chain);
            refs.push_str(&format!("[music{j}]"));
        }
        graph.push(format!(
            "{refs}amix=inputs={}:duration=first:normalize=0[aout]",
            extra.music.len() + 1
        ));
    }
    if !o.audio_only {
        let logical = o.height as f64 / 1080.0;
        let layout = p.canvas_layout(o.width as f64, o.height as f64)?;
        let w = (layout.width.round() as u32 & !1).max(2);
        let h = (layout.height.round() as u32 & !1).max(2);
        let x = layout.left.round() as i32;
        let y = layout.top.round() as i32;
        let cropw = (layout.source_width.round() as u32 & !1).max(2);
        let croph = (layout.source_height.round() as u32 & !1).max(2);
        let cropx = (layout.source_x.round() as u32).min(p.width.saturating_sub(cropw));
        let cropy = (layout.source_y.round() as u32).min(p.height.saturating_sub(croph));
        let mut label = crate::effects::redactions(p, &mut graph, "edited".into())?;
        if let Some((cursor, commands)) = &extra.cursor {
            graph.push(format!("[{label}]sendcmd=f='{commands}'[cursorbase]"));
            graph.push(format!("[cursorbase][{cursor}:v]overlay@cursor=x=-1000:y=-1000:eof_action=pass:format=auto[withcursor]"));
            label = "withcursor".into();
        }
        graph.push(format!(
            "[{label}]crop={cropw}:{croph}:{cropx}:{cropy}[cropped]"
        ));
        let cropped = if let Some((focus, commands)) = &extra.focus {
            graph.push(format!(
                "[cropped]sendcmd=f='{commands}',split=3[focussharp][focusblur][focusoriginalalpha]"
            ));
            graph.push(
                "[focusblur]gblur@focus=sigma=0.01,eq@focus=brightness=0,format=rgba[blurredfocus]"
                    .into(),
            );
            graph.push(format!(
                "[{focus}:v]scale={cropw}:{croph}:flags=bilinear,format=gray[focusmask]"
            ));
            graph.push("[blurredfocus][focusmask]alphamerge[focusalpha]".into());
            graph.push(
                "[focussharp][focusalpha]overlay=0:0:shortest=1:format=auto[focuscolor]".into(),
            );
            graph.push("[focusoriginalalpha]alphaextract[focusretainedalpha]".into());
            graph.push("[focuscolor][focusretainedalpha]alphamerge[focused]".into());
            "focused"
        } else {
            "cropped"
        };
        let zoomed = if !p.zooms.is_empty() {
            let (z, fx, fy) = zoom_expressions(p, o.fps);
            let zoom = format!("zoompan=z='{z}':x='max(0,min(iw-iw/zoom,iw*({fx})-iw/zoom/2))':y='max(0,min(ih-ih/zoom,ih*({fy})-ih/zoom/2))':d=1:s={cropw}x{croph}:fps={}",o.fps);
            // zoompan does not preserve alpha; transform the matte with the
            // identical geometry and clock, then restore it explicitly.
            graph.push(format!("[{cropped}]split[zoomcolorinput][zoomalphainput]"));
            graph.push(format!("[zoomcolorinput]format=rgb24,{zoom}[zoomcolor]"));
            graph.push(format!(
                "[zoomalphainput]alphaextract,{zoom},format=gray[zoomalpha]"
            ));
            graph.push("[zoomcolor][zoomalpha]alphamerge[zoomed]".into());
            "zoomed"
        } else {
            cropped
        };
        let mut chain = format!("[{zoomed}]");
        chain.push_str(&format!("scale={w}:{h}:flags=lanczos,setsar=1,format=rgba"));
        chain.push_str(&crate::effects::frame_chrome(
            &layout.frame_style,
            w,
            h,
            logical,
        )?);
        let r = layout.corner_radius.min(w.min(h) as f64 / 2.0);
        if r > 0.0 {
            chain.push_str(&format!(",geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(max(abs(X-W/2)-(W/2-{r}),0),max(abs(Y-H/2)-(H/2-{r}),0)),{r}),alpha(X,Y),0)'"));
        }
        // Draw only outside the unmodified content rectangle. Transparent
        // source pixels inside remain transparent, including mixed-size clips.
        let stroke_pad = layout.border_width.ceil() as i32;
        if stroke_pad > 0 {
            let color = parse_color(&layout.border_color)?;
            let hex = &color[2..];
            let channels = (0..3)
                .map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap())
                .collect::<Vec<_>>();
            let alpha = if hex.len() == 8 {
                u8::from_str_radix(&hex[6..8], 16).unwrap()
            } else {
                255
            };
            let distance = format!(
                "hypot(max(abs(X+0.5-W/2)-({w}/2-{r}),0),max(abs(Y+0.5-H/2)-({h}/2-{r}),0))"
            );
            let ring = format!(
                "gt({distance},{r})*lte({distance},{})",
                r + layout.border_width
            );
            chain.push_str(&format!(",pad=iw+{}:ih+{}:{stroke_pad}:{stroke_pad}:color=black@0,geq=r='if({ring},{},r(X,Y))':g='if({ring},{},g(X,Y))':b='if({ring},{},b(X,Y))':a='if({ring},{alpha},alpha(X,Y))'",stroke_pad*2,stroke_pad*2,channels[0],channels[1],channels[2]));
        }
        let screen_x = x - stroke_pad;
        let screen_y = y - stroke_pad;
        chain.push_str("[screen]");
        graph.push(chain);
        if let Some(background) = extra.background {
            let sigma = background_blur_sigma(p, o.width, o.height);
            if sigma > 0.0 {
                // Matches the preview: cover an enlarged area, blur, then crop the centre so
                // edges keep real image content instead of fading to transparent.
                let margin = (sigma * 3.0).ceil() as u32;
                let (wide, tall) = (o.width + margin * 2, o.height + margin * 2);
                graph.push(format!("[{background}:v]scale={wide}:{tall}:force_original_aspect_ratio=increase,crop={wide}:{tall},gblur=sigma={sigma:.3}:steps=3,crop={}:{}:{margin}:{margin},format=rgba[background]",o.width,o.height));
            } else {
                graph.push(format!("[{background}:v]scale={}:{}:force_original_aspect_ratio=increase,crop={}:{},format=rgba[background]",o.width,o.height,o.width,o.height));
            }
        } else {
            let color = parse_color(&p.canvas.background)?;
            graph.push(format!(
                "color=c={color}:s={}x{}:r={}:d={},format=rgba[background]",
                o.width,
                o.height,
                o.fps,
                p.output_duration()
            ));
        }
        graph.push(format!(
            "color=c=black@0:s={}x{}:r={}:d={},format=rgba[transparent]",
            o.width,
            o.height,
            o.fps,
            p.output_duration()
        ));
        if p.canvas.shadow > 0.0 {
            let sigma = (p.canvas.shadow * logical / 3.0).max(0.1);
            let border = (p.canvas.shadow * logical * 2.0).ceil().max(4.0) as i32;
            graph.push("[screen]split[foreground][shadowshape]".into());
            graph.push(format!("[shadowshape]lutrgb=r=0:g=0:b=0,colorchannelmixer=aa=0.35,pad=iw+{}:ih+{}:{border}:{border}:color=black@0,gblur=sigma={sigma}[shadow]",border*2,border*2));
            graph.push(format!(
                "[transparent][shadow]overlay=x={}:y={}:shortest=1:format=auto[base]",
                screen_x - border,
                screen_y - border + (8.0 * logical).round() as i32
            ));
            graph.push(format!(
                "[base][foreground]overlay=x={screen_x}:y={screen_y}:shortest=1:format=auto[screenlayer]"
            ));
        } else {
            graph.push(format!(
                "[transparent][screen]overlay=x={screen_x}:y={screen_y}:shortest=1:format=auto[screenlayer]"
            ));
        }
        let layer = if !p.screen_motions.is_empty() || p.intro.enabled {
            let bounds = [
                -(x as f64) / w as f64,
                -(y as f64) / h as f64,
                (o.width as f64 - x as f64) / w as f64,
                (o.height as f64 - y as f64) / h as f64,
            ];
            let expressions =
                dogsc_core::ffmpeg_screen_expressions_for_bounds(p, o.fps as f64, bounds)?;
            let order = [0, 1, 3, 2];
            let coords = order
                .iter()
                .enumerate()
                .map(|(i, j)| {
                    format!(
                        "x{i}='{}+({})*{}':y{i}='{}+({})*{}'",
                        x, expressions.corners[*j][0], w, y, expressions.corners[*j][1], h
                    )
                })
                .collect::<Vec<_>>()
                .join(":");
            let alpha = expressions.opacity.replace("in/", "N/");
            graph.push("[screenlayer]split[perspectivecolorinput][perspectivealphainput]".into());
            graph.push(format!("[perspectivecolorinput]format=rgb24,perspective={coords}:sense=destination:eval=frame[perspectivecolor]"));
            graph.push(format!("[perspectivealphainput]alphaextract,perspective={coords}:sense=destination:eval=frame,format=gray,geq=lum='lum(X,Y)*({alpha})'[perspectivealpha]"));
            graph.push("[perspectivecolor][perspectivealpha]alphamerge[movedscreen]".into());
            "movedscreen"
        } else {
            "screenlayer"
        };
        graph.push(format!(
            "[background][{layer}]overlay=0:0:shortest=1:format=auto[canvas]"
        ));
        let mut final_label = "canvas".into();
        if extra.clips.iter().any(|v| v.camera.is_some()) {
            final_label = crate::effects::camera(
                p,
                &extra.clips,
                o.fps,
                o.width,
                o.height,
                &mut graph,
                final_label,
            )?;
        }
        final_label = crate::effects::stickers(
            p,
            &extra.stickers,
            o.width,
            o.height,
            &mut graph,
            final_label,
        )?;
        if let Some(input) = extra.subtitles {
            graph.push(format!(
                "[{input}:v]fps={},scale={}:{},format=rgba[subtitles];[{final_label}][subtitles]overlay=0:0:eof_action=pass:format=auto[subtitled]",
                o.fps, o.width, o.height
            ));
            final_label = "subtitled".into();
        }
        graph.push(format!("[{final_label}]format=yuv420p[vout]"));
    }
    Ok(graph.join(";\n"))
}
fn parse_color(input: &str) -> Result<String> {
    let s = input.strip_prefix('#').unwrap_or(input);
    if (s.len() == 6 || s.len() == 8) && s.chars().all(|c| c.is_ascii_hexdigit()) {
        Ok(format!("0x{s}"))
    } else {
        Err("Canvas background must be a hexadecimal color (#RRGGBB)".into())
    }
}
fn atempo(mut rate: f64) -> String {
    let mut filters = vec![];
    while rate > 2.0 {
        filters.push("atempo=2".into());
        rate /= 2.0;
    }
    while rate < 0.5 {
        filters.push("atempo=0.5".into());
        rate /= 0.5;
    }
    filters.push(format!("atempo={rate}"));
    filters.join(",")
}
pub(crate) fn zoom_expressions(p: &Project, fps: u32) -> (String, String, String) {
    let mut zooms = p.zooms.iter().collect::<Vec<_>>();
    zooms.sort_by(|a, b| a.start.total_cmp(&b.start));
    let (mut scale, mut x, mut y) = ("1".to_string(), "0.5".to_string(), "0.5".to_string());
    for z in zooms {
        let t = format!("on/{fps}");
        let ramp = z.transition.min(z.duration / 2.0);
        let v = if ramp <= 1e-9 {
            "1".into()
        } else {
            format!(
                "max(0,min(1,min(({t}-{})/{ramp},({}-{t})/{ramp})))",
                z.start,
                z.start + z.duration
            )
        };
        let ease = format!("({v})*({v})*(3-2*({v}))");
        let cond = format!("between({t},{},{})", z.start, z.start + z.duration);
        scale = format!("if({cond},1+{}*({ease}),{scale})", z.scale - 1.0);
        x = format!(
            "if({cond},0.5+{}*({ease}),{x})",
            (z.x - p.canvas.crop.x) / p.canvas.crop.width - 0.5
        );
        y = format!(
            "if({cond},0.5+{}*({ease}),{y})",
            (z.y - p.canvas.crop.y) / p.canvas.crop.height - 0.5
        );
    }
    (scale, x, y)
}

/// Background blur in output pixels. The project stores it relative to a
/// 1080-pixel short edge; only image backgrounds are blurred.
pub(crate) fn background_blur_sigma(p: &Project, width: u32, height: u32) -> f64 {
    if !p.canvas.background.starts_with("image:") || !p.canvas.background_blur.is_finite() {
        return 0.0;
    }
    p.canvas.background_blur.clamp(0.0, 96.0) * f64::from(width.min(height)) / 1080.0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn atempo_handles_extremes() {
        assert_eq!(atempo(8.0), "atempo=2,atempo=2,atempo=2");
        assert_eq!(atempo(0.125), "atempo=0.5,atempo=0.5,atempo=0.5");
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
        assert_eq!(clips.len(), 1, "muted, pathless and out-of-range clips are dropped");
        assert_eq!(clips[0].duration, 8.0, "cut at the output end");
        let options = ExportOptions { output_path: "out.m4a".into(), width: 1920, height: 1080, fps: 30, audio_only: true };
        let mut inputs = crate::effects::Inputs::default();
        inputs.clips.push(crate::effects::ClipInput {
            screen: 0, has_audio: false, microphone: None, microphone_offset: 0.0, microphone_duration: 0.0,
            camera: None, camera_duration: 0.0, camera_timing: p.camera.clone(),
        });
        inputs.music.push((1, clips[0].clone()));
        let graph = filter_graph_with_inputs(&p, &options, &inputs).unwrap();
        assert!(graph.contains("anullsrc=r=48000:cl=stereo,atrim=duration=10[abase]"), "{graph}");
        assert!(graph.contains("[1:a]atrim=start=1.5:duration=8,"), "{graph}");
        assert!(graph.contains("volume=0.8,afade=t=in:st=0:d=1,afade=t=out:st=6:d=2,adelay=2000:all=1[music0]"), "{graph}");
        assert!(graph.contains("[abase][music0]amix=inputs=2:duration=first:normalize=0[aout]"), "{graph}");
    }
    #[test]
    fn rejects_filter_injection() {
        assert!(parse_color("red;movie=secret").is_err());
        assert_eq!(parse_color("#aa00ff").unwrap(), "0xaa00ff");
    }
}
