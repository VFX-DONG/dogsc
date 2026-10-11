use crate::*;

/// Placement in Project.width x Project.height pixels, before global canvas
/// crop, zoom and decoration. Missing placement is equivalent to Default.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct SegmentPlacement {
    pub mode: String,
    pub scale: f64,
    pub position_x: f64,
    pub position_y: f64,
    #[serde(flatten)]
    pub extra: Extra,
}
impl Default for SegmentPlacement {
    fn default() -> Self {
        Self {
            mode: "fit".into(),
            scale: 1.0,
            position_x: 0.5,
            position_y: 0.5,
            extra: Extra::new(),
        }
    }
}
impl SegmentPlacement {
    pub fn validate(&self) -> CoreResult<()> {
        if !matches!(self.mode.as_str(), "fit" | "fill" | "original")
            || !self.scale.is_finite()
            || !(0.01..=10.0).contains(&self.scale)
            || !self.position_x.is_finite()
            || !(0.0..=1.0).contains(&self.position_x)
            || !self.position_y.is_finite()
            || !(0.0..=1.0).contains(&self.position_y)
        {
            return Err("Invalid clip placement mode, scale or position".into());
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SegmentLayout {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
}
impl Project {
    pub fn segment_layout(&self, segment: &Segment) -> CoreResult<SegmentLayout> {
        let source = self.resolve_source(segment.source_id.as_deref())?;
        let default = SegmentPlacement::default();
        let placement = segment.placement.as_ref().unwrap_or(&default);
        placement.validate()?;
        let (sx, sy) = (self.width as f64 / source.width as f64, self.height as f64 / source.height as f64);
        let base = match placement.mode.as_str() {
            "original" => 1.0,
            "fill" => sx.max(sy),
            _ => sx.min(sy),
        };
        let width = source.width as f64 * base * placement.scale;
        let height = source.height as f64 * base * placement.scale;
        Ok(SegmentLayout {
            left: (self.width as f64 - width) * placement.position_x,
            top: (self.height as f64 - height) * placement.position_y,
            width,
            height,
        })
    }
    /// Map source normalized coordinates into the project plane. Values outside
    /// 0..1 are intentionally retained: cropping must hide them, not clamp them.
    pub fn segment_source_point(
        &self,
        segment: &Segment,
        x: f64,
        y: f64,
    ) -> CoreResult<(f64, f64)> {
        let layout = self.segment_layout(segment)?;
        Ok((
            (layout.left + x * layout.width) / self.width as f64,
            (layout.top + y * layout.height) / self.height as f64,
        ))
    }
}
