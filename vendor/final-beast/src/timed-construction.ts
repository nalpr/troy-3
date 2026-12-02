import { Effect } from "effect";
import {
  ConstructionOperations,
  type OperationCommand,
  type OperationGrant,
} from "./construction-operation";
import { WorldRejected } from "./world-document";
import type { WorldExecution } from "./world-execution";

/** The bounded Batch C admission rule, not a new World mutation boundary. */
export function timedTranslation(
  execution: WorldExecution,
  grant: OperationGrant,
  held: () => boolean,
) {
  const operations = new ConstructionOperations(execution);
  const compiled = operations.compile(
    {
      id: "behavior.translate",
      version: 1,
      steps: [{ kind: "translate", node: "subject", delta: "by" }],
    },
    grant,
  );
  if (compiled instanceof WorldRejected) return compiled;
  return Effect.fnUntraced(function* (command: OperationCommand) {
    if (held()) return yield* new WorldRejected({ world: grant.world, reason: "gesture" });
    const invocation = compiled.begin(command);
    if (invocation instanceof WorldRejected) return yield* invocation;
    const staged = operations.stage(invocation);
    if (staged instanceof WorldRejected) return yield* staged;
    const result = operations.commit(staged);
    if (result instanceof WorldRejected) return yield* result;
    return result;
  });
}
