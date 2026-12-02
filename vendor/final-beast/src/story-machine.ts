import { Data, Effect, Schema } from "effect";
import {
  compileBehavior,
  makeBehaviorTimeline,
  startPlayback,
  type BehaviorDefinition,
} from "./behavior";
import { transformAt, zero } from "./spatial-affine";
import { timedTranslation } from "./timed-construction";
import { constructionPoint } from "./world-construction";
import { emptyWorld, WorldRejected } from "./world-document";
import type { WorldExecution } from "./world-execution";

export const STORY_ID = "story-machine";
const HERO = "moon-gate.hero";
export const HEROES = ["Moth", "Fox"] as const;
export const FEELINGS = ["Brave", "Curious"] as const;
const Choice = Schema.Struct({
  hero: Schema.Literals(HEROES),
  feeling: Schema.Literals(FEELINGS),
});
const Progress = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    story: Schema.Literal(STORY_ID),
    milestone: Schema.NullOr(Schema.Literal("moon-gate")),
  }),
);
const decodeChoice = Schema.decodeUnknownResult(Choice);
const decodeProgress = Schema.decodeUnknownResult(Progress);
const encodeProgress = Schema.encodeSync(Progress);

const cueSheet = {
  id: "story.moon-gate",
  version: 1,
  initial: "idle",
  requires: ["construction", "progress"],
  states: [
    { id: "idle", on: { PLAY: "performing", RESET: "idle" } },
    { id: "paused", on: { PLAY: "performing", RESET: "idle" } },
    {
      id: "performing",
      on: { PAUSE: "paused", RESET: "idle" },
      phrase: {
        done: "idle",
        interval: 3000,
        count: 1,
        while: "cast-ready",
        cues: [
          { at: 620, action: "cross" },
          { at: 1900, action: "reach-gate", when: "lantern-and-arrival" },
        ],
      },
    },
  ],
} as const satisfies BehaviorDefinition;

class StoryRejected extends Data.TaggedError("StoryRejected")<{
  readonly reason: "cast" | "progress";
}> {}
export function storyDocument() {
  return {
    ...emptyWorld(STORY_ID),
    nodes: [{ id: HERO, kind: "hero", parent: null, pose: transformAt(-142, 24) }],
  };
}

/** The story owns one milestone; the shared behavior runtime owns playback. */
export const startStory = Effect.fn("StoryMachine.open")(function* (
  execution: WorldExecution,
  heldStructure: () => boolean,
) {
  const compiled = compileBehavior(cueSheet);
  if (compiled._tag === "BehaviorRejected") return yield* compiled;
  const move = timedTranslation(execution, { world: STORY_ID, nodes: [HERO] }, heldStructure);
  if (move instanceof WorldRejected) return yield* move;
  const timeline = yield* makeBehaviorTimeline();
  const read = () => execution.read(STORY_ID)!;
  const heroPoint = () => constructionPoint(read(), HERO, zero)!;
  let choice: typeof Choice.Type | undefined;
  let lanternHeld = false;
  let arrived = false;
  let milestone: (typeof Progress.Type)["milestone"] = null;
  let rejection: WorldRejected | undefined;
  const landing = () => (choice?.feeling === "Brave" ? 142 : 100);
  const playback = yield* startPlayback(timeline, compiled, {
    id: STORY_ID,
    services: ["construction", "progress"],
    conditions: {
      "cast-ready": () => Boolean(choice),
      "lantern-and-arrival": () =>
        lanternHeld && arrived && Math.abs(heroPoint().x - landing()) < 1e-7,
    },
    actions: {
      cross: {
        service: "construction",
        run: () =>
          Effect.suspend(() =>
            move({
              world: STORY_ID,
              targets: { subject: HERO },
              points: { by: { x: landing() - heroPoint().x, y: 0 } },
            }),
          ).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                arrived = true;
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
      "reach-gate": {
        service: "progress",
        run: () =>
          Effect.sync(() => {
            // Recheck at execution, including cancellation between admission and dispatch.
            if (arrived && lanternHeld && Math.abs(heroPoint().x - landing()) < 1e-7)
              milestone = "moon-gate";
          }),
      },
    },
  });
  return {
    choose(input: unknown) {
      const decoded = decodeChoice(input, { onExcessProperty: "error" });
      if (decoded._tag === "Failure" || playback.state() !== "idle")
        return new StoryRejected({ reason: "cast" });
      choice = decoded.success;
    },
    holdLantern(held: boolean) {
      lanternHeld = held;
    },
    play() {
      if (!choice) return new StoryRejected({ reason: "cast" });
      if (playback.state() === "idle") {
        arrived = false;
        rejection = undefined;
      }
      playback.send("PLAY");
    },
    pause: () => playback.send("PAUSE"),
    reset() {
      arrived = false;
      rejection = undefined;
      playback.send("RESET");
    },
    snapshot: () => ({
      choice,
      playback: playback.state(),
      gateLit: lanternHeld,
      milestone,
      rejection,
      hero: heroPoint(),
      revision: read().revision,
    }),
    exportProgress: () => encodeProgress({ version: 1, story: STORY_ID, milestone }),
    restoreProgress(input: unknown) {
      const decoded = decodeProgress(input, { onExcessProperty: "error" });
      if (decoded._tag === "Failure") return new StoryRejected({ reason: "progress" });
      milestone = decoded.success.milestone;
    },
  };
});
export type StoryMachine = Effect.Success<ReturnType<typeof startStory>>;
