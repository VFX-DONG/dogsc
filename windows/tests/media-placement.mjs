import assert from "node:assert/strict";
import { build } from "esbuild";
const { outputFiles } = await build({
  stdin: {
    contents: `export * from "./src/model";export {trimTimelineSegment,insertFreezeFrame} from "./src/projectSources";export * from "./src/mediaPlacement";export * from "./src/timelineObjects";export * from "./src/unusedMaterials";`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const m = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
const p = m.newProject("Demo", "video.mp4", 12, 1920, 1080);
const first = p.segments[0];
first.sourceStart = 1;
first.sourceDuration = 8;
first.playbackRate = 2;
first.crop = { x: 0.2, y: 0, width: 0.8, height: 1 };
first.mediaStyle = { opacity: 0.5, flipX: true, holdMotion: "push", motionAmount: 0.2 };
first.mediaVolume = 0.35;
// Keep exactly one frame before a hold, even when the source runs at 2x.
const sampled = m.insertFreezeFrame(p, 1 / p.fps, 0.5);
assert.equal(sampled.segments.length, 3);
assert.equal(sampled.segments[1].sourceStart, 1 + 2 / p.fps);
const linked = structuredClone(p);
linked.segments.push({ ...first, id: "tail" });
linked.segments[0].transition = {
  kind: "dissolve",
  duration: 0.3,
  nextId: "tail",
  direction: "left",
  easing: "linear",
};
linked.redactions = [{ id: "mask", start: 0.1, duration: 2 }];
linked.clipLinks = [{ kind: "redactions", id: "mask", clip: first.id }];
const moved = structuredClone(linked);
m.transferMedia(moved, { kind: "main", id: first.id }, false, false);
assert.deepEqual(m.mediaImpact(linked, moved), { moved: 0, transitions: 1, links: 1, masks: 1 });
assert.deepEqual(moved.orphanedLinks, [{ kind: "redactions", id: "mask" }]);
assert.deepEqual(moved.redactions, linked.redactions);
const overlay = m.transferMedia(p, { kind: "main", id: first.id }, false, false);
assert.equal(p.segments.length, 0);
assert.equal(p.stickers[0].duration, 4);
assert.equal(p.stickers[0].mediaMuted, false);
assert.equal(p.stickers[0].mediaVolume, 0.35);
assert.deepEqual(m.unusedMaterialIds(p, []), []);
const back = m.transferMedia(p, overlay, true, false);
assert.equal(p.stickers.length, 1);
assert.equal(p.segments[0].sourceStart, 1);
assert.equal(p.segments[0].mediaMuted, true);
for (const [key, value] of Object.entries(first.mediaStyle))
  assert.equal(p.segments[0].mediaStyle[key], value);
assert.equal(p.segments[0].playbackRate, 2);
assert.deepEqual(p.segments[0].crop, first.crop);
p.mediaAssets = [
  { id: "image", name: "Image", kind: "image", sourcePath: "still.png", width: 640, height: 360 },
];
m.replaceMedia(p, back, "image");
assert.equal(p.segments[0].freeze, true);
assert.equal(p.segments[0].sourceDuration, 4);
const still = structuredClone(p);
still.segments[0].start = 2;
still.segments[0].sourceStart = 0;
const extended = m.trimTimelineSegment(still, back.id, -1, 4, true);
assert.equal(extended.segments[0].sourceStart, 0);
assert.equal(extended.segments[0].sourceDuration, 5);
assert.equal(extended.segments[0].start, 1);
const shortened = m.trimTimelineSegment(extended, back.id, 2, 5, true);
assert.equal(shortened.segments[0].sourceStart, 0);
assert.equal(shortened.segments[0].sourceDuration, 3);
assert.equal(shortened.segments[0].start, 3);
const picture = m.transferMedia(p, back, false, false);
assert.equal(p.stickers[1].sourcePath, "still.png");
m.transferMedia(p, picture, false, false);
assert.equal(p.segments[0].freeze, true);
const nested = m.nestCurrentTimeline(p, "Demo sequence");
const copy = m.transferMedia(nested, { kind: "main", id: nested.segments[0].id }, true, false);
const original = nested.segments[0].sourceId;
assert.deepEqual(m.timelineUpdateImpact(nested, original), { direct: 2, indirect: 0, timelines: 1 });
m.independentMedia(nested, copy);
assert.notEqual(nested.stickers[0].mediaSourceId, nested.segments[0].sourceId);
assert.equal(nested.timelineLibrary.objects.length, 2);
assert.deepEqual(m.timelineUpdateImpact(nested, original), { direct: 1, indirect: 0, timelines: 1 });
const wrapped = m.nestCurrentTimeline(nested, "Parent");
const opened = m.openTimelineObject(wrapped, original);
assert.deepEqual(m.timelineUpdateImpact(opened, original), { direct: 1, indirect: 1, timelines: 2 });
console.log("Media placement, replacement, timing, dependencies and independent copies passed");
