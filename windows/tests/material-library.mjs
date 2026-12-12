// Run from windows/: node tests/material-library.mjs
// Execute real components and event handlers; browser/hooks are deterministic adapters.
import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
const listeners = new Map(),
  windowListeners = new Map(),
  storage = new Map();
globalThis.window = {
  innerWidth: 1000,
  innerHeight: 700,
  addEventListener(name, handler) {
    windowListeners.set(name, handler);
  },
  removeEventListener(name, handler) {
    if (windowListeners.get(name) === handler) windowListeners.delete(name);
  },
};
globalThis.document = {
  body: {},
  activeElement: null,
  addEventListener(name, handler) {
    listeners.set(name, handler);
  },
  removeEventListener(name, handler) {
    if (listeners.get(name) === handler) listeners.delete(name);
  },
};
globalThis.localStorage = {
  getItem: (key) => storage.get(key) || null,
  setItem: (key, value) => storage.set(key, value),
};
const jsx = (type, props) => ({ type, props: props || {} });
globalThis.__libraryHooks = {
  useState(initial) {
    const host = active,
      index = host.cursor++;
    if (!(index in host.slots))
      host.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      host.slots[index],
      (next) =>
        (host.slots[index] =
          typeof next === "function" ? next(host.slots[index]) : next),
    ];
  },
  useMemo(factory, deps) {
    const h = active, i = h.cursor++, previous = h.slots[i];
    if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) h.slots[i] = { value: factory(), deps };
    return h.slots[i].value;
  },
  useRef(initial) {
    const host = active,
      index = host.cursor++;
    return (host.slots[index] ??= { current: initial });
  },
  useEffect(fn, deps) {
    const host = active,
      index = host.cursor++,
      old = host.effectState.get(index);
    if (!old || !deps || deps.some((value, i) => value !== old.deps?.[i]))
      host.effects.push(() => {
        old?.cleanup?.();
        host.effectState.set(index, { deps, cleanup: fn() });
      });
  },
  jsx,
  jsxs: jsx,
  Fragment: "fragment",
  createPortal: (node) => node,
};
const icons = [
  "LayoutGrid", "List", "Film", "Image", "Video",
  "ChevronLeft", "Folder", "FolderInput", "FolderOpen", "FolderPlus", "Music",
  "ArrowDownWideNarrow",
  "ArrowUpWideNarrow",
  "Check",
  "FileVideo",
  "Info",
  "LoaderCircle",
  "PanelLeftClose",
  "Pencil",
  "Plus",
  "Trash2",
  "X",
];
const compiled = await build({
  entryPoints: ["src/MaterialLibrary.tsx"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  loader: { ".css": "empty" },
  plugins: [
    {
      name: "library-adapters",
      setup(builder) {
        builder.onResolve(
          { filter: /^(react|react\/jsx-runtime|react-dom|lucide-react)$/ },
          (args) => ({ path: args.path, namespace: "adapter" }),
        );
        builder.onLoad({ filter: /.*/, namespace: "adapter" }, (args) => ({
          contents:
            args.path === "lucide-react"
              ? icons.map((icon) => `export const ${icon}=props=>({type:"svg",props:{...props,icon:"${icon}"}});`).join("\n")
              : args.path === "react"
                ? "export const {useState,useRef,useEffect,useMemo}=globalThis.__libraryHooks;"
                : args.path === "react-dom"
                  ? "export const {createPortal}=globalThis.__libraryHooks;"
                  : "export const {jsx,jsxs,Fragment}=globalThis.__libraryHooks;",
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
  if (typeof node.type === "function")
    return node.type === api.MaterialLibraryCard
      ? [node]
      : nodes(node.type(node.props));
  return [node, ...nodes(node.props.children)];
}
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return typeof node.type === "function"
    ? node.type === api.MaterialLibraryCard
      ? node.props.item.name
      : text(node.type(node.props))
    : text(node.props.children);
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
function event(overrides = {}) {
  return {
    key: "",
    button: 0,
    detail: 0,
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
    ...overrides,
  };
}
function mount(overrides = {}, options = {}) {
  const host = {
    cursor: 0,
    slots: [],
    effects: [],
    effectState: new Map(),
    errors: [],
    renamed: [],
    appended: 0,
    deleted: 0,
    busy: false,
    selected: 0,
  };
  host.item = {
    id: "asset-a",
    name: "演示录制",
    duration: 10,
    thumbnail: "real-thumbnail.png",
    usedCount: 2,
    onAppend: async () => host.appended++,
    onRename: async (name) => {
      host.renamed.push(name);
      host.item.name = name;
    },
    onDelete: async () => host.deleted++,
    ...overrides,
  };
  host.render = () => {
    active = host;
    host.cursor = 0;
    host.effects = [];
    host.tree = api.MaterialLibraryCard({
      item: host.item,
      busy: host.busy,
      onError: (err) => host.errors.push(err),
      onSelect: () => host.selected++,
      exportIds: options.exportIds,
      onPointerDragStart: options.onPointerDragStart,
    });
    host.nodes = nodes(host.tree);
    for (const node of host.nodes)
      if (node.props.ref)
        node.props.ref.current = {
          focus() {},
          contains: (target) => target === node,
          querySelector: () => ({ focus() {} }),
        };
    host.effects.forEach((fn) => fn());
    return host;
  };
  host.button = (label) => {
    const node = host.nodes.find(
      (node) =>
        node.type === "button" &&
        (node.props["aria-label"] === label || text(node) === label),
    );
    assert.ok(node, `Missing button ${label}`);
    return node;
  };
  host.input = () => host.nodes.find((node) => node.type === "input");
  host.begin = () => {
    host.tree.props.onKeyDown(event({ key: "F2" }));
    host.render();
  };
  host.type = (value) => {
    host.input().props.onChange({ target: { value } });
    host.render();
  };
  host.key = (key) => {
    const e = event({ key });
    host.input().props.onKeyDown(e);
    return e;
  };
  host.menu = (x = 150, y = 100) => {
    host.tree.props.onContextMenu(event({ clientX: x, clientY: y }));
    host.render();
    return host.nodes.find((node) => node.props.role === "menu");
  };
  return host.render();
}
let count = 0;
async function check(name, run) {
  await run();
  count++;
  console.log(`PASS ${name}`);
}
await check(
  "compact card has preview/name/duration and numeric-only positive usage badge, with no persistent buttons",
  () => {
    const host = mount();
    assert.equal(
      host.nodes.find((node) => node.type === "img").props.src,
      "real-thumbnail.png",
    );
    assert.match(text(host.tree), /00:10.00/);
    const badge = host.nodes.find(
      (node) => node.props.className === "material-library-use-count",
    );
    assert.equal(text(badge), "2");
    assert.equal(host.nodes.filter((node) => node.type === "button").length, 0);
    assert.doesNotMatch(text(host.tree), /已使用|未加入|加入时间轴/);
    host.item.usedCount = 0;
    host.render();
    assert.equal(
      host.nodes.find(
        (node) => node.props.className === "material-library-use-count",
      ),
      undefined,
    );
  },
);
await check(
  "F2 enters inline rename and Enter saves a trimmed name once",
  async () => {
    const host = mount();
    host.begin();
    host.type("  新名称  ");
    const e = host.key("Enter");
    host.key("Enter");
    await settle();
    host.render();
    assert.deepEqual(host.renamed, ["新名称"]);
    assert.equal(host.input(), undefined);
    assert.ok(e.prevented && e.stopped);
  },
);
await check(
  "Escape cancels rename while empty names and failures retain editable drafts",
  async () => {
    const host = mount({
      onRename: async () => {
        throw Error("写入失败");
      },
    });
    host.begin();
    host.type(" ");
    host.key("Enter");
    host.render();
    assert.match(text(host.tree), /请输入素材名称/);
    host.type("保留草稿");
    host.key("Enter");
    await settle();
    host.render();
    assert.equal(host.input().props.value, "保留草稿");
    assert.match(text(host.tree), /写入失败/);
    assert.equal(host.errors.length, 1);
    host.key("Escape");
    host.render();
    assert.equal(host.input(), undefined);
  },
);
await check(
  "preview double-click does not append, name double-click still renames",
  async () => {
    const host = mount();
    host.tree.props.onDoubleClick?.(event());
    await settle();
    assert.equal(host.appended, 0);
    const e = event();
    host.nodes
      .find((node) => node.props.className === "material-library-name")
      .props.onDoubleClick(e);
    host.render();
    assert.ok(e.stopped);
    assert.ok(host.input());
    assert.equal(host.appended, 0);
  },
);
await check(
  "drag emits only library item identity and display text, never file paths",
  () => {
    const host = mount(),
      data = new Map(),
      transfer = { setData: (key, value) => data.set(key, value) };
    host.tree.props.onDragStart(event({ dataTransfer: transfer }));
    assert.equal(transfer.effectAllowed, "copy");
    assert.deepEqual(
      [...data],
      [
        [api.libraryItemMime, "asset-a"],
        ["text/plain", "演示录制"],
      ],
    );
    host.busy = true;
    host.render();
    const e = event({ dataTransfer: transfer });
    host.tree.props.onDragStart(e);
    assert.ok(e.prevented);
    assert.equal(host.tree.props.draggable, false);
  },
);
await check(
  "context menu exposes four actions and stays inside lower-right viewport bounds",
  () => {
    const host = mount(),
      menu = host.menu(999, 699);
    assert.deepEqual(menu.props.style, { left: 802, top: 530 });
    assert.deepEqual(
      host.nodes.filter((n) => n.props.role === "menuitem").map(text),
      ["加入时间轴", "重命名F2", "删除", "媒体属性"],
    );
    assert.ok(host.selected > 0);
    const e = event({ key: "Escape" });
    menu.props.onKeyDown(e);
    host.render();
    assert.ok(e.stopped && e.prevented);
    assert.equal(
      host.nodes.find((n) => n.props.role === "menu"),
      undefined,
    );
  },
);
await check(
  "click outside closes menu while clicks inside keep it open",
  () => {
    const host = mount(),
      menu = host.menu();
    listeners.get("pointerdown")({ target: menu });
    host.render();
    assert.ok(host.nodes.find((n) => n.props.role === "menu"));
    listeners.get("pointerdown")({ target: {} });
    host.render();
    assert.equal(
      host.nodes.find((n) => n.props.role === "menu"),
      undefined,
    );
  },
);
await check(
  "menu append/delete delegate and errors do not remove the card",
  async () => {
    const host = mount({
      onDelete: async () => {
        throw Error("删除失败");
      },
    });
    host.menu();
    host.button("加入时间轴").props.onClick();
    await settle();
    host.render();
    assert.equal(host.appended, 1);
    host.menu();
    host.button("删除").props.onClick();
    await settle();
    host.render();
    assert.match(text(host.tree), /删除失败/);
    assert.equal(host.errors.length, 1);
    assert.match(text(host.tree), /演示录制/);
  },
);
await check(
  "busy blocks all mutations but still offers read-only media properties",
  () => {
    const host = mount();
    host.busy = true;
    host.render();
    host.begin();
    assert.equal(host.input(), undefined);
    host.menu();
    const actions = host.nodes.filter((n) => n.props.role === "menuitem");
    assert.ok(actions.slice(0, 3).every((n) => n.props.disabled));
    assert.ok(!actions[3].props.disabled);
  },
);
await check(
  "media properties use real callback values and unknown fields are dashes",
  async () => {
    const host = mount({
      onProperties: async () => ({
        name: "真实媒体",
        path: "D:/video.mp4",
        duration: 10,
        width: 1920,
        height: 1080,
        fps: 29.97,
        sizeBytes: 1048576,
        videoCodec: "h264",
        audioCodec: null,
      }),
    });
    host.menu();
    host.button("媒体属性").props.onClick();
    host.render();
    assert.match(text(host.tree), /正在读取媒体信息/);
    await settle();
    host.render();
    assert.match(text(host.tree), /D:\/video.mp4/);
    assert.match(text(host.tree), /1920 × 1080/);
    assert.match(text(host.tree), /29.97 fps/);
    assert.match(text(host.tree), /1.0 MB/);
    assert.match(text(host.tree), /音频编码—/);
    host.button("关闭媒体属性").props.onClick();
    host.render();
    assert.equal(
      host.nodes.find((n) => n.props.role === "dialog"),
      undefined,
    );
  },
);
await check(
  "closing properties prevents a late request from reopening the dialog",
  async () => {
    let complete;
    const host = mount({
      onProperties: () => new Promise((resolve) => (complete = resolve)),
    });
    host.menu();
    host.button("媒体属性").props.onClick();
    host.render();
    host.button("关闭媒体属性").props.onClick();
    complete({ videoCodec: "h264" });
    await settle();
    host.render();
    assert.equal(
      host.nodes.find((n) => n.props.role === "dialog"),
      undefined,
    );
  },
);
await check(
  "property fetch error is visible without invented codec values",
  async () => {
    const host = mount({
      onProperties: async () => {
        throw Error("媒体文件不存在");
      },
    });
    host.menu();
    host.button("媒体属性").props.onClick();
    await settle();
    host.render();
    assert.match(text(host.tree), /媒体文件不存在/);
    assert.match(text(host.tree), /视频编码—/);
    assert.equal(host.errors.length, 1);
  },
);
await check(
  "sorting is stable, supports descending order, and leaves unknown durations last",
  () => {
    const items = [
      { id: "a", name: "素材 10", duration: 10 },
      { id: "b", name: "素材 2", duration: 2 },
      { id: "c", name: "未知" },
    ];
    const sorted = (sort, descending = false) =>
      api
        .sortLibraryItems(items, { previewSize: 96, sort, descending })
        .map((item) => item.id);
    assert.deepEqual(sorted("import"), ["a", "b", "c"]);
    assert.deepEqual(sorted("import", true), ["c", "b", "a"]);
    assert.deepEqual(sorted("duration"), ["b", "a", "c"]);
    assert.deepEqual(sorted("duration", true), ["a", "b", "c"]);
    assert.deepEqual(
      api
        .sortLibraryItems(items.slice(0, 2), {
          sort: "name",
          descending: false,
        })
        .map((i) => i.id),
      ["b", "a"],
    );
    assert.deepEqual(
      items.map((i) => i.id),
      ["a", "b", "c"],
    );
  },
);
await check(
  "preferences validate persisted data and recover from corrupt storage",
  () => {
    storage.set(
      api.libraryPreferencesKey,
      JSON.stringify({ previewSize: 160, sort: "duration", descending: true }),
    );
    assert.deepEqual(api.readLibraryPreferences(), {
      view: "icons",
      previewSize: 144,
      sort: "duration",
      descending: true,
    });
    storage.set(api.libraryPreferencesKey, "bad json");
    assert.deepEqual(api.readLibraryPreferences(), {
      view: "icons",
      previewSize: 144,
      sort: "import",
      descending: false,
    });
    assert.equal(
      api.normalizeLibraryPreferences({ previewSize: 999 }).previewSize,
      192,
    );
    assert.equal(
      api.normalizeLibraryPreferences({ previewSize: 0 }).previewSize,
      96,
    );
  },
);
await check(
  "library controls persist size presets/sort/direction and never expose a folding control",
  () => {
    storage.clear();
    const host = { cursor: 0, slots: [], effects: [], effectState: new Map() };
    let closed = 0;
    function render() {
      active = host;
      host.cursor = 0;
      host.effects = [];
      const tree = api.default({
        items: [],
        busy: false,
        onClose: () => closed++,
        onError() {},
      });
      return { tree, nodes: nodes(tree) };
    }
    let view = render();
    assert.match(text(view.tree), /还没有素材/);
    view.nodes.find((n) => n.props["aria-label"] === "素材预览尺寸").props.onChange({ target: { value: "144" } });
    view = render();
    view.nodes
      .find((n) => n.props["aria-label"] === "素材排序")
      .props.onChange({ target: { value: "name" } });
    view = render();
    view.nodes
      .find((n) => n.props["aria-label"] === "切换为降序")
      .props.onClick();
    view = render();
    assert.deepEqual(JSON.parse(storage.get(api.libraryPreferencesKey)), {
      view: "icons",
      previewSize: 144,
      sort: "name",
      descending: true,
    });
    assert.equal(view.tree.props.style["--material-preview-size"], "144px");
    assert.equal(
      view.nodes.find((n) => n.props["aria-label"] === "折叠素材库"),
      undefined,
    );
    assert.equal(view.nodes.find(n => n.type === "input" && n.props.type === "range").props.value, 144);
    view.nodes.find(n=>n.props["aria-label"]==="列表视图").props.onClick();
    view=render();
    assert.equal(view.nodes.find(n=>n.props.role==="listbox").props["data-view"],"list");
    assert.equal(api.readLibraryPreferences().view,"list");
    view.nodes.find(n=>n.props["aria-label"]==="图标视图").props.onClick();
    assert.equal(api.readLibraryPreferences().view,"icons");
    assert.equal(closed, 0);
  },
);
await check(
  "pointer drag delegates identity/event and replaces native HTML dragging",
  () => {
    const calls = [];
    const host = mount(
      {},
      { onPointerDragStart: (...args) => calls.push(args) },
    );
    const e = event({ target: { closest: () => null } });
    host.tree.props.onPointerDown(e);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "asset-a");
    assert.equal(calls[0][1], e);
    assert.equal(typeof calls[0][2], "function");
    assert.equal(host.tree.props.draggable, false);
    const native = event();
    host.tree.props.onDragStart(native);
    assert.ok(native.prevented);
    assert.equal(mount().tree.props.draggable, true);
  },
);
await check(
  "pointer drag excludes busy/editing/right-button and interactive descendants",
  () => {
    const calls = [],
      host = mount({}, { onPointerDragStart: (...args) => calls.push(args) });
    const pointer = (target) => event({ target: { closest: () => target } });
    host.tree.props.onPointerDown(
      event({ button: 2, target: { closest: () => null } }),
    );
    for (const role of ["input", "button", "menu", "dialog"])
      host.tree.props.onPointerDown(pointer({ role }));
    host.busy = true;
    host.render();
    host.tree.props.onPointerDown(pointer(null));
    host.busy = false;
    host.render();
    host.begin();
    host.tree.props.onPointerDown(pointer(null));
    assert.equal(calls.length, 0);
  },
);
await check(
  "only threshold-confirmed drags suppress the following click and both double-click paths",
  async () => {
    const callbacks = [],
      host = mount(
        {},
        {
          onPointerDragStart: (_id, _event, onDragged) =>
            callbacks.push(onDragged),
        },
      );
    const pointer = () => event({ target: { closest: () => null } });
    host.tree.props.onPointerDown(pointer());
    host.tree.props.onClick(event());
    assert.equal(host.selected, 1);
    callbacks[0]();
    const click = event(),
      double = event(),
      nameDouble = event();
    host.tree.props.onClick(click);
    host.tree.props.onDoubleClickCapture(double);
    host.nodes
      .find((n) => n.props.className === "material-library-name")
      .props.onDoubleClick(nameDouble);
    await settle();
    host.render();
    assert.equal(host.selected, 1);
    assert.equal(host.appended, 0);
    assert.equal(host.input(), undefined);
    assert.ok(
      click.prevented &&
        click.stopped &&
        double.prevented &&
        double.stopped &&
        nameDouble.prevented,
    );
    host.tree.props.onPointerDown(pointer());
    host.tree.props.onClick(event());
    assert.equal(host.selected, 2);
    callbacks[0](); // A stale drag completion must not suppress the new pointer session.
    host.tree.props.onDoubleClick?.(event());
    await settle();
    assert.equal(host.appended, 0);
    host.nodes.find((n) => n.props.className === "material-library-name").props.onDoubleClick(event());
    host.render();
    assert.ok(host.input());
  },
);
await check(
  "post-drag suppression does not block F2 or context-menu commands",
  () => {
    let dragged;
    const host = mount(
      {},
      { onPointerDragStart: (_id, _event, onDragged) => (dragged = onDragged) },
    );
    host.tree.props.onPointerDown(event({ target: { closest: () => null } }));
    dragged();
    host.menu();
    assert.ok(host.nodes.find((n) => n.props.role === "menu"));
    host.begin();
    assert.ok(host.input());
  },
);
await check(
  "drag suppression never captures portalled menu/dialog or inline input clicks",
  () => {
    let dragged;
    const host = mount(
      {},
      { onPointerDragStart: (_id, _event, onDragged) => (dragged = onDragged) },
    );
    host.tree.props.onPointerDown(event({ target: { closest: () => null } }));
    dragged();
    for (const role of ["menu", "dialog", "input"]) {
      const e = event({ target: { closest: () => ({ role }) } });
      host.tree.props.onClickCapture(e);
      assert.ok(!e.prevented && !e.stopped);
    }
  },
);
function mountLibrary(overrides = {}) {
  const host = {
    cursor: 0,
    slots: [],
    effects: [],
    effectState: new Map(),
    deleted: [],
    errors: [],
  };
  host.props = {
    items: ["a", "b", "c", "d"].map((id) => ({
      id,
      name: id,
      onAppend: async () => {},
      onRename: async () => {},
      onDelete: async () =>
        assert.fail("batch deletion should use parent callback"),
    })),
    busy: false,
    onError: (error) => host.errors.push(error),
    onDeleteItems: async (ids) => host.deleted.push(ids),
    ...overrides,
  };
  host.render = () => {
    active = host;
    host.cursor = 0;
    host.effects = [];
    host.tree = api.default({ ...host.props, ...api.useLibraryWidth() });
    host.nodes = nodes(host.tree);
    host.effects.forEach((fn) => fn());
    return host;
  };
  host.card = (id) =>
    host.nodes.find(
      (node) =>
        node.type === api.MaterialLibraryCard && node.props.item.id === id,
    );
  host.select = (id, modifiers = {}, reason = "click") => {
    host.card(id).props.onSelect(modifiers, reason);
    host.render();
  };
  host.selected = () =>
    host.nodes
      .filter(
        (node) => node.type === api.MaterialLibraryCard && node.props.selected,
      )
      .map((node) => node.props.item.id);
  host.key = (key = "Delete", options = {}) => {
    const e = event({ key, target: { closest: () => null }, ...options });
    host.tree.props.onKeyDown(e);
    host.render();
    return e;
  };
  host.resizer = () =>
    host.nodes.find((node) => node.props.role === "separator");
  return host.render();
}
await check(
  "Ctrl and Shift select library items in visible sorted order while context keeps multi-selection",
  () => {
    storage.clear();
    const host = mountLibrary();
    host.select("a");
    host.select("c", { ctrlKey: true });
    assert.deepEqual(host.selected(), ["a", "c"]);
    host.select("d", { shiftKey: true });
    assert.deepEqual(host.selected(), ["c", "d"]);
    host.select("a", { ctrlKey: true, shiftKey: true });
    assert.deepEqual(host.selected(), ["a", "b", "c", "d"]);
    host.select("c", {}, "context");
    assert.equal(host.selected().length, 4);
    host.select("c", { ctrlKey: true });
    assert.deepEqual(host.selected(), ["a", "b", "d"]);
    const sorted = api.selectLibraryItems(
      { ids: ["d"], anchor: "d" },
      "b",
      ["d", "c", "b", "a"],
      { shiftKey: true },
    );
    assert.deepEqual(sorted.ids, ["d", "c", "b"]);
  },
);
await check(
  "pointer focus cannot erase Ctrl-click multi-selection before the click event",
  () => {
    const calls = [],
      host = mount();
    host.tree.props.onPointerDown(event({ target: { closest: () => null } }));
    host.tree.props.onFocus();
    assert.equal(host.selected, 0);
    host.tree.props.onClick(event({ ctrlKey: true }));
    assert.equal(host.selected, 1);
  },
);
await check(
  "Delete batches selected library IDs once and stops timeline deletion",
  async () => {
    let release;
    const host = mountLibrary({
      onDeleteItems: (ids) => {
        host.deleted.push(ids);
        return new Promise((resolve) => (release = resolve));
      },
    });
    host.select("a");
    host.select("c", { ctrlKey: true });
    const e = host.key();
    host.key();
    assert.ok(e.prevented && e.stopped);
    assert.deepEqual(host.deleted, [["a", "c"]]);
    assert.ok(host.card("b").props.busy);
    release();
    await settle();
    host.render();
    assert.ok(!host.card("b").props.busy);
  },
);
await check(
  "Delete ignores text editing, key repeat and busy state; rejection keeps selection",
  async () => {
    const host = mountLibrary({
      onDeleteItems: async () => {
        throw Error("项目写入失败");
      },
    });
    host.select("b");
    host.key("Delete", { target: { closest: () => ({ tag: "input" }) } });
    host.key("Delete", { repeat: true });
    assert.equal(host.errors.length, 0);
    host.props.busy = true;
    host.render();
    host.key();
    await settle();
    assert.equal(host.errors.length, 0);
    host.props.busy = false;
    host.render();
    host.key();
    await settle();
    host.render();
    assert.equal(host.errors.length, 1);
    assert.deepEqual(host.selected(), ["b"]);
  },
);
await check(
  "context deletion uses the same batch callback and missing selections are excluded",
  async () => {
    const host = mountLibrary();
    host.select("a");
    host.select("b", { ctrlKey: true });
    await host.card("b").props.onDeleteSelected();
    assert.deepEqual(host.deleted, [["a", "b"]]);
    host.props.items = host.props.items.filter((item) => item.id !== "a");
    host.render();
    host.key();
    await settle();
    assert.deepEqual(host.deleted[1], ["b"]);
  },
);
await check(
  "stored width applies on first render and survives temporary viewport limits",
  () => {
    storage.clear();
    window.innerWidth = 1440;
    storage.set(api.libraryWidthKey, "480");
    const host = mountLibrary();
    assert.equal(host.tree.props.style.width, "480px");
    window.innerWidth = 1000;
    windowListeners.get("resize")();
    host.render();
    assert.equal(host.tree.props.style.width, "250px");
    assert.equal(storage.get(api.libraryWidthKey), "480");
    window.innerWidth = 1440;
    windowListeners.get("resize")();
    host.render();
    assert.equal(host.tree.props.style.width, "480px");
  },
);
await check(
  "resize handle updates width through capture, clamps bounds, and supports keyboard",
  () => {
    storage.clear();
    window.innerWidth = 1440;
    const host = mountLibrary();
    let capture = false;
    const target = {
      setPointerCapture() {
        capture = true;
      },
      hasPointerCapture() {
        return capture;
      },
      releasePointerCapture() {
        capture = false;
      },
    };
    host
      .resizer()
      .props.onPointerDown(
        event({ button: 0, clientX: 240, pointerId: 1, currentTarget: target }),
      );
    host.resizer().props.onPointerMove(event({ clientX: 1000 }));
    host.render();
    assert.equal(host.tree.props.style.width, "560px");
    host.resizer().props.onPointerUp({ pointerId: 1, currentTarget: target });
    assert.equal(capture, false);
    host.resizer().props.onPointerMove(event({ clientX: -100 }));
    host.render();
    assert.equal(host.tree.props.style.width, "560px");
    host.resizer().props.onKeyDown(event({ key: "Home" }));
    host.render();
    assert.equal(host.tree.props.style.width, "220px");
    host
      .resizer()
      .props.onKeyDown(event({ key: "ArrowRight", shiftKey: true }));
    host.render();
    assert.equal(host.tree.props.style.width, "260px");
    window.innerWidth = 1000;
  },
);
await check(
  "Windows-style rename has no confirm/cancel buttons and blur commits without duplicate Enter writes",
  async () => {
    let release;
    const host = mount({
      onRename: async (name) => {
        host.renamed.push(name);
        await new Promise((resolve) => (release = resolve));
      },
    });
    host.begin();
    assert.equal(host.nodes.filter((n) => n.type === "button").length, 0);
    host.type("失焦保存");
    host.input().props.onBlur();
    host.key("Enter");
    host.input().props.onBlur();
    assert.deepEqual(host.renamed, ["失焦保存"]);
    release();
    await settle();
    host.render();
    assert.equal(host.input(), undefined);
  },
);
await check(
  "Escape cancels even when focusing the card synchronously blurs the old input",
  async () => {
    const host = mount();
    host.begin();
    host.type("取消草稿");
    const input = host.input();
    host.key("Escape");
    input.props.onBlur();
    await settle();
    host.render();
    assert.deepEqual(host.renamed, []);
    assert.equal(host.input(), undefined);
  },
);
await check(
  "blank or failed blur keeps rename editable and IME Enter never submits",
  async () => {
    const host = mount({
      onRename: async () => {
        throw Error("无法保存名称");
      },
    });
    host.begin();
    host.type(" ");
    host.input().props.onBlur();
    host.render();
    assert.ok(host.input());
    assert.match(text(host.tree), /请输入素材名称/);
    host.type("中文名称");
    host
      .input()
      .props.onKeyDown(
        event({ key: "Enter", nativeEvent: { isComposing: true } }),
      );
    assert.equal(host.errors.length, 0);
    host.input().props.onBlur();
    await settle();
    host.render();
    assert.equal(host.input().props.value, "中文名称");
    assert.match(text(host.tree), /无法保存名称/);
    assert.equal(host.errors.length, 1);
  },
);
await check("folders preview their contents and the timeline directory contains only saved objects", () => {
  const folderId="system-timelines";
  const host=mountLibrary({items:[{id:"seq",name:"Sequence",folderId,thumbnail:"cover.png",timeline:true}],
    folders:[{id:folderId,name:"时间轨道"}]});
  const folder=nodes(host.tree).find(n=>n.props["data-library-folder"]===folderId);
  assert.equal(nodes(folder).find(n=>n.type==="img").props.src,"cover.png");
  folder.props.onDoubleClick();
  host.render();
  assert.doesNotMatch(text(host.tree),/从当前时间轴创建/);
  assert.equal(host.card("seq").props.item.thumbnail,"cover.png");
});
await check("context export includes only selected timelines and resets on an outside right click",()=>{
  const calls=[];
  const track=id=>({id,name:id,timeline:true,onExport:ids=>calls.push(ids)});
  const host=mountLibrary({items:[track("a"),track("b"),track("c"),{id:"video",name:"video"}]});
  host.select("a");host.select("b",{ctrlKey:true});host.select("video",{ctrlKey:true});
  function run(id,label){
    host.select(id,{},"context");
    const props=host.card(id).props;
    const card=mount(props.item,{exportIds:props.exportIds});
    card.menu();
    card.nodes.find(n=>n.props.role==="menuitem"&&text(n).includes(label)).props.onClick();
  }
  run("b","导出所选时间轨道");
  run("c","导出此时间轨道");
  assert.deepEqual(calls,[["a","b"],["c"]]);
});
await check("timeline reveal opens the asset folder, selects and focuses its card", () => {
  const callbacks = new Map(); let seq = 0, focused = 0, scrolled = 0;
  globalThis.requestAnimationFrame = fn => { callbacks.set(++seq, fn); return seq; };
  globalThis.cancelAnimationFrame = id => callbacks.delete(id);
  document.querySelectorAll = () => [{ dataset: {materialId:"target"}, focus(){focused++;}, scrollIntoView(){scrolled++;} }];
  const host = mountLibrary({ items:[{id:"target",name:"Nested",folderId:"sequences"}], folders:[{id:"sequences",name:"时间轨道"}],
    revealRequest:{id:"target",nonce:1} });
  host.render(); for(const fn of callbacks.values()) fn(); callbacks.clear();
  assert.deepEqual(host.selected(),["target"]); assert.match(text(host.tree),/时间轨道/);
  assert.equal(focused,1);assert.equal(scrolled,1);
  host.props.revealRequest={id:"target",nonce:2};host.render();
  for(const fn of callbacks.values())fn();
  assert.equal(focused,2,"repeated reveal focuses again");
});
delete globalThis.__libraryHooks;
await check("timeline card opens for editing and keeps the duration inside its preview", async () => {
  let opened=0;
  const host=mount({timeline:true,onOpen:async()=>{opened++;}});
  host.tree.props.onDoubleClick(event());
  await settle();
  assert.equal(opened,1);
  assert.equal(host.appended,0);
  const preview=host.nodes.find(n=>n.props.className==="material-library-thumbnail");
  assert.ok(nodes(preview).some(n=>n.props.className==="material-library-duration"));
  assert.ok(nodes(preview).some(n=>n.props.className==="material-kind-mark" && n.props.icon==="Film"));
});
await check("larger default keeps previous sorting and respects a subsequent small size",()=>{
  storage.clear();
  storage.set("dogsc.material-library.v1",JSON.stringify({view:"list",sort:"name",previewSize:96}));
  assert.deepEqual(api.readLibraryPreferences(),{view:"list",sort:"name",previewSize:144,descending:false});
  storage.set(api.libraryPreferencesKey,JSON.stringify({previewSize:96}));
  assert.equal(api.readLibraryPreferences().previewSize,96);
});
console.log(`PASS: ${count} material library component regressions.`);
