import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { compileNoteRoute, startNoteRoute, type NoteRouteDefinition } from "./note-route";
import { transformAt } from "./spatial-affine";
import { emptyWorld, WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

const world = "pond";
const straight = (x: number) => ({
  frame: "walk",
  spec: { start: { x: 0, y: 0 }, segments: [{ kind: "line", to: { x, y: 0 } } as const] },
  anchors: [
    {
      id: "lantern:anchor",
      at: { kind: "proportion", value: 1 } as const,
      policy: "reject" as const,
    },
  ],
});
const authored = {
  id: "ring",
  version: 1,
  from: { port: "flower", payload: "note" },
  to: { node: "lantern", payload: "note" },
  path: "walk",
  arrival: "lantern:anchor",
  semitones: 12,
  unitsPerSecond: 100,
} as const satisfies NoteRouteDefinition;
function ok<A>(value: A | WorldRejected): A {
  if (value instanceof WorldRejected) throw value;
  return value;
}
const settle = Effect.repeat(Effect.yieldNow, { times: 8 });

test("only a committed shortening retimes the live route, and only once", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const execution = ok(
        WorldExecution.open([
          {
            ...emptyWorld(world),
            nodes: [
              { id: "walk", kind: "walk", parent: null, pose: transformAt(0, 0) },
              { id: "lantern", kind: "lantern", parent: null, pose: transformAt(100, 0) },
            ],
            paths: [straight(100)],
          },
        ]),
      );
      const route = compileNoteRoute(authored);
      if (route._tag === "SignalRejected") throw route;
      const saved = ok(execution.export(world));
      const received: { midi: number; departed: number; arrived: number }[] = [];
      let midi: number | undefined = 60;
      const producer = { port: "flower", note: () => (midi === undefined ? undefined : { midi }) };
      const typo = compileNoteRoute({ ...authored, from: { port: "unknown", payload: "note" } });
      if (typo._tag === "SignalRejected") throw typo;
      expect(
        yield* Effect.result(
          startNoteRoute(typo, execution, world, producer, () => {
            throw new Error("An unbound producer must never deliver");
          }),
        ),
      ).toMatchObject({ _tag: "Failure", failure: { reason: "source" } });
      const fixed = yield* startNoteRoute(route, execution, world, producer, (note) =>
        received.push(note),
      );
      const live = yield* startNoteRoute(route, execution, world, producer, (note) =>
        received.push(note),
      );
      midi = undefined;
      expect(fixed.send("departure-time")).toMatchObject({ reason: "unavailable" });
      expect(fixed.snapshot()).toEqual({ kind: "idle" });
      midi = 60;
      expect(fixed.send("departure-time")).toBeUndefined();
      expect(live.send("live")).toBeUndefined();
      midi = undefined;
      yield* settle;
      yield* TestClock.adjust(400);
      const preview = ok(
        execution.prepare([{ world, edits: [{ kind: "path", path: straight(30) }] }]),
      );
      yield* settle;
      expect(received).toEqual([]);
      expect(live.snapshot()).toMatchObject({ kind: "travelling", due: 1000 });
      ok(execution.commit(preview));
      yield* settle;
      expect(received).toEqual([{ midi: 72, departed: 0, arrived: 400 }]);
      expect(fixed.snapshot()).toMatchObject({ kind: "travelling", due: 1000 });
      yield* TestClock.adjust(600);
      yield* settle;
      expect(received).toEqual([
        { midi: 72, departed: 0, arrived: 400 },
        { midi: 72, departed: 0, arrived: 1000 },
      ]);
      midi = 116;
      expect(live.send("live")).toMatchObject({ reason: "range" });
      midi = 60;
      expect(live.send("live")).toBeUndefined();
      live.cancel();
      yield* TestClock.adjust(1000);
      yield* settle;
      expect(live.snapshot()).toMatchObject({ kind: "cancelled" });
      expect(received).toHaveLength(2);

      midi = 64;
      expect(live.send("live")).toBeUndefined();
      yield* settle;
      yield* TestClock.adjust(100);
      ok(execution.commit(ok(execution.prepareRestore(world, saved))));
      yield* settle;
      expect(live.snapshot()).toMatchObject({ kind: "travelling", due: 3000 });
      expect(live.position()).toEqual({ x: 10, y: 0 });
      yield* TestClock.adjust(900);
      yield* settle;
      expect(received.at(-1)).toEqual({ midi: 76, departed: 2000, arrived: 3000 });
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("wrong ports and a route back into its source are not executable", () => {
  expect(compileNoteRoute({ ...authored, to: { ...authored.to, payload: "light" } })).toMatchObject(
    { reason: "ports" },
  );
  expect(
    compileNoteRoute({ ...authored, to: { node: authored.from.port, payload: "note" } }),
  ).toMatchObject({ reason: "cycle" });
});
