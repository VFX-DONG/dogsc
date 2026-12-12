// Run from windows/: node tests/effect-inspector-sources.mjs
// Executes the production inspector and its actual asynchronous import handlers
// with deterministic React/native adapters; media routing is never reimplemented.
import assert from "node:assert/strict";
import { build } from "esbuild";
import { radixAdapter } from "./radix-adapter.mjs";
globalThis.requestAnimationFrame ??= (callback) => { callback(0); return 1; };
globalThis.cancelAnimationFrame ??= () => {};
let selectedPath = "replacement-camera.mp4";
let picker;
let nextId = 0;
const jsx = (type, props) => ({ type, props: props || {} });
globalThis.__inspectorAdapters = {
  useId: () => `inspector-${++nextId}`,
  useState: (value) => [value, () => {}],
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useEffect: (effect) => effect(),
  useLayoutEffect: (effect) => effect(),
  jsx,
  jsxs: jsx,
  Fragment: Symbol("fragment"),
  open: () => picker || Promise.resolve(selectedPath),
  invoke: async (command, options) => {
    assert.equal(command, "import_asset");
    return options.path;
  },
};
const inspectorListeners = [];
globalThis.window = {
  __TAURI_INTERNALS__: {},
  addEventListener: (type, handler) => inspectorListeners.push({ type, handler }),
  removeEventListener: () => {},
};
const icons = [
  "AlertTriangle",
  "Camera",
  "Check",
  "ChevronDown",
  "ChevronRight",
  "ClipboardPaste",
  "Copy",
  "EyeOff",
  "Focus",
  "ImagePlus",
  "Info",
  "Link2",
  "Mic",
  "Music",
  "Pipette",
  "Play",
  "Plus",
  "RotateCcw",
  "Scan",
  "Trash2",
  "Unlink2",
  "Video",
  "Volume2",
];
const compiled = await build({
  stdin: {
    contents: `export {default as EffectInspector, inspectorSourceTarget, editInspectorField} from './src/EffectInspector'; export * from './src/model'; export * from './src/projectSources';`,
    loader: "tsx",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [
    radixAdapter,
    {
      name: "deterministic-inspector-adapters",
      setup(build) {
        build.onResolve(
          {
            filter:
              /^(react|react\/jsx-runtime|lucide-react|@tauri-apps\/api\/core|@tauri-apps\/plugin-dialog)$/,
          },
          (args) => ({ path: args.path, namespace: "adapter" }),
        );
        build.onLoad({ filter: /.*/, namespace: "adapter" }, (args) => ({
          contents:
            args.path === "react"
              ? "export const {useState,useMemo,useEffect,useLayoutEffect,useRef,useId}=globalThis.__inspectorAdapters;"
              : args.path === "react/jsx-runtime"
                ? "export const {jsx,jsxs,Fragment}=globalThis.__inspectorAdapters;"
                : args.path === "lucide-react"
                  ? icons
                      .map((icon) => `export const ${icon}=()=>null;`)
                      .join("\n")
                  : args.path.endsWith("core")
                    ? "export const {invoke}=globalThis.__inspectorAdapters; export const convertFileSrc=path=>path;"
                    : "export const {open}=globalThis.__inspectorAdapters;",
        }));
      },
    },
  ],
});
const {
  EffectInspector,
  inspectorSourceTarget,
  editInspectorField,
  newProject,
  appendSources,
  defaults,
  sourceProject,
} = await import(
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
function fixture() {
  const first = newProject("First", "first.mp4", 5, 1920, 1080);
  const second = newProject("Second", "second.mp4", 6, 1080, 1920);
  first.camera = {
    ...defaults.camera,
    enabled: true,
    sourcePath: "first-camera.mp4",
    x: 0.2,
    size: 0.3,
  };
  first.audio = {
    ...defaults.audio,
    microphonePath: "first-mic.wav",
    microphoneOffset: 0.1,
  };
  second.camera = {
    ...defaults.camera,
    sourcePath: "second-camera.mp4",
    startOffset: 2,
    sourceStartTime: 3,
    timeScale: 0.8,
    sourceEndTime: 4,
    activeRanges: [{ start: 2, end: 3 }],
  };
  second.audio = {
    ...defaults.audio,
    microphonePath: "second-mic.wav",
    microphoneOffset: 0.7,
  };
  return appendSources(first, second);
}
function inspector(project, panel = "camera", time = 6) {
  const host = { project, errors: [], time };
  host.render = () => {
    host.tree = EffectInspector({
      project: host.project,
      panel,
      time: host.time,
      edit: (fn) => {
        const copy = structuredClone(host.project);
        fn(copy);
        host.project = copy;
      },
      onError: (error) => host.errors.push(error),
      onOpenRecorder: () => {},
    });
    host.nodes = nodes(host.tree);
    return host;
  };
  host.button = (label) => {
    const button = host.nodes.find(
      (node) => node.type === "button" && text(node) === label,
    );
    assert.ok(button, label);
    return button;
  };
  host.slider = (label) => {
    const slider = host.nodes.find(
      (node) => node.type === "Slider.Root" && nodes(node).some(
        (child) => child.type === "Slider.Thumb" && child.props["aria-label"] === label,
      ),
    );
    assert.ok(slider, label);
    return slider;
  };
  return host.render();
}
let count = 0;
async function check(name, run) {
  await run();
  count++;
  console.log(`PASS ${name}`);
}
await check("effect panels leave clipboard keyboard ownership to the editor", () => {
  for (const panel of ["screen3d", "camera", "sticker", "redaction"]) inspector(fixture(), panel);
  assert.equal(inspectorListeners.filter(event => event.type === "keydown").length, 0,
    "a second clipboard handler can paste twice and bypass the editor's guards");
});
await check(
  "camera inspector displays the source under the playhead and its local sync offset",
  () => {
    const host = inspector(fixture());
    assert.ok(text(host.tree).includes("second-camera.mp4"));
    assert.ok(!text(host.tree).includes("first-camera.mp4"));
    assert.deepEqual(host.slider("源素材摄像头偏移").props.value, [2]);
  },
);
await check(
  "importing camera on the second source resets only its synchronization fields",
  async () => {
    const host = inspector(fixture());
    const first = structuredClone(host.project.sources[0]),
      global = structuredClone(host.project.camera);
    await host.button("替换摄像头素材").props.onClick();
    host.render();
    assert.equal(
      host.project.sources[1].camera.sourcePath,
      "replacement-camera.mp4",
    );
    assert.equal(host.project.sources[1].camera.startOffset, 0);
    assert.equal(host.project.sources[1].camera.sourceStartTime, 0);
    assert.equal(host.project.sources[1].camera.timeScale, 1);
    assert.equal(host.project.sources[1].camera.sourceEndTime, undefined);
    assert.equal(host.project.sources[1].camera.activeRanges, undefined);
    assert.deepEqual(host.project.sources[0], first);
    assert.deepEqual(host.project.camera, global);
    assert.deepEqual(host.errors, []);
    assert.ok(text(host.tree).includes("replacement-camera.mp4"));
  },
);
await check(
  "audio inspector shows and replaces the second source microphone only",
  async () => {
    const host = inspector(fixture(), "sound");
    const first = structuredClone(host.project.sources[0]),
      global = structuredClone(host.project.audio);
    assert.ok(text(host.tree).includes("second-mic.wav"));
    assert.deepEqual(host.slider("源素材音频偏移").props.value, [0.7]);
    selectedPath = "replacement-mic.wav";
    await host.button("替换麦克风素材").props.onClick();
    host.render();
    host.slider("源素材音频偏移").props.onValueChange([1.25]);
    assert.equal(
      host.project.sources[1].audio.microphonePath,
      "replacement-mic.wav",
    );
    assert.equal(host.project.sources[1].audio.microphoneOffset, 1.25);
    assert.deepEqual(host.project.sources[0], first);
    assert.deepEqual(host.project.audio, global);
    assert.equal(
      sourceProject(host.project, host.project.segments[1]).audio
        .microphoneOffset,
      1.25,
    );
  },
);
await check(
  "all camera synchronization keys route to the active source while layout and gains remain global",
  () => {
    const project = fixture(),
      target = inspectorSourceTarget(project, 6);
    for (const [key, value] of Object.entries({
      startOffset: 0.4,
      sourceStartTime: 0.5,
      timeScale: 1.1,
      sourceEndTime: 9,
      activeRanges: [{ start: 1, end: 4 }],
    })) {
      editInspectorField(project, target, "camera", key, value);
      assert.deepEqual(project.sources[1].camera[key], value);
    }
    editInspectorField(project, target, "camera", "x", 0.9);
    editInspectorField(project, target, "camera", "enabled", false);
    editInspectorField(project, target, "audio", "microphoneVolume", 0.3);
    assert.equal(project.camera.x, 0.9);
    assert.equal(project.camera.enabled, false);
    assert.equal(project.audio.microphoneVolume, 0.3);
    assert.equal(project.sources[1].camera.x, defaults.camera.x);
    assert.equal(
      project.sources[1].audio.microphoneVolume,
      defaults.audio.microphoneVolume,
    );
  },
);
await check(
  "an async picker keeps its original source even after playback moves to the first clip",
  async () => {
    const host = inspector(fixture());
    let resolve;
    picker = new Promise((done) => {
      resolve = done;
    });
    const importing = host.button("替换摄像头素材").props.onClick();
    host.time = 0;
    host.render();
    resolve("late-camera.mp4");
    await importing;
    picker = undefined;
    assert.equal(host.project.sources[1].camera.sourcePath, "late-camera.mp4");
    assert.equal(host.project.sources[0].camera.sourcePath, "first-camera.mp4");
  },
);
await check("a removed source never redirects a pending import", async () => {
  const host = inspector(fixture());
  let finish;
  picker = new Promise(resolve => { finish = resolve; });
  const importing = host.button("替换摄像头素材").props.onClick();
  host.project.sources.pop();
  host.project.segments.pop();
  const remaining = structuredClone(host.project);
  finish("removed-source.mp4");
  await importing;
  picker = undefined;
  assert.deepEqual(host.project, remaining);
  assert.equal(host.errors.length, 1);
});
await check(
  "a late picker does not apply to a newly opened project",
  async () => {
    const host = inspector(fixture());
    let resolve;
    picker = new Promise((done) => {
      resolve = done;
    });
    const importing = host.button("替换摄像头素材").props.onClick();
    host.project = fixture();
    const before = structuredClone(host.project);
    resolve("wrong-project-camera.mp4");
    await importing;
    picker = undefined;
    assert.deepEqual(host.project, before);
    assert.equal(host.errors.length, 1);
    assert.match(String(host.errors[0]), /项目已切换/);
  },
);
await check(
  "legacy projects without source ids still update global source fields",
  () => {
    const project = newProject("Legacy", "legacy.mp4", 5, 1920, 1080),
      target = inspectorSourceTarget(project, 2);
    assert.equal(target.sourceId, null);
    editInspectorField(
      project,
      target,
      "camera",
      "sourcePath",
      "legacy-camera.mp4",
    );
    editInspectorField(project, target, "audio", "microphoneOffset", 0.3);
    assert.equal(project.camera.sourcePath, "legacy-camera.mp4");
    assert.equal(project.audio.microphoneOffset, 0.3);
  },
);
delete globalThis.__inspectorAdapters;
delete globalThis.window;
console.log(`PASS: ${count} multi-source inspector regression checks.`);
