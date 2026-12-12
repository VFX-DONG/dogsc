//! Export on the NVIDIA GPU: the frames of `compositor` (the editor
//! preview's renderer) go straight into NVENC, never leaving video memory.
//! The sound is FFmpeg's mix (export.rs, sound only), joined at the end.
use crate::{
    command,
    export::{ExportOptions, ExportProgress, ExportQuality},
    MediaEngine, Result,
};
use dogsc_core::Project;
use dogsc_gpu::{Encoder, Gpu, Output};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

/// NVENC settings of each quality (FFmpeg's h264_nvenc options). Measured
/// on a 77 s 2560×1440 screen recording: balanced 43 MB (SSIM 0.999 against
/// near-lossless), compact 20 MB (SSIM 0.9975) in the same time.
fn nvenc_options(quality: ExportQuality) -> &'static str {
    match quality {
        ExportQuality::Balanced => "preset=p5:tune=hq:rc=vbr:cq=19:b=0",
        ExportQuality::Compact => "preset=p7:tune=hq:rc=vbr:cq=27:b=0",
    }
}

/// Export the pictures of `p` on the NVIDIA GPU, its sound mixed by FFmpeg.
/// Errors leave no output behind.
pub(crate) fn export(
    engine: &MediaEngine,
    p: &Project,
    o: &ExportOptions,
    cancel: Arc<AtomicBool>,
    progress: &impl Fn(ExportProgress),
) -> Result<String> {
    // FFmpeg's libraries live next to the bundled ffmpeg.exe.
    let runtime = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()).ok_or("Export needs the bundled FFmpeg runtime")?;
    dogsc_gpu::load(runtime)?;
    let gpu = Gpu::nvidia()?;
    let target = PathBuf::from(&o.output_path);
    crate::prepare_parent(&target)?;
    let temp = target.parent().unwrap_or(Path::new(".")).join(format!(".dogsc-gpu-export-{}", dogsc_core::new_id()));
    fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(temp.clone());
    let report = |value: f64, message: &str| progress(ExportProgress { progress: value, message: message.into(), done: false });
    report(0.0, "Rendering timeline (GPU)");

    let fps = o.fps;
    let (range_start, range_end) = crate::export::export_range(p)?;
    let export_duration = (range_end - range_start).max(1.0 / fps as f64);
    let mut compositor = crate::compositor::Compositor::new(gpu);
    compositor.configure(engine, p, o.width, o.height, fps, &temp)?;
    let video = temp.join("video.mp4");
    let mut encoder = Encoder::open(compositor.gpu(), &video, "h264_nvenc", nvenc_options(o.quality), o.width, o.height, fps)?;
    let total = if range_start <= 1e-6 && range_end >= p.output_duration() - 1e-6 {
        compositor.frame_count()
    } else {
        (export_duration * fps as f64).ceil().max(1.0) as u64
    };
    for n in 0..total {
        if cancel.load(Ordering::Relaxed) {
            return Err("Export cancelled".into());
        }
        let (texture, index) = encoder.frame()?;
        compositor.render(range_start + n as f64 / fps as f64, Output::Nv12(&texture, index), None)?;
        encoder.submit()?;
        if (n + 1) % 15 == 0 {
            report((n + 1) as f64 / total.max(1) as f64 * 0.95, "Rendering timeline (GPU)");
        }
    }
    encoder.finish()?;
    drop(compositor);

    // Sound: the FFmpeg export's mix, joined without re-encoding the picture.
    report(0.96, "Mixing audio");
    let audio = temp.join("audio.m4a");
    let audio_options = ExportOptions { output_path: audio.to_string_lossy().into_owned(), audio_only: true, ..o.clone() };
    let with_audio = match crate::export::mix_audio(engine, p, &audio_options, cancel.clone(), &|_| {}) {
        Ok(_) => true,
        Err(e) if e.contains("no audio") => false,
        Err(e) => return Err(e),
    };
    let stage = temp.join("output.mp4");
    let mut mux = command(&engine.ffmpeg);
    mux.args(["-hide_banner", "-loglevel", "error", "-y", "-i"]).arg(&video);
    if with_audio {
        mux.arg("-i").arg(&audio).args(["-map", "0:v", "-map", "1:a"]);
    }
    mux.args(["-c", "copy", "-t", &export_duration.to_string(), "-movflags", "+faststart"]).arg(&stage);
    let muxed = mux.output().map_err(|e| e.to_string())?;
    if !muxed.status.success() {
        return Err(format!("Joining audio: {}", String::from_utf8_lossy(&muxed.stderr).trim()));
    }
    engine.probe(&stage)?;
    crate::publish_file(&stage, &target, true)?;
    progress(ExportProgress { progress: 1.0, message: "Export complete".into(), done: true });
    Ok(target.to_string_lossy().into_owned())
}

/// One frame of `p` at output time `t`, as the export draws it, written to
/// `output` as a PNG.
pub(crate) fn frame_png(engine: &MediaEngine, p: &Project, t: f64, output: &Path, width: u32, height: u32) -> Result<()> {
    p.validate()?;
    let runtime = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()).ok_or("Rendering needs the bundled FFmpeg runtime")?;
    dogsc_gpu::load(runtime)?;
    let gpu = Gpu::nvidia()?;
    let fps = p.fps.round().clamp(1.0, 120.0) as u32;
    let scratch = std::env::temp_dir().join(format!("dogsc-frame-{}", dogsc_core::new_id()));
    fs::create_dir_all(&scratch).map_err(|e| e.to_string())?;
    let result = (|| {
        let mut compositor = crate::compositor::Compositor::new(gpu.clone());
        compositor.configure(engine, p, width, height, fps, &scratch)?;
        let target = gpu.render_target(width, height)?;
        compositor.render(t.clamp(0.0, (p.output_duration() - 1.0 / fps as f64).max(0.0)), Output::Rgba(&target), None)?;
        let rgba = gpu.read_rgba(&target)?;
        crate::prepare_parent(output)?;
        let file = fs::File::create(output).map_err(|e| e.to_string())?;
        let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&rgba).map_err(|e| e.to_string())
    })();
    let _ = fs::remove_dir_all(&scratch);
    result
}
