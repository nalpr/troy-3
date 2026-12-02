import assert from "node:assert/strict";
import { Effect } from "effect";
import { bridgeCommand, bridgeGrant, bridgeSpan, extendBridge } from "./bridge-span";
import { ConstructionOperations } from "./construction-operation";
import {
  GARDEN_ID,
  gardenDocument,
  gardenRow,
  gardenRowCommand,
  gardenRowGrant,
  PLANTER_IDS,
} from "./garden-construction";
import { WorldRejected } from "./world-document";
import type { WorldDocument } from "./world-document";
import { WorldExecution } from "./world-execution";
import type { WorldsSnapshot } from "./worlds";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3500");
const linked = process.argv.includes("--linked");
const instrument = process.argv.includes("--instrument");
const pond = process.argv.includes("--pond");
const overview = process.argv.includes("--overview");
const focusJourney = process.argv.includes("--focus");
const language = process.argv.includes("--language");
const narrow = process.argv.includes("--narrow");
const story = process.argv.includes("--story");
const tools = linked || process.argv.includes("--tools");
const operations = tools || process.argv.includes("--operations");
assert.equal(origin.hostname, "127.0.0.1");
assert(process.env.CDP, "Set CDP from the dedicated agent-browser session");
const cdp = new URL(process.env.CDP);
assert.equal(cdp.hostname, "127.0.0.1");
const targets: { type: string; webSocketDebuggerUrl: string }[] = await (
  await fetch(`http://${cdp.host}/json/list`)
).json();
const target = targets.find(({ type }) => type === "page");
assert(target);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = reject;
});
let sequence = 0;
async function send<T = unknown>(method: string, params: object): Promise<T> {
  const id = ++sequence;
  return new Promise<T>((resolve, reject) => {
    const listener = ({ data }: MessageEvent) => {
      const response = JSON.parse(String(data));
      if (response.id !== id) return;
      ws.removeEventListener("message", listener);
      clearTimeout(timer);
      if (response.error) reject(new Error(JSON.stringify(response.error)));
      else resolve(response.result as T);
    };
    const timer = setTimeout(() => {
      ws.removeEventListener("message", listener);
      reject(new Error(`Timed out: ${method}`));
    }, 8000);
    ws.addEventListener("message", listener);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function page<T>(expression: string): Promise<T> {
  const response = await send<{ result: { value: T }; exceptionDetails?: unknown }>(
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
  );
  assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails));
  return response.result.value;
}
const frames = () => page("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
async function wait(condition: string) {
  const end = performance.now() + 7000;
  do {
    if (await page<boolean>(condition)) return;
    await frames();
  } while (performance.now() < end);
  throw Error(`Condition never became true: ${condition}`);
}
const read = () => page<WorldsSnapshot>("window.__finalBeastWorlds.snapshot()");
const mouse = (type: string, x: number, y: number, fields: object) =>
  send("Input.dispatchMouseEvent", { type, x, y, ...fields });
const down = (x: number, y: number) =>
  mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
const up = (x: number, y: number) =>
  mouse("mouseReleased", x, y, { button: "left", buttons: 0, clickCount: 1 });
const move = async (x: number, y: number, held = true) => {
  await mouse("mouseMoved", x, y, { button: held ? "left" : "none", buttons: held ? 1 : 0 });
  await frames();
};
async function escape() {
  const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
  await send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  await frames();
}
const tap = async (x: number, y: number) => {
  await mouse("mouseMoved", x, y, { button: "none", buttons: 0 });
  await down(x, y);
  await up(x, y);
  await frames();
};
const wheel = (x: number, y: number, deltaY: number) =>
  mouse("mouseWheel", x, y, { deltaX: 0, deltaY });
function project(lens: WorldsSnapshot["lens"], x: number, y: number): [number, number] {
  return [640 + (x - lens.x) * lens.zoom, 360 + (y - lens.y) * lens.zoom];
}
async function click(label: string, tag = "button") {
  const point = await page<[number, number] | null>(`(() => {
    const e = Array.from(document.querySelectorAll(${JSON.stringify(tag)}))
      .find(e => e.textContent.trim() === ${JSON.stringify(label)} && e.getClientRects().length);
    if (!e || e.disabled) return null;
    const {x,y,width,height} = e.getBoundingClientRect();
    return [x+width/2,y+height/2];
  })()`);
  assert(point, `Visible enabled control: ${label}`);
  await tap(...point);
}
const gardenJson = () => page<string>(`document.querySelector('[aria-label="Garden JSON"]').value`);
const setGardenJson = (text: string) =>
  page(`document.querySelector('[aria-label="Garden JSON"]').value=${JSON.stringify(text)}`);
const pot = (state: WorldsSnapshot, id: string) =>
  state.garden.build!.pots.find((p) => p.id === id)!;
const revision = async (n: number) =>
  wait(`window.__finalBeastWorlds.snapshot().garden.revision === ${n}`);
const shot = async (name: string) => {
  const { data } = await send<{ data: string }>("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
  });
  await Bun.write(
    `/tmp/opencode/final-beast-${overview || focusJourney || language ? "batch-d" : instrument || pond || story ? "batch-c" : operations ? "batch-b" : "batch-a"}-${name}.png`,
    Buffer.from(data, "base64"),
  );
};

function authority(world: ReturnType<typeof bridgeSpan>) {
  const result = WorldExecution.open([world]);
  assert(!(result instanceof WorldRejected), String(result));
  return new ConstructionOperations(result);
}

const bridgeStatus = () =>
  page<{ text: string; snap: string; preview: string }>(
    `(() => {
    const status = document.querySelector('[aria-label="Bridge construction"] [role="status"]');
    return {text: status.textContent, snap: status.dataset.snap, preview: status.dataset.preview};
  })()`,
  );
async function bridgeTools() {
  const at = (value: number) => 500 + value * 13;
  const pickup = async (value: number) => {
    await move(at(value), 360, false);
    await down(at(value), 360);
    await frames();
  };
  const drag = (value: number) => move(at(value), 360);
  const drop = async (value: number) => {
    await up(at(value), 360);
    await frames();
  };

  await pickup(10);
  await drag(20.2);
  assert.deepEqual(await bridgeStatus(), {
    text: "Span 22 · lamp 11 · revision 2 · Preview · far-bank",
    snap: "far-bank",
    preview: "true",
  });
  await shot("bridge-bank-preview");
  await drop(20.2);
  assert.match((await bridgeStatus()).text, /Span 22 · lamp 11 · revision 3 · Far bank reached/);

  await pickup(22);
  await drag(15);
  assert.equal((await bridgeStatus()).snap, "");
  await drop(15);
  assert.match((await bridgeStatus()).text, /Span 15 · lamp 8 · revision 4/);
  await pickup(15);
  await drag(18.5);
  assert.equal((await bridgeStatus()).snap, "near-ledge");
  await drag(21.5);
  assert.equal(
    (await bridgeStatus()).snap,
    "near-ledge",
    "leave hysteresis holds the earlier ledge",
  );
  await escape();
  await drop(21.5);
  assert.match((await bridgeStatus()).text, /Span 15 · lamp 8 · revision 4$/);

  await page(`window.addEventListener('pointerdown', e => {
    if (e.isTrusted) window.batchBPointer = e.pointerId;
  }, {capture: true, once: true})`);
  await pickup(15);
  await drag(21);
  assert.equal((await bridgeStatus()).preview, "true");
  assert(
    await page<boolean>(`document.querySelector("canvas").hasPointerCapture(window.batchBPointer)`),
  );
  await page(`document.querySelector("canvas").releasePointerCapture(window.batchBPointer)`);
  await drag(21.2);
  await drop(21.2);
  assert.match((await bridgeStatus()).text, /Span 15 · lamp 8 · revision 4$/);

  await pickup(15);
  await drag(21);
  await drag(0);
  assert.match((await bridgeStatus()).text, /Rejected: path/);
  await drop(0);
  assert.match((await bridgeStatus()).text, /Span 15 · lamp 8 · revision 4 · Rejected: path/);
  console.log(
    "B2 Bridge: priority, hysteresis, snap, free move, Escape, capture loss, invalid release.",
  );
}

async function gardenTools() {
  const row = async () => {
    const state = await read();
    const build = state.garden.build!;
    assert("rowTool" in build && build.rowTool?.grip);
    return {
      ...build.rowTool,
      lens: state.lens,
      revision: state.garden.revision,
      resources: state.garden.resources,
    };
  };
  const first = await row();
  const target = project(first.lens, 95, 135);
  const position = project(first.lens, first.grip!.x, first.grip!.y);
  await move(...position, false);
  await down(...position);
  await frames();
  await move(...target);
  let current = await row();
  assert(current.snapped);
  assert.equal(current.revision, 1);
  assert.deepEqual(current.grip, { x: 96, y: 136 });
  await shot("garden-guide-preview");
  // A separate, legitimate programmatic edit changes the World read by the held candidate.
  assert(
    await page<boolean>(
      `window.__finalBeastWorlds.gardenBuild().apply([{kind:"area-policy",policy:"capped-sum"}]) === undefined`,
    ),
  );
  await up(...target);
  await frames();
  current = await row();
  assert.equal(current.rejection, "stale");
  assert.equal(current.revision, 2);
  assert.deepEqual(current.grip, first.grip);
  assert.deepEqual(current.resources, first.resources);
  await move(...position, false);
  await down(...position);
  await frames();
  await move(...target);
  assert((await row()).snapped);
  await up(...target);
  await frames();
  current = await row();
  assert.equal(current.revision, 3);
  assert.deepEqual(current.grip, { x: 96, y: 136 });
  assert.deepEqual(current.resources, first.resources);
  const structure = (await read()).garden.build!;
  assert(Math.abs(structure.links.badgeResidual!) < 1e-7);
  assert(Math.abs(structure.links.distributionResidual!) < 1e-7);
  console.log(
    "B2 Garden: dependency change rejected old preview, new drag confirmed guide, no extra resources.",
  );
}

async function bridgeDefinitions() {
  await send("Page.navigate", { url: new URL("/?proof=bridge-span", origin).href });
  await wait(
    `document.querySelector('[aria-label="Bridge construction"] [role="status"]')?.textContent.includes("Span 10")`,
  );
  await click("Compare live and pinned spans");
  assert(
    !(await page<boolean>(`[...document.querySelectorAll("button")]
      .find(button => button.textContent === "Compare live and pinned spans").getClientRects().length > 0`)),
  );
  assert.match((await bridgeStatus()).text, /revision 1 · live v1 · pinned v1/);
  await click("Apply next span definition");
  assert.match((await bridgeStatus()).text, /Span 22 · lamp 11 · revision 2 · live v2 · pinned v1/);
  await click("Set live extent to 18");
  assert.match(
    (await bridgeStatus()).text,
    /Span 18 · lamp 9 · revision 3 · live v2 · extent 18 · pinned v1/,
  );
  // Successful drag now edits the versioned instance's parameter, not its driven spec.
  await move(734, 360, false);
  await down(734, 360);
  await frames();
  await move(695, 360);
  await up(695, 360);
  await frames();
  assert.match(
    (await bridgeStatus()).text,
    /Span 15 · lamp 8 · revision 4 · live v2 · extent 15 · pinned v1/,
  );
  await click("Set live extent to 18");
  await click("Bridge document", "summary");
  await click("Save Bridge locally");
  await click("Apply next span definition");
  assert.match(
    (await bridgeStatus()).text,
    /Span 18 · lamp 10 · revision 6 · live v3 · extent 18 · pinned v1/,
  );
  await click("Restore local Bridge");
  assert.match(
    (await bridgeStatus()).text,
    /Span 18 · lamp 9 · revision 7 · live v2 · extent 18 · pinned v1/,
  );
  await click("Clamp the lamp");
  await click("Save Bridge locally");
  const getJson = () => page<string>(`document.querySelector('[aria-label="Bridge JSON"]').value`);
  const good = await getJson();
  const doc = JSON.parse(good) as WorldDocument;
  assert.equal(doc.pathRuns?.definitions.length, 2);
  assert.equal(
    doc.paths.find(({ frame }) => frame === "reference-deck")!.spec.segments[0]?.to.x,
    10,
  );
  assert.deepEqual(
    doc.pathRuns?.instances.map(({ resolved, extent }) => [resolved, extent]),
    [
      [2, 18],
      [1, undefined],
    ],
  );
  await click("Apply next span definition");
  assert.match(
    (await bridgeStatus()).text,
    /Span 18 · lamp 9 · revision 8 · live v2 · extent 18 · pinned v1 · Rejected: relationship/,
  );
  await click("Export Bridge JSON");
  assert.equal(await getJson(), good);
  await click("Restore local Bridge");
  assert.match(
    (await bridgeStatus()).text,
    /Span 18 · lamp 9 · revision 9 · live v2 · extent 18 · pinned v1/,
  );
  assert.equal(await getJson(), good);
  await click("Bridge document", "summary");
  await shot("linked-pinned-spans");
  console.log(
    "B3 Bridge: v2 update, extent edit and drag, v3 retains override, pinned v1, real clamp rejects v3; exact restore.",
  );
}

async function gardenDefinitions() {
  await click("Lay pond walk");
  await revision(4);
  const before = (await read()).garden.build!.walk!;
  await click("Garden document", "summary");
  await click("Link pond walk");
  await revision(5);
  assert.equal((await read()).garden.build!.walk!.length, before.length);
  await click("Change linked walk extent");
  await revision(6);
  const next = (await read()).garden.build!.walk!;
  assert(Math.abs(next.length - before.length - 20) < 1e-6);
  assert.deepEqual(
    next.lanterns.map(({ id }) => id),
    before.lanterns.map(({ id }) => id),
  );
  assert(next.lanterns.every(({ residual }) => residual < 1e-7));
  await click("Save Garden locally");
  const saved = await gardenJson();
  const doc = JSON.parse(saved) as WorldDocument;
  assert.equal(doc.pathRuns?.instances[0]?.id, "working-walk");
  assert.deepEqual(
    doc.paths[0]!.spec.segments.map(({ kind }) => kind),
    ["cubic", "quadratic"],
  );
  await click("Change linked walk extent");
  await revision(7);
  await click("Restore local Garden");
  await revision(8);
  assert.equal((await read()).garden.build!.walk!.length, next.length);
  assert.equal(await gardenJson(), saved);
  await click("Garden document", "summary");
  await shot("linked-pond-walk");
  const garden = await read();
  await wheel(640, 360, 1000);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "seed-planet" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  assert.deepEqual((await read()).lens, garden.activeVisit!.sourceLens);
  const beforePan = project((await read()).lens, 176, 6);
  if (beforePan[0] > 1150) {
    await move(760, 550, false);
    await down(760, 550);
    await frames();
    await move(260, 550);
    await up(260, 550);
    await frames();
  }
  await wheel(...project((await read()).lens, 176, 6), -720);
  await wait(
    `window.__finalBeastWorlds.snapshot().activeVisit?.entrance === "pond-door" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  const throughB = await read();
  assert.equal(throughB.garden.revision, 8);
  assert.equal(throughB.garden.build!.walk!.length, next.length);
  console.log("B3 Garden: curved walk kept marker identities and restored its extent through B.");
}

const activeWorld = (id: string) =>
  `window.__finalBeastWorlds?.snapshot().active === ${JSON.stringify(id)} && !window.__finalBeastWorlds.snapshot().transition`;

async function gardenInstrument() {
  await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
  await wait("Boolean(window.__finalBeastWorlds)");
  await wheel(464, 366, -655);
  await wait(activeWorld(GARDEN_ID));
  const { lens, activeVisit } = await read();
  await tap(...project(lens, -82, 17));
  await tap(...project(lens, -20, 67));
  await revision(2);
  await click("Garden instrument", "summary");
  const status = `document.querySelector("#garden-instrument [role=status]").textContent`;
  const text = (part: string) => wait(`${status}.includes(${JSON.stringify(part)})`);
  const notes = () => page<number>(`Number(${status}.match(/Notes: (\\d+)/)[1])`);
  await click("Play Meadow bed");
  const d = pot(await read(), "pot-d");
  const [x, y] = project(lens, d.x, d.y + 18);
  await down(x, y);
  await move(x + 26, y);
  await text("Accent rejected: gesture");
  assert.equal((await read()).garden.revision, 2);
  assert.notEqual(pot(await read(), "pot-d").x, d.x, "held preview still paints");
  await text("Audio: running");
  assert((await notes()) > 0, "note intent survives the rejected accent");
  await shot("held-accent");
  await escape();
  await up(x + 26, y);
  await click("Pause Meadow bed");
  await click("Mute sound");
  const count = await notes();
  await click("Play Mist bed");
  await wait(`Number(${status}.match(/Notes: (\\d+)/)[1]) > ${count}`);
  await text("Audio: muted");
  await shot("muted-flower");
  await text("Accent moved");
  const moved = await read();
  assert(moved.garden.revision! > 2, "Mist bed can still publish a timed move");
  assert.notEqual(pot(moved, "pot-d").y, d.y);
  assert(
    await page(
      `document.querySelector('[data-bed="meadow"] button').textContent === 'Resume Meadow bed'`,
    ),
  );
  await wheel(640, 360, 1000);
  await wait(activeWorld("seed-planet"));
  assert.deepEqual((await read()).lens, activeVisit!.sourceLens);
  assert(await page(`document.querySelector("#garden-instrument").hidden`));
  console.log(
    "Garden instrument: real planted notes, held preview wins, independent pause/mute, and exact Lens return.",
  );
}

async function pondSignal() {
  await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
  await wait("Boolean(window.__finalBeastWorlds)");
  await wheel(464, 366, -655);
  await wait(activeWorld(GARDEN_ID));
  const { lens } = await read();
  await tap(...project(lens, -82, 17));
  await click("Lay pond walk");
  await revision(2);
  await click("Garden instrument", "summary");
  await click("Pond signal", "summary");
  const status = `document.querySelector("#pond-signal-status")`;
  const due = () => page<number>(`Number(${status}.dataset.due)`);
  const inTransit = () => wait(`${status}.dataset.state === "travelling"`);
  const delivered = () => wait(`${status}.textContent === "Lantern received note 76."`);
  async function reshape(dx: number, live: boolean) {
    const before = await read();
    const end = before.garden.build!.walk!.controls[2]!;
    const [x, y] = project(lens, end.x, end.y);
    const initial = await due();
    await down(x, y);
    await move(x + dx, y - 10);
    assert.equal((await read()).garden.revision, before.garden.revision);
    assert.equal(await due(), initial, "a path preview must not retime the note");
    await up(x + dx, y - 10);
    await revision(before.garden.revision! + 1);
    if (live) {
      await wait(`Number(${status}.dataset.due) > ${initial}`);
      assert((await due()) > initial);
    } else assert.equal(await due(), initial);
  }
  await click("Send pond note");
  await inTransit();
  await shot("pond-travelling");
  await reshape(52, false);
  await delivered();
  await click("Use live path timing");
  await click("Hide pulse glyph");
  await click("Send pond note");
  await inTransit();
  await reshape(56, true);
  await delivered();
  await shot("pond-delivered-without-glyph");
  await click("Send pond note");
  await inTransit();
  await click("Cancel pond note");
  await wait(`${status}.dataset.state === "cancelled"`);
  console.log(
    "Pond: departure-time unchanged; only a committed reshape retimes live; pitch +12, hidden-glyph receipt, and explicit cancellation.",
  );
}

async function gardenOverview() {
  const root = `window.__finalBeastWorlds`;
  const view = `${root}.overviewProjection()`;
  const state = () =>
    page<NonNullable<WorldsSnapshot["garden"]["overview"]>>(`${root}.snapshot().garden.overview`);
  await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
  await wait(`Boolean(${root})`);
  await wheel(464, 366, -655);
  await wait(activeWorld(GARDEN_ID));
  const { lens } = await read();
  await click("Lay pond walk");
  await click("Garden instrument", "summary");
  await click("Pond signal", "summary");
  await click("Send pond note");
  const pondStatus = `document.querySelector("#pond-signal-status")`;
  await wait(`${pondStatus}.textContent.includes("Plant a flower first.")`);
  await click("Garden overview", "summary");
  await wait(`Boolean(${view})`);
  const surface = await page<{ x: number; y: number; width: number; height: number }>(
    `document.querySelector(".observation-surface").getBoundingClientRect().toJSON()`,
  );
  const at = async (x: number, y: number): Promise<[number, number]> => {
    const { lens } = await state();
    return [
      surface.x + surface.width / 2 + (x - lens.x) * lens.zoom,
      surface.y + surface.height / 2 + (y - lens.y) * lens.zoom,
    ];
  };
  const originalRevision = (await read()).garden.revision;
  await tap(...(await at(-82, 17))); // Plant attempts in this Lens are read-only.
  await tap(...(await at(139, -5))); // No target/entry work is sent to the foreground.
  await tap(...(await at(-34, 110)));
  assert.equal((await state()).selected, "pot-a");
  assert.deepEqual((await read()).garden.build!.selected, []);
  assert.equal((await read()).garden.revision, originalRevision);
  const o = await at(-34, 110);
  await down(...o);
  await move(o[0] + 37, o[1] - 23);
  await up(o[0] + 37, o[1] - 23);
  await wheel(...(await at(10, 70)), -130);
  await frames();
  const changed = await state();
  assert.notEqual(changed.lens.x, 36);
  assert.notEqual(changed.lens.zoom, 0.66);
  assert.deepEqual((await read()).lens, lens);
  assert.equal((await read()).garden.revision, originalRevision);
  assert.equal((await read()).active, GARDEN_ID);
  const d = pot(await read(), "pot-d");
  const [x, y] = project(lens, d.x, d.y + 18);
  const overviewPot = () => page<number>(`${view}.getChildByLabel("pot:pot-d", true).x`);
  await down(x, y);
  await move(x + 37, y);
  assert.notEqual(pot(await read(), "pot-d").x, d.x);
  assert.equal(await overviewPot(), d.x);
  await up(x + 37, y);
  await wait(`${view}.getChildByLabel("pot:pot-d", true).x > ${d.x}`);
  await tap(...project(lens, -82, 17));
  await click("Play Meadow bed");
  const pulsePair = `Boolean(${root}.gardenRoot.getChildByLabel("Flower pulse", true)?.alpha > .1 && ${view}.getChildByLabel("Flower pulse", true)?.alpha > .1)`;
  await wait(pulsePair);
  await click("Send pond note");
  const glyph = `.getChildByLabel("Pond note pulse", true).visible`;
  await wait(`${view}${glyph} && ${root}.gardenRoot${glyph}`);
  await shot("overview");
  await click("Hide overview glyph");
  await wait(`!${view}${glyph} && ${root}.gardenRoot${glyph}`);
  await click("Garden overview", "summary");
  await wait(`!${view}`);
  const count = (await read()).garden.notes!;
  await wait(`${root}.snapshot().garden.notes > ${count}`);
  await click("Garden overview", "summary");
  await wait(`Boolean(${view})`);
  assert.deepEqual(await state(), { ...changed, showGlyph: false });
  await wait(`${pondStatus}.textContent === "Lantern received note 76."`);
  console.log(
    "Garden overview: local camera/selection, read-only input and draft isolation, shared cues and independently hidden glyph.",
  );
}

async function gardenFocusJourney() {
  const root = `window.__finalBeastWorlds`;
  const enter = async () => {
    await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
    await wait(`Boolean(${root})`);
    await wheel(464, 366, -655);
    await wait(activeWorld(GARDEN_ID));
    return (await read()).lens;
  };
  const press = async (key: string) => {
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code: key,
      windowsVirtualKeyCode: key === "End" ? 35 : 36,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: key,
      windowsVirtualKeyCode: key === "End" ? 35 : 36,
    });
  };
  const focus = `.spatial-focus`;
  const focusStatus = `document.querySelector("${focus} [role=status]").textContent`;
  const setTarget = async (key: string) => {
    const [x, y] = await page<[number, number]>(`(() => {
      const r = document.querySelector("${focus} select").getBoundingClientRect();
      return [r.x + r.width/2, r.y+r.height/2];
    })()`);
    // Focus the real select; key travel confirms its selection without opening a platform popup.
    await page(`document.querySelector("${focus} select").focus()`);
    assert(x > 0 && y > 0);
    await press(key);
  };
  let lens = await enter();
  await setTarget("End");
  await click("Focus target");
  await wait(`${focusStatus}.includes("missing")`);
  assert.deepEqual((await read()).lens, lens);
  await setTarget("Home");
  await click("Focus target");
  await wait(`${focusStatus}.includes("Framed Mist Band")`);
  const framed = await read();
  assert.deepEqual({ x: framed.lens.x, y: framed.lens.y }, { x: 34, y: 88 });
  assert.equal(framed.visits.length, 1);
  assert.equal(framed.garden.revision, 0);
  await shot("mist-band-focus");

  lens = await enter();
  await tap(...project(lens, -82, 17));
  await tap(...project(lens, 36, -145));
  await click("Make Entrance");
  await click("Lay pond walk");
  await tap(...project(lens, -34, 106));
  await click("Garden overview", "summary");
  await click("Hide overview glyph");
  const offset = await page<[number, number]>(
    `(() => {const r=document.querySelector(".observation-surface").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,
  );
  await wheel(...offset, 132);
  await frames();
  const savedObservation = (await read()).garden.overview;
  await click("Garden instrument", "summary");
  await click("Pond signal", "summary");
  await click("Play Meadow bed");
  await click("Send pond note");
  await wheel(...project(lens, 144, -126), -720);
  await wait(activeWorld("quiet-alcove"));
  const quiet = await read();
  assert.equal(quiet.visits.length, 2);
  const nextQuiet = await read();
  assert.equal(nextQuiet.garden.notes, quiet.garden.notes);
  assert.equal(nextQuiet.garden.revision, quiet.garden.revision);
  assert.equal(nextQuiet.garden.overview, undefined);
  await wheel(640, 360, 1100);
  await wait(activeWorld(GARDEN_ID));
  const returned = await read();
  assert.deepEqual(returned.lens, quiet.activeVisit!.sourceLens);
  assert.deepEqual(returned.garden.overview, savedObservation);
  assert.deepEqual(returned.garden.build!.selected, ["pot-a"]);
  assert(await page(`document.querySelector(".observation-panel").open`));
  await wait(`document.querySelector("#pond-signal-status").textContent === "Note cancelled."`);
  assert.equal(returned.garden.notes, quiet.garden.notes);
  assert.equal((await read()).quiet.ticks, returned.quiet.ticks);
  await shot("garden-visit-return");

  await wheel(640, 360, 2000);
  await wait(activeWorld("seed-planet"));
  const b = project((await read()).lens, 176, 6);
  if (b[0] > 1150) {
    await down(760, 550);
    await move(360, 550);
    await up(360, 550);
  }
  await wheel(...project((await read()).lens, 176, 6), -720);
  await wait(
    `${root}.snapshot().activeVisit?.entrance === "pond-door" && !${root}.snapshot().transition`,
  );
  const fresh = await read();
  assert.deepEqual(fresh.garden.overview?.lens, { x: 36, y: 54, zoom: 0.66 });
  assert.equal(fresh.garden.overview?.showGlyph, true);
  assert.equal(fresh.activeVisit!.destinationLens.zoom, 1.15);
  assert.equal(fresh.garden.plants[0]?.id, returned.garden.plants[0]?.id);
  console.log(
    "Garden focus and nested visits: missing target is inert, Area framing does not enter, suspended observations and exact Lens return, fresh B landing.",
  );
}

async function languageRoom() {
  await send("Page.navigate", { url: new URL("/?proof=language-worlds", origin).href });
  const status = `document.querySelector(".chime-status")`;
  const summary = `document.querySelector(".observation-panel [role=status]")`;
  await wait(`${status}?.textContent.includes("Notes: 0") && ${summary}?.textContent.length > 0`);
  assert.equal(await page(`${status}.dataset.representation`), "silhouette");
  const fern = await page<[number, number]>(`(() => {
    const r=document.querySelector(".observation-surface").getBoundingClientRect();
    return [r.x+r.width/2-94*.58,r.y+r.height/2-11*.58];
  })()`);
  await tap(...fern);
  await wait(`${summary}.textContent === "Inspecting Fern chime"`);
  await click("Hide overview glyph");
  await frames();
  assert.match(await page<string>(`${status}.textContent`), /Notes: 0/);
  await click("Focus target");
  await wait(`${status}.dataset.representation === "detail"`);
  assert.match(
    await page<string>(`document.querySelector(".spatial-focus [role=status]").textContent`),
    /Framed Fern chime/,
  );
  const center: [number, number] = narrow ? [195, 400] : [640, 360];
  await tap(...center);
  await wait(`${status}.textContent === "Fern chime · Notes: 1"`);
  await shot(narrow ? "language-narrow" : "language");
  await click("Hide foreground glow");
  await tap(...center);
  await wait(`${status}.textContent === "Fern chime · Notes: 2"`);
  assert.equal(await page(`${status}.dataset.audio`), "running");
  assert.equal(await page(`${summary}.textContent`), "Inspecting Fern chime");
  console.log(
    "Language of Worlds: the same Fern identity is inspected at a distance and sounded up close; hiding either visual output does not affect cue execution.",
  );
}

async function storyMachine() {
  const url = new URL("/?proof=story-machine", origin).href;
  const status = `document.querySelector("#story-controls [role=status]")`;
  const text = (part: string) => wait(`${status}?.textContent.includes(${JSON.stringify(part)})`);
  const heroX = () => page<number>(`Number(${status}.dataset.heroX)`);
  await send("Page.navigate", { url });
  await text("Choose a hero and a feeling.");
  assert.equal(await heroX(), -142);
  await click("Choose Moth");
  await click("Feel Brave");
  await click("Pick up lantern");
  await text("Gate lit");
  await click("Play scene");
  await wait(`Number(${status}.dataset.revision) === 1`);
  assert.equal(await heroX(), 142);
  await click("Reset playback");
  await text("No milestone");
  assert.equal(await heroX(), 142);
  await click("Set down lantern");
  await text("Gate dark");
  await click("Play scene");
  await wait(`Number(${status}.dataset.revision) === 2`);
  await click("Pause scene");
  await wait(
    `Array.from(document.querySelectorAll("#story-controls button")).some(e=>e.textContent === "Resume scene")`,
  );
  await click("Pick up lantern");
  await click("Resume scene");
  await text("Moon Gate reached");
  await shot("story-moon-gate");
  await click("Set down lantern");
  await text("Gate dark");
  await text("Moon Gate reached");
  await click("Save progress");
  await text("Progress saved.");
  await send("Page.navigate", { url });
  await text("No milestone");
  assert.equal(await heroX(), -142);
  await click("Restore progress");
  await text("Progress restored.");
  await text("Moon Gate reached");
  assert.equal(await heroX(), -142);
  console.log(
    "Story Machine: cast, reversible prop reaction, ordered pause/resume, reset preserves pose, and progress restored independently.",
  );
}

async function batchA() {
  await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
  await wait("Boolean(window.__finalBeastWorlds)");
  await wheel(464, 366, -655);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "music-garden" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  const lens = (await read()).lens;
  await tap(...project(lens, -82, 42));
  await revision(1);
  await click("Garden document", "summary");
  await click("Export Garden JSON");
  const withoutWalk = await gardenJson();
  await click("Garden document", "summary");
  await tap(...project(lens, 36, -145));
  await click("Make Entrance");
  await revision(2);
  await click("Lay pond walk");
  await revision(3);
  await click("Garden document", "summary");
  await click("Save Garden locally");
  const saved = await gardenJson();
  assert.equal(JSON.parse(saved).entrances[0]?.destination, "quiet-alcove");
  assert(JSON.parse(saved).nodes.some(({ id }: { id: string }) => id.startsWith("plant:")));
  await click("Garden document", "summary");

  const before = await read();
  const d = pot(before, "pot-d");
  const [x, y] = project(lens, d.x, d.y + 18);
  await page(`window.batchAMoves = [];
    window.addEventListener("pointermove", e => {
      if (e.isTrusted && e.buttons === 1) requestAnimationFrame(() => {
        const pot = window.__finalBeastWorlds.snapshot().garden.build.pots.find(p=>p.id==="pot-d");
        if (pot.x !== ${d.x}) window.batchAMoves.push(performance.now()-e.timeStamp);
      });
    }, true);`);
  await down(x, y);
  for (const dx of [18, 24, 30, 36, 42, 48]) {
    await mouse("mouseMoved", x + dx, y + 10, { button: "left", buttons: 1 });
    await frames();
  }
  let after = await read();
  assert.notEqual(pot(after, "pot-d").x, d.x, "the held move should paint a draft");
  assert.equal(after.garden.revision, before.garden.revision);
  await send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await up(x + 48, y + 10);
  await frames();
  after = await read();
  assert.equal(pot(after, "pot-d").x, d.x);
  assert.equal(after.garden.revision, before.garden.revision);
  const moves = await page<number[]>("window.batchAMoves");
  assert(moves.length > 0);

  await click("Use Capped Sum");
  await revision(4);
  await click("Garden document", "summary");
  const broken = JSON.parse(saved);
  broken.paths[0].anchors[0] = {
    ...broken.paths[0].anchors[0],
    at: { kind: "distance", value: 99_999 },
    policy: "reject",
  };
  const resources = (await read()).garden.resources;
  await setGardenJson(JSON.stringify(broken));
  await click("Import Garden JSON");
  await wait(
    `document.querySelector("#garden-control-status").textContent.includes("Rejected: path")`,
  );
  assert.equal((await read()).garden.revision, 4);
  assert.deepEqual((await read()).garden.resources, resources);
  await page(`(() => {
    const worlds = window.__finalBeastWorlds;
    const restore = worlds.restoreGarden.bind(worlds);
    window.batchARestore = [];
    worlds.restoreGarden = (text) => {
      const start = performance.now();
      try { return restore(text); }
      finally { window.batchARestore.push(performance.now()-start); }
    };
  })()`);
  for (let i = 0; i < 3; i++) {
    await setGardenJson(withoutWalk);
    await click("Import Garden JSON");
    await revision(5 + 2 * i);
    assert.equal((await read()).garden.build?.walk, undefined);
    assert.equal((await read()).quiet.bound, false);
    assert(
      await page(`!window.__finalBeastWorlds.gardenRoot.getChildByLabel("quiet-sign-entrance")`),
    );
    await click("Restore local Garden");
    await revision(6 + 2 * i);
    assert.equal(await gardenJson(), saved);
  }
  const restored = await read();
  assert(restored.quiet.bound && restored.garden.plants.length === 1);
  assert.equal(restored.garden.resources?.mounted, resources?.mounted);
  assert.equal(restored.garden.resources!.destroyed - resources!.destroyed, 12);
  assert.equal(restored.garden.resources!.created - resources!.created, 12);
  assert.deepEqual(restored.lens, lens);
  assert(restored.garden.build!.walk!.lanterns.every(({ residual }) => residual < 1e-7));
  await click("Garden document", "summary");
  await wheel(...project(lens, 144, -126), -720);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "quiet-alcove" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  const quietVisit = (await read()).activeVisit!;
  await wheel(640, 360, 1000);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "music-garden" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  assert.deepEqual((await read()).lens, quietVisit.sourceLens);
  await click("Garden document", "summary");
  const beforeCueLens = (await read()).lens;
  await click("Run ordered cue");
  await revision(12);
  const cue = await read();
  assert.equal(cue.garden.build?.areas.policy, "capped-sum");
  assert(Math.abs(pot(cue, "pot-d").x - d.x - 10) < 1e-7);
  await click("Garden document", "summary");
  await shot("garden-meadow");
  const stone = project(beforeCueLens, -82, -105);
  if (stone[0] < 270 || stone[0] > 1200 || stone[1] < 10 || stone[1] > 700) {
    // Return from the Alcove restores its crossing Lens exactly; the Stone can
    // be off-screen at that zoom. Pan toward it in bounded, trusted gestures.
    for (let i = 0; i < 3; i++) {
      const point = project((await read()).lens, -82, -105);
      if (point[0] > 330 && point[0] < 950 && point[1] > 80 && point[1] < 580) break;
      const dx = Math.max(-300, Math.min(300, 630 - point[0]));
      const dy = Math.max(-210, Math.min(210, 335 - point[1]));
      await down(680, 540);
      await mouse("mouseMoved", 680 + dx, 540 + dy, { button: "left", buttons: 1 });
      await up(680 + dx, 540 + dy);
      await frames();
    }
  }
  await wheel(...project((await read()).lens, -82, -105), -720);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "seed-planet" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  await wheel(...project((await read()).lens, 176, 6), -720);
  await wait(
    `window.__finalBeastWorlds.snapshot().activeVisit?.entrance === "pond-door" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  const throughB = await read();
  assert(throughB.quiet.bound && throughB.garden.plants.length === 1);
  assert.equal(throughB.garden.build?.walk?.length, cue.garden.build?.walk?.length);
  assert.equal(throughB.garden.revision, cue.garden.revision);
  await shot("garden");
  await wheel(640, 360, 1000);
  await wait(
    `window.__finalBeastWorlds.snapshot().active === "seed-planet" && !window.__finalBeastWorlds.snapshot().transition`,
  );
  assert.deepEqual((await read()).lens, throughB.activeVisit!.sourceLens);
  console.log(
    JSON.stringify({
      garden: "passed",
      pointerToNextFrameMs: moves,
      restoreThroughForegroundSyncMs: await page<number[]>("window.batchARestore"),
      resources: restored.garden.resources,
    }),
  );

  await send("Page.navigate", { url: new URL("/?proof=bridge-span", origin).href });
  await wait(
    `document.querySelector('[aria-label="Bridge construction"] [role="status"]')?.textContent.includes("Span 10")`,
  );
  await click("Bridge document", "summary");
  await click("Save Bridge locally");
  await click("Extend and group the span");
  await wait(`document.querySelector('[role="status"]').textContent.includes("Span 22 · lamp 11")`);
  if (operations) {
    const expected = await Effect.runPromise(
      authority(bridgeSpan()).execute(extendBridge, bridgeCommand(), bridgeGrant()),
    );
    await click("Export Bridge JSON");
    const exported = await page<string>(
      `document.querySelector('[aria-label="Bridge JSON"]').value`,
    );
    assert.deepEqual(JSON.parse(exported), expected.document);
  }
  await shot("bridge");
  await click("Restore local Bridge");
  await wait(
    `document.querySelector('[role="status"]').textContent.includes("Span 10 · lamp 5 · revision 2")`,
  );
  console.log("Bridge reused the same commit and document controls: 10/5 → 22/11 → 10/5.");
  if (tools) await bridgeTools();
  if (linked) await bridgeDefinitions();
  if (operations) {
    await send("Page.navigate", { url: new URL("/?proof=worlds", origin).href });
    await wait("Boolean(window.__finalBeastWorlds)");
    await wheel(464, 366, -655);
    await wait(
      `window.__finalBeastWorlds.snapshot().active === "${GARDEN_ID}" && !window.__finalBeastWorlds.snapshot().transition`,
    );
    for (const id of [...PLANTER_IDS].reverse()) {
      const state = await read();
      const p = pot(state, id);
      await tap(...project(state.lens, p.x, p.y - 6));
    }
    await click("Align & link row");
    await revision(1);
    const state = await read();
    assert.deepEqual(state.garden.build!.row!.children, [...PLANTER_IDS]);
    assert(Math.abs(state.garden.build!.links.distributionResidual!) < 1e-7);
    assert(Math.abs(state.garden.build!.links.badgeResidual!) < 1e-7);
    await click("Garden document", "summary");
    await click("Export Garden JSON");
    const document = JSON.parse(await gardenJson());
    const sign = document.nodes.find(({ id }: { id: string }) => id === "quiet-sign").pose;
    const expected = await Effect.runPromise(
      authority(gardenDocument(sign)).execute(
        gardenRow,
        gardenRowCommand(PLANTER_IDS),
        gardenRowGrant,
      ),
    );
    assert.deepEqual(document, expected.document);
    await click("Garden document", "summary");
    await shot("row");
    console.log("B1 trusted Garden and Bridge operations match headless documents and residuals.");
    if (tools) await gardenTools();
    if (linked) await gardenDefinitions();
  }
}

try {
  await send("Emulation.setDeviceMetricsOverride", {
    width: narrow ? 390 : 1280,
    height: narrow ? 800 : 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  if (instrument) await gardenInstrument();
  else if (pond) await pondSignal();
  else if (overview) await gardenOverview();
  else if (focusJourney) await gardenFocusJourney();
  else if (language) await languageRoom();
  else if (story) await storyMachine();
  else await batchA();
} finally {
  ws.close();
}
