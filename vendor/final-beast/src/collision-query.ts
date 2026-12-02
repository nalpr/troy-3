import { Effect, Schema } from "effect";
import {
  allowsCollision,
  colliderInRange,
  CollisionFilterSchema,
  collisionPointInRange,
  CollisionLimits,
  CollisionRejected,
  resolveColliders,
  type CollisionFilter,
  type CompiledColliders,
  type PlacedCollider,
} from "./collision-geometry";
import type { Point } from "./spatial-affine";
import type { Construction } from "./world-construction";

export type CollisionContact = Readonly<{
  a: string;
  b: string;
  kind: "touch" | "penetration";
  separation: number;
  pointA: Point;
  pointB: Point;
  /** World-space outward normal on A, directed toward B when separated. */
  normal: Point;
}>;
export type CollisionSweep = Readonly<{
  a: string;
  b: string;
  kind: "hit" | "initial-overlap";
  fraction: number;
  pointA: Point;
  pointB: Point;
  normal: Point;
}>;
export type CollisionRayHit = Readonly<{
  collider: string;
  kind: "hit" | "initial-overlap";
  fraction: number;
  point: Point;
  normal: Point | null;
}>;

type QueryResult<A> = A | CollisionRejected;
export type CollisionScene = Readonly<{
  colliders: readonly PlacedCollider[];
  contact: (a: string, b: string) => QueryResult<CollisionContact | null>;
  overlaps: (collider: string) => QueryResult<readonly CollisionContact[]>;
  ray: (
    start: Point,
    end: Point,
    filter: CollisionFilter,
  ) => QueryResult<readonly CollisionRayHit[]>;
  sweep: (
    a: string,
    b: string,
    deltaA: Point,
    deltaB?: Point,
  ) => QueryResult<CollisionSweep | null>;
}>;
export type CollisionQueries = Readonly<{
  scene: (definition: CompiledColliders, view: Construction) => QueryResult<CollisionScene>;
}>;

// This is the query-only surface of the host-supplied Rapier 2D module. Its shapes are
// JS values; Rapier's pair methods free the temporary native allocations they use.
type RapierShape = {
  contactShape(
    a: Point,
    ra: number,
    b: RapierShape,
    p: Point,
    rb: number,
    prediction: number,
  ): { distance: number; point1: Point; point2: Point; normal1: Point } | null;
  castShape(
    a: Point,
    ra: number,
    da: Point,
    b: RapierShape,
    p: Point,
    rb: number,
    db: Point,
    targetDistance: number,
    maxToi: number,
    stopAtPenetration: boolean,
  ): { time_of_impact: number; witness1: Point; witness2: Point; normal1: Point } | null;
  projectPoint(
    pos: Point,
    rot: number,
    point: Point,
    solid: boolean,
  ): {
    point: Point;
    isInside: boolean;
  } | null;
  castRayAndGetNormal(
    ray: { origin: Point; dir: Point },
    pos: Point,
    rot: number,
    maxToi: number,
    solid: boolean,
  ): { timeOfImpact: number; normal: Point } | null;
};
export type RapierQueryModule = Readonly<{
  init: () => Promise<void>;
  Ball: new (radius: number) => RapierShape;
  Cuboid: new (halfWidth: number, halfHeight: number) => RapierShape;
  Ray: new (origin: Point, dir: Point) => { origin: Point; dir: Point };
}>;

type ShapePlacement = Readonly<{ collider: PlacedCollider; shape: RapierShape }>;
const zero: Point = Object.freeze({ x: 0, y: 0 });
const tolerance = CollisionLimits.contactTolerance;
const add = (a: Point, b: Point, fraction = 1): Point => ({
  x: a.x + b.x * fraction,
  y: a.y + b.y * fraction,
});
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const point = ({ x, y }: Point): Point => ({ x, y });
const finite = ({ x, y }: Point) => Number.isFinite(x) && Number.isFinite(y);
const validNormal = (normal: Point) => finite(normal) && dot(normal, normal) > 0;
const rotate = ({ x, y }: Point, angle: number): Point => ({
  x: x * Math.cos(angle) - y * Math.sin(angle),
  y: x * Math.sin(angle) + y * Math.cos(angle),
});
const fractionInRange = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
const isFilter = Schema.is(CollisionFilterSchema);

function contact(a: ShapePlacement, b: ShapePlacement): QueryResult<CollisionContact | null> {
  const hit = a.shape.contactShape(
    a.collider.center,
    a.collider.rotation,
    b.shape,
    b.collider.center,
    b.collider.rotation,
    2 * tolerance,
  );
  if (!hit || hit.distance > tolerance) return null;
  if (
    !Number.isFinite(hit.distance) ||
    !finite(hit.point1) ||
    !finite(hit.point2) ||
    !validNormal(hit.normal1)
  )
    return new CollisionRejected({ reason: "backend", detail: "Invalid contact witness." });
  return {
    a: a.collider.id,
    b: b.collider.id,
    kind: hit.distance < -tolerance ? "penetration" : "touch",
    separation: hit.distance,
    pointA: point(hit.point1),
    pointB: point(hit.point2),
    normal: point(hit.normal1),
  };
}

function sweep(
  a: ShapePlacement,
  b: ShapePlacement,
  da: Point,
  db: Point,
): QueryResult<CollisionSweep | null> {
  const before = contact(a, b);
  if (before instanceof CollisionRejected) return before;
  const relative = add(da, db, -1);
  if (before) {
    if (before.kind === "penetration") {
      return { ...before, kind: "initial-overlap", fraction: 0 };
    }
    // For these convex shapes, tangent or separating translation at a supporting plane
    // cannot cross that plane. Do not let a backend zero-TOI hit block departure.
    if (dot(relative, before.normal) <= 0) return null;
    return { ...before, kind: "hit", fraction: 0 };
  }
  if (relative.x === 0 && relative.y === 0) return null;
  const hit = a.shape.castShape(
    a.collider.center,
    a.collider.rotation,
    da,
    b.shape,
    b.collider.center,
    b.collider.rotation,
    db,
    0,
    1,
    true,
  );
  if (!hit) return null;
  const fraction = hit.time_of_impact;
  if (
    !fractionInRange(fraction) ||
    !finite(hit.witness1) ||
    !finite(hit.witness2) ||
    !validNormal(hit.normal1)
  ) {
    return new CollisionRejected({ reason: "backend", detail: "Invalid sweep hit." });
  }
  const worldPoint = (p: Point, delta: Point, { center, rotation }: PlacedCollider) =>
    add(add(center, delta, fraction), rotate(p, rotation));
  return {
    a: a.collider.id,
    b: b.collider.id,
    kind: "hit",
    fraction,
    pointA: worldPoint(hit.witness1, da, a.collider),
    pointB: worldPoint(hit.witness2, db, b.collider),
    normal: rotate(hit.normal1, a.collider.rotation),
  };
}

/** No physics World, native body, solver step, or project-owned WASM loader is created. */
export function openRapierCollisionQueries(
  rapier: RapierQueryModule,
): Effect.Effect<CollisionQueries, CollisionRejected> {
  return Effect.tryPromise({
    try: () => rapier.init(),
    catch: () =>
      new CollisionRejected({ reason: "backend", detail: "Rapier initialization failed." }),
  }).pipe(
    Effect.map(
      () =>
        ({
          scene(definition, view) {
            const colliders = resolveColliders(definition, view);
            if (colliders instanceof CollisionRejected) return colliders;
            const entries = new Map(
              colliders.map((collider): [string, ShapePlacement] => {
                const shape = collider.shape;
                return [
                  collider.id,
                  {
                    collider,
                    shape:
                      shape.kind === "circle"
                        ? new rapier.Ball(shape.radius)
                        : new rapier.Cuboid(shape.halfWidth, shape.halfHeight),
                  },
                ];
              }),
            );
            const missing = (collider: string) =>
              new CollisionRejected({ reason: "identity", collider });
            const eligible = (a: ShapePlacement, b: ShapePlacement) =>
              a !== b && allowsCollision(a.collider, b.collider);
            return {
              colliders,
              contact(aId, bId) {
                const a = entries.get(aId);
                const b = entries.get(bId);
                if (!a) return missing(aId);
                if (!b) return missing(bId);
                return eligible(a, b) ? contact(a, b) : null;
              },
              overlaps(id) {
                const a = entries.get(id);
                if (!a) return missing(id);
                const overlaps: CollisionContact[] = [];
                for (const b of entries.values()) {
                  if (!eligible(a, b)) continue;
                  const hit = contact(a, b);
                  if (hit instanceof CollisionRejected) return hit;
                  if (hit?.kind === "penetration") overlaps.push(hit);
                }
                return overlaps;
              },
              ray(start, end, filter) {
                const direction = add(end, start, -1);
                if (
                  !collisionPointInRange(start) ||
                  !collisionPointInRange(end) ||
                  !isFilter(filter) ||
                  Math.hypot(direction.x, direction.y) < tolerance
                )
                  return new CollisionRejected({
                    reason: "query",
                    detail: "Invalid ray or filter.",
                  });
                const ray = new rapier.Ray(start, direction);
                const hits: CollisionRayHit[] = [];
                for (const { collider, shape } of entries.values()) {
                  if (!allowsCollision(filter, collider)) continue;
                  const { id, center, rotation } = collider;
                  const projection = shape.projectPoint(center, rotation, start, false);
                  if (projection?.isInside) {
                    const offset = add(projection.point, start, -1);
                    // Rapier's boundary projection is undefined at the exact center of a ball.
                    if (!finite(offset) || Math.hypot(offset.x, offset.y) > tolerance) {
                      hits.push({
                        collider: id,
                        kind: "initial-overlap",
                        fraction: 0,
                        point: start,
                        normal: null,
                      });
                      continue;
                    }
                  }
                  const hit = shape.castRayAndGetNormal(ray, center, rotation, 1, true);
                  if (!hit) continue;
                  const fraction = hit.timeOfImpact;
                  if (!fractionInRange(fraction)) {
                    return new CollisionRejected({
                      reason: "backend",
                      collider: id,
                      detail: "Invalid ray fraction.",
                    });
                  }
                  hits.push({
                    collider: id,
                    kind: "hit",
                    fraction,
                    point: add(start, direction, fraction),
                    normal: validNormal(hit.normal) ? point(hit.normal) : null,
                  });
                }
                // Placement is in ID order; stable sort preserves it for equal fractions.
                return hits.sort((a, b) => a.fraction - b.fraction);
              },
              sweep(aId, bId, deltaA, deltaB = zero) {
                const a = entries.get(aId);
                const b = entries.get(bId);
                if (!a) return missing(aId);
                if (!b) return missing(bId);
                if (!eligible(a, b)) return null;
                for (const [entry, delta] of [
                  [a, deltaA],
                  [b, deltaB],
                ] as const) {
                  if (
                    !colliderInRange({
                      ...entry.collider,
                      center: add(entry.collider.center, delta),
                    })
                  ) {
                    return new CollisionRejected({ reason: "range", collider: entry.collider.id });
                  }
                }
                return sweep(a, b, deltaA, deltaB);
              },
            };
          },
        }) satisfies CollisionQueries,
    ),
  );
}
