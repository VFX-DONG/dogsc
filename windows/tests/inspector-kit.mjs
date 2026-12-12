// Regression checks for the unified Inspector control kit formatting and math.
import assert from "node:assert/strict";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './src/ui/inspector/format.ts';
      export { snapPatternScaleToHorizontalGrid, patternHorizontalColumns } from './src/backgroundPreview.ts';
      export { curveProgress } from './src/stickers.ts';
      export { transitionEase } from './src/videoTransitions.ts';
      export { evaluateLyricStream, DEFAULT_SUBTITLE_STYLE } from './src/subtitles.ts';
      export { buildChapters, formatChapterDirectory } from './src/chapterBar.ts';
      export { insertFreezeFrame, setFreezeFrameDuration } from './src/projectSources.ts';
      export { resolveKeystrokes, filteredKeystrokes } from './src/keystrokeHud.ts';
      export { makeTitleCard, makeCallout, visualOverlaySpans, TITLE_CARD_PRESETS } from './src/visualOverlays.ts';
      export { CHAPTER_BAR_PRESETS } from './src/chapterBar.ts';
      export { PLAYHEAD_STICKERS } from './src/playheadStickers.ts';
      export {
        BUILTIN_PACKS,
        DOODLE_STICKERS,
        drawDoodleSticker,
        createPackSticker,
        applyStylePack,
        generateChapterCardsFromBookmarks,
        resolveTitleCardContent,
        parseSubtitleHighlight,
        stripSubtitleHighlight,
        toggleSubtitleHighlightRange,
        registerCustomPack,
        removeCustomPack,
        getStylePack,
        exampleCustomPackJson,
        parseCustomPackSpec,
      } from './src/packaging/index.ts';
      export { toSrt } from './src/subtitles.ts';
      export { newProject } from './src/model.ts';
    `,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const kit = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

let count = 0;
const check = (name, fn) => {
  fn();
  count++;
  console.log(`PASS ${name}`);
};

check("formatNumeric eliminates IEEE-754 long tails while keeping intentional fine precision", () => {
  assert.equal(kit.formatNumeric(2.8402519999, { format: "seconds", step: 0.01 }), "2.84");
  assert.equal(kit.formatNumeric(0.512, { format: "float", min: 0, max: 1, step: 0.01 }), "0.512");
  assert.equal(kit.formatNumeric(0.5, { format: "float", min: 0, max: 1, step: 0.01 }), "0.5");
  assert.equal(kit.formatNumeric(0.30000000000000004, { format: "percent", displayScale: 100 }), "30");
  assert.equal(kit.formatNumeric(0.505, { format: "percent", displayScale: 100, decimals: 1 }), "50.5");
  assert.equal(kit.formatNumeric(1919.6, { format: "int" }), "1920");
  assert.equal(kit.formatNumeric(-0, { format: "deg" }), "0");
});

check("resolveStepLadder derives fine / normal / coarse steps per format", () => {
  assert.deepEqual(kit.resolveStepLadder({ format: "float", min: 0, max: 1, step: 0.01 }), {
    fine: 0.001,
    normal: 0.01,
    coarse: 0.1,
  });
  assert.deepEqual(kit.resolveStepLadder({ format: "percent", displayScale: 100 }), {
    fine: 0.001,
    normal: 0.01,
    coarse: 0.1,
  });
  assert.deepEqual(kit.resolveStepLadder({ format: "deg" }), {
    fine: 0.1,
    normal: 1,
    coarse: 15,
  });
  assert.deepEqual(kit.resolveStepLadder({ format: "px" }), {
    fine: 0.1,
    normal: 1,
    coarse: 10,
  });
  assert.deepEqual(kit.resolveStepLadder({ format: "int", step: 2 }), {
    fine: 2,
    normal: 2,
    coarse: 16,
  });
});

check("normalizeNumeric snaps cleanly across fine, normal and coarse tiers", () => {
  assert.equal(kit.normalizeNumeric(0.5124, { format: "float", min: 0, max: 1, step: 0.01 }, "fine"), 0.512);
  assert.equal(kit.normalizeNumeric(0.5124, { format: "float", min: 0, max: 1, step: 0.01 }, "normal"), 0.51);
  assert.equal(kit.normalizeNumeric(0.54, { format: "float", min: 0, max: 1, step: 0.01 }, "coarse"), 0.5);
  assert.equal(kit.normalizeNumeric(22, { format: "deg", min: -180, max: 180 }, "coarse"), 15);
  assert.equal(kit.normalizeNumeric(23, { format: "deg", min: -180, max: 180 }, "coarse"), 30);
});

check("parseNumeric handles commas, units, displayScale and range clamping", () => {
  assert.equal(kit.parseNumeric("75%", { format: "percent", displayScale: 100, min: 0, max: 1 }), 0.75);
  assert.equal(kit.parseNumeric("12,5s", { format: "seconds", min: 0, max: 60 }), 12.5);
  assert.equal(kit.parseNumeric("240px", { format: "px", min: 0, max: 100 }), 100);
  assert.equal(kit.parseNumeric("45°", { format: "deg", min: -180, max: 180 }), 45);
  assert.equal(kit.parseNumeric("19.7", { format: "int", min: 1, max: 120 }), 20);
  assert.equal(kit.parseNumeric("abc", { format: "float" }), null);
});

check("normalizeNumeric snaps to step and clamps cleanly", () => {
  assert.equal(kit.normalizeNumeric(1.48, { format: "float", min: 1, max: 3, step: 0.05 }), 1.5);
  assert.equal(kit.normalizeNumeric(99, { format: "float", min: 1, max: 3, step: 0.05 }), 3);
  assert.equal(kit.normalizeNumeric(-5, { format: "int", min: 0, max: 100 }), 0);
  assert.equal(kit.normalizeNumeric(NaN, { format: "float" }), null);
});

check("isModifiedValue tolerates tiny float epsilon and flags genuine deltas", () => {
  assert.equal(kit.isModifiedValue(1.5, 1.5), false);
  assert.equal(kit.isModifiedValue(1.5 + 1e-10, 1.5), false);
  assert.equal(kit.isModifiedValue(1.55, 1.5), true);
  assert.equal(kit.isModifiedValue(1.5, undefined), false);
});

check("snapPatternScaleToHorizontalGrid aligns canvas width to whole horizontal tiles", () => {
  const snapped = kit.snapPatternScaleToHorizontalGrid(1.13, "pattern:obsidianGrid", 1920, 1080);
  const cols = kit.patternHorizontalColumns(snapped, "pattern:obsidianGrid", 1920, 1080);
  assert.ok(cols !== null && Math.abs(cols - Math.round(cols)) < 1e-2, `expected integer columns, got ${cols}`);
  assert.equal(kit.snapPatternScaleToHorizontalGrid(1.5, "dynamic:auroraFluid", 1920, 1080), 1.5);
});

check("custom bezier curve works consistently across sticker and transition evaluators", () => {
  const custom = { x1: 0.2, y1: 0.8, x2: 0.2, y2: 1.0 };
  const sMid = kit.curveProgress("custom", 0.5, custom);
  const tMid = kit.transitionEase(0.5, "custom", custom);
  assert.ok(sMid > 0.7 && sMid < 0.99, `expected fast ease-out at 0.5, got ${sMid}`);
  assert.equal(sMid, tMid);
  assert.equal(kit.curveProgress("custom", 0, custom), 0);
  assert.equal(kit.transitionEase(1, "custom", custom), 1);
});

check("lyric stream subtitle mode interpolates smoothly across consecutive lines", () => {
  const subs = [
    { id: "a", start: 1.0, duration: 2.0, text: "第一句", transition: 0 },
    { id: "b", start: 3.0, duration: 2.0, text: "第二句", transition: 0 },
    { id: "c", start: 5.0, duration: 2.0, text: "第三句", transition: 0 },
  ];
  const style = { ...kit.DEFAULT_SUBTITLE_STYLE, mode: "lyric", lyricScrollDuration: 0.4, lyricCurve: "swift" };
  assert.equal(kit.evaluateLyricStream(subs, style, 0.2, 1920, 1080), null);
  const first = kit.evaluateLyricStream(subs, style, 1.5, 1920, 1080);
  assert.equal(first.activeIndex, 0);
  assert.equal(first.scrollIndex, 0);
  const mid = kit.evaluateLyricStream(subs, style, 3.2, 1920, 1080);
  assert.equal(mid.activeIndex, 1);
  assert.ok(mid.scrollIndex > 0 && mid.scrollIndex < 1, `expected smooth scroll between 0 and 1, got ${mid.scrollIndex}`);
  const settled = kit.evaluateLyricStream(subs, style, 3.6, 1920, 1080);
  assert.equal(settled.scrollIndex, 1);
  assert.equal(kit.evaluateLyricStream(subs, style, 8.0, 1920, 1080), null);
});

check("chapter bar derives chapters from markers and formats Bilibili/YouTube directory", () => {
  const p = kit.newProject("demo", "a.mp4", 65, 1920, 1080);
  p.markers = [
    { id: "m1", sourceTime: 10, number: 1, name: "界面演示" },
    { id: "m2", sourceTime: 40, number: 2, name: "导出对比" },
  ];
  const chapters = kit.buildChapters(p);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].start, 0);
  assert.equal(chapters[1].title, "界面演示");
  const dir = kit.formatChapterDirectory(p);
  assert.ok(dir.includes("00:00"));
  assert.ok(dir.includes("00:10 界面演示"));
  assert.ok(dir.includes("00:40 导出对比"));
});

check("insertFreezeFrame splits clip, inserts muted freeze segment, and ripples later effects", () => {
  const p = kit.newProject("freeze", "a.mp4", 10, 1920, 1080);
  p.zooms = [{ id: "z1", start: 6, duration: 2, scale: 2, x: 0.5, y: 0.5, transition: 0.5, exitDuration: 0.5, origin: "manual" }];
  const next = kit.insertFreezeFrame(p, 4, 2.5);
  assert.equal(next.segments.length, 3);
  assert.equal(next.segments[1].freeze, true);
  assert.equal(next.segments[1].sourceStart, 4);
  assert.equal(next.segments[1].sourceDuration, 2.5);
  assert.equal(next.zooms[0].start, 8.5);
});

check("keystroke HUD reads recorded keys and clicks, filters and follows clip edits", () => {
  const p = kit.newProject("keys", "a.mp4", 10, 1920, 1080);
  p.pointerEvents = [
    { time: 1.0, x: 0.3, y: 0.4, kind: "leftClick" },
    { time: 2.0, x: 0.3, y: 0.4, kind: "key", label: "A", shortcut: false },
    { time: 3.0, x: 0.3, y: 0.4, kind: "key", label: "Ctrl + S", shortcut: true },
    { time: 4.5, x: 0.3, y: 0.4, kind: "key", label: "Shift + A", shortcut: true },
  ];
  const all = kit.resolveKeystrokes(p);
  assert.equal(all.length, 4);
  assert.equal(kit.filteredKeystrokes(all, "shortcuts-only").length, 2);
  assert.equal(kit.filteredKeystrokes(all, "shortcuts-and-mouse").length, 3);
  p.segments = [
    {id:"a", sourceStart:1, sourceDuration:2, playbackRate:2},
    {id:"still", sourceStart:3, sourceDuration:1, playbackRate:1, freeze:true},
    {id:"b", sourceStart:3, sourceDuration:2, playbackRate:1, start:5},
  ];
  assert.deepEqual(kit.resolveKeystrokes(p).map(item=>[item.time,item.label]),
    [[0,"Left Mouse"],[0.5,"A"],[5,"Ctrl + S"],[6.5,"Shift + A"]]);
  p.sources=[{id:"another",pointerEvents:[{time:0,kind:"rightClick",modifiers:["Ctrl"]}]}];
  p.segments=[{id:"other",sourceId:"another",sourceStart:0,sourceDuration:1,playbackRate:1}];
  assert.deepEqual(kit.resolveKeystrokes(p).map(item=>item.label),["Ctrl + Right Mouse"]);
});

check("visual overlays generate smooth spans for title cards and screen-attached callouts", () => {
  const p = kit.newProject("ov", "a.mp4", 10, 1920, 1080);
  p.overlays = [kit.makeTitleCard(1, 10, "center"), kit.makeCallout(4, 10, "arrow", 1)];
  const spans = kit.visualOverlaySpans(p, 10);
  assert.ok(spans.length > 4, "enter/exit transitions produce smooth sampled spans");
  assert.ok(spans.every((s) => s.end > s.start && s.sampleTime >= s.start && s.sampleTime <= s.end));
});

check("freeze frame splits linked effects crossing the cut and ripples when duration changes", () => {
  const p = kit.newProject("freeze-link", "a.mp4", 10, 1920, 1080);
  const segId = p.segments[0].id;
  p.zooms = [
    { id: "z-span", start: 2, duration: 5, scale: 2, x: 0.5, y: 0.5, transition: 0.5, exitDuration: 0.5, origin: "manual" },
    { id: "z-after", start: 8, duration: 1.5, scale: 1.8, x: 0.5, y: 0.5, transition: 0.3, exitDuration: 0.3, origin: "manual" },
  ];
  p.clipLinks = [
    { kind: "zooms", id: "z-span", clip: segId },
    { kind: "zooms", id: "z-after", clip: segId },
  ];
  const frozen = kit.insertFreezeFrame(p, 4, 2.0);
  assert.equal(frozen.segments.length, 3);
  const rightSegId = frozen.segments[2].id;
  assert.equal(frozen.zooms.length, 3, "spanning linked zoom split into left and right pieces");
  const leftSpan = frozen.zooms.find((z) => z.id === "z-span");
  assert.equal(leftSpan.duration, 2);
  const rightSpan = frozen.zooms.find((z) => z.id !== "z-span" && z.id !== "z-after");
  assert.equal(rightSpan.start, 6);
  assert.equal(rightSpan.duration, 3);
  assert.ok(frozen.clipLinks.some((l) => l.id === rightSpan.id && l.clip === rightSegId), "split right zoom links to right clip");
  assert.ok(frozen.clipLinks.some((l) => l.id === "z-after" && l.clip === rightSegId), "after zoom rebinds to right clip");
  const resized = kit.setFreezeFrameDuration(frozen, frozen.segments[1].id, 3.5);
  assert.equal(resized.segments[1].sourceDuration, 3.5);
  assert.equal(resized.zooms.find((z) => z.id === "z-after").start, 11.5);
  assert.ok(kit.CHAPTER_BAR_PRESETS.length >= 7 && kit.TITLE_CARD_PRESETS.length >= 9 && kit.PLAYHEAD_STICKERS.length >= 6);
});

check("unified packaging engine: 6 flagship packs, *highlight* syntax, bookmark binding, and custom L2 extension", () => {
  assert.equal(kit.BUILTIN_PACKS.length, 6);
  const parsed = kit.parseSubtitleHighlight("记住这个技巧，*效率翻倍* 吧");
  assert.equal(parsed.hasHighlight, true);
  assert.equal(parsed.plain, "记住这个技巧，效率翻倍 吧");
  assert.equal(kit.stripSubtitleHighlight("点这里 *瞬间拉满*"), "点这里 瞬间拉满");
  const toggled = kit.toggleSubtitleHighlightRange("开启硬件加速", 2, 6);
  assert.equal(toggled.text, "开启*硬件加速*");
  const srt = kit.toSrt([{ id: "s1", start: 0, duration: 2, text: "先打开 *硬件加速*", transition: 0 }]);
  assert.ok(srt.includes("先打开 硬件加速") && !srt.includes("*"));

  const p = kit.newProject("pack-test", "demo.mp4", 12, 1920, 1080);
  p.markers = [
    { id: "m1", number: 1, sourceTime: 0.5, name: "准备素材" },
    { id: "m2", number: 2, sourceTime: 5.0, name: "核心参数" },
  ];
  const gen = kit.generateChapterCardsFromBookmarks(p, "marker");
  assert.equal(gen.created.length, 2);
  assert.equal(gen.created[0].markerId, "m1");
  // Updating bookmark name dynamically reflects on bound chapter card!
  p.markers[1].name = "导出加速";
  assert.equal(kit.resolveTitleCardContent(p, gen.created[1]).title, "导出加速");

  // Direct-apply full pack switch (Mode A) swaps skin across all subsystems without losing bindings/text
  kit.applyStylePack(p, "acid");
  assert.equal(p.activePackId, "acid");
  assert.equal(p.subtitleStyle.packId, "acid");
  assert.equal(p.chapterBar.packId, "acid");
  assert.equal(p.keystrokeHud.packId, "acid");
  assert.equal(p.overlays[1].packId, "acid");
  assert.equal(p.overlays[1].markerId, "m2");

  // L2 Custom JSON extension round-trip + safe fallback after removal
  const spec = kit.parseCustomPackSpec(kit.exampleCustomPackJson());
  const custom = kit.registerCustomPack(spec);
  assert.equal(kit.getStylePack(custom.id).name, spec.name);
  kit.removeCustomPack(custom.id);
  assert.equal(kit.getStylePack(custom.id).id, "marker");

  // Exercise all 6 renderers across all 4 built-in packs with a mock canvas context (zero NaN/throws)
  const calls = [];
  const ctx = new Proxy(
    { measureText: (s) => ({ width: String(s).length * 24 }), createLinearGradient: () => ({ addColorStop() {} }) },
    { get(o, k) { return o[k] ?? ((...args) => { calls.push([k, ...args]); }); } },
  );
  const demoChapters = [{ index: 0, start: 0, end: 5, title: "导入" }, { index: 1, start: 5, end: 10, title: "导出" }];
  for (const pack of kit.BUILTIN_PACKS) {
    calls.length = 0;
    pack.renderTitle({ ctx, width: 1920, height: 1080, unit: 1, progress: 1, enter: 0.7, exiting: false, variant: "corner", isChapter: true, badge: "02", title: "测试标题", subtitle: "SUB" });
    pack.renderChapterBar({ ctx, width: 1920, height: 1080, unit: 1, position: "bottom", time: 4.5, totalDuration: 10, chapters: demoChapters, opacity: 1, fontSize: 22 });
    pack.layoutSubtitle({ ctx, text: "记住 *重点词*", width: 1920, height: 1080, unit: 1, x: 0.5, y: 0.88, maxWidth: 0.8, size: 54, weight: 800, align: "center", lineHeight: 1.25 }).draw();
    pack.renderCallout({ ctx, width: 1920, height: 1080, unit: 1, progress: 1, enter: 0.8, mode: "pointer", text: "看这里", badgeNumber: 1, bx: 500, by: 300, tx: 900, ty: 400 });
    pack.renderKeystroke({ ctx, width: 1920, height: 1080, unit: 1, position: "bottom-left", scale: 1, opacity: 1, showMouse: true, items: [{ label: "Ctrl + S", kind: "shortcut", alpha: 1, age: 0.3 }] });
    assert.ok(calls.flat().every((v) => typeof v !== "number" || Number.isFinite(v)), `finite coords for ${pack.id}`);
  }
  assert.equal(kit.DOODLE_STICKERS.length, 12);
  for (const st of kit.DOODLE_STICKERS) {
    calls.length = 0;
    kit.drawDoodleSticker(ctx, st.id, 400, 300, 180, { color: st.defaultColor, phase: 0.4 });
    assert.ok(calls.flat().every((v) => typeof v !== "number" || Number.isFinite(v)), `finite sticker ${st.id}`);
  }
  const stObj = kit.createPackSticker(p, 1.5, "thumbsUp");
  assert.equal(stObj.packMode, "sticker");
  assert.equal(stObj.doodleStickerId, "thumbsUp");
});

console.log(`${count} inspector kit checks passed.`);
