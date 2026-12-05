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
            left: (self.width as f64 - width) * placement.position_x + placement.extra.get("offsetX").and_then(|v|v.as_f64()).unwrap_or(0.0)*self.width as f64,
            top: (self.height as f64 - height) * placement.position_y + placement.extra.get("offsetY").and_then(|v|v.as_f64()).unwrap_or(0.0)*self.height as f64,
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
        let angle=segment.placement.as_ref().and_then(|p|p.extra.get("rotation")).and_then(|v|v.as_f64()).unwrap_or(0.0).to_radians();
        let (dx,dy)=((x-0.5)*layout.width,(y-0.5)*layout.height);
        Ok(((layout.left+layout.width/2.0+dx*angle.cos()-dy*angle.sin())/self.width as f64,
            (layout.top+layout.height/2.0+dx*angle.sin()+dy*angle.cos())/self.height as f64))
    }
}
