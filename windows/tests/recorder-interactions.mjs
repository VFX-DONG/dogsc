// node tests/recorder-interactions.mjs (from windows/)
// Runs production component handlers with deterministic hook slots. This checks
// hover/click/keyboard/timer transitions; native window geometry needs browser QA.
import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
const jsx = (type, props) => ({ type, props: props || {} });
globalThis.__recorderHooks = {
  useState(value) {
    const host = active,
      index = host.cursor++;
    if (!(index in host.slots)) host.slots[index] = value;
    return [
      host.slots[index],
      (next) => {
        host.slots[index] =
          typeof next === "function" ? next(host.slots[index]) : next;
      },
    ];
  },
  useRef(value) {
    const host = active,
      index = host.cursor++;
    return (host.slots[index] ??= { current: value });
  },
  useEffect(effect, deps) {
    const host = active,
      index = host.cursor++;
    const previous = host.slots[index];
    if (
      !previous ||
      !deps ||
      deps.some((value, i) => previous.deps[i] !== value)
    ) {
      previous?.cleanup?.();
      host.effects.push(() => {
        host.slots[index] = { deps, cleanup: effect() };
      });
    }
  },
  jsx,
  jsxs: jsx,
  Fragment: Symbol("Fragment"),
};
globalThis.requestAnimationFrame = (callback) => {
  callback();
  return 0;
};
const icons = [
  "ArrowLeft",
  "Bookmark",
  "Camera",
  "Check",
  "ChevronRight",
  "Circle",
  "Crop",
  "Mic",
  "Monitor",
  "Pause",
  "Play",
  "RefreshCw",
  "Settings",
  "Square",
  "StickyNote",
  "Volume2",
  "X",
  "AppWindow",
  "Gauge",
];
const compiled = await build({
  entryPoints: ["src/RecorderPanel.tsx"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  loader: { ".css": "empty" },
  plugins: [
    {
      name: "interaction-hooks",
      setup(build) {
        build.onResolve(
          { filter: /^(react|react\/jsx-runtime|lucide-react)$/ },
          (args) => ({ path: args.path, namespace: "hook" }),
        );
        build.onLoad({ filter: /.*/, namespace: "hook" }, (args) => ({
          contents:
            args.path === "lucide-react"
              ? icons.map((icon) => `export const ${icon}=()=>null;`).join("\n")
              : args.path === "react"
                ? "export const {useState,useRef,useEffect}=globalThis.__recorderHooks;"
                : "export const {jsx,jsxs,Fragment}=globalThis.__recorderHooks;",
        }));
      },
    },
  ],
});
const { default: RecorderPanel } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
function expand(node) {
  if (Array.isArray(node)) return node.flatMap(expand);
  if (!node || typeof node !== "object") return [];
  if (typeof node.type === "function") return expand(node.type(node.props));
  return [node, ...expand(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node !== "object") return String(node);
  return typeof node.type === "function"
    ? text(node.type(node.props))
    : text(node.props.children);
}
const noop = () => {};
const base = {
  config: {
    sourceId: "primary",
    sourceKind: "display",
    fps: 30,
    systemAudio: true,
    microphone: "Mic A",
    camera: null,
  },
  sources: [
    {
      id: "primary",
      name: "主显示器",
      kind: "display",
      width: 1920,
      height: 1080,
    },
  ],
  devices: [{ id: "mic-a", name: "Mic A", kind: "audio" }],
  recording: false,
  paused: false,
  elapsed: 0,
  onStart: noop,
  onPauseToggle: noop,
  onStop: noop,
  onMarker: noop,
  onMemo: noop,
  onClose: noop,
  onRegionSelect: noop,
};
function mount(props = {}) {
  const host = {
    cursor: 0,
    slots: [],
    effects: [],
    changes: [],
    props: { ...base, ...props },
  };
  host.props.onConfigChange = async (next) => {
    host.changes.push(next);
    host.props.config = next;
  };
  host.render = () => {
    active = host;
    host.cursor = 0;
    host.effects = [];
    host.tree = RecorderPanel(host.props);
    host.nodes = expand(host.tree);
    host.effects.forEach((effect) => effect());
    return host;
  };
  host.find = (predicate) => {
    const node = host.nodes.find(predicate);
    assert.ok(node, "Expected element");
    return node;
  };
  host.button = (label) =>
    host.find(
      (node) =>
        node.type === "button" &&
        (node.props["aria-label"] === label || text(node) === label),
    );
  host.class = (name) =>
    host.find((node) => node.props.className?.split(" ").includes(name));
  host.has = (name) =>
    host.nodes.some((node) => node.props.className?.split(" ").includes(name));
  host.open = () => {
    host.button("录制设置").props.onClick();
    host.render();
  };
  host.hover = (page) => {
    host
      .find((node) => node.props["data-menu-page"] === page)
      .props.onPointerEnter();
    host.render();
  };
  host.dispose = () => host.slots.forEach((slot) => slot?.cleanup?.());
  return host.render();
}
const delay = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
let passed = 0;
async function check(name, run) {
  await run();
  passed++;
  console.log(`PASS ${name}`);
}
await check(
  "gear opens all eight first-level items without an unwanted replacement page",
  () => {
    const host = mount();
    host.open();
    assert.equal(
      host.nodes.filter((node) => node.props.role === "menuitem").length,
      8,
    );
    assert.ok(host.has("recorder-main-menu"));
    assert.ok(!host.has("recorder-submenu"));
    host.dispose();
  },
);
await check(
  "hover opens a submenu while preserving the full first-level menu",
  () => {
    const host = mount();
    host.open();
    host.hover("fps");
    assert.ok(host.has("recorder-main-menu"));
    assert.ok(host.has("recorder-submenu"));
    assert.equal(
      host.nodes.filter((node) => node.props.role === "menuitem").length,
      8,
    );
    assert.equal(
      host.nodes.filter((node) => node.props.role === "menuitemradio").length,
      5,
    );
    host.hover("microphone");
    assert.ok(text(host.class("recorder-submenu")).includes("Mic A"));
    assert.ok(host.has("recorder-main-menu"));
    host.dispose();
  },
);
await check(
  "clicking a concrete choice applies config without closing either menu",
  async () => {
    const host = mount();
    host.open();
    host.hover("fps");
    host.nodes
      .find(
        (node) =>
          node.props.role === "menuitemradio" &&
          text(node).startsWith("60 fps"),
      )
      .props.onClick();
    await settle();
    host.render();
    assert.equal(host.changes.at(-1).fps, 60);
    assert.ok(host.has("recorder-main-menu"));
    assert.ok(host.has("recorder-submenu"));
    host.hover("systemAudio");
    host.button("关闭系统声音").props.onClick();
    await settle();
    host.render();
    assert.equal(host.changes.at(-1).systemAudio, false);
    assert.ok(host.has("recorder-submenu"));
    host.dispose();
  },
);
await check(
  "briefly crossing the combined menu boundary is canceled on reentry",
  async () => {
    const host = mount();
    host.open();
    host.hover("camera");
    host.class("recorder-menu-area").props.onPointerLeave();
    host.class("recorder-menu-area").props.onPointerEnter();
    await delay(180);
    host.render();
    assert.ok(host.has("recorder-main-menu"));
    assert.ok(host.has("recorder-submenu"));
    host.dispose();
  },
);
await check(
  "leaving the whole menu region closes both menus after the grace period",
  async () => {
    const host = mount();
    host.open();
    host.hover("fps");
    host.class("recorder-menu-area").props.onPointerLeave();
    await delay(180);
    host.render();
    assert.ok(!host.has("recorder-main-menu"));
    assert.ok(!host.has("recorder-submenu"));
    host.dispose();
  },
);
await check(
  "Escape closes menus and stops the app-level close shortcut",
  () => {
    const host = mount();
    host.open();
    host.hover("fps");
    let prevented = false,
      stopped = false;
    host.tree.props.onKeyDown({
      key: "Escape",
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {
        stopped = true;
      },
    });
    host.render();
    assert.ok(prevented && stopped);
    assert.ok(!host.has("recorder-menu-area"));
    host.dispose();
  },
);
await check(
  "right arrow opens a submenu and left arrow returns to its parent",
  () => {
    const host = mount();
    host.open();
    host
      .find((node) => node.props["data-menu-page"] === "fps")
      .props.onKeyDown({
        key: "ArrowRight",
        preventDefault: noop,
        stopPropagation: noop,
      });
    host.render();
    assert.ok(host.has("recorder-submenu"));
    host.class("recorder-menu-area").props.onKeyDown({
      key: "ArrowLeft",
      target: { closest: () => ({}) },
      preventDefault: noop,
      stopPropagation: noop,
    });
    host.render();
    assert.ok(host.has("recorder-main-menu"));
    assert.ok(!host.has("recorder-submenu"));
    host.dispose();
  },
);
await check(
  "all capture settings stay read-only throughout recording and pause, unlock only after stop",
  () => {
    const host = mount({ recording: true });
    host.open();
    for (const paused of [false, true]) {
      host.props.paused = paused;
      host.render();
      for (const page of [
        "display",
        "window",
        "region",
        "microphone",
        "camera",
        "systemAudio",
        "fps",
      ]) {
        host.hover(page);
        assert.ok(
          host.nodes
            .filter((node) => node.props.role === "menuitemradio")
            .every((node) => node.props.disabled),
          `${page} must remain locked; paused=${paused}`,
        );
      }
    }
    host.props.recording = false;
    host.props.paused = false;
    host.render();
    for (const page of [
      "display",
      "region",
      "microphone",
      "camera",
      "systemAudio",
      "fps",
    ]) {
      host.hover(page);
      assert.ok(
        host.nodes
          .filter((node) => node.props.role === "menuitemradio")
          .some((node) => !node.props.disabled),
        `${page} unlocks after stop`,
      );
    }
    host.dispose();
  },
);
await check(
  "switching from region to display clears the crop and preserves other device settings",
  async () => {
    const host = mount({
      config: {
        ...base.config,
        sourceKind: "region",
        region: { x: 10, y: 20, width: 640, height: 360 },
      },
    });
    host.open();
    host.hover("display");
    host.nodes
      .find((node) => node.props.role === "menuitemradio")
      .props.onClick();
    await settle();
    assert.equal(host.changes.at(-1).sourceKind, "display");
    assert.equal(host.changes.at(-1).region, undefined);
    assert.equal(host.changes.at(-1).microphone, base.config.microphone);
    host.dispose();
  },
);
await check(
  "other displays can be recorded together and never include the main display",
  async () => {
    const sources = [
      ...base.sources,
      { id: "left", name: "4K", kind: "display", width: 3840, height: 2160 },
      { id: "app", name: "App", kind: "window", width: 800, height: 600 },
    ];
    const host = mount({ sources });
    host.open();
    host.hover("display");
    const toggles = () => host.nodes.filter((node) => node.props.role === "menuitemcheckbox");
    assert.equal(toggles().length, 1, "only the other display is offered");
    assert.ok(text(toggles()[0]).includes("2"));
    assert.ok(toggles()[0].props["aria-label"].includes("4K"));
    toggles()[0].props.onClick();
    await settle();
    host.render();
    assert.deepEqual(host.changes.at(-1).screens, ["left"]);
    assert.equal(toggles()[0].props["aria-checked"], true);
    // Making the extra display the main one drops it from the group.
    host.nodes
      .filter((node) => node.props.role === "menuitemradio")
      .find((node) => node.props["aria-label"]?.includes("4K") && text(node).includes("2"))
      .props.onClick();
    await settle();
    assert.equal(host.changes.at(-1).sourceId, "left");
    assert.equal(host.changes.at(-1).screens, undefined);
    host.dispose();
    // Windows and regions never carry a screen group.
    const windowed = mount({ sources, config: { ...base.config, screens: ["left"] } });
    windowed.open();
    windowed.hover("window");
    windowed.nodes.find((node) => node.props.role === "menuitemradio").props.onClick();
    await settle();
    assert.equal(windowed.changes.at(-1).sourceKind, "window");
    assert.equal(windowed.changes.at(-1).screens, undefined);
    windowed.dispose();
  },
);
await check(
  "paused settings handlers cannot apply a change even when called directly",
  async () => {
    const host = mount({ recording: true, paused: true });
    host.open();
    for (const page of [
      "display",
      "microphone",
      "camera",
      "systemAudio",
      "fps",
    ]) {
      host.hover(page);
      const choice = host.nodes.find(
        (node) => node.props.role === "menuitemradio",
      );
      choice?.props.onClick();
      await settle();
    }
    assert.equal(host.changes.length, 0);
    host.dispose();
  },
);
await check(
  "native resize notification follows idle/recording transitions even when the menu stays closed",
  () => {
    const calls = [];
    const host = mount({ onExpandedChange: (...args) => calls.push(args) });
    assert.deepEqual(calls.at(-1), [false, false]);
    host.props.recording = true;
    host.render();
    assert.deepEqual(calls.at(-1), [false, true]);
    host.props.paused = true;
    host.render();
    assert.deepEqual(calls.at(-1), [false, true]);
    host.open();
    assert.deepEqual(calls.at(-1), [true, true]);
    host.props.recording = false;
    host.render();
    assert.deepEqual(calls.at(-1), [true, false]);
    host.dispose();
  },
);
delete globalThis.__recorderHooks;
delete globalThis.requestAnimationFrame;
console.log(`PASS: ${passed} recorder interaction regressions.`);
