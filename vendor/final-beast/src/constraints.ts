import { Data } from "effect";
import {
  appendAffine,
  applyAffine,
  identityAffine,
  localAffine,
  type Affine,
  type LocalTransform,
  type Point,
} from "./spatial-affine";
import {
  translationEquations,
  type TranslationBasisCache,
  type TranslationRow,
} from "./translation-equations";

export type SpatialNode<N> = LocalTransform &
  Readonly<{ parent: N | null; uid: number; destroyed: boolean }>;
export type AnchorOf<N> = Readonly<{ node: N; point: Point; scope: N }>;

export interface DriverEdit {
  readonly translate?: Point;
  readonly turn?: number;
  readonly scale?: number;
}

/** The named coordinate is equal; the other coordinate is free. */
export type AxisOf<N> = Readonly<
  { coordinate: "x" | "y" } & ({ kind: "world" } | { kind: "local"; frame: N })
>;
export type DistributionSpacing =
  | Readonly<{ kind: "equal" }>
  | Readonly<{ kind: "fixed"; gaps: number | readonly number[] }>;
export type DistributionOf<N> = Readonly<{
  anchors: readonly AnchorOf<N>[];
  axis: AxisOf<N>;
  spacing: DistributionSpacing;
  /** Indexes in the authored order. These points are pinned only during creation. */
  references: readonly number[];
}>;
export type ArrangementOf<N> = Readonly<{
  alignments: readonly Readonly<{ a: AnchorOf<N>; b: AnchorOf<N>; axis: AxisOf<N> }>[];
  distribution: DistributionOf<N>;
  /** Anchors pinned during the one batch solve. */
  references: readonly AnchorOf<N>[];
  persist?: Readonly<{ alignments?: boolean; distribution?: boolean }>;
}>;
export type EdgeOf<N> =
  | Readonly<{ kind: "attachment"; a: AnchorOf<N>; b: AnchorOf<N> }>
  | Readonly<{ kind: "alignment"; a: AnchorOf<N>; b: AnchorOf<N>; axis: AxisOf<N> }>
  | Readonly<{
      kind: "distribution";
      anchors: readonly AnchorOf<N>[];
      axis: AxisOf<N>;
      spacing: DistributionSpacing;
    }>;
type Creation<N> = { readonly edge: EdgeOf<N>; readonly references: readonly AnchorOf<N>[] };
export type SolvePose = Readonly<{ x: number; y: number; angle: number; sx: number; sy: number }>;
export type DerivedPose = Readonly<{ position: Point; angle?: number }>;
export type SpatialPreview<E = AttachmentRejected> = Readonly<{
  preview: (edit: DriverEdit) => E | undefined;
  restore: () => void;
}>;
type Delta = Point;
type Measurement<N> = Readonly<{
  terms: readonly (readonly [anchor: AnchorOf<N>, weight: number])[];
  axis: Delta;
  target: number;
}>;
type Rejection = "scope" | "number" | "conflict" | "distribution";

export class AttachmentRejected extends Data.TaggedError("AttachmentRejected")<{
  readonly reason: Rejection;
}> {}

// World units, independent of projection or surface width.
const tolerance = 1e-7;
const zero: Delta = { x: 0, y: 0 };
const add = (a: Delta, b: Delta): Delta => ({ x: a.x + b.x, y: a.y + b.y });
const subtract = (a: Delta, b: Delta): Delta => ({ x: a.x - b.x, y: a.y - b.y });
const finite = (a: Delta) => Number.isFinite(a.x) && Number.isFinite(a.y);
const equal = (a: Delta, b: Delta) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= tolerance;
const dot = (a: Delta, b: Delta) => a.x * b.x + a.y * b.y;
const noStagedPoses: ReadonlyMap<never, SolvePose> = new Map<never, SolvePose>();
const worldX = { x: 1, y: 0 };
const worldY = { x: 0, y: 1 };
const reject = (reason: Rejection) => new AttachmentRejected({ reason });

export function within<N extends SpatialNode<N>>(node: N, ancestor: N): boolean {
  for (let current: N | null = node; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

const pose = <N>(node: SpatialNode<N>): SolvePose => ({
  x: node.x,
  y: node.y,
  angle: node.rotation,
  sx: node.scale.x,
  sy: node.scale.y,
});

function inverseDelta(matrix: Affine, delta: Delta): Delta | undefined {
  const norm = Math.max(
    Math.abs(matrix.a),
    Math.abs(matrix.b),
    Math.abs(matrix.c),
    Math.abs(matrix.d),
  );
  if (!(norm > 0) || !Number.isFinite(norm)) return;
  const a = matrix.a / norm;
  const b = matrix.b / norm;
  const c = matrix.c / norm;
  const d = matrix.d / norm;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) <= 1e-12) return;
  const value = {
    x: (d * (delta.x / norm) - c * (delta.y / norm)) / determinant,
    y: (a * (delta.y / norm) - b * (delta.x / norm)) / determinant,
  };
  return finite(value) ? value : undefined;
}

function projection<N>(
  axis: AxisOf<N>,
  matrix: (node: N) => Affine,
): { normal: Delta; worldPerUnit: number } | undefined {
  if (axis.kind === "world") {
    return { normal: axis.coordinate === "x" ? worldX : worldY, worldPerUnit: 1 };
  }
  const frame = matrix(axis.frame);
  const scale = Math.max(
    Math.abs(frame.a),
    Math.abs(frame.b),
    Math.abs(frame.c),
    Math.abs(frame.d),
  );
  if (!(scale > 0) || !Number.isFinite(scale)) return;
  const a = frame.a / scale;
  const b = frame.b / scale;
  const c = frame.c / scale;
  const d = frame.d / scale;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) <= 1e-12) return;
  // Unit-length inverse row keeps residuals in World distance. The signed
  // determinant matters for fixed local gaps, even when the frame is reflected.
  const [x, y] = axis.coordinate === "x" ? [d, -c] : [-b, a];
  const length = Math.hypot(x, y);
  const sign = Math.sign(determinant);
  return {
    normal: { x: (sign * x) / length, y: (sign * y) / length },
    worldPerUnit: scale * (Math.abs(determinant) / length),
  };
}

export const anchorsOf = <N>(edge: EdgeOf<N>) =>
  edge.kind === "distribution" ? edge.anchors : [edge.a, edge.b];
export const localFrame = <N>(edge: EdgeOf<N>) =>
  edge.kind !== "attachment" && edge.axis.kind === "local" ? edge.axis.frame : undefined;
const copyAnchor = <N>(anchor: AnchorOf<N>): AnchorOf<N> => ({
  ...anchor,
  point: { ...anchor.point },
});

function measurements<N>(
  edge: EdgeOf<N>,
  matrix: (node: N) => Affine,
): Measurement<N>[] | undefined {
  if (edge.kind === "attachment") {
    const terms = [
      [edge.a, -1],
      [edge.b, 1],
    ] as const;
    return [
      { terms, axis: worldX, target: 0 },
      { terms, axis: worldY, target: 0 },
    ];
  }
  const projected = projection(edge.axis, matrix);
  if (!projected || !finite(projected.normal)) return;
  const axis = projected.normal;
  if (edge.kind === "alignment")
    return [
      {
        terms: [
          [edge.a, -1],
          [edge.b, 1],
        ],
        axis,
        target: 0,
      },
    ];
  const { anchors, spacing } = edge;
  if (spacing.kind === "equal") {
    // No interval variable or sorting: the signed second difference is zero.
    return anchors.slice(2).map((next, i) => ({
      terms: [
        [anchors[i + 1]!, -2],
        [anchors[i]!, 1],
        [next, 1],
      ],
      axis,
      target: 0,
    }));
  }
  if (!(projected.worldPerUnit > 0) || !Number.isFinite(projected.worldPerUnit)) return;
  return anchors.slice(1).map((next, i) => ({
    terms: [
      [anchors[i]!, -1],
      [next, 1],
    ],
    axis,
    target:
      (typeof spacing.gaps === "number" ? spacing.gaps : spacing.gaps[i]!) * projected.worldPerUnit,
  }));
}

/** Positional solver over a supplied hierarchy and pose-write target. */
export class Constraints<N extends SpatialNode<N>> {
  private readonly edges: EdgeOf<N>[] = [];

  constructor(
    readonly root: N,
    private readonly applyPose: (node: N, pose: SolvePose) => void,
    private readonly isDerived: (node: N) => boolean = () => false,
  ) {}

  get count() {
    return this.edges.length;
  }

  snapshotEdges(): readonly EdgeOf<N>[] {
    return this.edges.map((edge) => this.cloneEdge(edge));
  }

  restoreEdges(edges: readonly EdgeOf<N>[]): void {
    this.edges.splice(0, this.edges.length, ...edges.map((edge) => this.cloneEdge(edge)));
  }

  private cloneEdge(edge: EdgeOf<N>): EdgeOf<N> {
    if (edge.kind === "attachment") {
      return { kind: "attachment", a: copyAnchor(edge.a), b: copyAnchor(edge.b) };
    }
    if (edge.kind === "alignment") {
      return {
        kind: "alignment",
        a: copyAnchor(edge.a),
        b: copyAnchor(edge.b),
        axis: { ...edge.axis },
      };
    }
    return {
      kind: "distribution",
      anchors: edge.anchors.map(copyAnchor),
      axis: { ...edge.axis },
      spacing:
        edge.spacing.kind === "equal"
          ? { kind: "equal" }
          : typeof edge.spacing.gaps === "number"
            ? { kind: "fixed", gaps: edge.spacing.gaps }
            : { kind: "fixed", gaps: [...edge.spacing.gaps] },
    };
  }

  describe(): readonly EdgeOf<N>[] {
    return this.snapshotEdges();
  }

  /** For transaction-local inspection of additions and removals without cloning edges. */
  edgeMembership(): ReadonlySet<EdgeOf<N>> {
    return new Set(this.edges);
  }

  /** Validate recorded relationships without moving their recorded poses. */
  checkRecorded(): AttachmentRejected | undefined {
    const hierarchy = this.checkHierarchy();
    if (hierarchy) return hierarchy;
    const matrices = new Map<N, Affine>();
    const matrix = (node: N) => this.matrix(node, noStagedPoses, matrices);
    for (const edge of this.edges) {
      if (edge.kind === "distribution") {
        const { anchors, spacing } = edge;
        if (
          anchors.length < (spacing.kind === "equal" ? 3 : 2) ||
          (spacing.kind === "fixed" &&
            typeof spacing.gaps !== "number" &&
            spacing.gaps.length !== anchors.length - 1)
        )
          return reject("distribution");
      }
      const rows = measurements(edge, matrix);
      if (!rows) return reject("number");
      for (const { terms, axis, target } of rows) {
        const point = (a: AnchorOf<N>) => applyAffine(matrix(a.node), a.point);
        const origin = point(terms[0]![0]);
        const actual = terms.reduce(
          (sum, [a, weight]) => sum + weight * dot(axis, subtract(point(a), origin)),
          0,
        );
        if (!(Math.abs(actual - target) <= tolerance)) return reject("conflict");
      }
    }
  }

  point(anchor: AnchorOf<N>): Point {
    return applyAffine(this.matrix(anchor.node), anchor.point);
  }

  matrix(
    node: N,
    staged: ReadonlyMap<N, SolvePose> = noStagedPoses,
    matrices = new Map<N, Affine>(),
  ): Affine {
    if (node === this.root) return identityAffine;
    const known = matrices.get(node);
    if (known) return known;
    if (!node.parent) throw new Error("Attachment scope escaped the World");
    const matrix = appendAffine(
      this.matrix(node.parent, staged, matrices),
      localAffine(node, staged.get(node)),
    );
    matrices.set(node, matrix);
    return matrix;
  }

  attach(moving: AnchorOf<N>, reference: AnchorOf<N>): AttachmentRejected | undefined {
    const a = copyAnchor(moving);
    const b = copyAnchor(reference);
    return this.establish({ kind: "attachment", a, b }, [b], true);
  }

  alignOnce(moving: AnchorOf<N>, reference: AnchorOf<N>, axis: AxisOf<N>) {
    const b = copyAnchor(reference);
    return this.establish(
      { kind: "alignment", a: copyAnchor(moving), b, axis: { ...axis } },
      [b],
      false,
    );
  }

  linkAlignment(moving: AnchorOf<N>, reference: AnchorOf<N>, axis: AxisOf<N>) {
    const b = copyAnchor(reference);
    return this.establish(
      { kind: "alignment", a: copyAnchor(moving), b, axis: { ...axis } },
      [b],
      true,
    );
  }

  distributeOnce(spec: DistributionOf<N>) {
    return this.establishDistribution(spec, false);
  }

  linkDistribution(spec: DistributionOf<N>) {
    return this.establishDistribution(spec, true);
  }

  /**
   * Establish several alignment equations and one distribution relation in a
   * single solve. A conflict writes nothing; only the listed relations persist.
   */
  arrange(spec: ArrangementOf<N>) {
    const { axis, spacing } = spec.distribution;
    const anchors = spec.distribution.anchors.map(copyAnchor);
    if (anchors.length < (spacing.kind === "equal" ? 3 : 2)) return reject("distribution");
    if (!spec.references.length) return reject("distribution");
    let copiedSpacing: DistributionSpacing = { kind: "equal" };
    if (spacing.kind === "fixed") {
      const gaps = typeof spacing.gaps === "number" ? spacing.gaps : [...spacing.gaps];
      if (typeof gaps !== "number" && gaps.length !== anchors.length - 1)
        return reject("distribution");
      if (!(typeof gaps === "number" ? Number.isFinite(gaps) : gaps.every(Number.isFinite))) {
        return reject("number");
      }
      copiedSpacing = { kind: "fixed", gaps };
    }
    const distribution: EdgeOf<N> = {
      kind: "distribution",
      anchors,
      axis: { ...axis },
      spacing: copiedSpacing,
    };
    const alignments: EdgeOf<N>[] = spec.alignments.map(({ a, b, axis }) => ({
      kind: "alignment",
      a: copyAnchor(a),
      b: copyAnchor(b),
      axis: { ...axis },
    }));
    const edges = [distribution, ...alignments];
    if (edges.some((edge) => !this.validEdge(edge))) return reject("scope");
    if (edges.flatMap(anchorsOf).some(({ point }) => !finite(point))) return reject("number");
    const affected = this.affected(
      edges.flatMap(anchorsOf).map(({ scope }) => scope),
      [...this.edges, ...edges],
    );
    const references = spec.references.map(copyAnchor);
    const staged = this.plan(affected, new Map(), undefined, { edge: distribution, references });
    if (staged instanceof AttachmentRejected) return staged;
    this.commit(staged);
    if (spec.persist?.distribution !== false) this.edges.push(distribution);
    if (spec.persist?.alignments) this.edges.push(...alignments);
  }

  private establishDistribution(spec: DistributionOf<N>, persistent: boolean) {
    const { axis, spacing } = spec;
    const anchors = spec.anchors.map(copyAnchor);
    // Two anchors have no equal-interval equation; fixed spacing works for a pair.
    if (anchors.length < (spacing.kind === "equal" ? 3 : 2) || !spec.references.length) {
      return reject("distribution");
    }
    const references: AnchorOf<N>[] = [];
    for (const index of new Set(spec.references)) {
      const anchor = anchors[index];
      if (!Number.isInteger(index) || !anchor) return reject("distribution");
      references.push(anchor);
    }
    let copiedSpacing: DistributionSpacing = { kind: "equal" };
    if (spacing.kind === "fixed") {
      const gaps = typeof spacing.gaps === "number" ? spacing.gaps : [...spacing.gaps];
      if (typeof gaps !== "number" && gaps.length !== anchors.length - 1)
        return reject("distribution");
      if (!(typeof gaps === "number" ? Number.isFinite(gaps) : gaps.every(Number.isFinite))) {
        return reject("number");
      }
      copiedSpacing = { kind: "fixed", gaps };
    }
    return this.establish(
      { kind: "distribution", anchors, axis: { ...axis }, spacing: copiedSpacing },
      references,
      persistent,
    );
  }

  private establish(
    edge: EdgeOf<N>,
    references: readonly AnchorOf<N>[],
    persistent: boolean,
  ): AttachmentRejected | undefined {
    if (!this.validEdge(edge)) return reject("scope");
    const anchors = anchorsOf(edge);
    if (anchors.some(({ point }) => !finite(point))) return reject("number");
    const affected = this.affected(
      anchors.map(({ scope }) => scope),
      [...this.edges, edge],
    );
    const staged = this.plan(affected, new Map(), undefined, { edge, references });
    if (staged instanceof AttachmentRejected) return staged;
    this.commit(staged);
    if (persistent) this.edges.push(edge);
  }

  transform(scope: N, edit: DriverEdit): AttachmentRejected | undefined {
    if (!this.validScope(scope)) return reject("scope");
    const staged = this.plan(this.affected([scope], this.edges), new Map(), { scope, edit });
    if (staged instanceof AttachmentRejected) return staged;
    this.commit(staged);
  }

  begin(scope: N) {
    if (!this.validScope(scope)) return reject("scope");
    const affected = this.affected([scope], this.edges);
    const base = new Map(affected.scopes.map((node) => [node, pose(node)]));
    const cache: TranslationBasisCache = {};
    return {
      preview: (edit: DriverEdit): AttachmentRejected | undefined => {
        const staged = this.plan(affected, base, { scope, edit }, undefined, cache);
        if (staged instanceof AttachmentRejected) return staged;
        this.commit(staged);
      },
      restore: () => this.commit(base),
    };
  }

  /** Derived children have authored poses, never independent solver degrees of freedom. */
  beginReflow(frames: readonly N[], nodes: readonly N[]) {
    if (frames.some((frame) => !this.validScope(frame))) return reject("scope");
    const affected = this.affected(frames, this.edges);
    if (nodes.some((node) => affected.scopes.includes(node))) return reject("scope");
    const base = new Map(affected.scopes.map((node) => [node, pose(node)]));
    const derived = new Map(nodes.map((node) => [node, pose(node)]));
    const cache: TranslationBasisCache = {};
    return {
      preview: (overrides: ReadonlyMap<N, DerivedPose>) => {
        const staged = this.plan(affected, base, undefined, undefined, cache, {
          frames,
          overrides,
        });
        if (staged instanceof AttachmentRejected) return staged;
        this.commit(staged);
      },
      restore: () => {
        this.commit(base);
        this.commit(derived);
      },
    };
  }

  /**
   * Preflight a proposed hierarchy without moving native nodes. `parentOf`
   * overrides a node's parent; `removed` names containers that will no longer
   * exist. A link whose anchor escapes its scope is invalid, not rebindable.
   */
  checkHierarchy(
    parentOf?: (node: N) => N | null | undefined,
    removed: ReadonlySet<N> = new Set(),
  ): AttachmentRejected | undefined {
    const parent = (node: N) => {
      const proposed = parentOf?.(node);
      return proposed === undefined ? node.parent : proposed;
    };
    const inside = (node: N, ancestor: N) => {
      for (let current: N | null = node; current; current = parent(current)) {
        if (removed.has(current)) return false;
        if (current === ancestor) return true;
      }
      return false;
    };
    const scope = (node: N) =>
      node !== this.root &&
      !node.destroyed &&
      !removed.has(node) &&
      !this.isDerived(node) &&
      inside(node, this.root);
    for (const edge of this.edges) {
      const frame = localFrame(edge);
      if (frame && (frame.destroyed || removed.has(frame) || !inside(frame, this.root))) {
        return reject("scope");
      }
      for (const anchor of anchorsOf(edge)) {
        if (
          anchor.node.destroyed ||
          removed.has(anchor.node) ||
          !scope(anchor.scope) ||
          !inside(anchor.node, anchor.scope)
        ) {
          return reject("scope");
        }
      }
    }
  }

  forget(subtree: N) {
    for (let index = this.edges.length - 1; index >= 0; index--) {
      const edge = this.edges[index];
      if (!edge) continue;
      const frame = localFrame(edge);
      if (
        anchorsOf(edge).some(
          ({ node, scope }) => within(node, subtree) || within(scope, subtree),
        ) ||
        (frame && within(frame, subtree))
      ) {
        this.edges.splice(index, 1);
      }
    }
  }

  private validScope(scope: N) {
    return (
      scope !== this.root && !scope.destroyed && !this.isDerived(scope) && within(scope, this.root)
    );
  }

  private valid(anchor: AnchorOf<N>) {
    return (
      !anchor.node.destroyed && this.validScope(anchor.scope) && within(anchor.node, anchor.scope)
    );
  }

  private validEdge(edge: EdgeOf<N>) {
    const frame = localFrame(edge);
    return (
      anchorsOf(edge).every((anchor) => this.valid(anchor)) &&
      (!frame || (!frame.destroyed && within(frame, this.root)))
    );
  }

  private affected(seeds: readonly N[], edges: readonly EdgeOf<N>[]) {
    const scopes = new Set(seeds);
    const active = new Set<EdgeOf<N>>();
    for (const scope of scopes) {
      for (const edge of edges) {
        if (active.has(edge)) continue;
        const anchors = anchorsOf(edge);
        const frame = localFrame(edge);
        if (anchors.some(({ node }) => within(node, scope)) || (frame && within(frame, scope))) {
          active.add(edge);
          for (const anchor of anchors) scopes.add(anchor.scope);
        }
      }
    }
    const depth = (node: N): number => {
      let level = 0;
      for (let next = node.parent; next && next !== this.root; next = next.parent) level++;
      return level;
    };
    return {
      scopes: [...scopes].sort((a, b) => depth(a) - depth(b) || a.uid - b.uid),
      edges: [...active],
    };
  }

  private plan(
    affected: ReturnType<Constraints<N>["affected"]>,
    base: ReadonlyMap<N, SolvePose>,
    driver?: { readonly scope: N; readonly edit: DriverEdit },
    creation?: Creation<N>,
    cache?: TranslationBasisCache,
    reflow?: {
      readonly frames: readonly N[];
      readonly overrides: ReadonlyMap<N, DerivedPose>;
    },
  ): Map<N, SolvePose> | AttachmentRejected {
    type Variable = N | null;
    const { root } = this;
    if (affected.edges.some((edge) => !this.validEdge(edge))) return reject("scope");
    const eligible = new Set(affected.scopes);
    const staged = new Map(affected.scopes.map((node) => [node, base.get(node) ?? pose(node)]));
    for (const [node, override] of reflow?.overrides ?? []) {
      const current = pose(node);
      staged.set(node, {
        ...current,
        ...override.position,
        angle: override.angle ?? current.angle,
      });
    }
    const matrices = new Map<N, Affine>();
    const matrix = (node: N) => this.matrix(node, staged, matrices);
    const effective = (node: Variable): Variable => {
      for (let next = node; next && next !== root; next = next.parent) {
        if (eligible.has(next)) return next;
      }
      return null;
    };

    {
      if (driver) {
        const { scope, edit } = driver;
        const current = staged.get(scope)!;
        const factor = edit.scale ?? 1;
        const local = edit.translate ? inverseDelta(matrix(scope.parent!), edit.translate) : zero;
        const angle = current.angle + (edit.turn ?? 0);
        const sx = current.sx * factor;
        const sy = current.sy * factor;
        if (
          !local ||
          !(factor > 0) ||
          ![angle, sx, sy].every(Number.isFinite) ||
          sx === 0 ||
          sy === 0
        ) {
          return reject("number");
        }
        const position = add(current, local);
        if (!finite(position)) return reject("number");
        staged.set(scope, { ...position, angle, sx, sy });
      }

      const scopes = affected.scopes;
      const indices = new Map(scopes.map((scope, i) => [scope, i * 2]));
      const inherited = new Map(scopes.map((scope) => [scope, effective(scope.parent)]));
      const size = scopes.length * 2;
      const row = (
        terms: readonly (readonly [scope: Variable, weight: number])[],
        axis: Delta,
        target: number,
      ): TranslationRow => {
        const values = new Float64Array(size);
        // Each unknown is extra World displacement relative to its parent.
        // Subtract common ancestors so that inherited movement is counted once.
        for (const [scope, weight] of terms) {
          for (let next = scope; next; next = inherited.get(next) ?? null) {
            const i = indices.get(next)!;
            values[i] = values[i]! + weight * axis.x;
            values[i + 1] = values[i + 1]! + weight * axis.y;
          }
        }
        return { values, target };
      };
      const pair = (to: Variable, from: Variable, delta: Delta) => [
        row(
          [
            [to, 1],
            [from, -1],
          ],
          worldX,
          delta.x,
        ),
        row(
          [
            [to, 1],
            [from, -1],
          ],
          worldY,
          delta.y,
        ),
      ];
      const equations: TranslationRow[] = [];
      const pin = (scope: Variable, delta: Delta) => equations.push(...pair(scope, null, delta));
      const point = (anchor: AnchorOf<N>): Point => applyAffine(matrix(anchor.node), anchor.point);
      const measure = ({ terms, axis }: Measurement<N>) => {
        const origin = point(terms[0]![0]);
        return terms.reduce(
          (value, [anchor, weight]) => value + weight * dot(axis, subtract(point(anchor), origin)),
          0,
        );
      };
      if (driver) pin(driver.scope, zero);
      for (const frame of reflow?.frames ?? []) pin(frame, zero);
      if (creation) {
        for (const anchor of creation.references) pin(effective(anchor.node), zero);
        if (creation.edge.kind === "attachment") {
          const { a, b } = creation.edge;
          pin(a.scope, subtract(point(b), point(a)));
        }
      }
      const constraints: Measurement<N>[] = [];
      for (const edge of affected.edges) {
        const specs = measurements(edge, matrix);
        if (!specs) return reject("number");
        for (const spec of specs) {
          constraints.push(spec);
          equations.push(
            row(
              spec.terms.map(([anchor, weight]) => [effective(anchor.node), weight]),
              spec.axis,
              spec.target - measure(spec),
            ),
          );
        }
      }
      if (equations.some(({ target }) => !Number.isFinite(target))) return reject("number");
      const system = translationEquations(size, tolerance);
      if (!system.add(equations, cache)) return reject("conflict");

      // Prefer unchanged child-local positions wherever feasible. For an
      // attachment-only edit retain its stable rule for otherwise free roots.
      const mixed = affected.edges.some(({ kind }) => kind !== "attachment");
      const unchanged = new Set<N>();
      for (const scope of scopes) {
        const ancestor = inherited.get(scope) ?? null;
        if (ancestor && system.add(pair(scope, ancestor, zero))) unchanged.add(scope);
      }
      if (!mixed) {
        for (const scope of scopes) {
          if (!inherited.get(scope) && system.add(pair(scope, null, zero))) unchanged.add(scope);
        }
      }
      const solution = system.minimum();
      const planned = new Map<N, SolvePose>();
      for (const scope of scopes) {
        const current = staged.get(scope)!;
        const index = indices.get(scope)!;
        const correction = unchanged.has(scope)
          ? zero
          : { x: solution[index]!, y: solution[index + 1]! };
        const local =
          correction.x === 0 && correction.y === 0
            ? zero
            : inverseDelta(matrix(scope.parent!), correction);
        if (!local) return reject("number");
        const position = add(current, local);
        if (!finite(position)) return reject("number");
        planned.set(scope, { ...current, ...position });
      }
      for (const node of reflow?.overrides.keys() ?? []) planned.set(node, staged.get(node)!);
      // Recompute with the actual parent-local writes, not only solved potentials.
      const pinned = [...(driver ? [driver.scope] : []), ...(reflow?.frames ?? [])].map(
        (scope) => ({ scope, before: matrix(scope) }),
      );
      const stationary = creation?.references.map((anchor) => ({
        anchor,
        expected: point(anchor),
      }));
      staged.clear();
      for (const [node, value] of planned) staged.set(node, value);
      matrices.clear();
      if (stationary?.some(({ anchor, expected }) => !equal(expected, point(anchor))))
        return reject("number");
      for (const { scope, before } of pinned) {
        const actual = matrix(scope);
        if (!equal({ x: before.tx, y: before.ty }, { x: actual.tx, y: actual.ty })) {
          return reject("number");
        }
      }
      // Post-solve writes only translate nodes, so the staged linear basis of
      // every frame is still the basis used by these measurements.
      if (constraints.some((spec) => !(Math.abs(measure(spec) - spec.target) <= tolerance))) {
        return reject("number");
      }
      return planned;
    }
  }

  private commit(planned: ReadonlyMap<N, SolvePose>) {
    for (const [node, value] of planned) this.applyPose(node, value);
  }
}
