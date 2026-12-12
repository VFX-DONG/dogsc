use dogsc_core::{Project, SourceAsset};
use dogsc_media::{MediaEngine, ExportOptions};
use std::{path::Path, process::Command, sync::{Arc,atomic::AtomicBool}, io::Read};

fn decode(engine:&MediaEngine,path:&Path)->Vec<u8> {
    let out=Command::new(&engine.ffmpeg).args(["-v","error","-i"]).arg(path).args(["-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"]).output().unwrap();
    assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));out.stdout
}
fn content(p:&Project)->serde_json::Value {
    let mut v=serde_json::to_value(p).unwrap();
    for k in ["sources","timelineLibrary","id","name","sourcePath","duration","pointerEvents"] {v.as_object_mut().unwrap().remove(k);}
    v
}
fn virtual_source(p:&Project,id:&str)->SourceAsset {
    let mut s=SourceAsset::from_project(p);s.id=id.into();s.name=id.into();s.source_path.clear();s.duration=p.output_duration();s.pointer_events.clear();s.screens.clear();
    s.camera.enabled=false;s.camera.source_path.clear();s.audio.system_volume=1.0;s.audio.microphone_path.clear();s.extra.insert("libraryKind".into(),"timeline".into());s
}
#[test]
fn live_nested_video_alpha_audio_edits_package_and_cycles() {
    let engine=MediaEngine::default();assert!(engine.ffmpeg.is_file(),"Set DOGSC_FFMPEG to bundled FFmpeg");
    let dir=std::env::temp_dir().join(format!("dogsc-live-nested-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let source=dir.join("source.mp4");
    assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i","color=red:s=320x180:r=10:d=0.6","-f","lavfi","-i","sine=frequency=440:duration=0.6","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac","-shortest"]).arg(&source).status().unwrap().success());
    let mut child=Project::new("child",source.to_string_lossy(),0.6,320,180,10.0);
    child.promote_sources();child.canvas.padding=0.0;child.canvas.corner_radius=0.0;child.canvas.shadow=0.0;child.canvas.background="transparent".into();child.cursor.visible=false;
    child.segments[0].extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.0,"width":0.5,"height":1.0}));
    let mut parent=child.clone();parent.sources.push(virtual_source(&child,"A"));
    parent.segments[0].source_id=Some("A".into());parent.segments[0].extra.clear();
    parent.extra.insert("timelineLibrary".into(),serde_json::json!({"objects":[{"id":"A","name":"A","content":content(&child),"revision":1}]}));
    let intermediate=parent.clone();parent.sources.push(virtual_source(&intermediate,"B"));parent.segments[0].source_id=Some("B".into());
    parent.extra["timelineLibrary"]["objects"].as_array_mut().unwrap().push(serde_json::json!({"id":"B","name":"B","content":content(&intermediate),"revision":1}));
    parent.validate_timeline_graph().unwrap();
    // Persist/reopen without any encoded sequence movie.
    let package=dir.join("package");dogsc_core::save_project_package(&parent,&package).unwrap();
    parent=dogsc_core::load_project_package(&package, |_|unreachable!()).unwrap().project;
    assert!(parent.sources.iter().filter(|s|s.id=="A"||s.id=="B").all(|s|s.source_path.is_empty()));
    let export=|p:&Project,name:&str| {
        let path=dir.join(name);engine.export_project(p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps:10,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();path
    };
    let before=export(&parent,"before.mov");let rgba=decode(&engine,&before);
    assert_eq!(rgba[3],0,"nested alpha");assert!(rgba[(90*320+160)*4]>220,"nested red frame");assert!(engine.probe(&before).unwrap().has_audio,"nested audio reaches output");
    // A held instance must not leave an unconsumed child output in the mix.
    let mut held = parent.clone();
    held.insert_freeze_frame(0.2, 0.3).unwrap();
    let mut mix = dogsc_media::audio_stream::AudioMix::default();
    let pcm = mix.spawn(&engine, &held, 0.0, &dir).unwrap().unwrap().wait_with_output().unwrap();
    assert!(pcm.status.success() && pcm.stdout.len() >= 48000 * 8 * 7 / 10);
    let audible = |from: usize, to: usize| pcm.stdout[from*384..to*384].chunks_exact(4)
        .any(|b| f32::from_le_bytes(b.try_into().unwrap()).abs() > 0.01);
    assert!(audible(50, 150) && !audible(230, 470) && audible(550, 680));
    let rendered = export(&held, "held-sequence.mov");
    assert!(engine.probe(&rendered).unwrap().has_audio);
    let mut frozen = child.clone();
    frozen.segments[0].playback_rate = 2.0;
    frozen.insert_freeze_frame(0.1, 0.3).unwrap();
    let id = frozen.segments[1].id.clone();
    assert!((frozen.segments[1].source_start - 0.2).abs() < 1e-6);
    frozen.segments[1].source_start = 0.4;
    frozen.set_freeze_duration(&id, 0.7).unwrap();
    frozen.trim_segment_anchored(&id, 0.5, 1.1).unwrap();
    let package = dir.join("freeze");
    dogsc_core::save_project_package(&frozen, &package).unwrap();
    let frozen = dogsc_core::load_project_package(&package, |_|unreachable!()).unwrap().project;
    assert_eq!(frozen.sources.len(), 1);
    assert_eq!(frozen.segments[1].source_id, frozen.segments[0].source_id);
    assert!((frozen.segments[1].source_start - 0.4).abs() < 1e-6);
    assert!((frozen.segments[1].source_duration - 0.6).abs() < 1e-6);
    let movie = export(&frozen, "freeze.mov");
    let check = Command::new(&engine.ffmpeg).args(["-v","error","-ss","0.4","-i"])
        .arg(movie).args(["-t","0.2","-f","f32le","-"]).output().unwrap();
    assert!(check.status.success() && !check.stdout.is_empty());
    assert!(check.stdout.chunks_exact(4).all(|b| f32::from_le_bytes(b.try_into().unwrap()).abs() < 0.001));
    // Shared card opacity must reach the actual GPU compositor after serialization.
    let mut styled = parent.clone();
    styled.segments[0].extra.insert("mediaStyle".into(), serde_json::json!({
        "opacity": 0.5, "flipX": true, "holdMotion": "push", "motionAmount": 0.12
    }));
    let style_package = dir.join("styled");
    dogsc_core::save_project_package(&styled, &style_package).unwrap();
    let styled = dogsc_core::load_project_package(&style_package, |_|unreachable!()).unwrap().project;
    let frame = decode(&engine, &export(&styled, "styled.mov"));
    let alpha = frame[(90*320+160)*4+3];
    assert!((120..=136).contains(&alpha), "shared opacity produced alpha {alpha}");
    assert_eq!(frame[3], 0);
    // Keep the child duration unchanged but leave its first two frames empty.
    // Save and reopen to exercise the serialized start through two levels.
    let mut spaced = parent.clone();
    let first = &mut spaced.extra["timelineLibrary"]["objects"][0]["content"]["segments"][0];
    first["start"] = 0.2.into();
    first["sourceDuration"] = 0.4.into();
    let spaced_package = dir.join("spaced");
    dogsc_core::save_project_package(&spaced, &spaced_package).unwrap();
    let spaced = dogsc_core::load_project_package(&spaced_package, |_| unreachable!()).unwrap().project;
    let blank = decode(&engine, &export(&spaced, "gap.mov"));
    assert_eq!(blank[(90*320+160)*4+3], 0, "nested gap preserves transparency");
    let mut preview = dogsc_media::audio_stream::AudioMix::default();
    let mut child = preview.spawn(&engine, &spaced, 0.1, &dir).unwrap().unwrap();
    let mut pcm = Vec::new();
    child.stdout.take().unwrap().read_to_end(&mut pcm).unwrap();
    assert!(child.wait().unwrap().success());
    let peak = |data: &[u8]| data.chunks_exact(4)
        .map(|b| f32::from_le_bytes(b.try_into().unwrap()).abs()).fold(0.0_f32, f32::max);
    assert!(peak(&pcm[..4800*8]) < 0.001, "remaining gap must be silent");
    assert!(peak(&pcm[4800*8..]) > 0.03, "nested audio must resume");
    // Overlay a cropped reusable sequence beside a raw video. Neither is on
    // the main track, so the output sound can only come from the overlay.
    let mut over = parent.clone();
    over.segments.clear();
    for (id,source,x) in [("left",parent.sources[0].id.as_str(),0.25),("right","B",0.75)] {
        let mut s=dogsc_core::Sticker { id:id.into(), duration:0.6, x, y:0.5, width:0.4,
            animation:"none".into(),backdrop_blur:0.0, ..Default::default() };
        s.extra.insert("mediaSourceId".into(),source.into());
        if id=="right" {
            s.extra.insert("mediaMuted".into(),false.into());
            s.extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.0,"width":0.5,"height":1.0}));
        }
        over.stickers.push(s);
    }
    let package=dir.join("overlays");
    dogsc_core::save_project_package(&over,&package).unwrap();
    let over=dogsc_core::load_project_package(&package, |_| unreachable!()).unwrap().project;
    let file=export(&over,"overlay.mov");
    let pixels=decode(&engine,&file);
    for x in [80,240,260] { assert!(pixels[(90*320+x)*4]>210,"missing overlay at {x}"); }
    assert_eq!(pixels[(90*320+290)*4+3],0,"crop preserves transparent margins");
    assert!(engine.probe(&file).unwrap().has_audio,"overlay sound reaches export");
    let mut sound=preview.spawn(&engine,&over,0.1,&dir).unwrap().unwrap();
    let mut samples=Vec::new();
    sound.stdout.take().unwrap().read_to_end(&mut samples).unwrap();
    assert!(sound.wait().unwrap().success() && peak(&samples)>0.03,"overlay preview sound");
    let mut quiet = over.clone();
    quiet.stickers[1].extra.insert("mediaVolume".into(), 0.25.into());
    let mut audio = preview.spawn(&engine, &quiet, 0.1, &dir).unwrap().unwrap();
    let mut quarter = vec![];
    audio.stdout.take().unwrap().read_to_end(&mut quarter).unwrap();
    assert!(audio.wait().unwrap().success());
    let ratio = peak(&quarter) / peak(&samples);
    assert!((ratio - 0.25).abs() < 0.01, "overlay volume ratio {ratio}");
    let mut cycle=over.clone();
    cycle.extra["timelineLibrary"]["objects"][0]["content"]["stickers"]=serde_json::json!(over.stickers);
    assert!(cycle.validate_timeline_graph().unwrap_err().contains("recursively"));
    let still=dir.join("still.png");
    assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i","color=blue:s=320x180","-frames:v","1"]).arg(&still).status().unwrap().success());
    let mut image=Project::new("still",still.to_string_lossy(),5.0,320,180,10.0);
    image.promote_sources();
    image.segments[0].source_duration=0.6;
    image.segments[0].extra.insert("freeze".into(),true.into());
    let blue=decode(&engine,&export(&image,"still.mov"));
    assert!(blue[(90*320+160)*4+2]>210,"image on main track");
    // Main video, second decoder, reusable child, and a small opaque image.
    let mut combined = over.clone();
    combined.segments = parent.segments.clone();
    combined.segments[0].source_id = Some(combined.sources[0].id.clone());
    combined.segments[0].extra.remove("crop");
    combined.segments[0].extra.insert("mediaMuted".into(), true.into());
    combined.stickers.push(dogsc_core::Sticker {
        id: "picture".into(), source_path: still.to_string_lossy().into(),
        duration: 0.6, x: 0.5, y: 0.5, width: 0.15, rotation: 30.0,
        animation: "none".into(), backdrop_blur: 0.0, ..Default::default()
    });
    let pixels = decode(&engine, &export(&combined, "combined.mov"));
    assert!(pixels[(90*320+160)*4+2] > 210, "blue image on top");
    assert!(pixels[(90*320+15)*4] > 210, "red main behind overlays");
    // A graphic in a reusable child can sit between a raw video overlay
    // and another timeline overlay, with the same order after nesting/export.
    let mut mixed=over.clone();
    mixed.stickers[0].layer=0;
    mixed.stickers[1].layer=1;
    let manifest=dir.join("mixed.json");
    std::fs::write(&manifest,serde_json::json!({"entries":[{"start":0,"end":0.6,"image":still,
        "rect":[0,0,1,1],"beforeStickerId":"right"}]}).to_string()).unwrap();
    mixed.extra.insert("exportSubtitleTrack".into(),serde_json::json!(manifest));
    let mut wrapped=parent.clone();
    wrapped.sources.push(virtual_source(&mixed,"mixed"));
    wrapped.extra["timelineLibrary"]["objects"].as_array_mut().unwrap().push(serde_json::json!({"id":"mixed","content":content(&mixed)}));
    wrapped.segments[0].source_id=Some("mixed".into());
    let pixels=decode(&engine,&export(&wrapped,"nested-order.mov"));
    assert!(pixels[(90*320+80)*4+2]>210 && pixels[(90*320+240)*4]>210,"nested graphic between media");
    // Edit A's crop in-place. B and root must see new content without a cached movie.
    parent.extra["timelineLibrary"]["objects"][0]["content"]["segments"][0]["crop"]=serde_json::json!({"x":0.0,"y":0.0,"width":0.25,"height":1.0});
    let after=export(&parent,"after.mov");let changed=decode(&engine,&after);
    assert_eq!(changed[(90*320+160)*4+3],0,"parent updates after nested edit");assert!(changed[(90*320+40)*4]>220);
    let mut mix=dogsc_media::audio_stream::AudioMix::default();let mut sound=mix.spawn(&engine,&parent,0.2,&dir).unwrap().unwrap();
    let mut bytes=Vec::new();sound.stdout.take().unwrap().read_to_end(&mut bytes).unwrap();assert!(sound.wait().unwrap().success());
    assert!(peak(&bytes)>0.03,"live nested sound peak {}",peak(&bytes));
    // Same preview mixer, edited child: cached graph must not retain the old sound.
    let mut muted = parent.clone();
    muted.extra["timelineLibrary"]["objects"][0]["content"]["audio"]["systemMuted"] = true.into();
    let mut silent = mix.spawn(&engine,&muted,0.2,&dir).unwrap().unwrap();
    let mut samples = Vec::new();
    silent.stdout.take().unwrap().read_to_end(&mut samples).unwrap();
    assert!(silent.wait().unwrap().success());
    assert!(!samples.is_empty() && peak(&samples) < 1e-6, "muted peak {}", peak(&samples));
    parent.extra["timelineLibrary"]["objects"][0]["content"]["segments"][0]["sourceId"]="B".into();
    assert!(parent.validate_timeline_graph().unwrap_err().contains("recursively"));
    println!("Live A → B → parent edits, alpha, export audio, preview audio, package and cycles verified: {}",dir.display());
}
