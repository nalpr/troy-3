import { Clock, Effect } from "effect";
import {
  compileBehavior,
  makeBehaviorTimeline,
  startPlayback,
  type BehaviorDefinition,
} from "./behavior";
import type { NoteIntent } from "./note-audio";
import { inspectAt, type InspectionTarget } from "./observation";
import type { SecondaryObservation } from "./observation-session";
import { transformAt, zero, type Point } from "./spatial-affine";
import type { SpatialTarget } from "./spatial-focus";
import { constructionPoint } from "./world-construction";
import { emptyWorld, WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";
import type { WorldNavigation } from "./world-navigation";

export const LANGUAGE_ROOM = "language-room";
export const chimes = [
  { id: "fern", label: "Fern chime", x: -94, color: 0x91e3ae, midi: 65 },
  { id: "gear", label: "Gear chime", x: 94, color: 0xf6b575, midi: 72 },
] as const;
const score = {
  id: "language.chime",
  version: 1,
  initial: "idle",
  requires: ["expression"],
  states: [
    { id: "idle", on: { PLAY: "playing" } },
    {
      id: "playing",
      on: {},
      phrase: {
        done: "idle",
        interval: 400,
        count: 1,
        cues: [
          { at: 100, action: "light" },
          { at: 100, action: "note" },
        ],
      },
    },
  ],
} as const satisfies BehaviorDefinition;

export const openLanguageRoom = Effect.fn("LanguageRoom.open")(function* (
  play: (note: NoteIntent) => void,
) {
  const execution = WorldExecution.open([
    {
      ...emptyWorld(LANGUAGE_ROOM),
      nodes: chimes.map(({ id, x }) => ({
        id,
        kind: "chime",
        parent: null,
        pose: transformAt(x, 9),
      })),
    },
  ]);
  if (execution instanceof WorldRejected) return yield* execution;
  const world = execution.read(LANGUAGE_ROOM)!;
  const targets: readonly InspectionTarget[] = chimes.map(({ id, label }) => ({
    id,
    label,
    at: constructionPoint(world, id, zero)!,
    radius: 32,
  }));
  const compiled = compileBehavior(score);
  if (compiled._tag === "BehaviorRejected") return yield* compiled;
  const timeline = yield* makeBehaviorTimeline();
  const clock = yield* Clock.Clock;
  const pulses = new Map<string, number>();
  const now = () => clock.currentTimeMillisUnsafe();
  let played = 0;
  let last: string | undefined;
  const voices = yield* Effect.forEach(chimes, (chime, index) =>
    startPlayback(timeline, compiled, {
      id: chime.id,
      services: ["expression"],
      conditions: {},
      actions: {
        light: {
          service: "expression",
          run: () =>
            Effect.sync(() => {
              pulses.set(chime.id, now() + 800);
            }),
        },
        note: {
          service: "expression",
          run: () =>
            Effect.sync(() => {
              played++;
              last = chime.label;
              play({ midi: chime.midi, durationMs: 360, at: targets[index]!.at });
            }),
        },
      },
    }),
  );
  return {
    readWorld: () => world,
    targets: () => targets,
    bounds: (target: SpatialTarget) => {
      if (target.kind !== "object" || target.world !== LANGUAGE_ROOM) return;
      const hit = targets.find(({ id }) => id === target.id);
      if (hit) return { at: hit.at, width: hit.radius * 3, height: hit.radius * 3 };
    },
    strike: (point: Point) => {
      const target = inspectAt(targets, point);
      if (!target) return;
      const index = targets.indexOf(target);
      voices[index]?.send("PLAY");
      return target.id;
    },
    pulse: (id: string) => Math.max(0, ((pulses.get(id) ?? 0) - now()) / 800),
    snapshot: () => ({ played, last }),
  };
});
export type LanguageRoom = Effect.Success<ReturnType<typeof openLanguageRoom>>;

type Presentation = { foregroundGlow: boolean; overviewOpen: boolean };
export function bindLanguageObservation(
  navigation: Pick<WorldNavigation, "observations">,
  room: LanguageRoom,
  adapter: {
    capture: () => Presentation;
    show: (overview: SecondaryObservation | undefined, saved?: Presentation) => void;
  },
) {
  const { bind, preserve, secondary } = navigation.observations;
  const unbind = bind(LANGUAGE_ROOM, { read: room.readWorld, targets: room.targets });
  const detach = preserve<Presentation>(LANGUAGE_ROOM, {
    capture: adapter.capture,
    leave: () => adapter.show(undefined),
    restore: (saved) =>
      adapter.show(secondary("score-overview", { x: 0, y: 20, zoom: 0.58 }), saved),
  });
  return () => {
    detach();
    unbind();
  };
}
