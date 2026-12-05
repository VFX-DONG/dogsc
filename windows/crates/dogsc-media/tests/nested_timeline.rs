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
