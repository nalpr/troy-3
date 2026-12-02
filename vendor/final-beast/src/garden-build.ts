import { Data, Effect } from "effect";
import { Circle, Container, Graphics, Matrix, Text, type PointData } from "pixi.js";
import type { AlignmentAxis, Anchor, AttachmentRejected } from "./attachment";
import { evaluateMembers, type Area, type AreaPolicy, type AreaReading } from "./areas";
import {
  movePathControl,
  type Junction,
  type PathControl,
  type LivePath,
  type LivePathAnchor,
} from "./paths";
import { makePath, type PathRejected } from "./path-geometry";
import { PathRejected as PathFailure } from "./path-geometry";
import {
  GARDEN_AREA_CAP,
  GARDEN_AREAS,
  LANTERN_IDS,
  PLANTER_IDS,
  POND_WALK,
  POT_IDS,
  START,
} from "./garden-construction";
export {
  GARDEN_AREA_CAP,
  GARDEN_AREAS,
  LANTERN_IDS,
  PLANTER_IDS,
  POT_IDS,
} from "./garden-construction";
import {
  AuthoredCaptureRejected,
  CompositionRejected,
  SpatialWorld,
  type AuthoredCapture,
  type AuthoredAnchor,
  type AuthoredAxis,
  type AuthoredEdge,
  type AuthoredNode,
  type AuthoredPath,
  type AuthoredPose,
} from "./spatial-world";

const zero = { x: 0, y: 0 };
const worldX = { kind: "world", coordinate: "x" } as const;
const worldY = { kind: "world", coordinate: "y" } as const;

export type GardenDocument = Readonly<{
  schemaVersion: 1;
  worldId: "music-garden";
  nodes: readonly AuthoredNode[];
  edges: readonly AuthoredEdge[];
  paths: readonly AuthoredPath[];
  areas: readonly Area[];
  policy: AreaPolicy;
}>;

export class GardenDocumentRejected extends Data.TaggedError("GardenDocumentRejected")<{
  readonly reason:
    | "json"
    | "version"
    | "world"
    | "identity"
    | "duplicate"
    | "parent"
    | "kind"
    | "transform"
    | "edge"
    | "path"
    | "area"
    | "policy";
}> {}

const KINDS = new Set(["world", "group", "pot", "walk", "lantern", "badge"]);

function applyDocumentPose(node: Container, pose: AuthoredPose): void {
  node.position.set(pose.position.x, pose.position.y);
  node.rotation = pose.rotation;
  node.scale.set(pose.scale.x, pose.scale.y);
  node.skew.set(pose.skew.x, pose.skew.y);
  node.pivot.set(pose.pivot.x, pose.pivot.y);
  node.origin.set(pose.origin.x, pose.origin.y);
}
const finitePoint = (point: unknown) =>
  typeof point === "object" &&
  point !== null &&
  Number.isFinite((point as PointData).x) &&
  Number.isFinite((point as PointData).y);

function validateDocument(value: unknown): GardenDocument | GardenDocumentRejected {
  if (typeof value !== "object" || value === null)
    return new GardenDocumentRejected({ reason: "json" });
  const document = value as GardenDocument;
  if (document.schemaVersion !== 1) return new GardenDocumentRejected({ reason: "version" });
  if (document.worldId !== "music-garden") return new GardenDocumentRejected({ reason: "world" });
  if (
    !Array.isArray(document.nodes) ||
    !Array.isArray(document.edges) ||
    !Array.isArray(document.paths)
  ) {
    return new GardenDocumentRejected({ reason: "identity" });
  }
  const ids = new Set<string>();
  const add = (id: string) => {
    if (ids.has(id)) return false;
    ids.add(id);
    return true;
  };
  const nodeById = new Map<string, AuthoredNode>();
  for (const node of document.nodes) {
    if (!KINDS.has(node.kind)) return new GardenDocumentRejected({ reason: "kind" });
    if (!add(node.id)) return new GardenDocumentRejected({ reason: "duplicate" });
    if (!finitePoint(node.local.position))
      return new GardenDocumentRejected({ reason: "transform" });
    nodeById.set(node.id, node);
  }
  if (!nodeById.has("music-garden")) return new GardenDocumentRejected({ reason: "world" });
  for (const node of document.nodes) {
    if (node.id !== "music-garden" && !node.parent)
      return new GardenDocumentRejected({ reason: "parent" });
    if (node.parent && !nodeById.has(node.parent))
      return new GardenDocumentRejected({ reason: "parent" });
    for (const child of node.children)
      if (!nodeById.has(child)) return new GardenDocumentRejected({ reason: "parent" });
  }
  const childSeen = new Set<string>();
  for (const node of document.nodes) {
    for (const child of node.children) {
      if (childSeen.has(child)) return new GardenDocumentRejected({ reason: "parent" });
      childSeen.add(child);
      if (nodeById.get(child)?.parent !== node.id)
        return new GardenDocumentRejected({ reason: "parent" });
    }
  }
  for (const node of document.nodes) {
    if (node.id !== "music-garden" && !childSeen.has(node.id))
      return new GardenDocumentRejected({ reason: "parent" });
  }
  const pathIds = new Set<string>();
  for (const path of document.paths) {
    if (!nodeById.has(path.frame) || !add(path.frame + ":path"))
      return new GardenDocumentRejected({ reason: "path" });
    if (makePath(path.spec) instanceof PathFailure)
      return new GardenDocumentRejected({ reason: "path" });
    for (const anchor of path.anchors) {
      if (!add(anchor.node)) return new GardenDocumentRejected({ reason: "duplicate" });
      pathIds.add(anchor.node);
    }
    for (const junction of path.junctions) {
      if (!add(junction.node)) return new GardenDocumentRejected({ reason: "duplicate" });
      if (!nodeById.has(junction.frame)) return new GardenDocumentRejected({ reason: "path" });
    }
    for (const endpoint of [path.endpoints.start, path.endpoints.end]) {
      if (endpoint && !pathIds.has(endpoint)) return new GardenDocumentRejected({ reason: "path" });
    }
    for (const anchor of path.anchors) {
      if (!Number.isFinite(anchor.placement.at.value))
        return new GardenDocumentRejected({ reason: "path" });
      if (!["reject", "clamp", "wrap"].includes(anchor.placement.policy))
        return new GardenDocumentRejected({ reason: "path" });
    }
  }
  const resolve = (id: string) => nodeById.has(id) || pathIds.has(id);
  for (const edge of document.edges) {
    const anchors: readonly AuthoredAnchor[] =
      edge.kind === "distribution" ? edge.anchors : [edge.a, edge.b];
    if (
      anchors.some(
        (anchor) =>
          !resolve(anchor.node) || !nodeById.has(anchor.scope) || !finitePoint(anchor.point),
      )
    ) {
      return new GardenDocumentRejected({ reason: "edge" });
    }
    if (edge.kind !== "attachment") {
      if (edge.axis.kind === "local" && !nodeById.has(edge.axis.frame)) {
        return new GardenDocumentRejected({ reason: "edge" });
      }
    }
  }
  if (JSON.stringify(document.areas) !== JSON.stringify(GARDEN_AREAS)) {
    return new GardenDocumentRejected({ reason: "area" });
  }
  if (!["strongest", "capped-sum"].includes(document.policy))
    return new GardenDocumentRejected({ reason: "policy" });
  return document;
}

export function decodeGardenDocument(text: string): GardenDocument | GardenDocumentRejected {
  try {
    return validateDocument(JSON.parse(text));
  } catch {
    return new GardenDocumentRejected({ reason: "json" });
  }
}

export type GardenRejection = "selection" | "state" | "not-grouped" | "missing" | "walk" | "number";

export class GardenRejected extends Data.TaggedError("GardenRejected")<{
  readonly reason: GardenRejection;
}> {}

type GardenError = GardenRejected | CompositionRejected | PathRejected | AttachmentRejected;

export type GardenPotId = (typeof POT_IDS)[number];
export type Pot = {
  readonly id: GardenPotId;
  readonly node: Container;
  readonly sway: Container;
  readonly sunGlow: Graphics;
  readonly mistGlow: Graphics;
  readonly selection: Graphics;
};

type Lantern = {
  readonly id: (typeof LANTERN_IDS)[number];
  readonly node: Container;
  readonly anchor: LivePathAnchor;
};

type Walk = {
  readonly frame: Container;
  readonly stroke: Graphics;
  readonly path: LivePath;
  readonly anchors: readonly LivePathAnchor[];
  readonly controls: readonly Container[];
  readonly lanterns: readonly Lantern[];
};

type Channel = {
  readonly panel: Container;
  readonly bar: Graphics;
  readonly title: Text;
  readonly text: Text;
};

export function createPotVisual(id: GardenPotId): Pot {
  const node = new Container({ label: `pot:${id}`, position: START[id] });
  const sunGlow = new Graphics({ label: "pot-sun-glow" })
    .circle(0, -6, 28)
    .fill({ color: 0xffd166, alpha: 0.2 });
  const mistGlow = new Graphics({ label: "pot-mist-glow" })
    .circle(0, -4, 32)
    .stroke({ color: 0x9adbe6, width: 5, alpha: 0.22 });
  sunGlow.alpha = 0;
  mistGlow.alpha = 0;
  const selection = new Graphics({ label: "pot-selection" })
    .circle(0, -4, 30)
    .stroke({ color: 0xefbc7c, width: 2, alpha: 0.95 });
  selection.alpha = 0;
  const pot = new Graphics()
    .roundRect(-19, -2, 38, 24, 7)
    .fill(0x5b402e)
    .stroke({ color: 0xc78d63, width: 2 })
    .ellipse(0, -3, 20, 8)
    .fill(0x3b2a22)
    .stroke({ color: 0x9b6a4c, width: 1 });
  const sway = new Container({ position: { x: 0, y: -10 } });
  sway.addChild(
    new Graphics().moveTo(0, 0).lineTo(0, -20).stroke({ color: 0x7fc5a4, width: 2.4 }),
    new Graphics().ellipse(-7, -11, 8, 3.4).fill(0x6fae8f),
    new Graphics().ellipse(7, -15, 8, 3.4).fill(0x92dbc6),
  );
  const petals = new Graphics();
  for (let index = 0; index < 5; index++) {
    const angle = (index / 5) * Math.PI * 2;
    petals.circle(Math.cos(angle) * 5, -25 + Math.sin(angle) * 5, 3.8).fill(0xffb3c8);
  }
  petals.circle(0, -25, 3.2).fill(0xffe9a8);
  sway.addChild(petals);
  const grab = new Graphics({ label: "pot-grab", position: { x: 0, y: 18 } })
    .circle(0, 0, 6)
    .fill(0x121819)
    .stroke({ color: 0xefbc7c, width: 2 });
  grab.hitArea = new Circle(0, 0, 14);
  node.addChild(sunGlow, mistGlow, selection, pot, sway, grab);
  return { id, node, sway, sunGlow, mistGlow, selection };
}

export function createBadgeVisual(): Graphics {
  return new Graphics()
    .poly([0, -7, 7, 0, 0, 7, -7, 0])
    .fill(0x92dbc6)
    .stroke({ color: 0xd7fff1, width: 1 });
}

export function createLanternVisual(id: string): Container {
  const node = new Container({ label: `lantern:${id}` });
  const glow = new Graphics().circle(0, -12, 20).fill({ color: 0xffd166, alpha: 0.14 });
  node.addChild(
    glow,
    new Graphics().moveTo(0, 16).lineTo(0, 4).stroke({ color: 0x9db8a6, width: 2 }),
    new Graphics()
      .roundRect(-7, -14, 14, 18, 4)
      .fill(0xffd166)
      .stroke({ color: 0xffe9a8, width: 1.5 })
      .circle(0, -4, 4)
      .fill({ color: 0xfff1c4, alpha: 0.9 }),
  );
  return node;
}

export function makeOuterHandle(): Graphics {
  const handle = new Graphics()
    .circle(0, 0, 10)
    .fill(0x121819)
    .stroke({ color: 0x92dbc6, width: 2 })
    .moveTo(-5, 0)
    .lineTo(5, 0)
    .moveTo(0, -5)
    .lineTo(0, 5)
    .stroke({ color: 0x92dbc6, width: 1 });
  handle.hitArea = { contains: (x: number, y: number) => Math.hypot(x, y) <= 15 };
  return handle;
}

export function makeControlHandle(color: number): Graphics {
  const handle = new Graphics().circle(0, 0, 6).fill(0x121819).stroke({ color, width: 2 });
  handle.hitArea = { contains: (x: number, y: number) => Math.hypot(x, y) <= 13 };
  return handle;
}

export function areaOverlay(areas: readonly Area[] = GARDEN_AREAS): Container {
  const layer = new Container({ label: "Garden areas" });
  for (const area of areas) {
    const shape = area.shape;
    const sun = area.id === "sun";
    const color = sun ? 0xffd166 : 0x9adbe6;
    const graphics = new Graphics();
    if (shape.kind === "ellipse") {
      graphics
        .ellipse(shape.x, shape.y, shape.rx, shape.ry)
        .fill({ color, alpha: 0.055 })
        .stroke({ color, width: 1.5, alpha: 0.55 });
    } else {
      graphics
        .rect(shape.x - shape.width / 2, shape.y - shape.height / 2, shape.width, shape.height)
        .fill({ color, alpha: 0.055 })
        .stroke({ color, width: 1.5, alpha: 0.55 });
    }
    layer.addChild(
      graphics,
      new Text({
        text: area.label,
        position: {
          x: shape.x - 30,
          y: shape.y - (shape.kind === "ellipse" ? shape.ry : shape.height / 2) - 18,
        },
        style: { fontFamily: "monospace", fontSize: 9, fill: color, letterSpacing: 1 },
      }),
    );
  }
  return layer;
}

export function makeChannel(): Channel {
  const panel = new Container({ label: "Area channel", position: { x: -300, y: 60 } });
  const bar = new Graphics();
  const title = new Text({
    text: "AREA CHANNEL",
    style: { fontFamily: "monospace", fontSize: 11, fill: 0xe7e0c2, letterSpacing: 2 },
  });
  const text = new Text({
    text: "",
    position: { x: 0, y: 72 },
    style: { fontFamily: "monospace", fontSize: 9, fill: 0xc3d1bf, lineHeight: 12 },
  });
  panel.addChild(bar, title, text);
  return { panel, bar, title, text };
}

export function paintWalkStroke(graphics: Graphics, points: readonly PointData[]): void {
  graphics.clear();
  if (points.length < 2) return;
  graphics.moveTo(points[0]!.x, points[0]!.y);
  for (const point of points.slice(1)) graphics.lineTo(point.x, point.y);
  graphics.stroke({ color: 0x69b7c9, width: 7, alpha: 0.55 });
  graphics.stroke({ color: 0x9adbe6, width: 2, alpha: 0.8 });
}

export class GardenBuild {
  private readonly pots = new Map<string, Pot>();
  private readonly selected = new Set<string>();
  private row: Container | undefined;
  private outer: Container | undefined;
  private outerHandle: Graphics | undefined;
  private rowBadge: Container | undefined;
  private walk: Walk | undefined;
  private readonly channel: Channel;
  private policy: AreaPolicy = "strongest";

  constructor(
    private readonly space: SpatialWorld,
    private readonly gardenRoot: Container,
    pots: readonly Pot[],
    private readonly readTicks: () => number,
    private readonly releaseCount: (id: string) => number,
  ) {
    for (const pot of pots) this.pots.set(pot.id, pot);
    this.channel = makeChannel();
    const first = pots[0]?.node;
    const index =
      first && first.parent === gardenRoot
        ? gardenRoot.getChildIndex(first)
        : gardenRoot.children.length;
    gardenRoot.addChildAt(areaOverlay(), index);
    gardenRoot.addChild(this.channel.panel);
    this.sync();
  }

  get ids(): Readonly<{ row: string; outer: string; walk: string }> {
    return { row: "planter-row", outer: "planter-outer", walk: "pond-walk" };
  }

  tap(at: PointData): boolean {
    for (const pot of [...this.pots.values()].reverse()) {
      const point = this.worldPoint(pot.node);
      if (Math.hypot(at.x - point.x, at.y - point.y + 6) <= 28) {
        if (this.selected.has(pot.id)) this.selected.delete(pot.id);
        else this.selected.add(pot.id);
        this.sync();
        return true;
      }
    }
    return false;
  }

  select(id: string): boolean {
    if (!this.pots.has(id)) return false;
    if (!this.selected.delete(id)) this.selected.add(id);
    this.sync();
    return true;
  }

  setPolicy(policy: AreaPolicy): void {
    this.policy = policy;
    this.sync();
  }

  lanternAnchor(id: string): Container | undefined {
    return this.walk?.lanterns.find((lantern) => lantern.id === id)?.anchor.node;
  }

  walkControl(index: number): Container | undefined {
    return this.walk?.controls[index];
  }

  static fromDocument(
    space: SpatialWorld,
    gardenRoot: Container,
    document: GardenDocument,
    readTicks: () => number = () => 0,
  ): Effect.Effect<GardenBuild, GardenDocumentRejected> {
    const checked = validateDocument(document);
    if (checked instanceof GardenDocumentRejected) return Effect.fail(checked);
    const doc = checked;
    const command = Effect.gen(function* () {
      const nodes = new Map<string, Container>([["music-garden", gardenRoot]]);
      const pots: Pot[] = [];
      const lanternNodes = new Map<string, Container>();
      let walkFrame: Container | undefined;
      let stroke: Graphics | undefined;
      for (const entry of doc.nodes) {
        if (entry.id === "music-garden") continue;
        const parent = nodes.get(entry.parent!);
        if (!parent) return yield* new GardenDocumentRejected({ reason: "parent" });
        let node: Container;
        if (entry.kind === "pot") {
          const visual = createPotVisual(entry.id as GardenPotId);
          node = visual.node;
          pots.push(visual);
        } else if (entry.kind === "group") {
          node = new Container({ label: `group:${entry.id}` });
        } else if (entry.kind === "walk") {
          node = new Container({ label: "pond-walk-frame" });
          stroke = new Graphics({ label: "pond-walk-stroke" });
          node.addChild(stroke);
          walkFrame = node;
        } else if (entry.kind === "lantern") {
          node = createLanternVisual(entry.id);
          node.interactiveChildren = false;
          node.hitArea = new Circle(0, -4, 22);
          lanternNodes.set(entry.id, node);
        } else {
          node = createBadgeVisual();
        }
        yield* space.mount(() => node, parent);
        applyDocumentPose(node, entry.local);
        nodes.set(entry.id, node);
        if (entry.kind === "pot") {
          const grab = node.getChildByLabel("pot-grab")!;
          space.bindGrab({ node, scope: node, point: zero }, grab);
        }
      }
      for (const entry of doc.nodes) {
        const parent = nodes.get(entry.id);
        if (!parent) continue;
        entry.children.forEach((child, index) => {
          const node = nodes.get(child);
          if (node) parent.addChildAt(node, index);
        });
      }
      const anchorById = new Map<string, LivePathAnchor>();
      let walkPath: LivePath | undefined;
      let walkPathDoc: AuthoredPath | undefined;
      for (const path of doc.paths) {
        const frame = nodes.get(path.frame);
        if (!frame) return yield* new GardenDocumentRejected({ reason: "path" });
        const junctions = new Map<string, Junction>();
        for (const junction of path.junctions) {
          const created = yield* space.junction(frame, junction.position);
          junctions.set(junction.node, created);
        }
        const endpoints = {
          ...(path.endpoints.start ? { start: junctions.get(path.endpoints.start) } : {}),
          ...(path.endpoints.end ? { end: junctions.get(path.endpoints.end) } : {}),
        };
        const live = yield* space.path(frame, path.spec, endpoints);
        if (frame === walkFrame) {
          walkPath = live;
          walkPathDoc = path;
        }
        for (const anchor of path.anchors) {
          anchorById.set(anchor.node, yield* space.pathAnchor(live, anchor.placement));
        }
      }
      const axis = (value: AuthoredAxis): AlignmentAxis => {
        if (value.kind === "world") return { kind: "world", coordinate: value.coordinate };
        const frame = nodes.get(value.frame);
        if (!frame) throw new GardenDocumentRejected({ reason: "edge" });
        return { kind: "local", coordinate: value.coordinate, frame };
      };
      const anchor = (value: AuthoredAnchor): Anchor => {
        const node = nodes.get(value.node) ?? anchorById.get(value.node)?.node;
        const scope = nodes.get(value.scope);
        if (!node || !scope) throw new GardenDocumentRejected({ reason: "edge" });
        return { node, scope, point: { ...value.point } };
      };
      for (const edge of doc.edges) {
        if (edge.kind === "attachment") {
          yield* space.attach(anchor(edge.a), anchor(edge.b));
        } else if (edge.kind === "alignment") {
          yield* space.linkAlignment(anchor(edge.a), anchor(edge.b), axis(edge.axis));
        } else {
          const anchors = edge.anchors.map(anchor);
          if (anchors.length < 2) return yield* new GardenDocumentRejected({ reason: "edge" });
          yield* space.linkDistribution({
            anchors,
            axis: axis(edge.axis),
            spacing: edge.spacing,
            references: [0, anchors.length - 1],
          });
        }
      }
      const build = new GardenBuild(space, gardenRoot, pots, readTicks, () => 0);
      build.row = nodes.get("planter-row");
      build.outer = nodes.get("planter-outer");
      build.rowBadge = nodes.get("row-badge");
      if (walkFrame && walkPath && walkPathDoc) {
        const anchors = walkPathDoc.anchors.map((entry) => anchorById.get(entry.node)!);
        const lanterns = [...lanternNodes].map(([id, node]) => ({
          id: id as (typeof LANTERN_IDS)[number],
          node,
          anchor: anchorById.get(`${id}:anchor`)!,
        }));
        const controls: Container[] = [];
        for (const slot of [
          { kind: "first", segment: 0 },
          { kind: "second", segment: 0 },
          { kind: "end" },
        ] as const) {
          const result = yield* Effect.result(space.pathControl(walkPath, slot));
          if (result._tag !== "Success") continue;
          const marker = makeControlHandle(0x9adbe6);
          result.success.addChild(marker);
          space.bindGrab({ node: result.success, scope: result.success, point: zero }, marker);
          controls.push(result.success);
        }
        build.walk = {
          frame: walkFrame,
          stroke: stroke!,
          path: walkPath,
          anchors,
          controls,
          lanterns,
        };
        for (const lantern of lanterns)
          space.bindGrab(
            { node: lantern.node, scope: lantern.anchor.node, point: zero },
            lantern.node,
          );
      }
      if (build.outer) {
        const handle = makeOuterHandle();
        const a = build.worldPoint(build.pot("pot-a").node);
        const c = build.worldPoint(build.pot("pot-c").node);
        const d = build.worldPoint(build.pot("pot-d").node);
        handle.position.copyFrom(
          build.outer.toLocal(
            { x: (a.x + c.x + d.x) / 3, y: (a.y + c.y + d.y) / 3 - 54 },
            gardenRoot,
          ),
        );
        build.outer.addChild(handle);
        build.outerHandle = handle;
        space.bindGrab({ node: handle, scope: build.outer, point: zero }, handle);
      }
      build.policy = doc.policy;
      build.sync();
      return build;
    });
    return command.pipe(
      Effect.mapError((error) =>
        error instanceof GardenDocumentRejected
          ? error
          : new GardenDocumentRejected({ reason: "path" }),
      ),
    );
  }

  document(): GardenDocument | GardenDocumentRejected {
    const authored = this.authoredState();
    if (authored instanceof AuthoredCaptureRejected) {
      return new GardenDocumentRejected({ reason: authored.reason });
    }
    return {
      schemaVersion: 1,
      worldId: "music-garden",
      nodes: authored.nodes,
      edges: authored.edges,
      paths: authored.paths,
      areas: authored.areas,
      policy: authored.policy,
    };
  }

  exportGarden(): string | GardenDocumentRejected {
    const document = this.document();
    return document instanceof GardenDocumentRejected ? document : JSON.stringify(document);
  }

  get areaPolicy(): AreaPolicy {
    return this.policy;
  }

  alignRow(): Effect.Effect<void, GardenError> {
    const a = this.anchor("pot-a");
    const b = this.anchor("pot-b");
    const c = this.anchor("pot-c");
    if (this.row) return Effect.fail(new GardenRejected({ reason: "state" }));
    if (!PLANTER_IDS.every((id) => this.selected.has(id)) || this.selected.size !== 3) {
      return Effect.fail(new GardenRejected({ reason: "selection" }));
    }
    const issue = this.space.checkGroup([a.node, b.node, c.node], this.gardenRoot);
    if (issue) return Effect.fail(new CompositionRejected({ reason: issue }));
    const pots = [a, b, c].map((anchor) => {
      const node = anchor.node;
      const parent = node.parent!;
      return {
        node,
        parent,
        index: parent.getChildIndex(node),
        pose: {
          x: node.x,
          y: node.y,
          rotation: node.rotation,
          sx: node.scale.x,
          sy: node.scale.y,
          kx: node.skew.x,
          ky: node.skew.y,
        },
      };
    });
    const edges = this.space.snapshotEdges();
    const restore = Effect.gen({ self: this }, function* () {
      for (const entry of pots) {
        entry.parent.addChildAt(entry.node, Math.min(entry.index, entry.parent.children.length));
        entry.node.position.set(entry.pose.x, entry.pose.y);
        entry.node.rotation = entry.pose.rotation;
        entry.node.scale.set(entry.pose.sx, entry.pose.sy);
        entry.node.skew.set(entry.pose.kx, entry.pose.ky);
      }
      if (this.row) {
        const row = this.row;
        this.row = undefined;
        this.rowBadge = undefined;
        yield* this.space.remove(row);
      }
      this.space.restoreEdges(edges);
    });
    const command = Effect.gen({ self: this }, function* () {
      yield* this.space.arrange({
        alignments: [
          { a, b, axis: worldY },
          { a: c, b, axis: worldY },
        ],
        distribution: {
          anchors: [a, b, c],
          axis: worldX,
          spacing: { kind: "equal" },
          references: [0, 2],
        },
        references: [b],
      });
      this.row = yield* this.space.group([a.node, b.node, c.node], {
        parent: this.gardenRoot,
        label: "planter-row",
      });
      // Keep one explicit dependency on the row scope: extracting pot A must
      // be refused rather than silently rebinding or dropping this link.
      const badge = createBadgeVisual();
      const at = this.worldPoint(a.node);
      const local = this.row.toLocal(at, this.gardenRoot);
      badge.position.copyFrom(local);
      this.row.addChild(badge);
      this.rowBadge = badge;
      yield* this.space.attach(
        { node: a.node, scope: this.row, point: zero },
        { node: badge, scope: badge, point: zero },
      );
      this.selected.clear();
      this.sync();
    });
    return Effect.onError(command, () => restore).pipe(Effect.uninterruptible);
  }

  groupOuter(): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.row || this.outer) return yield* new GardenRejected({ reason: "state" });
      const d = this.pot("pot-d");
      this.outer = yield* this.space.group([this.row, d.node], {
        parent: this.gardenRoot,
        label: "planter-outer",
      });
      const handle = makeOuterHandle();
      const a = this.worldPoint(this.pot("pot-a").node);
      const c = this.worldPoint(this.pot("pot-c").node);
      const dPoint = this.worldPoint(d.node);
      const center = { x: (a.x + c.x + dPoint.x) / 3, y: (a.y + c.y + dPoint.y) / 3 - 54 };
      handle.position.copyFrom(this.outer.toLocal(center, this.gardenRoot));
      this.outer.addChild(handle);
      this.outerHandle = handle;
      this.space.bindGrab({ node: handle, scope: this.outer, point: zero }, handle);
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  extractSelected(): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      if (this.selected.size !== 1) return yield* new GardenRejected({ reason: "selection" });
      const id = [...this.selected][0]!;
      const pot = this.pots.get(id);
      if (!pot) return yield* new GardenRejected({ reason: "missing" });
      const parent = pot.node.parent;
      if (parent !== this.row && parent !== this.outer) {
        return yield* new GardenRejected({ reason: "not-grouped" });
      }
      const target = parent === this.row ? (this.row?.parent ?? this.gardenRoot) : this.gardenRoot;
      yield* this.space.extract(parent, pot.node, target);
      this.selected.clear();
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  separateOuter(): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.outer) return yield* new GardenRejected({ reason: "state" });
      const handle = this.outerHandle;
      yield* this.space.separate(this.outer, this.gardenRoot);
      handle?.destroy();
      this.outerHandle = undefined;
      this.outer = undefined;
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  nudge(id: string, translate: PointData): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      const pot = this.pots.get(id);
      if (!pot) return yield* new GardenRejected({ reason: "missing" });
      if (![translate.x, translate.y].every(Number.isFinite)) {
        return yield* new GardenRejected({ reason: "number" });
      }
      yield* this.space.transform(pot.node, { translate });
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  layWalk(): Effect.Effect<void, GardenError> {
    const created: Container[] = [];
    const command = Effect.gen({ self: this }, function* () {
      if (this.walk) return yield* new GardenRejected({ reason: "walk" });
      const frame = yield* this.space.mount(
        () => new Container({ label: "pond-walk-frame" }),
        this.gardenRoot,
      );
      created.push(frame);
      const stroke = new Graphics({ label: "pond-walk-stroke" });
      frame.addChild(stroke);
      const path = yield* this.space.path(frame, POND_WALK);
      const anchors: LivePathAnchor[] = [];
      const lanterns: Lantern[] = [];
      for (const [index, id] of LANTERN_IDS.entries()) {
        const anchor = yield* this.space.pathAnchor(path, {
          at: { kind: "proportion", value: 0.18 + index * 0.3 },
          policy: "clamp",
        });
        const marker = makeControlHandle(0xffd166);
        anchor.node.addChild(marker);
        this.space.bindGrab({ node: anchor.node, scope: anchor.node, point: zero }, marker);
        const node = yield* this.space.mount(() => createLanternVisual(id), this.gardenRoot);
        created.push(node);
        node.interactiveChildren = false;
        node.hitArea = new Circle(0, -4, 22);
        yield* this.space.attach({ node, scope: node, point: zero }, anchor);
        this.space.bindGrab({ node, scope: anchor.node, point: zero }, node);
        anchors.push(anchor);
        lanterns.push({ id, node, anchor });
      }
      const controls: Container[] = [];
      for (const slot of [
        { kind: "first", segment: 0 },
        { kind: "second", segment: 0 },
        { kind: "end" },
      ] as const) {
        const control = yield* this.space.pathControl(path, slot);
        const marker = makeControlHandle(0x9adbe6);
        control.addChild(marker);
        this.space.bindGrab({ node: control, scope: control, point: zero }, marker);
        controls.push(control);
      }
      this.walk = { frame, stroke, path, anchors, controls, lanterns };
      this.sync();
    });
    return Effect.onError(command, () =>
      Effect.gen({ self: this }, function* () {
        if (created.length) this.walk = undefined;
        for (const node of created.reverse()) yield* this.space.remove(node);
      }),
    ).pipe(Effect.uninterruptible);
  }

  slideLantern(id: string, proportion: number): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      const lantern = this.walk?.lanterns.find((entry) => entry.id === id);
      if (!lantern) return yield* new GardenRejected({ reason: "missing" });
      if (!Number.isFinite(proportion)) return yield* new GardenRejected({ reason: "number" });
      yield* this.space.editPaths([
        {
          kind: "placement",
          anchor: lantern.anchor,
          placement: { at: { kind: "proportion", value: proportion }, policy: "clamp" },
        },
      ]);
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  reshapeWalk(slot: PathControl, point: PointData): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      if (!this.walk) return yield* new GardenRejected({ reason: "walk" });
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        return yield* new GardenRejected({ reason: "number" });
      }
      const geometry = this.space.pathGeometry(this.walk.path);
      if (!geometry) return yield* new GardenRejected({ reason: "walk" });
      const spec = movePathControl(geometry.spec, slot, point);
      if (spec instanceof PathFailure) return yield* spec;
      yield* this.space.editPaths([{ kind: "geometry", path: this.walk.path, spec }]);
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  /** A genuine incompatible placement: reject, and leave every pose untouched. */
  rejectLanternRange(): Effect.Effect<void, GardenError> {
    return Effect.gen({ self: this }, function* () {
      const lantern = this.walk?.lanterns[0];
      if (!lantern) return yield* new GardenRejected({ reason: "missing" });
      const metric = yield* this.space.measurePath(this.walk!.path, "local");
      yield* this.space.editPaths([
        {
          kind: "placement",
          anchor: lantern.anchor,
          placement: { at: { kind: "distance", value: metric.length + 40 }, policy: "reject" },
        },
      ]);
      this.sync();
    }).pipe(Effect.uninterruptible);
  }

  authoredState():
    | (AuthoredCapture & { areas: readonly Area[]; policy: AreaPolicy })
    | AuthoredCaptureRejected {
    const ids = new Map<Container, string>();
    const kinds = new Map<Container, string>();
    ids.set(this.gardenRoot, "music-garden");
    kinds.set(this.gardenRoot, "world");
    for (const pot of this.pots.values()) {
      ids.set(pot.node, pot.id);
      kinds.set(pot.node, "pot");
    }
    if (this.row) {
      ids.set(this.row, this.ids.row);
      kinds.set(this.row, "group");
    }
    if (this.outer) {
      ids.set(this.outer, this.ids.outer);
      kinds.set(this.outer, "group");
    }
    if (this.rowBadge) {
      ids.set(this.rowBadge, "row-badge");
      kinds.set(this.rowBadge, "badge");
    }
    if (this.walk) {
      ids.set(this.walk.frame, this.ids.walk);
      kinds.set(this.walk.frame, "walk");
      for (const [index, anchor] of this.walk.anchors.entries()) {
        ids.set(anchor.node, `${this.walk.lanterns[index]!.id}:anchor`);
      }
      for (const lantern of this.walk.lanterns) {
        ids.set(lantern.node, lantern.id);
        kinds.set(lantern.node, "lantern");
      }
    }
    const capture = this.space.captureAuthored(
      (node) => ids.get(node),
      (node) => kinds.get(node),
    );
    if (capture instanceof AuthoredCaptureRejected) return capture;
    return {
      ...capture,
      areas: GARDEN_AREAS.map((area) => ({ ...area, shape: { ...area.shape } })),
      policy: this.policy,
    };
  }

  snapshot() {
    const values = evaluateMembers(GARDEN_AREAS, this.potsForAreas(), this.policy, GARDEN_AREA_CAP);
    return {
      selected: [...this.selected],
      pots: [...this.pots.values()].map((pot) => {
        const released = this.releaseCount(pot.id);
        if (pot.node.destroyed) {
          return {
            id: pot.id,
            parent: "removed",
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            skewX: 0,
            skewY: 0,
            sun: 0,
            mist: 0,
            total: 0,
            released,
          };
        }
        const pose = this.worldPose(pot.node);
        const reading = values.get(pot.id)!;
        return {
          id: pot.id,
          parent: this.authoredParent(pot.node),
          ...pose,
          sun: reading.contributions.get("sun") ?? 0,
          mist: reading.contributions.get("mist") ?? 0,
          total: reading.total,
          released,
        };
      }),
      row:
        this.row && !this.row.destroyed
          ? {
              id: this.ids.row,
              children: this.row.children
                .filter((child) => child !== this.rowBadge)
                .map((child) => this.authoredId(child) ?? child.label ?? "unknown"),
              x: this.row.x,
              y: this.row.y,
              rotation: this.row.rotation,
            }
          : undefined,
      outer:
        this.outer && !this.outer.destroyed
          ? {
              id: this.ids.outer,
              children: this.outer.children
                .filter((child) => child !== this.outerHandle)
                .map((child) => this.authoredId(child) ?? child.label ?? "unknown"),
              x: this.outer.x,
              y: this.outer.y,
              rotation: this.outer.rotation,
              handle:
                this.outerHandle && !this.outerHandle.destroyed
                  ? this.worldPoint(this.outerHandle)
                  : undefined,
            }
          : undefined,
      links: {
        distributionResidual: this.distributionResidual(),
        badgeResidual: this.badgeResidual(),
      },
      walk: this.walk && {
        id: this.ids.walk,
        length: (() => {
          const geometry = this.space.pathGeometry(this.walk!.path);
          if (!geometry) return 0;
          const metric = geometry.in({ kind: "local" });
          return metric instanceof PathFailure ? 0 : metric.length;
        })(),
        points: this.sampledWalk(24, "garden"),
        localPoints: this.sampledWalk(72),
        framePose: this.worldPose(this.walk.frame),
        anchors: this.walk.anchors.map((anchor, index) => {
          const point = this.worldPoint(anchor.node);
          return { id: LANTERN_IDS[index]!, x: point.x, y: point.y };
        }),
        controls: this.walk.controls.map((control) => {
          const point = this.worldPoint(control);
          return { x: point.x, y: point.y };
        }),
        lanterns: this.walk.lanterns.map((lantern) => {
          const pose = this.worldPose(lantern.node);
          const point = this.worldPoint(lantern.node);
          const attached = this.worldPoint(lantern.anchor.node);
          return {
            id: lantern.id,
            ...pose,
            residual: Math.hypot(point.x - attached.x, point.y - attached.y),
          };
        }),
      },
      areas: {
        policy: this.policy,
        cap: GARDEN_AREA_CAP,
        values: [...values].map(([id, reading]) => ({
          id,
          sun: reading.contributions.get("sun") ?? 0,
          mist: reading.contributions.get("mist") ?? 0,
          strongest: reading.strongest,
          cappedSum: reading.cappedSum,
          total: reading.total,
        })),
        focused: this.focusedReading(values),
      },
      released: Object.fromEntries(POT_IDS.map((id) => [id, this.releaseCount(id)])),
      controls: this.controlState(),
    };
  }

  controlState() {
    const selected = [...this.selected];
    const parent = selected.length === 1 ? this.pots.get(selected[0]!)?.node.parent : undefined;
    const grouped =
      selected.length === 1 &&
      ((parent !== undefined && parent === this.row) ||
        (parent !== undefined && parent === this.outer));
    return {
      selected,
      row: this.row !== undefined,
      outer: this.outer !== undefined,
      align: !this.row && PLANTER_IDS.every((id) => this.selected.has(id)) && selected.length === 3,
      group: this.row !== undefined && this.outer === undefined,
      extract: grouped,
      separate: this.outer !== undefined,
      walk: this.walk === undefined,
      slide: this.walk !== undefined,
      policy: this.policy,
      active: this.selected.size === 1 ? selected[0] : undefined,
    };
  }

  sync() {
    const phase = this.readTicks() / 900;
    const values = evaluateMembers(GARDEN_AREAS, this.potsForAreas(), this.policy, GARDEN_AREA_CAP);
    for (const [index, pot] of [...this.pots.values()].entries()) {
      pot.sway.rotation = Math.sin(phase + index * 1.7) * 0.055;
      pot.selection.alpha = this.selected.has(pot.id) ? 1 : 0;
      const reading = values.get(pot.id)!;
      pot.sunGlow.alpha = (reading.contributions.get("sun") ?? 0) * 0.9;
      pot.mistGlow.alpha = (reading.contributions.get("mist") ?? 0) * 0.9;
    }
    this.drawChannel(values);
    this.drawWalk();
  }

  private potsForAreas() {
    return [...this.pots.values()].map((pot) => ({
      id: pot.id,
      anchor: this.worldPoint(pot.node),
    }));
  }

  private focusedReading(values: ReadonlyMap<string, AreaReading>) {
    return GardenBuild.focusedGardenReading(
      values,
      this.selected.size === 1 ? [...this.selected][0] : undefined,
    );
  }

  private drawChannel(values: ReadonlyMap<string, AreaReading>) {
    GardenBuild.paintGardenChannel(this.channel, this.focusedReading(values), this.policy);
  }

  private sampledWalk(steps = 24, space: "local" | "garden" = "local"): { x: number; y: number }[] {
    if (!this.walk) return [];
    const geometry = this.space.pathGeometry(this.walk.path);
    if (!geometry) return [];
    const metric = geometry.in({ kind: "local" });
    if (metric instanceof PathFailure) return [];
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i <= steps; i++) {
      const sample = metric.sample(
        { kind: "proportion", value: i / steps },
        geometry.spec.closed ? "wrap" : "reject",
      );
      if (sample instanceof PathFailure) return points;
      points.push(
        space === "garden"
          ? this.toGarden(sample.position, this.walk.frame)
          : { ...sample.position },
      );
    }
    return points;
  }
  static focusedGardenReading(values: ReadonlyMap<string, AreaReading>, selected?: string) {
    const chosen =
      selected &&
      (values.get(selected)?.contributions.get("sun") ?? 0) +
        (values.get(selected)?.contributions.get("mist") ?? 0) >
        0
        ? selected
        : undefined;
    const id =
      chosen ??
      [...values].sort(
        ([, a], [, b]) =>
          b.contributions.get("sun")! +
          b.contributions.get("mist")! -
          (a.contributions.get("sun")! + a.contributions.get("mist")!),
      )[0]![0];
    const reading = values.get(id)!;
    return {
      id,
      sun: reading.contributions.get("sun") ?? 0,
      mist: reading.contributions.get("mist") ?? 0,
      strongest: reading.strongest,
      cappedSum: reading.cappedSum,
      total: reading.total,
    };
  }

  static paintGardenChannel(
    channel: Channel,
    focus: ReturnType<typeof GardenBuild.focusedGardenReading>,
    policy: AreaPolicy,
  ) {
    const { bar, text, title } = channel;
    bar.clear();
    bar
      .roundRect(0, 20, 190, 96, 7)
      .fill({ color: 0x121819, alpha: 0.9 })
      .stroke({ color: 0x566455, width: 1 });
    const scale = 150;
    const y = 40;
    bar.roundRect(20, y, scale, 10, 4).fill(0x243b33).stroke({ color: 0x566455, width: 1 });
    bar
      .rect(20, y, scale * Math.min(1, focus.total / GARDEN_AREA_CAP), 10)
      .fill({ color: 0xefbc7c, alpha: 0.85 });
    bar
      .rect(20, y + 14, scale * Math.min(1, focus.strongest), 4)
      .fill({ color: 0xffd166, alpha: 0.8 });
    bar
      .rect(20, y + 21, scale * Math.min(1, focus.cappedSum / GARDEN_AREA_CAP), 4)
      .fill({ color: 0x9adbe6, alpha: 0.8 });
    bar
      .moveTo(20 + scale * Math.min(1, focus.strongest), y - 3)
      .lineTo(20 + scale * Math.min(1, focus.strongest), y + 13)
      .stroke({ color: 0xffd166, width: 1 });
    bar
      .moveTo(20 + scale * Math.min(1, focus.cappedSum / GARDEN_AREA_CAP), y - 3)
      .lineTo(20 + scale * Math.min(1, focus.cappedSum / GARDEN_AREA_CAP), y + 13)
      .stroke({ color: 0x9adbe6, width: 1 });
    title.text = `AREA CHANNEL · ${focus.id.toUpperCase()}`;
    text.text = `SUN ${focus.sun.toFixed(2)}  MIST ${focus.mist.toFixed(2)}\n${policy.toUpperCase()} ${focus.total.toFixed(2)}  CAP ${GARDEN_AREA_CAP.toFixed(2)}`;
  }

  private drawWalk() {
    if (!this.walk) return;
    paintWalkStroke(this.walk.stroke, this.sampledWalk(72));
  }

  private anchor(id: string): Anchor {
    const pot = this.pots.get(id)!;
    return { node: pot.node, scope: pot.node, point: zero };
  }

  private pot(id: string): Pot {
    return this.pots.get(id)!;
  }

  private distributionResidual() {
    const a = this.pot("pot-a").node;
    const b = this.pot("pot-b").node;
    const c = this.pot("pot-c").node;
    if (a.destroyed || b.destroyed || c.destroyed) return 0;
    return this.worldPoint(a).x - 2 * this.worldPoint(b).x + this.worldPoint(c).x;
  }

  private badgeResidual() {
    if (!this.rowBadge || this.rowBadge.destroyed) return 0;
    const a = this.worldPoint(this.pot("pot-a").node);
    const badge = this.worldPoint(this.rowBadge);
    return Math.hypot(a.x - badge.x, a.y - badge.y);
  }

  private authoredId(node: Container): string | undefined {
    if (node === this.row) return this.ids.row;
    if (node === this.outer) return this.ids.outer;
    if (node === this.walk?.frame) return this.ids.walk;
    if (node === this.rowBadge) return "row-badge";
    for (const pot of this.pots.values()) if (pot.node === node) return pot.id;
  }

  private authoredParent(node: Container): string {
    const parent = node.parent;
    if (!parent || parent === this.gardenRoot) return "garden";
    return this.authoredId(parent) ?? parent.label ?? "garden";
  }

  private matrixFrom(from: Container): Matrix {
    const chain: Container[] = [];
    for (let current: Container | null = from; current && current !== this.gardenRoot;) {
      chain.unshift(current);
      current = current.parent;
    }
    const matrix = new Matrix();
    for (const current of chain) {
      current.updateLocalTransform();
      matrix.append(current.localTransform);
    }
    return matrix;
  }

  private toGarden(point: PointData, from: Container): PointData {
    const value = this.matrixFrom(from).apply(point);
    return { x: value.x, y: value.y };
  }

  private worldPose(node: Container) {
    const matrix = this.matrixFrom(node);
    const probe = {
      position: { x: 0, y: 0 },
      scale: { x: 1, y: 1 },
      pivot: { x: 0, y: 0 },
      skew: { x: 0, y: 0 },
      rotation: 0,
    };
    const result = matrix.decompose(probe);
    return {
      x: result.position.x,
      y: result.position.y,
      rotation: result.rotation,
      scaleX: result.scale.x,
      scaleY: result.scale.y,
      skewX: result.skew.x,
      skewY: result.skew.y,
    };
  }

  private worldPoint(node: Container): PointData {
    if (node.destroyed) return { x: 0, y: 0 };
    return this.matrixFrom(node).apply(zero);
  }
}

export const mountGardenBuild = (
  space: SpatialWorld,
  gardenRoot: Container,
  readTicks: () => number = () => 0,
) =>
  Effect.gen(function* () {
    const released = new Map<string, number>(POT_IDS.map((id) => [id, 0]));
    const pots: Pot[] = [];
    for (const id of POT_IDS) {
      const pot = createPotVisual(id);
      yield* space.mount(
        () => pot.node,
        gardenRoot,
        Effect.sync(() => released.set(id, (released.get(id) ?? 0) + 1)),
      );
      const grab = pot.node.getChildByLabel("pot-grab")!;
      space.bindGrab({ node: pot.node, scope: pot.node, point: zero }, grab);
      pots.push(pot);
    }
    return new GardenBuild(space, gardenRoot, pots, readTicks, (id) => released.get(id) ?? 0);
  });
