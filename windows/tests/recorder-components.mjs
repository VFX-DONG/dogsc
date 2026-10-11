// Run from windows/: node tests/recorder-components.mjs
// Exercises production components with React's renderer, without a browser,
// native API stubs, test-only UI props, or additional test dependencies.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

const compiled = await build({
  stdin: {
    contents: `export {default as RecorderPanel, RecorderSettingsList} from './src/RecorderPanel';
      export {default as ProjectChooser} from './src/ProjectChooser';
      export {createElement} from 'react';
      export {renderToStaticMarkup} from 'react-dom/server';`,
    resolveDir: process.cwd(),
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
  loader: { ".css": "empty" },
});
const loaded = { exports: {} };
new Function("require", "module", "exports", compiled.outputFiles[0].text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports,
);
const {
  RecorderPanel,
  RecorderSettingsList,
  ProjectChooser,
  createElement,
  renderToStaticMarkup,
} = loaded.exports;
const render = (component, props) =>
  renderToStaticMarkup(createElement(component, props));
const plain = (html) =>
  html
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
const buttons = (html) =>
  [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(
    ([, attributes, body]) => ({ attributes, text: plain(body) }),
  );
const button = (html, label) => {
  const found = buttons(html).find(
    (item) =>
      item.text === label || item.attributes.includes(`aria-label="${label}"`),
  );
  assert.ok(found, `Expected button: ${label}`);
  return found;
};
const disabled = (item) => /\bdisabled(?:=|\s|$)/.test(item.attributes);
const noop = () => {};
const config = {
  sourceId: "primary",
  sourceKind: "display",
  fps: 30,
  systemAudio: true,
  microphone: "Microphone A",
  camera: "Camera A",
};
const sources = [
  {
    id: "primary",
    kind: "display",
    name: "主显示器",
    width: 1920,
    height: 1080,
  },
  {
    id: "window:42",
    kind: "window",
    name: "演示窗口",
    width: 800,
    height: 600,
  },
];
const devices = [
  { id: "mic-a", kind: "audio", name: "Microphone A" },
  { id: "cam-a", kind: "video", name: "Camera A" },
];
const base = {
  config,
  sources,
  devices,
  recording: false,
  paused: false,
  elapsed: 0,
  onConfigChange: noop,
  onStart: noop,
  onPauseToggle: noop,
  onStop: noop,
  onMarker: noop,
  onMemo: noop,
  onClose: noop,
  onRegionSelect: noop,
};
let passed = 0;
function check(name, run) {
  run();
  passed++;
  console.log(`PASS ${name}`);
}

check("start, pause, resume and end use the same red action treatment", () => {
  const idle = render(RecorderPanel, base);
  assert.match(button(idle, "开始").attributes, /recorder-record-control/);
  for (const paused of [false, true]) {
    const html = render(RecorderPanel, { ...base, recording: true, paused });
    assert.match(
      button(html, paused ? "继续" : "暂停").attributes,
      /recorder-record-control/,
    );
    assert.match(button(html, "结束").attributes, /recorder-stop/);
  }
  const css = readFileSync("src/recorder.css", "utf8");
  assert.match(
    css,
    /\.recorder-record-control,\s*\.recorder-stop\s*\{[^}]*background:\s*#e5484d/s,
  );
});
check(
  "idle and recording capsules use compact widths with visible border and padded shadow",
  () => {
    assert.match(render(RecorderPanel, base), /recorder-shell is-idle/);
    for (const paused of [false, true])
      assert.match(
        render(RecorderPanel, { ...base, recording: true, paused }),
        /recorder-shell is-recording/,
      );
    const css = readFileSync("src/recorder.css", "utf8");
    assert.match(css, /\.recorder-shell\s*\{[^}]*padding:\s*12px/s);
    assert.match(
      css,
      /\.recorder-bar\s*\{[^}]*width:\s*304px;[^}]*height:\s*56px;[^}]*border:\s*1px solid[^}]*box-shadow:\s*0 3px 8px/s,
    );
    assert.match(
      css,
      /\.recorder-shell\.is-recording \.recorder-bar\s*\{[^}]*width:\s*420px/s,
    );
  },
);
check(
  "capsule whitespace and divider are native drag regions while controls and outer shell are not",
  () => {
    for (const recording of [false, true]) {
      const html = render(RecorderPanel, { ...base, recording });
      assert.match(
        html,
        /<div[^>]*class="recorder-bar"[^>]*data-tauri-drag-region/,
      );
      assert.match(
        html,
        /<span[^>]*class="recorder-divider"[^>]*data-tauri-drag-region/,
      );
      assert.doesNotMatch(
        html,
        /<div[^>]*class="recorder-shell[^>]*data-tauri-drag-region/,
      );
      for (const action of buttons(html))
        assert.doesNotMatch(action.attributes, /data-tauri-drag-region/);
    }
    const css = readFileSync("src/recorder.css", "utf8");
    assert.match(
      css,
      /\.recorder-shell\s*\{[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;[^}]*pointer-events:\s*none/s,
    );
    assert.match(css, /\.recorder-bar\s*\{[^}]*pointer-events:\s*auto/s);
  },
);

check(
  "idle strip stays compact, starts at zero, has no project name or path",
  () => {
    const html = render(RecorderPanel, {
      ...base,
      elapsed: 16,
      projectName: "PRIVATE_PROJECT_NAME",
      projectPath: "D:\\private\\Project",
    });
    assert.match(plain(html), /00:00/);
    assert.ok(!disabled(button(html, "开始")));
    button(html, "关闭录制器");
    assert.ok(disabled(button(html, "添加录制书签")));
    assert.doesNotMatch(
      html,
      /PRIVATE_PROJECT_NAME|D:\\private|recorder-menu-content/,
    );
  },
);
check(
  "recording strip shows elapsed, pause, bookmark and end without close",
  () => {
    const html = render(RecorderPanel, {
      ...base,
      recording: true,
      elapsed: 16.9,
    });
    assert.match(plain(html), /00:16/);
    for (const label of ["暂停", "添加录制书签", "结束"])
      assert.ok(!disabled(button(html, label)));
    assert.ok(
      !buttons(html).some((item) => item.attributes.includes("关闭录制器")),
    );
  },
);
check(
  "long recordings retain elapsed minutes rather than wrapping at one hour",
  () => {
    assert.match(
      plain(render(RecorderPanel, { ...base, recording: true, elapsed: 3661 })),
      /61:01/,
    );
  },
);
check(
  "paused strip offers resume and prevents bookmarks in a paused gap",
  () => {
    const html = render(RecorderPanel, {
      ...base,
      recording: true,
      paused: true,
      elapsed: 10,
    });
    assert.ok(!disabled(button(html, "继续")));
    assert.ok(disabled(button(html, "添加录制书签")));
    assert.ok(!disabled(button(html, "结束")));
  },
);
check("busy actions cannot trigger duplicate start, pause or stop", () => {
  assert.ok(
    disabled(button(render(RecorderPanel, { ...base, busy: true }), "开始")),
  );
  const html = render(RecorderPanel, { ...base, recording: true, busy: true });
  for (const label of ["暂停", "添加录制书签", "结束"])
    assert.ok(disabled(button(html, label)));
});
check("unavailable capture and absent sources block starting", () => {
  assert.ok(
    disabled(
      button(
        render(RecorderPanel, {
          ...base,
          capabilities: { captureAvailable: false },
        }),
        "开始",
      ),
    ),
  );
  assert.ok(
    disabled(button(render(RecorderPanel, { ...base, sources: [] }), "开始")),
  );
});
check("region capture cannot start before a region is selected", () => {
  const regionConfig = { ...config, sourceKind: "region" };
  assert.ok(
    disabled(
      button(render(RecorderPanel, { ...base, config: regionConfig }), "开始"),
    ),
  );
  assert.ok(
    !disabled(
      button(
        render(RecorderPanel, {
          ...base,
          config: {
            ...regionConfig,
            region: { x: 0, y: 0, width: 640, height: 360 },
          },
        }),
        "开始",
      ),
    ),
  );
});
check(
  "unsupported pause is visibly disabled while ending remains available",
  () => {
    const html = render(RecorderPanel, {
      ...base,
      recording: true,
      capabilities: { pauseSupported: false },
    });
    assert.ok(disabled(button(html, "暂停")));
    assert.ok(!disabled(button(html, "结束")));
  },
);
const menu = (overrides) =>
  render(RecorderSettingsList, { ...base, onSelect: noop, ...overrides });
check(
  "actual first-level menu has exactly eight choices in the agreed order",
  () => {
    const items = buttons(menu({}));
    assert.equal(items.length, 8);
    const expected = [
      "显示器",
      "窗口",
      "区域",
      "麦克风",
      "系统声音",
      "摄像头",
      "帧率",
      "备忘录",
    ];
    items.forEach((item, i) => {
      assert.ok(item.text.startsWith(expected[i]), `${i}: ${item.text}`);
      assert.match(item.attributes, /role="menuitem"/);
    });
  },
);
check(
  "missing devices are explicitly unavailable, never advertised as enabled",
  () => {
    const items = buttons(menu({ devices: [] }));
    assert.equal(items[3].text, "麦克风不可用");
    assert.equal(items[5].text, "摄像头不可用");
    assert.doesNotMatch(
      items[3].text + items[5].text,
      /开启|Microphone A|Camera A/,
    );
  },
);
check("remembered but unplugged devices require reselection", () => {
  const items = buttons(
    menu({
      config: { ...config, microphone: "Old microphone", camera: "Old camera" },
    }),
  );
  assert.equal(items[3].text, "麦克风设备不可用");
  assert.equal(items[5].text, "摄像头设备不可用");
});
check("capabilities override enabled preferences and available devices", () => {
  const items = buttons(
    menu({
      capabilities: { microphone: false, camera: false, systemAudio: false },
    }),
  );
  assert.equal(items[3].text, "麦克风不可用");
  assert.equal(items[4].text, "系统声音不可用");
  assert.equal(items[5].text, "摄像头不可用");
});
check("explicitly disabled device preferences remain disabled", () => {
  const items = buttons(
    menu({
      config: { ...config, microphone: null, camera: null, systemAudio: false },
    }),
  );
  assert.equal(items[3].text, "麦克风关闭");
  assert.equal(items[4].text, "系统声音关闭");
  assert.equal(items[5].text, "摄像头关闭");
});
check("native errors remain readable in the collapsed recorder", () => {
  const html = render(RecorderPanel, { ...base, error: "无法启动麦克风" });
  assert.match(html, /role="alert"/);
  assert.match(plain(html), /无法启动麦克风/);
});
const chooserBase = {
  recent: [],
  defaultDirectory: "D:\\Videos",
  onCreate: noop,
  onBrowseDirectory: async () => null,
  onChoose: noop,
  onBrowseProject: noop,
  onTemporary: noop,
  onCancel: noop,
};
check("project chooser has general wording and all three entry points", () => {
  const html = render(ProjectChooser, chooserBase);
  assert.match(plain(html), /选择项目/);
  assert.match(plain(html), /视频与工程会保存在同一个项目目录/);
  for (const label of ["新建项目", "最近项目", "临时录制"])
    assert.ok(buttons(html).some((item) => item.text.startsWith(label)));
  assert.match(plain(html), /临时录制也会保留/);
});
check(
  "busy project creation prevents duplicate choices and cancellation",
  () => {
    const html = render(ProjectChooser, { ...chooserBase, busy: true });
    assert.ok(buttons(html).every(disabled));
    assert.match(plain(html), /正在准备项目/);
  },
);
console.log(`PASS: ${passed} production component regression checks.`);
