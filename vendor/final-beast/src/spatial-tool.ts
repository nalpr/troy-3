import { Schema } from "effect";
import type { DriverEdit } from "./constraints";
import type {
  CompiledOperation,
  ConstructionOperations,
  OperationCandidate,
  OperationCommand,
} from "./construction-operation";
import { PointSchema } from "./path-geometry";
import type { Point } from "./spatial-affine";
import type { Construction } from "./world-construction";
import { WorldRejected } from "./world-document";
import type { WorldSnapshot } from "./world-execution";

const Rules = Schema.Struct({
  enter: Schema.Finite,
  leave: Schema.Finite,
  guides: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      at: PointSchema,
      priority: Schema.Finite,
    }),
  ),
});

export type SnapRules = typeof Rules.Type;
type Guide = SnapRules["guides"][number];

export function defineSnapRules(rules: SnapRules): SnapRules {
  const result = Schema.decodeUnknownResult(Rules)(rules, { onExcessProperty: "error" });
  if (
    result._tag === "Failure" ||
    !(rules.enter > 0 && rules.leave >= rules.enter) ||
    new Set(rules.guides.map(({ id }) => id)).size !== rules.guides.length
  )
    throw new Error("Invalid authored snap guides"); // Source-authored configuration, not a user input.
  return result.success;
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const same = (a: Point | undefined, b: Point | undefined) =>
  !!a && !!b && a.x === b.x && a.y === b.y;

/** Identity breaks exact ties; a latched guide wins until its separate leave threshold. */
export function chooseSnap(rules: SnapRules, point: Point, latched?: string) {
  const active = rules.guides.find(({ id }) => id === latched);
  if (active && distance(active.at, point) <= rules.leave) return active;
  let best: Guide | undefined;
  let gap = Infinity;
  for (const guide of rules.guides) {
    const current = distance(guide.at, point);
    if (current > rules.enter) continue;
    if (
      !best ||
      guide.priority > best.priority ||
      (guide.priority === best.priority &&
        (current < gap || (current === gap && guide.id < best.id)))
    ) {
      best = guide;
      gap = current;
    }
  }
  return best;
}

type ToolInput = Readonly<{
  operations: ConstructionOperations;
  operation: CompiledOperation;
  base: WorldSnapshot;
  read: () => WorldSnapshot;
  origin: Point;
  rules: SnapRules;
  bind: (point: Point) => OperationCommand;
  paint: (view?: Construction, guide?: Guide, failed?: WorldRejected) => void;
  mapDelta?: (delta: Point) => Point;
}>;

/** One candidate per pointer lease. The host owns the gesture and disposes it on scope exit. */
export function openSpatialTool(input: ToolInput) {
  const { base, read, origin, rules, operations, operation, paint } = input;
  const world = base.document.id;
  let candidate: OperationCandidate | undefined;
  let last: Point | undefined;
  let landing: Point | undefined;
  let guide: Guide | undefined;
  let failure: WorldRejected | undefined;
  let closed = false;
  const reject = (reason: WorldRejected["reason"], detail?: string) =>
    new WorldRejected({ world, reason, detail });
  const discard = () => {
    if (candidate) operations.discard(candidate);
    candidate = undefined;
  };
  const fail = (error: WorldRejected) => {
    discard();
    failure = error;
    paint(undefined, undefined, error);
    return error;
  };
  const restore = () => {
    if (closed) return;
    closed = true;
    discard();
    paint();
  };
  return {
    preview(edit: DriverEdit) {
      if (closed) return reject("proposal");
      if (read() !== base)
        return fail(reject("stale", "Start a new drag to review the changed World."));
      if (!edit.translate || edit.turn !== undefined || edit.scale !== undefined)
        return fail(reject("operation", "Drag this handle to position it."));
      if (same(last, edit.translate)) return failure;
      last = edit.translate;
      const shift = input.mapDelta?.(last) ?? last;
      const desired = { x: origin.x + shift.x, y: origin.y + shift.y };
      if (same(desired, origin)) {
        discard();
        guide = landing = failure = undefined;
        paint();
        return;
      }
      guide = chooseSnap(rules, desired, guide?.id);
      const point = guide?.at ?? desired;
      if (candidate && same(landing, point)) return;
      discard();
      landing = point;
      const invocation = operation.begin(input.bind(point), base);
      if (invocation instanceof WorldRejected) return fail(invocation);
      const next = operations.stage(invocation);
      if (next instanceof WorldRejected) return fail(next);
      candidate = next;
      failure = undefined;
      paint(next.preview, guide);
    },
    release(edit: DriverEdit) {
      if (closed) return reject("proposal");
      closed = true;
      if (read() !== base)
        return fail(reject("stale", "Start a new drag to review the changed World."));
      if (!last && edit.translate?.x === 0 && edit.translate?.y === 0) return;
      if (!same(last, edit.translate))
        return fail(reject("stale", "Release after the new preview is visible."));
      if (failure) return failure;
      if (!candidate) return;
      const result = operations.commit(candidate);
      candidate = undefined;
      if (result instanceof WorldRejected) return fail(result);
      paint();
    },
    restore,
  };
}
