import { expect, test } from "bun:test";
import { Container } from "pixi.js";
import type { Lens, Viewport } from "./lens";
import {
  EntranceRejected,
  ENTRY_COVERAGE,
  nativeAnchor,
  WorldNavigation,
  type EntranceRejection,
  type WorldScene,
} from "./world-navigation";
import {
  createWorlds,
  ENTRANCES,
  gardenCellCenter,
  QUIET_GATE,
  QUIET_LANDING,
  QUIET_SIGN,
  quietPendulumAngle,
  SEED_START_LENS,
  SEED_STONE,
} from "./worlds";

const viewport: Viewport = { width: 960, height: 600 };
const entranceA = ENTRANCES[0]!;
const entranceB = ENTRANCES[1]!;
const entryZoom =
  (ENTRY_COVERAGE * Math.min(viewport.width, viewport.height)) / (2 * entranceA.radius);

/** The test owns this projection so it does not validate the fixture through itself. */
const projected = (lens: Lens, point: { x: number; y: number }) => ({
  x: (point.x - lens.x) * lens.zoom + viewport.width / 2,
  y: (point.y - lens.y) * lens.zoom + viewport.height / 2,
});

function fixture(size = viewport) {
  const camera = new Container({ position: { x: size.width / 2, y: size.height / 2 } });
  const port = {
    read: (): Lens => ({ x: camera.pivot.x, y: camera.pivot.y, zoom: camera.scale.x }),
    write: (lens: Lens) => {
      camera.pivot.set(lens.x, lens.y);
      camera.scale.set(lens.zoom);
    },
    viewport: () => size,
    zoomRange: { min: 0.1, max: 8 },
  };
  const world = createWorlds(port);
  camera.addChild(world.navigation.root);
  return {
    ...world,
    handleZoom: ({
      at,
      before,
      lens,
      delta,
    }: {
      at: { x: number; y: number };
      before: Lens;
      lens: Lens;
      delta: number;
    }) => {
      port.write(lens);
      world.navigation.zoom(world.navigation.observations.foreground(), at, delta, before);
    },
    tap: (at: { x: number; y: number }, lens?: Lens) => {
      if (lens) port.write(lens);
      world.tap(at);
    },
    tick: (delta: number) => world.navigation.tick(delta),
    destroy: () => camera.destroy({ children: true }),
  };
}

const settle = (world: ReturnType<typeof fixture>) => {
  world.tick(0);
  world.tick(1_000);
  world.tick(0);
};

const enterAt = (world: ReturnType<typeof fixture>, at: { x: number; y: number }, lens: Lens) => {
  const before = world.snapshot().lens;
  world.handleZoom({
    at: projected(lens, at),
    before,
    lens,
    delta: -100,
  });
  settle(world);
};

const returnFrom = (world: ReturnType<typeof fixture>, lens: Lens, boundary: number) => {
  world.handleZoom({
    at: { x: 320, y: 220 },
    before: world.snapshot().lens,
    lens: { ...lens, zoom: boundary - 0.02 },
    delta: 500,
  });
  settle(world);
};

const enterGarden = (world: ReturnType<typeof fixture>) => {
  const source = { ...SEED_START_LENS, zoom: entryZoom * 1.02 };
  enterAt(world, entranceA.at, source);
  return source;
};

const signPoint = (world: ReturnType<typeof fixture>) =>
  nativeAnchor(world.gardenRoot, world.quietSign, { x: 0, y: -20 });
const quietPoint = (world: ReturnType<typeof fixture>) =>
  nativeAnchor(world.gardenRoot, world.quietSign, QUIET_SIGN.apertureAt);

function movingDoors() {
  const camera = new Container({ position: { x: viewport.width / 2, y: viewport.height / 2 } });
  let lens: Lens = SEED_START_LENS;
  const write = (next: Lens) => {
    lens = next;
    camera.pivot.set(next.x, next.y);
    camera.scale.set(next.zoom);
  };
  const scene = (id: string, speed: number): WorldScene => {
    let x = 0;
    return {
      id,
      tick: (delta) => {
        x += speed * delta;
      },
      tap: () => {},
      view: () => {
        const container = new Container();
        const anchor = container.addChild(new Container({ label: "anchor" }));
        container.addChild(new Container({ label: "landmark", position: { x: 20, y: 4 } }));
        return {
          container,
          sync: () => {
            if (!anchor.destroyed) anchor.x = x;
          },
        };
      },
    };
  };
  const a = scene("a", 0.05);
  const b = scene("b", 0.09);
  const c = scene("c", 0);
  const nav = new WorldNavigation(
    { read: () => lens, write, viewport: () => viewport, zoomRange: { min: 0.1, max: 8 } },
    a,
    [],
    [b, c],
  );
  camera.addChild(nav.root);
  const anchor = (world: WorldScene) => nav.rootOf(world).getChildByLabel("anchor")!;
  const bind = (
    source: WorldScene,
    destination: WorldScene,
    object = anchor(source),
    radius = 70,
  ) =>
    nav.admitEntrance({
      id: `${source.id}-${destination.id}`,
      label: `${source.id}-${destination.id}`,
      source,
      object,
      radius,
      apertureRadius: radius / 2,
      destination: { world: destination, focus: { x: 0, y: 0 }, zoom: 1.35 },
    });
  const zoom = (delta: number, next: Lens) => {
    const before = lens;
    write(next);
    nav.zoom(nav.observations.foreground(), { x: 480, y: 300 }, delta, before);
  };
  return { a, b, c, nav, anchor, bind, zoom, destroy: () => camera.destroy({ children: true }) };
}

test("a native entrance must be reachable at the maximum zoom", () => {
  const world = movingDoors();
  try {
    const { a, b, nav, bind } = world;
    const rejected = bind(a, b, undefined, 10);
    expect(rejected instanceof EntranceRejected && rejected.reason).toBe("unreachable");
    expect(nav.entranceIds).toEqual([]);
    expect(bind(a, b, undefined, 18.75)).not.toBeInstanceOf(EntranceRejected);
  } finally {
    world.destroy();
  }
});

test("a large initial viewport does not prevent the built-in Worlds from mounting", () => {
  const world = fixture({ width: 4000, height: 3000 });
  try {
    expect(world.snapshot().active).toBe("seed-planet");
    expect(world.navigation.hasEntrance(QUIET_GATE.id)).toBe(true);
  } finally {
    world.destroy();
  }
});

test("overlapping entrance targets follow the native stacking order", () => {
  const world = movingDoors();
  try {
    const { a, b, c, nav, bind, zoom } = world;
    const root = nav.rootOf(a);
    const upper = root.addChild(new Container());
    bind(a, b);
    bind(a, c, upper, 40);
    expect(root.children.at(-1)?.label).toBe("a-c");
    expect(nav.tap(nav.observations.foreground(), { x: 480, y: 300 })).toBe(c);
    zoom(-100, { x: 0, y: 0, zoom: 3 });
    expect(nav.transitioning).toBe(false); // C covers the target but has not reached coverage.
    zoom(-100, { x: 0, y: 0, zoom: 4 });
    nav.tick(0);
    nav.tick(300);
    nav.tick(0);
    expect(nav.activeWorld).toBe(c);
    zoom(500, { x: 0, y: 0, zoom: 0.9 });
    nav.tick(0);
    nav.tick(300);
    nav.tick(0);
    expect(nav.activeWorld).toBe(a);
    expect(root.children.at(-1)?.label).toBe("a-c");
    root.setChildIndex(root.getChildByLabel("a-b")!, root.children.length - 1);
    expect(nav.tap(nav.observations.foreground(), { x: 480, y: 300 })).toBe(b);

    upper.x = 36;
    root.setChildIndex(root.getChildByLabel("a-c")!, root.children.length - 1);
    // C's trigger still covers B's center, but its painted disk does not.
    expect(nav.tap(nav.observations.foreground(), { x: 480, y: 300 })).toBe(b);
    zoom(-100, { x: 0, y: 0, zoom: 4 });
    nav.tick(0);
    nav.tick(300);
    nav.tick(0);
    expect(nav.activeWorld).toBe(b);
  } finally {
    world.destroy();
  }
});

test("losing a native anchor cancels a pending entrance but preserves a completed return", () => {
  const world = movingDoors();
  try {
    const { a, b, nav, anchor, bind, zoom } = world;
    const source = { ...SEED_START_LENS, zoom: 3 };
    const start = nav.snapshot().lens;
    const object = anchor(a);
    bind(a, b);
    zoom(-100, source);
    expect(nav.transitioning).toBe(true);
    object.removeFromParent();
    nav.tick(0);
    expect(nav.snapshot()).toMatchObject({ active: a.id, lens: start, visits: [] });
    expect(nav.transitioning).toBe(false);
    expect(nav.rootOf(a).getChildByLabel("a-b")?.visible).toBe(false);

    nav.rootOf(a).addChildAt(object, 0);
    zoom(-100, source);
    nav.tick(0);
    nav.tick(300);
    nav.tick(0);
    expect(nav.activeWorld).toBe(b);
    object.destroy();
    zoom(500, { ...nav.snapshot().lens, zoom: 0.9 });
    nav.tick(0);
    nav.tick(300);
    nav.tick(0);
    expect(nav.snapshot()).toMatchObject({ active: a.id, lens: source, visits: [] });
    expect(nav.transitioning).toBe(false);
  } finally {
    world.destroy();
  }
});

test("moving outer and nested apertures share the projection at the handoff", () => {
  const world = movingDoors();
  try {
    const { a, b, c, nav, bind, zoom } = world;
    bind(a, b);
    bind(b, c);
    zoom(-100, { x: 0, y: 0, zoom: 3 });
    nav.tick(0);
    nav.tick(300);
    const clip = nav.rootOf(a).getChildByLabel("a-b")!;
    const probe = (root: Container) =>
      ["landmark", "b-c"].map((label) =>
        root.getChildByLabel(label, true)!.toGlobal({ x: 0, y: 0 }),
      );
    const before = probe(clip);
    nav.tick(0);
    expect(nav.activeWorld).toBe(b);
    const after = probe(nav.rootOf(b));
    for (const [i, point] of after.entries()) {
      expect(Math.hypot(point.x - before[i]!.x, point.y - before[i]!.y)).toBeLessThan(0.001);
    }
  } finally {
    world.destroy();
  }
});

test("outward zoom above the return boundary keeps the current panned view", () => {
  const world = fixture();
  try {
    const source = { ...SEED_START_LENS, zoom: entryZoom * 1.02 };
    world.handleZoom({
      at: projected(source, entranceA.at),
      before: SEED_START_LENS,
      lens: source,
      delta: -20,
    });
    settle(world);
    const landed = world.snapshot().lens;
    const outward = { x: landed.x + 58, y: landed.y - 24, zoom: landed.zoom * 0.99 };
    world.handleZoom({ at: { x: 650, y: 200 }, before: landed, lens: outward, delta: 6 });
    expect(world.snapshot().active).toBe("music-garden");
    expect(world.snapshot().lens).toEqual(outward);
  } finally {
    world.destroy();
  }
});

test("two entrances enter one live Garden; previews never edit and every return restores its source Lens", () => {
  const world = fixture();
  try {
    const gardenView = world.gardenRoot;
    expect(world.snapshot().active).toBe("seed-planet");

    // Below the declared coverage the target door does not enter.
    const below = { ...SEED_START_LENS, zoom: entryZoom * 0.98 };
    world.handleZoom({
      at: projected(below, entranceA.at),
      before: SEED_START_LENS,
      lens: below,
      delta: -80,
    });
    expect(world.snapshot().active).toBe("seed-planet");
    expect(world.snapshot().visits).toHaveLength(0);

    // The visible Garden preview rejects an edit before entry.
    const previewPoint = projected(below, entranceA.at);
    const rejectedBefore = world.snapshot().garden.rejectedEdits;
    world.tap(previewPoint, below);
    expect(world.snapshot().garden.plants).toHaveLength(0);
    expect(world.snapshot().garden.rejectedEdits).toBe(rejectedBefore + 1);

    // The same coverage away from the target does not enter.
    const away = { ...SEED_START_LENS, zoom: entryZoom * 1.1 };
    world.handleZoom({
      at: projected(away, { x: 290, y: 175 }),
      before: below,
      lens: away,
      delta: -80,
    });
    expect(world.snapshot().active).toBe("seed-planet");

    // Crossing coverage at the target enters. The test derives the expected
    // projection from the captured Lens and the authored door position.
    const above = { ...SEED_START_LENS, zoom: entryZoom * 1.02 };
    const expectedHandoff = projected(above, entranceA.at);
    // Set the camera to the crossing Lens without dispatching a zoom yet.
    world.handleZoom({ at: expectedHandoff, before: away, lens: above, delta: 0 });
    const sourceSeedLandmark = world.seedRoot.toGlobal(entranceA.at);
    expect(sourceSeedLandmark.x).toBeCloseTo(expectedHandoff.x, 6);
    expect(sourceSeedLandmark.y).toBeCloseTo(expectedHandoff.y, 6);

    world.handleZoom({ at: expectedHandoff, before: above, lens: above, delta: -20 });
    settle(world);
    const entered = world.snapshot();
    expect(entered.active).toBe("music-garden");
    expect(entered.visits).toHaveLength(1);
    const visitA = entered.visits[0]!;
    expect(visitA.sourceLens).toEqual(above);
    expect(visitA.destinationLens.zoom).toBe(entranceA.destination.zoom);

    const actualGardenLandmark = world.gardenRoot.toGlobal(entranceA.destination.focus);
    const landmarkError = Math.hypot(
      actualGardenLandmark.x - expectedHandoff.x,
      actualGardenLandmark.y - expectedHandoff.y,
    );
    expect(landmarkError).toBeLessThan(1);

    // The Garden accepts one edit through entrance A.
    const firstCell = gardenCellCenter(0, 0);
    world.tap(projected(entered.lens, firstCell), entered.lens);
    const planted = world.snapshot();
    expect(planted.garden.plants).toHaveLength(1);
    const plantId = planted.garden.plants[0]!.id;

    // Seed Planet advances while away, but a click there does not reach it.
    const seedTicksBefore = planted.seed.ticks;
    const seedInputsBefore = planted.seed.inputs;
    world.tick(250);
    expect(world.snapshot().seed.ticks).toBeGreaterThan(seedTicksBefore);
    world.tap(projected(entered.lens, entranceB.at), entered.lens);
    expect(world.snapshot().seed.inputs).toBe(seedInputsBefore);

    // Zooming out past this visit's boundary returns and restores the exact
    // source Lens, not a default.
    const current = world.snapshot();
    const returnLens = { ...current.lens, zoom: visitA.returnZoom * 0.99 };
    world.handleZoom({
      at: projected(returnLens, firstCell),
      before: current.lens,
      lens: returnLens,
      delta: 200,
    });
    settle(world);
    const returned = world.snapshot();
    expect(returned.active).toBe("seed-planet");
    expect(returned.lens).toEqual(above);
    expect(returned.activeVisit).toBeUndefined();
    expect(returned.visits).toHaveLength(0);

    // The visible preview still rejects edits after return.
    const rejectedAfterReturn = returned.garden.rejectedEdits;
    world.tap(projected(above, entranceA.at), above);
    expect(world.snapshot().garden.plants).toHaveLength(1);
    expect(world.snapshot().garden.rejectedEdits).toBe(rejectedAfterReturn + 1);

    // Entrance B enters the same Garden instance with a different Lens and
    // finds the plant made through A.
    const second = { ...above, zoom: entryZoom * 1.04 };
    world.handleZoom({
      at: projected(second, entranceB.at),
      before: above,
      lens: second,
      delta: -20,
    });
    settle(world);
    const throughB = world.snapshot();
    expect(throughB.active).toBe("music-garden");
    expect(throughB.visits).toHaveLength(1);
    const visitB = throughB.visits[0]!;
    expect(visitB.destinationLens).not.toEqual(visitA.destinationLens);
    expect(world.navigation.root.getChildByLabel("Garden view")).toBe(gardenView);
    expect(throughB.garden.plants[0]!.id).toBe(plantId);
    const found = projected(throughB.lens, firstCell);
    expect(found.x).toBeGreaterThan(0);
    expect(found.x).toBeLessThan(viewport.width);
    expect(found.y).toBeGreaterThan(0);
    expect(found.y).toBeLessThan(viewport.height);

    world.tap(projected(throughB.lens, gardenCellCenter(1, 0)), throughB.lens);
    expect(world.snapshot().garden.plants).toHaveLength(2);
    expect(world.snapshot().garden.ticks).toBeGreaterThanOrEqual(250);
  } finally {
    world.destroy();
  }
});

test("both views project the same Garden geometry when the fully open aperture hands off", () => {
  const world = fixture();
  try {
    const pod = world.seedRoot.getChildByLabel(entranceA.id)!;
    const preview = pod.getChildByLabel("Garden view", true)!;
    const mask = pod.getChildByLabel("World aperture")!;
    const markers = [entranceA.destination.focus, gardenCellCenter(0, 0), gardenCellCenter(2, 0)];
    const match = (frame: readonly { x: number; y: number }[], node: Container) => {
      markers.forEach((point, i) => {
        const actual = node.toGlobal(point);
        expect(Math.hypot(actual.x - frame[i]!.x, actual.y - frame[i]!.y)).toBeLessThan(1);
      });
    };
    const covers = () => {
      const center = mask.toGlobal({ x: 0, y: 0 });
      const edge = mask.toGlobal({ x: entranceA.apertureRadius, y: 0 });
      for (const x of [0, viewport.width]) {
        for (const y of [0, viewport.height]) {
          expect(Math.hypot(x - center.x, y - center.y)).toBeLessThan(edge.x - center.x);
        }
      }
    };
    const source = { x: 0, y: 0, zoom: entryZoom * 1.1 };
    const target = projected(source, entranceA.at);
    const seeded = markers.map((point) => preview.toGlobal(point));
    world.handleZoom({ at: target, before: SEED_START_LENS, lens: source, delta: -500 });
    world.tick(16);
    match(seeded, preview);
    world.tap(target);
    expect(world.snapshot().garden.rejectedEdits).toBe(0);
    world.tick(1_000);
    expect(world.seedRoot.visible).toBe(true);
    covers();
    const aperture = markers.map((point) => preview.toGlobal(point));
    const nestedPreview = preview.getChildByLabel(SEED_STONE.id)!;
    const previewRim = nestedPreview.toGlobal({ x: SEED_STONE.apertureRadius, y: 0 });
    world.tick(16);
    expect(world.gardenRoot.visible).toBe(true);
    match(aperture, world.gardenRoot);
    const foregroundStone = world.gardenRoot.getChildByLabel(SEED_STONE.id)!;
    const foregroundRim = foregroundStone.toGlobal({ x: SEED_STONE.apertureRadius, y: 0 });
    expect(Math.hypot(previewRim.x - foregroundRim.x, previewRim.y - foregroundRim.y)).toBeLessThan(
      1,
    );
    expect(nestedPreview.destroyed).toBe(true);

    const visit = world.snapshot().activeVisit!;
    const panned = { ...visit.destinationLens, x: visit.destinationLens.x + 40 };
    world.handleZoom({ at: target, before: panned, lens: panned, delta: 0 });
    const foreground = markers.map((point) => world.gardenRoot.toGlobal(point));
    world.handleZoom({
      at: target,
      before: panned,
      lens: { ...panned, zoom: visit.returnZoom - 0.01 },
      delta: 500,
    });
    world.tick(16);
    expect(world.seedRoot.visible).toBe(true);
    covers();
    match(foreground, preview);
    world.tick(1_000);
    world.tick(16);
    const returned = seeded.map(({ x, y }) =>
      projected(source, { x: x - viewport.width / 2, y: y - viewport.height / 2 }),
    );
    match(returned, preview);
    expect(world.snapshot().lens).toEqual(source);
  } finally {
    world.destroy();
  }
});

test("an ordinary Garden sign is not an entrance until admitted through the navigation seam", () => {
  const world = fixture();
  try {
    enterGarden(world);
    const sign = world.quietSign;
    const anchor = signPoint(world);
    expect(sign.parent).toBe(world.gardenRoot);
    expect(world.navigation.entranceIds).not.toContain(QUIET_SIGN.id);

    // At both the sign and its future aperture, a sufficient inward zoom
    // still cannot enter until the author binds it.
    const lens = { ...world.snapshot().lens, zoom: 3.2 };
    world.handleZoom({
      at: projected(lens, anchor),
      before: world.snapshot().lens,
      lens,
      delta: -200,
    });
    settle(world);
    enterAt(world, quietPoint(world), lens);
    expect(world.snapshot().active).toBe("music-garden");
    expect(world.snapshot().visits).toHaveLength(1);

    const plantsBefore = world.snapshot().garden.plants.length;
    world.tap(projected(lens, anchor), lens);
    expect(world.snapshot().quiet.selected).toBe(true);
    expect(world.snapshot().garden.plants).toHaveLength(plantsBefore);

    const poseBefore = {
      parent: sign.parent,
      x: sign.x,
      y: sign.y,
      rotation: sign.rotation,
      sx: sign.scale.x,
      sy: sign.scale.y,
      children: [...sign.children],
    };
    const admitted = world.makeQuietEntrance();
    expect(admitted).not.toBeInstanceOf(EntranceRejected);
    expect(sign.parent).toBe(poseBefore.parent);
    expect(sign.x).toBe(poseBefore.x);
    expect(sign.y).toBe(poseBefore.y);
    expect(sign.rotation).toBe(poseBefore.rotation);
    expect(sign.scale.x).toBe(poseBefore.sx);
    expect(sign.scale.y).toBe(poseBefore.sy);
    expect(sign.children).toEqual(poseBefore.children);
    expect(world.navigation.entranceIds).toContain(QUIET_SIGN.id);
    expect(world.snapshot().quiet.bound).toBe(true);
    const pod = world.gardenRoot.getChildByLabel(QUIET_SIGN.id);
    expect(pod).toBeDefined();
    expect(pod).not.toBe(sign);
    expect(pod!.parent).toBe(world.gardenRoot);
    const apertureAt = quietPoint(world);
    expect(pod!.x).toBeCloseTo(apertureAt.x, 8);
    expect(pod!.y).toBeCloseTo(apertureAt.y, 8);
    sign.x += 13;
    world.tick(0);
    expect(pod!.x).toBeCloseTo(apertureAt.x + 13, 8);

    const quietSource = { ...world.snapshot().lens, zoom: 3.2 };
    enterAt(world, quietPoint(world), quietSource);
    const entered = world.snapshot();
    expect(entered.active).toBe("quiet-alcove");
    expect(entered.visits).toHaveLength(2);
    expect(entered.visits[1]!.sourceLens).toEqual(quietSource);
    expect(entered.visits[1]!.destinationLens.zoom).toBe(QUIET_LANDING.zoom);
  } finally {
    world.destroy();
  }
});

test("entrance admission rejects invalid, missing, foreign, duplicate and parameter failures atomically", () => {
  const world = fixture();
  try {
    enterGarden(world);
    const anchor = signPoint(world);
    const baseline = [...world.navigation.entranceIds];
    const reject = (
      result: ReturnType<typeof world.navigation.admitEntrance>,
      reason: EntranceRejection,
    ) => {
      expect(result).toBeInstanceOf(EntranceRejected);
      expect((result as EntranceRejected).reason).toBe(reason);
      expect([...world.navigation.entranceIds]).toEqual(baseline);
    };
    const destination = { world: world.alcove, focus: { x: 0, y: 0 }, zoom: 1 };
    const bind = (object: Container, zoom = 1) =>
      world.navigation.admitEntrance({
        id: "candidate",
        label: "CANDIDATE",
        source: world.garden,
        object,
        radius: 20,
        apertureRadius: 10,
        destination: { ...destination, zoom },
      });
    reject(bind(world.gardenRoot), "invalid-reference");
    const preview = world.gardenRoot.getChildByLabel("Seed view", true)!;
    expect(preview).toBeDefined();
    reject(bind(preview), "invalid-reference");
    reject(bind(world.quietSign, 8.1), "invalid-parameters");
    reject(bind(world.quietSign, 0.12), "invalid-parameters");
    reject(
      world.navigation.admitEntrance({
        id: "invalid-reference",
        label: "INVALID",
        source: world.garden,
        object: {} as never,
        radius: 20,
        apertureRadius: 10,
        destination,
      }),
      "invalid-reference",
    );
    reject(
      world.navigation.admitEntrance({
        id: "missing-reference",
        label: "MISSING",
        source: world.garden,
        object: new Container(),
        radius: 20,
        apertureRadius: 10,
        destination,
      }),
      "missing-reference",
    );
    const foreign = world.seedRoot.getChildByLabel("Seed orbit");
    expect(foreign).toBeDefined();
    reject(
      world.navigation.admitEntrance({
        id: "foreign-reference",
        label: "FOREIGN",
        source: world.garden,
        object: foreign!,
        radius: 20,
        apertureRadius: 10,
        destination,
      }),
      "foreign-reference",
    );
    const ghost = { id: "ghost-world" } as WorldScene;
    reject(
      world.navigation.admitEntrance({
        id: "unknown-source",
        label: "UNKNOWN",
        source: ghost,
        object: world.quietSign,
        radius: 20,
        apertureRadius: 10,
        destination,
      }),
      "unknown-world",
    );
    reject(
      world.navigation.admitEntrance({
        id: "unknown-destination",
        label: "UNKNOWN",
        source: world.garden,
        object: world.quietSign,
        radius: 20,
        apertureRadius: 10,
        destination: { world: ghost, focus: { x: 0, y: 0 }, zoom: 1 },
      }),
      "unknown-world",
    );
    for (const [radius, apertureRadius] of [
      [0, 0],
      [10, 11],
      [Number.NaN, 10],
      [10, Number.POSITIVE_INFINITY],
    ] as const) {
      reject(
        world.navigation.admitEntrance({
          id: "invalid-parameters",
          label: "INVALID",
          source: world.garden,
          object: world.quietSign,
          radius,
          apertureRadius,
          destination,
        }),
        "invalid-parameters",
      );
    }

    const lens = { ...world.snapshot().lens, zoom: 3.2 };
    world.tap(projected(lens, anchor), lens);
    world.tap(projected(lens, gardenCellCenter(0, 0)), lens);
    const plant = world.gardenRoot.getChildByLabel("plant-1", true);
    expect(plant).toBeDefined();
    expect(world.makeQuietEntrance()).not.toBeInstanceOf(EntranceRejected);
    const bound = [...world.navigation.entranceIds];
    const duplicate = (object: Container, id: string) =>
      world.navigation.admitEntrance({
        id,
        label: "DUPLICATE",
        source: world.garden,
        object,
        radius: 20,
        apertureRadius: 10,
        destination,
      });
    expect(duplicate(plant!, QUIET_SIGN.id)).toBeInstanceOf(EntranceRejected);
    expect(duplicate(world.quietSign, "another-id")).toBeInstanceOf(EntranceRejected);
    expect([...world.navigation.entranceIds]).toEqual(bound);
    expect(world.gardenRoot.getChildByLabel("another-id")).toBeFalsy();
  } finally {
    world.destroy();
  }
});

test("a removed or destroyed native reference is never enterable after binding", () => {
  const world = fixture();
  try {
    enterGarden(world);
    const sign = world.quietSign;
    const anchor = signPoint(world);
    const lens = { ...world.snapshot().lens, zoom: 3.2 };
    world.tap(projected(lens, anchor), lens);
    expect(world.makeQuietEntrance()).not.toBeInstanceOf(EntranceRejected);
    const apertureAt = quietPoint(world);
    const pod = world.gardenRoot.getChildByLabel(QUIET_SIGN.id)!;
    expect(pod.visible).toBe(true);

    sign.destroy({ children: true });
    world.tick(16);
    expect(pod.visible).toBe(false);
    const before = world.snapshot();
    world.handleZoom({
      at: projected(lens, apertureAt),
      before: world.snapshot().lens,
      lens,
      delta: -200,
    });
    settle(world);
    expect(world.snapshot().active).toBe("music-garden");
    expect(world.snapshot().visits).toEqual(before.visits);
  } finally {
    world.destroy();
  }
});

test("Quiet Alcove ticks once while entered, holds phase offstage, and never ticks per observation", () => {
  const world = fixture();
  try {
    enterGarden(world);
    const anchor = signPoint(world);
    const lens = { ...world.snapshot().lens, zoom: 3.2 };
    world.tap(projected(lens, anchor), lens);
    world.tap(projected(lens, gardenCellCenter(0, 0)), lens);
    const plant = world.gardenRoot.getChildByLabel("plant-1", true)!;
    expect(world.makeQuietEntrance()).not.toBeInstanceOf(EntranceRejected);
    const second = world.navigation.admitEntrance({
      id: "plant-quiet-entrance",
      label: "PLANT",
      source: world.garden,
      object: plant,
      radius: 30,
      apertureRadius: 18,
      destination: { world: world.alcove, focus: { x: 0, y: 0 }, zoom: QUIET_LANDING.zoom },
    });
    expect(second).not.toBeInstanceOf(EntranceRejected);

    const initial = world.snapshot();
    expect(initial.quiet.ticks).toBe(0);
    const preview = world.gardenRoot.getChildByLabel(QUIET_SIGN.id)!;
    const previewPendulum = preview.getChildByLabel("Alcove pendulum", true)!;
    expect(previewPendulum.rotation).toBeCloseTo(quietPendulumAngle(0), 10);
    world.tick(200);
    expect(world.snapshot().quiet.ticks).toBe(0);
    expect(previewPendulum.rotation).toBeCloseTo(quietPendulumAngle(0), 10);

    const quietSource = { ...world.snapshot().lens, zoom: 3.2 };
    enterAt(world, quietPoint(world), quietSource);
    const entered = world.snapshot();
    expect(entered.active).toBe("quiet-alcove");
    expect(entered.quiet.ticks).toBe(0);
    const foreground = world.quietRoot.getChildByLabel("Alcove pendulum", true)!;
    expect(foreground.rotation).toBeCloseTo(quietPendulumAngle(0), 10);

    world.tick(120);
    const after = world.snapshot();
    expect(after.quiet.ticks).toBe(120);
    expect(after.quiet.angle).toBeCloseTo(quietPendulumAngle(120), 10);
    expect(foreground.rotation).toBeCloseTo(quietPendulumAngle(120), 10);
    const secondPreview = world.gardenRoot.getChildByLabel("plant-quiet-entrance")!;
    const secondPendulum = secondPreview.getChildByLabel("Alcove pendulum", true)!;
    expect(secondPendulum.rotation).toBeCloseTo(quietPendulumAngle(120), 10);
    expect(previewPendulum.rotation).toBeCloseTo(quietPendulumAngle(120), 10);

    const visit = after.activeVisit!;
    returnFrom(world, after.lens, visit.returnZoom);
    const returned = world.snapshot();
    expect(returned.active).toBe("music-garden");
    expect(returned.quiet.ticks).toBe(1_120);
    world.tick(500);
    expect(world.snapshot().quiet.ticks).toBe(1_120);
    expect(previewPendulum.rotation).toBeCloseTo(quietPendulumAngle(1_120), 10);

    const reentry = { ...quietSource };
    enterAt(world, quietPoint(world), reentry);
    expect(world.snapshot().active).toBe("quiet-alcove");
    expect(world.snapshot().quiet.ticks).toBe(1_120);
    world.tick(30);
    expect(world.snapshot().quiet.ticks).toBe(1_150);
    expect(world.snapshot().quiet.ticks).not.toBe(1_120 + 500 + 30);
  } finally {
    world.destroy();
  }
});

test("Garden, Quiet Alcove and Garden nest with exact per-visit Lenses and a matched dynamic entrance swap", () => {
  const world = fixture();
  try {
    const sourceA = enterGarden(world);
    const anchor = signPoint(world);
    const lens = { ...world.snapshot().lens, zoom: 3.2 };
    world.tap(projected(lens, anchor), lens);
    expect(world.makeQuietEntrance()).not.toBeInstanceOf(EntranceRejected);

    const quietSource = { ...world.snapshot().lens, zoom: 3.2 };
    const signPod = world.gardenRoot.getChildByLabel(QUIET_SIGN.id)!;
    world.handleZoom({
      at: projected(quietSource, quietPoint(world)),
      before: world.snapshot().lens,
      lens: quietSource,
      delta: -100,
    });
    world.tick(0);
    world.tick(300);
    const innerGate = signPod.getChildByLabel(QUIET_GATE.id, true);
    const foregroundGate = world.quietRoot.getChildByLabel(QUIET_GATE.id);
    expect(innerGate).toBeDefined();
    expect(foregroundGate).toBeDefined();
    const innerRim = innerGate!.toGlobal({ x: QUIET_GATE.apertureRadius, y: 0 });
    world.tick(16);
    const foregroundRim = foregroundGate!.toGlobal({ x: QUIET_GATE.apertureRadius, y: 0 });
    expect(Math.hypot(innerRim.x - foregroundRim.x, innerRim.y - foregroundRim.y)).toBeLessThan(1);
    expect(world.snapshot().active).toBe("quiet-alcove");
    expect(innerGate!.destroyed).toBe(true);

    const gardenAgain = world.gardenRoot;
    const quietGate = world.quietRoot.getChildByLabel(QUIET_GATE.nodeLabel)!;
    const gateAnchor = nativeAnchor(world.quietRoot, quietGate, QUIET_GATE.apertureAt);
    const gateSource = { ...world.snapshot().lens, zoom: 3.2 };
    enterAt(world, gateAnchor, gateSource);
    const nested = world.snapshot();
    expect(nested.active).toBe("music-garden");
    expect(
      nested.visits.map(({ sourceWorld, destinationWorld }) => [sourceWorld, destinationWorld]),
    ).toEqual([
      ["seed-planet", "music-garden"],
      ["music-garden", "quiet-alcove"],
      ["quiet-alcove", "music-garden"],
    ]);
    expect(nested.visits[0]!.sourceLens).toEqual(sourceA);
    expect(nested.visits[1]!.sourceLens).toEqual(quietSource);
    expect(nested.visits[2]!.sourceLens).toEqual(gateSource);
    expect(world.gardenRoot).toBe(gardenAgain);

    returnFrom(world, nested.lens, nested.visits[2]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "quiet-alcove", lens: gateSource });
    expect(world.snapshot().visits).toHaveLength(2);

    returnFrom(world, world.snapshot().lens, world.snapshot().visits[1]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "music-garden", lens: quietSource });
    expect(world.snapshot().visits).toHaveLength(1);
    returnFrom(world, world.snapshot().lens, world.snapshot().visits[0]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "seed-planet", lens: sourceA, visits: [] });
  } finally {
    world.destroy();
  }
});

test("reciprocal entrances unwind repeated Worlds in visit order, without remounts or duplicate ticks", () => {
  const world = fixture();
  const enter = (door: (typeof ENTRANCES)[number] | typeof SEED_STONE, source: Lens) => {
    const before = world.snapshot().lens;
    world.handleZoom({ at: projected(source, door.at), before, lens: source, delta: -100 });
    settle(world);
  };
  const returnFrom = (panned: Lens, boundary: number) => {
    world.handleZoom({
      at: { x: 310, y: 200 },
      before: panned,
      lens: { ...panned, zoom: boundary - 0.02 },
      delta: 600,
    });
    settle(world);
  };
  try {
    const sourceA = { x: -68, y: 26, zoom: 2.2 };
    enter(entranceA, sourceA);
    const entered = world.snapshot();
    expect(entered.active).toBe("music-garden");
    world.tap(projected(entered.lens, gardenCellCenter(0, 0)));
    const plant = world.gardenRoot.getChildByLabel("plant-1", true)!;
    expect(plant).toBeDefined();

    const sourceStone = { x: -96, y: -142, zoom: 3.2 };
    enter(SEED_STONE, sourceStone);
    expect(world.snapshot().active).toBe("seed-planet");
    expect(world.snapshot().visits).toHaveLength(2);
    const sourceB = { x: 156, y: -32, zoom: 2.4 };
    enter(entranceB, sourceB);

    const nested = world.snapshot();
    expect(
      nested.visits.map(({ sourceWorld, destinationWorld }) => [sourceWorld, destinationWorld]),
    ).toEqual([
      ["seed-planet", "music-garden"],
      ["music-garden", "seed-planet"],
      ["seed-planet", "music-garden"],
    ]);
    expect(nested.visits.map(({ sourceLens }) => sourceLens)).toEqual([
      sourceA,
      sourceStone,
      sourceB,
    ]);
    expect(world.gardenRoot.getChildByLabel("plant-1", true)).toBe(plant);
    expect(world.navigation.root.children).toEqual([
      world.seedRoot,
      world.gardenRoot,
      world.quietRoot,
    ]);
    world.tick(42);
    expect(world.snapshot().seed.ticks - nested.seed.ticks).toBe(42);
    expect(world.snapshot().garden.ticks - nested.garden.ticks).toBe(42);

    returnFrom({ x: 96, y: 20, zoom: 1.15 }, nested.visits[2]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "seed-planet", lens: sourceB });
    expect(world.snapshot().visits).toHaveLength(2);
    returnFrom({ ...sourceB, x: 102 }, nested.visits[1]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "music-garden", lens: sourceStone });
    expect(world.snapshot().visits).toHaveLength(1);
    returnFrom({ ...sourceStone, x: -132 }, nested.visits[0]!.returnZoom);
    expect(world.snapshot()).toMatchObject({ active: "seed-planet", lens: sourceA, visits: [] });
  } finally {
    world.destroy();
  }
});
