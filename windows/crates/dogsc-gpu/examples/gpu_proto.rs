//! Minimal GPU export: decode → composite (padding, rounded corners, border,
//! shadow, animated zoom) → NV12 → encode, all in video memory.
//! Usage: gpu_proto <ffmpeg runtime dir> <input.mp4> <output.mp4> [max frames]
use dogsc_gpu::{Decoder, Encoder, Frame, Gpu, Renderer, Shadow, Source};
use std::{path::Path, time::Instant};

const WIDTH: u32 = 2560;
const HEIGHT: u32 = 1440;

/// Zoom 1 → 2 → 1 between 5 s and 15 s with 1 s eased ramps, the focus moving
/// from the centre to (0.3, 0.4) with the same easing (as the editor's zooms).
fn zoom_at(t: f64) -> (f32, [f32; 2]) {
    let (start, end, ramp) = (5.0, 15.0, 1.0);
    if t < start || t > end {
        return (1.0, [0.5, 0.5]);
    }
    let v = ((t - start) / ramp).min((end - t) / ramp).clamp(0.0, 1.0);
    let ease = (v * v * (3.0 - 2.0 * v)) as f32;
    (1.0 + ease, [0.5 + (0.3 - 0.5) * ease, 0.5 + (0.4 - 0.5) * ease])
}

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().collect();
    dogsc_gpu::load(Path::new(args.get(1).ok_or("runtime dir")?))?;
    let input = args.get(2).ok_or("input path")?;
    let output = args.get(3).ok_or("output path")?;
    let limit: usize = args.get(4).and_then(|v| v.parse().ok()).unwrap_or(usize::MAX);

    let gpu = Gpu::new()?;
    println!("GPU {}", gpu.adapter);
    let mut decoder = Decoder::open(&gpu, Path::new(input))?;
    let (sw, sh) = (decoder.width as f32, decoder.height as f32);
    println!("SOURCE {}x{} {:.2} fps {:.1}s", decoder.width, decoder.height, decoder.fps, decoder.duration);
    let fps = decoder.fps.round().max(1.0) as u32;
    let mut encoder = Encoder::open(&gpu, Path::new(output), "h264_nvenc", "preset=p5:tune=hq:rc=vbr:cq=19:b=0", WIDTH, HEIGHT, fps)?;
    let background: Vec<u8> = std::iter::repeat([0x1f, 0x24, 0x28, 0xff]).take((WIDTH * HEIGHT) as usize).flatten().collect();
    let mut renderer = Renderer::new(&gpu, WIDTH, HEIGHT, &background)?;
    let source = Source::new(&gpu, decoder.width, decoder.height)?;

    let padding = 80.0;
    let scale = ((WIDTH as f32 - 2.0 * padding) / sw).min((HEIGHT as f32 - 2.0 * padding) / sh);
    let (w, h) = (sw * scale, sh * scale);
    let screen = [(WIDTH as f32 - w) / 2.0, (HEIGHT as f32 - h) / 2.0, w, h];

    let render = Instant::now();
    let mut frames = 0usize;
    while frames < limit {
        let Some(decoded) = decoder.next()? else { break };
        source.upload(&gpu, &decoded);
        let (zoom, focus) = zoom_at(frames as f64 / fps as f64);
        // The zoom window on the plane (the plane is the source here).
        let (ww, wh) = (sw / zoom, sh / zoom);
        let wx = (sw * focus[0] - ww / 2.0).clamp(0.0, sw - ww);
        let wy = (sh * focus[1] - wh / 2.0).clamp(0.0, sh - wh);
        let frame = Frame {
            screen,
            crop: [0.0, 0.0, sw, sh],
            window: [wx, wy, ww, wh],
            radius: 28.0,
            border_width: 4.0,
            border_color: [1.0, 1.0, 1.0, 0.6],
            shadow: Some(Shadow { offset: [0.0, 10.7], opacity: 0.35, sigma: 16.0 }),
            layers: vec![(&source, [0.0, 0.0, sw, sh])],
            cursor: None, cursor_frost: [0.0;4], cursor_tint: [1.0;4],
            chrome: false,
            insets: [0.0; 4],
            outer_radius: 0.0,
            background: dogsc_gpu::Background::Picture,
            motion: None,
            sprites: vec![],
            focus: None,
            redactions: vec![],
            camera: None,
            backdrop: Default::default(),
        };
        let (texture, index) = encoder.frame()?;
        renderer.render(&gpu, &frame, dogsc_gpu::Output::Nv12(&texture, index))?;
        encoder.submit()?;
        frames += 1;
    }
    encoder.finish()?;
    let seconds = render.elapsed().as_secs_f64();
    println!("GPU EXPORT {frames} frames in {seconds:.2}s = {:.0} fps, {:.1}x real time", frames as f64 / seconds, frames as f64 / fps as f64 / seconds);
    Ok(())
}
