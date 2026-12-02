export type Point = Readonly<{ x: number; y: number }>;
export type Affine = Readonly<{
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}>;
export type LocalTransform = Readonly<{
  x: number;
  y: number;
  rotation: number;
  scale: Point;
  skew: Point;
  pivot: Point;
  origin: Point;
}>;
export const zero: Point = Object.freeze({ x: 0, y: 0 });
export const identityAffine: Affine = Object.freeze({ a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 });

export function localAffine(
  local: LocalTransform,
  staged?: Readonly<{ x: number; y: number; angle: number; sx: number; sy: number }>,
): Affine {
  const { pivot, origin, skew } = local;
  const rotation = staged?.angle ?? local.rotation;
  const sx = staged?.sx ?? local.scale.x;
  const sy = staged?.sy ?? local.scale.y;
  const a = Math.cos(rotation + skew.y) * sx;
  const b = Math.sin(rotation + skew.y) * sx;
  const c = -Math.sin(rotation - skew.x) * sy;
  const d = Math.cos(rotation - skew.x) * sy;
  const ox = -origin.x;
  const oy = -origin.y;
  return {
    a,
    b,
    c,
    d,
    tx: (staged?.x ?? local.x) - (pivot.x * a + pivot.y * c) + (ox * a + oy * c) - ox,
    ty: (staged?.y ?? local.y) - (pivot.x * b + pivot.y * d) + (ox * b + oy * d) - oy,
  };
}

export function appendAffine(left: Affine, right: Affine): Affine {
  return {
    a: right.a * left.a + right.b * left.c,
    b: right.a * left.b + right.b * left.d,
    c: right.c * left.a + right.d * left.c,
    d: right.c * left.b + right.d * left.d,
    tx: right.tx * left.a + right.ty * left.c + left.tx,
    ty: right.tx * left.b + right.ty * left.d + left.ty,
  };
}

export function applyAffine(matrix: Affine, point: Point): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.tx,
    y: matrix.b * point.x + matrix.d * point.y + matrix.ty,
  };
}

export function invertAffine(matrix: Affine): Affine | undefined {
  const { a, b, c, d, tx, ty } = matrix;
  const norm = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
  if (!(norm > 0) || !Number.isFinite(norm)) return;
  if (Math.abs((a / norm) * (d / norm) - (b / norm) * (c / norm)) <= 1e-12) return;
  const inv = 1 / (a * d - b * c);
  const inverse = {
    a: d * inv,
    b: -b * inv,
    c: -c * inv,
    d: a * inv,
    tx: (c * ty - d * tx) * inv,
    ty: (b * tx - a * ty) * inv,
  };
  return Object.values(inverse).every(Number.isFinite) ? inverse : undefined;
}

export function transformAt(x: number, y: number): LocalTransform {
  return { x, y, rotation: 0, scale: { x: 1, y: 1 }, skew: zero, pivot: zero, origin: zero };
}

/** Represent an affine transform without losing shear or reflection. */
export function decomposeAffine(matrix: Affine): LocalTransform | undefined {
  if (!invertAffine(matrix)) return;
  const rotation = Math.atan2(matrix.b, matrix.a);
  const local = {
    ...transformAt(matrix.tx, matrix.ty),
    rotation,
    scale: { x: Math.hypot(matrix.a, matrix.b), y: Math.hypot(matrix.c, matrix.d) },
    skew: { x: rotation - Math.atan2(-matrix.c, matrix.d), y: 0 },
  };
  const check = localAffine(local);
  if (
    (["a", "b", "c", "d", "tx", "ty"] as const).every(
      (key) => Math.abs(check[key] - matrix[key]) <= 1e-9,
    )
  )
    return local;
}
