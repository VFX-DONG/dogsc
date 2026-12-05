use dogsc_core::{Project, Sticker};
use dogsc_media::{MediaEngine, ExportOptions};
use std::{process::Command, path::Path, sync::{Arc,atomic::AtomicBool}};

fn frame(engine:&MediaEngine,path:&Path)->Vec<u8>{
    let out=Command::new(&engine.ffmpeg).args(["-v","error","-i"]).arg(path).args(["-frames:v","1","-pix_fmt","rgba","-f","rawvideo","-"]).output().unwrap();
    assert!(out.status.success(),"{}",String::from_utf8_lossy(&out.stderr));out.stdout
}
#[test]
fn sticker_dimming_darkens_backdrop_not_image_and_preserves_alpha(){
    let engine=MediaEngine::default();assert!(engine.ffmpeg.is_file(),"Set DOGSC_FFMPEG to bundled FFmpeg");
    let dir=std::env::temp_dir().join(format!("dogsc-sticker-dimming-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let source=dir.join("red.mp4");let image=dir.join("white.png");
    for (filter,path,args) in [("color=red:s=320x180:r=10:d=0.2",&source,vec!["-c:v","libx264","-pix_fmt","yuv420p"]),("color=white:s=40x40,format=rgba",&image,vec!["-frames:v","1"])] {
        assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i",filter]).args(args).arg(path).status().unwrap().success());
    }
    let mut p=Project::new("dimming",source.to_string_lossy(),0.2,320,180,10.0);
    p.canvas.background="transparent".into();p.canvas.padding=0.0;p.canvas.corner_radius=0.0;p.canvas.shadow=0.0;p.cursor.visible=false;
    p.segments[0].extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.0,"width":0.5,"height":1.0}));
    p.stickers.push(Sticker{source_path:image.to_string_lossy().into(),start:0.0,duration:0.2,x:0.5,y:0.5,width:0.1,animation:"none".into(),enter_duration:0.0,exit_duration:0.0,corner_radius:0.0,shadow_opacity:0.0,backdrop_blur:0.0,..Default::default()});
    let mut images=Vec::new();
    for dim in [0.0,0.6] {
        p.stickers[0].backdrop_dimming=dim;
        let path=dir.join(format!("dim-{dim}.mov"));
        engine.export_project(&p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps:10,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();
        images.push(frame(&engine,&path));
    }
    let pixel=|i:usize,x:usize,y:usize|->&[u8]{&images[i][(y*320+x)*4..(y*320+x)*4+4]};
    assert!(pixel(0,100,90)[0]>240);
    assert!((90..110).contains(&pixel(1,100,90)[0]),"60% dimmed red: {:?}",pixel(1,100,90));
    assert!(pixel(1,160,90)[..3].iter().all(|v|*v>245),"foreground stays white");
    assert_eq!(pixel(1,0,0)[3],0,"dimming does not fill transparent pixels");
    assert_eq!(pixel(1,100,90)[3],255);
    println!("Dimming, unchanged foreground and transparent alpha verified: {}",dir.display());
}
#[test]
fn mov_preserves_alpha_after_reimport_and_gif_has_limited_range(){
    let engine=MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d|d.as_os_str().is_empty()){eprintln!("No bundled FFmpeg; skipped");return;}
    let dir=std::env::temp_dir().join(format!("dogsc-alpha-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let source=dir.join("source.mp4");let image=dir.join("half.png");
    for (filter,path,args) in [("color=red:s=320x180:r=20:d=1",&source,vec!["-c:v","libx264","-pix_fmt","yuv420p"]),("color=blue@0.5:s=40x40,format=rgba",&image,vec!["-frames:v","1"])] {
        assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i",filter]).args(args).arg(path).status().unwrap().success());
    }
    let mut p=Project::new("alpha",source.to_string_lossy(),1.0,320,180,20.0);
    p.canvas.background="transparent".into();p.canvas.padding=0.0;p.canvas.corner_radius=0.0;p.canvas.shadow=0.0;p.cursor.visible=false;
    p.extra.insert("hasAudio".into(),false.into());
    p.segments[0].extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.0,"width":0.5,"height":1.0}));
    p.stickers.push(Sticker{source_path:image.to_string_lossy().into(),start:0.0,duration:1.0,x:0.1,y:0.5,width:0.1,animation:"none".into(),enter_duration:0.0,exit_duration:0.0,corner_radius:0.0,shadow_opacity:0.0,backdrop_blur:0.0,..Default::default()});
    let export=|p:&Project,path:&Path,fps:u32|engine.export_project(p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{});
    let mov=dir.join("transparent.mov");export(&p,&mov,20).unwrap();
    let rgba=frame(&engine,&mov);let px=|x:usize,y:usize|&rgba[(y*320+x)*4..(y*320+x)*4+4];
    assert_eq!(px(0,0)[3],0,"outside crop must be transparent");assert!(px(160,90)[0]>220 && px(160,90)[3]>250,"center remains red");
    assert!((110..145).contains(&px(32,90)[3]),"half alpha {:?}",px(32,90));
    let mut nested=Project::new("nested",mov.to_string_lossy(),1.0,320,180,20.0);
    nested.canvas=p.canvas.clone();nested.cursor.visible=false;nested.extra.insert("hasAudio".into(),false.into());
    let roundtrip=dir.join("nested.mov");export(&nested,&roundtrip,20).unwrap();
    let decoded=frame(&engine,&roundtrip);
    assert_eq!(decoded[3],0);assert!((105..150).contains(&decoded[(90*320+32)*4+3]),"reimport preserves partial alpha");
    p.extra.insert("exportRangeStart".into(),0.2.into());p.extra.insert("exportRangeEnd".into(),0.7.into());
    let gif=dir.join("range.gif");export(&p,&gif,20).unwrap();
    let info=engine.probe(&gif).unwrap();assert!((info.duration-0.5).abs()<0.06,"{}",info.duration);assert_eq!((info.width,info.height),(320,180));
    let rgba=frame(&engine,&gif);assert_eq!(rgba[3],0);assert!(rgba.chunks_exact(4).all(|p|p[3]==0||p[3]==255));
    assert!(export(&p,&dir.join("invalid.gif"),21).unwrap_err().contains("20 fps"));
    println!("Verified transparent MOV, partial alpha reimport, cropped video, GIF range and limits: {}",dir.display());
}

#[test]
fn frosted_cursor_blurs_underlying_detail_and_opacity_zero_removes_it(){
    let engine=MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d|d.as_os_str().is_empty()){eprintln!("No bundled FFmpeg; skipped");return;}
    let dir=std::env::temp_dir().join(format!("dogsc-frost-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let source=dir.join("checker.mp4");
    assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i","color=s=320x180:r=10:d=0.2,format=gray,geq=lum='if(mod(floor(X/4)+floor(Y/4),2),235,16)',format=yuv420p","-c:v","libx264","-qp","1"]).arg(&source).status().unwrap().success());
    let mut p=Project::new("frost",source.to_string_lossy(),0.2,320,180,10.0);
    p.canvas.padding=0.0;p.canvas.corner_radius=0.0;p.canvas.shadow=0.0;
    p.cursor.style="touch-glass".into();p.cursor.size=300.0;p.cursor.click_effect=false;p.cursor.smoothing=false;
    p.extra.insert("hasAudio".into(),false.into());
    p.pointer_events=vec![dogsc_core::PointerEvent{time:0.0,x:0.5,y:0.5,kind:"move".into(),extra:Default::default()}];
    let mut frames=Vec::new();
    for (name,frost,opacity,visible) in [("clear",0.0,0.9,true),("frost",24.0,0.9,true),("zero",24.0,0.0,true),("hidden",24.0,0.0,false)] {
        p.cursor.visible=visible;p.cursor.extra.insert("frost".into(),frost.into());p.cursor.extra.insert("opacity".into(),opacity.into());
        let path=dir.join(format!("{name}.mov"));
        engine.export_project(&p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps:10,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();
        frames.push(frame(&engine,&path));
    }
    let contrast=|rgba:&Vec<u8>|{let mut total=0.0;for y in 83..97 {for x in 153..167 {let i=(y*320+x)*4;total+=(rgba[i] as f64-rgba[i+4] as f64).abs();}}total};
    let sharp=contrast(&frames[0]);let frost=contrast(&frames[1]);assert!(frost<sharp*0.65,"actual background blur: sharp={sharp} frost={frost}");
    assert_eq!(frames[2],frames[3],"zero opacity removes the entire glass cursor including its shadow");
    println!("Frost detail contrast {sharp} -> {frost}; opacity zero matches hidden cursor: {}",dir.display());
}

#[test]
fn cropped_sticker_shadow_follows_visible_rectangle(){
    let engine=MediaEngine::default();
    if engine.ffmpeg.parent().is_none_or(|d|d.as_os_str().is_empty()){eprintln!("No bundled FFmpeg; skipped");return;}
    let dir=std::env::temp_dir().join(format!("dogsc-crop-shadow-{}",dogsc_core::new_id()));std::fs::create_dir_all(&dir).unwrap();
    let image=dir.join("white.png");
    assert!(Command::new(&engine.ffmpeg).args(["-v","error","-y","-f","lavfi","-i","color=white:s=100x100,format=rgba","-frames:v","1"]).arg(&image).status().unwrap().success());
    let mut p=Project::new("crop shadow","",0.2,320,180,10.0);p.segments.clear();p.canvas.background="transparent".into();p.extra.insert("hasAudio".into(),false.into());p.cursor.visible=false;
    let mut sticker=Sticker{source_path:image.to_string_lossy().into(),start:0.0,duration:0.2,x:0.5,y:0.5,width:0.4,animation:"none".into(),enter_duration:0.0,exit_duration:0.0,corner_radius:0.0,shadow_opacity:0.8,shadow_radius:24.0,shadow_offset_x:0.0,shadow_offset_y:0.0,backdrop_blur:0.0,..Default::default()};
    sticker.extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.25,"width":0.5,"height":0.5}));p.stickers.push(sticker);
    let path=dir.join("crop-shadow.mov");
    engine.export_project(&p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps:10,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();
    let rgba=frame(&engine,&path);let alpha=|x:usize,y:usize|rgba[(y*320+x)*4+3];
    assert_eq!(alpha(110,90),0,"discarded original rectangle must not cast a shadow");
    assert!(alpha(125,90)>0,"shadow follows the cropped edge");assert_eq!(alpha(160,90),255);
    p.stickers[0].extra.insert("crop".into(),serde_json::json!({"x":0.25,"y":0.5,"width":0.5,"height":0.25}));p.stickers[0].rotation=30.0;
    let path=dir.join("rotated-crop.mov");
    engine.export_project(&p,&ExportOptions{output_path:path.to_string_lossy().into(),width:320,height:180,fps:10,audio_only:false,quality:Default::default()},Arc::new(AtomicBool::new(false)),|_|{}).unwrap();
    let rgba=frame(&engine,&path);let(mut count,mut sx,mut sy)=(0.0,0.0,0.0);
    for y in 0..180 {for x in 0..320 {let pixel=&rgba[(y*320+x)*4..(y*320+x)*4+4];if pixel.iter().all(|v|*v>230){count+=1.0;sx+=x as f64;sy+=y as f64;}}}
    assert!(count>1000.0);assert!((sx/count-152.0).abs()<1.2 && (sy/count-103.856).abs()<1.2,"rotated cropped image remains in place: {},{}",sx/count,sy/count);
    assert_eq!(rgba[(50*320+215)*4+3],0,"no ghost shadow in the old rotated bounds");
    println!("Cropped sprite and shadow bounds verified: {}",dir.display());
}
