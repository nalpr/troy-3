import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { GARDEN_ID, gardenDocument, START } from "./garden-construction";
import { startGardenInstrument } from "./garden-instrument";
import { makeNoteOutput, type NoteDevice } from "./note-audio";
import { transformAt, zero } from "./spatial-affine";
import { constructionPoint, type ConstructionEdit } from "./world-construction";
import { WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

function ok<A>(value: A | WorldRejected): A {
  if (value instanceof WorldRejected) throw value;
  return value;
}
const settle = Effect.repeat(Effect.yieldNow, { times: 8 });
const advance = (ms: number) =>
  settle.pipe(Effect.andThen(TestClock.adjust(ms)), Effect.andThen(settle));

test("rejected accents publish no move while visual and audio intents continue independently", async () => {
  const voices: Parameters<NoteDevice["play"]>[0][] = [];
  let closed = false;
  let silences = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const execution = ok(WorldExecution.open([gardenDocument(zero)]));
      const edit = (...edits: ConstructionEdit[]) =>
        ok(execution.commit(ok(execution.prepare([{ world: GARDEN_ID, edits }]))))[0]!;
      const plant = { id: "plant:1:0:0", column: 0 };
      const original = edit({
        kind: "place",
        node: { id: plant.id, kind: "plant", parent: null, pose: transformAt(0, 0) },
      });
      let entered = true;
      let held = true;
      let listener = zero;
      const audio = yield* makeNoteOutput(
        {
          unlock: () => {},
          play: (voice) => voices.push(voice),
          silence: () => {
            silences++;
          },
          state: () => "running",
          close: () =>
            Effect.sync(() => {
              closed = true;
            }),
        },
        () => (entered ? listener : undefined),
      );
      const instrument = yield* startGardenInstrument({
        execution,
        held: () => held,
        entered: () => entered,
        plants: (row) => (row === 0 ? [plant] : []),
        audio,
      });
      instrument.beds[0]!.send("PLAY");
      yield* advance(150);
      expect(instrument.pulse(plant.id)).toBeGreaterThan(0.5);
      expect(voices[0]!.hz).toBeCloseTo(261.626, 2);
      expect(voices[0]!.gain).toBeCloseTo(0.15);
      yield* advance(350);
      expect(instrument.accent()?.error).toMatchObject({ reason: "gesture" });
      expect(execution.read(GARDEN_ID)).toBe(original);
      held = false;
      const clamped = edit(
        { kind: "group", id: "stop", parent: null, members: ["pot-a"] },
        {
          kind: "attach",
          a: { node: "pot-a", scope: "pot-a", point: zero },
          b: { node: "stop", scope: "stop", point: START["pot-a"] },
        },
      );
      listener = { x: 140, y: 0 };
      yield* advance(650);
      expect(voices[1]!.gain).toBeCloseTo(0.075);
      // The attachment can only be preserved by moving the ungranted stop.
      expect(instrument.accent()?.error).toMatchObject({ reason: "authority", detail: "stop" });
      expect(execution.read(GARDEN_ID)).toBe(clamped);
      audio.setMuted(true);
      yield* advance(350);
      expect(instrument.pulse(plant.id)).toBeGreaterThan(0.5);
      expect(instrument.notes()).toBe(3);
      expect(voices).toHaveLength(2);
      entered = false;
      instrument.leave();
      yield* advance(6000);
      expect(instrument.beds[0]!.state()).toBe("idle");
      expect(instrument.pulse(plant.id)).toBe(0);
      expect(instrument.notes()).toBe(3);
      expect(execution.read(GARDEN_ID)).toBe(clamped);
      expect(constructionPoint(clamped, "pot-a", zero)).toEqual(START["pot-a"]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
  expect(silences).toBe(2);
  expect(closed).toBe(true);
});
