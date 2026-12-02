import type { Point } from "./spatial-affine";

/** An explicit authored region. `edge` makes the boundary rule visible. */
export type AreaShape =
  | Readonly<{ kind: "ellipse"; x: number; y: number; rx: number; ry: number }>
  | Readonly<{ kind: "rect"; x: number; y: number; width: number; height: number }>;

export type Area = Readonly<{
  id: string;
  label: string;
  shape: AreaShape;
  intensity: number;
  edge: "inclusive" | "exclusive";
}>;

export type AreaPolicy = "strongest" | "capped-sum";

export type AreaReading = Readonly<{
  /** Contribution per authored Area, in Area order. */
  contributions: ReadonlyMap<string, number>;
  strongest: number;
  cappedSum: number;
  total: number;
}>;

const finite = (value: number) => Number.isFinite(value);

export function areaContains(area: Area, point: Point): boolean {
  const { shape } = area;
  if (!finite(point.x) || !finite(point.y)) return false;
  let boundary: number;
  if (shape.kind === "ellipse") {
    if (!(shape.rx > 0) || !(shape.ry > 0)) return false;
    const x = (point.x - shape.x) / shape.rx;
    const y = (point.y - shape.y) / shape.ry;
    boundary = x * x + y * y - 1;
  } else {
    if (!(shape.width >= 0) || !(shape.height >= 0)) return false;
    const dx = Math.abs(point.x - shape.x) - shape.width / 2;
    const dy = Math.abs(point.y - shape.y) - shape.height / 2;
    boundary = Math.max(dx, dy);
  }
  return area.edge === "inclusive" ? boundary <= 1e-9 : boundary < -1e-9;
}

/** Evaluate the declared Areas at one structural anchor. Pure; it moves nothing. */
export function evaluateArea(
  areas: readonly Area[],
  anchor: Point,
  policy: AreaPolicy,
  cap = 1,
): AreaReading {
  const contributions = new Map<string, number>();
  let strongest = 0;
  let sum = 0;
  for (const area of areas) {
    const value = areaContains(area, anchor) ? area.intensity : 0;
    contributions.set(area.id, value);
    strongest = Math.max(strongest, value);
    sum += value;
  }
  const cappedSum = Math.min(Math.max(0, cap), Math.max(0, sum));
  return {
    contributions,
    strongest,
    cappedSum,
    total: policy === "strongest" ? strongest : cappedSum,
  };
}

/** One visible channel derives its value from the same Areas for every member. */
export function evaluateMembers(
  areas: readonly Area[],
  members: readonly Readonly<{ id: string; anchor: Point }>[],
  policy: AreaPolicy,
  cap = 1,
) {
  return new Map(
    members.map(({ id, anchor }) => [id, evaluateArea(areas, anchor, policy, cap)] as const),
  );
}
