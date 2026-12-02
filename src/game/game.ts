/**
 * The game loop over the one World. Starting a level loads its World document through the engine's
 * validated restore; every frame the level's `won` asks the engine (documents + engine-reported
 * counters) whether it is won. The coach shows the next move as a ghost hand — on start, after
 * idling, and right after a refusal, with advice picked by the refusal's own reason. While you hold
 * something, `chooseSnap` (final-beast spatial-tool guides) lights the target you are near.
 */
import {
  chooseSnap,
  constructionPoint,
  defineSnapRules,
  pathControlPoint,
  projectLens,
  unprojectLens,
  WorldRejected,
  type Construction,
  type LiveWorld,
  type NoteOutput,
  type WorldExecution,
} from "../engine";
import type { Feel } from "../kit/feel";
import { RING } from "../world/model";
import { makeCoach, type GhostFrame } from "./coach";
import { levels, type Counters, type Ghost, type PlaceId, type Target } from "./levels";
import type { makeProgress } from "./progress";

type P = { x: number; y: number };
const O = { x: 0, y: 0 };
const IDLE_MS = 9000;
const STEP_MS = 1700;

export type GameDeps = Readonly<{
  live: LiveWorld;
  execution: WorldExecution;
  progress: ReturnType<typeof makeProgress>;
  feel: Feel;
  sound: NoteOutput;
  /** engine-reported counts from the places (motion contacts, restores, cues) */
  counters: () => Counters;
  /** reset a place's runtime (stop a carry, a ritual) before its document is replaced */
  reset: (place: PlaceId) => void;
  active: () => string;
  /** screen point of the entrance into `place`, from the home ring */
  door: (place: string) => P | undefined;
}>;

export function makeGame(d: GameDeps) {
  const { live, execution, progress, feel, sound } = d;
  const read = (w: PlaceId) => execution.read(w)!;
  let index = progress.current();
  let base: Counters = d.counters();
  let won = false;
  let next: number | undefined;
  let clock = 0;
  let lastInput = 0;
  let wins = 0;
  let refusals = 0;
  let press: P | undefined;
  let latched: string | undefined;
  const state = (j: number) => (progress.cleared(levels[j]!.id) ? "cleared" : progress.unlocked(j) ? "open" : "locked");
  const coach = makeCoach(levels, (i) => start(i));
  coach.onHint(() => coach.showGhost());
  const level = () => levels[index]!;
  const delta = (): Counters => {
    const c = d.counters();
    return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v - base[k as keyof Counters]])) as Counters;
  };

  function start(i: number) {
    if (!progress.unlocked(i)) return;
    index = i;
    progress.goto(i);
    const l = level();
    d.reset(l.place);
    const prepared = execution.prepareRestore(l.place, JSON.stringify(l.start()));
    const done = prepared instanceof WorldRejected ? prepared : execution.commit(prepared);
    if (done instanceof WorldRejected) feel.show(undefined, "no", l.name, `${done.reason}${done.detail ? ` ${done.detail}` : ""}`);
    base = d.counters();
    won = false;
    next = undefined;
    lastInput = clock;
    coach.level(i, l, state);
    coach.showGhost();
  }

  // ---- what the ghost points at, in screen space (only real engine positions)
  const screen = (p: P) => projectLens(live.camera.read(), live.camera.viewport(), p);
  const where = (c: Construction, t: Target): P | undefined => {
    if ("point" in t) return t.point;
    if ("id" in t) return constructionPoint(c, t.id, O);
    const at = constructionPoint(c, "loop", O) ?? O;
    const ctl = pathControlPoint(c.document.paths[0]!.spec, { kind: "control", segment: t.horn });
    return ctl && { x: ctl.x + at.x, y: ctl.y + at.y };
  };
  const buttonAt = (name: string): P | undefined => {
    const b = document.querySelector<HTMLElement>(`button.${name}`);
    if (!b || b.hidden) return;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const frameOf = (g: Ghost): GhostFrame | undefined => {
    const l = level();
    const c = read(l.place);
    if (g.kind === "button") {
      const at = buttonAt(g.button);
      return at && { kind: "tap", at };
    }
    if (g.kind === "tap") {
      const at = where(c, g.at);
      return at && { kind: "tap", at: screen(at) };
    }
    const a = where(c, g.from);
    const b = where(c, g.to);
    return a && b ? { kind: "drag", from: screen(a), to: screen(b) } : undefined;
  };
  const ghostFrame = (): GhostFrame | undefined => {
    const l = level();
    const active = d.active();
    if (active !== l.place) {
      if (active === RING) {
        const at = d.door(l.place);
        return at && { kind: "zoom", at };
      }
      const at = buttonAt("back");
      return at && { kind: "back", at };
    }
    const step = Math.floor(clock / STEP_MS) % l.ghost.length;
    return frameOf(l.ghost[step]!);
  };

  // ---- refusals and blushes pick advice; the ghost replays
  const unlisten = feel.listen((kind, why) => {
    if (!why || (kind !== "no" && kind !== "blush")) return;
    refusals++;
    const head = why.split(/[ :]/)[0]!;
    const text = level().advice[head];
    coach.advise(text ?? `✕ ${why}`);
    coach.showGhost(4000);
  });
  const onDown = (e: PointerEvent) => {
    lastInput = clock;
    press = { x: e.clientX, y: e.clientY };
    if (!(e.target as HTMLElement).closest?.(".card, .levels")) coach.hideGhost();
  };
  const onMove = (e: PointerEvent) => press && (press = { x: e.clientX, y: e.clientY });
  const onUp = () => ((press = undefined), (latched = undefined));
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onUp, true);

  /** spatial-tool guides: the level's drop targets, chosen by the engine's snap rule */
  const guideNow = (): P | undefined => {
    const l = level();
    if (!press || d.active() !== l.place) return;
    const c = read(l.place);
    const guides = l.ghost.flatMap((g, i) => {
      if (g.kind !== "drag") return [];
      const at = where(c, g.to);
      return at ? [{ id: `g${i}`, at, priority: 0 }] : [];
    });
    if (!guides.length) return;
    const rules = defineSnapRules({ enter: 80, leave: 110, guides });
    const p = unprojectLens(live.camera.read(), live.camera.viewport(), press);
    const hit = chooseSnap(rules, p, latched);
    latched = hit?.id;
    return hit && screen(hit.at);
  };

  const celebrate = () => {
    const l = level();
    won = true;
    wins++;
    progress.clear(l.id);
    const all = progress.count() === levels.length;
    coach.win(l, all);
    coach.hideGhost();
    [72, 76, 79, 84].forEach((midi, i) => setTimeout(() => sound.play({ midi, durationMs: 260, at: O }), i * 110));
    coach.level(index, l, state);
    if (index + 1 < levels.length) next = clock + 2600;
  };

  start(Math.min(index, levels.length - 1));
  return {
    tick(ms: number) {
      clock += ms;
      const l = level();
      if (!won && l.won(read, delta())) celebrate();
      if (next !== undefined && clock >= next) start(index + 1);
      if (!won && clock - lastInput > IDLE_MS && !coach.ghostVisible()) {
        coach.showGhost(5200);
        lastInput = clock;
      }
      coach.gauge(l.gauge?.(read));
      coach.guide(guideNow());
      coach.tick(ms, ghostFrame());
    },
    start,
    facts: () => ({
      level: index,
      id: level().id,
      won,
      wins,
      refusals,
      cleared: levels.filter((l) => progress.cleared(l.id)).map((l) => l.id),
      counters: delta(),
      ghost: coach.ghostVisible() ? ghostFrame() : undefined,
      advice: coach.adviceText(),
    }),
    dispose() {
      unlisten();
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      coach.dispose();
    },
  };
}
