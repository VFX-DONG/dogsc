import type { Project, Segment } from "./model";
import { segmentLayout } from "./projectSources";
import { animationTransform, curveProgress, exitPreset, holdScale } from "./stickers";

/** Source corners in normalized project coordinates, before stage and camera transforms.
 * localTime is elapsed output time within this instance. Keep in sync with Project::media_quad. */
export function mediaQuad(project: Project, segment: Segment, localTime: number) {
  const r = segmentLayout(project, segment),
    s = segment.mediaStyle ?? {};
  const duration = segment.sourceDuration / segment.playbackRate;
  const enter = Math.max(0, s.enterDuration ?? 0.7),
    exit = Math.max(0, s.exitDuration ?? 0.22);
  const k = Math.min(1, duration / Math.max(1e-9, enter + exit));
  const remaining = Math.max(0, duration - localTime);
  const leaving = exit * k > remaining;
  const animation = s.animation ?? "none";
  const preset = leaving ? exitPreset({ animation, exitAnimation: s.exitAnimation }) : animation;
  const span = (leaving ? exit : enter) * k;
  const progress = curveProgress(
    s.animationCurve ?? "swift",
    span > 0 ? Math.max(0, Math.min(1, (leaving ? remaining : localTime) / span)) : 1,
    s.customCurve,
  );
  const w = project.width,
    h = project.height,
    x = (r.left + r.width / 2) / w,
    y = (r.top + r.height / 2) / h;
  const [entryScale, [ox, oy]] = animationTransform(preset, progress, x, y, r.width / w);
  const scale = Math.max(0.0001, entryScale * holdScale(s, localTime, duration));
  const a = ((segment.placement?.rotation || 0) * Math.PI) / 180;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([u, v]) => {
    const dx = u * r.width * scale * (s.flipX ? -0.5 : 0.5),
      dy = v * r.height * scale * (s.flipY ? -0.5 : 0.5);
    return {
      x: x + ox + (dx * Math.cos(a) - dy * Math.sin(a)) / w,
      y: y + oy + (dx * Math.sin(a) + dy * Math.cos(a)) / h,
    };
  });
}

export function mediaPoint(project:Project,segment:Segment,local:number,x:number,y:number){
  const [o,a,,b]=mediaQuad(project,segment,local);
  return {x:o.x+x*(a.x-o.x)+y*(b.x-o.x),y:o.y+x*(a.y-o.y)+y*(b.y-o.y)};
}
