import { expect, test } from "bun:test";
import { Effect, Scope } from "effect";
import { Container, Graphics, Matrix } from "pixi.js";
import {
  decodeGardenDocument,
  GARDEN_AREA_CAP,
  GardenBuild,
  mountGardenBuild,
} from "./garden-build";
import { SpatialWorld } from "./spatial-world";
import { createWorlds } from "./worlds";

const run = <A, E>(
  body: (
    build: GardenBuild,
    space: SpatialWorld,
    root: Container,
    scope: Scope.Scope,
  ) => Effect.Effect<A, E>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const root = new Container();
        yield* Effect.addFinalizer(() => Effect.sync(() => root.destroy({ children: true })));
        const scope = yield* Scope.fork(yield* Effect.scope);
        const space = new SpatialWorld(root, scope);
        const gardenRoot = yield* space.mount(() => new Container({ label: "Garden view" }), root);
        const build = yield* mountGardenBuild(space, gardenRoot, () => 0);
        return yield* body(build, space, root, scope);
      }),
    ),
  );

const worldMatrix = (root: Container, node: Container) => {
  const chain: Container[] = [];
  for (
    let current: Container | null = node;
    current && current !== root;
    current = current.parent
  ) {
    chain.unshift(current);
  }
  const matrix = new Matrix();
  for (const current of chain) {
    current.updateLocalTransform();
    matrix.append(current.localTransform);
  }
  return matrix;
};

const pose = (root: Container, node: Container) => {
  const matrix = worldMatrix(root, node);
  return { x: matrix.tx, y: matrix.ty, a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d };
};

const failure = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.matchEffect(effect, {
    onFailure: (error) => Effect.succeed(error),
    onSuccess: () => Effect.succeed(undefined),
  });

test("planter row, outer group, member edit, extraction and separation keep links", async () => {
  await run((build, _space, root) =>
    Effect.gen(function* () {
      expect(build.tap({ x: -34, y: 98 })).toBe(true);
      expect(build.tap({ x: 6, y: 82 })).toBe(true);
      expect(build.tap({ x: 46, y: 100 })).toBe(true);
      expect(build.controlState().align).toBe(true);
      yield* build.alignRow();
      let snapshot = build.snapshot();
      expect(snapshot.row?.children).toEqual(["pot-a", "pot-b", "pot-c"]);
      expect(Math.abs(snapshot.links.distributionResidual)).toBeLessThan(1e-9);
      expect(snapshot.links.badgeResidual).toBeLessThan(1e-9);

      yield* build.groupOuter();
      snapshot = build.snapshot();
      expect(snapshot.outer?.children).toEqual(["planter-row", "pot-d"]);
      yield* build.nudge("pot-b", { x: 9, y: -4 });
      snapshot = build.snapshot();
      expect(Math.abs(snapshot.links.distributionResidual)).toBeLessThan(1e-9);
      expect(snapshot.pots.find((pot) => pot.id === "pot-b")?.parent).toBe("planter-row");
      expect(snapshot.outer?.children).toEqual(["planter-row", "pot-d"]);

      const b = root.getChildByLabel("pot:pot-b", true)!;
      const bBefore = pose(root, b);
      build.select("pot-b");
      yield* build.extractSelected();
      snapshot = build.snapshot();
      expect(snapshot.pots.find((pot) => pot.id === "pot-b")?.parent).toBe("planter-outer");
      expect(pose(root, b)).toMatchObject(bBefore);
      expect(Math.abs(snapshot.links.distributionResidual)).toBeLessThan(1e-9);

      build.select("pot-a");
      const rejected = yield* failure(build.extractSelected());
      expect((rejected as { reason?: string } | undefined)?.reason).toBe("relationship");

      const rowBefore = pose(root, root.getChildByLabel("planter-row", true)!);
      yield* build.separateOuter();
      snapshot = build.snapshot();
      expect(snapshot.outer).toBeUndefined();
      expect(snapshot.pots.find((pot) => pot.id === "pot-b")?.parent).toBe("garden");
      expect(pose(root, root.getChildByLabel("planter-row", true)!)).toMatchObject(rowBefore);
      expect(Math.abs(snapshot.links.distributionResidual)).toBeLessThan(1e-9);
      expect(build.snapshot().pots.filter((pot) => pot.released > 0)).toEqual([]);
    }),
  );
});

test("the pond walk is drawn from live geometry, slides a lantern and reshapes atomically", async () => {
  await run((build, space, _root) =>
    Effect.gen(function* () {
      yield* build.layWalk();
      let snapshot = build.snapshot();
      expect(snapshot.walk).toBeDefined();
      expect(snapshot.walk!.length).toBeGreaterThan(100);
      expect(snapshot.walk!.lanterns.every((lantern) => lantern.residual < 1e-7)).toBe(true);
      const first = snapshot.walk!.anchors[0]!;
      yield* build.slideLantern("lantern-1", 0.62);
      snapshot = build.snapshot();
      expect(snapshot.walk!.lanterns.every((lantern) => lantern.residual < 1e-7)).toBe(true);
      expect(snapshot.walk!.anchors[0]!.x).not.toBeCloseTo(first.x, 4);

      const lengthBefore = snapshot.walk!.length;
      yield* build.reshapeWalk({ kind: "first", segment: 0 }, { x: 140, y: -48 });
      snapshot = build.snapshot();
      expect(snapshot.walk!.length).not.toBeCloseTo(lengthBefore, 4);
      expect(snapshot.walk!.lanterns.every((lantern) => lantern.residual < 1e-7)).toBe(true);
      expect(snapshot.walk!.lanterns.map((lantern) => lantern.id)).toEqual([
        "lantern-1",
        "lantern-2",
        "lantern-3",
      ]);

      const before = build.snapshot();
      const anchor = build.lanternAnchor("lantern-1")!;
      const slide = space.begin(anchor);
      if (!slide || !("preview" in slide)) throw Error("missing lantern transaction");
      slide.preview({ translate: { x: 42, y: -36 } });
      slide.restore();
      expect(build.snapshot().walk).toEqual(before.walk);
      const control = build.walkControl(0)!;
      const reshape = space.begin(control);
      if (!reshape || !("preview" in reshape)) throw Error("missing control transaction");
      reshape.preview({ translate: { x: -28, y: 31 } });
      reshape.restore();
      expect(build.snapshot().walk).toEqual(before.walk);
      const rejected = yield* failure(build.rejectLanternRange());
      expect((rejected as { reason?: string } | undefined)?.reason).toBe("range");
      const invalidSlot = yield* failure(
        build.reshapeWalk({ kind: "first", segment: 1 }, { x: 999, y: 999 }),
      );
      expect((invalidSlot as { reason?: string } | undefined)?.reason).toBe("geometry");
      const after = build.snapshot();
      expect(after.walk).toEqual(before.walk);
      expect(after.pots).toEqual(before.pots);
    }),
  );
});

test("areas style members only; policy and a member crossing an edge change no structural pose", async () => {
  await run((build, _space, root) =>
    Effect.gen(function* () {
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      yield* build.alignRow();
      yield* build.groupOuter();
      const before = build.snapshot();
      const poseBefore = new Map(
        before.pots.map((pot) => [
          pot.id,
          pose(root, root.getChildByLabel(`pot:${pot.id}`, true)!),
        ]),
      );
      build.setPolicy("capped-sum");
      const switched = build.snapshot();
      expect(switched.areas.policy).toBe("capped-sum");
      expect(switched.links).toEqual(before.links);
      for (const pot of switched.pots) {
        expect(pose(root, root.getChildByLabel(`pot:${pot.id}`, true)!)).toMatchObject(
          poseBefore.get(pot.id)!,
        );
      }
      const b = switched.pots.find((pot) => pot.id === "pot-b")!;
      expect(b.sun).toBeGreaterThan(0);
      expect(b.mist).toBeGreaterThan(0);
      expect(switched.areas.focused.strongest).toBeGreaterThan(0);
      expect(switched.areas.focused.cappedSum).toBeGreaterThanOrEqual(
        switched.areas.focused.strongest,
      );
      expect(switched.areas.focused.total).toBe(
        Math.min(GARDEN_AREA_CAP, switched.areas.focused.sun + switched.areas.focused.mist),
      );

      build.select("pot-c");
      yield* build.nudge("pot-c", { x: -58, y: 18 });
      const moved = build.snapshot();
      expect(moved.areas.focused.sun).toBeGreaterThan(0);
      expect(moved.pots.find((pot) => pot.id === "pot-d")!.total).toBe(0);
      expect(Math.abs(moved.links.distributionResidual)).toBeLessThan(1e-9);
      build.setPolicy("strongest");
      const strongest = build.snapshot();
      expect(strongest.areas.focused.total).toBe(strongest.areas.focused.strongest);
      expect(Math.abs(strongest.links.distributionResidual)).toBeLessThan(1e-9);
    }),
  );
});

test("removing the planter row releases each moved resource exactly once", async () => {
  await run((build, space, root) =>
    Effect.gen(function* () {
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      yield* build.alignRow();
      yield* build.groupOuter();
      const row = root.getChildByLabel("planter-row", true)!;
      yield* space.remove(row);
      const snapshot = build.snapshot();
      expect(snapshot.released["pot-a"]).toBe(1);
      expect(snapshot.released["pot-b"]).toBe(1);
      expect(snapshot.released["pot-c"]).toBe(1);
      expect(snapshot.released["pot-d"]).toBe(0);
      expect(root.getChildByLabel("pot:pot-a", true)).toBeFalsy();
      expect(root.getChildByLabel("pot:pot-d", true)).toBeTruthy();
    }),
  );
});

test("a foreground sync follows live gesture previews", async () => {
  await run((build, space, root) =>
    Effect.gen(function* () {
      yield* build.layWalk();
      const b = root.getChildByLabel("pot:pot-b", true)!;
      const sun = b.getChildByLabel("pot-sun-glow")!;
      const before = build.snapshot().pots.find((pot) => pot.id === "pot-b")!;
      const move = space.begin(b);
      if (!move || !("preview" in move)) throw Error("missing pot transaction");
      move.preview({ translate: { x: 0, y: 240 } });
      build.sync();
      const moved = build.snapshot().pots.find((pot) => pot.id === "pot-b")!;
      expect(moved.total).toBe(0);
      expect(sun.alpha).toBe(0);
      move.restore();
      build.sync();
      expect(sun.alpha).toBeCloseTo(before.sun * 0.9, 7);

      const stroke = root.getChildByLabel("pond-walk-stroke", true)! as Graphics;
      const instruction = stroke.context.instructions[0];
      const control = build.walkControl(0)!;
      const reshape = space.begin(control);
      if (!reshape || !("preview" in reshape)) throw Error("missing control transaction");
      reshape.preview({ translate: { x: 40, y: 20 } });
      build.sync();
      expect(stroke.context.instructions[0]).not.toBe(instruction);
      reshape.restore();
      build.sync();
    }),
  );
});

test("walk and pot projections stay in Garden frame coordinates for previews", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const camera = new Container({ position: { x: 480, y: 300 } });
        const port = {
          read: () => ({ x: camera.pivot.x, y: camera.pivot.y, zoom: camera.scale.x }),
          write: (lens: { x: number; y: number; zoom: number }) => {
            camera.pivot.set(lens.x, lens.y);
            camera.scale.set(lens.zoom);
          },
          viewport: () => ({ width: 960, height: 600 }),
          zoomRange: { min: 0.1, max: 8 },
        };
        yield* Effect.addFinalizer(() => Effect.sync(() => camera.destroy({ children: true })));
        const worlds = createWorlds(port);
        camera.addChild(worlds.navigation.root);
        const space = new SpatialWorld(
          worlds.navigation.root,
          yield* Scope.fork(yield* Effect.scope),
        );
        for (const root of worlds.navigation.worldRoots()) space.registerBoundary(root);
        const build = yield* mountGardenBuild(space, worlds.gardenRoot, worlds.readGardenTicks);
        worlds.bindGarden(build);
        yield* build.layWalk();
        const before = build.snapshot().walk!.points;
        const frame = worlds.gardenRoot.getChildByLabel("pond-walk-frame", true)!;
        yield* space.transform(frame, { translate: { x: 60, y: 25 } });
        const after = build.snapshot().walk!.points;
        expect(after[0]!.x).toBeCloseTo(before[0]!.x + 60, 7);
        expect(after[0]!.y).toBeCloseTo(before[0]!.y + 25, 7);

        frame.rotation = 0.31;
        frame.scale.set(1.35, 0.68);
        build.sync();
        worlds.navigation.tick(16);
        const transformed = build.snapshot().walk!;
        expect(transformed.localPoints).toHaveLength(73);
        const preview = worlds.seedRoot.getChildByLabel("Garden preview model", true)!;
        const previewFrame = preview.getChildByLabel("preview:pond-walk-frame", true)!;
        expect(previewFrame.rotation).toBeCloseTo(frame.rotation, 6);
        expect(previewFrame.scale.x).toBeCloseTo(frame.scale.x, 6);
        expect(previewFrame.scale.y).toBeCloseTo(frame.scale.y, 6);
        const foregroundStroke = worlds.gardenRoot.getChildByLabel(
          "pond-walk-stroke",
          true,
        )! as Graphics;
        const previewStroke = previewFrame.getChildByLabel("preview:pond-walk-stroke")! as Graphics;
        expect(previewStroke.context.instructions).toHaveLength(
          foregroundStroke.context.instructions.length,
        );
        const previewLantern = preview.getChildByLabel("preview:lantern:lantern-1", true)!;
        const lanternPose = transformed.lanterns[0]!;
        expect(previewLantern.rotation).toBeCloseTo(lanternPose.rotation, 6);
        expect(previewLantern.scale.x).toBeCloseTo(lanternPose.scaleX, 6);
        expect(previewLantern.scale.y).toBeCloseTo(lanternPose.scaleY, 6);
        const previewPot = preview.getChildByLabel("pot:pot-b", true)!;
        const foregroundPot = worlds.gardenRoot.getChildByLabel("pot:pot-b", true)!;
        const expected = worlds.gardenRoot.toLocal({ x: 0, y: 0 }, foregroundPot);
        expect(previewPot.position.x).toBeCloseTo(expected.x, 6);
        expect(previewPot.position.y).toBeCloseTo(expected.y, 6);
        expect(previewPot.children.length).toBe(foregroundPot.children.length);
        expect(preview.getChildByLabel("preview:pond-walk-stroke")).toBeDefined();

        const seedOrbit = worlds.seedRoot.getChildByLabel("Seed orbit")!;
        const linked = yield* failure(
          space.attach(
            { node: seedOrbit, scope: seedOrbit, point: { x: 0, y: 0 } },
            { node: foregroundPot, scope: foregroundPot, point: { x: 0, y: 0 } },
          ),
        );
        expect((linked as { reason?: string } | undefined)?.reason).toBe("scope");
        const relocated = yield* failure(space.reparent(seedOrbit, worlds.gardenRoot));
        expect((relocated as { reason?: string } | undefined)?.reason).toBe("domain");
        const previewChild = preview.children.find(
          (child) => child !== preview.getChildByLabel("areas"),
        )!;
        const projected = yield* failure(
          space.attach(
            { node: previewChild, scope: previewChild, point: { x: 0, y: 0 } },
            { node: foregroundPot, scope: foregroundPot, point: { x: 0, y: 0 } },
          ),
        );
        expect((projected as { reason?: string } | undefined)?.reason).toBe("scope");
        const projectedMove = yield* failure(space.reparent(previewChild, worlds.gardenRoot));
        expect((projectedMove as { reason?: string } | undefined)?.reason).toBe("domain");
        expect(seedOrbit.parent).toBe(worlds.seedRoot);
        expect(previewChild.parent).toBe(preview);
      }),
    ),
  );
});

test("a rejected compound row command changes no pose or relationship", async () => {
  await run((build, space, root) =>
    Effect.gen(function* () {
      const b = root.getChildByLabel("pot:pot-b", true)!;
      const c = root.getChildByLabel("pot:pot-c", true)!;
      yield* space.attach(
        { node: c, scope: c, point: { x: 0, y: 0 } },
        { node: b, scope: b, point: { x: c.x - b.x, y: c.y - b.y } },
      );
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      const before = new Map(
        ["pot-a", "pot-b", "pot-c"].map((id) => [
          id,
          pose(root, root.getChildByLabel(`pot:${id}`, true)!),
        ]),
      );
      const rejected = yield* failure(build.alignRow());
      expect((rejected as { reason?: string } | undefined)?.reason).toBe("conflict");
      expect(build.snapshot().row).toBeUndefined();
      for (const [id, value] of before) {
        expect(pose(root, root.getChildByLabel(`pot:${id}`, true)!)).toMatchObject(value);
      }
      expect(build.snapshot().pots.every((pot) => pot.parent === "garden")).toBe(true);
    }),
  );
});

test("authored capture is ID based and does not depend on drawable labels", async () => {
  await run((build, _space, root) =>
    Effect.gen(function* () {
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      yield* build.alignRow();
      yield* build.groupOuter();
      yield* build.layWalk();
      const before = build.authoredState();
      expect("nodes" in before).toBe(true);
      if (!("nodes" in before)) return;
      expect(before.nodes.map((node) => node.id)).toEqual(
        expect.arrayContaining([
          "pot-a",
          "pot-b",
          "pot-c",
          "pot-d",
          "planter-row",
          "planter-outer",
          "pond-walk",
          "lantern-1",
        ]),
      );
      expect(before.schemaVersion).toBe(1);
      expect(before.edges.some((edge) => edge.kind === "distribution")).toBe(true);
      expect(before.paths[0]?.spec.start).toEqual({ x: 80, y: 108 });
      expect(before.nodes.find((node) => node.id === "planter-row")?.children).toEqual([
        "pot-a",
        "pot-b",
        "pot-c",
        "row-badge",
      ]);
      expect(before.nodes.some((node) => node.id.endsWith(":anchor"))).toBe(false);
      expect(before.paths[0]?.anchors[0]?.node).toBe("lantern-1:anchor");
      expect(before.areas.map((area) => area.id)).toEqual(["sun", "mist"]);

      root.getChildByLabel("pot:pot-a", true)!.label = "renamed-pot";
      root.getChildByLabel("planter-row", true)!.label = "renamed-row";
      root.getChildByLabel("pond-walk-frame", true)!.label = "renamed-frame";
      const after = build.authoredState();
      expect(after).toEqual(before);
    }),
  );
});

test("alignRow staging refuses a grouping violation before changing poses", async () => {
  await run((build, space, root) =>
    Effect.gen(function* () {
      const pot = root.getChildByLabel("pot:pot-a", true)!;
      const boundary = yield* space.mount(() => new Container(), pot);
      space.registerBoundary(boundary);
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      const before = ["pot-a", "pot-b", "pot-c"].map((id) => ({
        id,
        pose: pose(root, root.getChildByLabel(`pot:${id}`, true)!),
      }));
      const edges = space.snapshotEdges().length;
      const rejected = yield* failure(build.alignRow());
      expect((rejected as { reason?: string } | undefined)?.reason).toBe("domain");
      expect(build.snapshot().row).toBeUndefined();
      for (const entry of before) {
        expect(pose(root, root.getChildByLabel(`pot:${entry.id}`, true)!)).toMatchObject(
          entry.pose,
        );
      }
      expect(space.snapshotEdges()).toHaveLength(edges);
    }),
  );
});

test("alignRow rollback restores poses and relations when grouping fails", async () => {
  await run((build, space, root) =>
    Effect.gen(function* () {
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      const pot = root.getChildByLabel("pot:pot-a", true)!;
      pot.skew.set(0.000005, 0);
      const before = ["pot-a", "pot-b", "pot-c"].map((id) => ({
        id,
        pose: pose(root, root.getChildByLabel(`pot:${id}`, true)!),
      }));
      const edges = space.snapshotEdges().length;
      const rejected = yield* failure(build.alignRow());
      expect((rejected as { reason?: string } | undefined)?.reason).toBe("transform");
      expect(build.snapshot().row).toBeUndefined();
      for (const entry of before) {
        expect(pose(root, root.getChildByLabel(`pot:${entry.id}`, true)!)).toMatchObject(
          entry.pose,
        );
      }
      expect(space.snapshotEdges()).toHaveLength(edges);
      expect(pot.parent).toBe(root.getChildByLabel("Garden view", true));
    }),
  );
});

test("Garden document survives a JSON round-trip into a fresh construction", async () => {
  await run((build, _space, _root, scope) =>
    Effect.gen(function* () {
      for (const id of ["pot-a", "pot-b", "pot-c"]) build.select(id);
      yield* build.alignRow();
      yield* build.groupOuter();
      yield* build.layWalk();
      yield* build.slideLantern("lantern-2", 0.58);
      yield* build.reshapeWalk({ kind: "first", segment: 0 }, { x: 126, y: -32 });
      build.select("pot-c");
      yield* build.nudge("pot-c", { x: -22, y: 16 });
      build.setPolicy("capped-sum");

      const encoded = build.exportGarden();
      expect(typeof encoded).toBe("string");
      if (typeof encoded !== "string") return;
      const decoded = decodeGardenDocument(encoded);
      expect("reason" in decoded).toBe(false);
      if ("reason" in decoded) return;

      const root2 = new Container({ label: "Restored host" });
      const space2 = new SpatialWorld(root2, yield* Scope.fork(scope));
      const garden2 = yield* space2.mount(() => new Container({ label: "Garden view" }), root2);
      const restored = yield* GardenBuild.fromDocument(space2, garden2, decoded);
      expect(restored.authoredState()).toEqual(build.authoredState());
      const reencoded = restored.exportGarden();
      expect(typeof reencoded).toBe("string");
      if (typeof reencoded === "string") {
        expect(JSON.parse(reencoded)).toEqual(JSON.parse(encoded));
      }

      const duplicate = JSON.parse(encoded);
      duplicate.nodes.push({ ...duplicate.nodes[1], id: duplicate.nodes[0].id });
      const rejected = decodeGardenDocument(JSON.stringify(duplicate));
      expect("reason" in rejected ? rejected.reason : undefined).toBe("duplicate");
      const wrongVersion = JSON.parse(encoded);
      wrongVersion.schemaVersion = 2;
      const version = decodeGardenDocument(JSON.stringify(wrongVersion));
      expect("reason" in version ? version.reason : undefined).toBe("version");
      root2.destroy({ children: true });
    }),
  );
});
