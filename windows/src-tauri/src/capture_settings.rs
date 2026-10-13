use crate::workspace::Result;
use dogsc_media::{RecordingOptions, Region};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSettings {
    pub source_id: String,
    pub source_kind: String,
    pub fps: u32,
    pub system_audio: bool,
    pub microphone: Option<String>,
    pub camera: Option<String>,
    pub region: Option<Region>,
    /// Extra displays recorded together with `source_id` (screen group).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub screens: Vec<String>,
}
impl CaptureSettings {
    pub fn validate(&self) -> Result<()> {
        if self.source_id.is_empty() {
            return Err("请选择录制来源。".into());
        }
        if !matches!(self.source_kind.as_str(), "display" | "window" | "region") {
            return Err("录制来源类型无效。".into());
        }
        if !(1..=120).contains(&self.fps) {
            return Err("录制帧率必须在1到120之间。".into());
        }
        if self.source_kind == "region" && self.region.is_none() {
            return Err("请先框选录制区域。".into());
        }
        if self.source_kind != "region" && self.region.is_some() {
            return Err("仅区域录制可指定裁切区域。".into());
        }
        if self
            .region
            .as_ref()
            .is_some_and(|r| r.width < 16 || r.height < 16)
        {
            return Err("录制区域过小。".into());
        }
        if !self.screens.is_empty() && self.source_kind != "display" {
            return Err("多屏录制只能选择整块显示器。".into());
        }
        if self.screens.iter().any(|id| id == &self.source_id) || self.screens.len() > 3 {
            return Err("多屏录制的显示器选择无效。".into());
        }
        Ok(())
    }
    pub fn recording_options(&self, output_path: String) -> RecordingOptions {
        RecordingOptions {
            source_id: self.source_id.clone(),
            source_kind: self.source_kind.clone(),
            output_path,
            fps: self.fps,
            system_audio: self.system_audio,
            microphone: self.microphone.clone(),
            camera: self.camera.clone(),
            region: self.region.clone(),
            screens: self.screens.clone(),
        }
    }
}
impl From<&RecordingOptions> for CaptureSettings {
    fn from(options: &RecordingOptions) -> Self {
        Self {
            source_id: options.source_id.clone(),
            source_kind: options.source_kind.clone(),
            fps: options.fps,
            system_audio: options.system_audio,
            microphone: options.microphone.clone(),
            camera: options.camera.clone(),
            region: options.region.clone(),
            screens: options.screens.clone(),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_switch_preserves_audio_camera_and_validates_region() {
        let mut settings = CaptureSettings {
            source_id: "display:0".into(),
            source_kind: "display".into(),
            fps: 60,
            system_audio: true,
            microphone: Some("Mic".into()),
            camera: Some("Camera".into()),
            region: None,
            screens: vec![],
        };
        let options = settings.recording_options("output.mp4".into());
        assert_eq!(options.microphone, settings.microphone);
        assert_eq!(options.camera, settings.camera);
        assert_eq!(options.fps, 60);
        settings.source_kind = "region".into();
        assert!(settings.validate().is_err());
        settings.region = Some(Region {
            x: -1920,
            y: 0,
            width: 1280,
            height: 720,
        });
        assert!(settings.validate().is_ok());
        settings.source_kind = "window".into();
        assert!(settings.validate().is_err());
    }
}
