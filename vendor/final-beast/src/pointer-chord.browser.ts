import assert from "node:assert/strict";
import type { WorldsSnapshot } from "./worlds";

// Drive Chromium's native input pipeline; DOM dispatchEvent cannot reproduce
// the mouse chord's terminal PointerEvent or its capture timing.
const url = new URL(process.argv[2] ?? "http://127.0.0.1:3500/?proof=worlds");
assert(process.env.CDP, "Set CDP to the isolated agent-browser session's get cdp-url output");
const cdp = new URL(process.env.CDP);
assert(
  url.hostname === "127.0.0.1" &&
    ["worlds", "worlds-native"].includes(url.searchParams.get("proof") ?? ""),
);
assert(cdp.hostname === "127.0.0.1");

type Target = { type: string; url: string; webSocketDebuggerUrl: string };
const targets: Target[] = await (
  await fetch(`http://${cdp.host}/json/list`, { signal: AbortSignal.timeout(5_000) })
).json();
const target = targets.find((entry) => entry.type === "page" && entry.url === url.href);
assert(target, `Open ${url} in the isolated browser first`);
const ws = new WebSocket(target.webSocketDebuggerUrl);
const opened = new Promise<void>((resolve, reject) => {
  ws.addEventListener("open", () => resolve(), { once: true });
  ws.addEventListener("error", reject, { once: true });
});

let nextId = 0;
type Reply = { id: number; result?: unknown; error?: { message: string } };
const callbacks = new Map<number, (reply: Reply) => void>();
ws.addEventListener("message", ({ data }) => {
  if (typeof data !== "string") return;
  const reply: Reply = JSON.parse(data);
  callbacks.get(reply.id)?.(reply);
});
async function send<T>(method: string, params: object): Promise<T> {
  const id = ++nextId;
  try {
    const reply = await new Promise<Reply>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error(`Chromium did not answer ${method}`)),
        5_000,
      );
      callbacks.set(id, (value) => {
        clearTimeout(timeout);
        resolve(value);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    if (reply.error) throw Error(`${method}: ${reply.error.message}`);
    return reply.result as T;
  } finally {
    callbacks.delete(id);
  }
}

async function evaluate<T>(expression: string): Promise<T> {
  const reply = await send<{ result: { value: T }; exceptionDetails?: unknown }>(
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
  );
  assert(!reply.exceptionDetails, JSON.stringify(reply.exceptionDetails));
  return reply.result.value;
}
const frames = () =>
  evaluate(`new Promise(resolve => {
    let remaining = 4;
    function frame() { if (--remaining) requestAnimationFrame(frame); else resolve(true); }
    requestAnimationFrame(frame);
  })`);
async function until(predicate: string) {
  const deadline = performance.now() + 7_000;
  do {
    if (await evaluate<boolean>(predicate)) return;
    await frames();
  } while (performance.now() < deadline);
  throw Error(`Timed out waiting for ${predicate}`);
}
const mouse = (type: string, x: number, y: number, more: object) =>
  send("Input.dispatchMouseEvent", { type, x, y, ...more });
const button = (down: boolean, x: number, y: number, which: "left" | "right", buttons: number) =>
  mouse(down ? "mousePressed" : "mouseReleased", x, y, { button: which, buttons, clickCount: 1 });
const read = () => evaluate<WorldsSnapshot>("window.__finalBeastWorlds.snapshot()");

try {
  await opened;
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: url.href });
  await until("!!window.__finalBeastWorlds");
  await mouse("mouseWheel", 464, 366, { deltaX: 0, deltaY: -655 });
  await until(`window.__finalBeastWorlds.snapshot().active === "music-garden"`);

  // Observe tap dispatch as well as the model: planting deduplicates a cell.
  await evaluate(`(() => {
    const scene = window.__finalBeastWorlds, tap = scene.tap.bind(scene);
    window.chord = { taps: 0, events: [] };
    scene.tap = (...args) => { window.chord.taps++; return tap(...args); };
    for (const type of ["pointerdown", "pointerup", "gotpointercapture", "pointercancel"]) {
      window.addEventListener(type, e => window.chord.events.push({
        type, button: e.button, buttons: e.buttons, trusted: e.isTrusted,
      }), true);
    }
  })()`);
  const before = await read();
  await mouse("mouseMoved", 464, 332, { button: "none", buttons: 0 });
  await button(true, 464, 332, "left", 1);
  await button(true, 464, 332, "right", 3);
  await button(false, 464, 332, "left", 2);
  await button(false, 464, 332, "right", 0);
  await frames();

  type Chord = {
    taps: number;
    events: { type: string; button: number; buttons: number; trusted: boolean }[];
  };
  const chord = await evaluate<Chord>("window.chord");
  assert.deepEqual(
    chord.events,
    [
      { type: "pointerdown", button: 0, buttons: 1, trusted: true },
      { type: "pointerup", button: 2, buttons: 0, trusted: true },
    ],
    "expected the trusted chord with no capture or pointercancel",
  );
  assert.equal(chord.taps, 0, "the chord must not dispatch a tap");
  const after = await read();
  assert.deepEqual(after.garden.plants, before.garden.plants);
  assert.deepEqual(after.lens, before.lens, "the chord must not leave a pan");

  // Wheel is only admitted while the lease is free. Check before the next
  // primary press, which could otherwise hide a leak by ending the old lease.
  await mouse("mouseWheel", 464, 332, { deltaX: 0, deltaY: -150 });
  await frames();
  const { lens } = await read();
  assert(lens.zoom > before.lens.zoom, `the next wheel was blocked at zoom ${lens.zoom}`);
  await button(true, 464, 332, "left", 1);
  await button(false, 464, 332, "left", 0);
  await frames();
  assert.equal(
    await evaluate<number>("window.chord.taps"),
    1,
    "fresh tap must dispatch exactly once",
  );
  assert.equal((await read()).garden.plants.length, 1, "the fresh tap plants");
  console.log(
    `Trusted chord without capture: 0 taps, exact Lens, wheel ${before.lens.zoom} → ${lens.zoom}, fresh tap 1`,
  );
} finally {
  ws.close();
}
