// Compiles the FFmpeg shim (shim.cpp) against FFmpeg's headers. FFmpeg itself
// is loaded at run time, so no import libraries are linked. The headers are
// those of the bundled runtime, kept by prepare-media-runtime.ps1 in
// work/media-runtime/include; DOGSC_FFMPEG_DEV may point to another build.
use std::path::PathBuf;

fn main() {
    compile_compositor();
    println!("cargo:rerun-if-changed=src/shim.cpp");
    println!("cargo:rerun-if-env-changed=DOGSC_FFMPEG_DEV");
    let include = std::env::var_os("DOGSC_FFMPEG_DEV")
        .map(|dev| PathBuf::from(dev).join("include"))
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../work/media-runtime/include"));
    println!("cargo:rerun-if-changed={}", include.join("libavcodec/version_major.h").display());
    assert!(
        include.join("libavcodec/avcodec.h").is_file(),
        "FFmpeg headers not found in {}; run prepare-media-runtime.ps1 or set DOGSC_FFMPEG_DEV",
        include.display()
    );
    cc::Build::new()
        .cpp(true)
        .file("src/shim.cpp")
        .include(&include)
        .flag_if_supported("/std:c++17")
        .warnings(false)
        .compile("dogsc_gpu_shim");
}

// Compile once on the build host. Loading a timeline should never wait for
// the HLSL optimizer, especially when several child compositors open at once.
#[path="src/shader_compiler.rs"]
mod shader_compiler;
const SHADER: &str = include_str!("src/composite.hlsl");

/// Every shader of `SHADER`: entry point and profile.
const SHADERS: [(&str, &str); 15] = [
    ("ps_transition", "ps_5_0"),
    ("vs_main", "vs_5_0"),
    ("ps_mask", "ps_5_0"),
    ("ps_blur", "ps_5_0"),
    ("ps_base", "ps_5_0"),
    ("ps_blur4", "ps_5_0"),
    ("ps_region", "ps_5_0"),
    ("ps_composite", "ps_5_0"),
    ("ps_luma", "ps_5_0"),
    ("ps_chroma", "ps_5_0"),
    ("ps_scale", "ps_5_0"),
    ("ps_sprites", "ps_5_0"),
    ("ps_precamera", "ps_5_0"),
    ("ps_camera", "ps_5_0"),
    ("ps_video", "ps_5_0"),
];


fn compile_compositor() {
    println!("cargo:rerun-if-changed=src/composite.hlsl");
    println!("cargo:rerun-if-changed=src/shader_compiler.rs");
    let out=PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::thread::scope(|scope| {
        for (entry,profile) in SHADERS {
            let file=out.join(format!("{entry}.cso"));
            scope.spawn(move || {
                let bytes=shader_compiler::compile_now(SHADER,"composite.hlsl",entry,profile).unwrap();
                std::fs::write(file,bytes).unwrap();
            });
        }
    });
    let mut code=String::from("fn code_of(entry:&str)->Result<&'static [u8]>{match entry {");
    for (entry,_) in SHADERS {
        code.push_str(&format!(r#""{entry}"=>Ok(include_bytes!("{entry}.cso")),"#));
    }
    code.push_str(r#"_=>Err("Unknown shader".into())}}"#);
    std::fs::write(out.join("composite_shaders.rs"),code).unwrap();
}
