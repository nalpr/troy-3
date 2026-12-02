import { Effect } from "effect";
import { GARDEN_ID, LANTERN_IDS, WALK } from "./garden-construction";
import type { NoteOutput } from "./note-audio";
import {
  compileNoteRoute,
  startNoteRoute,
  type NoteProducer,
  type NoteRouteDefinition,
} from "./note-route";
import { zero } from "./spatial-affine";
import { constructionPoint } from "./world-construction";
import type { WorldExecution } from "./world-execution";

const lantern = LANTERN_IDS[2];
const pond = {
  id: "garden.pond-answer",
  version: 1,
  from: { port: "garden-flower", payload: "note" },
  to: { node: lantern, payload: "note" },
  path: WALK,
  arrival: `${lantern}:anchor`,
  semitones: 12,
  unitsPerSecond: 26,
} as const satisfies NoteRouteDefinition;

export const startGardenPond = Effect.fn("Garden.pond")(function* (
  execution: WorldExecution,
  sound: NoteOutput,
  producer: NoteProducer,
) {
  const route = compileNoteRoute(pond);
  if (route._tag === "SignalRejected") return yield* route;
  return yield* startNoteRoute(route, execution, GARDEN_ID, producer, (note) => {
    const world = execution.read(GARDEN_ID)!;
    const at = constructionPoint(world, lantern, zero);
    if (at) sound.play({ midi: note.midi, at, durationMs: 360 });
  });
});
