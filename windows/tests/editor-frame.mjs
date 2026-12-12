// Editor frame: layout descriptor, update checks, cursor library, wallpapers and guide placement.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { radixAdapter } from "./radix-adapter.mjs";

const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * as layout from './src/layout/layoutConfig.ts';",
      "export * as updates from './src/settings/updates.ts';",
      "export * as cursor from './src/cursorStyles.ts';",
      "export * as pointer from './src/pointer.ts';",
      "export { sameWallpaperPath, wallpaperLabel } from './src/WallpaperLibrary.tsx';",
      "export { placeGuideCard, GUIDE_STEPS } from './src/onboarding/FirstUseGuide.tsx';",
      "export { suppressContextMenu } from './src/CaptureFrame.tsx';",
      "export { launchCapture } from './src/useCaptureConfiguration.ts';",
      "export * as format from './src/projectFormat.ts';",
      "export { sliderValue, sliderDecimals } from './src/ui/NumberSlider.tsx';",
      "export { newProject } from './src/model.ts';",
      "export { appendSources } from './src/projectSources.ts';",
      "export { captureTargetLabel } from './src/LiveMonitor.tsx';",
      "export { filterProjects, projectFormatText, relativeTime, displayPath, commonLocations } from './src/ProjectHub.tsx';",
      "export * as library from './src/mediaLibrary.ts';",
      "export { makeMusicClip } from './src/effectFactory.ts';",
      "export * as subs from './src/subtitles.ts';",
      "export * as timing from './src/editor/panels/textTiming.ts';",
      "export * as tracks from './src/trackLayout.ts';",
    ].join("\n"),
    resolveDir: process.cwd(), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", write: false,
  loader: { ".css": "empty", ".json": "json" },
  external: [],
  plugins: [radixAdapter, {
    name: "stubs",
    setup(builder) {
      builder.onResolve({ filter: /^(react|react\/jsx-runtime|lucide-react|@tauri-apps\/.+)$/ }, args => ({ path: args.path, namespace: "stub" }));
      builder.onLoad({ filter: /.*/, namespace: "stub" }, args => ({
        contents: args.path === "react" ? "export const useState=v=>[v,()=>{}],useEffect=()=>{},useMemo=f=>f(),useRef=v=>({current:v}),useCallback=f=>f,useLayoutEffect=()=>{};"
          : args.path === "react/jsx-runtime" ? "export const jsx=(type,props)=>({type,props}),jsxs=jsx,Fragment='f';"
          : args.path === "lucide-react" ? "export const Check=()=>null,ChevronUp=()=>null,ChevronLeft=()=>null,ChevronRight=()=>null,Film=()=>null,FolderOpen=()=>null,LayoutPanelTop=()=>null,Monitor=()=>null,PanelRight=()=>null,Share=()=>null,SlidersHorizontal=()=>null,Sparkles=()=>null,LoaderCircle=()=>null,RefreshCw=()=>null,GripHorizontal=()=>null,RefreshCw2=()=>null,RotateCcw=()=>null,Music=()=>null,ChevronDown=()=>null,Trash2b=()=>null,ArrowLeft=()=>null,Clock3=()=>null,FolderSearch=()=>null,MoreHorizontal=()=>null,Pencil=()=>null,Plus=()=>null,Search=()=>null,Trash2=()=>null,Video=()=>null,X=()=>null,BookmarkPlus=()=>null,LockKeyhole=()=>null,AppWindow=()=>null,Scan=()=>null;"
          : "export const invoke=async()=>[],convertFileSrc=p=>p,listen=async()=>()=>{},getCurrentWindow=()=>({});",
      }));
    },
  }],
});
const m = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`);
let count = 0;
const check = async (name, fn) => { await fn(); count++; console.log(`PASS ${name}`); };

await check("layout descriptor lists six regions and collapses hidden ones", () => {
  const { layout } = m;
  assert.deepEqual(Object.keys(layout.REGION_LABELS), ["menubar", "library", "viewer", "inspector", "timeline", "statusbar"]);
  const grid = layout.layoutGridStyle(layout.DEFAULT_LAYOUT);
  for (const region of Object.keys(layout.REGION_LABELS)) assert.ok(grid.gridTemplateAreas.includes(region), region);
  assert.equal(grid.gridTemplateColumns, "auto minmax(0, 1fr) 6px auto");
  const hidden = layout.layoutGridStyle({ ...layout.DEFAULT_LAYOUT, visible: { library: false, inspector: false, timeline: true, statusbar: true } });
  assert.equal(hidden.gridTemplateColumns, "0px minmax(0, 1fr) 0px 0px");
  // Every row spans the same number of columns.
  assert.ok(layout.LAYOUT_GRID.areas.every(row => row.length === layout.LAYOUT_GRID.areas[0].length));
  assert.equal(layout.LAYOUT_GRID.rows.length, layout.LAYOUT_GRID.areas.length);
});
await check("stored layouts are normalized and clamped", () => {
  const { layout } = m;
  assert.deepEqual(layout.normalizeLayout(null), layout.DEFAULT_LAYOUT);
  const value = layout.normalizeLayout({ visible: { library: false, timeline: "no" }, inspectorWidth: 9999 });
  assert.equal(value.visible.library, false);
  assert.equal(value.visible.timeline, true);
  assert.equal(value.inspectorWidth, layout.INSPECTOR_WIDTH.max);
  assert.equal(layout.clampInspectorWidth(Number.NaN), layout.INSPECTOR_WIDTH.default);
});
await check("versions compare numerically with pre-releases before releases", () => {
  const { compareVersions } = m.updates;
  assert.equal(compareVersions("0.1.10", "0.1.9"), 1);
  assert.equal(compareVersions("v0.2.0", "0.1.99"), 1);
  assert.equal(compareVersions("0.1.10", "0.1.10"), 0);
  assert.equal(compareVersions("0.2.0-beta.1", "0.2.0"), -1);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
});
await check("only published releases with a Windows installer are offered", async () => {
  const { newestWindowsRelease, checkForUpdates } = m.updates;
  const releases = [
    { tag_name: "v0.3.0", html_url: "u3", draft: true, assets: [{ name: "DogSC Windows_0.3.0_x64-setup.exe" }] },
    { tag_name: "v0.2.5", html_url: "u25", prerelease: true, assets: [{ name: "DogSC Windows_0.2.5_x64-setup.exe" }] },
    { tag_name: "v0.2.1", html_url: "u21", assets: [{ name: "DogSC-0.2.1.dmg" }] },
    { tag_name: "windows-v0.2.0", html_url: "u20", name: "Windows 0.2.0", body: " notes ", assets: [{ name: "DogSC Windows_0.2.0_x64-setup.exe", browser_download_url: "d20", size: 1048576 }] },
    { tag_name: "v0.1.12", html_url: "u112", assets: [{ name: "DogSC Windows_0.1.12_x64-setup.exe" }] },
  ];
  const newest = newestWindowsRelease(releases);
  assert.equal(newest.version, "0.2.0");
  assert.equal(newest.notes, "notes");
  assert.deepEqual(newest.installer, { name: "DogSC Windows_0.2.0_x64-setup.exe", url: "d20", size: 1048576 });
  const fetcher = async () => ({ ok: true, status: 200, json: async () => releases });
  assert.equal((await checkForUpdates("0.1.10", fetcher)).status, "available");
  assert.equal((await checkForUpdates("0.2.0", fetcher)).status, "current");
  assert.equal((await checkForUpdates("0.1.10", async () => ({ ok: true, status: 200, json: async () => [] }))).status, "current");
  await assert.rejects(checkForUpdates("0.1.10", async () => ({ ok: false, status: 500 })), /HTTP 500/);
});
await check("automatic checks run at most once a day and can be disabled", () => {
  const { automaticCheckDue, UPDATE_INTERVAL_MS } = m.updates;
  const now = 10 * UPDATE_INTERVAL_MS;
  assert.equal(automaticCheckDue({ automatic: true, lastCheck: now - UPDATE_INTERVAL_MS }, now), true);
  assert.equal(automaticCheckDue({ automatic: true, lastCheck: now - 1000 }, now), false);
  assert.equal(automaticCheckDue({ automatic: false, lastCheck: 0 }, now), false);
});
await check("cursor sprites are valid and shared with the export rasterizer", () => {
  const { CURSOR_STYLES, CURSOR_VIEWBOX, cursorStyleDefinition, DEFAULT_CURSOR_STYLE } = m.cursor;
  const shared = JSON.parse(readFileSync("shared/cursor-styles.json", "utf8"));
  assert.equal(CURSOR_STYLES.length, shared.styles.length);
  assert.equal(new Set(CURSOR_STYLES.map(s => s.id)).size, CURSOR_STYLES.length);
  for (const style of CURSOR_STYLES) {
    const [hx, hy] = style.hotspot;
    assert.ok(hx >= 0 && hy >= 0 && hx <= CURSOR_VIEWBOX && hy <= CURSOR_VIEWBOX, style.id);
    assert.ok(style.shapes.length > 0, style.id);
    for (const shape of style.shapes) {
      for (const color of [shape.fill, shape.stroke]) assert.match(color, /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/);
      if (shape.type === "polygon") assert.ok(shape.points.length >= 3 && shape.points.flat().every(v => v >= 0 && v <= CURSOR_VIEWBOX), style.id);
    }
  }
  assert.ok(readFileSync("crates/dogsc-media/src/cursor.rs", "utf8").includes('include_str!("../../../shared/cursor-styles.json")'));
  assert.equal(cursorStyleDefinition("unknown").id, DEFAULT_CURSOR_STYLE);
});
await check("cursor leans clockwise moving right, clicks last their macOS durations", () => {
  const { PointerTrack, clickDuration, cursorSprite } = m.pointer;
  const events = Array.from({ length: 40 }, (_, i) => ({ time: i / 100, x: 0.1 + i * 0.01, y: 0.5, click: false, hidden: false, asset: null }));
  const style = { visible: true, clickEffect: true, clickStyle: "burst", tilt: 2 };
  const rapid = new PointerTrack(events, "rapid", { mass: 2.8, stiffness: 450, damping: 66 });
  assert.ok(rapid.evaluate(0.3, style).cursor.rotation > 1);
  assert.deepEqual(["ripple", "glow", "pulse", "burst"].map(clickDuration), [0.36, 0.32, 0.38, 0.22]);
  const clicked = new PointerTrack([{ time: 0, x: 0.5, y: 0.5, click: false, hidden: false, asset: null }, { time: 1, x: 0.5, y: 0.5, click: true, hidden: false, asset: "system.ibeam" }], "linear", { mass: 2.8, stiffness: 450, damping: 66 });
  assert.ok(Math.abs(clicked.evaluate(1.11, style).cursor.click - 0.5) < 1e-9);
  assert.equal(clicked.evaluate(1.23, style).cursor.click, null);
  const automatic = { visible: true, style: "automatic" };
  assert.deepEqual([null, "system.ibeam", "system.closed-hand", "system.hidden"].map((a) => cursorSprite(automatic, a)), ["arrow", "ibeam", "pointing-hand", null]);
  assert.equal(cursorSprite({ visible: false, style: "arrow" }, null), null);
});
await check("wallpaper paths compare across canonical Windows forms", () => {
  assert.ok(m.sameWallpaperPath("image:\\\\?\\C:\\Windows\\Web\\Wallpaper\\Theme1\\img2.jpg", "c:\\windows\\web\\wallpaper\\theme1\\IMG2.jpg"));
  assert.ok(m.sameWallpaperPath("C:/Windows/Web/Screen/img100.jpg", "C:\\Windows\\Web\\Screen\\img100.jpg"));
  assert.ok(!m.sameWallpaperPath("image:C:\\a.jpg", "C:\\b.jpg"));
  assert.equal(m.wallpaperLabel({ name: "Theme1 · img13", group: "theme", current: false }), "#13");
});
await check("guide cards sit beside their target and stay on screen", () => {
  const view = { width: 1440, height: 900 }, card = { width: 320, height: 180 };
  const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
  const below = m.placeGuideCard(rect(1000, 60, 80, 30), "below", card, view);
  assert.equal(below.top, 114); assert.ok(below.left + card.width <= view.width - 14);
  const flipped = m.placeGuideCard(rect(600, 820, 200, 60), "below", card, view);
  assert.ok(flipped.top + card.height <= 820 - 24 + 0.001, "falls back above when below does not fit");
  const centred = m.placeGuideCard(null, "below", card, view);
  assert.deepEqual(centred, { left: 560, top: 360 });
  assert.equal(m.GUIDE_STEPS[0].target, null);
  assert.ok(m.GUIDE_STEPS.every(step => step.title && step.body));
});
await check("capture windows block the browser context menu until disposed", () => {
  const listeners = new Map();
  const target = { addEventListener: (type, fn, options) => { assert.equal(options.capture, true); listeners.set(type, fn); }, removeEventListener: type => listeners.delete(type) };
  const dispose = m.suppressContextMenu(target);
  let prevented = false;
  listeners.get("contextmenu")({ preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  dispose();
  assert.equal(listeners.size, 0);
});
await check("launch starts from a whole display; live label names regions and windows honestly", () => {
  const sources = [
    { id: "d1", kind: "display", name: "Display 1", x: -1920, y: 0, width: 1920, height: 1080 },
    { id: "d2", kind: "display", name: "Display 2 (Primary)", x: 0, y: 0, width: 2560, height: 1440 },
    { id: "w1", kind: "window", name: "Editor", x: 100, y: 100, width: 800, height: 600 },
  ];
  const base = { fps: 30, systemAudio: true, microphone: null, camera: null };
  const region = { ...base, sourceId: "d2", sourceKind: "region", region: { x: 0, y: 0, width: 1214, height: 1080 } };
  assert.deepEqual(m.launchCapture(region, sources), { ...region, sourceKind: "display", region: undefined });
  // A region whose monitor id vanished falls back to the display under its centre.
  assert.equal(m.launchCapture({ ...region, sourceId: "gone", region: { x: -900, y: 10, width: 400, height: 300 } }, sources).sourceId, "d1");
  assert.equal(m.launchCapture({ ...base, sourceId: "w-gone", sourceKind: "window" }, sources).sourceId, "d1");
  assert.equal(m.launchCapture({ ...base, sourceId: "w1", sourceKind: "window" }, sources), null);
  assert.equal(m.launchCapture({ ...base, sourceId: "d2", sourceKind: "display" }, sources), null);
  assert.equal(m.launchCapture(region, []), null);
  assert.equal(m.captureTargetLabel(region, sources), "自定义区域 1214 × 1080 · Display 2 (Primary)");
  assert.equal(m.captureTargetLabel({ ...base, sourceId: "w1", sourceKind: "window" }, sources), "Editor");
});
await check("project format drives the plane, migrates old projects and exports at a scale", () => {
  const { format, newProject } = m;
  // New projects: 2K 16:9 at 30 fps, clips filling the frame.
  const fresh = format.applyProjectFormat(newProject("fresh", "f.mp4", 3, 1080, 1920));
  assert.deepEqual([fresh.width, fresh.height, fresh.fps], [2560, 1440, 30]);
  assert.deepEqual([fresh.canvas.padding, fresh.canvas.cornerRadius, fresh.canvas.shadow, fresh.canvas.scale], [0, 0, 0, 1]);
  assert.equal(fresh.canvas.aspectRatio, "custom");
  assert.equal(format.applyProjectFormat(fresh), fresh, "stable once applied");
  // A legacy single-source project keeps its media size in the source list.
  assert.deepEqual([fresh.sources[0].width, fresh.sources[0].height], [1080, 1920]);
  assert.ok(fresh.segments.every(segment => segment.sourceId === fresh.sources[0].id));
  // A pre-format project keeps its old output: 16:9 around a 1920x1080 plane.
  const old = newProject("old", "o.mp4", 3, 1920, 1080);
  old.canvas = { aspectRatio: "16:9", background: "#fff", padding: 48, cornerRadius: 12, shadow: 24, sizeMode: "auto" };
  old.fps = 60;
  const migrated = format.applyProjectFormat(old);
  assert.deepEqual(migrated.canvas.format, { width: 1920, height: 1080, fps: 60 });
  assert.equal(migrated.canvas.padding, 48, "old layout values are kept");
  assert.equal(migrated.canvas.sizeMode, undefined);
  const square = newProject("sq", "s.mp4", 3, 1080, 1920);
  square.canvas = { aspectRatio: "1:1", background: "#fff", padding: 0, cornerRadius: 0, shadow: 0 };
  assert.deepEqual(format.projectFormat(square), { width: 1080, height: 1080, fps: 30 });
  // Changing the format resizes the plane; sizes are even and clamped.
  const next = structuredClone(fresh);
  format.setProjectFormat(next, { width: 1081, height: 99999, fps: 59.94 });
  const applied = format.applyProjectFormat(next);
  assert.deepEqual([applied.width, applied.height, applied.fps], [1082, 8192, 60]);
  assert.equal(format.normalizeFormat({ width: 0, height: 100, fps: 30 }), null);
  // Export follows the format, scaled for drafts.
  assert.deepEqual(format.exportDimensions({ width: 2560, height: 1440, fps: 30 }, 0.5), { width: 1280, height: 720 });
  assert.deepEqual(format.exportDimensions({ width: 1082, height: 1350, fps: 30 }, 0.25), { width: 270, height: 338 });
  assert.deepEqual(format.exportDimensions({ width: 1920, height: 1080, fps: 30 }, 3), { width: 1920, height: 1080 });
  assert.equal(format.formatRatioLabel({ width: 2560, height: 1440 }), "16:9");
  assert.equal(format.matchPreset({ width: 2560, height: 1440, fps: 60 }, format.FORMAT_PRESETS).id, "qhd");
});
await check("custom format presets round-trip through storage", () => {
  const { format } = m;
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  format.saveCustomPresets([{ id: "a", name: " Shorts ", group: "x", width: 1081, height: 1920, fps: 60, custom: true }, format.FORMAT_PRESETS[0]], storage);
  const loaded = format.loadCustomPresets(storage);
  assert.equal(loaded.length, 1);
  assert.deepEqual([loaded[0].name, loaded[0].width, loaded[0].fps, loaded[0].custom], ["Shorts", 1082, 60, true]);
  store.set("dogsc-format-presets", "not json");
  assert.deepEqual(format.loadCustomPresets(storage), []);
});
await check("numeric controls clamp, snap and keep step precision", () => {
  assert.equal(m.sliderValue(0.1 + 0.2, 0, 1, 0.01), 0.3);
  assert.equal(m.sliderValue(250, 0, 240, 1), 240);
  assert.equal(m.sliderValue(-3, 0.01, 10, 0.01), 0.01);
  assert.equal(m.sliderValue(Number.NaN, 0, 1, 0.1), null);
  assert.equal(m.sliderValue(0.37, 0.05, 1, 0.05), 0.35);
  assert.deepEqual([1, 0.1, 0.05, 0.01].map(m.sliderDecimals), [0, 1, 2, 2]);
});
await check("project hub filters by name or folder, newest first, and labels formats", () => {
  const row = (id, name, modifiedAt, extra = {}) => ({ id, name, directory: `D:\Videos\${id}`, temporary: false, lastOpenedAt: 0, modifiedAt, available: true, recent: true, recordings: 0, ...extra });
  const rows = [row("a", "Alpha", 10), row("b", "Beta demo", 30), row("c", "Gamma", 20, { directory: "E:\Demo\c" })];
  assert.deepEqual(m.filterProjects(rows, "").map(r => r.id), ["b", "c", "a"]);
  assert.deepEqual(m.filterProjects(rows, " DEMO ").map(r => r.id), ["b", "c"]);
  assert.equal(m.projectFormatText({ width: 2560, height: 1440, fps: 29.97 }), "2560 × 1440 · 30 fps");
  assert.equal(m.projectFormatText({ width: null, height: null }), "尚无时间线");
  const now = Date.UTC(2026, 9, 11, 12);
  assert.equal(m.relativeTime(now - 30_000, now), "刚刚");
  assert.equal(m.relativeTime(now - 5 * 60_000, now), "5 分钟前");
  assert.equal(m.relativeTime(now - 3 * 3600_000, now), "3 小时前");
  assert.equal(m.relativeTime(now - 2 * 86400_000, now), "2 天前");
  assert.match(m.relativeTime(now - 30 * 86400_000, now), /^2026-09-1\d$/);
  assert.equal(m.relativeTime(0, now), "—");
  assert.equal(m.displayPath(String.raw`\\?\C:\Videos\DogSC`), String.raw`C:\Videos\DogSC`);
  assert.deepEqual(m.commonLocations(String.raw`\\?\C:\Videos\DogSC\ `.trim(), [{ directory: String.raw`C:\Videos\DogSC\a` }, { directory: String.raw`D:\Work\b` }]),
    [String.raw`C:\Videos\DogSC`, String.raw`D:\Work`]);
});
await check("library imports stay off the timeline; folders group without deleting", () => {
  const { library, newProject } = m;
  const take = newProject("clip", "D:/p/media/clip.mp4", 4, 1920, 1080);
  const lib = library.addLibraryVideo(null, take);
  assert.equal(lib.segments.length, 0, "library only");
  assert.equal(lib.sources.length, 1);
  const base = newProject("main", "D:/p/media/a.mp4", 3, 1920, 1080);
  const both = library.addLibraryVideo(base, newProject("b", "D:/p/media/b.mp4", 2, 1280, 720));
  assert.equal(both.segments.length, 1, "existing clips untouched, none added");
  assert.equal(both.sources.length, 2);
  const withAssets = library.addMediaAssets(both, [{ kind: "audio", name: "song", sourcePath: "D:/p/media/song.mp3", duration: 30 }, { kind: "image", name: "logo", sourcePath: "D:/p/media/logo.png" }]);
  const again = library.addMediaAssets(withAssets.project, [{ kind: "audio", name: "song", sourcePath: "d:/P/media/SONG.mp3", duration: 30 }]);
  assert.equal(again.project.mediaAssets.length, 2, "same file is not added twice");
  assert.equal(again.ids[0], withAssets.ids[0]);
  const { project: foldered, folder } = library.createFolder(again.project, " 片头 ");
  assert.equal(folder.name, "片头");
  const moved = library.moveToFolder(foldered, ["take-x", withAssets.ids[0]], folder.id);
  assert.equal(library.folderOf(moved, "x"), folder.id, "takes are keyed without the take- prefix");
  assert.equal(library.folderOf(moved, withAssets.ids[0]), folder.id);
  const removed = library.deleteFolder(moved, folder.id);
  assert.equal(library.folderOf(removed, withAssets.ids[0]), null);
  assert.equal(removed.mediaAssets.length, 2, "deleting a folder keeps its media");
  assert.throws(() => library.moveToFolder(removed, ["a"], "missing"));
});
await check("music clips retain the independent source duration", () => {
  const clip = m.makeMusicClip({ id: "a", name: "song", sourcePath: "s.mp3", duration: 30 }, 2, 10);
  assert.deepEqual([clip.start, clip.duration, clip.sourceStart, clip.sourceDuration, clip.volume], [2, 30, 0, 30, 1]);
});
await check("subtitle position edits share effective values and global changes clear only matching overrides", () => {
  const { subs } = m;
  const p = {subtitleStyle:{x:.5,y:.88},subtitles:[{id:"a",style:{color:"#f00"}},{id:"b",style:{x:.1}}]};
  subs.applySubtitleStyle(p,"a",{x:.67,y:.7,maxWidth:.55});
  const dragged = structuredClone(p);
  assert.equal(subs.subtitleStyle(p,p.subtitles[0]).x,.67);
  assert.equal(subs.subtitleStyle(p,p.subtitles[1]).x,.1);
  subs.applySubtitleStyle(p,undefined,{x:.28});
  assert.deepEqual(p.subtitles[0].style,{color:"#f00",y:.7,maxWidth:.55});
  assert.equal(p.subtitles[1].style,undefined);
  for(const item of p.subtitles) assert.equal(subs.subtitleStyle(p,item).x,.28);
  subs.applySubtitleStyle(p,undefined,{x:.5,y:.12,maxWidth:.8});
  assert.deepEqual(p.subtitles[0].style,{color:"#f00"});
  assert.equal(subs.subtitleStyle(dragged,dragged.subtitles[0]).y,.7);
  const before=structuredClone(p);
  subs.applySubtitleStyle(p,"deleted",{y:.9});
  assert.deepEqual(p,before);
});
await check("maximum subtitle width wraps long words while short captions keep their natural width", () => {
  const { subs } = m;
  const ctx = {measureText: text => ({width:Array.from(text).length*20})};
  const style = {...subs.DEFAULT_SUBTITLE_STYLE, background:false, maxWidth:.1};
  const short = subs.layoutSubtitle(ctx,"Hi",style,1000,1080).box;
  const long = subs.layoutSubtitle(ctx,"abcdefghij",style,1000,1080).box;
  assert.equal(short.width,40);
  assert.equal(long.width,100);
  assert.equal(long.height,short.height*2);
});
await check("subtitles round-trip through SRT and split into constant intervals", () => {
  const { subs } = m;
  const srt = "﻿1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>你好</i>\r\n世界\r\n\r\n2\r\n00:01:02.25 --> 00:01:04,000\r\nSecond\r\n\r\nbad\r\n00:00:05,000 --> 00:00:04,000\r\nignored\r\n";
  const parsed = subs.parseSrt(srt);
  assert.equal(parsed.length, 2);
  assert.deepEqual([parsed[0].start, parsed[0].duration, parsed[0].text], [1.5, 1.5, "你好\n世界"]);
  assert.equal(parsed[1].start, 62.25);
  assert.equal(subs.toSrt(parsed), "1\n00:00:01,500 --> 00:00:03,000\n你好\n世界\n\n2\n00:01:02,250 --> 00:01:04,000\nSecond\n");
  const items = [{ id: "a", start: 1, duration: 3, text: "A", transition: 0 }, { id: "b", start: 2, duration: 4, text: "B", transition: 0 }, { id: "c", start: 7, duration: 1, text: " ", transition: 0 }];
  assert.deepEqual(subs.subtitleIntervals(items, 8).map(i => [i.start, i.end, i.ids.join("")]), [[0, 1, ""], [1, 2, "a"], [2, 4, "ab"], [4, 6, "b"], [6, 8, ""]]);
  assert.deepEqual(subs.activeSubtitles(items, 2.5).map(i => i.id), ["a", "b"]);
  const style = subs.subtitleStyle({ subtitleStyle: { size: 70 } }, { style: { color: "#f00" } });
  assert.deepEqual([style.size, style.color, style.align], [70, "#f00", "center"]);
  const made = subs.makeSubtitle(9, 10);
  assert.deepEqual([made.start, made.duration], [9, 1]);
});
await check("insert at the playhead trims only overlapping tails and preserves later cues", () => {
  const p = m.newProject("test", "x", 30, 640, 360);
  const a = { id: "a", start: 0, duration: 5, text: "A" };
  const b = { id: "b", start: 8, duration: 4, text: "B" };
  p.subtitles = [b, a];
  const cue = m.subs.insertSubtitleAt(p, 3);
  assert.deepEqual([a.duration, cue.start, cue.duration, b.start, b.duration], [3, 3, 5, 8, 4]);
  assert.equal(m.subs.insertSubtitleAt(p, 8), b);
  assert.equal(p.subtitles.length, 3);
  assert.equal(m.subs.insertSubtitleAt(p, 16).duration, 3);
  assert.equal(m.subs.insertSubtitleAt(p, 15.875).duration, 0.125);
  assert.equal(b.duration, 4);
});
await check("text rail compresses gaps, follows cue progress and handles precision edits", () => {
  const { railPosition, parseStamp, timingStep, changeTiming } = m.timing;
  const rows = [{ id: "a", start: 2, duration: 4 }, { id: "b", start: 20, duration: 1 }];
  assert.equal(railPosition(rows, 0).index, -1);
  assert.equal(railPosition(rows, 4).progress, 0.5);
  assert.deepEqual(railPosition(rows, 19), { index: 0, progress: 1, active: false });
  assert.equal(railPosition(rows, 20).progress, 0);
  assert.equal(railPosition(rows, 100).progress, 1);
  assert.equal(railPosition([{ id: "m", start: 2 }], 3).progress, 1);
  assert.equal(parseStamp("1:02.125"), 62.125);
  assert.equal(parseStamp("1:62"), null);
  assert.equal(timingStep(60, true, false), 1 / 60);
  assert.equal(timingStep(60, false, true), 1);
  const p = m.newProject("test", "x", 30, 640, 360);
  p.subtitles = rows;
  changeTiming(p, rows[0], "start", 5);
  assert.deepEqual([rows[0].start, rows[0].duration], [5, 4]);
  changeTiming(p, rows[0], "duration", -1);
  assert.equal(rows[0].duration, 1 / p.fps);
  p.markers = [{ id: "m", sourceTime: 0, number: 1 }];
  p.segments[0].playbackRate = 2;
  changeTiming(p, { id: "m", start: 0 }, "start", 3);
  assert.equal(p.markers[0].outputTime, 3);
  assert.equal(p.markers[0].sourceId, undefined);
});
await check("track order is normalized and reorderable; disabled tracks render empty", () => {
  const { tracks, newProject } = m;
  assert.deepEqual(tracks.DEFAULT_TRACK_ORDER, ["zooms", "subtitles", "overlays", "stickers", "redactions", "music"]);
  assert.deepEqual(tracks.normalizeTrackOrder(["music", "bogus", "music", "zooms"]), ["music", "zooms", "subtitles", "overlays", "stickers", "redactions"]);
  assert.deepEqual(tracks.moveTrack(tracks.DEFAULT_TRACK_ORDER, "music", "zooms").slice(0, 2), ["music", "zooms"]);
  assert.deepEqual(tracks.moveTrack(tracks.DEFAULT_TRACK_ORDER, "zooms", "stickers").slice(0, 4), ["subtitles", "overlays", "stickers", "zooms"]);
  const p = newProject("p", "p.mp4", 4, 320, 180);
  p.stickers = [{ id: "s", start: 0, duration: 1 }];
  p.music = [{ id: "m", start: 0, duration: 1 }];
  p.disabledTracks = ["music", "nonsense"];
  const out = tracks.withoutDisabledTracks(p);
  assert.equal(out.music.length, 0);
  assert.equal(out.stickers.length, 1);
  assert.equal(p.music.length, 1, "the stored project keeps its items");
  assert.equal(tracks.withoutDisabledTracks({ ...p, disabledTracks: [] }).music.length, 1);
});
console.log(`${count} editor frame checks passed.`);
