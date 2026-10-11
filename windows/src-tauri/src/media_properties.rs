use crate::workspace::Result;
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProperties {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub duration: Option<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
}
pub fn authorized_path(path: &Path, allowed: impl FnOnce(&Path) -> bool) -> Result<PathBuf> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("素材文件不可访问：{e}"))?;
    if !allowed(&canonical) {
        return Err("未授权读取该素材，请先从项目或文件选择器打开。".into());
    }
    if !canonical.is_file() {
        return Err("请选择素材文件，不能读取文件夹属性。".into());
    }
    Ok(canonical)
}
pub fn probe(ffprobe: &Path, path: &Path) -> Result<MediaProperties> {
    let metadata = fs::metadata(path).map_err(|e| format!("无法读取素材大小：{e}"))?;
    let mut command = Command::new(ffprobe);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command
        .args([
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-show_format",
            "-show_streams",
            "-of",
            "json",
        ])
        .arg(path)
        .output()
        .map_err(|e| format!("无法检查媒体属性：{e}"))?;
    if !output.status.success() {
        return Err(format!(
            "无法读取媒体属性：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let value: Value =
        serde_json::from_slice(&output.stdout).map_err(|e| format!("媒体属性响应无效：{e}"))?;
    parse(path, metadata.len(), &value)
}
fn number(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|v| v.is_finite() && *v >= 0.0)
}
fn rate(value: &Value) -> Option<f64> {
    let raw = value.as_str()?;
    let result = if let Some((a, b)) = raw.split_once('/') {
        let a = a.parse::<f64>().ok()?;
        let b = b.parse::<f64>().ok()?;
        if b <= 0.0 {
            return None;
        }
        a / b
    } else {
        raw.parse().ok()?
    };
    (result.is_finite() && result > 0.0).then_some(result)
}
fn parse(path: &Path, size_bytes: u64, value: &Value) -> Result<MediaProperties> {
    let streams = value["streams"]
        .as_array()
        .ok_or("媒体属性缺少轨道信息。")?;
    let video = streams.iter().find(|s| s["codec_type"] == "video");
    let audio = streams.iter().find(|s| s["codec_type"] == "audio");
    let codec = |stream: Option<&Value>| {
        stream
            .and_then(|s| s["codec_name"].as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let dimension = |key: &str| {
        video
            .and_then(|v| v[key].as_u64())
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v > 0)
    };
    Ok(MediaProperties {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        size_bytes,
        duration: number(&value["format"]["duration"])
            .or_else(|| video.and_then(|v| number(&v["duration"])))
            .or_else(|| audio.and_then(|v| number(&v["duration"]))),
        width: dimension("width"),
        height: dimension("height"),
        fps: video.and_then(|v| rate(&v["avg_frame_rate"]).or_else(|| rate(&v["r_frame_rate"]))),
        video_codec: codec(video),
        audio_codec: codec(audio),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    #[ignore = "requires ffprobe on PATH or DOGSC_FFPROBE"]
    fn media_properties_real_ffprobe_reports_file_bytes_and_audio_only_unknown_video() {
        let path =
            std::env::temp_dir().join(format!("dogsc-properties-{}.wav", uuid::Uuid::new_v4()));
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(16000u32 + 36).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes());
        wav.extend_from_slice(&8000u32.to_le_bytes());
        wav.extend_from_slice(&16000u32.to_le_bytes());
        wav.extend_from_slice(&2u16.to_le_bytes());
        wav.extend_from_slice(&16u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&16000u32.to_le_bytes());
        wav.resize(16044, 0);
        fs::write(&path, &wav).unwrap();
        let ffprobe = std::env::var_os("DOGSC_FFPROBE")
            .map(PathBuf::from)
            .unwrap_or_else(|| "ffprobe".into());
        let properties = probe(&ffprobe, &path).unwrap();
        assert_eq!(properties.size_bytes, 16044);
        assert_eq!(properties.duration, Some(1.0));
        assert_eq!(properties.audio_codec.as_deref(), Some("pcm_s16le"));
        assert!(properties.video_codec.is_none());
        assert!(properties.fps.is_none());
        assert!(properties.width.is_none());
        fs::remove_file(path).unwrap();
    }
    #[test]
    fn media_properties_preserve_real_fractional_rate_and_unknown_fields() {
        let p=parse(Path::new("clip.mp4"),1234,&json!({"format":{"duration":"2.5"},"streams":[
            {"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"avg_frame_rate":"30000/1001"},
            {"codec_type":"audio","codec_name":"aac"}]})).unwrap();
        assert_eq!(p.duration, Some(2.5));
        assert_eq!(p.width, Some(1920));
        assert!((p.fps.unwrap() - 29.97002997002997).abs() < 1e-10);
        let serialized = serde_json::to_value(p).unwrap();
        assert_eq!(serialized["sizeBytes"], 1234);
        assert_eq!(serialized["videoCodec"], "h264");
        let audio = parse(
            Path::new("audio.wav"),
            77,
            &json!({"streams":[{"codec_type":"audio","duration":"1.25"}]}),
        )
        .unwrap();
        assert_eq!(audio.duration, Some(1.25));
        assert!(audio.fps.is_none());
        assert!(audio.width.is_none());
        assert!(audio.video_codec.is_none());
        let unknown=parse(Path::new("still.png"),10,&json!({"format":{"duration":"NaN"},"streams":[{"codec_type":"video","avg_frame_rate":"0/0"}]})).unwrap();
        assert!(unknown.duration.is_none());
        assert!(unknown.fps.is_none());
        assert!(unknown.height.is_none());
    }
    #[test]
    fn properties_authorization_is_checked_before_probe_and_rejects_directories() {
        let root = std::env::temp_dir().join(format!("dogsc-properties-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let file = root.join("clip.mp4");
        fs::write(&file, b"fixture").unwrap();
        assert!(authorized_path(&file, |_| false)
            .unwrap_err()
            .contains("未授权"));
        let canonical = file.canonicalize().unwrap();
        assert_eq!(
            authorized_path(&file, |p| p == canonical).unwrap(),
            canonical
        );
        assert!(authorized_path(&root, |_| true).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
