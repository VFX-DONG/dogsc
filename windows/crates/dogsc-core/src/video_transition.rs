use crate::{CoreResult, Project};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum VideoTransitionKind { Dissolve, FadeBlack, Push }
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum PushDirection { #[default] Left, Right, Up, Down }
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum TransitionEasing { #[default] Linear, EaseIn, EaseOut, EaseInOut, Smoothstep, Custom }
impl TransitionEasing {
    pub fn sample(self, value: f64) -> f64 {
        self.sample_with_custom(None, value)
    }
    pub fn sample_with_custom(self, custom_curve: Option<crate::BezierCurve>, value: f64) -> f64 {
        let x=value.clamp(0.0,1.0);
        match self {
            Self::Linear => x,
            Self::EaseIn => x*x,
            Self::EaseOut => 1.0-(1.0-x)*(1.0-x),
            Self::EaseInOut => if x<0.5 {2.0*x*x} else {1.0-2.0*(1.0-x)*(1.0-x)},
            Self::Smoothstep => x*x*(3.0-2.0*x),
            Self::Custom => custom_curve.unwrap_or(crate::BezierCurve::CUBIC).value(x),
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoTransition {
    pub kind: VideoTransitionKind,
    pub duration: f64,
    pub next_id: String,
    #[serde(default)] pub direction: PushDirection,
    #[serde(default)] pub easing: TransitionEasing,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub custom_curve: Option<crate::BezierCurve>,
}
#[derive(Clone, Debug)]
pub struct VideoTransitionSample {
    pub left: usize, pub right: usize, pub progress: f64,
    pub left_time: f64, pub right_time: f64,
    pub kind: VideoTransitionKind, pub direction: PushDirection,
}
impl Project {
    pub fn validate_video_transitions(&self) -> CoreResult<()> {
        for segment in &self.segments {
            if let Some(value) = segment.extra.get("transition") {
                let transition: VideoTransition = serde_json::from_value(value.clone()).map_err(|e| format!("Invalid video transition: {e}"))?;
                if !transition.duration.is_finite() || transition.duration <= 0.0 || transition.next_id.is_empty() {
                    return Err("Invalid video transition duration or adjacent clip".into());
                }
            }
        }
        Ok(())
    }
    /// A transition belongs to an adjacent pair, never to a newly unrelated
    /// neighbour after a reorder/delete. It preserves the timeline clock.
    pub fn video_transition(&self, time: f64, fps: f64) -> Option<VideoTransitionSample> {
        let fps = fps.round().max(1.0);
        let mut start = 0.0;
        for (left, pair) in self.segments.windows(2).enumerate() {
            start = pair[0].timeline_start(start);
            let end = start + pair[0].output_duration();
            if pair[1].timeline_start(end) > end + 1e-9 { start = end; continue; }
            let cut = (end * fps).round() / fps;
            let left_start = (start * fps).round() / fps;
            let right_end = ((end + pair[1].output_duration()) * fps).round() / fps;
            if let Some(value) = pair[0].extra.get("transition") {
                if let Ok(tr) = serde_json::from_value::<VideoTransition>(value.clone()) {
                    let duration = tr.duration.min(cut-left_start).min(right_end-cut);
                    if tr.next_id == pair[1].id && duration > 0.0 && time >= cut-duration/2.0 && time < cut+duration/2.0 {
                        let source_time = |index: usize, begin: f64| {
                            let segment = &self.segments[index];
                            let source = self.source_for_segment(segment);
                            let length = source.map_or(self.duration, |s| s.duration);
                            let rate = source.map_or(self.fps, |s| s.fps).max(1.0);
                            // Use trim handles when available; hold the first/last
                            // source frame when a recording has no extra frames.
                            (segment.source_start + (time-begin)*segment.playback_rate).clamp(0.0, (length-1.0/rate).max(0.0))
                        };
                        return Some(VideoTransitionSample { left, right:left+1, progress:tr.easing.sample_with_custom(tr.custom_curve, (time-cut+duration/2.0)/duration),
                            left_time:source_time(left,left_start), right_time:source_time(left+1,cut), kind:tr.kind, direction:tr.direction });
                    }
                }
            }
            start = end;
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Segment;
    fn fixture() -> Project {
        let mut p=Project::new("transitions","source.mp4",8.0,640,360,30.0);
        p.segments=vec![Segment::new(1.0,2.0),Segment::new(4.0,2.0),Segment::new(6.0,2.0)];
        for i in 0..2 { let next=p.segments[i+1].id.clone(); p.segments[i].extra.insert("transition".into(),serde_json::json!({"kind":"dissolve","duration":0.5,"nextId":next})); }
        p
    }
    #[test] fn centered_handles_precise_timing_and_unchanged_duration() {
        let p=fixture();p.validate().unwrap();assert_eq!(p.output_duration(),6.0);
        assert!(p.video_transition(1.749,30.0).is_none());
        let s=p.video_transition(2.0,30.0).unwrap();assert_eq!(s.progress,0.5);assert_eq!(s.left_time,3.0);assert_eq!(s.right_time,4.0);
        assert!(p.video_transition(2.25,30.0).is_none());
        let mut p=p;p.segments[0].extra["transition"]["duration"]=0.123456.into();
        assert!((p.video_transition(2.030864,30.0).unwrap().progress-0.75).abs()<1e-9);
    }
    #[test] fn missing_handles_hold_source_frames_and_stale_pairs_are_inactive() {
        let mut p=fixture();p.segments[0].source_start=6.0;p.segments[1].source_start=0.0;
        assert_eq!(p.video_transition(1.8,30.0).unwrap().right_time,0.0);
        assert!((p.video_transition(2.2,30.0).unwrap().left_time-(8.0-1.0/30.0)).abs()<1e-9);
        p.segments.swap(1,2);assert!(p.video_transition(2.0,30.0).is_none());
        p.segments[0].extra["transition"]["duration"]=(-1).into();assert!(p.validate().is_err());
    }
    #[test] fn overlong_transitions_never_overlap_on_short_clips() {
        let mut p=fixture();for s in &mut p.segments[..2] {s.extra["transition"]["duration"]=50.into();}
        assert_eq!(p.video_transition(2.999,30.0).unwrap().left,0);
        assert_eq!(p.video_transition(3.0,30.0).unwrap().left,1);
    }
    #[test] fn split_keeps_the_real_join_and_package_json_has_unique_source_fields() {
        let mut p=fixture();p.extra.insert("hasAudio".into(),false.into());p.promote_sources();p.split_at(1.0).unwrap();
        assert!(p.video_transition(1.0,30.0).is_none());assert_eq!(p.video_transition(2.0,30.0).unwrap().left,1);
        let saved=serde_json::to_string(&p).unwrap();let restored:Project=serde_json::from_str(&saved).unwrap();
        assert!(!restored.sources[0].has_audio);assert!(restored.video_transition(2.0,30.0).is_some());
    }
    #[test] fn presets_warp_compositing_only_and_survive_roundtrip() {
        let mut p=fixture();
        for (name,quarter) in [("linear",0.25),("easeIn",0.0625),("easeOut",0.4375),("easeInOut",0.125),("smoothstep",0.15625)] {
            p.segments[0].extra["transition"]["easing"]=name.into();
            p.validate().unwrap();
            let s=p.video_transition(1.875,30.0).unwrap();
            assert!((s.progress-quarter).abs()<1e-9);
            assert_eq!(s.left_time,2.875);assert_eq!(s.right_time,3.875);
            let tr:VideoTransition=serde_json::from_value(p.segments[0].extra["transition"].clone()).unwrap();
            assert_eq!(tr.easing.sample(0.0),0.0);assert_eq!(tr.easing.sample(1.0),1.0);
            for i in 1..=100 {assert!(tr.easing.sample(i as f64/100.0)>=tr.easing.sample((i-1) as f64/100.0));}
            let restored:Project=serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
            assert_eq!(restored.video_transition(1.875,30.0).unwrap().progress,s.progress);
        }
        p.segments[0].extra["transition"].as_object_mut().unwrap().remove("easing");
        assert_eq!(p.video_transition(1.875,30.0).unwrap().progress,0.25,"old projects remain linear");
    }

}
