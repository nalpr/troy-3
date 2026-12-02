import { Data, Schema } from "effect";
import { PathAtSchema, PathPolicySchema, PathSpecSchema, PointSchema } from "./path-geometry";
import { PathRunsSchema } from "./path-run";

const Id = Schema.NonEmptyString;
const Position = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  rotation: Schema.Finite,
  scale: PointSchema,
  skew: PointSchema,
  pivot: PointSchema,
  origin: PointSchema,
});
const Axis = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("world"), coordinate: Schema.Literals(["x", "y"]) }),
  Schema.Struct({
    kind: Schema.Literal("local"),
    coordinate: Schema.Literals(["x", "y"]),
    frame: Id,
  }),
]);
const Anchor = Schema.Struct({ node: Id, scope: Id, point: PointSchema });
const Spacing = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("equal") }),
  Schema.Struct({
    kind: Schema.Literal("fixed"),
    gaps: Schema.Union([Schema.Finite, Schema.Array(Schema.Finite)]),
  }),
]);
const Edge = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("attachment"), a: Anchor, b: Anchor }),
  Schema.Struct({ kind: Schema.Literal("alignment"), a: Anchor, b: Anchor, axis: Axis }),
  Schema.Struct({
    kind: Schema.Literal("distribution"),
    anchors: Schema.Array(Anchor),
    axis: Axis,
    spacing: Spacing,
  }),
]);
const Area = Schema.Struct({
  id: Id,
  label: Schema.String,
  intensity: Schema.Finite,
  edge: Schema.Literals(["inclusive", "exclusive"]),
  shape: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("ellipse"),
      x: Schema.Finite,
      y: Schema.Finite,
      rx: Schema.Finite,
      ry: Schema.Finite,
    }),
    Schema.Struct({
      kind: Schema.Literal("rect"),
      x: Schema.Finite,
      y: Schema.Finite,
      width: Schema.Finite,
      height: Schema.Finite,
    }),
  ]),
});

export const WorldDocumentSchema = Schema.Struct({
  version: Schema.Literal(1),
  id: Id,
  // Ordered siblings use the order of this list. The document itself is the root.
  nodes: Schema.Array(
    Schema.Struct({ id: Id, kind: Id, parent: Schema.NullOr(Id), pose: Position }),
  ),
  edges: Schema.Array(Edge),
  paths: Schema.Array(
    Schema.Struct({
      frame: Id,
      spec: PathSpecSchema,
      anchors: Schema.Array(Schema.Struct({ id: Id, at: PathAtSchema, policy: PathPolicySchema })),
    }),
  ),
  pathRuns: Schema.optionalKey(PathRunsSchema),
  areas: Schema.Array(Area),
  areaPolicy: Schema.Literals(["strongest", "capped-sum"]),
  entrances: Schema.Array(
    Schema.Struct({
      id: Id,
      object: Id,
      destination: Id,
      point: PointSchema,
      focus: PointSchema,
      zoom: Schema.Finite,
      radius: Schema.Finite,
      apertureRadius: Schema.Finite,
    }),
  ),
});

export type WorldDocument = typeof WorldDocumentSchema.Type;
export type WorldNode = WorldDocument["nodes"][number];
export type WorldPath = WorldDocument["paths"][number];
export type WorldEntrance = WorldDocument["entrances"][number];

export class WorldRejected extends Data.TaggedError("WorldRejected")<{
  readonly world: string;
  readonly reason:
    | "document"
    | "unknown-world"
    | "identity"
    | "hierarchy"
    | "transform"
    | "relationship"
    | "path"
    | "path-run"
    | "area"
    | "entrance"
    | "stale"
    | "operation"
    | "gesture"
    | "authority"
    | "proposal"
    | "schedule";
  readonly detail?: string;
}> {}

const decode = Schema.decodeUnknownResult(WorldDocumentSchema);

export function decodeWorld(value: unknown): WorldDocument | WorldRejected {
  const result = decode(value, { onExcessProperty: "error" });
  return result._tag === "Success"
    ? result.success
    : new WorldRejected({ world: "", reason: "document" });
}

export function readWorld(text: string): WorldDocument | WorldRejected {
  try {
    return decodeWorld(JSON.parse(text));
  } catch {
    return new WorldRejected({ world: "", reason: "document" });
  }
}

export function emptyWorld(id: string): WorldDocument {
  return {
    version: 1,
    id,
    nodes: [],
    edges: [],
    paths: [],
    areas: [],
    areaPolicy: "strongest",
    entrances: [],
  };
}
