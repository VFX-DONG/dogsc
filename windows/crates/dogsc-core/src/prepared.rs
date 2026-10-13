use crate::*;
/// Frame evaluation for export/playback: the zooms and the cursor are
/// prepared once, so a frame costs O(log n) rather than scanning a long
/// recording.
pub struct PreparedScene {
    project: Project,
    zooms: ZoomTrack,
}
impl PreparedScene {
    pub fn new(project: &Project) -> CoreResult<Self> {
        project.validate()?;
        let zooms = ZoomTrack::new(project);
        zooms.cursor(project);
        Ok(Self { project: project.clone(), zooms })
    }
    /// The prepared zooms.
    pub fn zooms(&self) -> &ZoomTrack {
        &self.zooms
    }
    pub fn sample(&self, time: f64) -> Option<FrameScene> {
        self.project.scene_with(time, &self.zooms)
    }
}
