//! Alpha-preserving export through the same GPU compositor as the editor.
use crate::{command, export::{ExportOptions, ExportProgress}, MediaEngine, Result};
use dogsc_core::Project;
use dogsc_gpu::{Gpu, Output};
use std::{fs, io::Write, path::{Path, PathBuf}, process::{Child, Stdio}, sync::{Arc, atomic::{AtomicBool, Ordering}}, thread, time::Duration};

struct Process(Child);
impl Drop for Process { fn drop(&mut self) { let _ = self.0.kill(); let _ = self.0.wait(); } }
struct Scratch(PathBuf);
impl Drop for Scratch { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
fn finish(process: &mut Child, cancel: &AtomicBool, log: &Path) -> Result<()> {
    loop {
        if cancel.load(Ordering::Relaxed) { let _ = process.kill(); return Err("Export cancelled".into()); }
        if let Some(status) = process.try_wait().map_err(|e| e.to_string())? {
            return if status.success() { Ok(()) } else { Err(format!("Encoding failed: {}", fs::read_to_string(log).unwrap_or_default())) };
        }
        thread::sleep(Duration::from_millis(30));
    }
}
pub(crate) fn export(engine: &MediaEngine, project: &Project, o: &ExportOptions, cancel: Arc<AtomicBool>, progress: &impl Fn(ExportProgress)) -> Result<String> {
    let target=PathBuf::from(&o.output_path);
    let gif=target.extension().is_some_and(|v|v.eq_ignore_ascii_case("gif"));
    let start=if gif { project.extra.get("exportRangeStart").and_then(|v|v.as_f64()).unwrap_or(0.0) } else {0.0};
    let end=if gif {project.extra.get("exportRangeEnd").and_then(|v|v.as_f64()).unwrap_or(project.output_duration())} else {project.output_duration()};
    let duration=end-start;
    if !start.is_finite() || !end.is_finite() || start<0.0 || duration<=0.0 || end>project.output_duration()+1e-6 {return Err("Invalid export range".into());}
    if gif && (o.width.max(o.height)>1280 || o.fps>20 || duration>15.000001) {return Err("GIF 最大长边 1280 px、20 fps、15 秒，请调整导出范围。".into());}
    crate::prepare_parent(&target)?;
    let temp=Scratch(target.parent().unwrap_or(Path::new(".")).join(format!(".dogsc-alpha-{}",dogsc_core::new_id())));
    fs::create_dir_all(&temp.0).map_err(|e|e.to_string())?;
    let log=temp.0.join("encoder.log");
    let video=temp.0.join(if gif {"frames.mkv"} else {"video.mov"});
    dogsc_gpu::load(engine.ffmpeg.parent().ok_or("Missing media runtime")?)?;
    let gpu=Gpu::nvidia()?;
    let mut p=project.clone();p.extra.remove("previewCheckerboard");
    let mut compositor=crate::compositor::Compositor::new(gpu.clone());
    compositor.configure(engine,&p,o.width,o.height,o.fps,&temp.0)?;
    let texture=gpu.render_target(o.width,o.height)?;
    let mut cmd=command(&engine.ffmpeg);
    cmd.args(["-hide_banner","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgba","-s",&format!("{}x{}",o.width,o.height),"-r",&o.fps.to_string(),"-i","pipe:0","-an"]);
    if gif {cmd.args(["-c:v","ffv1","-pix_fmt","bgra"]);} else {cmd.args(["-c:v","prores_ks","-profile:v","4","-pix_fmt","yuva444p10le","-alpha_bits","16"]);}
    cmd.arg(&video).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(fs::File::create(&log).map_err(|e|e.to_string())?);
    let mut process=Process(cmd.spawn().map_err(|e|e.to_string())?);
    let mut input=process.0.stdin.take().ok_or("Encoder input unavailable")?;
    let frames=(duration*o.fps as f64).ceil() as u64;
    for n in 0..frames {
        if cancel.load(Ordering::Relaxed) {return Err("Export cancelled".into());}
        compositor.render(start+n as f64/o.fps as f64,Output::Rgba(&texture),None)?;
        let mut rgba=gpu.read_rgba(&texture)?;
        // The renderer blends premultiplied alpha; codecs take straight RGBA.
        for pixel in rgba.chunks_exact_mut(4) {let a=pixel[3] as u32;if a>0 {for c in &mut pixel[..3] {*c=((*c as u32*255+a/2)/a).min(255) as u8;}}else {pixel.fill(0);}}
        input.write_all(&rgba).map_err(|e|format!("Encoder pipe: {e}"))?;
        if n%5==0 {progress(ExportProgress{progress:n as f64/frames.max(1) as f64*0.8,message:"正在合成透明画面…".into(),done:false});}
    }
    drop(input);finish(&mut process.0,&cancel,&log)?;drop(process);drop(compositor);
    let stage=temp.0.join(if gif {"output.gif"} else {"output.mov"});
    if gif {
        let palette=temp.0.join("palette.png");
        for pass in 0..2 {
            let mut cmd=command(&engine.ffmpeg);cmd.args(["-hide_banner","-loglevel","error","-y","-i"]).arg(&video);
            if pass==0 {cmd.args(["-vf","palettegen=reserve_transparent=1","-frames:v","1"]).arg(&palette);} else {cmd.arg("-i").arg(&palette).args(["-lavfi","paletteuse=alpha_threshold=128:dither=sierra2_4a","-loop",if project.extra.get("gifLoop").and_then(|v|v.as_bool()).unwrap_or(true) {"0"} else {"-1"}]).arg(&stage);}
            cmd.stdout(Stdio::null()).stderr(fs::File::create(&log).map_err(|e|e.to_string())?);
            let mut child=Process(cmd.spawn().map_err(|e|e.to_string())?);finish(&mut child.0,&cancel,&log)?;
        }
    } else {
        let audio=temp.0.join("audio.m4a");
        let opts=ExportOptions{output_path:audio.to_string_lossy().into(),audio_only:true,..o.clone()};
        let sound=match crate::export::mix_audio(engine,&p,&opts,cancel.clone(),&|_|{}) {Ok(_)=>true,Err(e) if e.contains("no audio")=>false,Err(e)=>return Err(e)};
        let mut cmd=command(&engine.ffmpeg);cmd.args(["-hide_banner","-loglevel","error","-y","-i"]).arg(&video);
        if sound {cmd.arg("-i").arg(&audio).args(["-map","0:v","-map","1:a"]);}
        cmd.args(["-c","copy","-t",&duration.to_string()]).arg(&stage).stdout(Stdio::null()).stderr(fs::File::create(&log).map_err(|e|e.to_string())?);
        let mut child=Process(cmd.spawn().map_err(|e|e.to_string())?);finish(&mut child.0,&cancel,&log)?;
    }
    if cancel.load(Ordering::Relaxed) {return Err("Export cancelled".into());}
    engine.probe(&stage)?;crate::publish_file(&stage,&target,true)?;
    progress(ExportProgress{progress:1.0,message:"Export complete".into(),done:true});
    Ok(target.to_string_lossy().into_owned())
}
