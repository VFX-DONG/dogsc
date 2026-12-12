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

impl Sticker {
    pub fn hold_scale(&self, local:f64, duration:f64)->f64 {
        let t=(local/duration.max(0.001)).clamp(0.0,1.0);
        let number=|key:&str,d:f64|self.extra.get(key).and_then(|v|v.as_f64()).unwrap_or(d);
        let a=number("motionAmount",0.08).clamp(0.0,0.5);
        let cycles=number("motionSpeed",1.0).max(0.1);
        match self.extra.get("holdMotion").and_then(|v|v.as_str()) {
            Some("push")=>1.0+a*t.powf(1.0/cycles),
            Some("pull")=>1.0+a*(1.0-t).powf(1.0/cycles),
            Some("breathe")=>1.0+a*(1.0-(std::f64::consts::TAU*t*cycles).cos())/2.0,
            _=>1.0,
        }
    }
    pub fn flips(&self)->[bool;2] {
        ["flipX","flipY"].map(|key|self.extra.get(key).and_then(|v|v.as_bool()).unwrap_or(false))
    }
}

impl Segment {
    pub fn media_style(&self)->CoreResult<Option<Sticker>> {
        let Some(mut value)=self.extra.get("mediaStyle").filter(|v|v.is_object()).cloned() else{return Ok(None)};
        value["id"]=self.id.clone().into();
        for (key,default) in [("cornerRadius",0.0.into()),("shadowOpacity",0.0.into()),("animation",serde_json::json!("none")),("enterDuration",0.7.into()),("exitDuration",0.22.into())] {
            if value[key].is_null(){value[key]=default;}
        }
        serde_json::from_value(value).map(Some).map_err(|e|format!("Invalid clip style: {e}"))
    }
}

impl Project {
    /// One source-plane transform for the decoder, canvas handles and privacy masks.
    pub fn media_layout(&self,s:&Segment,style:Option<&Sticker>,local:f64)->CoreResult<(SegmentLayout,f64)> {
        Ok(animated(self.segment_layout(s)?,self.width as f64,self.height as f64,s.output_duration(),style,local))
    }
    pub(crate) fn media_plane(&self,s:&Segment)->CoreResult<MediaPlane>{
        let angle=s.placement.as_ref().and_then(|p|p.extra.get("rotation")).and_then(|v|v.as_f64()).unwrap_or(0.0).to_radians();
        Ok(MediaPlane{rect:self.segment_layout(s)?,w:self.width as f64,h:self.height as f64,
            duration:s.output_duration(),style:s.media_style()?,angle})
    }
    pub fn media_quad(&self,s:&Segment,local_time:f64)->CoreResult<[(f64,f64);4]> {
        let plane=self.media_plane(s)?;
        Ok([(0.,0.),(1.,0.),(1.,1.),(0.,1.)].map(|p|plane.point(p,local_time)))
    }
}

#[derive(Debug,Clone)]
pub(crate) struct MediaPlane {
    rect:SegmentLayout,w:f64,h:f64,duration:f64,style:Option<Sticker>,angle:f64,
}
impl MediaPlane {
    pub(crate) fn point(&self,(x,y):(f64,f64),local:f64)->(f64,f64) {
        let style=self.style.as_ref();
        let (r,_)=animated(self.rect,self.w,self.h,self.duration,style,local);
        let [fx,fy]=style.map(Sticker::flips).unwrap_or_default();
        let (sin,cos)=self.angle.sin_cos();
        let dx=(x-0.5)*r.width*if fx{-1.0}else{1.0};
        let dy=(y-0.5)*r.height*if fy{-1.0}else{1.0};
        ((r.left+r.width/2.0+dx*cos-dy*sin)/self.w,(r.top+r.height/2.0+dx*sin+dy*cos)/self.h)
    }
}
fn animated(mut r:SegmentLayout,w:f64,h:f64,duration:f64,style:Option<&Sticker>,local:f64)->(SegmentLayout,f64) {
        let Some(style)=style else{return (r,1.0)};
        let (enter,exit)=(style.enter_duration.max(0.0),style.exit_duration.max(0.0));
        let k=(duration/(enter+exit).max(1e-9)).min(1.0);
        let remaining=(duration-local).max(0.0);
        let progress=|time:f64,span:f64|style.animation_curve.progress_with_custom(style.custom_curve,
            if span>0.0 {(time/(span*k)).clamp(0.0,1.0)}else{1.0});
        let (a,b)=(progress(local,enter),progress(remaining,exit));
        let end=style.exit_preset();
        let visibility=(if style.animation=="none"{1.0}else{a}).min(if end=="none"{1.0}else{b});
        let (preset,t)=if remaining<exit*k{(end,b)}else{(style.animation.as_str(),a)};

        let (x,y)=(r.left+r.width/2.0,r.top+r.height/2.0);
        let (scale,(dx,dy))=crate::stickers::animation_transform(preset,t,x/w,y/h,r.width/w);
        let scale=(scale*style.hold_scale(local,duration)).max(0.0001);
        r.width*=scale;r.height*=scale;
        r.left=x+dx*w-r.width/2.0;r.top=y+dy*h-r.height/2.0;
        (r,(style.opacity*visibility).clamp(0.0,1.0))
    }
