import { expect, test } from "bun:test";
import { Effect } from "effect";
import { bridgeSpan } from "./bridge-span";
import { ConstructionOperations } from "./construction-operation";
import { constructionPoint } from "./world-construction";
import { WorldExecution } from "./world-execution";
import { WorldRejected } from "./world-document";
import { zero } from "./spatial-affine";

function ok<A>(value: A | WorldRejected): A {
  if (value instanceof WorldRejected) throw value;
  return value;
}

test("a scoped operation cannot move a dependent even if a later step moves it back", () => {
  const world = ok(WorldExecution.open([bridgeSpan()]));
  const before = world.read("bridge-span")!;
  const operations = new ConstructionOperations(world);
  const definition = {
    id: "test.deck",
    version: 1,
    steps: [
      { kind: "line-end", frame: "deck", end: "out" },
      { kind: "line-end", frame: "deck", end: "back" },
    ],
  };
  const command = {
    world: "bridge-span",
    targets: { deck: "beam" },
    points: { out: { x: 22, y: 0 }, back: { x: 10, y: 0 } },
  };
  const deny = ok(operations.begin(definition, command, { world: command.world, nodes: ["beam"] }));
  const result = operations.stage(deny);
  expect(result).toBeInstanceOf(WorldRejected);
  expect(result).toMatchObject({ reason: "authority", detail: "lamp" });
  expect(world.read(command.world)).toBe(before);

  const allow = { world: command.world, nodes: ["beam", "station", "lamp"] };
  const invocation = ok(operations.begin(definition, command, allow));
  const candidate = ok(operations.stage(invocation));
  expect(candidate.steps).toHaveLength(2);
  for (const step of candidate.steps) expect(step.indirect).toEqual(["lamp", "station"]);
  expect(constructionPoint(candidate.preview, "lamp", zero)).toEqual({ x: 5, y: 0 });
  expect(world.read(command.world)).toBe(before);
  expect(ok(operations.commit(candidate)).revision).toBe(1);
  expect(operations.commit(candidate)).toMatchObject({ reason: "proposal" });
});

test("bound targets and revisions are captured, and a late step failure publishes nothing", async () => {
  const world = ok(WorldExecution.open([bridgeSpan()]));
  const operations = new ConstructionOperations(world);
  const definition = {
    id: "test.deck",
    version: 1,
    steps: [{ kind: "line-end", frame: "deck", end: "to" }],
  };
  const command = {
    world: "bridge-span",
    targets: { deck: "beam" },
    points: { to: { x: 22, y: 0 } },
  };
  const grant = { world: command.world, nodes: ["beam", "station", "lamp", "missing"] };
  const before = world.read(command.world);
  const broken = {
    ...definition,
    steps: [...definition.steps, { kind: "line-end", frame: "later", end: "to" }],
  };
  expect(
    await Effect.runPromise(
      Effect.flip(
        operations.execute(
          broken,
          {
            ...command,
            targets: { ...command.targets, later: "missing" },
          },
          grant,
        ),
      ),
    ),
  ).toMatchObject({ reason: "path" });
  expect(world.read(command.world)).toBe(before);
  const invocation = ok(operations.begin(definition, command, grant));
  command.targets.deck = "missing";
  command.points.to.x = 30;
  const candidate = ok(operations.stage(invocation));
  expect(constructionPoint(candidate.preview, "lamp", zero)).toEqual({ x: 11, y: 0 });
  await Effect.runPromise(
    operations.execute(
      definition,
      {
        ...command,
        targets: { deck: "beam" },
      },
      grant,
    ),
  );
  expect(operations.commit(candidate)).toMatchObject({ reason: "stale" });
  expect(operations.stage(invocation)).toMatchObject({ reason: "stale" });
  expect(constructionPoint(world.read(command.world)!, "lamp", zero)).toEqual({ x: 15, y: 0 });
});
