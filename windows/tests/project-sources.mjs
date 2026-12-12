// Run from windows/: node tests/project-sources.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
const compiled = await build({
  stdin: {
    contents: `export * from './src/projectSources'; export * from './src/model'; export * from './src/scene';
      export {outputPointerSegments, hasAutoZoomActivity} from './src/autoZoom';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  appendSources,
  insertSources,
  moveAppendedSegments,
  removeSource,
  removeTimelineSegment,
  trimTimelineSegment,
  insertFreezeFrame,
  outputPointerSegments,
  hasAutoZoomActivity,
  setFreezeFrameDuration,
  reorderTimelineSegments,
  resolveSource,
  projectSources,
  sourceProject,
  sourcePoint,
  segmentLayout,
  newProject,
  defaults,
  sceneAt,
  createSceneEvaluator,
  totalDuration,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
let count = 0;
function check(name, run) {
  run();
  count++;
  console.log(`PASS ${name}`);
}
const make = (id, width = 1920, height = 1080) => ({
  ...newProject(id, `browser-media:${id}`, 10, width, height),
  id,
});
check("a freeze at a cut holds the first visible frame of the next source", () => {
  const a = make("A");
  a.segments[0].sourceDuration = 5;
  const p = appendSources(a, make("B"));
  const frozen = insertFreezeFrame(p, 5, 2);
  const hit = sceneAt(frozen, 5.5);
  assert.equal(hit.sourceId, sceneAt(p, 5).sourceId);
  near(hit.sourceTime, 0);
  near(sceneAt(frozen, 7.5).sourceTime, 0.5);
  p.segments[1].start = 6;
  assert.throws(() => insertFreezeFrame(p, 5));
});
check("frozen pointer stays at the sample, clicks only belong to the resumed source", () => {
  const p = make("cursor");
  p.pointerEvents = [
    {time: 0, kind: "move", x: 0.1, y: 0.2},
    {time: 5, kind: "leftClick", x: 0.3, y: 0.2},
    {time: 6, kind: "leftClick", x: 0.8, y: 0.2},
  ];
  const frozen = insertFreezeFrame(p, 5);
  for (const time of [5, 5.05, 6.05, 6.99]) {
    const {pointer} = sceneAt(frozen, time);
    near(pointer.x, 0.3);
    assert.equal(pointer.clicking, false);
  }
  assert.equal(hasAutoZoomActivity(frozen, [frozen.segments[1].id]), false);
  assert.deepEqual(outputPointerSegments(frozen).flatMap(s => s.events.filter(e => e.click).map(e => e.time)), [7,8]);
});
check("linked music and moving overlays resume at consumed source time", () => {
  const p = make("linked");
  p.music = [{id:"m",start:2,duration:7,sourceStart:1.5}];
  p.stickers = [{id:"s",start:3,duration:5,mediaSourceId:"linked",mediaRate:2,mediaSourceStart:1}];
  p.clipLinks = ["music","stickers"].map(kind => ({kind,id:p[kind][0].id,clip:p.segments[0].id}));
  const frozen = insertFreezeFrame(p,5);
  near(frozen.music[1].start,7);
  near(frozen.music[1].sourceStart,4.5);
  near(frozen.stickers[1].mediaSourceStart,5);
  near(p.music[0].sourceStart,1.5);
});
check("freeze preview holds the source frame and keeps linked masks continuous", () => {
  const p = make("freeze");
  p.redactions = [{ id: "mask", start: 3, duration: 5 }];
  p.clipLinks = [{ kind: "redactions", id: "mask", clip: p.segments[0].id }];
  const frozen = insertFreezeFrame(p, 5, 2);
  assert.deepEqual(frozen.redactions, [{ id: "mask", start: 3, duration: 7 }]);
  near(sceneAt(frozen, 6.9).sourceTime, 5);
  const resized = setFreezeFrameDuration(frozen, frozen.segments[1].id, 4);
  near(resized.redactions[0].duration, 9);
  near(sceneAt(resized, 8.9).sourceTime, 5);
});
check(
  "legacy promotion preserves browser blob identity and source metadata without mutating the recording",
  () => {
    const take = make("take-a");
    take.workspaceProjectPath = "private/package";
    take.workspaceMain = true;
    take.customMetadata = { device: "A" };
    const before = structuredClone(take),
      promoted = appendSources(null, take);
    assert.equal(promoted.version, 2);
    assert.equal(promoted.sources[0].id, take.id);
    assert.equal(promoted.segments[0].sourceId, take.id);
    assert.deepEqual(promoted.sources[0].customMetadata, { device: "A" });
    assert.equal(promoted.sources[0].workspaceProjectPath, undefined);
    assert.equal(promoted.sources[0].workspaceMain, undefined);
    assert.equal(promoted.sources[0].segments, undefined);
    assert.deepEqual(take, before);
  },
);
check("legacy and explicit source enumeration stay backward compatible", () => {
  const legacy = make("a");
  assert.equal(projectSources(legacy)[0].sourcePath, "browser-media:a");
  assert.equal(resolveSource(legacy, legacy.segments[0]).id, "a");
  const promoted = appendSources(null, legacy);
  assert.equal(projectSources(promoted).length, 1);
  assert.equal(
    resolveSource(promoted, promoted.segments[0]),
    promoted.sources[0],
  );
});
check(
  "appending clips offsets output effects but keeps source clocks and dimensions",
  () => {
    const a = make("a"),
      b = make("b", 960, 1080);
    a.segments[0].sourceStart = 1;
    a.segments[0].sourceDuration = 4;
    a.segments[0].playbackRate = 2;
    b.segments[0].sourceStart = 2;
    b.segments[0].sourceDuration = 2;
    b.segments[0].playbackRate = 0.5;
    b.markers = [{ id: "marker", sourceTime: 3, number: 1 }];
    b.zooms = [
      {
        id: "zoom",
        start: 0.4,
        duration: 1,
        scale: 2,
        x: 0.5,
        y: 0.5,
        transition: 0.1,
        origin: "manual",
      },
    ];
    const next = appendSources(a, b);
    assert.equal(totalDuration(next), 6);
    assert.equal(next.width, 1920);
    assert.equal(next.height, 1080);
    assert.equal(next.segments[1].sourceId, "b");
    assert.equal(next.segments[1].sourceStart, 2);
    assert.equal(next.markers[0].sourceId, "b");
    assert.equal(next.markers[0].sourceTime, 3);
    near(next.zooms[0].start, 2.4);
    assert.notEqual(next.zooms[0].id, "zoom");
    assert.equal(resolveSource(next, next.segments[1]).width, 960);
  },
);
check(
  "reusing a source adds another segment without duplicating a blob identity",
  () => {
    const a = make("a"),
      once = appendSources(null, a),
      twice = appendSources(once, a);
    assert.equal(twice.sources.length, 1);
    assert.equal(twice.segments.length, 2);
    assert.equal(twice.segments[0].sourceId, twice.segments[1].sourceId);
    assert.notEqual(twice.segments[0].id, twice.segments[1].id);
  },
);
check(
  "conflicting source ids with different media are remapped without altering existing segments",
  () => {
    const a = make("a"),
      b = make("a");
    b.sourcePath = "different.mp4";
    const next = appendSources(a, b);
    assert.equal(next.sources.length, 2);
    assert.notEqual(next.sources[0].id, next.sources[1].id);
    assert.equal(next.segments[0].sourceId, "a");
    assert.equal(
      resolveSource(next, next.segments[1]).sourcePath,
      "different.mp4",
    );
  },
);
check("unknown explicit source ids never silently play legacy media", () => {
  const broken = make("a");
  broken.segments[0].sourceId = "missing";
  assert.throws(
    () => resolveSource(broken, broken.segments[0]),
    /Unknown recording source/,
  );
  assert.throws(() => appendSources(null, broken), /Unknown recording source/);
  assert.equal(sceneAt(broken, 0), null);
  assert.equal(createSceneEvaluator(broken)(0), null);
});
check(
  "source project keeps global layout and gain while replacing media-local camera and microphone clocks",
  () => {
    const a = make("a"),
      b = make("b", 960, 1080);
    a.camera = {
      ...defaults.camera,
      enabled: true,
      x: 0.1,
      size: 0.2,
      sourceEndTime: 99,
    };
    a.audio = { ...defaults.audio, systemVolume: 0.3, microphoneVolume: 0.4 };
    b.camera = {
      ...defaults.camera,
      enabled: false,
      sourcePath: "b-camera.mp4",
      startOffset: 0.2,
      sourceStartTime: 0.3,
      timeScale: 0.8,
      activeRanges: [{ start: 2, end: 4 }],
    };
    b.audio = {
      ...defaults.audio,
      systemVolume: 0.9,
      microphonePath: "b-mic.wav",
      microphoneOffset: 0.7,
    };
    b.pointerEvents = [{ time: 2, x: 0, y: 0.5, kind: "move" }];
    const next = appendSources(a, b),
      context = sourceProject(next, next.segments[1]);
    assert.equal(context.width, 1920);
    assert.equal(context.height, 1080);
    assert.equal(context.segments, next.segments);
    assert.equal(context.canvas, next.canvas);
    assert.equal(context.camera.enabled, true);
    assert.equal(context.camera.x, 0.1);
    assert.equal(context.camera.sourcePath, "b-camera.mp4");
    assert.equal(context.camera.sourceEndTime, undefined);
    assert.equal(context.camera.startOffset, 0.2);
    assert.equal(context.camera.timeScale, 0.8);
    assert.equal(context.audio.microphonePath, "b-mic.wav");
    assert.equal(context.audio.microphoneOffset, 0.7);
    assert.equal(context.audio.systemVolume, 0.3);
    assert.equal(context.audio.microphoneVolume, 0.4);
    near(context.pointerEvents[0].x, 0.25);
    near(context.pointerEvents[0].y, 0.5);
    const scene = sceneAt(next, 12.25);
    assert.equal(scene.sourceId, "b");
    assert.equal(scene.sourcePath, "browser-media:b");
    assert.equal(scene.sourceWidth, 960);
    assert.equal(scene.sourceHeight, 1080);
    near(scene.sourceTime, 2.25);
    assert.equal(scene.effects.camera.sourcePath, "b-camera.mp4");
    near(scene.effects.camera.sourceTime, (2.25 - 0.2) * 0.8 + 0.3);
    near(scene.effects.systemGain, 0.3);
    near(scene.effects.microphoneGain, 0.4);
  },
);
check(
  "raw interpolation threshold is applied before letterboxing in regular and prepared scenes",
  () => {
    const a = make("a"),
      b = make("b", 960, 1080);
    b.pointerEvents = [
      { time: 0, x: 0.2, y: 0.5, kind: "move" },
      { time: 0.3, x: 0.24, y: 0.5, kind: "move" },
    ];
    const next = appendSources(a, b),
      regular = sceneAt(next, 10.15),
      prepared = createSceneEvaluator(next)(10.15);
    // Raw distance .04 prevents smoothing. Mapping first would shrink it to .02.
    near(regular.pointer.x, 0.35);
    near(prepared.pointer.x, 0.35);
    assert.deepEqual(prepared, regular);
    near(sourcePoint(next, next.sources[1], 0.2, 0.5).x, 0.35);
  },
);
check(
  "independent source pointer indices never leak old clicks across an edit boundary",
  () => {
    const a = make("a"),
      b = make("b");
    a.pointerEvents = [{ time: 9.99, x: 0.1, y: 0.2, kind: "leftClick" }];
    b.pointerEvents = [{ time: 0, x: 0.8, y: 0.7, kind: "move" }];
    const next = appendSources(a, b),
      evaluate = createSceneEvaluator(next);
    assert.equal(evaluate(9.999).pointer.clicking, true);
    const switched = evaluate(10);
    assert.equal(switched.sourceId, "b");
    assert.equal(switched.pointer.clicking, false);
    // As macOS: the cursor bridges the cut over 0.28 s, then follows b.
    near(switched.pointer.x, 0.1);
    near(evaluate(10.3).pointer.x, 0.8);
    assert.deepEqual(switched, sceneAt(next, 10));
  },
);
check(
  "removing the last legacy source leaves a persistent empty library without deleting media",
  () => {
    const project = make("only");
    project.markers = [{ id: "m", sourceTime: 2, number: 1 }];
    const before = structuredClone(project);
    const removed = removeSource(project, "only");
    assert.equal(removed.libraryEmpty, true);
    assert.deepEqual(removed.sources, []);
    assert.deepEqual(removed.segments, []);
    assert.deepEqual(removed.markers, []);
    assert.equal(removed.sourcePath, "browser-media:only");
    assert.deepEqual(projectSources(removed), []);
    assert.deepEqual(projectSources(JSON.parse(JSON.stringify(removed))), []);
    assert.deepEqual(projectSources(appendSources(null, removed)), []);
    assert.equal(sceneAt(removed, 0), null);
    assert.deepEqual(project, before);
    const added = appendSources(removed, make("new"));
    assert.equal(added.libraryEmpty, undefined);
    assert.deepEqual(
      added.sources.map((source) => source.id),
      ["new"],
    );
    assert.equal(added.segments.length, 1);
    assert.equal(added.segments[0].sourceId, "new");
  },
);
check(
  "empty timeline retains its explicit sources until library removal",
  () => {
    const project = appendSources(make("a"), make("b"));
    project.segments = [];
    assert.equal(projectSources(project).length, 2);
    const removed = removeSource(project, "a");
    assert.equal(removed.libraryEmpty, undefined);
    assert.deepEqual(
      projectSources(removed).map((source) => source.id),
      ["b"],
    );
    assert.deepEqual(removed.segments, []);
  },
);
check(
  "removing a source ripples every effect track across repeated retained takes",
  () => {
    const a = make("a"),
      b = make("b");
    a.markers = [{ id: "a-marker", sourceTime: 3, number: 1 }];
    b.markers = [{ id: "b-marker", sourceTime: 4, number: 2 }];
    const project = appendSources(appendSources(a, b), a);
    const tracks = [
      "zooms",
      "screenMotions",
      "cameraMotions",
      "redactions",
    ];
    for (const kind of tracks) {
      project[kind] = [
        {
          id: kind,
          start: 5,
          duration: 20,
          transition: 4,
          returnDuration: 3,
          customData: { preserved: true },
        },
      ];
    }
    const before = structuredClone(project);
    const removed = removeSource(project, "b");
    assert.equal(totalDuration(removed), 20);
    assert.deepEqual(
      removed.segments.map((segment) => segment.sourceId),
      ["a", "a"],
    );
    assert.deepEqual(
      removed.segments.map((segment) => segment.id),
      [project.segments[0].id, project.segments[2].id],
    );
    assert.ok(removed.markers.every((marker) => marker.sourceId === "a"));
    assert.equal(removed.markers.length, 2);
    assert.equal(removed.sources.length, 1);
    const ids = new Set();
    for (const kind of tracks) {
      assert.deepEqual(
        removed[kind].map(({ start, duration }) => ({ start, duration })),
        [
          { start: 5, duration: 5 },
          { start: 10, duration: 5 },
        ],
      );
      assert.equal(removed[kind][0].id, kind);
      assert.notEqual(removed[kind][1].id, kind);
      for (const effect of removed[kind]) {
        assert.ok(!ids.has(effect.id));
        ids.add(effect.id);
        // The enter is limited to the retained clip, not to half of it.
        assert.equal(effect.transition, 4);
        assert.equal(effect.returnDuration, 3);
        assert.deepEqual(effect.customData, { preserved: true });
      }
    }
    const opposite = removeSource(project, "a");
    assert.equal(totalDuration(opposite), 10);
    assert.deepEqual(
      opposite.segments.map((segment) => segment.sourceId),
      ["b"],
    );
    for (const kind of tracks)
      assert.deepEqual(
        opposite[kind].map(({ start, duration }) => ({ start, duration })),
        [{ start: 0, duration: 10 }],
      );
    assert.deepEqual(project, before);
  },
);
check(
  "source removal uses output durations for trimmed and accelerated clips",
  () => {
    const a = make("a"),
      b = make("b");
    a.segments[0].sourceStart = 3;
    a.segments[0].sourceDuration = 4;
    a.segments[0].playbackRate = 2;
    const project = appendSources(appendSources(a, b), a);
    project.zooms = [
      {
        id: "z",
        start: 1,
        duration: 12,
        transition: 0.2,
        scale: 2,
        x: 0.5,
        y: 0.5,
        origin: "manual",
      },
    ];
    const removed = removeSource(project, "b");
    assert.equal(totalDuration(removed), 4);
    assert.deepEqual(
      removed.zooms.map(({ start, duration }) => ({ start, duration })),
      [
        { start: 1, duration: 1 },
        { start: 2, duration: 1 },
      ],
    );
    assert.ok(
      removed.segments.every(
        (segment) => segment.sourceStart === 3 && segment.playbackRate === 2,
      ),
    );
  },
);
check("unknown source deletion fails without changing the project", () => {
  const project = make("a"),
    before = structuredClone(project);
  assert.throws(
    () => removeSource(project, "missing"),
    /Unknown recording source/,
  );
  assert.deepEqual(project, before);
});
check(
  "deleting the last timeline clip clears effects but keeps legacy media and bookmarks",
  () => {
    const project = make("a");
    project.markers = [{ id: "marker", sourceTime: 3, number: 1 }];
    const tracks = [
      "zooms",
      "screenMotions",
      "cameraMotions",
      "redactions",
    ];
    for (const kind of tracks)
      project[kind] = [{ id: kind, start: 1, duration: 4, transition: 0.2 }];
    const before = structuredClone(project),
      removed = removeTimelineSegment(project, project.segments[0].id);
    assert.deepEqual(removed.segments, []);
    for (const kind of tracks) assert.deepEqual(removed[kind], []);
    assert.deepEqual(removed.markers, project.markers);
    assert.equal(removed.sources, project.sources);
    assert.equal(removed.libraryEmpty, undefined);
    assert.equal(projectSources(removed)[0].id, "a");
    assert.deepEqual(project, before);
  },
);
check(
  "deleting one use preserves other uses and unused library sources while rippling effects",
  () => {
    const a = make("a"),
      b = make("b");
    b.markers = [{ id: "m", sourceTime: 5, number: 1 }];
    const project = appendSources(appendSources(a, b), a);
    const tracks = [
      "zooms",
      "screenMotions",
      "cameraMotions",
      "redactions",
    ];
    for (const kind of tracks)
      project[kind] = [{ id: kind, start: 5, duration: 20, transition: 4 }];
    const removed = removeTimelineSegment(project, project.segments[1].id);
    assert.equal(totalDuration(removed), 20);
    assert.deepEqual(removed.sources, project.sources);
    assert.deepEqual(removed.markers, project.markers);
    assert.deepEqual(
      removed.segments.map((s) => s.sourceId),
      ["a", "a"],
    );
    for (const kind of tracks)
      assert.deepEqual(
        removed[kind].map(({ start, duration }) => ({ start, duration })),
        [
          { start: 5, duration: 5 },
          { start: 10, duration: 5 },
        ],
      );
    const firstRemoved = removeTimelineSegment(project, project.segments[0].id);
    assert.deepEqual(
      firstRemoved.segments.map((s) => s.sourceId),
      ["b", "a"],
    );
    assert.deepEqual(firstRemoved.sources, project.sources);
  },
);
check("unknown timeline deletion fails without changing state", () => {
  const project = make("a"),
    before = structuredClone(project);
  assert.throws(
    () => removeTimelineSegment(project, "missing"),
    /Unknown timeline segment/,
  );
  assert.deepEqual(project, before);
});
check("insert keeps a multi-clip trimmed/speed-adjusted take together without changing source clocks", () => {
  const base=make("base"), incoming=make("incoming",960,1080);
  base.segments=[{id:"old-a",sourceStart:1,sourceDuration:4,playbackRate:2},{id:"old-b",sourceStart:4,sourceDuration:3,playbackRate:1},{id:"old-c",sourceStart:8,sourceDuration:1,playbackRate:1}];
  incoming.segments=[{id:"new-a",sourceStart:1,sourceDuration:2,playbackRate:2},{id:"new-b",sourceStart:4,sourceDuration:2,playbackRate:0.5}];
  incoming.markers=[{id:"bookmark",sourceTime:4.5,number:1}];
  incoming.pointerEvents=[{time:4.5,x:0.2,y:0.7,kind:"leftClick"}];
  incoming.camera={...defaults.camera,sourcePath:"incoming-camera.mp4",startOffset:0.3,timeScale:0.8};
  incoming.audio={...defaults.audio,microphonePath:"incoming-mic.wav",microphoneOffset:0.4};
  const originalBase=structuredClone(base),originalTake=structuredClone(incoming);
  const appended=appendSources(base,incoming),before=structuredClone(appended);
  const result=moveAppendedSegments(appended,base.segments.map(s=>s.id),"old-b");
  near(totalDuration(result),11);
  assert.deepEqual(result.segments.map(s=>s.id),["old-a",appended.segments[3].id,appended.segments[4].id,"old-b","old-c"]);
  assert.deepEqual(result.segments.slice(1,3),appended.segments.slice(3));
  assert.deepEqual(result.sources,appended.sources);assert.deepEqual(result.markers,appended.markers);
  near(sceneAt(result,2.5).sourceTime,2);near(sceneAt(result,4).sourceTime,4.5);
  assert.equal(sceneAt(result,4).sourceId,"incoming");assert.equal(sceneAt(result,7.5).sourceId,"base");
  assert.deepEqual(appended,before);assert.deepEqual(base,originalBase);assert.deepEqual(incoming,originalTake);
});
check("insertion retimes all effects by contiguous blocks without fragmenting multi-clip animations",()=>{
  const base=make("base"),incoming=make("new");
  base.segments=[{id:"a",sourceStart:0,sourceDuration:2,playbackRate:1},{id:"b",sourceStart:2,sourceDuration:2,playbackRate:1},{id:"c",sourceStart:4,sourceDuration:2,playbackRate:1}];
  incoming.segments=[{id:"n1",sourceStart:0,sourceDuration:1,playbackRate:1},{id:"n2",sourceStart:2,sourceDuration:2,playbackRate:1}];
  const tracks=["zooms","screenMotions","cameraMotions","redactions"];
  for(const kind of tracks){
    base[kind]=[
      {id:`${kind}-crossing`,tag:"crossing",start:1,duration:4,transition:0.8,returnDuration:0.3,custom:{kept:true}},
      {id:`${kind}-suffix`,tag:"suffix",start:2.5,duration:3,transition:0.4,returnDuration:0.3},
    ];
    incoming[kind]=[{id:`${kind}-incoming`,tag:"incoming",start:0.5,duration:2,transition:0.4,returnDuration:0.3}];
  }
  const result=insertSources(base,incoming,"b"),ids=new Set();
  for(const kind of tracks){
    const crossing=result[kind].filter(effect=>effect.tag==="crossing");
    assert.deepEqual(crossing.map(({start,duration})=>({start,duration})),[{start:1,duration:1},{start:5,duration:3}]);
    assert.equal(crossing[0].id,`${kind}-crossing`);assert.notEqual(crossing[1].id,crossing[0].id);
    assert.equal(crossing[0].transition,0.8);assert.equal(crossing[1].transition,0.8);
    const suffix=result[kind].filter(effect=>effect.tag==="suffix");assert.equal(suffix.length,1);near(suffix[0].start,5.5);near(suffix[0].duration,3);near(suffix[0].transition,0.4);
    const added=result[kind].filter(effect=>effect.tag==="incoming");assert.equal(added.length,1);near(added[0].start,2.5);near(added[0].duration,2);near(added[0].transition,0.4);
    for(const effect of result[kind]){assert.ok(!ids.has(effect.id));ids.add(effect.id);}
    assert.ok(crossing.every(effect=>effect.custom.kept));
  }
});
check("insertion at start and tail preserves complete animations and append equivalence",()=>{
  const base=make("base"),incoming=make("new");
  base.zooms=[{id:"base-zoom",start:1,duration:6,transition:4,scale:2,x:0.5,y:0.5,origin:"manual"}];
  incoming.zooms=[{id:"incoming-zoom",start:2,duration:5,transition:0.3,scale:2,x:0.5,y:0.5,origin:"manual"}];
  const appended=appendSources(base,incoming),ids=base.segments.map(s=>s.id);
  assert.deepEqual(moveAppendedSegments(appended,ids),appended);
  const inserted=moveAppendedSegments(appended,ids,ids[0]);
  assert.deepEqual(inserted.zooms.find(effect=>effect.id==="base-zoom"),{...base.zooms[0],start:11});
  const incomingId=appended.zooms.find(effect=>effect.id!=="base-zoom").id;
  assert.deepEqual(inserted.zooms.find(effect=>effect.id===incomingId),{...incoming.zooms[0],id:incomingId});
});
check("repeated sources and empty timelines can be inserted without duplicating library identity",()=>{
  const take=make("same"),base=appendSources(null,take);
  const result=insertSources(base,take,base.segments[0].id);
  assert.equal(result.sources.length,1);assert.equal(result.segments.length,2);
  assert.equal(result.segments[1].id,base.segments[0].id);assert.notEqual(result.segments[0].id,result.segments[1].id);
  assert.ok(result.segments.every(segment=>segment.sourceId==="same"));
  const empty=removeTimelineSegment(base,base.segments[0].id),filled=insertSources(empty,take);
  assert.equal(filled.sources.length,1);assert.equal(filled.segments.length,1);
  const nothing=removeSource(take,"same"),newOnly=insertSources(nothing,make("other"));
  assert.equal(newOnly.libraryEmpty,undefined);assert.deepEqual(newOnly.sources.map(s=>s.id),["other"]);
  assert.equal(insertSources(null,take).segments.length,1);
});
check("stale insertion anchors and changed append prefixes fail without mutating results",()=>{
  const base=make("base"),appended=appendSources(base,make("new")),before=structuredClone(appended),ids=base.segments.map(s=>s.id);
  assert.throws(()=>moveAppendedSegments(appended,ids,"missing"),/Insertion segment/);
  assert.throws(()=>moveAppendedSegments(appended,["changed"],ids[0]),/Timeline changed/);
  assert.throws(()=>moveAppendedSegments(appended,[ids[0],ids[0]]),/Timeline changed/);
  assert.throws(()=>moveAppendedSegments(appended,ids,appended.segments[1].id),/Insertion segment/);
  assert.deepEqual(appended,before);
});
check("trim can restore either edge up to the complete source without rewriting source metadata",()=>{
  const base=make("trim"),id=base.segments[0].id,before=structuredClone(base);
  const cut=trimTimelineSegment(base,id,2,6);
  const left=trimTimelineSegment(cut,id,0,6),restored=trimTimelineSegment(left,id,0,10);
  near(totalDuration(cut),4);near(totalDuration(left),6);near(totalDuration(restored),10);
  assert.equal(restored.segments[0].id,id);assert.equal(restored.sourcePath,base.sourcePath);
  assert.deepEqual(base,before);
});
check("trim uses the selected asset duration and accounts for playback rate",()=>{
  const a=make("long"),b={...make("short"),duration:3};b.segments[0].sourceDuration=3;
  const base=appendSources(a,b),id=base.segments[1].id;
  base.segments[1].playbackRate=2;
  const cut=trimTimelineSegment(base,id,1,2),restored=trimTimelineSegment(cut,id,0,3);
  near(totalDuration(cut),10.5);near(totalDuration(restored),11.5);
  assert.throws(()=>trimTimelineSegment(cut,id,0,4));
});
check("extending a middle edit ripples all effects without borrowing its neighbors' effects",()=>{
  const base=make("effects");
  base.segments=[{id:"a",sourceStart:0,sourceDuration:2,playbackRate:1},{id:"b",sourceStart:4,sourceDuration:2,playbackRate:2},{id:"c",sourceStart:8,sourceDuration:2,playbackRate:1}];
  for(const kind of ["zooms","screenMotions","cameraMotions","redactions"])
    base[kind]=[{id:kind+"a",start:.2,duration:1,transition:.1},{id:kind+"b",start:2.2,duration:.5,transition:.1},{id:kind+"c",start:3.2,duration:1,transition:.1}];
  const result=trimTimelineSegment(base,"b",2,8);
  for(const kind of ["zooms","screenMotions","cameraMotions","redactions"]){
    assert.equal(result[kind].length,3);near(result[kind][0].start,.2);near(result[kind][1].start,3.2);near(result[kind][2].start,5.2);
    assert.deepEqual(result[kind].map(x=>x.id),base[kind].map(x=>x.id));
  }
  near(totalDuration(result),7);
});
check("clipped effects stay clipped when video is restored and undo snapshots are untouched",()=>{
  const base=make("effect-cut"),id=base.segments[0].id;
  base.zooms=[{id:"z",start:1,duration:4,transition:.4,scale:2,x:.5,y:.5,origin:"manual"}];
  const before=structuredClone(base),cut=trimTimelineSegment(base,id,3,8),restored=trimTimelineSegment(cut,id,0,10);
  near(cut.zooms[0].start,0);near(cut.zooms[0].duration,2);
  near(restored.zooms[0].start,3);near(restored.zooms[0].duration,2);
  assert.deepEqual(base,before);
});
check("invalid trim endpoints and missing edits cannot mutate the baseline",()=>{
  const base=make("invalid"),before=structuredClone(base),id=base.segments[0].id;
  for(const [start,end] of [[-1,5],[0,11],[5,5],[6,5],[NaN,5],[0,Infinity]])
    assert.throws(()=>trimTimelineSegment(base,id,start,end));
  assert.throws(()=>trimTimelineSegment(base,"missing",0,5));assert.deepEqual(base,before);
});
check("segment fit and original placements use project pixels and preserve legacy centered contain",()=>{
  const project=appendSources(make("canvas",1280,720),make("small",640,480));
  const segment=project.segments[1];
  assert.deepEqual(segmentLayout(project,segment),{left:160,top:0,width:960,height:720});
  segment.placement={mode:"original",scale:1,positionX:.5,positionY:.5};
  assert.deepEqual(segmentLayout(project,segment),{left:320,top:120,width:640,height:480});
  const source=resolveSource(project,segment);
  assert.deepEqual(sourcePoint(project,source,0,0),{x:.125,y:0});
  assert.deepEqual(sourcePoint(project,source,0,0,segment),{x:.25,y:1/6});
  segment.placement={mode:"original",scale:2,positionX:0,positionY:1};
  assert.deepEqual(segmentLayout(project,segment),{left:0,top:-240,width:1280,height:960});
  assert.equal(sourcePoint(project,source,0,0,segment).y,-1/3);
  assert.throws(()=>segmentLayout(project,{...segment,placement:{...segment.placement,scale:0}}));
  assert.throws(()=>segmentLayout(project,{...segment,placement:{...segment.placement,positionX:2}}));
});
check("same source in different segments maps raw pointer and focus to each placement",()=>{
  const second=make("pointer-placement",640,480);second.pointerEvents=[{time:0,x:.25,y:.75,kind:"move"}];
  const project=appendSources(make("canvas-placement",1280,720),second),segment=project.segments[1];
  project.segments=[{...segment,id:"fit",sourceDuration:2},{...segment,id:"original",sourceDuration:2,placement:{mode:"original",scale:2,positionX:0,positionY:1}}];
  project.zooms=[{id:"focus",start:0,duration:4,scale:1.5,x:.5,y:.5,transition:0,origin:"manual",focusEffect:{shape:"radial",target:"pointer",x:.5,y:.5,size:.4,blur:.3,softness:.1,dimming:.2,angle:0}}];
  const sample=createSceneEvaluator(project),fit=sceneAt(project,.5),original=sceneAt(project,2.5);
  near(fit.pointer.x,.3125);near(fit.pointer.y,.75);near(original.pointer.x,.25);near(original.pointer.y,2/3);
  assert.deepEqual(sample(.5),fit);assert.deepEqual(sample(2.5),original);
  near(original.effects.focus.centerX,.25);near(original.effects.focus.centerY,2/3);
  const effective=sourceProject(project,project.segments[1]);near(effective.pointerEvents[0].x,.25);near(effective.pointerEvents[0].y,2/3);
});
check("group reorder remaps every effect track once, retains source markers and placement, and never mutates input",()=>{
  const project=make("group"),sample=project.segments[0];
  project.segments=[
    {...sample,id:"a",sourceDuration:2},
    {...sample,id:"b",sourceStart:2,sourceDuration:4,playbackRate:2,placement:{mode:"original",scale:.75,positionX:.1,positionY:.9}},
    {...sample,id:"c",sourceStart:6,sourceDuration:2},
    {...sample,id:"d",sourceStart:8,sourceDuration:2},
  ];
  project.markers=[{id:"bookmark",sourceTime:3,sourceId:"group",label:"unchanged"}];
  const tracks=["zooms","screenMotions","cameraMotions","redactions"];
  for(const key of tracks)project[key]=[{id:`${key}-whole`,start:2.25,duration:1,transition:.2},{id:`${key}-cross`,start:3.5,duration:1,transition:.8}];
  const original=structuredClone(project),next=reorderTimelineSegments(project,["d","b"],0);
  assert.deepEqual(project,original);assert.deepEqual(next.segments.map(s=>s.id),["b","d","a","c"]);
  assert.deepEqual(next.markers,original.markers);assert.deepEqual(next.segments[0].placement,project.segments[1].placement);
  for(const key of tracks){
    const whole=next[key].find(e=>e.id===`${key}-whole`);near(whole.start,.25);near(whole.duration,1);
    const pieces=next[key].filter(e=>e.id!==`${key}-whole`);assert.equal(pieces.length,2);
    assert.deepEqual(pieces.map(e=>[e.start,e.duration]),[[1.5,.5],[6,.5]]);
    assert.equal(new Set(next[key].map(e=>e.id)).size,3);
    if(key==="zooms"||key==="screenMotions"||key==="cameraMotions")for(const e of pieces)near(e.transition,.5);
  }
});
check("group reorder preserves effects spanning an unchanged contiguous run and is stable for all-selected/no-op",()=>{
  const project=make("runs"),sample=project.segments[0];
  project.segments=["a","b","c","d"].map((id,index)=>({...sample,id,sourceStart:index*2,sourceDuration:2}));
  project.zooms=[{id:"joined",start:2.5,duration:3,transition:1.2,scale:2,x:.5,y:.5}];
  const next=reorderTimelineSegments(project,["c","b"],2);
  assert.deepEqual(next.segments.map(s=>s.id),["a","d","b","c"]);
  assert.equal(next.zooms.length,1);assert.equal(next.zooms[0].id,"joined");near(next.zooms[0].start,4.5);near(next.zooms[0].duration,3);near(next.zooms[0].transition,1.2);
  assert.deepEqual(reorderTimelineSegments(project,["d","b","c","a"],0),project);
  assert.throws(()=>reorderTimelineSegments(project,["missing"],0));
});
check("appending into an empty project adopts the first source as primary media",()=>{
  const empty=make("empty");
  Object.assign(empty,{sourcePath:"",segments:[],markers:[],sources:[],libraryEmpty:true});
  const take=make("take");
  const next=appendSources(empty,take);
  assert.equal(next.sources.length,1);
  assert.equal(next.sourcePath,next.sources[0].sourcePath);
  assert.notEqual(next.sourcePath,"");
  // A project that already has primary media keeps it.
  const again=appendSources(next,make("second"));
  assert.equal(again.sourcePath,next.sourcePath);
});
console.log(`PASS: ${count} multi-source model and evaluation regressions.`);
