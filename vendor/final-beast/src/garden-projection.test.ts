import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Container } from "pixi.js";
import { gardenDocument } from "./garden-construction";
import { GardenProjection } from "./garden-projection";
import { SpatialWorld } from "./spatial-world";
import { WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

test("Garden projection releases all tracked native nodes and input bindings at teardown", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const root = new Container();
        const scope = yield* Effect.scope;
        const space = new SpatialWorld(root, scope);
        const execution = WorldExecution.open([gardenDocument({ x: 36, y: -142 })]);
        if (execution instanceof WorldRejected) return yield* Effect.fail(execution);
        const projection = new GardenProjection(space, root, execution, () => 0);
        yield* projection.layWalk();
        const hit = root.getChildByLabel("lantern:lantern-1", true)!;
        const id = space.hit(hit)!;
        expect(id).toBeDefined();
        const before = projection.resources();
        expect(before.mounted).toBe(8);
        projection.dispose();
        expect(hit.destroyed).toBe(true);
        expect(space.beginGrab(id)).toBeUndefined();
        expect(projection.resources()).toEqual({ mounted: 0, created: 8, destroyed: 8 });
        projection.dispose();
        expect(projection.resources().destroyed).toBe(8);
        expect(root.children).toHaveLength(0);
        root.destroy();
      }),
    ),
  );
});
