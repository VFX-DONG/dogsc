//! Real GPU regression for a legacy two-display document, then media following.
use dogsc_core::{Project, ScreenTile, Sticker, Redaction};
use dogsc_media::{MediaEngine, compositor::Compositor};
use serde_json::json;
use std::process::Command;

#[test]
fn legacy_tracks_and_following_mask_survive_save_as() {
    let engine=MediaEngine::default();
    let Some(runtime)=engine.ffmpeg.parent().filter(|p|!p.as_os_str().is_empty()) else {
        eprintln!("Set DOGSC_FFMPEG to run the GPU roundtrip"); return;
    };
    dogsc_gpu::load(runtime).unwrap();
    let gpu=dogsc_gpu::Gpu::new().expect("D3D11 GPU");
    let dir=std::env::temp_dir().join(format!("dogsc-track-roundtrip-{}",dogsc_core::new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    for (color,file) in [("red","left.mp4"),("green","right.mp4"),("white","logo.png")] {
        let mut cmd=Command::new(&engine.ffmpeg);
        cmd.args(["-v","error","-f","lavfi","-i",&format!("color={color}:s=160x180:r=10:d=1")]);
        if file.ends_with("png"){cmd.args(["-frames:v","1"]);}else{cmd.args(["-c:v","libx264","-pix_fmt","yuv420p"]);}
        assert!(cmd.arg(dir.join(file)).status().unwrap().success());
    }
    let mut p=Project::new("legacy",dir.join("left.mp4").to_string_lossy(),1.,320,180,10.);
    p.canvas.padding=0.;p.canvas.corner_radius=0.;p.canvas.shadow=0.;p.cursor.visible=false;
    p.screens=[0,1].map(|i|ScreenTile{source_path:if i==0{String::new()}else{dir.join("right.mp4").to_string_lossy().into()},
        width:160,height:180,x:i as f64*160.,y:0.,w:160.,h:180.,..Default::default()}).to_vec();
    p.stickers.push(Sticker{id:"logo".into(),source_path:dir.join("logo.png").to_string_lossy().into(),
        start:0.,duration:1.,x:0.5,y:0.2,width:0.1,animation:"none".into(),backdrop_blur:0.,..Default::default()});
    p.redactions.push(Redaction{id:"mask".into(),start:0.,duration:1.,x:0.2,y:0.4,width:0.1,height:0.2,
        style:"black".into(),transition_style:"none".into(),..Default::default()});
    p.pointer_events.push(serde_json::from_value(json!({"time":0.3,"kind":"key","label":"Ctrl + S","shortcut":true,"x":0,"y":0})).unwrap());
    p.markers.push(serde_json::from_value(json!({"id":"m","number":1,"sourceTime":0.2,"name":"第一章"})).unwrap());
    p.extra.insert("disabledTracks".into(),json!(["cameraMotions","music"]));
    p.extra.insert("subtitles".into(),json!([{"id":"cue","start":0,"duration":1,"text":"字幕"}]));
    p.extra.insert("overlays".into(),json!([{"id":"arrow","kind":"callout","start":0,"duration":1,"text":"标注"}]));
    p.extra.insert("clipLinks".into(),json!([{"kind":"redactions","id":"mask","clip":p.segments[0].id}]));
    let legacy=dir.join("legacy");
    std::fs::create_dir_all(&legacy).unwrap();
    let mut value=serde_json::to_value(&p).unwrap();
    value["stickers"][0].as_object_mut().unwrap().remove("layer");
    std::fs::write(legacy.join("project.json"),value.to_string()).unwrap();
    let load=|path:&std::path::Path|dogsc_core::load_project_package(path, |_| unreachable!()).unwrap().project;
    let old=load(&legacy);
    assert_eq!(old.stickers[0].layer,0);
    let copy=dir.join("copy");
    dogsc_core::save_project_package(&old,&copy).unwrap();
    let mut after=load(&copy);
    assert_eq!(after.pointer_events,old.pointer_events);
    assert_eq!(after.markers,old.markers);
    assert_eq!(after.redactions,old.redactions);
    for key in ["disabledTracks","subtitles","overlays","clipLinks"]{assert_eq!(after.extra[key],old.extra[key]);}
    let target=gpu.render_target(320,180).unwrap();
    let mut renderer=Compositor::new(gpu.clone());
    let mut draw=|p:&Project,name:&str|{
        renderer.configure(&engine,p,320,180,10,&dir).unwrap();
        assert!(renderer.render(0.5,dogsc_gpu::Output::Rgba(&target),None).unwrap());
        let pixels=gpu.read_rgba(&target).unwrap();
        dogsc_media::save_png(&dir.join(name),&pixels,320,180).unwrap();
        pixels
    };
    let original=draw(&old,"legacy.png");
    assert_eq!(original,draw(&after,"copy.png"));
    let reference=after.media_quad(&after.segments[0],0.5).unwrap();
    after.redactions[0].extra.insert("followPlane".into(),json!(reference));
    after.segments[0].extra.insert("mediaStyle".into(),json!({"flipX":true}));
    let mirror=draw(&after,"mirror.png");
    let pixel=|frame:&[u8],x:usize,y:usize|{let i=(y*320+x)*4;[frame[i],frame[i+1],frame[i+2]]};
    for frame in [&original,&mirror] {assert!(pixel(frame,160,36).iter().all(|v|*v>220),"fixed logo");}
    assert!(pixel(&original,80,90).iter().all(|v|*v<20));
    assert!(pixel(&original,240,90)[1]>100);
    assert!(pixel(&mirror,240,90).iter().all(|v|*v<20),"mask follows display");
    assert!(pixel(&mirror,80,90)[1]>100);
    after.segments[0].extra.remove("mediaStyle");
    after.segments[0].placement=Some(serde_json::from_value(json!({"rotation":180})).unwrap());
    let rotated=draw(&after,"rotated.png");
    assert!(pixel(&rotated,240,90).iter().all(|v|*v<20));
    assert!(pixel(&rotated,80,90)[1]>100);
    println!("Two displays, legacy save-as and paused follow frames: {}",dir.display());
}
