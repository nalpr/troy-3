import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { Effect, Exit, Scope } from "effect";
import {
  compileColliders,
  compileMotionSimulation,
  constructionPoint,
  evaluateMembers,
  motionBinding,
  movePathControl,
  startSimulationSession,
  timedTranslation,
  WorldExecution,
  WorldRejected,
  type CollisionQueries,
  type MotionState,
} from "../engine";
import { openCollision } from "../kit/rapier";
import {
  CARRIER_START,
  DE_SEAT,
  FORGE,
  forge,
  forgeColliders,
  forgeDocument,
  forgeMotion,
  forgeSimulation,
  RING,
  ringDocument,
  ritualGrant,
  ritualSeat,
  relics,
  stationId,
  VAULT,
  vaultAreas,
  vaultDocument,
} from "./model";

const O = { x: 0, y: 0 };
const open = () => {
  const ex = WorldExecution.open([ringDocument(), forgeDocument(), vaultDocument()]);
  if (ex instanceof WorldRejected) throw ex;
  return ex;
};
const near = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 1e-6) => Math.hypot(a.x - b.x, a.y - b.y) < eps;
const ok = <A>(v: A | WorldRejected): A => {
  if (v instanceof WorldRejected) throw new Error(`${v.reason} ${v.detail ?? ""}`);
  return v;
};

describe("ring: paths with live anchors, joints, the lock", () => {
  test("every seated div coincides with its station; DeDiVi coincides with both faces", () => {
    const ring = open().read(RING)!;
    for (const id of ["tidivi", "lodivi", "divis"]) {
      const step = { tidivi: "look", lodivi: "want", divis: "print" }[id]!;
      expect(near(constructionPoint(ring, id, O)!, constructionPoint(ring, stationId(step), O)!)).toBe(true);
    }
  });
  test("a free horn reshapes the loop and every seated div rides it", () => {
    const ex = open();
    const ring = ex.read(RING)!;
    const path = ring.document.paths[0]!;
    const spec = ok(movePathControl(path.spec, { kind: "control", segment: 1 }, { x: 420, y: 380 }) as never);
    const prepared = ok(ex.prepare([{ world: RING, edits: [{ kind: "path", path: { ...path, spec } }] }]));
    const view = prepared.preview(RING)!;
    const before = constructionPoint(ring, "odivi", O)!;
    const after = constructionPoint(view, "odivi", O)!;
    expect(near(before, after, 1)).toBe(false);
    expect(near(after, constructionPoint(view, stationId("organize"), O)!)).toBe(true);
    ok(ex.commit(prepared));
    expect(ex.read(RING)!.revision).toBe(1);
  });
  test("the guarded horn is refused by DeDiVi's two joints, and nothing moves", () => {
    const ex = open();
    const ring = ex.read(RING)!;
    const path = ring.document.paths[0]!;
    const spec = ok(movePathControl(path.spec, { kind: "control", segment: 0 }, { x: 380, y: -380 }) as never);
    const refused = ex.prepare([{ world: RING, edits: [{ kind: "path", path: { ...path, spec } }] }]);
    expect(refused).toBeInstanceOf(WorldRejected);
    expect((refused as WorldRejected).reason).toBe("relationship");
    expect(ex.read(RING)).toBe(ring);
  });
  test("touching is not belonging: De joins only by an explicit attach, then rides along", () => {
    const ex = open();
    const ring = ex.read(RING)!;
    const seat = constructionPoint(ring, DE_SEAT, O)!;
    const de = constructionPoint(ring, "de", O)!;
    const moved = ok(ex.prepare([{ world: RING, edits: [{ kind: "move", id: "de", edit: { translate: { x: seat.x - de.x + 8, y: seat.y - de.y } } }] }]));
    expect(moved.preview(RING)!.document.edges.length).toBe(ring.document.edges.length);
    const joined = ok(ex.prepare([{ world: RING, edits: [{ kind: "attach", a: { node: "de", scope: "de", point: O }, b: { node: DE_SEAT, scope: "loop", point: O } }] }]));
    expect(near(constructionPoint(joined.preview(RING)!, "de", O)!, seat)).toBe(true);
    ok(ex.commit(joined));
    // grabbing any member now moves the whole family through the joints
    const drag = ok(ex.prepare([{ world: RING, edits: [{ kind: "move", id: "lodivi", edit: { translate: { x: 50, y: 0 } } }] }]));
    const v = drag.preview(RING)!;
    expect(constructionPoint(v, "de", O)!.x - seat.x).toBeCloseTo(50, 6);
  });
});

describe("vault: Areas, documents, timed headless commands", () => {
  test("Areas read appearance only; the policy is a committed edit", () => {
    const ex = open();
    const v = ex.read(VAULT)!;
    const members = relics.map((r) => ({ id: r.id, anchor: constructionPoint(v, r.id, O)! }));
    const read = evaluateMembers(vaultAreas, members, v.document.areaPolicy);
    expect(read.get("lodivi")!.total).toBe(0); // relics start outside: carrying them in is the play
    const inside = evaluateMembers(vaultAreas, [{ id: "x", anchor: { x: -60, y: -60 } }], "strongest").get("x")!;
    expect(inside.total).toBe(1); // want ∩ watch: strongest = 1
    expect(evaluateMembers(vaultAreas, [{ id: "x", anchor: { x: -60, y: -60 } }], "capped-sum").get("x")!.total).toBe(1);
    expect(evaluateMembers(vaultAreas, [{ id: "x", anchor: { x: 250, y: -60 } }], "capped-sum").get("x")!.total).toBeCloseTo(0.6);
    ok(ex.commit(ok(ex.prepare([{ world: VAULT, edits: [{ kind: "area-policy", policy: "capped-sum" }] }]))));
    expect(ex.read(VAULT)!.document.areaPolicy).toBe("capped-sum");
  });
  test("save → change → restore returns the exact document; a forged one is refused whole", () => {
    const ex = open();
    const saved = ok(ex.export(VAULT));
    ok(ex.commit(ok(ex.prepare([{ world: VAULT, edits: [{ kind: "move", id: "de", edit: { translate: { x: 99, y: 0 } } }] }]))));
    const changed = ex.read(VAULT)!;
    const lie = ex.prepareRestore(VAULT, forge(saved));
    expect(lie).toBeInstanceOf(WorldRejected);
    expect((lie as WorldRejected).reason).toBe("area");
    expect(ex.read(VAULT)).toBe(changed);
    ok(ex.commit(ok(ex.prepareRestore(VAULT, saved))));
    expect(ok(ex.export(VAULT))).toBe(saved);
  });
  test("the ritual is timed headless commands; a held grab refuses its cue", () => {
    const ex = open();
    let held = false;
    const step = ok(timedTranslation(ex, ritualGrant, () => held));
    const from = constructionPoint(ex.read(VAULT)!, "lodivi", O)!;
    const seat = ritualSeat(0);
    const cmd = { world: VAULT, targets: { subject: "lodivi" }, points: { by: { x: seat.x - from.x, y: seat.y - from.y } } };
    held = true;
    const refused = Effect.runSync(Effect.flip(step(cmd)));
    expect(refused.reason).toBe("gesture");
    held = false;
    Effect.runSync(step(cmd));
    expect(near(constructionPoint(ex.read(VAULT)!, "lodivi", O)!, seat)).toBe(true);
  });
});

const rapier = ".rapier/rapier.mjs";
describe("forge: simulation + motion blocked by collision (Rapier, pinned + checked)", () => {
  test.skipIf(!existsSync(rapier) && !process.env.RAPIER_FETCH)("De blocks the first carry; moved away, the carry reaches the shelf", async () => {
    const queries: CollisionQueries = await Effect.runPromise(
      openCollision(existsSync(rapier) ? () => Bun.file(rapier).arrayBuffer() : undefined),
    );
    const ex = open();
    const colliders = compileColliders(forgeColliders);
    if (!("colliders" in colliders) || colliders instanceof Error) throw colliders;
    const run = async () => {
      const scope = Effect.runSync(Scope.make());
      const compiled = compileMotionSimulation(forgeSimulation, forgeMotion, ex.read(FORGE)!, { queries, colliders });
      if (compiled instanceof Error) throw compiled;
      const session = Effect.runSync(startSimulationSession(compiled, motionBinding(ex, FORGE)).pipe(Scope.provide(scope)));
      session.start();
      let hit: string | undefined;
      for (let i = 0; i < 400 && !hit; i++) {
        const s = session.advance(16, i === 0 ? [{ node: "carrier", velocity: { x: 300, y: 0 } }] : undefined);
        if (s instanceof Error) throw s;
        const o = (s.state as MotionState).outcomes[0];
        if (o?.obstruction) hit = [o.obstruction.a, o.obstruction.b].sort().join("×");
      }
      const committed = session.commit();
      if (committed instanceof Error) throw committed;
      Effect.runSync(Scope.close(scope, Exit.void));
      return hit;
    };
    expect(await run()).toContain("de");
    const x = constructionPoint(ex.read(FORGE)!, "carrier", O)!.x;
    expect(x).toBeGreaterThan(CARRIER_START.x);
    expect(x).toBeLessThan(0);
    // carry De out of the lane (a committed edit), then carry again
    ok(ex.commit(ok(ex.prepare([{ world: FORGE, edits: [{ kind: "move", id: "de", edit: { translate: { x: 0, y: 170 } } }] }]))));
    expect(await run()).toContain("shelf");
  });
});
