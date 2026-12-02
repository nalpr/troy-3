/**
 * FORGE — entered through DiViS's print slot. ODiVi the carrier hauls a fresh print to oDivi's
 * shelf. The carry is a final-beast SIMULATION (fixed-step, engine time) running MOTION through the
 * constraint solver (the print is joined to ODiVi's back, so it moves by the solver), with
 * collision BLOCKING from the pinned Rapier adapter: the first obstruction clips the step and the
 * carry stops right there, naming the two colliders. Runtime state is never the World: only an
 * explicit checkpoint `commit` publishes it. De sits in the lane — the first print fails at De.
 * Carry De (or ODiVi) somewhere else; a drop that would overlap anything is refused.
 * The forge ticks only while entered (tickPolicy "entered").
 */
import { Effect, Exit, Scope } from "effect";
import { Container, Graphics } from "pixi.js";
import {
  compileColliders,
  compileMotionSimulation,
  constructionPoint,
  motionBinding,
  MotionCollisionRejected,
  SimulationRejected,
  startSimulationSession,
  WorldRejected,
  type CollisionQueries,
  type CompiledColliders,
  type Construction,
  type MotionIntent,
  type MotionState,
  type SimulationSession,
  type WorldScene,
} from "../engine";
import { Projection, type View } from "../kit/projection";
import { openCollision } from "../kit/rapier";
import { base, neon } from "../style/tokens";
import { floor, frame, glyph } from "./draw";
import { monster } from "./glyphs";
import { ARENA, CARRIER_START, FORGE, forgeColliders, forgeMotion, forgeSimulation, SHELF, SPEED } from "./model";
import { DIV_SCALE, type Ctx, type Place } from "./place";

const O = { x: 0, y: 0 };
type Session = SimulationSession<MotionState, readonly MotionIntent[]>;

function look(node: { id: string; kind: string }) {
  const c = new Container();
  if (node.kind === "print") {
    c.addChild(
      new Graphics().rect(-20, -20, 40, 40).fill({ color: base.void }).rect(-20, -20, 40, 40).stroke({ color: neon.magenta, width: 3 }),
      glyph("⎙", neon.magenta, 24),
    );
  } else if (node.kind === "pillar") {
    c.addChild(new Graphics().rect(-34, -70, 68, 140).fill({ color: base.deep }).rect(-34, -70, 68, 140).stroke({ color: base.dim, width: 2 }));
  } else {
    const m = monster(node.kind);
    m.root.scale.set(node.kind === "odivi" ? DIV_SCALE * 1.05 : DIV_SCALE * 1.05);
    c.addChild(m.root);
  }
  return c;
}

export const makeForge = Effect.fn("Troy3.forge")(function* (ctx: Ctx) {
  const { live, execution, feel, sound } = ctx;
  const projection = new Projection(execution, FORGE, look);
  const compiled = compileColliders(forgeColliders);
  if (compiled instanceof Error) return yield* compiled;
  const colliders: CompiledColliders = compiled;
  let queries: CollisionQueries | undefined;
  let backend: "loading" | "ready" | "failed" = "loading";
  const loading = yield* Effect.forkScoped(
    openCollision().pipe(
      Effect.tap((q) => Effect.sync(() => ((queries = q), (backend = "ready")))),
      Effect.catch((e) => Effect.sync(() => ((backend = "failed"), console.warn("collision backend", e.detail)))),
    ),
  );
  void loading;
  let fg: View | undefined;
  let run: { scope: Scope.Closeable; session: Session; started: boolean } | undefined;
  let delivered = 0;
  let blocked = 0;
  let lastHit: string | undefined;
  let stack = 0;
  const unbind: (() => void)[] = [];
  const item = (id: string) => fg?.items.get(id);
  const point = (id: string, c: Construction = projection.current()) => constructionPoint(c, id, O) ?? O;

  const end = (checkpoint: boolean) => {
    if (!run) return;
    const r = run;
    run = undefined;
    projection.runtime = undefined;
    if (checkpoint) {
      const done = r.session.commit();
      if (done instanceof SimulationRejected) feel.show(item("carrier"), "no", "ODiVi", `${done.reason}${done.detail ? ` ${done.detail}` : ""}`);
    }
    Effect.runSync(Scope.close(r.scope, Exit.void));
  };
  yield* Effect.addFinalizer(() => Effect.sync(() => (end(false), unbind.splice(0).forEach((f) => f()))));

  const carry = () => {
    if (run) return;
    if (!queries) {
      feel.show(item("carrier"), "no", "ODiVi", `backend ${backend}`);
      return;
    }
    const base = projection.committed;
    const sim = compileMotionSimulation(forgeSimulation, forgeMotion, base, { queries, colliders });
    if (sim instanceof SimulationRejected) {
      feel.show(item("carrier"), "no", "ODiVi", `${sim.reason}${sim.detail ? ` ${sim.detail}` : ""}`);
      return;
    }
    const scope = Effect.runSync(Scope.make());
    const session = Effect.runSync(startSimulationSession(sim, motionBinding(execution, FORGE)).pipe(Scope.provide(scope)));
    session.start();
    run = { scope, session, started: false };
    projection.runtime = () => session.observe();
    sound.play({ midi: 74, durationMs: 160, at: point("carrier") });
  };

  const step = (ms: number) => {
    if (!run) return;
    const from = point("carrier", projection.committed);
    const dir = { x: SHELF.x - from.x, y: SHELF.y - from.y };
    const len = Math.hypot(dir.x, dir.y) || 1;
    const intent = run.started ? undefined : [{ node: "carrier", velocity: { x: (dir.x / len) * SPEED, y: (dir.y / len) * SPEED } }];
    const s = run.session.advance(ms, intent);
    if (s instanceof SimulationRejected) {
      if (s.reason === "overrun") return; // an overrun admits no time (engine rule); try next frame
      const why = s instanceof MotionCollisionRejected ? `collision ${s.issue.kind}` : `${s.reason}${s.detail ? ` ${s.detail}` : ""}`;
      feel.show(item("carrier"), "no", "ODiVi", why);
      end(false);
      return;
    }
    if (s.tick > 0) run.started = true;
    const o = (s.state as MotionState).outcomes[0];
    if (!o?.obstruction) return;
    const pair = [o.obstruction.a, o.obstruction.b];
    const other = pair.find((p) => p !== "carrier" && p !== "print") ?? pair[1]!;
    lastHit = pair.join("×");
    end(true);
    if (other === "shelf") {
      delivered++;
      stack++;
      feel.show(item("shelf"), "yes");
      feel.show(item("carrier"), "yes");
      sound.play({ midi: 69, durationMs: 300, at: SHELF });
      sound.play({ midi: 76, durationMs: 420, at: SHELF });
      // hand-over: ODiVi walks back for the next print (one committed edit; the print rides the joint)
      const at = point("carrier", projection.committed);
      projection.apply([{ kind: "move", id: "carrier", edit: { translate: { x: CARRIER_START.x - at.x, y: CARRIER_START.y - at.y } } }]);
    } else {
      blocked++;
      feel.show(item("carrier"), "no", "ODiVi", `collision ${lastHit}`);
      feel.show(item(other), other === "de" ? "yes" : "no");
      if (other === "de") feel.show(item("print"), "no");
      sound.play({ midi: 40, durationMs: 300, at: point("carrier") });
    }
  };

  /** a carried thing may not be dropped into anything: ask the same collision queries */
  const overlapping = (view: Construction): WorldRejected | undefined => {
    if (!queries) return;
    const scene = queries.scene(colliders, view);
    if (scene instanceof Error) return new WorldRejected({ world: FORGE, reason: "proposal", detail: `collision ${scene.reason}` });
    for (const id of ["carrier", "print", "de", "cudivi"]) {
      const contacts = scene.overlaps(id);
      if (contacts instanceof Error) continue;
      const hit = contacts.find((c) => c.kind === "penetration" && !(["carrier", "print"].includes(c.a) && ["carrier", "print"].includes(c.b)));
      if (hit) return new WorldRejected({ world: FORGE, reason: "proposal", detail: `collision ${hit.a}×${hit.b}` });
    }
  };

  const makeView = (kind: "foreground" | "preview") => {
    const shelfStack = new Graphics({ eventMode: "none" });
    let drawnStack = -1;
    const view = projection.view(kind, {
      under: (layer) => {
        layer.addChild(frame(ARENA.w + 40, ARENA.h + 40, neon.magenta), floor(ARENA.w, ARENA.h, 40));
        const lane = new Graphics({ eventMode: "none" })
          .moveTo(CARRIER_START.x, CARRIER_START.y)
          .lineTo(SHELF.x, SHELF.y)
          .stroke({ color: neon.magenta, width: 1.5, alpha: 0.35 });
        layer.addChild(lane);
      },
      over: (layer) => layer.addChild(shelfStack),
      after: (_v, cur) => {
        if (drawnStack !== stack) {
          drawnStack = stack;
          const s = point("shelf", cur);
          shelfStack.clear();
          for (let i = 0; i < Math.min(stack, 12); i++)
            shelfStack.rect(s.x + 58, s.y + 70 - i * 14, 26, 10).fill({ color: neon.magenta, alpha: 0.85 });
        }
      },
    });
    if (kind === "foreground") {
      fg = view;
      for (const id of ["de", "cudivi", "carrier"]) {
        const node = view.items.get(id)!;
        unbind.push(
          live.space.bindProjectedGrab(node, () => {
            end(true); // checkpoint a running carry so the grab starts from the World as it is
            return projection.grab((_b, edit) => [{ kind: "move", id, edit }], {
              check: overlapping,
              refused: (r) => feel.show(item(id), "no", id === "de" ? "De" : id === "cudivi" ? "cudivi" : "ODiVi", `${r.reason}${r.detail ? ` ${r.detail}` : ""}`),
            });
          }),
        );
      }
    }
    return { container: view.container, sync: view.sync };
  };

  const scene: WorldScene = {
    id: FORGE,
    tickPolicy: "entered",
    view: (kind) => makeView(kind === "preview" ? "preview" : "foreground"),
    tick: step,
    tap: (at) => {
      ctx.sound.unlock();
      for (const id of ["carrier", "print", "shelf", "de", "cudivi"]) {
        const p = point(id);
        if (Math.hypot(p.x - at.x, p.y - at.y) > 52) continue;
        if (id === "carrier" || id === "print") carry();
        else {
          feel.show(item(id), "sing");
          sound.play({ midi: id === "de" ? 60 : 69, durationMs: 260, at: p });
        }
        return;
      }
    },
  };
  const place: Place & { leave: () => void; carry: () => void; reset: () => void } = {
    id: FORGE,
    scene,
    projection,
    object: item,
    leave: () => end(true),
    reset: () => {
      end(false);
      stack = 0;
    },
    carry,
    facts: () => ({
      revision: projection.committed.revision,
      backend,
      running: Boolean(run),
      phase: run?.session.snapshot().phase ?? "none",
      delivered,
      blocked,
      lastHit,
      carrier: point("carrier", projection.committed),
      de: point("de", projection.committed),
      print: point("print", projection.committed),
    }),
  };
  return place;
});
