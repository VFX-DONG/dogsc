// Run from windows/: node tests/capture-configuration.mjs
// Executes the production hook with deterministic React hook slots and deferred
// native promises. Events and responses can arrive in either order.
import assert from "node:assert/strict";
import { build } from "esbuild";
let active;
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
};
const tick = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
globalThis.__captureMocks = {
  react: {
    useState(value) {
      const host = active,
        index = host.cursor++;
      if (!(index in host.slots)) host.slots[index] = value;
      return [
        host.slots[index],
        (next) => {
          host.slots[index] =
            typeof next === "function" ? next(host.slots[index]) : next;
          host.commits.push({ index, value: host.slots[index] });
        },
      ];
    },
    useRef(value) {
      const host = active,
        index = host.cursor++;
      if (!(index in host.slots)) host.slots[index] = { current: value };
      return host.slots[index];
    },
    useEffect(effect) {
      const host = active,
        index = host.cursor++;
      if (!(index in host.slots)) {
        host.slots[index] = true;
        host.effects.push(effect);
      }
    },
  },
  invoke(name, args) {
    const pending = deferred();
    active.trace.push(`invoke:${name}`);
    active.calls.push({ name, args, ...pending });
    return pending.promise;
  },
  async listen(name, handler) {
    const host = active;
    host.trace.push(`listen:${name}`);
    host.listeners.set(name, handler);
    return () => host.listeners.delete(name);
  },
};
const compiled = await build({
  entryPoints: ["src/useCaptureConfiguration.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [
    {
      name: "deterministic-native-hooks",
      setup(build) {
        build.onResolve(
          {
            filter: /^(react|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/,
          },
          (args) => ({ path: args.path, namespace: "mock" }),
        );
        build.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
          contents:
            args.path === "react"
              ? "export const {useState,useRef,useEffect}=globalThis.__captureMocks.react;"
              : args.path.endsWith("core")
                ? "export const invoke=globalThis.__captureMocks.invoke;"
                : "export const listen=globalThis.__captureMocks.listen;",
        }));
      },
    },
  ],
});
const { default: useCaptureConfiguration } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString("base64")}`
);
const sources = [
  {
    id: "primary",
    kind: "display",
    name: "主显示器",
    width: 1920,
    height: 1080,
  },
  {
    id: "secondary",
    kind: "display",
    name: "第二显示器",
    width: 1920,
    height: 1080,
  },
  { id: "window:42", kind: "window", name: "窗口", width: 800, height: 600 },
];
const devices = [
  { id: "mic", kind: "audio", name: "Microphone A" },
  { id: "camera", kind: "video", name: "Camera A" },
];
const base = {
  sourceId: "window:42",
  sourceKind: "window",
  fps: 30,
  systemAudio: true,
  microphone: "Microphone A",
  camera: "Camera A",
};
async function mount(initialize = true) {
  const host = {
    slots: [],
    cursor: 0,
    commits: [],
    calls: [],
    trace: [],
    listeners: new Map(),
    effects: [],
    errors: [],
  };
  active = host;
  host.render = () => {
    active = host;
    host.cursor = 0;
    host.hook = useCaptureConfiguration(true, initialize, (error) =>
      host.errors.push(error),
    );
    return host.hook;
  };
  host.render();
  const cleanups = host.effects.map((effect) => effect());
  host.cleanup = async () => {
    cleanups.forEach((cleanup) => cleanup?.());
    await tick();
  };
  host.emit = (name, payload) => {
    active = host;
    host.listeners.get(name)?.({ payload });
  };
  host.refreshCalls = (offset) => {
    const calls = host.calls.slice(offset);
    return {
      sources: calls.find((call) => call.name === "list_capture_sources"),
      devices: calls.find((call) => call.name === "list_capture_devices"),
      stored: calls.find((call) => call.name === "get_capture_settings"),
    };
  };
  host.replyRefresh = async (stored, offset = 0) => {
    const calls = host.refreshCalls(offset);
    calls.sources.resolve(sources);
    calls.devices.resolve(devices);
    calls.stored.resolve(stored);
    await tick();
  };
  await tick();
  return host;
}
let passed = 0;
async function check(name, action) {
  await action();
  passed++;
  console.log(`PASS ${name}`);
}

await check("listeners are ready before the initial native reads", async () => {
  const host = await mount();
  assert.equal(host.trace[0], "listen:capture-settings-changed");
  assert.equal(host.trace[1], "invoke:list_capture_sources");
  await host.replyRefresh(base);
  assert.deepEqual(host.render().config, base);
  assert.equal(host.render().ready, true);
  await host.cleanup();
});
await check(
  "an old stored response cannot overwrite a newer configuration event",
  async () => {
    const host = await mount();
    const latest = {
      ...base,
      sourceId: "secondary",
      sourceKind: "display",
      camera: null,
    };
    host.emit("capture-settings-changed", latest);
    await host.replyRefresh(base);
    assert.deepEqual(host.render().config, latest);
    assert.equal(host.hook.sources.length, 3);
    assert.equal(host.hook.ready, true);
    await host.cleanup();
  },
);
await check(
  "a late update reply cannot overwrite a newer cross-window event",
  async () => {
    const host = await mount();
    await host.replyRefresh(base);
    const oldUpdate = { ...base, microphone: null };
    const pending = host.hook.update(oldUpdate);
    const call = host.calls.at(-1);
    const latest = { ...base, microphone: null, camera: null };
    host.emit("capture-settings-changed", latest);
    call.resolve(oldUpdate);
    await pending;
    assert.deepEqual(host.render().config, latest);
    await host.cleanup();
  },
);
await check(
  "late refreshes preserve the latest device list and configuration",
  async () => {
    const host = await mount();
    await host.replyRefresh(base);
    const oldOffset = host.calls.length,
      older = host.hook.refresh();
    const newOffset = host.calls.length,
      newer = host.hook.refresh();
    const latest = { ...base, sourceId: "secondary", sourceKind: "display" };
    await host.replyRefresh(latest, newOffset);
    await newer;
    await host.replyRefresh(base, oldOffset);
    await older;
    assert.deepEqual(host.render().config, latest);
    await host.cleanup();
  },
);
await check(
  "native selection is authoritative and an automatic window match is never rewritten as a region",
  async () => {
    const host = await mount();
    await host.replyRefresh(base);
    const selection = host.hook.selectRegion("secondary");
    const open = host.calls.at(-1);
    assert.equal(open.name, "open_region_selector");
    assert.deepEqual(open.args, { sourceId: "secondary" });
    assert.equal(
      host.render().config.sourceId,
      "window:42",
      "opening/canceling a selector must not change capture",
    );
    open.resolve();
    await selection;
    const region = { x: 1920, y: 50, width: 640, height: 360 };
    host.emit("region-selected", region);
    const matched = { ...base, sourceId: "window:84", sourceKind: "window" };
    host.emit("capture-settings-changed", matched);
    await tick();
    assert.deepEqual(host.render().config, matched);
    const count = host.calls.length;
    host.emit("region-selected", region);
    assert.equal(
      host.calls.length,
      count,
      "legacy region events must not overwrite a classified source",
    );
    await host.cleanup();
  },
);
await check(
  "failed region opening clears pending selection and keeps prior settings",
  async () => {
    const host = await mount();
    await host.replyRefresh(base);
    const failed = host.hook.selectRegion("secondary");
    host.calls.at(-1).reject(new Error("monitor unavailable"));
    await assert.rejects(failed, /monitor unavailable/);
    const count = host.calls.length;
    host.emit("region-selected", { x: 0, y: 0, width: 100, height: 100 });
    assert.equal(host.calls.length, count);
    assert.deepEqual(host.render().config, base);
    await host.cleanup();
  },
);
await check(
  "a passive editor window never applies another window’s region result",
  async () => {
    const host = await mount(false);
    await host.replyRefresh(base);
    const count = host.calls.length;
    host.emit("region-selected", { x: 0, y: 0, width: 100, height: 100 });
    assert.equal(host.calls.length, count);
    await host.cleanup();
  },
);
await check(
  "first use enables available audio/camera and system sound without inventing devices",
  async () => {
    const host = await mount();
    await host.replyRefresh(null);
    const save = host.calls.at(-1);
    assert.equal(save.name, "set_capture_settings");
    assert.deepEqual(save.args.settings, {
      sourceId: "primary",
      sourceKind: "display",
      fps: 30,
      systemAudio: true,
      microphone: "Microphone A",
      camera: "Camera A",
    });
    save.resolve(save.args.settings);
    await tick();
    assert.deepEqual(host.render().config, save.args.settings);
    await host.cleanup();
    const empty = await mount();
    const requests = empty.refreshCalls(0);
    requests.sources.resolve(sources);
    requests.devices.resolve([]);
    requests.stored.resolve(null);
    await tick();
    const noDevices = empty.calls.at(-1);
    assert.equal(noDevices.args.settings.microphone, null);
    assert.equal(noDevices.args.settings.camera, null);
    noDevices.resolve(noDevices.args.settings);
    await tick();
    await empty.cleanup();
  },
);
await check(
  "unmount cancels stale initialization results and removes subscriptions",
  async () => {
    const host = await mount();
    await host.cleanup();
    const commits = host.commits.length;
    await host.replyRefresh(base);
    assert.equal(host.commits.length, commits);
    assert.equal(host.listeners.size, 0);
    assert.deepEqual(host.errors, []);
  },
);
delete globalThis.__captureMocks;
console.log(`PASS: ${passed} capture configuration async regression checks.`);
