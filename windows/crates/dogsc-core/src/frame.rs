//! Screen frames (macOS `ScreenFrameStyle`, `ScreenFrameGeometry` and
//! `screenDecoration`): window, browser and device chrome drawn around the
//! screen's content, which keeps its size; the chrome's insets take part in
//! placement, and its corner radii and toolbar follow the card's scale.
use crate::*;

/// The kind of chrome a style draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FrameKind {
    Window,
    Browser,
    Phone,
    Tablet,
}

/// What choosing a style sets (macOS `ScreenFrameDefaults`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FrameDefaults {
    pub frame_scale: f64,
    pub toolbar_scale: f64,
    pub outer_radius: f64,
    pub content_radius: f64,
    pub shadow_strength: f64,
}

/// The chrome of `style`, none for "none" (or empty). Older Windows names
/// ("window", "browser") are the dark styles.
pub fn frame_kind(style: &str) -> Option<FrameKind> {
    match style {
        "" | "none" => None,
        s if s.starts_with("browser") => Some(FrameKind::Browser),
        s if s.starts_with("devicePhone") => Some(FrameKind::Phone),
        s if s.starts_with("deviceTablet") => Some(FrameKind::Tablet),
        _ => Some(FrameKind::Window),
    }
}
pub fn frame_is_dark(style: &str) -> bool {
    style.ends_with("Dark") || style.starts_with("device") || style == "window" || style == "browser"
}

pub fn frame_defaults(style: &str) -> FrameDefaults {
    let d = |frame_scale, toolbar_scale, outer_radius, content_radius, shadow_strength| FrameDefaults {
        frame_scale,
        toolbar_scale,
        outer_radius,
        content_radius,
        shadow_strength,
    };
    let dark = frame_is_dark(style);
    match frame_kind(style) {
        None => d(1.0, 1.0, 24.0, 24.0, 0.28),
        Some(FrameKind::Window) => d(1.0, 0.90, 18.0, 0.0, if dark { 0.30 } else { 0.22 }),
        Some(FrameKind::Browser) => d(1.0, 1.08, 22.0, 0.0, if dark { 0.30 } else { 0.22 }),
        Some(FrameKind::Phone) => d(0.90, 1.0, 64.0, 40.0, 0.24),
        Some(FrameKind::Tablet) => d(1.0, 1.0, 48.0, 24.0, 0.24),
    }
}

/// The chrome's insets around content fitted at `fitted` (top, right,
/// bottom, left), at card scale 1, for a canvas of style scale `style_scale`.
pub fn decoration_insets(style: &str, frame_scale: f64, toolbar_scale: f64, fitted: (f64, f64), style_scale: f64) -> [f64; 4] {
    let Some(kind) = frame_kind(style) else { return [0.0; 4] };
    let s = style_scale.max(0.000_1);
    let frame = frame_scale.clamp(0.6, 1.6);
    let toolbar = toolbar_scale.clamp(0.65, 1.6);
    let short = fitted.0.min(fitted.1).max(1.0);
    let bezel = |fraction: f64, maximum: f64| (short * fraction * frame).max(2.0 * s).min(short * maximum);
    match kind {
        FrameKind::Window | FrameKind::Browser => {
            let ideal = 46.0 * s * frame * toolbar;
            [ideal.max(4.0 * s).min((fitted.1.max(0.0) * 0.25).max(4.0 * s)), 0.0, 0.0, 0.0]
        }
        FrameKind::Phone => [bezel(0.026, 0.07); 4],
        FrameKind::Tablet => [bezel(0.035, 0.08); 4],
    }
}

/// The chrome of a frame at one time (output pixels, before the 3D motion).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenDecoration {
    pub kind: FrameKind,
    pub dark: bool,
    /// The whole card, content and chrome.
    pub outer: [f64; 4],
    /// The toolbar (window and browser), reaching slightly under the content.
    pub toolbar: [f64; 4],
    pub outer_radius: f64,
    pub content_radius: f64,
    /// Output pixels per authored pixel of the chrome.
    pub scale: f64,
    pub title: String,
    pub address: String,
}

impl Project {
    /// The canvas' style scale: its short side over 1080 pixels.
    pub fn style_scale(width: f64, height: f64) -> f64 {
        width.min(height).max(1.0) / 1080.0
    }
    /// The chrome around `content` (output pixels), for a fitted card of
    /// `fitted`, moved and scaled by `motion_scale` (motion × zoom × opening).
    pub fn screen_decoration(&self, content: [f64; 4], fitted: (f64, f64), style_scale: f64, motion_scale: f64) -> Option<ScreenDecoration> {
        let c = &self.canvas;
        let kind = frame_kind(&c.frame_style)?;
        let frame = c.frame_scale.clamp(0.6, 1.6);
        let motion = motion_scale.max(0.000_1);
        let scale = (style_scale * motion * frame).max(0.000_1);
        let [top, right, bottom, left] = decoration_insets(&c.frame_style, c.frame_scale, c.toolbar_scale, fitted, style_scale).map(|v| v * motion);
        let outer = [content[0] - left, content[1] - top, content[2] + left + right, content[3] + top + bottom];
        let toolbar = [outer[0], outer[1], outer[2], top + (2.0 * scale).min(top * 0.08)];
        let device = matches!(kind, FrameKind::Phone | FrameKind::Tablet);
        let defaults = frame_defaults(&c.frame_style);
        let short_outer = outer[2].min(outer[3]);
        let authored_outer = c
            .frame_outer_radius
            .unwrap_or(if device {
                short_outer * if kind == FrameKind::Phone { 0.11 } else { 0.065 } / scale
            } else {
                defaults.outer_radius
            })
            .clamp(0.0, 160.0);
        let outer_radius = (authored_outer * scale).min(short_outer / 2.0);
        let authored_content = c
            .frame_content_radius
            .unwrap_or(if device { (outer_radius - top.min(left)).max(0.0) / scale } else { defaults.content_radius })
            .clamp(0.0, 160.0);
        let content_radius = (authored_content * scale).min(content[2].min(content[3]) / 2.0);
        Some(ScreenDecoration {
            kind,
            dark: frame_is_dark(&c.frame_style),
            outer,
            toolbar,
            outer_radius,
            content_radius,
            scale,
            title: c.frame_title.trim().chars().take(120).collect(),
            address: c.frame_address.trim().chars().take(240).collect(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn insets_follow_the_style() {
        let window = decoration_insets("windowLight", 1.0, 0.9, (1600.0, 900.0), 1.0);
        assert!((window[0] - 46.0 * 0.9).abs() < 1e-12 && window[1] == 0.0);
        // The toolbar never takes more than a quarter of a short card.
        assert!((decoration_insets("browserDark", 1.6, 1.6, (400.0, 60.0), 1.0)[0] - 15.0).abs() < 1e-12);
        let phone = decoration_insets("devicePhone", 0.9, 1.0, (600.0, 1200.0), 1.0);
        assert!((phone[0] - 600.0 * 0.026 * 0.9).abs() < 1e-12 && phone[0] == phone[3]);
        assert_eq!(decoration_insets("none", 1.0, 1.0, (100.0, 100.0), 1.0), [0.0; 4]);
    }
    #[test]
    fn decoration_wraps_the_content() {
        let mut p = Project::new("p", "a.mp4", 10.0, 1920, 1080, 30.0);
        p.canvas.frame_style = "windowDark".into();
        p.canvas.toolbar_scale = 0.9;
        let d = p.screen_decoration([100.0, 200.0, 800.0, 450.0], (800.0, 450.0), 1.0, 2.0).unwrap();
        let top = 46.0 * 0.9 * 2.0;
        assert!((d.outer[1] - (200.0 - top)).abs() < 1e-9 && (d.outer[3] - (450.0 + top)).abs() < 1e-9);
        assert!((d.outer_radius - 36.0).abs() < 1e-9 && d.content_radius == 0.0);
        assert!(d.dark && d.kind == FrameKind::Window);
    }
}
