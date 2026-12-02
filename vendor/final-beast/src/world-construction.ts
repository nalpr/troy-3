import {
  anchorsOf,
  AttachmentRejected,
  Constraints,
  localFrame,
  within,
  type AnchorOf,
  type ArrangementOf,
  type AxisOf,
  type DerivedPose,
  type DriverEdit,
  type EdgeOf,
} from "./constraints";
import { makePath, PathRejected } from "./path-geometry";
import {
  compilePathRun,
  runKey,
  sameDefinition,
  sameShape,
  sameTopology,
  type PathRunDefinition,
  type PathRunInstance,
} from "./path-run";
import {
  appendAffine,
  applyAffine,
  decomposeAffine,
  invertAffine,
  localAffine,
  transformAt,
  type Affine,
  type LocalTransform,
  type Point,
} from "./spatial-affine";
import {
  decodeWorld,
  WorldRejected,
  type WorldDocument,
  type WorldEntrance,
  type WorldNode,
  type WorldPath,
} from "./world-document";

export type ConstructionEdit =
  | Readonly<{ kind: "place"; node: WorldNode }>
  | Readonly<{ kind: "move"; id: string; edit: DriverEdit }>
  | Readonly<{ kind: "group"; id: string; parent: string | null; members: readonly string[] }>
  | Readonly<{ kind: "reparent"; id: string; parent: string | null }>
  | Readonly<{ kind: "separate"; id: string }>
  | Readonly<{ kind: "attach"; a: AnchorOf<string>; b: AnchorOf<string> }>
  | Readonly<{ kind: "arrange"; spec: ArrangementOf<string> }>
  | Readonly<{ kind: "path"; path: WorldPath }>
  | Readonly<{ kind: "line-end"; frame: string; end: Point }>
  | Readonly<{ kind: "path-run"; definition: PathRunDefinition; instance: PathRunInstance }>
  | Readonly<{ kind: "area-policy"; policy: WorldDocument["areaPolicy"] }>
  | Readonly<{ kind: "entrance"; entrance: WorldEntrance }>;

export type Construction = Readonly<{
  document: WorldDocument;
  poses: readonly Readonly<{ id: string; matrix: Affine }>[];
}>;

type FootprintNode = {
  readonly parent: string | null;
  readonly local: Affine;
  readonly world: Affine;
};

const sameAffine = (a: Affine, b: Affine) =>
  a.a === b.a && a.b === b.b && a.c === b.c && a.d === b.d && a.tx === b.tx && a.ty === b.ty;

type DraftNode = { -readonly [K in keyof LocalTransform]: LocalTransform[K] } & {
  readonly id: string;
  readonly kind: string;
  parent: DraftNode | null;
  readonly uid: number;
  readonly destroyed: false;
};

/** Disposable planning graph. Neither callers nor renderers receive these mutable nodes. */
class Draft {
  private readonly root: DraftNode;
  private readonly constraints: Constraints<DraftNode>;
  private readonly nodes = new Map<string, DraftNode>();
  private readonly derived = new Set<DraftNode>();
  private readonly paths = new Map<string, WorldPath>();
  private readonly definitions = new Map<string, PathRunDefinition>();
  private readonly instances = new Map<string, PathRunInstance>();
  private readonly entrances = new Map<string, WorldEntrance>();
  private nextUid = 0;
  private policy: WorldDocument["areaPolicy"];

  constructor(
    private readonly source: WorldDocument,
    verifyRuns: boolean,
  ) {
    this.root = this.make("", "root", transformAt(0, 0), null);
    this.policy = source.areaPolicy;
    this.constraints = new Constraints(
      this.root,
      (node, next) => {
        node.x = next.x;
        node.y = next.y;
        node.rotation = next.angle;
        node.scale = { x: next.sx, y: next.sy };
      },
      (node) => this.derived.has(node),
    );
    const ids = new Set<string>();
    for (const node of source.nodes) {
      if (ids.has(node.id)) this.reject("identity", node.id);
      ids.add(node.id);
      this.nodes.set(node.id, this.make(node.id, node.kind, node.pose, null));
    }
    for (const node of source.nodes) this.get(node.id).parent = this.parent(node.parent);
    const reached = new Set([this.root]);
    for (const node of this.nodes.values()) {
      const path = new Set<DraftNode>();
      for (let next: DraftNode | null = node; next && !reached.has(next); next = next.parent) {
        if (path.has(next)) this.reject("hierarchy", node.id);
        path.add(next);
      }
      for (const member of path) reached.add(member);
    }
    const matrices = new Map<DraftNode, Affine>();
    for (const node of this.nodes.values()) this.checkPose(node, matrices);
    for (const path of source.paths) {
      if (this.paths.has(path.frame)) this.reject("identity", path.frame);
      this.path(path);
    }
    this.constraints.restoreEdges(
      source.edges.map((edge) => this.resolveEdge(edge, this.anchor, this.axis)),
    );
    this.check(this.constraints.checkRecorded());
    const topologies = new Map<string, WorldPath["spec"]>();
    for (const definition of source.pathRuns?.definitions ?? []) {
      const key = runKey(definition.id, definition.version);
      if (verifyRuns) {
        const existing = topologies.get(definition.id);
        if (
          this.definitions.has(key) ||
          compilePathRun(definition) instanceof PathRejected ||
          (existing && !sameTopology(existing, definition.shape))
        )
          this.reject("path-run", key);
        topologies.set(definition.id, definition.shape);
      }
      this.definitions.set(key, definition);
    }
    const occupied = new Set<string>();
    for (const instance of source.pathRuns?.instances ?? []) {
      if (verifyRuns) {
        if (occupied.has(instance.frame) || this.instances.has(instance.id))
          this.reject("path-run", instance.id);
        occupied.add(instance.frame);
        const definition = this.definitions.get(runKey(instance.definition, instance.resolved));
        const path = this.paths.get(instance.frame);
        const compiled = definition && compilePathRun(definition, instance.extent);
        if (
          !path ||
          !compiled ||
          compiled instanceof PathRejected ||
          !sameShape(compiled, path.spec)
        )
          this.reject("path-run", instance.id);
      }
      this.instances.set(instance.id, instance);
    }
    const areas = new Set<string>();
    for (const { id, shape, intensity } of source.areas) {
      if (
        areas.has(id) ||
        intensity < 0 ||
        intensity > 1 ||
        (shape.kind === "ellipse"
          ? shape.rx <= 0 || shape.ry <= 0
          : shape.width < 0 || shape.height < 0)
      )
        this.reject("area", id);
      areas.add(id);
    }
    for (const entrance of source.entrances) this.entrance(entrance);
  }

  private reject(reason: WorldRejected["reason"], detail?: string): never {
    throw new WorldRejected({ world: this.source.id, reason, detail });
  }

  private make(
    id: string,
    kind: string,
    pose: LocalTransform,
    parent: DraftNode | null,
  ): DraftNode {
    return { ...pose, id, kind, parent, uid: this.nextUid++, destroyed: false };
  }

  private get(id: string) {
    return this.nodes.get(id) ?? this.reject("identity", id);
  }

  private parent(id: string | null) {
    const node = id === null ? this.root : this.get(id);
    if (this.derived.has(node)) this.reject("hierarchy", node.id);
    return node;
  }

  private checkPose(node: DraftNode, matrices?: Map<DraftNode, Affine>) {
    const matrix = this.constraints.matrix(node, undefined, matrices);
    if (!invertAffine(matrix)) this.reject("transform", node.id);
    return matrix;
  }

  private check(value: unknown) {
    if (value instanceof AttachmentRejected) this.reject("relationship", value.reason);
    if (value instanceof PathRejected) this.reject("path", value.reason);
  }

  private readonly anchor = (anchor: AnchorOf<string>): AnchorOf<DraftNode> => ({
    ...anchor,
    node: this.get(anchor.node),
    scope: this.get(anchor.scope),
  });
  private readonly axis = (axis: AxisOf<string>): AxisOf<DraftNode> =>
    axis.kind === "local" ? { ...axis, frame: this.get(axis.frame) } : axis;

  private resolveEdge<A, B>(
    edge: EdgeOf<A>,
    anchor: (a: AnchorOf<A>) => AnchorOf<B>,
    axis: (a: AxisOf<A>) => AxisOf<B>,
  ): EdgeOf<B> {
    if (edge.kind === "attachment")
      return { kind: edge.kind, a: anchor(edge.a), b: anchor(edge.b) };
    if (edge.kind === "alignment")
      return { kind: edge.kind, a: anchor(edge.a), b: anchor(edge.b), axis: axis(edge.axis) };
    return { ...edge, anchors: edge.anchors.map(anchor), axis: axis(edge.axis) };
  }

  private place(node: WorldNode) {
    if (!node.id || this.nodes.has(node.id)) this.reject("identity", node.id);
    const placed = this.make(node.id, node.kind, node.pose, this.parent(node.parent));
    this.checkPose(placed);
    this.nodes.set(node.id, placed);
    return placed;
  }

  private reparent(id: string, parent: DraftNode) {
    const node = this.get(id);
    if (node.parent === parent) return;
    if (within(parent, node) || this.derived.has(node)) this.reject("hierarchy", id);
    const inverse = invertAffine(this.constraints.matrix(parent));
    const pose = inverse && decomposeAffine(appendAffine(inverse, this.constraints.matrix(node)));
    if (!pose) this.reject("transform", id);
    Object.assign(node, pose, { parent });
    this.nodes.delete(id);
    this.nodes.set(id, node);
  }

  private path(path: WorldPath, fromRun = false) {
    const frame = this.parent(path.frame);
    const geometry = makePath(path.spec);
    if (geometry instanceof PathRejected) return this.reject("path", geometry.reason);
    const metric = geometry.in({ kind: "local" });
    if (metric instanceof PathRejected) return this.reject("path", metric.reason);
    const prior = this.paths.get(path.frame);
    if (!fromRun && prior && this.linked(path.frame) && !sameShape(geometry.spec, prior.spec))
      this.reject("path-run", "The linked definition drives the path shape.");
    if (
      prior &&
      (prior.anchors.length !== path.anchors.length ||
        prior.anchors.some(({ id }, i) => path.anchors[i]?.id !== id))
    )
      this.reject("path", "anchor identity");
    const updates = new Map<DraftNode, DerivedPose>();
    for (const { id, at, policy } of path.anchors) {
      const sample = metric.sample(at, policy);
      if (sample instanceof PathRejected) return this.reject("path", sample.reason);
      const rotation = Math.atan2(sample.tangent.y, sample.tangent.x);
      if (prior) updates.set(this.get(id), { position: sample.position, angle: rotation });
      else {
        const node = this.place({
          id,
          kind: "path-anchor",
          parent: frame.id,
          pose: { ...transformAt(sample.position.x, sample.position.y), rotation },
        });
        this.derived.add(node);
      }
    }
    if (prior) {
      const update = this.constraints.beginReflow([frame], [...updates.keys()]);
      if (update instanceof AttachmentRejected) this.check(update);
      else this.check(update.preview(updates));
    }
    this.paths.set(path.frame, { ...path, spec: geometry.spec });
  }

  private linked(frame: string) {
    for (const instance of this.instances.values()) if (instance.frame === frame) return instance;
  }

  private pathRun(definition: PathRunDefinition, instance: PathRunInstance, requestedEnd?: Point) {
    const key = runKey(definition.id, definition.version);
    const reused = this.definitions.get(key);
    const previous = this.instances.get(instance.id);
    const occupying = this.linked(instance.frame);
    const path = this.paths.get(instance.frame);
    if (
      !path ||
      (occupying && occupying !== previous) ||
      instance.definition !== definition.id ||
      instance.resolved !== definition.version ||
      (reused && reused !== definition && !sameDefinition(reused, definition))
    )
      this.reject("path-run", instance.id);
    if (
      previous &&
      (previous.frame !== instance.frame ||
        previous.definition !== instance.definition ||
        previous.link !== instance.link ||
        previous.resolved > instance.resolved ||
        (previous.link === "pinned" && previous.resolved !== instance.resolved))
    )
      this.reject("path-run", instance.id);
    let binding = instance;
    if (previous && previous.resolved !== instance.resolved) {
      for (const peer of this.instances.values()) {
        if (
          peer.id !== instance.id &&
          peer.link === "live" &&
          peer.definition === instance.definition
        )
          this.reject(
            "path-run",
            "Multiple live instances require an explicit publication policy.",
          );
      }
      if (instance.extent !== undefined && instance.extent !== previous.extent)
        this.reject("path-run", "Edit the extent separately from a version advance.");
      if (previous.extent !== undefined && instance.extent === undefined)
        binding = { ...instance, extent: previous.extent };
    }
    if (!sameTopology(path.spec, definition.shape))
      this.reject("path-run", "Path topology changed.");
    if (!reused) {
      for (const prior of this.definitions.values()) {
        if (prior.id === definition.id && !sameTopology(prior.shape, definition.shape))
          this.reject("path-run", "Definition topology changed.");
      }
    }
    const compiled = compilePathRun(reused ?? definition, binding.extent);
    if (compiled instanceof PathRejected) return this.reject("path-run", compiled.reason);
    if (requestedEnd) {
      const end = compiled.segments[0]?.to;
      if (!end || Math.hypot(end.x - requestedEnd.x, end.y - requestedEnd.y) > 1e-7)
        this.reject("path-run", "Endpoint is outside the linked path's axis.");
    }
    // One staged update owns both materialized geometry and the version binding.
    if (!sameShape(path.spec, compiled)) this.path({ ...path, spec: compiled }, true);
    if (!reused) this.definitions.set(key, definition);
    this.instances.set(binding.id, binding);
  }

  private entrance(entrance: WorldEntrance) {
    const node = this.get(entrance.object);
    if (
      this.derived.has(node) ||
      this.entrances.has(entrance.id) ||
      [...this.entrances.values()].some(({ object }) => object === entrance.object) ||
      !(
        entrance.zoom > 0 &&
        entrance.apertureRadius > 0 &&
        entrance.radius >= entrance.apertureRadius
      )
    )
      this.reject("entrance", entrance.id);
    this.entrances.set(entrance.id, entrance);
  }

  edit(change: ConstructionEdit) {
    switch (change.kind) {
      case "place":
        this.place(change.node);
        break;
      case "move":
        this.check(this.constraints.transform(this.get(change.id), change.edit));
        break;
      case "reparent":
        this.reparent(change.id, this.parent(change.parent));
        this.check(this.constraints.checkHierarchy());
        break;
      case "group": {
        const members = change.members.map((id) => this.get(id));
        if (
          !members.length ||
          new Set(members).size !== members.length ||
          members.some((a) => members.some((b) => a !== b && within(a, b)))
        )
          this.reject("hierarchy", change.id);
        const group = this.place({
          id: change.id,
          parent: change.parent,
          kind: "group",
          pose: transformAt(0, 0),
        });
        for (const { id } of members) this.reparent(id, group);
        this.check(this.constraints.checkHierarchy());
        break;
      }
      case "separate": {
        const group = this.get(change.id);
        if (
          group.kind !== "group" ||
          this.paths.has(group.id) ||
          [...this.entrances.values()].some(({ object }) => object === group.id) ||
          this.constraints
            .describe()
            .some(
              (edge) =>
                localFrame(edge) === group ||
                anchorsOf(edge).some(({ scope, node }) => scope === group || node === group),
            )
        )
          this.reject("hierarchy", change.id);
        for (const member of [...this.nodes.values()].filter(({ parent }) => parent === group))
          this.reparent(member.id, group.parent!);
        this.nodes.delete(group.id);
        this.check(this.constraints.checkHierarchy());
        break;
      }
      case "attach":
        this.check(this.constraints.attach(this.anchor(change.a), this.anchor(change.b)));
        break;
      case "arrange": {
        const { distribution, alignments, references, persist } = change.spec;
        this.check(
          this.constraints.arrange({
            distribution: {
              ...distribution,
              anchors: distribution.anchors.map(this.anchor),
              axis: this.axis(distribution.axis),
            },
            alignments: alignments.map(({ a, b, axis }) => ({
              a: this.anchor(a),
              b: this.anchor(b),
              axis: this.axis(axis),
            })),
            references: references.map(this.anchor),
            persist,
          }),
        );
        break;
      }
      case "path":
        this.path(change.path);
        break;
      case "line-end": {
        const path = this.paths.get(change.frame);
        if (
          !path ||
          path.spec.closed ||
          path.spec.segments.length !== 1 ||
          path.spec.segments[0]?.kind !== "line"
        )
          this.reject("path", change.frame);
        const run = this.linked(change.frame);
        if (run) {
          const definition = this.definitions.get(runKey(run.definition, run.resolved))!;
          const { start } = path.spec;
          const extent = Math.hypot(change.end.x - start.x, change.end.y - start.y);
          this.pathRun(definition, { ...run, extent }, change.end);
        } else
          this.path({
            ...path,
            spec: { ...path.spec, segments: [{ kind: "line", to: change.end }] },
          });
        break;
      }
      case "path-run":
        this.pathRun(change.definition, change.instance);
        break;
      case "area-policy":
        this.policy = change.policy;
        break;
      case "entrance":
        this.entrance(change.entrance);
        break;
    }
  }

  footprintNodes() {
    const matrices = new Map<DraftNode, Affine>();
    return new Map(
      Array.from(this.nodes.values(), (node): [string, FootprintNode] => [
        node.id,
        {
          parent: node.parent?.id ?? null,
          local: localAffine(node),
          world: this.checkPose(node, matrices),
        },
      ]),
    );
  }

  trace(edit: ConstructionEdit, before: ReadonlyMap<string, FootprintNode>) {
    const edges = this.constraints.edgeMembership();
    this.edit(edit);
    const after = this.footprintNodes();
    const changed = new Set<string>();
    for (const [id, node] of after) {
      const prior = before.get(id);
      if (
        !prior ||
        prior.parent !== node.parent ||
        !sameAffine(prior.local, node.local) ||
        !sameAffine(prior.world, node.world)
      )
        changed.add(id);
    }
    for (const id of before.keys()) if (!after.has(id)) changed.add(id);
    const next = this.constraints.edgeMembership();
    for (const edge of [...edges, ...next]) {
      if (edges.has(edge) === next.has(edge)) continue;
      for (const { node, scope } of anchorsOf(edge)) {
        changed.add(node.id);
        changed.add(scope.id);
      }
      const frame = localFrame(edge);
      if (frame) changed.add(frame.id);
    }
    return { after, changed: [...changed] };
  }

  finish(): Construction {
    this.check(this.constraints.checkRecorded());
    const matrices = new Map<DraftNode, Affine>();
    const nodes: WorldNode[] = [];
    const poses: Construction["poses"][number][] = [];
    for (const node of this.nodes.values()) {
      poses.push({ id: node.id, matrix: this.checkPose(node, matrices) });
      if (this.derived.has(node)) continue;
      const { id, kind, parent, x, y, rotation, scale, skew, pivot, origin } = node;
      nodes.push({
        id,
        kind,
        parent: parent === this.root ? null : parent!.id,
        pose: { x, y, rotation, scale, skew, pivot, origin },
      });
    }
    const document = decodeWorld({
      ...this.source,
      nodes,
      paths: [...this.paths.values()],
      ...(this.instances.size || this.definitions.size
        ? {
            pathRuns: {
              instances: [...this.instances.values()],
              definitions: [...this.definitions.values()],
            },
          }
        : {}),
      entrances: [...this.entrances.values()],
      edges: this.constraints.describe().map((edge) =>
        this.resolveEdge(
          edge,
          ({ node, scope, point }) => ({ node: node.id, scope: scope.id, point }),
          (axis) => (axis.kind === "local" ? { ...axis, frame: axis.frame.id } : axis),
        ),
      ),
      areaPolicy: this.policy,
    });
    if (document instanceof WorldRejected) return this.reject(document.reason);
    return { document, poses };
  }
}

export const constructionPoint = (construction: Construction, id: string, at: Point) => {
  const pose = construction.poses.find((entry) => entry.id === id);
  return pose && applyAffine(pose.matrix, at);
};

export function stageConstruction(
  document: WorldDocument,
  edits: readonly ConstructionEdit[] = [],
  footprint?: (readonly string[])[],
): Construction | WorldRejected {
  try {
    const draft = new Draft(document, !edits.length);
    if (footprint) {
      let before = draft.footprintNodes();
      for (const change of edits) {
        const step = draft.trace(change, before);
        footprint.push(step.changed);
        before = step.after;
      }
    } else for (const change of edits) draft.edit(change);
    return draft.finish();
  } catch (error) {
    if (error instanceof WorldRejected) return error;
    throw error;
  }
}
