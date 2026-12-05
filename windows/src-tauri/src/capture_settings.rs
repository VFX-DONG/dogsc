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
    /// None detects standard window corners; zero keeps square corners.
    #[serde(default)]
    pub window_corner_radius: Option<f64>,
}
impl CaptureSettings {
    pub fn resolved_corner_radius(&self) -> f64 {
        if self.source_kind == "display" { return 0.0; }
        self.window_corner_radius.unwrap_or_else(|| automatic_window_radius(&self.source_id)).clamp(0.0,256.0)
    }
    pub fn validate(&self) -> Result<()> {
        if self.window_corner_radius.is_some_and(|v|!v.is_finite() || !(0.0..=256.0).contains(&v)) { return Err("圆角必须在0到256像素之间。".into()); }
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
            window_corner_radius: Some(self.resolved_corner_radius()),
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
            window_corner_radius: options.window_corner_radius,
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
            window_corner_radius: None,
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

/// System corner preference is a hint, not a pixel mask. Custom window shapes
/// remain adjustable in the recorder. Maximized windows always have square corners.
#[cfg(windows)]
fn automatic_window_radius(id: &str) -> f64 {
    let Some(handle)=id.strip_prefix("window:").and_then(|s|s.parse::<usize>().ok()).filter(|h|*h!=0) else {return 0.0};
    type Handle=*mut std::ffi::c_void;
    #[link(name="user32")] unsafe extern "system" {fn IsZoomed(h:Handle)->i32;fn GetDpiForWindow(h:Handle)->u32;fn GetWindowLongPtrW(h:Handle,index:i32)->isize;}
    #[link(name="dwmapi")] unsafe extern "system" {fn DwmGetWindowAttribute(h:Handle,attribute:u32,value:*mut std::ffi::c_void,size:u32)->i32;}
    unsafe {
        let h=handle as Handle;
        if IsZoomed(h)!=0 {return 0.0;}
        let mut preference=0u32;
        if DwmGetWindowAttribute(h,33,(&mut preference as *mut u32).cast(),4)<0 || preference==1 {return 0.0;}
        let standard=GetWindowLongPtrW(h,-16)&0x00C00000!=0;
        if preference==0 && !standard {return 0.0;}
        (if preference==3 {4.0}else{8.0})*GetDpiForWindow(h).max(96) as f64/96.0
    }
}
#[cfg(not(windows))]
fn automatic_window_radius(_: &str)->f64 {0.0}
