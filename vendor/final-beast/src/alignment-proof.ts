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

const label = (text: string, x: number, y: number) =>
  new Text({
    text,
    position: { x, y },
    style: { fontFamily: "monospace", fontSize: 13, fill: 0xc8d4d1 },
  });

function shape(parent: Container, x: number, y: number, color: number, width = 46) {
  const node = new Container({ position: { x, y } });
  node.addChild(
    surface(new GraphicsPath().rect(-width / 2, -16, width, 32), {
      fill: { color, alpha: 0.2 },
      outline: { color, width: 1.5 },
    }),
  );
  parent.addChild(node);
  return node;
}

/** Every proof action uses the same edit and gesture path as other constructions. */
export const runAlignmentProof = (world: WorldActor) =>
  editWorld(world, (space) =>
    Effect.gen(function* () {
      const root = yield* space.mount(() => new Container());
      root.addChild(
        label("LOCAL X LINK + ATTACHMENT", -301, -185),
        label("JOINT CONSTRAINT / TRY A TURN", 73, -185),
        label("WORLD Y / ALIGN ONCE", 73, 72),
      );

      // The frame supplies an axis; the two linked endpoints do not share it as a parent.
      const frame = new Container({
        position: { x: -285, y: -103 },
        rotation: Math.PI / 4,
        scale: { x: 1.2, y: 0.8 },
      });
      frame.addChild(
        surface(new GraphicsPath().moveTo(0, -42).lineTo(0, 42).moveTo(-8, 0).lineTo(8, 0), {
          outline: { color: blue, width: 1.5, alpha: 0.65 },
        }),
      );
      root.addChild(frame);
      handle(space, frame, origin, blue);
      const reference = shape(root, -130, -138, mint);
      const nested = new Container({
        position: { x: -242, y: 3 },
        rotation: -Math.PI / 6,
        scale: { x: 1, y: 0.8 },
      });
      root.addChild(nested);
      const moving = shape(nested, 0, 0, amber, 70);
      const follower = shape(root, -80, 10, lilac);
      yield* space.attach(handle(space, follower, origin, lilac), {
        node: moving,
        scope: moving,
        point: { x: 35, y: 0 },
      });
      yield* space.linkAlignment(
        handle(space, moving, origin, amber),
        handle(space, reference, origin, mint),
        { kind: "local", coordinate: "x", frame },
      );

      // These can translate together, but turning the long piece conflicts with
      // the link between its origin and the point attached to its right edge.
      const driver = shape(root, 127, -113, mint, 82);
      const fixedSpan = shape(root, 245, -113, lilac, 36);
      const grip = handle(space, driver, origin, mint);
      const end = handle(space, fixedSpan, origin, lilac);
      yield* space.attach(end, { node: driver, scope: driver, point: { x: 54, y: 0 } });
      yield* space.linkAlignment(end, grip, { kind: "world", coordinate: "y" });

      const onceReference = shape(root, 106, 129, mint);
      const onceMoving = shape(root, 210, 160, amber);
      yield* space.alignOnce(
        handle(space, onceMoving, origin, amber),
        handle(space, onceReference, origin, mint),
        { kind: "world", coordinate: "y" },
      );
    }),
  );
