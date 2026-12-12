//! The compositor draws any output time in any order (the editor preview
//! scrubs, steps back and jumps) exactly as it does playing straight through
//! (the export). Runs only with the bundled FFmpeg runtime (DOGSC_FFMPEG).
use dogsc_core::{Project, Segment};
use dogsc_media::{compositor::Compositor, MediaEngine};
use std::{
    path::Path,
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};

const W: u32 = 320;
const H: u32 = 180;

/// A video showing its frame number in binary: eight vertical stripes.
fn counter(engine: &MediaEngine, path: &Path, seconds: u32) {
    let stripe = W / 8;
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i"])
        .arg(format!("color=black:s={W}x{H}:r=30:d={seconds},format=gray,geq=lum='if(mod(floor(N/pow(2,floor(X/{stripe}))),2),235,16)',format=yuv420p"))
        .args(["-c:v", "libx264", "-qp", "1", "-preset", "ultrafast", "-g", "15", "-colorspace", "bt709"])
        .arg(path)
        .status()
        .unwrap();
    assert!(status.success());
}

/// The frame number an RGBA picture of the counter shows.
fn number(pixels: &[u8]) -> i64 {
    let stripe = (W / 8) as usize;
    let row = (W * 4) as usize;
    (0..8)
        .map(|bit| {
            let x = bit * stripe + stripe / 2;
            let sum: u32 = (40..H as usize - 40).map(|y| pixels[y * row + x * 4 + 1] as u32).sum();
            ((sum / (H - 80) > 128) as i64) << bit
        })
        .sum()
}

#[test]
fn compositor_draws_any_time_in_any_order_like_straight_through() {
    let engine = MediaEngine::default();
    let Some(runtime) = engine.ffmpeg.parent().filter(|d| !d.as_os_str().is_empty()) else {
        eprintln!("No bundled FFmpeg runtime (DOGSC_FFMPEG); skipping");
        return;
    };
    dogsc_gpu::load(runtime).unwrap();
    let Ok(gpu) = dogsc_gpu::Gpu::new() else {
        eprintln!("No GPU; skipping");
        return;
    };
    let dir = std::env::temp_dir().join(format!("dogsc-compositor-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let video = dir.join("counter.mp4");
    counter(&engine, &video, 4);
    let mut p = Project::new("random", video.to_string_lossy(), 4.0, W, H, 30.0);
    p.canvas.padding = 0.0;
    p.canvas.corner_radius = 0.0;
    p.canvas.shadow = 0.0;
    p.cursor.visible = false;
    // A cut back in time, a 1.5x clip, a jump far ahead.
    let mut fast = Segment::new(0.9, 0.7);
    fast.playback_rate = 1.5;
    p.segments = vec![Segment::new(0.2, 10.4 / 30.0), Segment::new(0.0, 0.3), fast, Segment::new(3.0, 0.5)];
    p.validate().unwrap();

    let mut compositor = Compositor::new(gpu.clone());
    compositor.configure(&engine, &p, W, H, 30, &dir).unwrap();
    let target = gpu.render_target(W, H).unwrap();
    let total = compositor.frame_count();
    let mut draw = |n: u64| {
        compositor.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), None).unwrap();
        gpu.read_rgba(&target).unwrap()
    };
    let straight: Vec<Vec<u8>> = (0..total).map(&mut draw).collect();

    // Expected source frame of output frame n, from the timeline (nearest frame).
    let mut starts = vec![0u64];
    let mut clock = 0.0;
    for s in &p.segments {
        clock += s.output_duration();
        starts.push((clock * 30.0).round() as u64);
    }
    let expected = |n: u64| -> i64 {
        let k = (0..p.segments.len()).rev().find(|&k| n >= starts[k]).unwrap();
        let s = &p.segments[k];
        ((s.source_start + (n - starts[k]) as f64 / 30.0 * s.playback_rate) * 30.0).round() as i64
    };
    let wrong: Vec<(u64, i64, i64)> = (0..total).map(|n| (n, number(&straight[n as usize]), expected(n))).filter(|(_, a, b)| a != b).collect();
    assert!(wrong.is_empty(), "straight through: (frame, shown, expected) {wrong:?}");

    // Backwards, then hopping about: every picture as before.
    let mut order: Vec<u64> = (0..total).rev().collect();
    order.extend([0, total - 1, 5, 4, 30, 12, 13, 11, 40, 2, total / 2, 1]);
    for n in order {
        let pixels = draw(n);
        assert!(pixels == straight[n as usize], "frame {n} drawn out of order shows {} instead of {}", number(&pixels), number(&straight[n as usize]));
    }

    // Scrubbing with almost no time per frame (a fresh compositor, nothing
    // kept): asked again and again, every frame ends up exact and right; a
    // frame already decoded is exact at once.
    drop(draw);
    let mut scrub = Compositor::new(gpu.clone());
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    for n in [40, 3, total - 1, 20, 19, 18, 33, 0] {
        let mut tries = 0;
        while !scrub.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), Some(std::time::Duration::ZERO)).unwrap() {
            tries += 1;
            assert!(tries < 500, "frame {n} never became exact");
        }
        let pixels = gpu.read_rgba(&target).unwrap();
        assert!(pixels == straight[n as usize], "scrubbed frame {n} shows {} instead of {}", number(&pixels), number(&straight[n as usize]));
        assert!(scrub.render(n as f64 / 30.0, dogsc_gpu::Output::Rgba(&target), Some(std::time::Duration::ZERO)).unwrap(), "frame {n} kept");
    }
    // Switch into a sequence, edit its source sample, then return without ever
    // playing. Reuse the same decoder, output texture and paused timestamp.
    {
        let mut parent = p.clone();
        parent.segments = vec![Segment::new(0.0, 1.0)];
        parent.promote_sources();
        let mut source = parent.sources[0].clone();
        source.id = "sequence".into();
        source.source_path.clear();
        source.duration = 1.0;
        source.extra.insert("libraryKind".into(), "timeline".into());
        parent.sources.push(source);
        let mut child = parent.clone();
        parent.segments[0].source_id = Some("sequence".into());
        parent.extra.insert("timelineLibrary".into(), serde_json::json!({"objects":[{
            "id":"sequence","name":"Sequence","revision":1,
            "content":{"segments":child.segments,"canvas":child.canvas,"cursor":child.cursor,
                "width":W,"height":H,"fps":30}
        }]}));
        let mut check = |doc:&Project, expected:i64| {
            scrub.configure(&engine, doc, W, H, 30, &dir).unwrap();
            for _ in 0..500 {
                if scrub.render(0.2, dogsc_gpu::Output::Rgba(&target), Some(std::time::Duration::from_millis(3))).unwrap() {
                    assert_eq!(number(&gpu.read_rgba(&target).unwrap()), expected, "paused sequence frame");
                    return;
                }
            }
            panic!("paused sequence never reached the requested frame");
        };
        check(&parent, 6);
        check(&child, 6);
        child.segments[0].source_start = 2.0;
        check(&child, 66);
        parent.extra["timelineLibrary"]["objects"][0]["content"]["segments"] = serde_json::json!(child.segments);
        let package = dir.join("updated.dogscproject");
        dogsc_core::save_project_package(&parent, &package).unwrap();
        check(&parent, 66);
        let reopened = dogsc_core::load_project_package(&package, |_|unreachable!()).unwrap().project;
        check(&reopened, 66);
    }
    // An inspector edit must replace an already decoded paused frame, even
    // when successive manifests both use image slot zero and time never moves.
    for (name, channel) in [("red", 0), ("blue", 2)] {
        let image = dir.join(format!("{name}.png"));
        let status = Command::new(&engine.ffmpeg)
            .args(["-loglevel", "error", "-f", "lavfi", "-i"])
            .arg(format!("color=c={name}:size=32x18,format=rgba"))
            .args(["-frames:v", "1"]).arg(&image).status().unwrap();
        assert!(status.success());
        let manifest = dir.join(format!("{name}.json"));
        let track = serde_json::json!({"entries": [{
            "start": 0.0, "end": 1.0, "image": image, "rect": [0.0, 0.0, 1.0, 1.0]
        }]});
        std::fs::write(&manifest, track.to_string()).unwrap();
        p.extra.insert("exportSubtitleTrack".into(), serde_json::json!(manifest));
        scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
        scrub.render(0.0, dogsc_gpu::Output::Rgba(&target), None).unwrap();
        let pixels = gpu.read_rgba(&target).unwrap();
        let center = ((H / 2 * W + W / 2) * 4) as usize;
        assert!(pixels[center + channel] > 220 && pixels[center + 2 - channel] < 35,
            "paused edit expected {name}, got {:?}", &pixels[center..center + 4]);
    }
    // Reorder only the manifest at a fixed paused time. The hidden middle
    // anchor must still sort after the bottom and before the visible top.
    let cache=dir.join("subtitle-images");
    std::fs::create_dir_all(&cache).unwrap();
    std::fs::copy(dir.join("blue.png"),cache.join("blue.png")).unwrap();
    let mut mixed=p.clone();
    for (layer,id,start,width) in [(0,"bottom",0.0,0.9),(1,"hidden",0.5,0.7),(2,"top",0.0,0.3)] {
        mixed.stickers.push(dogsc_core::Sticker {
            id:id.into(),layer,start,width,duration:1.0,animation:"none".into(),x:0.5,y:0.5,
            source_path:dir.join("red.png").to_string_lossy().into(),backdrop_blur:0.0,..Default::default()
        });
    }
    for (idx,anchor,expected) in [(0,None,[2,2]),(1,Some("hidden"),[0,2]),(2,Some("bottom"),[0,0]),(3,Some("removed"),[2,2])] {
        let path=dir.join(format!("order-{idx}.json"));
        let mut entries=vec![serde_json::json!({"start":0,"end":1,"image":cache.join("blue.png"),"rect":[0,0,1,1],"beforeStickerId":anchor})];
        // Fixed foreground remains on top even across GPU batch boundaries.
        for _ in 0..12 {entries.push(serde_json::json!({"start":0,"end":1,"image":cache.join("blue.png"),"rect":[0.49,0.49,0.02,0.02]}));}
        std::fs::write(&path,serde_json::json!({"entries":entries}).to_string()).unwrap();
        mixed.extra.insert("exportSubtitleTrack".into(),serde_json::json!(path));
        scrub.configure(&engine,&mixed,W,H,30,&dir).unwrap();
        scrub.render(0.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();
        let pixels=gpu.read_rgba(&target).unwrap();
        for (x,channel) in [(W/2,2),(W*55/100,expected[0]),(W/4,expected[1])] {
            let offset=((H/2*W+x)*4) as usize;
            assert!(pixels[offset+channel]>210,"paused order {idx} x={x}: {:?}",&pixels[offset..offset+4]);
        }
    }
    // A long chapter uses the same two textures throughout. The wipe and
    // moving head must still advance at adjacent frame times without a seek.
    let manifest = dir.join("progress.json");
    let track = serde_json::json!({"entries": [
        {"start":0.0,"end":1.0,"image":dir.join("red.png"),"rect":[0,0,1,1],
         "motion":{"kind":"left","from":0,"to":1}},
        {"start":0.0,"end":1.0,"image":dir.join("blue.png"),"rect":[0,0,1,1],
         "motion":{"kind":"right","from":0,"to":1}},
        {"start":0.0,"end":1.0,"image":dir.join("red.png"),"rect":[0,0,0.04,0.2],
         "motion":{"kind":"move","from":0,"to":1}}
    ]});
    std::fs::write(&manifest, track.to_string()).unwrap();
    p.extra.insert("exportSubtitleTrack".into(), serde_json::json!(manifest));
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    for time in [0.5, 0.5 + 1.0 / 30.0, 0.125, 0.875] {
        scrub.render(time, dogsc_gpu::Output::Rgba(&target), None).unwrap();
        let pixels = gpu.read_rgba(&target).unwrap();
        let edge = (time * W as f64).round() as usize;
        let pixel = |x: usize, y: usize| &pixels[(y * W as usize + x) * 4..][..3];
        assert!(pixel(edge - 1, 90)[0] > 220 && pixel(edge, 90)[2] > 220);
        assert!(pixel(edge + 5, 10)[0] > 220 && pixel(edge + 20, 10)[2] > 220);
    }
    p.extra.remove("exportSubtitleTrack");
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    scrub.render(0.0, dogsc_gpu::Output::Rgba(&target), None).unwrap();
    assert!(gpu.read_rgba(&target).unwrap() == straight[0], "removed overlay remained visible");
    // Probe the same pointer pixels while successive opaque chapter, key and
    // caption layers cover them. Seek backwards too, as in paused editing.
    p.cursor.visible = true;
    p.cursor.size = 120.0;
    p.pointer_events = (0..=40).map(|i| dogsc_core::PointerEvent {
        time: i as f64 / 10.0, x: 0.5, y: 0.5, kind: "move".into(), extra: Default::default(),
    }).collect();
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    scrub.render(0.0, dogsc_gpu::Output::Rgba(&target), None).unwrap();
    let cursor_frame = gpu.read_rgba(&target).unwrap();
    let changed: Vec<_> = cursor_frame.chunks_exact(4).zip(straight[0].chunks_exact(4))
        .enumerate().filter(|(_, (a,b))| a != b).map(|(i,_)| i * 4).collect();
    assert!(!changed.is_empty(), "fixture must have a visible cursor");
    let path = dir.join("stack.json");
    let track = serde_json::json!({"entries":[
        {"start":0,"end":1,"image":dir.join("red.png"),"rect":[0,0,1,1]},
        {"start":0.2,"end":1,"image":dir.join("blue.png"),"rect":[0,0,1,1]},
        {"start":0.5,"end":1,"image":dir.join("red.png"),"rect":[0,0,1,1]}
    ]});
    std::fs::write(&path, track.to_string()).unwrap();
    p.extra.insert("exportSubtitleTrack".into(), serde_json::json!(path));
    scrub.configure(&engine, &p, W, H, 30, &dir).unwrap();
    for (time, channel) in [(0.0,0), (0.25,2), (0.5,0), (0.25,2)] {
        scrub.render(time, dogsc_gpu::Output::Rgba(&target), None).unwrap();
        let pixels = gpu.read_rgba(&target).unwrap();
        assert!(changed.iter().all(|&i| pixels[i+channel] > 220 && pixels[i+2-channel] < 35),
            "incorrect layer over pointer at {time}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}
