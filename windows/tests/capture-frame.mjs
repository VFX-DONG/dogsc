// Run from windows/: node tests/capture-frame.mjs
import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
globalThis.window = { devicePixelRatio: 1 };
globalThis.__captureTestHooks = {
  useState(initial) {
    const host = active,
      index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = initial;
    return [
      host.slots[index],
      (next) => {
        host.slots[index] =
          typeof next === "function" ? next(host.slots[index]) : next;
      },
    ];
  },
  useRef(initial) {
    const host = active,
      index = host.cursor++;
    return (host.slots[index] ??= { current: initial });
  },
  useEffect() {},
  jsx: (type, props) => ({ type, props: props || {} }),
  jsxs: (type, props) => ({ type, props: props || {} }),
  Fragment: "fragment",
};
const compiled = await build({
  stdin: {
    contents: `export * from './src/CaptureFrame';export * from './src/RegionSelector';export {default as LegacyRegionRoute} from './src/RegionSelector';export * from './src/captureGeometry';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  loader: { ".css": "empty" },
  plugins: [
    {
      name: "capture-test-adapters",
      setup(builder) {
        builder.onResolve(
          {
            filter:
              /^(react|react\/jsx-runtime|lucide-react|@tauri-apps\/api\/.+)$/,
          },
          (args) => ({ path: args.path, namespace: "adapter" }),
        );
        builder.onLoad({ filter: /.*/, namespace: "adapter" }, (args) => ({
          contents:
            args.path === "react"
              ? "export const {useState,useRef,useEffect}=globalThis.__captureTestHooks;"
              : args.path === "react/jsx-runtime"
                ? "export const {jsx,jsxs,Fragment}=globalThis.__captureTestHooks;"
                : args.path === "lucide-react"
                  ? [
                      "GripHorizontal",
                      "LockKeyhole",
                      "Monitor",
                      "AppWindow",
                      "Scan",
                      "Check",
                      "RotateCcw",
                      "X",
                    ]
                      .map((name) => `export const ${name}=()=>null;`)
                      .join("\n")
                  : "export const invoke=async()=>{};export const listen=async()=>()=>{};export const getCurrentWindow=()=>({});",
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
let count = 0;
async function check(name, run) {
  await run();
  console.log(`PASS ${name}`);
  count++;
}
const base = { x: 100, y: 100, width: 300, height: 200 };
await check("move clamps to viewport without changing dimensions", () => {
  assert.deepEqual(api.moveCaptureRect(base, -500, 1000, 1000, 700), {
    x: 0,
    y: 500,
    width: 300,
    height: 200,
  });
});
await check(
  "all eight resize directions preserve the opposite edge and stay in bounds",
  () => {
    for (const handle of api.captureHandles) {
      const result = api.resizeCaptureRect(base, handle, 20, 30, 1000, 700);
      assert.equal(result.x, handle.includes("w") ? 120 : 100);
      assert.equal(result.y, handle.includes("n") ? 130 : 100);
      assert.equal(result.x + result.width, handle.includes("e") ? 420 : 400);
      assert.equal(result.y + result.height, handle.includes("s") ? 330 : 300);
      const extreme = api.resizeCaptureRect(
        base,
        handle,
        5000,
        5000,
        1000,
        700,
      );
      assert.ok(
        extreme.x >= 0 &&
          extreme.y >= 0 &&
          extreme.width >= 16 &&
          extreme.height >= 16 &&
          extreme.x + extreme.width <= 1000 &&
          extreme.y + extreme.height <= 700,
      );
    }
  },
);
await check(
  "drawing backward with an aspect ratio respects all viewport edges",
  () => {
    const rect = api.drawCaptureRect(600, 300, -500, -500, 1000, 700, 16 / 9);
    assert.equal(rect.y, 0);
    assert.equal(rect.height, 300);
    assert.ok(Math.abs(rect.width / rect.height - 16 / 9) < 1e-10);
    assert.ok(rect.x >= 0);
  },
);
await check(
  "candidate matching compares every edge and distinguishes custom areas",
  () => {
    const display = {
        id: "d",
        name: "显示器",
        kind: "display",
        x: 0,
        y: 0,
        width: 1000,
        height: 700,
      },
      win = { id: "w", name: "编辑器", kind: "window", ...base };
    assert.equal(
      api.matchCaptureCandidate({ ...base, x: 104 }, [display, win]).id,
      "w",
    );
    assert.equal(
      api.matchCaptureCandidate({ x: 0, y: 0, width: 1000, height: 700 }, [
        display,
        win,
      ]).id,
      "d",
    );
    assert.equal(
      api.matchCaptureCandidate({ ...base, width: 100 }, [display, win]),
      null,
    );
  },
);
await check(
  "existing global-physical region maps correctly on negative-origin scaled display",
  () => {
    const context = {
      sources: [
        {
          id: "d",
          name: "左屏",
          kind: "display",
          x: -1920,
          y: 0,
          width: 1920,
          height: 1080,
        },
      ],
      settings: {
        sourceKind: "region",
        sourceId: "d",
        region: { x: -1770, y: 150, width: 600, height: 300 },
      },
    };
    const mapped = api.selectionContextGeometry(
      context,
      { x: -1920, y: 0 },
      1.5,
      1280,
      720,
    );
    assert.deepEqual(mapped.initialRect, {
      x: 100,
      y: 100,
      width: 400,
      height: 200,
    });
    assert.equal(mapped.candidates[0].width, 1280);
    context.settings = { sourceKind: "display", sourceId: "d" };
    assert.deepEqual(
      api.selectionContextGeometry(context, { x: -1920, y: 0 }, 1.5, 1280, 720)
        .initialRect,
      { x: 0, y: 0, width: 1280, height: 720 },
    );
  },
);
const frameState = {
  rect: base,
  sourceId: "d",
  sourceKind: "display",
  sourceName: "显示器 1",
  locked: false,
  recordingState: "idle",
  borderWidth: 8,
};
await check(
  "idle frame has eight native resize directions and a move grabber",
  () => {
    const calls = [],
      tree = api.CaptureFrameView({
        state: frameState,
        onDrag: (direction) => calls.push(direction),
      }),
      buttons = nodes(tree).filter((node) => node.type === "button");
    assert.equal(buttons.length, 9);
    for (const button of buttons)
      button.props.onPointerDown({ button: 0, preventDefault() {} });
    assert.deepEqual(
      new Set(calls),
      new Set([
        "North",
        "NorthEast",
        "East",
        "SouthEast",
        "South",
        "SouthWest",
        "West",
        "NorthWest",
        "Move",
      ]),
    );
    buttons[0].props.onPointerDown({ button: 2, preventDefault() {} });
    assert.equal(calls.length, 9);
  },
);
await check(
  "a whole-display recording draws no frame, so the border cannot be captured",
  () => {
    for (const recordingState of ["recording", "paused"]) {
      const tree = api.CaptureFrameView({ state: { ...frameState, sourceKind: "display", recordingState }, onDrag() {} });
      assert.match(tree.props.className, /is-hidden/);
      assert.equal(nodes(tree).filter((n) => n.type === "button").length, 0);
    }
    // A recording region keeps its border (drawn outside the region natively) but no label.
    const region = api.CaptureFrameView({ state: { ...frameState, sourceKind: "region", recordingState: "recording" }, onDrag() {} });
    assert.equal(nodes(region).filter((n) => n.type === "button").length, 0);
    assert.doesNotMatch(region.props.className, /is-hidden/);
    const idle = api.CaptureFrameView({ state: { ...frameState, sourceKind: "display" }, onDrag() {} });
    assert.doesNotMatch(idle.props.className, /is-hidden/);
  },
);
await check(
  "recording and pause lock even when a stale event says unlocked",
  () => {
    for (const recordingState of ["recording", "paused"]) {
      const calls = [],
        tree = api.CaptureFrameView({
          state: { ...frameState, sourceKind: "window", recordingState },
          onDrag: (d) => calls.push(d),
        });
      const buttons = nodes(tree).filter((n) => n.type === "button");
      assert.equal(buttons.length, 1);
      assert.equal(buttons[0].props.disabled, true);
      buttons[0].props.onPointerDown({ button: 0 });
      buttons[0].props.onClick({ detail: 0 });
      assert.deepEqual(calls, []);
      assert.match(buttons[0].props["aria-label"], /锁定/);
    }
  },
);
await check("frame loading cannot start a native drag", () => {
  const tree = api.CaptureFrameView({
    state: null,
    onDrag: () => assert.fail("unexpected drag"),
  });
  assert.equal(nodes(tree).filter((n) => n.type === "button").length, 1);
  assert.equal(
    nodes(tree).find((n) => n.type === "button").props.disabled,
    true,
  );
});
await check(
  "matching uses native eight-pixel tolerance and display-before-window order",
  () => {
    const window = { id: "w", name: "window", kind: "window", ...base };
    const display = {
      id: "d",
      name: "display",
      kind: "display",
      ...base,
      x: base.x + 7,
    };
    assert.equal(api.matchCaptureCandidate(base, [window, display]).id, "d");
    assert.equal(
      api.matchCaptureCandidate({ ...base, x: base.x - 9 }, [window]),
      null,
    );
    const second = { ...window, id: "second", x: base.x + 1 };
    assert.equal(
      api.matchCaptureCandidate(base, [second, window]).id,
      "second",
    );
  },
);
await check(
  "partially visible window initializes its intersection without moving its content",
  () => {
    const context = {
      sources: [
        {
          id: "w",
          name: "跨屏窗口",
          kind: "window",
          x: -100,
          y: 100,
          width: 400,
          height: 200,
        },
      ],
      settings: { sourceKind: "window", sourceId: "w" },
    };
    const result = api.selectionContextGeometry(
      context,
      { x: 0, y: 0 },
      1,
      1000,
      700,
    );
    assert.deepEqual(result.initialRect, {
      x: 0,
      y: 100,
      width: 300,
      height: 200,
    });
    assert.equal(
      api.matchCaptureCandidate(result.initialRect, result.candidates),
      null,
    );
    assert.equal(result.candidates[0].x, -100);
  },
);
await check(
  "active and paused frames get explicit red recording state while idle/loading remain neutral",
  () => {
    for (const recordingState of ["recording", "paused"]) {
      const tree = api.CaptureFrameView({
        state: { ...frameState, sourceKind: "region", recordingState },
        onDrag() {},
      });
      assert.match(tree.props.className, /is-recording/);
      assert.equal(tree.props["data-recording-state"], recordingState);
      assert.match(tree.props.className, /is-locked/);
    }
    for (const state of [null, frameState, { ...frameState, locked: true }]) {
      const tree = api.CaptureFrameView({ state, onDrag() {} });
      assert.doesNotMatch(tree.props.className, /is-recording/);
    }
  },
);
await check("display, window and region all expose the same free eight-handle adjustment", () => {
  for (const sourceKind of ["display", "window", "region"]) {
    const calls = [];
    const tree = api.CaptureFrameView({state: {...frameState, sourceKind}, onDrag: value => calls.push(value)});
    const buttons = nodes(tree).filter(node => node.type === "button");
    assert.equal(buttons.length, 9, sourceKind);
    for (const button of buttons) button.props.onPointerDown({button: 0, preventDefault() {}});
    assert.equal(new Set(calls).size, 9, sourceKind);
    assert.equal(nodes(tree).some(node => node.props.className?.includes("toolbar")), false);
    assert.ok(buttons.filter(node => node.props.title?.includes("松手立即生效")).length === 8);
  }
});
await check("legacy region route renders no full-screen mask, ratio toolbar or confirmation", () => {
  active = {slots: [], cursor: 0};
  assert.equal(api.LegacyRegionRoute(), null);
});
await check("frame forwards pointerdown viewport coordinates before IPC latency", () => {
  const calls = [];
  const tree = api.CaptureFrameView({state: frameState, onDrag: (...args) => calls.push(args)});
  const buttons = nodes(tree).filter(node => node.type === "button");
  for (const button of buttons) button.props.onPointerDown({button: 0, clientX: 12.5, clientY: 24.25, preventDefault() {}});
  assert.equal(calls.length, 9);
  for (const [, point] of calls) assert.deepEqual(point, {x: 12.5, y: 24.25});
});
console.log(`PASS: ${count} capture frame regressions.`);
