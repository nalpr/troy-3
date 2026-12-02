import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { startStory, storyDocument, STORY_ID } from "./story-machine";
import { WorldExecution } from "./world-execution";
import { WorldRejected } from "./world-document";

function open() {
  const execution = WorldExecution.open([storyDocument()]);
  if (execution instanceof WorldRejected) throw execution;
  return execution;
}
const settle = Effect.repeat(Effect.yieldNow, { times: 8 });
const advance = (ms: number) =>
  settle.pipe(Effect.andThen(TestClock.adjust(ms)), Effect.andThen(settle));

test("only a successful cue while the prop is held awards a separately restorable milestone", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const execution = open();
      const before = execution.read(STORY_ID);
      let gesture = true;
      const story = yield* startStory(execution, () => gesture);
      expect(story.choose({ hero: "Moth", feeling: "Brave" })).toBeUndefined();
      story.holdLantern(true);
      expect(story.snapshot().gateLit).toBe(true);
      story.play();
      yield* advance(2500);
      expect(story.snapshot().rejection).toMatchObject({ reason: "gesture" });
      expect(story.snapshot().milestone).toBeNull();
      expect(execution.read(STORY_ID)).toBe(before);

      gesture = false;
      story.play();
      yield* advance(800);
      expect(story.snapshot().hero.x).toBe(142);
      expect(story.snapshot().revision).toBe(1);
      story.holdLantern(false);
      expect(story.snapshot().gateLit).toBe(false);
      yield* advance(2000);
      expect(story.snapshot().milestone).toBeNull();

      story.holdLantern(true);
      story.play();
      yield* advance(800);
      const moved = execution.read(STORY_ID);
      story.reset();
      yield* advance(2000);
      expect(story.snapshot().milestone).toBeNull();
      expect(execution.read(STORY_ID)).toBe(moved);

      story.play();
      yield* advance(2500);
      expect(story.snapshot().milestone).toBe("moon-gate");
      const saved = story.exportProgress();
      const committed = execution.read(STORY_ID);
      story.reset();
      yield* settle;
      expect(execution.read(STORY_ID)).toBe(committed);
      expect(story.snapshot().milestone).toBe("moon-gate");
      expect(story.restoreProgress('{"version":2}')).toMatchObject({ reason: "progress" });
      expect(story.snapshot().milestone).toBe("moon-gate");

      const fresh = open();
      const freshWorld = fresh.read(STORY_ID);
      const reloaded = yield* startStory(fresh, () => false);
      expect(reloaded.restoreProgress(saved)).toBeUndefined();
      expect(reloaded.snapshot().milestone).toBe("moon-gate");
      expect(reloaded.snapshot().hero.x).toBe(-142);
      expect(fresh.read(STORY_ID)).toBe(freshWorld);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
