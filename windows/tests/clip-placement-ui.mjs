// Run from windows/: node tests/clip-placement-ui.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
import { radixAdapter } from "./radix-adapter.mjs";
let active;
const listeners = new Map();
globalThis.window = {
  innerWidth: 1000,
  innerHeight: 700,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.document = {
  body: {},
  activeElement: { focus() {} },
  addEventListener(name, fn) {
    listeners.set(name, fn);
  },
  removeEventListener(name, fn) {
    if (listeners.get(name) === fn) listeners.delete(name);
  },
};
const jsx = (type, props) => ({ type, props: props || {} });
globalThis.__placementHooks = {
  jsx,
  jsxs: jsx,
  Fragment: "fragment",
  createPortal: (node) => node,
  useState(initial) {
    const host = active,
      index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      host.slots[index],
      (next) => {
        host.slots[index] = next;
      },
    ];
  },
  useRef(initial) {
    const host = active,
      index = host.cursor++;
    return (host.slots[index] ??= { current: initial });
  },
  useEffect(fn) {
    active.effects.push(fn);
  },
};
const icons = [
  "AlertTriangle",
  "ChevronRight",
  "ChevronUp",
  "ClipboardPaste",
  "Info",
  "Link2",
  "Pipette",
  "Play",
  "RotateCcw",
  "Unlink2",
  "Film",
  "BookmarkPlus",
  "Trash2",
  "Copy",
  "AudioLines",
  "ChevronDown",
  "X",
  "LoaderCircle",
  "RefreshCw",
  "Image",
  "Layers",
  "Monitor",
  "Move",
  "PanelTop",
  "Scan",
  "Check",
  "Maximize",
  "Expand",
];
const compiled = await build({
  stdin: {
    contents: `export {default as CanvasInspector,inspectorClipPlacement,updateSelectedClipPlacement} from './src/CanvasInspector';export {default as ClipContextMenu,clipContextPosition} from './src/ClipContextMenu';export {newProject} from './src/model';`,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  loader: { ".css": "empty" },
  plugins: [
    radixAdapter,
    {
      name: "placement-adapters",
      setup(builder) {
        builder.onResolve(
          {
            filter:
              /^(react|react\/jsx-runtime|react-dom|lucide-react|@tauri-apps\/.+|\.\/EffectInspector)$/,
          },
          (args) => ({ path: args.path, namespace: "adapter" }),
        );
        builder.onLoad({ filter: /.*/, namespace: "adapter" }, (args) => ({
          contents:
            args.path === "react"
              ? "export const {useState,useRef,useEffect}=globalThis.__placementHooks; export const useMemo=fn=>fn(); export const useLayoutEffect=()=>{}; export const useId=()=> 'test-id';"
              : args.path === "react/jsx-runtime"
                ? "export const {jsx,jsxs,Fragment}=globalThis.__placementHooks;"
                : args.path === "react-dom"
                  ? "export const {createPortal}=globalThis.__placementHooks;"
                  : args.path === "lucide-react"
                    ? icons
                        .map((name) => `export const ${name}=()=>null;`)
                        .join("\n")
                    : args.path === "./EffectInspector"
                      ? "export const Slider=props=>globalThis.__placementHooks.jsx('slider',props);"
                      : "export const invoke=async()=>[];export const open=async()=>null;export const convertFileSrc=path=>path;",
        }));
      },
    },
  ],
});
const api = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  if (typeof node.type === "function") return nodes(node.type(node.props));
  return [node, ...nodes(node.props.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return typeof node.type === "function"
    ? text(node.type(node.props))
    : text(node.props.children);
}
function project() {
  const value = api.newProject("project", "source.mp4", 10, 1920, 1080);
  value.segments = [
    { id: "a", sourceStart: 0, sourceDuration: 3, playbackRate: 1 },
    {
      id: "b",
      sourceStart: 3,
      sourceDuration: 3,
      playbackRate: 1,
      placement: { mode: "original", scale: 2, positionX: 0.2, positionY: 0.3 },
    },
    { id: "c", sourceStart: 6, sourceDuration: 4, playbackRate: 1 },
  ];
  value.canvas.positionX = 0.1;
  value.canvas.positionY = 0.9;
  value.canvas.scale = 0.7;
  return value;
}
function mount(props = {}) {
  const host = {
    cursor: 0,
    slots: [],
    effects: [],
    value: project(),
    edits: 0,
  };
  host.props = {
    project: host.value,
    selectedSegmentId: "b",
    selectedSegmentIds: ["a", "b"],
    edit: (fn) => {
      host.edits++;
      fn(host.value);
    },
    onPanel() {},
    onError() {},
    ...props,
  };
  host.render = () => {
    active = host;
    host.cursor = 0;
    host.effects = [];
    host.tree = api.CanvasInspector(host.props);
    host.nodes = nodes(host.tree);
    return host;
  };
  host.slider = (label) =>
    host.nodes.find((n) => n.type === "slider" && n.props.label === label);
  return host.render();
}
function event(overrides = {}) {
  return {
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
    ...overrides,
  };
}
let count = 0;
async function check(name, run) {
  await run();
  count++;
  console.log(`PASS ${name}`);
}
await check(
  "legacy clip placement defaults do not inherit global canvas transforms",
  () => {
    const value = project();
    assert.deepEqual(api.inspectorClipPlacement(value.segments[0]), {
      mode: "fit",
      scale: 1,
      positionX: 0.5,
      positionY: 0.5,
    });
    assert.equal(value.segments[0].placement, undefined);
  },
);
await check(
  "batch changes materialize defaults and preserve mode/other axes on existing placements",
  () => {
    const value = project(),
      canvas = structuredClone(value.canvas),
      third = structuredClone(value.segments[2]);
    api.updateSelectedClipPlacement(value, ["a", "b", "a", "missing"], {
      scale: 1.5,
    });
    assert.deepEqual(value.segments[0].placement, {
      mode: "fit",
      scale: 1.5,
      positionX: 0.5,
      positionY: 0.5,
    });
    assert.deepEqual(value.segments[1].placement, {
      mode: "original",
      scale: 1.5,
      positionX: 0.2,
      positionY: 0.3,
    });
    assert.deepEqual(value.canvas, canvas);
    assert.deepEqual(value.segments[2], third);
  },
);
await check(
  "placement values clamp to supported ranges and ignore nonfinite input",
  () => {
    const value = project();
    api.updateSelectedClipPlacement(value, ["b"], {
      scale: 99,
      positionX: -2,
      positionY: 2,
    });
    assert.deepEqual(value.segments[1].placement, {
      mode: "original",
      scale: 10,
      positionX: 0,
      positionY: 1,
    });
    api.updateSelectedClipPlacement(value, ["b"], { scale: 0, positionX: NaN });
    assert.equal(value.segments[1].placement.scale, 0.01);
    assert.equal(value.segments[1].placement.positionX, 0);
  },
);
await check("cropped clips keep their own visible centre through successive scale and rotation edits", () => {
  const value = project();
  value.segments[0].crop = { x: .5, y: .1, width: .3, height: .4 };
  value.segments[1].crop = { x: .1, y: .3, width: .4, height: .6 };
  const centre = segment => {
    const p = api.inspectorClipPlacement(segment), c = segment.crop;
    const dx = (c.x + c.width / 2 - .5) * value.width * p.scale;
    const dy = (c.y + c.height / 2 - .5) * value.height * p.scale;
    const angle = (p.rotation ?? 0) * Math.PI / 180;
    return [
      value.width * ((1-p.scale)*p.positionX + p.scale/2 + (p.offsetX??0)) + dx*Math.cos(angle)-dy*Math.sin(angle),
      value.height * ((1-p.scale)*p.positionY + p.scale/2 + (p.offsetY??0)) + dx*Math.sin(angle)+dy*Math.cos(angle),
    ];
  };
  const clips = value.segments.slice(0,2), initial = clips.map(centre);
  for (const patch of [{scale:.93},{rotation:90},{scale:1.2},{rotation:-37}]) {
    api.updateSelectedClipPlacement(value, clips.map(s=>s.id), patch);
    clips.forEach((s,i)=>centre(s).forEach((coord,j)=>assert.ok(Math.abs(coord-initial[i][j])<1e-8)));
  }
});
await check(
  "inspector displays primary placement and scale updates selected clips in one edit",
  () => {
    const host = mount(),
      before = structuredClone(host.value.canvas);
    assert.equal(host.slider("素材缩放").props.value, 2);
    assert.equal(host.slider("素材缩放").props.min, 0.01);
    assert.equal(host.slider("素材缩放").props.max, 10);
    host.slider("素材缩放").props.onChange(1.2);
    assert.equal(host.edits, 1);
    assert.equal(host.value.segments[0].placement.scale, 1.2);
    assert.equal(host.value.segments[1].placement.scale, 1.2);
    assert.equal(host.value.segments[2].placement, undefined);
    assert.deepEqual(host.value.canvas, before);
    assert.match(text(host.tree), /全部选中片段/);
  },
);
await check(
  "position pointer handler changes selected placements only and requires pointer capture for move",
  () => {
    const host = mount(),
      picker = host.nodes.find((n) => n.props["aria-label"] === "所选片段位置"),
      before = structuredClone(host.value.canvas);
    let captured = false;
    const target = {
      setPointerCapture() {
        captured = true;
      },
      hasPointerCapture() {
        return captured;
      },
      releasePointerCapture() {
        captured = false;
      },
      getBoundingClientRect: () => ({
        left: 10,
        top: 20,
        width: 100,
        height: 100,
      }),
    };
    picker.props.onPointerMove({
      buttons: 1,
      pointerId: 1,
      clientX: 50,
      clientY: 50,
      currentTarget: target,
    });
    assert.equal(host.edits, 0);
    picker.props.onPointerDown({
      button: 0,
      pointerId: 1,
      clientX: 85,
      clientY: 45,
      currentTarget: target,
    });
    assert.equal(host.edits, 1);
    assert.equal(host.value.segments[0].placement.positionX, 0.75);
    assert.equal(host.value.segments[1].placement.positionY, 0.25);
    assert.deepEqual(host.value.canvas, before);
    picker.props.onPointerUp({ pointerId: 1, currentTarget: target });
    assert.equal(captured, false);
  },
);
await check(
  "no selection disables clip controls and ignores direct callbacks",
  () => {
    const host = mount({ selectedSegmentIds: [] });
    assert.equal(
      host.nodes.find((n) => n.type === "fieldset").props.disabled,
      true,
    );
    host.slider("素材缩放").props.onChange(2);
    assert.equal(host.edits, 0);
    assert.match(text(host.tree), /请先在时间轴选择/);
  },
);
await check(
  "single-selection compatibility and global canvas controls remain independent",
  () => {
    const host = mount({
      selectedSegmentId: "c",
      selectedSegmentIds: undefined,
    });
    host.slider("素材缩放").props.onChange(0.8);
    assert.equal(host.value.segments[2].placement.scale, 0.8);
    assert.equal(host.value.segments[0].placement, undefined);
    const clips = structuredClone(host.value.segments);
    host.slider("边距").props.onChange(77);
    assert.equal(host.value.canvas.padding, 77);
    assert.deepEqual(host.value.segments, clips);
  },
);
await check(
  "stale inspector handlers cannot change a replacement project",
  () => {
    const host = mount();
    host.value = { ...project(), id: "replacement" };
    host.slider("素材缩放").props.onChange(5);
    assert.equal(host.value.segments[1].placement.scale, 2);
  },
);
function menu(props = {}) {
  const host = { cursor: 0, slots: [], effects: [], closed: 0, selections: [] };
  active = host;
  host.tree = api.ClipContextMenu({
    x: 999,
    y: 699,
    mode: "fit",
    onClose: () => host.closed++,
    onSelect: (mode) => host.selections.push(mode),
    ...props,
  });
  host.nodes = nodes(host.tree);
  host.tree.props.ref.current = {
    contains: (target) => target === host.tree,
    querySelector: () => ({ focus() {} }),
  };
  host.effects.forEach((fn) => fn());
  return host;
}
await check(
  "menu shows mixed selection without checkmarks and reports selection count",
  () => {
    const host = menu({ mode: undefined, selectedCount: 3 });
    assert.match(text(host.tree), /已选择 3 个片段/);
    assert.ok(
      host.nodes
        .filter((n) => n.type === "button")
        .every((n) => n.props["aria-checked"] === false),
    );
    assert.deepEqual(host.tree.props.style, { left: 742, top: 496 });
  },
);
await check(
  "menu mode action closes then reports requested mode for parent batch update",
  () => {
    const host = menu({ mode: "original", selectedCount: 2 }),
      buttons = host.nodes.filter((n) => n.type === "button");
    assert.deepEqual(
      buttons.map((n) => n.props["aria-checked"]),
      [false, false, true],
    );
    buttons[0].props.onClick();
    assert.equal(host.closed, 1);
    assert.deepEqual(host.selections, ["fit"]);
    buttons[1].props.onClick();
    assert.deepEqual(host.selections, ["fit", "fill"]);
    assert.match(text(buttons[2]), /素材像素 1:1/);
  },
);
await check(
  "outside and Escape close the menu while inside pointer does not",
  () => {
    const host = menu();
    listeners.get("pointerdown")({ target: host.tree });
    assert.equal(host.closed, 0);
    listeners.get("pointerdown")({ target: {} });
    assert.equal(host.closed, 1);
    const e = event({ key: "Escape" });
    listeners.get("keydown")(e);
    assert.equal(host.closed, 2);
    assert.ok(e.prevented && e.stopped);
  },
);
await check(
  "track display section switches frames and waveform; empty space shows only that section",
  () => {
    const changes = [];
    const host = menu({ trackMode: "frames", onTrackModeChange: (value) => changes.push(value) });
    const radios = host.nodes.filter((n) => n.type === "button");
    assert.equal(radios.length, 5);
    assert.deepEqual(radios.slice(3).map((n) => n.props["aria-checked"]), [true, false]);
    radios[4].props.onClick();
    assert.deepEqual(changes, ["wave"]);
    assert.equal(host.closed, 1);
    const empty = menu({ showPlacement: false, trackMode: "wave", onTrackModeChange: () => {} });
    const only = empty.nodes.filter((n) => n.type === "button");
    assert.equal(only.length, 2);
    assert.doesNotMatch(text(empty.tree), /已选择/);
    assert.equal(api.clipContextPosition(9999, 9999, 1100, 720, 144).top, 576);
  },
);
await check(
  "context menu coordinates remain inside top-left and lower-right margins",
  () => {
    assert.deepEqual(api.clipContextPosition(-10, -20, 1000, 700), {
      left: 8,
      top: 8,
    });
    assert.deepEqual(api.clipContextPosition(9999, 9999, 1100, 720), {
      left: 842,
      top: 564,
    });
  },
);
await check("nested and effect context actions close before dispatch; paste can be disabled", () => {
  const actions=[];const host=menu({showPlacement:false,actions:[
    {label:"进入子轨道编辑",onClick:()=>actions.push("edit")},
    {label:"在素材库选中",onClick:()=>actions.push("reveal")},
    {label:"粘贴",disabled:true,onClick:()=>actions.push("paste")},
  ]});
  const buttons=host.nodes.filter(n=>n.type==="button");
  assert.equal(buttons.length,3);assert.equal(buttons[2].props.disabled,true);
  buttons[0].props.onClick();assert.equal(host.closed,1);assert.deepEqual(actions,["edit"]);
  buttons[1].props.onClick();assert.equal(host.closed,2);assert.deepEqual(actions,["edit","reveal"]);
});
delete globalThis.__placementHooks;
console.log(`PASS: ${count} clip placement UI regressions.`);
