import { Effect, Schema } from "effect";
import type { AnchorOf } from "./constraints";
import { PointSchema } from "./path-geometry";
import { transformAt, zero } from "./spatial-affine";
import type { Construction, ConstructionEdit } from "./world-construction";
import { WorldRejected } from "./world-document";
import { WorldExecution, type PreparedWorlds, type WorldSnapshot } from "./world-execution";

const Id = Schema.NonEmptyString;
const Step = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("row"), members: Schema.Tuple([Id, Id, Id]) }),
  Schema.Struct({ kind: Schema.Literal("group"), group: Id, members: Schema.Array(Id) }),
  Schema.Struct({ kind: Schema.Literal("badge"), badge: Id, parent: Id }),
  Schema.Struct({ kind: Schema.Literal("attach"), marker: Id, target: Id, scope: Id }),
  Schema.Struct({ kind: Schema.Literal("line-end"), frame: Id, end: Id }),
  Schema.Struct({ kind: Schema.Literal("translate"), node: Id, delta: Id }),
]);

export const OperationDefinitionSchema = Schema.Struct({
  id: Id,
  version: Schema.Literal(1),
  steps: Schema.Array(Step),
});
export const OperationCommandSchema = Schema.Struct({
  world: Id,
  targets: Schema.Record(Id, Id),
  points: Schema.Record(Id, PointSchema),
});
const Grant = Schema.Struct({
  world: Id,
  nodes: Schema.Array(Id),
});
export type OperationDefinition = typeof OperationDefinitionSchema.Type;
export type OperationCommand = typeof OperationCommandSchema.Type;
export type OperationGrant = typeof Grant.Type;

type BoundStep = Readonly<{ edit: ConstructionEdit; direct: readonly string[] }>;
export type OperationInvocation = Readonly<{
  definition: string;
  version: number;
  world: string;
  revision: number;
}>;
export type OperationStep = Readonly<{
  kind: ConstructionEdit["kind"];
  direct: readonly string[];
  changed: readonly string[];
  indirect: readonly string[];
}>;
export type OperationCandidate = Readonly<{
  invocation: OperationInvocation;
  preview: Construction;
  steps: readonly OperationStep[];
}>;
export type CompiledOperation = Readonly<{
  begin: (command: unknown, expected?: WorldSnapshot) => OperationInvocation | WorldRejected;
}>;

const options = { onExcessProperty: "error" } as const;
const decodeDefinition = Schema.decodeUnknownResult(OperationDefinitionSchema);
const decodeCommand = Schema.decodeUnknownResult(OperationCommandSchema);
const decodeGrant = Schema.decodeUnknownResult(Grant);
const reject = (world: string, reason: WorldRejected["reason"], detail?: string) =>
  new WorldRejected({ world, reason, detail });

function bind(definition: OperationDefinition, input: OperationCommand) {
  const invalid = (name: string) => reject(input.world, "operation", name);
  const target = (role: string): string => {
    if (!Object.hasOwn(input.targets, role)) throw invalid(role);
    return input.targets[role]!;
  };
  const point = (role: string) => {
    if (!Object.hasOwn(input.points, role)) throw invalid(role);
    return input.points[role]!;
  };
  const anchor = (node: string, scope = node): AnchorOf<string> => ({ node, scope, point: zero });
  const x = { kind: "world", coordinate: "x" } as const;
  const y = { kind: "world", coordinate: "y" } as const;
  try {
    return definition.steps.map((step): BoundStep => {
      switch (step.kind) {
        case "row": {
          const [a, b, c] = step.members.map((role) => anchor(target(role))) as [
            AnchorOf<string>,
            AnchorOf<string>,
            AnchorOf<string>,
          ];
          if (new Set([a.node, b.node, c.node]).size !== 3) throw invalid("distinct row members");
          return {
            direct: [a.node, b.node, c.node],
            edit: {
              kind: "arrange",
              spec: {
                alignments: [
                  { a, b, axis: y },
                  { a: c, b, axis: y },
                ],
                distribution: {
                  anchors: [a, b, c],
                  axis: x,
                  spacing: { kind: "equal" },
                  references: [0, 2],
                },
                references: [b],
              },
            },
          };
        }
        case "group": {
          const id = target(step.group);
          const members = step.members.map(target);
          return { direct: [id, ...members], edit: { kind: "group", id, parent: null, members } };
        }
        case "badge": {
          const id = target(step.badge);
          const parent = target(step.parent);
          return {
            direct: [id, parent],
            edit: { kind: "place", node: { id, kind: "badge", parent, pose: transformAt(0, 0) } },
          };
        }
        case "attach": {
          const a = anchor(target(step.marker));
          const b = anchor(target(step.target), target(step.scope));
          return { direct: [a.node, b.node, b.scope], edit: { kind: "attach", a, b } };
        }
        case "line-end": {
          const frame = target(step.frame);
          return { direct: [frame], edit: { kind: "line-end", frame, end: point(step.end) } };
        }
        case "translate": {
          const id = target(step.node);
          return {
            direct: [id],
            edit: { kind: "move", id, edit: { translate: point(step.delta) } },
          };
        }
      }
    });
  } catch (error) {
    if (error instanceof WorldRejected) return error;
    throw error;
  }
}

/** A scoped mutation interface. Callers choose grants; definitions and commands cannot grant themselves access. */
export class ConstructionOperations {
  readonly #bound = new WeakMap<
    OperationInvocation,
    {
      base: WorldSnapshot;
      bound: readonly BoundStep[];
      allowed: ReadonlySet<string>;
    }
  >();
  readonly #candidates = new WeakMap<OperationCandidate, PreparedWorlds>();

  constructor(private readonly execution: WorldExecution) {}

  compile(definition: unknown, grant: OperationGrant): CompiledOperation | WorldRejected {
    const permitted = decodeGrant(grant, options);
    if (permitted._tag === "Failure") return reject("", "authority", "grant");
    const { world, nodes } = permitted.success;
    const authored = decodeDefinition(definition, options);
    if (authored._tag === "Failure" || !authored.success.steps.length)
      return reject(world, "operation", "definition");
    const allowed = new Set(nodes);
    return Object.freeze({
      begin: (command, expected) => this.bind(authored.success, world, allowed, command, expected),
    });
  }

  begin(definition: unknown, command: unknown, grant: OperationGrant) {
    const compiled = this.compile(definition, grant);
    return compiled instanceof WorldRejected ? compiled : compiled.begin(command);
  }

  private bind(
    definition: OperationDefinition,
    grantedWorld: string,
    allowed: ReadonlySet<string>,
    command: unknown,
    expected?: WorldSnapshot,
  ) {
    const input = decodeCommand(command, options);
    if (input._tag === "Failure") return reject("", "operation", "command");
    const { world } = input.success;
    if (world !== grantedWorld) return reject(world, "authority", "grant World");
    const base = this.execution.read(world);
    if (!base) return reject(world, "unknown-world");
    if (expected && base !== expected) return reject(world, "stale");
    const bound = bind(definition, input.success);
    if (bound instanceof WorldRejected) return bound;
    const invocation = Object.freeze({
      definition: definition.id,
      version: definition.version,
      world,
      revision: base.revision,
    });
    this.#bound.set(invocation, { base, bound, allowed });
    return invocation;
  }

  stage(invocation: OperationInvocation) {
    const { world } = invocation;
    const input = this.#bound.get(invocation);
    if (!input) return reject(world, "proposal");
    if (this.execution.read(world) !== input.base) return reject(world, "stale");
    const { bound, allowed } = input;
    for (const step of bound) {
      const denied = step.direct.find((id) => !allowed.has(id));
      if (denied !== undefined) return reject(world, "authority", denied);
    }
    const steps: OperationStep[] = [];
    const token = this.execution.prepare(
      [{ world, edits: bound.map(({ edit }) => edit) }],
      [],
      true,
    );
    if (token instanceof WorldRejected) return token;
    for (const [index, changed] of token.footprint(world)!.entries()) {
      const denied = changed.find((id) => !allowed.has(id));
      if (denied !== undefined) {
        this.execution.discard(token);
        return reject(world, "authority", denied);
      }
      const { direct, edit } = bound[index]!;
      steps.push(
        Object.freeze({
          kind: edit.kind,
          direct: Object.freeze(direct),
          changed,
          indirect: Object.freeze(changed.filter((id) => !direct.includes(id))),
        }),
      );
    }
    const candidate = Object.freeze({
      invocation,
      steps: Object.freeze(steps),
      preview: token.preview(world)!,
    });
    this.#candidates.set(candidate, token);
    return candidate;
  }

  commit(candidate: OperationCandidate) {
    const token = this.#candidates.get(candidate);
    if (!token) return reject(candidate.invocation.world, "proposal");
    this.#candidates.delete(candidate);
    const result = this.execution.commit(token);
    return result instanceof WorldRejected ? result : result[0]!;
  }

  discard(candidate: OperationCandidate) {
    const token = this.#candidates.get(candidate);
    if (token) this.execution.discard(token);
    this.#candidates.delete(candidate);
  }

  execute(definition: unknown, command: unknown, grant: OperationGrant) {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const invocation = this.begin(definition, command, grant);
        if (invocation instanceof WorldRejected) return yield* invocation;
        const candidate = yield* Effect.acquireRelease(
          Effect.suspend(() => {
            const prepared = this.stage(invocation);
            return prepared instanceof WorldRejected
              ? Effect.fail(prepared)
              : Effect.succeed(prepared);
          }),
          (prepared) => Effect.sync(() => this.discard(prepared)),
        );
        const result = this.commit(candidate);
        return result instanceof WorldRejected ? yield* result : result;
      }),
    );
  }
}
