use dogsc_media::MediaEngine;
use std::{
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};
#[test]
fn converts_ffv1_pcm_mkv_to_webview_seekable_proxy_without_overwrite() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        return;
    }
    let dir = std::env::temp_dir().join(format!(
        "dogsc-proxy-test-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let source = dir.join("source.mkv");
    let proxy = dir.join("preview.mp4");
    assert!(Command::new(&engine.ffmpeg)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=15",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=600:sample_rate=48000",
            "-t",
            "1",
            "-c:v",
            "ffv1",
            "-c:a",
            "pcm_s16le"
        ])
        .arg(&source)
        .status()
        .unwrap()
        .success());
    engine.playback_proxy(&source, &proxy).unwrap();
    let info = engine.probe(&proxy).unwrap();
    assert_eq!(info.video_codec.as_deref(), Some("h264"));
    assert_eq!(info.audio_codec.as_deref(), Some("aac"));
    assert!((info.duration - 1.0).abs() < 0.1);
    assert_eq!((info.width, info.height), (320, 180));
    let before = std::fs::read(&proxy).unwrap();
    assert!(engine.playback_proxy(&source, &proxy).is_err());
    assert_eq!(std::fs::read(&proxy).unwrap(), before);
    std::fs::remove_dir_all(dir).unwrap();
}
