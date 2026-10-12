// Minimal Chrome DevTools Protocol driver for the DogSC WebView2 window.
// Usage:
//   node cdp.mjs targets
//   node cdp.mjs eval "<expression>"            (awaits promises, prints JSON)
//   node cdp.mjs keys <Key> <count> [intervalMs]  (real key events, auto-repeat)
//   node cdp.mjs shot <file.png>
import { writeFileSync } from "node:fs";

const PORT = process.env.CDP_PORT || "9333";
const [cmd, ...args] = process.argv.slice(2);

async function targets() {
  return (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(t => t.type === "page");
}
async function connect() {
  const pages = await targets();
  // The main editor is index.html without a ?view= parameter.
  const page = pages.find(p => !/[?&]view=/.test(p.url)) || pages[0];
  if (!page) throw Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise(resolve => {
    const n = ++id;
    pending.set(n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return { send, close: () => ws.close() };
}
const KEYS = {
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 }, ArrowRight: { code: "ArrowRight", keyCode: 39 },
  Space: { key: " ", code: "Space", keyCode: 32 }, z: { code: "KeyZ", keyCode: 90 },
  s: { code: "KeyS", keyCode: 83 },
};

if (cmd === "targets") {
  console.log(JSON.stringify((await targets()).map(t => ({ title: t.title, url: t.url })), null, 1));
} else if (cmd === "eval") {
  const c = await connect();
  const r = await c.send("Runtime.evaluate", { expression: args[0], awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(r.result?.result?.value ?? r.result?.exceptionDetails ?? r.error, null, 1));
  c.close();
} else if (cmd === "keys") {
  const c = await connect();
  const name = args[0], count = Number(args[1] || 1), interval = Number(args[2] || 33);
  const info = KEYS[name] || { code: name, keyCode: 0 };
  const key = info.key || name;
  const modifiers = Number(process.env.CDP_MODIFIERS || 0); // 2 = Ctrl
  for (let i = 0; i < count; i++) {
    await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: info.code, windowsVirtualKeyCode: info.keyCode, autoRepeat: i > 0, modifiers });
    await new Promise(r => setTimeout(r, interval));
  }
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: info.code, windowsVirtualKeyCode: info.keyCode, modifiers });
  c.close();
} else if (cmd === "drag") {
  // drag x1 y1 x2 y2 steps intervalMs (CSS pixels)
  const c = await connect();
  const [x1, y1, x2, y2, steps = 60, interval = 33] = args.map(Number);
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const x = x1 + (x2 - x1) * i / steps, y = y1 + (y2 - y1) * i / steps;
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
    await new Promise(r => setTimeout(r, interval));
  }
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
  c.close();
} else if (cmd === "shot") {
  const c = await connect();
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(args[0], Buffer.from(r.result.data, "base64"));
  console.log("saved", args[0]);
  c.close();
} else {
  console.error("unknown command");
  process.exit(1);
}
