import { ConstructionOperations } from "./construction-operation";
import {
  GARDEN_ID,
  gardenDocument,
  gardenRow,
  gardenRowCommand,
  gardenRowGrant,
  layGardenWalk,
  PLANTER_IDS,
  WALK,
} from "./garden-construction";
import type { ConstructionEdit } from "./world-construction";
import { WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

function ok<T>(value: T | WorldRejected): T {
  if (value instanceof WorldRejected) throw value;
  return value;
}

const execution = ok(WorldExecution.open([gardenDocument({ x: 36, y: -142 })]));
const prepare = (edits: readonly ConstructionEdit[]) =>
  ok(execution.prepare([{ world: GARDEN_ID, edits }]));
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
ok(execution.commit(prepare(layGardenWalk())));
const json = ok(execution.export(GARDEN_ID));
const path = execution.read(GARDEN_ID)!.document.paths.find(({ frame }) => frame === WALK)!;
const samples: number[][] = [];
for (let i = 0; i < 210; i++) {
  const start = performance.now();
  const proposal = prepare([
    {
      kind: "path",
      path: {
        ...path,
        anchors: path.anchors.map((anchor, ordinal) =>
          ordinal === 0 ? { ...anchor, at: { kind: "proportion", value: 0.1 + i / 1000 } } : anchor,
        ),
      },
    },
  ]);
  const prepared = performance.now();
  ok(execution.commit(proposal));
  const published = performance.now();
  const replacement = ok(execution.prepareRestore(GARDEN_ID, json));
  const decoded = performance.now();
  ok(execution.commit(replacement));
  if (i >= 10) samples.push([prepared - start, published - prepared, decoded - published]);
}
console.log(
  `${samples.length} Garden samples (no renderer); committed document ${Buffer.byteLength(json)} bytes.`,
);
for (const [i, metric] of ["path prepare", "publication", "restore prepare"].entries()) {
  const sorted = samples.map((sample) => sample[i]!).sort((a, b) => a - b);
  console.log(`${metric} median/p95: ${sorted[99]!.toFixed(3)} / ${sorted[189]!.toFixed(3)} ms`);
}
