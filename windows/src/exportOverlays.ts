import type { Project } from "./model";
import { cloneProject } from "./projectClone";
import { renderSubtitleTrack } from "./subtitleTrack";
import { timelineObjects, objectProject } from "./timelineObjects";
import { withoutDisabledTracks } from "./trackLayout";
import { stylePackRevision } from "./packaging/registry";

/** Native manifests are transient. Never mutate the saved document or reuse stale paths. */
export async function withSubtitleTrack(p: Project, width: number, height: number): Promise<Project> {
  // A pack can be replaced while a child sequence uploads. Retry the whole
  // manifest against one revision. Unchanged artwork retains its native keys.
  for (;;) {
    const revision = stylePackRevision();
    const current = () => revision === stylePackRevision();
    const next = cloneProject(p);
    const list = await renderSubtitleTrack(next, width, height, current);
    if (!current()) continue;
    if (list) next.exportSubtitleTrack = list;
    else delete next.exportSubtitleTrack;
    for (const object of timelineObjects(next)) {
      const child = withoutDisabledTracks(objectProject(next, object.id));
      const track = await renderSubtitleTrack(child, child.width, child.height, current);
      if (!current()) break;
      if (track) Object.assign(object.content, { exportSubtitleTrack: track });
      else delete (object.content as Partial<Project>).exportSubtitleTrack;
    }
    if (current()) return next;
  }
}
