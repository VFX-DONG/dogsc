use dogsc_core::{Project,SourceAsset,Segment,Sticker};
use dogsc_media::{MediaEngine,ExportOptions,compositor::Compositor};
use std::{path::Path,process::Command,sync::{Arc,atomic::AtomicBool},time::Duration};
const W:u32=320;const H:u32=180;
fn generate(engine:&MediaEngine,path:&Path,filter:&str){
    let mut args=vec!["-v","error","-y","-f","lavfi","-i",filter];
    if path.extension().unwrap()=="png" {args.extend(["-frames:v","1"])}else{args.extend(["-c:v","libx264","-pix_fmt","yuv420p","-g","120"])}
    assert!(Command::new(&engine.ffmpeg).args(args).arg(path).status().unwrap().success());
}
fn base(path:&Path)->Project {
    let mut p=Project::new("transition",path.to_string_lossy(),2.0,W,H,20.0);
    p.canvas.padding=0.0;p.canvas.corner_radius=0.0;p.canvas.shadow=0.0;p.canvas.background="transparent".into();p.cursor.visible=false;
    p.extra.insert("hasAudio".into(),false.into());p.promote_sources();p
}
fn put(p:&mut Project,kind:&str,direction:&str){let next=p.segments[1].id.clone();p.segments[0].extra.insert("transition".into(),serde_json::json!({"kind":kind,"duration":1.0,"direction":direction,"nextId":next}));}
fn pixel(bytes:&[u8],x:usize,y:usize)->[u8;4]{bytes[(y*W as usize+x)*4..(y*W as usize+x)*4+4].try_into().unwrap()}
fn decoded(engine:&MediaEngine,path:&Path,time:f64)->Vec<u8>{
    let out=Command::new(&engine.ffmpeg).args(["-v","error","-i"]).arg(path).args(["-ss",&time.to_string(),"-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"]).output().unwrap();
    assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));assert_eq!(out.stdout.len(),(W*H*4)as usize);out.stdout
}
fn export(engine:&MediaEngine,p:&Project,path:&Path){engine.export_project(p,&ExportOptions{output_path:path.to_string_lossy().into(),width:W,height:H,fps:20,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();}
fn content(p:&Project)->serde_json::Value{let mut v=serde_json::to_value(p).unwrap();for k in ["sources","timelineLibrary","id","name","sourcePath","duration","pointerEvents"]{v.as_object_mut().unwrap().remove(k);}v}
#[test]
fn video_transitions_preview_export_nested_alpha_and_tiny_budget(){
    let engine=MediaEngine::default();assert!(engine.ffmpeg.is_file(),"Set DOGSC_FFMPEG");dogsc_gpu::load(engine.ffmpeg.parent().unwrap()).unwrap();let gpu=dogsc_gpu::Gpu::new().unwrap();
    let dir=std::env::temp_dir().join(format!("dogsc-transitions-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let red=dir.join("red.mp4");let blue=dir.join("blue.mp4");let white=dir.join("white.png");
    generate(&engine,&red,"color=red:s=320x180:r=20:d=2");generate(&engine,&blue,"color=blue:s=320x180:r=20:d=2");generate(&engine,&white,"color=white:s=40x40,format=rgba");
    let mut p=base(&red);let b=base(&blue);p.sources.extend(b.sources.clone());p.segments.extend(b.segments.clone());
    p.stickers.push(Sticker{source_path:white.to_string_lossy().into(),start:0.0,duration:4.0,x:0.5,y:0.5,width:0.1,animation:"none".into(),enter_duration:0.0,exit_duration:0.0,corner_radius:0.0,shadow_opacity:0.0,backdrop_blur:0.0,..Default::default()});
    let target=gpu.render_target(W,H).unwrap();let mut compositor=Compositor::new(gpu.clone());
    for kind in ["dissolve","fadeBlack","push"] {
        put(&mut p,kind,"left");compositor.configure(&engine,&p,W,H,20,&dir).unwrap();
        compositor.render(2.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();let preview=gpu.read_rgba(&target).unwrap();let a=pixel(&preview,80,90);let b=pixel(&preview,240,90);
        match kind {"dissolve"=>assert!((115..140).contains(&a[0])&&(115..140).contains(&a[2]),"dissolve {a:?}"),"fadeBlack"=>assert!(a[..3].iter().all(|v|*v<4),"black {a:?}"),_=>assert!(a[0]>240&&b[2]>240,"push {a:?} {b:?}")};
        assert!(pixel(&preview,160,90)[..3].iter().all(|v|*v>245),"parent overlay must stay fixed for {kind}");
        let path=dir.join(format!("{kind}.mov"));export(&engine,&p,&path);let encoded=decoded(&engine,&path,2.0);
        for (x,y) in [(80,90),(240,90),(160,90)] {let actual=pixel(&encoded,x,y);let expected=pixel(&preview,x,y);assert!(actual.iter().zip(expected).all(|(a,b)|(*a as i16-b as i16).abs()<8),"{kind} preview/export {actual:?} {expected:?}");}
    }
    // Off-centre samples distinguish every curve, and preview/export use the same easing.
    for (easing,progress) in [("linear",0.25),("easeIn",0.0625),("easeOut",0.4375),("easeInOut",0.125),("smoothstep",0.15625)] {
        put(&mut p,"dissolve","left");p.segments[0].extra["transition"]["easing"]=easing.into();
        compositor.configure(&engine,&p,W,H,20,&dir).unwrap();compositor.render(1.75,dogsc_gpu::Output::Rgba(&target),None).unwrap();
        let preview=pixel(&gpu.read_rgba(&target).unwrap(),80,90);
        assert!((preview[2] as f64-255.0*progress).abs()<4.0,"{easing}: {preview:?}");
        let path=dir.join(format!("curve-{easing}.mov"));export(&engine,&p,&path);
        let actual=pixel(&decoded(&engine,&path,1.75),80,90);
        assert!(actual.iter().zip(preview).all(|(a,b)|(*a as i16-b as i16).abs()<8),"{easing} preview/export: {preview:?} {actual:?}");
    }
    for direction in ["right","up","down"] {
        put(&mut p,"push",direction);compositor.configure(&engine,&p,W,H,20,&dir).unwrap();compositor.render(2.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();let image=gpu.read_rgba(&target).unwrap();
        let (a,b)=match direction {"right"=>(pixel(&image,80,90),pixel(&image,240,90)),"up"=>(pixel(&image,80,135),pixel(&image,80,45)),_=>(pixel(&image,80,45),pixel(&image,80,135))};
        assert!(a[2]>240&&b[0]>240,"direction {direction}: {a:?} {b:?}");
    }
    put(&mut p,"push","left");export(&engine,&p,&dir.join("push.mp4"));export(&engine,&p,&dir.join("push.gif"));
    for name in ["push.mp4","push.gif"] {let im=decoded(&engine,&dir.join(name),2.0);assert!(pixel(&im,80,90)[0]>220&&pixel(&im,240,90)[2]>220,"{name}");}
    // Child sequence alpha survives cross dissolve, including alpha in MOV.
    let mut a=base(&red);let mut b=base(&blue);
    a.segments[0].extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.0,"width":0.5,"height":1.0}));
    b.segments[0].extra.insert("crop".into(),serde_json::json!({"x":0.5,"y":0.0,"width":0.5,"height":1.0}));
    let mut root=a.clone();root.stickers.clear();root.sources.extend(b.sources.clone());
    root.extra.insert("timelineLibrary".into(),serde_json::json!({"objects":[{"id":"A","name":"A","content":content(&a),"revision":1},{"id":"B","name":"B","content":content(&b),"revision":1}]}));
    root.segments.clear();for (id,child) in [("A",&a),("B",&b)] {let mut source=SourceAsset::from_project(child);source.id=id.into();source.source_path.clear();source.pointer_events.clear();source.camera.enabled=false;source.extra.insert("libraryKind".into(),"timeline".into());root.sources.push(source);let mut segment=Segment::new(0.0,2.0);segment.source_id=Some(id.into());root.segments.push(segment);}
    put(&mut root,"dissolve","left");compositor.configure(&engine,&root,W,H,20,&dir).unwrap();compositor.render(2.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();let preview=gpu.read_rgba(&target).unwrap();
    let edge=pixel(&preview,100,90);assert!((120..135).contains(&edge[3])&&(120..135).contains(&edge[0]),"nested premultiplied dissolve {edge:?}");assert_eq!(pixel(&preview,0,0)[3],0);
    let mov=dir.join("nested.mov");export(&engine,&root,&mov);let image=decoded(&engine,&mov,2.0);let edge=pixel(&image,100,90);assert!(edge[0]>240&&(115..140).contains(&edge[3]),"nested exported alpha {edge:?}");
    let package=dir.join("package");dogsc_core::save_project_package(&root,&package).unwrap();let restored=dogsc_core::load_project_package(&package, |_|unreachable!()).unwrap().project;assert!(restored.video_transition(2.0,20.0).is_some());
    // Reusing the same decoder at distant source times must converge when paused.
    let counter=dir.join("counter.mp4");generate(&engine,&counter,"testsrc2=s=320x180:r=20:d=4");let mut same=base(&counter);same.duration=4.0;same.sources[0].duration=4.0;
    let id=same.sources[0].id.clone();same.segments=vec![Segment::new(0.0,1.0),Segment::new(3.0,1.0)];for s in &mut same.segments{s.source_id=Some(id.clone());}put(&mut same,"dissolve","left");
    compositor.configure(&engine,&same,W,H,20,&dir).unwrap();compositor.render(1.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();let expected=gpu.read_rgba(&target).unwrap();
    let mut scrub=Compositor::new(gpu.clone());scrub.configure(&engine,&same,W,H,20,&dir).unwrap();let mut tries=0;
    while !scrub.render(1.0,dogsc_gpu::Output::Rgba(&target),Some(Duration::ZERO)).unwrap(){tries+=1;assert!(tries<300,"transition seek did not converge");}
    assert_eq!(gpu.read_rgba(&target).unwrap(),expected,"budgeted paused frame matches export render");
    // Two references to the same editable child at distant source times.
    let mut child=base(&counter);child.duration=4.0;child.sources[0].duration=4.0;child.segments[0].source_duration=4.0;
    let mut parent=same.clone();parent.sources=child.sources.clone();let mut virtual_source=SourceAsset::from_project(&child);
    virtual_source.id="same-child".into();virtual_source.source_path.clear();virtual_source.duration=4.0;parent.sources.push(virtual_source);
    parent.extra.insert("timelineLibrary".into(),serde_json::json!({"objects":[{"id":"same-child","name":"Child","content":content(&child),"revision":1}]}));
    for segment in &mut parent.segments {segment.source_id=Some("same-child".into());}
    compositor.configure(&engine,&parent,W,H,20,&dir).unwrap();compositor.render(1.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();let nested_expected=gpu.read_rgba(&target).unwrap();
    let mut nested_scrub=Compositor::new(gpu.clone());nested_scrub.configure(&engine,&parent,W,H,20,&dir).unwrap();
    let mut attempts=0;while !nested_scrub.render(1.0,dogsc_gpu::Output::Rgba(&target),Some(Duration::ZERO)).unwrap(){attempts+=1;assert!(attempts<300,"same-child transition seek did not converge");}
    assert_eq!(gpu.read_rgba(&target).unwrap(),nested_expected);
    // The child's new frames propagate into both sides without an encoded cache.
    parent.extra["timelineLibrary"]["objects"][0]["content"]["segments"][0]["crop"]=serde_json::json!({"x":0.5,"y":0.0,"width":0.5,"height":1.0});
    compositor.configure(&engine,&parent,W,H,20,&dir).unwrap();compositor.render(1.0,dogsc_gpu::Output::Rgba(&target),None).unwrap();assert_eq!(pixel(&gpu.read_rgba(&target).unwrap(),30,90)[3],0);
    println!("Verified three transitions, four push directions, fixed parent overlay, MOV/MP4/GIF, nested alpha, package reload and budgeted seek ({tries} retries): {}",dir.display());
}
