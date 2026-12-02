import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import {
  BRIDGE_CLAMP,
  bridgeCommand,
  bridgeGrant,
  bridgeSpan,
  clampBridge,
  setBridgeEnd,
} from "./bridge-span";
import { ConstructionOperations } from "./construction-operation";
import { WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";
import {
  compileBehavior,
  makeBehaviorTimeline,
  startPlayback,
  type BehaviorDefinition,
} from "./behavior";

const score = {
  id: "test.phrase",
  version: 1,
  initial: "idle",
  requires: ["expression"],
  states: [
    { id: "idle", on: { PLAY: "running" } },
    { id: "paused", on: { PLAY: "running", STOP: "idle" } },
    {
      id: "running",
      on: { PAUSE: "paused", STOP: "idle" },
      phrase: {
        done: "idle",
        interval: 100,
        count: 3,
        while: "planted",
        cues: [
          { at: 20, action: "note" },
          { at: 20, action: "light" },
        ],
      },
    },
  ],
} as const satisfies BehaviorDefinition;

test("two playbacks order equal-time cues by authored order and stable identity without render frames", async () => {
  const run = (renderEvery: number) =>
    Effect.gen(function* () {
      const observed: string[] = [];
      let planted = true;
      const timeline = yield* makeBehaviorTimeline();
      const compiled = compileBehavior(score);
      if (compiled._tag === "BehaviorRejected") throw compiled;
      const start = (id: string) =>
        startPlayback(timeline, compiled, {
          id,
          services: ["expression"],
          conditions: { planted: () => planted },
          actions: {
            note: {
              service: "expression",
              run: ({ at }) =>
                Effect.sync(() => {
                  observed.push(`${at}:${id}:note`);
                }),
            },
            light: {
              service: "expression",
              run: ({ at }) =>
                Effect.sync(() => {
                  observed.push(`${at}:${id}:light`);
                }),
            },
          },
        });
      const b = yield* start("b");
      const a = yield* start("a");
      b.send("PLAY");
      a.send("PLAY");
      const until = (ms: number) =>
        Effect.gen(function* () {
          // Let the Effect-hosted actor mailboxes admit the controls at this
          // logical time, before advancing the shared clock.
          yield* Effect.repeat(Effect.yieldNow, { times: 8 });
          const stride = renderEvery || ms;
          for (let passed = 0; passed < ms; passed += stride) {
            yield* TestClock.adjust(Math.min(stride, ms - passed));
            yield* Effect.repeat(Effect.yieldNow, { times: 8 });
            if (renderEvery) {
              a.state();
              b.state();
            }
          }
        });
      yield* until(50);
      a.send("PAUSE");
      yield* until(100);
      a.send("PLAY");
      yield* until(100);
      expect(observed).toContain("220:b:light");
      expect(b.state()).toBe("idle"); // Count limit.
      planted = false;
      yield* until(100);
      expect(a.state()).toBe("idle"); // Condition cancels the last repeat.
      return observed;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer()), Effect.runPromise);

  const expected = [
    "20:a:note",
    "20:a:light",
    "20:b:note",
    "20:b:light",
    "120:b:note",
    "120:b:light",
    "220:a:note",
    "220:a:light",
    "220:b:note",
    "220:b:light",
  ];
  expect(await run(0)).toEqual(expected);
  expect(await run(50)).toEqual(expected);
  expect(await run(10)).toEqual(expected);
});

test("dangling transitions and missing services cannot activate a behavior", async () => {
  expect(compileBehavior({ ...score, initial: "absent" })).toMatchObject({
    reason: "reference",
  });
  const compiled = compileBehavior(score);
  if (compiled._tag === "BehaviorRejected") throw compiled;
  await Effect.runPromise(
    Effect.gen(function* () {
      const timeline = yield* makeBehaviorTimeline();
      const result = yield* Effect.flip(
        startPlayback(timeline, compiled, {
          id: "absent-output",
          services: [],
          conditions: {},
          actions: {},
        }),
      );
      expect(result).toMatchObject({ reason: "service", detail: "expression" });
    }).pipe(Effect.scoped),
  );
});

test("a timed structural cue still rejects an infeasible hard attachment without success output", async () => {
  const source = bridgeSpan();
  const execution = WorldExecution.open([source]);
  if (execution instanceof WorldRejected) throw execution;
  const edits = clampBridge(execution.read(source.id)!);
  if (edits instanceof WorldRejected) throw edits;
  const token = execution.prepare([{ world: source.id, edits }]);
  if (token instanceof WorldRejected) throw token;
  const before = execution.commit(token);
  if (before instanceof WorldRejected) throw before;
  const operations = new ConstructionOperations(execution);
  const sheet = compileBehavior({
    id: "test.constrained-cue",
    version: 1,
    initial: "idle",
    requires: ["construction"],
    states: [
      { id: "idle", on: { PLAY: "running" } },
      {
        id: "running",
        on: {},
        phrase: { done: "idle", interval: 100, count: 1, cues: [{ at: 30, action: "extend" }] },
      },
    ],
  } satisfies BehaviorDefinition);
  if (sheet._tag === "BehaviorRejected") throw sheet;
  await Effect.runPromise(
    Effect.gen(function* () {
      let succeeded = false;
      let rejection: WorldRejected | undefined;
      const timeline = yield* makeBehaviorTimeline();
      const playback = yield* startPlayback(timeline, sheet, {
        id: "bridge",
        services: ["construction"],
        conditions: {},
        actions: {
          extend: {
            service: "construction",
            run: () =>
              operations
                .execute(setBridgeEnd, bridgeCommand(), {
                  ...bridgeGrant(),
                  nodes: [...bridgeGrant().nodes, BRIDGE_CLAMP],
                })
                .pipe(
                  Effect.tap(() =>
                    Effect.sync(() => {
                      succeeded = true;
                    }),
                  ),
                  Effect.tapError((error) =>
                    Effect.sync(() => {
                      rejection = error;
                    }),
                  ),
                  Effect.asVoid,
                ),
          },
        },
      });
      playback.send("PLAY");
      yield* Effect.repeat(Effect.yieldNow, { times: 8 });
      yield* TestClock.adjust(100);
      yield* Effect.repeat(Effect.yieldNow, { times: 8 });
      expect(rejection).toMatchObject({ reason: "relationship" });
      expect(succeeded).toBe(false);
      expect(execution.read(source.id)).toBe(before[0]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
