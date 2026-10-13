// Compiles the FFmpeg shim (shim.cpp) against FFmpeg's headers. FFmpeg itself
// is loaded at run time, so no import libraries are linked. The headers are
// those of the bundled runtime, kept by prepare-media-runtime.ps1 in
// work/media-runtime/include; DOGSC_FFMPEG_DEV may point to another build.
use std::path::PathBuf;

fn main() {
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
