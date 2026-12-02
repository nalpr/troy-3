/**
 * One renderer-free World, drawn natively. The headless `WorldExecution` owns the committed
 * document; a Projection only DRAWS a construction (committed, a grab preview, or a running
 * simulation's candidate) and turns grabs into engine transactions through
 * `SpatialWorld.bindProjectedGrab` (prepare → preview, commit, restore). This is the pattern the
 * engine's own Garden uses; it replaces Troy 2's hand-rolled motor/tap/gesture kit.
 */
import { Circle, Container } from "pixi.js";
import {
  decomposeAffine,
  WorldRejected,
  type Construction,
  type ConstructionEdit,
  type DriverEdit,
  type PreparedWorlds,
  type ProjectedGrab,
  type WorldExecution,
  type WorldNode,
} from "../engine";

export type ViewKind = "foreground" | "preview";
export type Look = (node: WorldNode, kind: ViewKind) => Container | undefined;
export type View = { container: Container; sync: () => void; items: Map<string, Container>; kind: ViewKind };

export class Projection {
  preview: Construction | undefined;
  runtime: (() => Construction | undefined) | undefined;
  readonly views = new Set<View>();

  constructor(
    readonly execution: WorldExecution,
    readonly world: string,
    private readonly look: Look,
  ) {}

  get committed() {
    return this.execution.read(this.world)!;
  }
  /** What the eye sees: a held preview, else the running candidate, else the committed World. */
  current(): Construction {
    return this.preview ?? this.runtime?.() ?? this.committed;
  }

  view(
    kind: ViewKind,
    { under, over, after }: { under?: (layer: Container) => void; over?: (layer: Container) => void; after?: (view: View, now: Construction) => void } = {},
  ): View {
    const container = new Container({ label: `${this.world}:${kind}` });
    const items = new Map<string, Container>();
    const body = new Container({ label: "nodes" });
    if (under) {
      const layer = new Container({ label: "under" });
      under(layer);
      container.addChild(layer);
    }
    container.addChild(body);
    if (over) {
      const layer = new Container({ label: "over" });
      over(layer);
      container.addChild(layer);
    }
    for (const node of this.committed.document.nodes) {
      const item = this.look(node, kind);
      if (!item) continue;
      item.label = node.id;
      // glyph art is eventMode "none"; the grab target is a generous finger-sized disc
      item.hitArea ??= new Circle(0, 0, 46);
      items.set(node.id, item);
      body.addChild(item);
    }
    const view: View = {
      container,
      items,
      kind,
      sync: () => {
        const construction = this.current();
        for (const { id, matrix } of construction.poses) {
          const item = items.get(id);
          if (!item) continue;
          const pose = decomposeAffine(matrix);
          item.position.set(matrix.tx, matrix.ty);
          if (pose) item.rotation = pose.rotation;
        }
        after?.(view, construction);
      },
    };
    view.sync();
    this.views.add(view);
    container.on("destroyed", () => this.views.delete(view));
    return view;
  }

  /** Commit edits now (taps, cues). Returns the refusal, or undefined when published. */
  apply(edits: readonly ConstructionEdit[]): WorldRejected | undefined {
    const prepared = this.execution.prepare([{ world: this.world, edits }]);
    if (prepared instanceof WorldRejected) return prepared;
    const done = this.execution.commit(prepared);
    return done instanceof WorldRejected ? done : undefined;
  }

  /**
   * A grab as an engine transaction. `edits` turns the World's driver edit into construction edits
   * against the base the grab started from; a refusal at any preview is returned to the World
   * (it shows its own refusal mark) and to `refused`. Release commits only what was previewed.
   */
  grab(
    edits: (base: Construction, edit: DriverEdit, at: (id: string) => { x: number; y: number }) => readonly ConstructionEdit[] | WorldRejected,
    hooks: {
      refused?: (r: WorldRejected) => void;
      committed?: (base: Construction) => void;
      previewed?: (view: Construction) => void;
      /** an extra engine check on the staged candidate (e.g. collision overlap) */
      check?: (view: Construction) => WorldRejected | undefined;
      ended?: () => void;
    } = {},
  ): ProjectedGrab {
    const base = this.committed;
    let result: PreparedWorlds | WorldRejected | undefined;
    let last: WorldRejected | undefined;
    const at = (id: string) => {
      const m = base.poses.find((p) => p.id === id)?.matrix;
      return m ? { x: m.tx, y: m.ty } : { x: 0, y: 0 };
    };
    const restore = () => {
      this.preview = undefined;
      hooks.ended?.();
    };
    return {
      preview: (edit) => {
        if (this.committed !== base) result = new WorldRejected({ world: this.world, reason: "stale" });
        else {
          const change = edits(base, edit, at);
          result = change instanceof WorldRejected ? change : this.execution.prepare([{ world: this.world, edits: change }]);
          if (!(result instanceof WorldRejected) && hooks.check) {
            const staged = result.preview(this.world);
            const refused = staged && hooks.check(staged);
            if (refused) {
              this.execution.discard(result);
              result = refused;
            }
          }
        }
        if (result instanceof WorldRejected) {
          if (last?.reason !== result.reason || last.detail !== result.detail) hooks.refused?.(result);
          last = result;
          this.preview = undefined;
          return result;
        }
        last = undefined;
        this.preview = result.preview(this.world);
        if (this.preview) hooks.previewed?.(this.preview);
        return undefined;
      },
      commit: () => {
        const prepared = result;
        restore();
        if (!prepared) return new WorldRejected({ world: this.world, reason: "proposal" });
        if (prepared instanceof WorldRejected) return prepared;
        const done = this.execution.commit(prepared);
        if (done instanceof WorldRejected) {
          hooks.refused?.(done);
          return done;
        }
        hooks.committed?.(base);
      },
      restore,
    };
  }
}
