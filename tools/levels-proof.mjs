// Plays the game headlessly in Chrome (desktop + 390x844): each level's tutorial ghost, a wrong
// move refused with advice, the win the engine verifies, and progress persisting across a reload.
import { chromium } from "/home/box/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
const root = new URL("../docs", import.meta.url).pathname;
const out = process.env.SHOTS ?? "/workspace/troy-3-shots";
const only = process.env.LEVELS?.split(",");
fs.mkdirSync(out, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split("?")[0]));
  if (p.endsWith("/")) p += "index.html";
  fs.readFile(p, (e, d) => (e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "content-type": types[path.extname(p)] || "application/octet-stream" }), r.end(d))));
}).listen(8824);
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] });
const w = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
const checks = [];
const check = (ok, what, extra) => { checks.push({ ok: !!ok, what }); console.log(ok ? "  ✓" : "  ✗", what, ok ? "" : JSON.stringify(extra ?? "").slice(0, 400)); };
const T = (p, f, ...a) => p.evaluate(([f, a]) => window.__troy3[f](...a), [f, a]);
const G = (p) => T(p, "game");
async function drag(p, a, b, steps = 18) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await w(60); await p.mouse.move(b.x, b.y, { steps }); await w(150); await p.mouse.up(); await w(300); }
async function tap(p, a) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await w(40); await p.mouse.up(); await w(250); }
const S = (p, place, id) => T(p, "screen", place, id);
const A = (p, place, id) => T(p, "anchor", place, id);
const W = (p, x, y) => T(p, "worldToScreen", x, y);
async function waitWin(p, ms = 4000) { for (let t = 0; t < ms; t += 100) { if ((await G(p)).won) return true; await w(100); } return false; }
async function enter(p, place) {
  const vp = p.viewportSize();
  for (let i = 0; i < 60; i++) {
    const n = await T(p, "nav");
    if (n.active === place) { await w(800); return n; }
    if (n.transition) { await w(300); continue; }
    const at = await T(p, "doorOf", place);
    const inView = at && at.x > 20 && at.y > 20 && at.x < vp.width - 20 && at.y < vp.height - 20;
    const where = inView ? at : { x: vp.width / 2, y: vp.height / 2 };
    await p.mouse.move(where.x, where.y);
    await p.mouse.wheel(0, inView ? -120 : 240); await w(80);
  }
  console.log("    enter failed", place, JSON.stringify(await T(p, "doorOf", place)), JSON.stringify(await T(p, "lens")));
  return T(p, "nav");
}
async function home(p) {
  for (let i = 0; i < 4 && (await T(p, "nav")).active !== "ring"; i++) {
    if (await p.evaluate(() => document.querySelector("button.back").hidden)) { const v = p.viewportSize(); await p.mouse.move(v.width / 2, v.height / 2); await p.mouse.wheel(0, 600); await w(600); continue; }
    try { await p.click("button.back", { timeout: 3000 }); } catch { console.log("    back click failed", JSON.stringify(await T(p, "nav")).slice(0, 300)); await p.screenshot({ path: "/tmp/dbg-back.png" }); continue; }
    for (let k = 0; k < 20 && (await T(p, "nav")).transition; k++) await w(150); await w(400);
  }
}
async function begin(p, i, place) {
  await T(p, "start", i); await w(300);
  if (place !== "ring") { await home(p); await enter(p, place); }
  else await home(p);
  await w(300);
}

const play = {
  async seat(p, tag) {
    const lo = await S(p, "ring", "lodivi");
    await drag(p, await S(p, "ring", "de"), { x: lo.x - 25, y: lo.y + 8 });
    const g = await G(p);
    check(!g.won && /touch|seat/.test(g.advice), "SEAT wrong: dropping on LODiVi (touch or its seat) does not attach; advice names why", g);
    await drag(p, await S(p, "ring", "de"), await A(p, "ring", "st-fail"));
    check(await waitWin(p), "SEAT won: the engine holds an attach edge de→✕");
    await w(350); await p.screenshot({ path: `${out}/${tag}-L1-win.png` });
  },
  async bend(p) {
    const h0 = await T(p, "anchor", "ring", "loop").then(async (o) => W(p, 250, -250));
    await drag(p, h0, { x: h0.x + 60, y: h0.y - 50 });
    const g = await G(p);
    check(!g.won && /DeDiVi|violet/.test(g.advice), "BEND wrong: violet horn refused (relationship) → advice", g);
    const h1 = await W(p, 250, 250);
    await drag(p, h1, { x: h1.x + 50, y: h1.y + 50 });
    check(await waitWin(p), "BEND won: path reshaped, every joint still on its station");
  },
  async whole(p, tag) {
    await w(200);
    await p.screenshot({ path: `${out}/${tag}-L3-tutorial.png` });
    const gh = await G(p);
    check(gh.ghost && gh.ghost.kind === "drag", "WHOLE tutorial: ghost hand demonstrates the first drag", gh.ghost);
    await drag(p, await S(p, "ring", "cudivi"), await A(p, "ring", "st-organize"));
    const g = await G(p);
    check(!g.won && /sigil/.test(g.advice), "WHOLE wrong: cudivi on ▤ is refused by name → advice", g);
    await drag(p, await S(p, "ring", "odivi"), await A(p, "ring", "st-organize"));
    await drag(p, await S(p, "ring", "cudivi"), await A(p, "ring", "st-prepare"));
    check(await waitWin(p), "WHOLE won: seven seats attached, the score has no holes");
  },
  async carry(p, tag) {
    await p.waitForFunction(() => window.__troy3.facts().forge.backend !== "loading", null, { timeout: 20000 });
    await tap(p, await S(p, "forge", "carrier"));
    await w(2500);
    let g = await G(p);
    check(!g.won && /lane/.test(g.advice), "CARRY wrong: carry blocked by De (collision) → advice", g);
    await drag(p, await S(p, "forge", "de"), await W(p, 40, 190));
    await tap(p, await S(p, "forge", "carrier"));
    check(await waitWin(p, 6000), "CARRY won: motion reported carrier×shelf");
    await w(300); await p.screenshot({ path: `${out}/${tag}-L4-win.png` });
  },
  async slalom(p, tag) {
    await drag(p, await S(p, "forge", "cudivi"), await W(p, 40, -170)); // into the pillar
    let g = await G(p);
    check(!g.won && /overlap|lane/.test(g.advice), "SLALOM wrong: dropping into the pillar is refused (overlap)", g);
    await w(300); await p.screenshot({ path: `${out}/${tag}-L5-later.png` });
    await drag(p, await S(p, "forge", "cudivi"), await W(p, 170, 190));
    await drag(p, await S(p, "forge", "de"), await W(p, -90, 190));
    await tap(p, await S(p, "forge", "carrier"));
    check(await waitWin(p, 6000), "SLALOM won: two cleared, delivered");
  },
  async want(p, tag) {
    await drag(p, await S(p, "vault", "lodivi"), await W(p, -230, 160));
    let g = await G(p);
    check(!g.won, "WANT wrong: ⟳ truth reads 0.4, not won", g);
    await drag(p, await S(p, "vault", "lodivi"), await W(p, -190, -40));
    check(await waitWin(p), "WANT won: evaluateArea reads 1 in ♥");
  },
  async record(p) {
    await tap(p, await W(p, 0, 0));
    await p.click("button.save"); await w(200);
    await p.click("button.forge"); await w(300);
    let g = await G(p);
    check(!g.won && /forged/.test(g.advice), "RECORD wrong: ☠ forged document refused whole → advice", g);
    await drag(p, await S(p, "vault", "tidivi"), await W(p, 220, -40));
    await p.click("button.restore"); await w(300);
    check(await waitWin(p), "RECORD won: Σ≤1 saved and restored byte-exact");
  },
  async ritual(p) {
    const de = await S(p, "vault", "de");
    await p.click("button.ritual");
    await p.mouse.move(de.x, de.y); await p.mouse.down(); await p.mouse.move(de.x + 20, de.y + 10, { steps: 4 });
    await w(2600); await p.mouse.up(); await w(300);
    let g = await G(p);
    check(!g.won && /hand/.test(g.advice), "RITUAL wrong: holding a div refuses its cue (gesture) → advice", g);
    await p.click("button.ritual");
    check(await waitWin(p, 6000), "RITUAL won: seven timed commands landed");
  },
  async triad(p, tag) {
    await drag(p, await S(p, "vault", "odivi"), await W(p, -230, 160));
    check(await waitWin(p), "TRIAD won: three in truth → persisted arrange");
    await w(350); await p.screenshot({ path: `${out}/${tag}-L9-win.png` });
  },
};
const plan = [["seat", "ring"], ["bend", "ring"], ["whole", "ring"], ["carry", "forge"], ["slalom", "forge"], ["want", "vault"], ["record", "vault"], ["ritual", "vault"], ["triad", "vault"]];

async function run(tag, ctx) {
  console.log(`\n== ${tag}`);
  const c = await browser.newContext(ctx);
  const p = await c.newPage();
  p.on("pageerror", (e) => errs.push(`${tag}: ${String(e.stack).slice(0, 400)}`));
  p.on("console", (m) => ["error", "warning"].includes(m.type()) && errs.push(`${tag} ${m.type()}: ${m.text().slice(0, 300)}`));
  await p.goto("http://localhost:8824/");
  await p.waitForFunction(() => window.__troy3 && window.__troy3.game, null, { timeout: 30000 });
  await w(1500);
  const g0 = await G(p);
  check(g0.level === 0 && g0.ghost, "fresh start: level 1 with its ghost hint", g0);
  await p.screenshot({ path: `${out}/${tag}-L1-tutorial.png` });
  for (const [i, [id, place]] of plan.entries()) {
    if (only && !only.includes(id) && plan.findIndex(([x]) => only.includes(x)) < i) continue;
    await begin(p, i, place);
    const g = await G(p);
    if (g.id !== id) { check(false, `${id} reachable`, g); continue; }
    await play[id](p, tag);
    await w(2800);
  }
  await home(p); await w(400);
  await p.screenshot({ path: `${out}/${tag}-levels.png` });
  const before = (await G(p)).cleared;
  await p.reload();
  await p.waitForFunction(() => window.__troy3 && window.__troy3.game, null, { timeout: 30000 });
  await w(800);
  const after = await G(p);
  check(JSON.stringify(after.cleared) === JSON.stringify(before) && after.level > 0, "progress (a World document) survives reload", { before, after });
  await c.close();
}
await run("desktop", { viewport: { width: 1440, height: 900 } });
await run("phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
console.log("\nerrors:", errs.length ? errs : "none");
const bad = checks.filter((c) => !c.ok);
console.log(`${checks.length - bad.length}/${checks.length} checks passed`);
await browser.close(); srv.close();
process.exit(bad.length || errs.length ? 1 : 0);
