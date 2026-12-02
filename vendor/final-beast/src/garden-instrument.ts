import { Clock, Effect } from "effect";
import { evaluateArea } from "./areas";
import {
  compileBehavior,
  makeBehaviorTimeline,
  startPlayback,
  type BehaviorDefinition,
  type CueOutcome,
} from "./behavior";
import { GARDEN_ID } from "./garden-construction";
import type { NoteOutput } from "./note-audio";
import type { NoteProducer } from "./note-route";
import { zero } from "./spatial-affine";
import { timedTranslation } from "./timed-construction";
import { constructionPoint } from "./world-construction";
import { WorldRejected } from "./world-document";
import type { WorldExecution } from "./world-execution";

const beds = [
  { id: "meadow", name: "Meadow bed", pot: "pot-a", pitches: [60, 64, 67] },
  { id: "mist", name: "Mist bed", pot: "pot-d", pitches: [65, 69, 72] },
] as const;
export type GardenBed = (typeof beds)[number]["id"];
type Plant = Readonly<{ id: string; column: number }>;
const gardenScore = {
  id: "garden.bed-phrase",
  version: 1,
  initial: "idle",
  requires: ["expression", "construction"],
  states: [
    { id: "idle", on: { PLAY: "playing" } },
    { id: "paused", on: { PLAY: "playing", STOP: "idle" } },
    {
      id: "playing",
      on: { PAUSE: "paused", STOP: "idle" },
      phrase: {
        done: "idle",
        interval: 660,
        count: 8,
        while: "entered-and-planted",
        cues: [
          { at: 140, action: "light" },
          { at: 140, action: "note" },
          { at: 460, action: "accent", when: "entered-and-planted" },
        ],
      },
    },
  ],
} as const satisfies BehaviorDefinition;

/** Attach one scoped instrument to the existing World, not to its views. */
export const startGardenInstrument = Effect.fn("Garden.instrument")(function* (port: {
  execution: WorldExecution;
  held: () => boolean;
  entered: () => boolean;
  plants: (row: number) => readonly Plant[];
  audio: NoteOutput;
}) {
  const score = compileBehavior(gardenScore);
  if (score._tag === "BehaviorRejected") return yield* score;
  const timeline = yield* makeBehaviorTimeline();
  const clock = yield* Clock.Clock;
  const pulses = new Map<string, { expires: number; intensity: number }>();
  let accent: CueOutcome | undefined;
  let notes = 0;
  const read = () => port.execution.read(GARDEN_ID)!;
  const playbacks = yield* Effect.forEach(beds, (bed, row) =>
    Effect.gen(function* () {
      const move = timedTranslation(
        port.execution,
        { world: GARDEN_ID, nodes: [bed.pot] },
        port.held,
      );
      if (move instanceof WorldRejected) return yield* move;
      const plants = () =>
        port.plants(row).filter(({ id }) => read().document.nodes.some((node) => node.id === id));
      const flower = (cycle: number) => {
        const available = plants();
        const plant = available[cycle % available.length];
        if (!plant || !port.entered()) return;
        const view = read();
        const at = constructionPoint(view, plant.id, zero);
        if (at) return { view, at, plant };
      };
      const noteFor = (cycle: number) => {
        const target = flower(cycle);
        if (target)
          return { midi: bed.pitches[target.plant.column]!, durationMs: 210, at: target.at };
      };
      const playback = yield* startPlayback(timeline, score, {
        id: bed.id,
        services: ["expression", "construction"],
        conditions: { "entered-and-planted": () => port.entered() && plants().length > 0 },
        actions: {
          light: {
            service: "expression",
            run: ({ cycle }) =>
              Effect.sync(() => {
                const target = flower(cycle);
                if (!target) return;
                const { document } = target.view;
                const area = evaluateArea(document.areas, target.at, document.areaPolicy);
                pulses.set(target.plant.id, {
                  expires: clock.currentTimeMillisUnsafe() + 320,
                  intensity: 0.65 + area.total * 0.35,
                });
              }),
          },
          note: {
            service: "expression",
            run: ({ cycle }) =>
              Effect.sync(() => {
                const note = noteFor(cycle);
                if (!note) return;
                notes++;
                port.audio.play(note);
              }),
          },
          accent: {
            service: "construction",
            run: ({ cycle }) =>
              move({
                world: GARDEN_ID,
                targets: { subject: bed.pot },
                points: { by: { x: 0, y: cycle % 2 ? 8 : -8 } },
              }).pipe(Effect.asVoid),
          },
        },
        onOutcome: (outcome) => {
          if (outcome.action === "accent" && port.entered()) accent = outcome;
        },
      });
      return { ...bed, ...playback, planted: () => plants().length > 0, noteFor };
    }),
  );
  return {
    beds: playbacks,
    notes: () => notes,
    pondOutput: {
      port: "garden-flower",
      note: () => playbacks[0]?.noteFor(0) ?? playbacks[1]?.noteFor(0),
    } satisfies NoteProducer,
    accent: () => accent,
    pulse: (id: string) => {
      const pulse = pulses.get(id);
      return pulse
        ? Math.max(0, (pulse.expires - clock.currentTimeMillisUnsafe()) / 320) * pulse.intensity
        : 0;
    },
    leave: () => {
      for (const bed of playbacks) bed.send("STOP");
      pulses.clear();
      port.audio.silence();
      accent = undefined;
    },
  };
});
export type GardenInstrument = Effect.Success<ReturnType<typeof startGardenInstrument>>;
