// Headless proof + screenshots: `bun run proof` (builds, then drives the real page in Chrome at
// desktop and 390x844). Fails on any console error/warning or broken expectation.
import { chromium } from "/home/box/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const root = new URL("../docs", import.meta.url).pathname;
const out = process.env.SHOTS ?? "/workspace/troy-3-shots";
fs.mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0]));
  if (p.endsWith("/")) p += "index.html";
  fs.readFile(p, (e, d) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }), r.end(d))));
}).listen(8823);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
const checks = [];
const check = (ok, what, extra) => { checks.push({ ok: !!ok, what }); console.log(ok ? "  ✓" : "  ✗", what, ok ? "" : JSON.stringify(extra ?? "")); };
const T = (p, f, ...a) => p.evaluate(([f, a]) => window.__troy3[f](...a), [f, a]);
const facts = (p) => T(p, "facts");
async function drag(p, a, b, steps = 16) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await w(60); await p.mouse.move(b.x, b.y, { steps }); await w(150); await p.mouse.up(); await w(250); }
async function tap(p, a) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await w(40); await p.mouse.up(); await w(200); }
async function enter(p, id, place) {
  const vp = p.viewportSize();
  for (let i = 0; i < 60; i++) {
    const n = await T(p, "nav");
    if (n.active === place) { await w(700); return T(p, "nav"); }
    if (n.transition) { await w(300); continue; }
    const at = await p.evaluate((id) => window.__troy3.door(id), id);
    const inView = at && at.x > 20 && at.y > 20 && at.x < vp.width - 20 && at.y < vp.height - 20;
    const where = inView ? at : { x: vp.width / 2, y: vp.height / 2 };
    await p.mouse.move(where.x, where.y);
    await p.mouse.wheel(0, inView ? -120 : 240); await w(80);
  }
  return T(p, "nav");
}
async function back(p) { await p.click("button.back"); for (let i = 0; i < 20 && (await T(p, "nav")).transition; i++) await w(150); await w(300); return T(p, "nav"); }
async function listeners(p) {
  const s = await p.context().newCDPSession(p);
  const { result } = await s.send("Runtime.evaluate", { expression: "window" });
  const { listeners } = await s.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
  const { result: d } = await s.send("Runtime.evaluate", { expression: "document" });
  const doc = await s.send("DOMDebugger.getEventListeners", { objectId: d.objectId });
  await s.detach();
  return listeners.length + doc.listeners.length;
}

async function run(name, ctx) {
  console.log(`\n== ${name}`);
  const c = await browser.newContext(ctx);
  const p = await c.newPage();
  p.on("pageerror", (e) => errs.push(`${name}: ${String(e.stack).slice(0, 400)}`));
  p.on("console", (m) => ["error", "warning"].includes(m.type()) && errs.push(`${name} ${m.type()}: ${m.text().slice(0, 300)}`));
  await p.goto("http://localhost:8823/");
  await p.waitForFunction(() => window.__troy3 && window.__troy3.facts().forge.backend !== "loading", null, { timeout: 30000 });
  await w(900);
  await p.screenshot({ path: `${out}/${name}-1-ring.png` });
  const L0 = await listeners(p);
  let f = await facts(p);
  check(f.forge.backend === "ready", "collision backend (pinned Rapier) verified + ready");
  check(f.ring.playback === "loop" && f.ring.beat >= 0, "ring score playing (behavior timeline)");
  const S = (id) => T(p, "world", "ring", id);
  // free horn (segment 1 control) → loop reshapes, organize div rides it
  const od0 = await S("odivi");
  const h1 = await T(p, "worldToScreen", 250, 250);
  await drag(p, h1, { x: h1.x + 60, y: h1.y + 40 });
  f = await facts(p);
  const od1 = await S("odivi");
  check(f.ring.revision === 1 && Math.hypot(od1.x - od0.x, od1.y - od0.y) > 3, "free horn: path edit committed, seated div rode the live anchor", { f: f.ring, od0, od1 });
  // guarded horn → DeDiVi refuses, nothing changes
  const h0 = await T(p, "worldToScreen", 250, -250);
  await drag(p, h0, { x: h0.x + 70, y: h0.y - 50 });
  f = await facts(p);
  check(f.ring.revision === 1 && f.feelings.some((x) => x.kind === "no" && /relationship/.test(x.why ?? "")), "guarded horn: refused by DeDiVi's two joints (relationship), poses restored", f.feelings.slice(-3));
  await w(400);
  await p.screenshot({ path: `${out}/${name}-2-ring-refusal.png` });
  // touching is not belonging: De dropped beside LODiVi stays loose
  const lo = await S("lodivi");
  await drag(p, await S("de"), { x: lo.x - 30, y: lo.y + 10 });
  f = await facts(p);
  check(!f.ring.deSeated && f.feelings.some((x) => x.kind === "blush"), "De touching LODiVi only blushes (touch ≠ belong)");
  // De onto the empty FAIL seat → attach
  const fail = await p.evaluate(() => window.__troy3.failSeat());
  await drag(p, await S("de"), fail);
  f = await facts(p);
  check(f.ring.deSeated, "De dropped on ✕ seat joins by attach", f.ring);
  // grab a seated div → whole family moves through the joints
  const loop0 = f.ring.loop;
  const ti = await S("lodivi");
  await drag(p, ti, { x: ti.x - 40, y: ti.y + 20 });
  f = await facts(p);
  check(Math.hypot(f.ring.loop.x - loop0.x, f.ring.loop.y - loop0.y) > 5, "grabbing one seated div moves the whole loop (joint)", f.ring.loop);
  // tap sings, never navigates
  await tap(p, await S("odivi"));
  check((await T(p, "nav")).active === "ring" && (await facts(p)).feelings.some((x) => x.kind === "yes"), "tap sings, never navigates");

  // ---- VAULT through TiDivi's eye
  const lens0 = await T(p, "lens");
  let n = await enter(p, "tidivi", "vault");
  const entryLens = n.visits?.at(-1)?.sourceLens;
  check(n.active === "vault", "zoom into TiDivi's eye enters the VAULT", n);
  await w(600);
  await w(700);
  f = await facts(p);
  check(f.ring.playback === "idle", "ring score stopped while away (no ticking home)");
  const V = (id) => T(p, "world", "vault", id);
  await p.click("button.save"); await w(200);
  const savedPos = (await facts(p)).vault.positions;
  const lo2 = await V("lodivi");
  await drag(p, lo2, await T(p, "worldToScreen", -170, -60));
  f = await facts(p);
  check(Math.abs(f.vault.positions.lodivi.x + 170) < 2, "relic carried into ♥ want (Areas colour it)", { lo2, pos: f.vault.positions.lodivi, feel: f.feelings.slice(-2) });
  await tap(p, await T(p, "worldToScreen", 0, 0));
  check((await facts(p)).vault.policy === "capped-sum", "tap altar: area policy edit committed");
  await w(300);
  await p.screenshot({ path: `${out}/${name}-3-vault.png` });
  const rev = (await facts(p)).vault.revision;
  await p.click("button.forge"); await w(300);
  f = await facts(p);
  check(f.vault.refusedRestores === 1 && f.vault.revision === rev && f.feelings.some((x) => /area/.test(x.why ?? "")), "☠ forged document refused whole (area), nothing replaced");
  await p.click("button.restore"); await w(300);
  f = await facts(p);
  check(JSON.stringify(f.vault.positions) === JSON.stringify(savedPos) && f.vault.policy === "strongest", "⟲ restore returns the exact saved document");
  await p.click("button.ritual"); await w(2900);
  f = await facts(p);
  check(f.vault.cues === 7, "⏱ ritual: 7 timed headless commands landed", f.vault);
  // ritual while holding a div → refused cues
  await p.click("button.restore"); await w(200);
  const de = await V("de");
  await p.click("button.ritual");
  await p.mouse.move(de.x, de.y); await p.mouse.down(); await p.mouse.move(de.x + 30, de.y + 10, { steps: 5 });
  await w(2700); await p.mouse.up(); await w(300);
  f = await facts(p);
  check(f.vault.refusedCues > 0, "cues refused while a div is held (gesture)", f.vault);
  const ov = await T(p, "overview");
  check(ov && ov.lens, "second read-only Lens open on the vault", ov);
  // ---- Return exact
  n = await back(p);
  const lens1 = await T(p, "lens");
  check(n.active === "ring" && ["x", "y", "zoom"].every((k) => Math.abs(lens1[k] - entryLens[k]) < 1e-9), "↩ Return restores the exact Lens you entered from", { entryLens, lens1 });
  void lens0;
  await w(500);
  check((await facts(p)).ring.playback === "loop", "ring score resumes at home");

  // ---- FORGE through DiViS's slot
  n = await enter(p, "divis", "forge");
  await w(600);
  check(n.active === "forge", "zoom into DiViS's slot enters the FORGE", n);
  await w(600);
  const F = (id) => T(p, "world", "forge", id);
  await tap(p, await F("carrier"));
  await p.waitForFunction(() => !window.__troy3.facts().forge.running, null, { timeout: 8000 }).catch(() => {});
  await w(300);
  f = await facts(p);
  check(f.forge.blocked === 1 && /de/.test(f.forge.lastHit ?? ""), "first carry: motion blocked by collision with De (named pair)", f.forge);
  await p.screenshot({ path: `${out}/${name}-4-forge-blocked.png` });
  const dePos = await F("de");
  const pillar = await T(p, "worldToScreen", 40, -170);
  await drag(p, dePos, pillar);
  f = await facts(p);
  check(f.forge.de.x === 40 && f.forge.de.y === 40 && f.feelings.some((x) => /collision de|collision print|collision carrier/.test(x.why ?? "")), "dropping De into the pillar is refused (overlap check)", f.forge);
  await drag(p, await F("de"), await T(p, "worldToScreen", 40, 200));
  await tap(p, await F("carrier"));
  await p.waitForFunction(() => window.__troy3.facts().forge.delivered >= 1, null, { timeout: 8000 }).catch(() => {});
  f = await facts(p);
  check(f.forge.delivered === 1, "second carry reaches oDivi's shelf (delivered)", f.forge);
  await w(500);
  await p.screenshot({ path: `${out}/${name}-5-forge-delivered.png` });
  // start a carry and leave mid-run: the run is checkpointed and stops ticking
  await tap(p, await F("carrier"));
  n = await back(p);
  await w(400);
  f = await facts(p);
  check(n.active === "ring" && !f.forge.running && f.forge.phase === "none", "leaving the forge checkpoints and stops the simulation");
  const L1 = await listeners(p);
  check(L1 <= L0, "no leaked window/document listeners after two visits", { L0, L1 });
  // map
  await p.goto("http://localhost:8823/map/"); await w(500);
  await p.screenshot({ path: `${out}/${name}-6-map.png`, fullPage: false });
  await c.close();
}

await run("desktop", { viewport: { width: 1440, height: 900 } });
await run("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
console.log("\nerrors:", errs.length ? errs : "none");
const bad = checks.filter((c) => !c.ok);
console.log(`${checks.length - bad.length}/${checks.length} checks passed`);
await browser.close();
srv.close();
process.exit(bad.length || errs.length ? 1 : 0);
