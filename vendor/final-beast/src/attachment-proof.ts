import { Effect } from "effect";
import { Circle, Container, Graphics, type PointData } from "pixi.js";
import type { Anchor } from "./attachment";
import type { SpatialWorld } from "./spatial-world";
import { editWorld, type WorldActor } from "./world";

function segment(color: number, end: PointData) {
  const scope = new Container();
  const line = new Graphics().moveTo(0, 0).lineTo(end.x, end.y).stroke({ color, width: 3 });
  scope.addChild(line);
  const endpoint = (point: PointData) => {
    const marker = new Graphics().circle(0, 0, 6).fill(0x121819).stroke({ color, width: 2 });
    marker.position.copyFrom(point);
    marker.hitArea = new Circle(0, 0, 12);
    scope.addChild(marker);
    const anchor: Anchor = { node: line, point, scope };
    return { anchor, marker };
  };
  return { scope, start: endpoint({ x: 0, y: 0 }), end: endpoint(end) };
}

function insert(
  space: SpatialWorld,
  color: number,
  end: PointData,
  at: PointData,
  rotation: number,
  parent?: Container,
) {
  return Effect.gen(function* () {
    const line = segment(color, end);
    line.scope.position.copyFrom(at);
    line.scope.rotation = rotation;
    yield* space.mount(() => line.scope, parent);
    space.bindGrab(line.start.anchor, line.start.marker);
    space.bindGrab(line.end.anchor, line.end.marker);
    return line;
  });
}

/** Browser evidence issues the same commands as any other construction. */
export const runAttachmentProof = (world: WorldActor, mode: "chain" | "loop") =>
  editWorld(world, (space) =>
    Effect.gen(function* () {
      const a = yield* insert(
        space,
        0x92dbc6,
        { x: 130, y: 0 },
        { x: -180, y: -42 },
        mode === "loop" ? 0 : -0.19,
      );
      const frame = yield* space.mount(() => {
        const node = new Container();
        node.position.set(-20, 30);
        if (mode === "chain") {
          node.rotation = -0.31;
          node.scale.set(0.92, 1.18);
        }
        return node;
      });
      const b = yield* insert(
        space,
        0xefbc7c,
        { x: 0, y: 95 },
        { x: 20, y: 22 },
        mode === "loop" ? 0 : -1,
        frame,
      );
      const c = yield* insert(
        space,
        0xa2bfff,
        { x: -130, y: -95 },
        { x: 100, y: 65 },
        mode === "loop" ? 0 : 2.6,
      );
      yield* space.attach(b.start.anchor, a.end.anchor);
      yield* space.attach(c.start.anchor, b.end.anchor);
      if (mode === "loop") {
        yield* space.attach(a.start.anchor, c.end.anchor);
      } else {
        const d = yield* insert(space, 0xdaafe9, { x: 40, y: -81 }, { x: 56, y: -16 }, 0.25);
        // The three existing scopes move to the new reference as one assembly.
        yield* space.attach(b.end.anchor, d.start.anchor);
      }
    }),
  );
