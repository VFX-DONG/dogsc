// Execute the real ratio resolver and selector handlers without a browser.
import assert from "node:assert/strict";
import { build } from "esbuild";
let current;
const jsx = (type, props) => ({ type, props: props || {} });
globalThis.__ratioHooks = {
  useState(initial) {
    const host = current,
      i = host.cursor++;
    if (!(i in host.slots)) host.slots[i] = initial;
    return [
      host.slots[i],
      (next) => {
        host.slots[i] = next;
      },
    ];
  },
  useRef(initial) {
    const host = current,
      i = host.cursor++;
    return (host.slots[i] ??= { current: initial });
  },
  useEffect() {},
  jsx,
  jsxs: jsx,
};
async function compile(path, hooks = false) {
  const result = await build({
    entryPoints: [path],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    loader: { ".css": "empty" },
    plugins: hooks
      ? [
          {
            name: "hooks",
            setup(b) {
              b.onResolve(
                { filter: /^(react|react\/jsx-runtime|lucide-react)$/ },
                (args) => ({ path: args.path, namespace: "hooks" }),
              );
              b.onLoad({ filter: /.*/, namespace: "hooks" }, (args) => ({
                contents:
                  args.path === "lucide-react"
                    ? "export const PanelTop=()=>null,ChevronDown=()=>null,X=()=>null;"
                    : args.path === "react"
                      ? "export const {useState,useRef,useEffect}=globalThis.__ratioHooks;"
                      : "export const {jsx,jsxs}=globalThis.__ratioHooks; export const Fragment=Symbol.for('fragment');",
              }));
            },
          },
        ]
      : [],
  });
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
  );
}
const { validCustomRatio, resolveCanvasRatio, canvasExportDimensions } =
  await compile("src/canvasRatio.ts");
const { default: Selector } = await compile(
  "src/CanvasRatioSelector.tsx",
  true,
);
const project = (aspectRatio, extra = {}) => ({
  width: 1920,
  height: 1080,
  canvas: { aspectRatio, ...extra },
});
for (const pair of [
  [3, 2],
  [1, 10],
  [10, 1],
  [2.39, 1],
  [30000, 20000],
])
  assert.equal(validCustomRatio(...pair), true);
for (const pair of [
  [0, 2],
  [-1, 2],
  [1, 0],
  [Infinity, 1],
  [NaN, 1],
  [11, 1],
  [1, 11],
])
  assert.equal(validCustomRatio(...pair), false);
assert.equal(
  resolveCanvasRatio({
    aspectRatio: "custom",
    customAspectRatio: { width: 3, height: 2 },
  }),
  1.5,
);
assert.equal(
  resolveCanvasRatio({
    aspectRatio: "自定义",
    customAspectRatio: { width: 2, height: 3 },
  }),
  2 / 3,
);
assert.equal(
  resolveCanvasRatio({
    aspectRatio: "custom",
    customAspectRatio: { width: 0, height: 3 },
  }),
  16 / 9,
);
assert.equal(
  resolveCanvasRatio({
    aspectRatio: "custom",
    customAspectRatio: { width: 100, height: 1 },
  }),
  10,
);
assert.equal(
  resolveCanvasRatio(
    { aspectRatio: "adaptive", crop: { width: 0.5, height: 1 } },
    1920,
    1080,
  ),
  8 / 9,
);
assert.deepEqual(canvasExportDimensions(project("16:9"), 1080), {
  width: 1920,
  height: 1080,
});
assert.deepEqual(canvasExportDimensions(project("9:16"), 1080), {
  width: 1080,
  height: 1920,
});
assert.deepEqual(canvasExportDimensions(project("4:3"), 1080), {
  width: 1440,
  height: 1080,
});
assert.deepEqual(canvasExportDimensions(project("3:4"), 1080), {
  width: 1080,
  height: 1440,
});
assert.deepEqual(canvasExportDimensions(project("2.39:1"), 1080), {
  width: 1920,
  height: 804,
});
assert.deepEqual(
  canvasExportDimensions(
    project("custom", { customAspectRatio: { width: 3, height: 2 } }),
    1080,
  ),
  { width: 1920, height: 1280 },
);
assert.deepEqual(
  canvasExportDimensions(
    project("custom", { customAspectRatio: { width: 1, height: 10 } }),
    1080,
  ),
  { width: 192, height: 1920 },
);
assert.deepEqual(
  canvasExportDimensions(
    project("custom", { customAspectRatio: { width: 10, height: 1 } }),
    2160,
  ),
  { width: 3840, height: 384 },
);
assert.deepEqual(
  canvasExportDimensions(
    project("custom", { customAspectRatio: { width: 3, height: 2 } }),
    0,
  ),
  { width: 1620, height: 1080 },
);
assert.deepEqual(
  canvasExportDimensions(
    project("source", { crop: { width: 0.5, height: 0.5 } }),
    0,
  ),
  { width: 960, height: 540 },
);
function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== "object") return [];
  return [node, ...nodes(node.props?.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  return node && typeof node === "object"
    ? text(node.props?.children)
    : typeof node === "string"
      ? node
      : "";
}
const host = {
  cursor: 0,
  slots: [],
  canvas: { aspectRatio: "16:9" },
  edits: 0,
};
function render() {
  current = host;
  host.cursor = 0;
  return Selector({
    canvas: host.canvas,
    onChange(patch) {
      host.canvas = { ...host.canvas, ...patch };
      host.edits++;
    },
  });
}
const button = (label) => {
  const all = nodes(render());
  return (
    all.find(
      (node) => node.type === "button" && node.props["aria-label"] === label,
    ) || all.find((node) => node.type === "button" && text(node) === label)
  );
};
button("画面比例").props.onClick();
assert.equal(
  nodes(render()).filter(
    (node) =>
      node.type === "button" && node.props["aria-pressed"] !== undefined,
  ).length,
  8,
);
button("自定义").props.onClick();
const field = (label) =>
  nodes(render()).find((node) => node.props["aria-label"] === label);
field("自定义比例宽").props.onChange({ target: { value: "3" } });
field("自定义比例高").props.onChange({ target: { value: "2" } });
nodes(render())
  .find((node) => node.type === "form")
  .props.onSubmit({ preventDefault() {} });
assert.deepEqual(host.canvas, {
  aspectRatio: "custom",
  customAspectRatio: { width: 3, height: 2 },
});
assert.equal(host.edits, 1, "apply ratio is one undoable edit");
field("自定义比例高").props.onChange({ target: { value: "0" } });
assert.equal(button("应用").props.disabled, true);
nodes(render())
  .find((node) => node.type === "form")
  .props.onSubmit({ preventDefault() {} });
assert.equal(host.edits, 1, "invalid input cannot mutate project");
button("4:3").props.onClick();
button("竖向").props.onClick();
assert.equal(host.canvas.aspectRatio, "3:4");
assert.deepEqual(
  host.canvas.customAspectRatio,
  { width: 3, height: 2 },
  "preset switches preserve custom pair",
);
button("关闭画布比例").props.onClick();
button("画面比例").props.onClick();
button("自定义").props.onClick();
assert.equal(field("自定义比例宽").props.value, "3");
assert.equal(field("自定义比例高").props.value, "2");
render().props.onKeyDown({ key: "Escape", stopPropagation() {} });
assert.equal(
  nodes(render()).some((node) => node.props.role === "dialog"),
  false,
);
const saved = JSON.parse(JSON.stringify(host.canvas));
assert.deepEqual(saved.customAspectRatio, { width: 3, height: 2 });
console.log(
  "Canvas ratio: input validation, preset orientation, real handlers, single edit, persistence and export geometry passed",
);
