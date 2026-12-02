import { Effect } from "effect";
import { Container, GraphicsPath, Text } from "pixi.js";
import { handle } from "./proof-marker";
import { surface } from "./surface";
import { editWorld, type WorldActor } from "./world";

const mint = 0x92dbc6;
const amber = 0xefbc7c;
const lilac = 0xcdb0f1;
const blue = 0x95b9dd;
const origin = { x: 0, y: 0 };
const worldX = { kind: "world", coordinate: "x" } as const;
const worldY = { kind: "world", coordinate: "y" } as const;

function label(parent: Container, text: string, x: number, y: number, fill = 0xc8d4d1) {
  return parent.addChild(
    new Text({
      text,
      position: { x, y },
      style: { fontFamily: "monospace", fontSize: 13, fill },
    }),
  );
}

function group(parent: Container, x: number, y: number) {
  return parent.addChild(new Container({ position: { x, y } }));
}

function filled(parent: Container, path: GraphicsPath, color: number) {
  return parent.addChild(
    surface(path, {
      fill: { color, alpha: 0.26 },
      outline: { color, width: 1.5 },
    }),
  );
}

/** The canvas only manipulates existing geometry through the standard grab behaviour. */
export const runDistributionProof = (world: WorldActor) =>
  editWorld(world, (space) =>
    Effect.gen(function* () {
      const root = yield* space.mount(() => new Container());
      label(root, "FLEXIBLE / ROTATED LOCAL X", -310, -190);
      label(root, "FIXED WORLD X: -35, +110", 77, -190);
      label(root, "WORLD X / DISTRIBUTE ONCE", 77, 38);

      const frame = group(root, -255, -80);
      frame.rotation = Math.atan2(3, 4);
      frame.scale.set(1.25, 0.8);
      const rail = surface(new GraphicsPath().moveTo(-10, 0).lineTo(220, 0), {
        outline: { color: blue, width: 1, alpha: 0.43 },
      });
      frame.addChild(rail);

      const a = group(frame, 0, -64);
      filled(a, new GraphicsPath().circle(0, 0, 23), mint);
      const nested = group(frame, 92, 0);
      nested.rotation = -Math.PI / 5;
      nested.scale.set(0.7, 1.2);
      const b = group(nested, 0, 0);
      const text = label(b, "Text", -13, -24, amber);
      const c = group(frame, 184, 64);
      const inner = group(c, 0, 0);
      filled(inner, new GraphicsPath().rect(-19, -11, 38, 22), lilac);
      filled(group(inner, 22, 8), new GraphicsPath().poly([0, -12, 12, 1, 0, 10, -7, 3]), lilac);

      const support = group(root, -315, -170);
      filled(support, new GraphicsPath().rect(-10, -10, 20, 20), blue);
      const follower = group(root, -100, 26);
      filled(follower, new GraphicsPath().ellipse(0, 0, 14, 8), blue);
      const start = handle(space, a, origin, mint);
      const middle = handle(space, b, text.toLocal(origin, b), amber, text);
      const end = handle(space, c, origin, lilac, inner);
      yield* space.attach(handle(space, follower, origin, blue), {
        node: b,
        scope: b,
        point: { x: 34, y: 5 },
      });
      yield* space.linkAlignment(handle(space, support, origin, blue), start, worldY);
      yield* space.linkDistribution({
        anchors: [start, middle, end],
        axis: { kind: "local", coordinate: "x", frame },
        spacing: { kind: "equal" },
        references: [0, 2],
      });

      const bar = group(root, 155, -132);
      filled(bar, new GraphicsPath().rect(-12, -10, 100, 20), mint);
      const fixed = group(root, 215, -75);
      filled(fixed, new GraphicsPath().circle(0, 0, 16), amber);
      yield* space.linkDistribution({
        anchors: [
          handle(space, bar, origin, mint),
          handle(space, fixed, origin, amber),
          handle(space, bar, { x: 75, y: 0 }, lilac),
        ],
        axis: worldX,
        spacing: { kind: "fixed", gaps: [-35, 110] },
        references: [0, 2],
      });

      const once = [group(root, 106, 91), group(root, 132, 119), group(root, 252, 147)];
      const colors = [mint, amber, lilac];
      const anchors = once.map((node, i) => {
        const color = colors[i]!;
        filled(node, new GraphicsPath().rect(-12, -10, 24, 20), color);
        return handle(space, node, origin, color);
      });
      yield* space.distributeOnce({
        anchors,
        axis: worldX,
        spacing: { kind: "equal" },
        references: [0, 2],
      });
    }),
  );
