use crate::*;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClickRippleGeometry {
    pub radius: f64,
    pub diameter: f64,
    pub stroke_width: f64,
}
/// Source pixels are uniformly scaled, independent of canvas aspect ratio.
pub fn click_ripple_geometry(
    radius: f64,
    project_height: f64,
    source_scale: f64,
) -> ClickRippleGeometry {
    let logical = project_height / 1080.0;
    let half_stroke = (1.8 * logical).max(0.7) * source_scale;
    let radius = radius * logical * source_scale;
    ClickRippleGeometry {
        radius,
        diameter: 2.0 * (radius + half_stroke),
        stroke_width: 2.0 * half_stroke,
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for Crop {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
            extra: Extra::new(),
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanvasLayout {
    pub source_x: f64,
    pub source_y: f64,
    pub source_width: f64,
    pub source_height: f64,
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
    pub padding: f64,
    pub corner_radius: f64,
    pub shadow: f64,
    pub border_width: f64,
    pub border_color: String,
    pub frame_style: String,
}
impl Project {
    pub fn cropped_aspect(&self) -> f64 {
        self.width as f64 * self.canvas.crop.width / (self.height as f64 * self.canvas.crop.height)
    }
    pub fn canvas_layout(&self, output_width: f64, output_height: f64) -> CoreResult<CanvasLayout> {
        self.validate()?;
        self.layout_unchecked(output_width, output_height)
    }
    /// `canvas_layout` of an already validated project.
    pub(crate) fn layout_unchecked(&self, output_width: f64, output_height: f64) -> CoreResult<CanvasLayout> {
        if !output_width.is_finite()
            || !output_height.is_finite()
            || output_width <= 0.0
            || output_height <= 0.0
        {
            return Err("Invalid canvas output dimensions".into());
        }
        let c = &self.canvas;
        // Authored against a 1080-pixel short side (macOS styleScale).
        let logical = Project::style_scale(output_width, output_height);
        let padding = (c.padding * logical).clamp(0.0, output_width.min(output_height) * 0.42);
        let available_w = (output_width - 2.0 * padding).max(2.0);
        let available_h = (output_height - 2.0 * padding).max(2.0);
        let aspect = self.cropped_aspect();
        let w = available_w.min(available_h * aspect) * c.scale;
        let h = w / aspect;
        Ok(CanvasLayout {
            source_x: c.crop.x * self.width as f64,
            source_y: c.crop.y * self.height as f64,
            source_width: c.crop.width * self.width as f64,
            source_height: c.crop.height * self.height as f64,
            left: (output_width - w) * c.position_x,
            top: (output_height - h) * c.position_y,
            width: w,
            height: h,
            padding,
            corner_radius: c.corner_radius * logical,
            shadow: c.shadow * logical,
            border_width: c.border_width.min(60.0) * logical,
            border_color: c.border_color.clone(),
            frame_style: c.frame_style.clone(),
        })
    }
    pub(crate) fn validate_canvas(&self) -> CoreResult<()> {
        let c = &self.canvas;
        let r = &c.crop;
        if [
            c.position_x,
            c.position_y,
            c.scale,
            c.border_width,
            c.background_blur,
            c.pattern_scale,
            c.pattern_opacity,
            c.frame_scale,
            c.toolbar_scale,
            r.x,
            r.y,
            r.width,
            r.height,
        ]
        .iter()
        .any(|v| !v.is_finite())
            || c.scale <= 0.0
            || c.scale > 10.0
            || c.border_width < 0.0
            || !(0.0..=96.0).contains(&c.background_blur)
            || !(0.1..=6.0).contains(&c.pattern_scale)
            || !(0.0..=1.0).contains(&c.pattern_opacity)
            || !(0.6..=1.6).contains(&c.frame_scale)
            || !(0.65..=1.6).contains(&c.toolbar_scale)
            || [c.frame_outer_radius, c.frame_content_radius].iter().flatten().any(|r| !(0.0..=160.0).contains(r))
            || !(0.0..=1.0).contains(&c.position_x)
            || !(0.0..=1.0).contains(&c.position_y)
            || r.x < 0.0
            || r.y < 0.0
            || r.width <= 0.0
            || r.height <= 0.0
            || r.x + r.width > 1.000_001
            || r.y + r.height > 1.000_001
        {
            return Err("Invalid canvas crop, position, scale, border or background blur".into());
        }
        Ok(())
    }
}
