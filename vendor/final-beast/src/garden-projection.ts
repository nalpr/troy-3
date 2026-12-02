import { Effect } from "effect";
import { Circle, Container, Graphics } from "pixi.js";
import { evaluateMembers } from "./areas";
import { ConstructionOperations, type CompiledOperation } from "./construction-operation";
import type { DriverEdit } from "./constraints";
import {
  areaOverlay,
  createBadgeVisual,
  createLanternVisual,
  createPotVisual,
  GardenBuild,
  makeChannel,
  makeControlHandle,
  makeOuterHandle,
  paintWalkStroke,
  type Pot,
} from "./garden-build";
import {
  adjustGardenRun,
  GARDEN_AREA_CAP,
  GARDEN_ID,
  gardenRow,
  gardenRowCommand,
  gardenRowGrant,
  gardenWalkMetric,
  gardenWalkRun,
  LANTERN_IDS,
  layGardenWalk,
  OUTER,
  plantingGuides,
  PLANTER_IDS,
  POT_IDS,
  positionRow,
  ROW,
  rowGrip,
  START,
  WALK,
} from "./garden-construction";
import { movePathControl, pathControlPoint, PathRejected, type PathControl } from "./path-geometry";
import {
  applyAffine,
  decomposeAffine,
  invertAffine,
  zero,
  type LocalTransform,
  type Point,
} from "./spatial-affine";
import { openSpatialTool } from "./spatial-tool";
import type { ProjectedGrab, SpatialWorld } from "./spatial-world";
import { constructionPoint, type Construction, type ConstructionEdit } from "./world-construction";
import { WorldRejected, type WorldDocument } from "./world-document";
import type { PreparedWorlds, WorldExecution } from "./world-execution";

const walkSlots = [
  { kind: "first", segment: 0 },
  { kind: "second", segment: 0 },
  { kind: "end" },
] as const satisfies readonly PathControl[];

export function applyLocal(node: Container, pose: LocalTransform) {
  node.position.set(pose.x, pose.y);
  node.rotation = pose.rotation;
  node.scale.copyFrom(pose.scale);
  node.skew.copyFrom(pose.skew);
  node.pivot.copyFrom(pose.pivot);
  node.origin.copyFrom(pose.origin);
}

const at = (view: Construction, id: string) => constructionPoint(view, id, zero) ?? zero;
const walkOf = (view: Construction) => view.document.paths.find(({ frame }) => frame === WALK);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const reject = (reason: WorldRejected["reason"], detail?: string) =>
  new WorldRejected({ world: GARDEN_ID, reason, detail });
const poseOf = (view: Construction, id: string) => {
  const matrix = view.poses.find((entry) => entry.id === id)?.matrix;
  const pose = matrix && decomposeAffine(matrix);
  return {
    ...at(view, id),
    rotation: pose?.rotation ?? 0,
    scaleX: pose?.scale.x ?? 1,
    scaleY: pose?.scale.y ?? 1,
    skewX: pose?.skew.x ?? 0,
    skewY: pose?.skew.y ?? 0,
  };
};

/** Commands and the foreground adapter for the same renderer-free Garden. */
export class GardenProjection {
  readonly #operations: ConstructionOperations;
  readonly #positionRow: CompiledOperation;
  readonly #rowGrip = new Graphics({ label: "row-position-grip" })
    .roundRect(-8, -7, 16, 14, 3)
    .fill(0x17342d)
    .stroke({ color: 0x85ead6, width: 2 });
  readonly #rowGuide = new Graphics({ eventMode: "none" });
  #rowGuideActive = false;
  #rowToolError: WorldRejected["reason"] | undefined;
  readonly #layer = new Container({ label: "Garden construction projection" });
  readonly #items = new Map<string, Container>();
  readonly #pots = new Map<string, Pot>();
  readonly #unbind = new Map<string, () => void>();
  readonly #selected = new Set<string>();
  readonly #channel = makeChannel();
  readonly #outerHandle = makeOuterHandle();
  readonly #stroke = new Graphics({ label: "pond-walk-stroke" });
  readonly #anchors = LANTERN_IDS.map(() => makeControlHandle(0xffd166));
  readonly #controls = walkSlots.map(() => makeControlHandle(0x9adbe6));
  #areaLayer: Container | undefined;
  #areaKey: string | undefined;
  #painted: Construction | undefined;
  #preview: Construction | undefined;
  #created = 0;
  #destroyed = 0;

  constructor(
    private readonly space: SpatialWorld | undefined,
    root: Container,
    readonly execution: WorldExecution,
    private readonly readTicks: () => number,
  ) {
    this.#operations = new ConstructionOperations(execution);
    const position = this.#operations.compile(positionRow, gardenRowGrant);
    if (position instanceof WorldRejected) throw position;
    this.#positionRow = position;
    const portal = root.getChildByLabel("seed-stone");
    root.addChildAt(this.#layer, portal ? root.getChildIndex(portal) : root.children.length);
    this.#layer.addChild(this.#channel.panel);
    this.#unbind.set(
      "row-position-grip",
      this.bind(this.#rowGrip, () => this.rowTool()),
    );
    this.#unbind.set(
      "outer-handle",
      this.bind(this.#outerHandle, () => this.nodeGrab(OUTER)),
    );
    this.#anchors.forEach((handle, i) =>
      this.#unbind.set(
        `anchor:${i}`,
        this.bind(handle, () => this.pathGrab(i)),
      ),
    );
    this.#controls.forEach((handle, i) =>
      this.#unbind.set(
        `control:${i}`,
        this.bind(handle, () => this.pathGrab(walkSlots[i]!)),
      ),
    );
    this.sync();
  }

  get committed() {
    return this.execution.read(GARDEN_ID)!;
  }
  private bind(hit: Container, begin: () => ProjectedGrab) {
    return this.space?.bindProjectedGrab(hit, begin) ?? (() => {});
  }
  get areaPolicy() {
    return this.committed.document.areaPolicy;
  }
  private get view() {
    return this.#preview ?? this.committed;
  }
  private get ids() {
    return this.committed.document.nodes;
  }

  resources() {
    return { mounted: this.#items.size, created: this.#created, destroyed: this.#destroyed };
  }

  dispose() {
    for (const dispose of this.#unbind.values()) dispose();
    this.#unbind.clear();
    for (const node of [
      this.#outerHandle,
      this.#rowGrip,
      this.#rowGuide,
      this.#stroke,
      ...this.#anchors,
      ...this.#controls,
    ])
      if (!node.destroyed) node.destroy();
    this.#destroyed += this.#items.size;
    this.#items.clear();
    this.#pots.clear();
    if (!this.#layer.destroyed) this.#layer.destroy({ children: true });
  }

  apply(edits: readonly ConstructionEdit[]): WorldRejected | undefined {
    const staged = this.execution.prepare([{ world: GARDEN_ID, edits }]);
    if (staged instanceof WorldRejected) return staged;
    const outcome = this.execution.commit(staged);
    if (outcome instanceof WorldRejected) return outcome;
    this.sync();
  }

  private edit(edits: readonly ConstructionEdit[]) {
    return Effect.suspend(() => {
      const failed = this.apply(edits);
      return failed ? Effect.fail(failed) : Effect.void;
    });
  }

  alignRow() {
    const state = this.controlState();
    if (!state.align) return Effect.fail(reject("proposal", "selection"));
    // The construction declares left-to-right order; tap order does not change row semantics.
    const selected = PLANTER_IDS.filter((id) => state.selected.includes(id));
    return this.#operations.execute(gardenRow, gardenRowCommand(selected), gardenRowGrant).pipe(
      Effect.tap(() => Effect.sync(() => this.clearSelection())),
      Effect.asVoid,
    );
  }
  groupOuter() {
    return this.edit([{ kind: "group", id: OUTER, parent: null, members: [ROW, "pot-d"] }]);
  }
  extractSelected() {
    const state = this.controlState();
    if (!state.extract) return Effect.fail(reject("proposal", "selection"));
    const id = state.active!;
    const group = this.ids.find(
      (node) => node.id === this.ids.find((node) => node.id === id)?.parent,
    );
    return Effect.tap(this.edit([{ kind: "reparent", id, parent: group?.parent ?? null }]), () =>
      Effect.sync(() => this.clearSelection()),
    );
  }
  separateOuter() {
    return this.edit([{ kind: "separate", id: OUTER }]);
  }
  layWalk() {
    return this.edit(layGardenWalk());
  }
  adjustWalk(action: "link" | "extent") {
    const change = adjustGardenRun(this.committed.document, action);
    return change instanceof WorldRejected ? Effect.fail(change) : this.edit([change]);
  }
  setPolicy(policy: WorldDocument["areaPolicy"]) {
    return this.apply([{ kind: "area-policy", policy }]);
  }
  rejectLanternRange() {
    const path = walkOf(this.committed);
    if (!path) return Effect.fail(reject("path"));
    return this.edit([
      {
        kind: "path",
        path: {
          ...path,
          anchors: path.anchors.map((entry, i) =>
            i === 0
              ? { ...entry, at: { kind: "distance", value: 10_000 }, policy: "reject" }
              : entry,
          ),
        },
      },
    ]);
  }

  clearSelection() {
    this.setSelection([]);
  }

  setSelection(ids: readonly string[]) {
    this.#selected.clear();
    for (const id of ids)
      if (POT_IDS.some((pot) => pot === id) && this.ids.some((node) => node.id === id))
        this.#selected.add(id);
    this.#painted = undefined;
    this.sync();
  }

  tap(point: Point) {
    for (const id of POT_IDS.toReversed()) {
      const center = at(this.committed, id);
      if (Math.hypot(center.x - point.x, center.y - point.y - 6) > 28) continue;
      if (!this.#selected.delete(id)) this.#selected.add(id);
      this.#painted = undefined;
      this.sync();
      return true;
    }
    return false;
  }

  controlState() {
    const selected = [...this.#selected];
    const active = selected.length === 1 ? selected[0] : undefined;
    const parent = this.ids.find(({ id }) => id === active)?.parent;
    const row = this.ids.some(({ id }) => id === ROW);
    const outer = this.ids.some(({ id }) => id === OUTER);
    const walk = Boolean(walkOf(this.committed));
    return {
      selected,
      active,
      row,
      outer,
      align: !row && selected.length === 3 && PLANTER_IDS.every((id) => this.#selected.has(id)),
      group: row && !outer,
      extract: parent === ROW || parent === OUTER,
      separate: outer,
      walk: !walk,
      slide: walk,
      policy: this.areaPolicy,
    };
  }

  private grab(
    edits: (from: Construction, edit: DriverEdit) => ConstructionEdit | WorldRejected,
  ): ProjectedGrab {
    const base = this.committed;
    let result: PreparedWorlds | WorldRejected | undefined;
    let previous: DriverEdit | undefined;
    const restore = () => {
      this.#preview = undefined;
      this.sync();
    };
    return {
      preview: (edit) => {
        if (this.committed !== base) return reject("stale");
        if (
          previous?.translate?.x === edit.translate?.x &&
          previous?.translate?.y === edit.translate?.y &&
          previous?.turn === edit.turn &&
          previous?.scale === edit.scale &&
          result
        )
          return result instanceof WorldRejected ? result : undefined;
        previous = edit;
        const change = edits(base, edit);
        result =
          change instanceof WorldRejected
            ? change
            : this.execution.prepare([{ world: GARDEN_ID, edits: [change] }]);
        if (result instanceof WorldRejected) return result;
        this.#preview = result.preview(GARDEN_ID);
        this.sync();
      },
      commit: () => {
        if (result instanceof WorldRejected) return result;
        if (!result) return reject("proposal");
        const committed = this.execution.commit(result);
        restore();
        if (committed instanceof WorldRejected) return committed;
      },
      restore,
    };
  }

  private nodeGrab(id: string) {
    return this.grab((_, edit) => ({ kind: "move", id, edit }));
  }

  private rowTool(): ProjectedGrab {
    const base = this.committed;
    const origin = constructionPoint(base, ROW, rowGrip);
    if (!origin)
      return {
        preview: () => reject("identity", ROW),
        commit: () => reject("identity", ROW),
        restore: () => {},
      };
    return openSpatialTool({
      operations: this.#operations,
      operation: this.#positionRow,
      base,
      read: () => this.committed,
      origin,
      rules: plantingGuides,
      bind: (at) => ({
        world: GARDEN_ID,
        targets: { row: ROW },
        points: { by: { x: at.x - origin.x, y: at.y - origin.y } },
      }),
      paint: (view, guide, error) => {
        this.#preview = view;
        this.#rowGuideActive = Boolean(guide);
        this.#rowToolError = error?.reason;
        this.paintGuide();
        this.sync();
      },
    });
  }

  private paintGuide() {
    const { at } = plantingGuides.guides[0]!;
    this.#rowGuide
      .clear()
      .roundRect(at.x - 11, at.y - 10, 22, 20, 4)
      .stroke({ width: 2, color: this.#rowGuideActive ? 0x85ead6 : 0x4c786c });
  }

  rowPositionFeedback() {
    if (this.#rowToolError === "stale")
      return "Row changed or the preview was not shown. Drag again to confirm.";
    if (this.#rowToolError) return `Row position rejected: ${this.#rowToolError}.`;
    if (this.#rowGuideActive) return "Planting guide preview. Release to place the row.";
  }

  private pathGrab(target: number | PathControl) {
    return this.grab((from, edit) => {
      if (!edit.translate) return reject("path", "translate only");
      const path = walkOf(from);
      const matrix = from.poses.find(({ id }) => id === WALK)?.matrix;
      const inverse = matrix && invertAffine(matrix);
      if (!path || !inverse) return reject("path");
      const anchor = typeof target === "number" ? path.anchors[target] : undefined;
      const local = anchor
        ? applyAffine(inverse, at(from, anchor.id))
        : typeof target !== "number"
          ? pathControlPoint(path.spec, target)
          : undefined;
      if (!local) return reject("path");
      const delta = edit.translate;
      const point = {
        x: local.x + inverse.a * delta.x + inverse.c * delta.y,
        y: local.y + inverse.b * delta.x + inverse.d * delta.y,
      };
      if (anchor) {
        const nearest = gardenWalkMetric(path)?.closest(point);
        if (!nearest || nearest instanceof PathRejected) return reject("path");
        return {
          kind: "path",
          path: {
            ...path,
            anchors: path.anchors.map((entry) =>
              entry === anchor
                ? { ...entry, at: { kind: "proportion", value: nearest.proportion } }
                : entry,
            ),
          },
        };
      }
      if (typeof target === "number") return reject("path");
      const spec = movePathControl(path.spec, target, point);
      return spec instanceof PathRejected
        ? reject("path", spec.reason)
        : { kind: "path", path: { ...path, spec } };
    });
  }

  private values(view: Construction) {
    return evaluateMembers(
      view.document.areas,
      POT_IDS.map((id) => ({ id, anchor: at(view, id) })),
      view.document.areaPolicy,
      GARDEN_AREA_CAP,
    );
  }

  private outerPoint(view: Construction) {
    // Authored presentation offset. A member edit must not move the group grip
    // into that member's next tap target.
    return (
      constructionPoint(view, OUTER, {
        x: START["pot-b"].x,
        y: (2 * START["pot-b"].y + START["pot-d"].y) / 3 - 54,
      }) ?? zero
    );
  }

  snapshot(view = this.view) {
    const { document } = view;
    const values = this.values(view);
    const group = (id: string) => {
      const node = document.nodes.find((node) => node.id === id);
      if (!node) return;
      return {
        id,
        children: document.nodes
          .filter((n) => n.parent === id && n.kind !== "badge")
          .map((node) => node.id),
        x: node.pose.x,
        y: node.pose.y,
        rotation: node.pose.rotation,
      };
    };
    const path = walkOf(view);
    const metric = path && gardenWalkMetric(path);
    const localPoints = metric
      ? Array.from({ length: 73 }, (_, i) =>
          metric.sample({ kind: "proportion", value: i / 72 }, "clamp"),
        ).flatMap((sample) => (sample instanceof PathRejected ? [] : [sample.position]))
      : [];
    const outer = group(OUTER);
    const controls = walkSlots.flatMap((slot) => {
      const point = path && pathControlPoint(path.spec, slot);
      const projected = point && constructionPoint(view, WALK, point);
      return projected ? [projected] : [];
    });
    const hasBadge = document.nodes.some(({ id }) => id === "row-badge");
    const focus = GardenBuild.focusedGardenReading(values, this.controlState().active);
    return {
      selected: [...this.#selected],
      pots: POT_IDS.map((id) => ({
        id,
        parent: document.nodes.find((n) => n.id === id)?.parent ?? "garden",
        ...poseOf(view, id),
        sun: values.get(id)!.contributions.get("sun") ?? 0,
        mist: values.get(id)!.contributions.get("mist") ?? 0,
        total: values.get(id)!.total,
        released: 0,
      })),
      row: group(ROW),
      rowTool: group(ROW) && {
        grip: constructionPoint(view, ROW, rowGrip),
        snapped: this.#rowGuideActive,
        rejection: this.#rowToolError,
      },
      outer: outer && { ...outer, handle: this.outerPoint(view) },
      links: {
        distributionResidual: at(view, "pot-a").x - 2 * at(view, "pot-b").x + at(view, "pot-c").x,
        badgeResidual: hasBadge ? distance(at(view, "pot-a"), at(view, "row-badge")) : 0,
      },
      walk: path && {
        id: WALK,
        length: metric?.length ?? 0,
        run: gardenWalkRun(document),
        localPoints,
        points: localPoints
          .filter((_, i) => i % 3 === 0)
          .map((point) => constructionPoint(view, WALK, point)!),
        framePose: poseOf(view, WALK),
        controls,
        anchors: LANTERN_IDS.map((id) => ({ id, ...at(view, `${id}:anchor`) })),
        lanterns: LANTERN_IDS.map((id) => ({
          id,
          ...poseOf(view, id),
          residual: distance(at(view, id), at(view, `${id}:anchor`)),
        })),
      },
      areas: {
        policy: document.areaPolicy,
        cap: GARDEN_AREA_CAP,
        focused: focus,
        values: POT_IDS.map((id) => ({
          id,
          sun: values.get(id)!.contributions.get("sun") ?? 0,
          mist: values.get(id)!.contributions.get("mist") ?? 0,
          strongest: values.get(id)!.strongest,
          cappedSum: values.get(id)!.cappedSum,
          total: values.get(id)!.total,
        })),
      },
      released: Object.fromEntries(POT_IDS.map((id) => [id, 0])),
      controls: this.controlState(),
    };
  }

  sync() {
    const view = this.view;
    for (const [i, id] of POT_IDS.entries()) {
      const pot = this.#pots.get(id);
      if (pot) pot.sway.rotation = Math.sin(this.readTicks() / 900 + i * 1.7) * 0.055;
    }
    if (view === this.#painted) return;
    const areaKey = JSON.stringify(view.document.areas);
    if (areaKey !== this.#areaKey) {
      this.#areaLayer?.destroy({ children: true });
      this.#areaLayer = this.#layer.addChildAt(areaOverlay(view.document.areas), 0);
      this.#areaKey = areaKey;
    }
    const nodes = view.document.nodes.filter(({ kind }) => kind !== "sign" && kind !== "plant");
    const live = new Set(nodes.map(({ id }) => id));
    for (const { id, kind } of nodes) {
      if (this.#items.has(id)) continue;
      let node: Container;
      if (kind === "pot") {
        const pot = createPotVisual(id as Pot["id"]);
        this.#pots.set(id, pot);
        node = pot.node;
        this.#unbind.set(
          id,
          this.bind(node.getChildByLabel("pot-grab")!, () => this.nodeGrab(id)),
        );
      } else if (kind === "lantern") {
        node = createLanternVisual(id);
        node.interactiveChildren = false;
        node.hitArea = new Circle(0, -4, 22);
        this.#unbind.set(
          id,
          this.bind(node, () =>
            this.pathGrab(LANTERN_IDS.findIndex((candidate) => candidate === id)),
          ),
        );
      } else if (kind === "badge") node = createBadgeVisual();
      else node = new Container({ label: id });
      this.#items.set(id, node);
      this.#created++;
    }
    // Lift moving children out before reattaching, so a valid new hierarchy
    // cannot create a transient native cycle or destroy surviving descendants.
    for (const { id, parent } of nodes) {
      const node = this.#items.get(id)!;
      if (node.parent !== (parent ? this.#items.get(parent) : this.#layer)) node.removeFromParent();
    }
    for (const { id, parent, pose } of nodes) {
      const node = this.#items.get(id)!;
      (parent ? this.#items.get(parent)! : this.#layer).addChild(node);
      applyLocal(node, pose);
    }
    for (const [id, node] of this.#items) {
      if (live.has(id)) continue;
      this.#unbind.get(id)?.();
      this.#unbind.delete(id);
      if (id === WALK)
        for (const child of [this.#stroke, ...this.#anchors, ...this.#controls])
          child.removeFromParent();
      node.destroy({ children: true });
      this.#items.delete(id);
      this.#pots.delete(id);
      this.#destroyed++;
    }
    const snapshot = this.snapshot(view);
    for (const state of snapshot.pots) {
      const pot = this.#pots.get(state.id)!;
      pot.sunGlow.alpha = state.sun * 0.9;
      pot.mistGlow.alpha = state.mist * 0.9;
      pot.selection.alpha = this.#selected.has(state.id) ? 1 : 0;
    }
    GardenBuild.paintGardenChannel(this.#channel, snapshot.areas.focused, snapshot.areas.policy);
    this.#rowGrip.visible = this.#rowGuide.visible = Boolean(snapshot.rowTool);
    if (snapshot.rowTool?.grip) {
      this.#rowGrip.position.copyFrom(snapshot.rowTool.grip);
      this.paintGuide();
      this.#layer.addChild(this.#rowGuide, this.#rowGrip);
    }
    this.#outerHandle.visible = Boolean(snapshot.outer);
    if (snapshot.outer) {
      this.#outerHandle.position.copyFrom(snapshot.outer.handle);
      this.#layer.addChild(this.#outerHandle);
    }
    if (snapshot.walk) {
      const frame = this.#items.get(WALK)!;
      frame.addChildAt(this.#stroke, 0);
      paintWalkStroke(this.#stroke, snapshot.walk.localPoints);
      const path = walkOf(view)!;
      const metric = gardenWalkMetric(path)!;
      for (const [i, anchor] of path.anchors.entries()) {
        const point = metric.sample(anchor.at, anchor.policy);
        if (!(point instanceof PathRejected)) this.#anchors[i]!.position.copyFrom(point.position);
      }
      for (const [i, slot] of walkSlots.entries()) {
        const point = pathControlPoint(path.spec, slot);
        this.#controls[i]!.visible = Boolean(point) && !snapshot.walk.run;
        if (point) this.#controls[i]!.position.copyFrom(point);
      }
      frame.addChild(...this.#anchors, ...this.#controls);
    }
    this.#layer.addChild(this.#channel.panel);
    this.#painted = view;
  }
}
