import { expect, test } from "bun:test";
import { evaluateArea } from "./areas";
import { ConstructionOperations } from "./construction-operation";
import {
  GARDEN_ID,
  gardenDocument,
  gardenRow,
  gardenRowCommand,
  gardenRowGrant,
  layGardenWalk,
  PLANTER_IDS,
  ROW,
  WALK,
} from "./garden-construction";
import { zero } from "./spatial-affine";
import { constructionPoint, type ConstructionEdit } from "./world-construction";
import { emptyWorld, WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

function ok<A>(entry: A | WorldRejected): A {
  if (entry instanceof WorldRejected) throw entry;
  return entry;
}

test("one authored Garden composes nested hierarchy, path reflow and Areas with no renderer", () => {
  const execution = ok(
    WorldExecution.open([gardenDocument({ x: 36, y: -142 }), emptyWorld("quiet-alcove")]),
  );
  const prepare = (edits: readonly ConstructionEdit[]) =>
    ok(execution.prepare([{ world: GARDEN_ID, edits }]));
  const read = () => execution.read(GARDEN_ID)!;
  const operations = new ConstructionOperations(execution);
  ok(
    operations.commit(
      ok(
        operations.stage(
          ok(operations.begin(gardenRow, gardenRowCommand(PLANTER_IDS), gardenRowGrant)),
        ),
      ),
    ),
  );
  ok(
    execution.commit(
      prepare([
        ...layGardenWalk(),
        { kind: "group", id: "bed", parent: null, members: [ROW, "pot-d"] },
        { kind: "area-policy", policy: "capped-sum" },
      ]),
    ),
  );
  const initial = read();
  const area = evaluateArea(
    initial.document.areas,
    constructionPoint(initial, "pot-b", zero)!,
    initial.document.areaPolicy,
  );
  expect(area.strongest).toBe(0.7);
  expect(area.total).toBe(1);
  const move = prepare([{ kind: "move", id: "bed", edit: { translate: { x: 30, y: -5 } } }]);
  expect(read()).toBe(initial);
  const member = constructionPoint(move.preview(GARDEN_ID)!, "pot-b", zero)!;
  expect(member.x).toBeCloseTo(36, 12);
  expect(member.y).toBeCloseTo(83, 12);
  expect(
    execution.prepare([
      { world: GARDEN_ID, edits: [{ kind: "reparent", id: "pot-a", parent: null }] },
    ]),
  ).toMatchObject({ reason: "relationship" });
  ok(execution.commit(move));
  const walk = read().document.paths.find(({ frame }) => frame === WALK)!;
  ok(
    execution.commit(
      prepare([
        {
          kind: "path",
          path: {
            ...walk,
            anchors: walk.anchors.map((anchor, i) =>
              i === 1 ? { ...anchor, at: { kind: "proportion", value: 0.82 } } : anchor,
            ),
          },
        },
      ]),
    ),
  );
  const lamp = constructionPoint(read(), "lantern-2", zero)!;
  const at = constructionPoint(read(), "lantern-2:anchor", zero)!;
  expect(Math.hypot(lamp.x - at.x, lamp.y - at.y)).toBeLessThan(1e-7);
  const saved = ok(execution.export(GARDEN_ID));
  ok(execution.commit(prepare([{ kind: "area-policy", policy: "strongest" }])));
  ok(execution.commit(ok(execution.prepareRestore(GARDEN_ID, saved))));
  expect(ok(execution.export(GARDEN_ID))).toBe(saved);
  expect(read().revision).toBe(6);
});
