import { Effect } from "effect";
import { Circle, Container, Graphics, GraphicsPath, Text } from "pixi.js";
import type { SpatialWorld } from "./spatial-world";
import { makePath, PathRejected, type PathGeometry, type PathPoint } from "./path-geometry";
import { handle } from "./proof-marker";
import { surface } from "./surface";
import { editWorld, type WorldActor } from "./world";

const mint = 0x92dbc6;
const amber = 0xefbc7c;
const lilac = 0xcdb0f1;
const blue = 0x95b9dd;
const origin = { x: 0, y: 0 };

const polyline = (start: PathPoint, ...points: readonly PathPoint[]) => ({
  start,
  segments: points.map((to) => ({ kind: "line" as const, to })),
});

function label(parent: Container, text: string, x: number, y: number, fill = 0xc8d4d1) {
  return parent.addChild(
    new Text({
      text,
      position: { x, y },
      style: { fontFamily: "monospace", fontSize: 12, fill },
    }),
  );
}

function group(parent: Container, x: number, y: number) {
  return parent.addChild(new Container({ position: { x, y } }));
}

function filled(parent: Container, path: GraphicsPath, color: number) {
  return parent.addChild(
    surface(path, {
      fill: { color, alpha: 0.22 },
      outline: { color, width: 1.5 },
    }),
  );
}

function outline(parent: Container, geometry: PathGeometry, color: number) {
  const metric = geometry.in({ kind: "local" });
  if (metric instanceof PathRejected) return;
  const trace = new GraphicsPath();
  const steps = 72;
  for (let i = 0; i <= steps; i++) {
    const sample = metric.sample(
      { kind: "proportion", value: i / steps },
      geometry.spec.closed ? "wrap" : "reject",
    );
    if (sample instanceof PathRejected) return;
    if (i === 0) trace.moveTo(sample.position.x, sample.position.y);
    else trace.lineTo(sample.position.x, sample.position.y);
  }
  parent.addChild(surface(trace, { outline: { color, width: 1.5, alpha: 0.7 } }));
}

function derivedMarker(space: SpatialWorld, node: Container, color: number) {
  const tick = new Graphics().moveTo(-9, 0).lineTo(11, 0).stroke({
    color,
    width: 1,
    alpha: 0.7,
  });
  node.addChild(tick);
  const shape = new Graphics().circle(0, 0, 6).fill(0x121819).stroke({ color, width: 2 });
  shape.hitArea = new Circle(0, 0, 14);
  node.addChild(shape);
  space.bindGrab({ node, scope: node, point: origin }, shape);
}

const curve = makePath({
  start: { x: 0, y: 0 },
  segments: [
    { kind: "line", to: { x: 28, y: 0 } },
    {
      kind: "cubic",
      first: { x: 88, y: -118 },
      second: { x: 146, y: 104 },
      to: { x: 208, y: 0 },
    },
    { kind: "quadratic", control: { x: 254, y: -38 }, to: { x: 296, y: 18 } },
  ],
});
const trunk = makePath(polyline({ x: 0, y: 104 }, { x: 0, y: 56 }, { x: 184, y: 56 }));
const upper = makePath({
  start: { x: 184, y: 56 },
  segments: [{ kind: "quadratic", control: { x: 246, y: -24 }, to: { x: 306, y: 58 } }],
});
const lower = makePath(polyline({ x: 184, y: 56 }, { x: 306, y: 142 }));
const loop = makePath({
  start: { x: 0, y: 0 },
  segments: [
    {
      kind: "cubic",
      first: { x: 64, y: -92 },
      second: { x: 132, y: -92 },
      to: { x: 196, y: 0 },
    },
    {
      kind: "cubic",
      first: { x: 132, y: 92 },
      second: { x: 64, y: 92 },
      to: { x: 0, y: 0 },
    },
  ],
  closed: true,
});
const rigid = makePath({
  start: { x: 0, y: 0 },
  segments: [
    {
      kind: "quadratic",
      control: { x: 90, y: -112 },
      to: { x: 180, y: 0 },
    },
  ],
});

/** Path edits reuse the grab transaction and the shared attachment solve. */
export const runPathProof = (world: WorldActor) =>
  editWorld(world, (space) =>
    Effect.gen(function* () {
      if (
        curve instanceof PathRejected ||
        trunk instanceof PathRejected ||
        upper instanceof PathRejected ||
        lower instanceof PathRejected ||
        loop instanceof PathRejected ||
        rigid instanceof PathRejected
      )
        throw Error("path proof geometry");
      const root = yield* space.mount(() => new Container());
      label(root, "MIXED CURVE / DRAG ANCHORS OR CONTROL", -448, -262);
      label(root, "SHARED JUNCTION / DRAG", 52, -262);
      label(root, "CLOSED WRAP", 92, 34);
      label(root, "RIGID TWO-POINT / DRAG CONTROL", -448, 28);

      const frame = group(root, -382, -128);
      frame.rotation = -0.12;
      frame.scale.set(1.02, 0.82);
      outline(frame, curve, blue);
      const curvePath = yield* space.path(frame, curve.spec);
      const first = yield* space.pathAnchor(curvePath, {
        at: { kind: "proportion", value: 0.2 },
        policy: "clamp",
      });
      const second = yield* space.pathAnchor(curvePath, {
        at: { kind: "distance", value: 150 },
        policy: "reject",
      });
      const third = yield* space.pathAnchor(curvePath, {
        at: { kind: "proportion", value: 0.83 },
        policy: "clamp",
      });
      derivedMarker(space, first.node, mint);
      derivedMarker(space, second.node, amber);
      derivedMarker(space, third.node, lilac);
      const control = yield* space.pathControl(curvePath, { kind: "first", segment: 1 });
      derivedMarker(space, control, amber);
      handle(space, frame, origin, blue);

      const follower = group(root, -300, 54);
      filled(follower, new GraphicsPath().ellipse(0, 0, 18, 10), blue);
      handle(space, follower, origin, blue);
      yield* space.attach({ node: follower, scope: follower, point: { x: 24, y: 0 } }, first);

      const rig = group(root, -152, -8);
      filled(rig, new GraphicsPath().roundRect(-16, -12, 32, 24, 5), mint);
      const leaf = group(rig, 34, 0);
      filled(leaf, new GraphicsPath().circle(0, 0, 8), amber);
      handle(space, rig, origin, mint);
      yield* space.attach({ node: rig, scope: rig, point: { x: 24, y: 0 } }, second);
      const nested = group(root, -84, 78);
      filled(nested, new GraphicsPath().rect(-13, -9, 26, 18), lilac);
      yield* space.attach(handle(space, nested, origin, lilac), {
        node: leaf,
        scope: rig,
        point: origin,
      });

      const branchFrame = group(root, 80, -146);
      outline(branchFrame, trunk, blue);
      outline(branchFrame, upper, blue);
      outline(branchFrame, lower, blue);
      const junction = yield* space.junction(branchFrame, { x: 184, y: 56 });
      const trunkPath = yield* space.path(branchFrame, trunk.spec, { end: junction });
      const upperPath = yield* space.path(branchFrame, upper.spec, { start: junction });
      const lowerPath = yield* space.path(branchFrame, lower.spec, { start: junction });
      const trunkAnchor = yield* space.pathAnchor(trunkPath, {
        at: { kind: "proportion", value: 0.55 },
        policy: "clamp",
      });
      const upperAnchor = yield* space.pathAnchor(upperPath, {
        at: { kind: "proportion", value: 0.55 },
        policy: "clamp",
      });
      const lowerAnchor = yield* space.pathAnchor(lowerPath, {
        at: { kind: "proportion", value: 0.55 },
        policy: "clamp",
      });
      derivedMarker(space, trunkAnchor.node, mint);
      derivedMarker(space, upperAnchor.node, amber);
      derivedMarker(space, lowerAnchor.node, lilac);
      derivedMarker(space, junction.node, blue);
      const branchFollowers = [
        group(root, 148, -78),
        group(root, 262, -118),
        group(root, 264, 10),
      ] as const;
      const colors = [mint, amber, lilac] as const;
      for (const [i, node] of branchFollowers.entries()) {
        filled(node, new GraphicsPath().rect(-12, -8, 24, 16), colors[i]!);
        handle(space, node, origin, colors[i]!);
        yield* space.attach(
          { node, scope: node, point: { x: 22, y: 0 } },
          [trunkAnchor, upperAnchor, lowerAnchor][i]!,
        );
      }

      const loopFrame = group(root, 100, 156);
      outline(loopFrame, loop, blue);
      const loopPath = yield* space.path(loopFrame, loop.spec);
      const wrap = yield* space.pathAnchor(loopPath, {
        at: { kind: "proportion", value: 0.92 },
        policy: "wrap",
      });
      derivedMarker(space, wrap.node, lilac);
      const wrapFollower = group(root, 348, 178);
      filled(wrapFollower, new GraphicsPath().ellipse(0, 0, 16, 9), lilac);
      handle(space, wrapFollower, origin, lilac);
      yield* space.attach(
        { node: wrapFollower, scope: wrapFollower, point: { x: 22, y: 0 } },
        wrap,
      );
      const loopControl = yield* space.pathControl(loopPath, { kind: "first", segment: 0 });
      derivedMarker(space, loopControl, amber);

      const rigidFrame = group(root, -416, 174);
      outline(rigidFrame, rigid, blue);
      const rigidPath = yield* space.path(rigidFrame, rigid.spec);
      const rigidMetric = rigid.in({ kind: "local" });
      if (rigidMetric instanceof PathRejected) throw rigidMetric;
      const leftSample = rigidMetric.sample({ kind: "proportion", value: 0.27 }, "clamp");
      const rightSample = rigidMetric.sample({ kind: "proportion", value: 0.73 }, "clamp");
      if (leftSample instanceof PathRejected || rightSample instanceof PathRejected)
        throw Error("rigid");
      const barLength = Math.hypot(
        rightSample.position.x - leftSample.position.x,
        rightSample.position.y - leftSample.position.y,
      );
      const left = yield* space.pathAnchor(rigidPath, {
        at: { kind: "proportion", value: 0.27 },
        policy: "clamp",
      });
      const right = yield* space.pathAnchor(rigidPath, {
        at: { kind: "proportion", value: 0.73 },
        policy: "clamp",
      });
      derivedMarker(space, left.node, mint);
      derivedMarker(space, right.node, amber);
      const rigidBar = group(root, -330, 104);
      filled(rigidBar, new GraphicsPath().roundRect(0, -8, barLength, 16, 4), mint);
      yield* space.attach(handle(space, rigidBar, { x: 0, y: 0 }, amber), left);
      yield* space.attach(handle(space, rigidBar, { x: barLength, y: 0 }, amber), right);
      const rigidControl = yield* space.pathControl(rigidPath, { kind: "control", segment: 0 });
      derivedMarker(space, rigidControl, amber);
    }),
  );
