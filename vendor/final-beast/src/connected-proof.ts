import { Effect, Result } from "effect";
import { Container, GraphicsPath, Text, type Texture } from "pixi.js";
import { coverageSurface, rectContour, seamedSurface, sharedShadow } from "./connected-surface";
import { gridOccupancy } from "./grid-occupancy";
import { mountPrepared } from "./prepared-composition";
import { handle } from "./proof-marker";
import { rectangleCoverage, type Face } from "./rect-coverage";
import { grid, linear, repeat } from "./repetition";
import { surface } from "./surface";
import { image, pattern, type TextureAssets } from "./texture-assets";
import type { WorldActor } from "./world";

const mint = 0x9ad6c0;
const ochre = 0xf5c081;
const lilac = 0xcdb0f1;
const dark = 0x090d11;
const zero = { x: 0, y: 0 };
const shadow = { offset: { x: 10, y: 12 }, fill: { color: dark, alpha: 0.85 } } as const;
const tileWidth = 44;
const tileHeight = 30;

const hatch = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12">
    <path fill="#2e625f" d="M0 0h12v12H0z"/>
    <path stroke="#4d8981" stroke-width="2" d="M-2 2L2 -2M-2 14L14 -2M10 14L14 10"/>
  </svg>`,
)}`;

const contour = (x: number, y: number, width: number, height: number) =>
  rectContour({ x, y, width, height });

function label(text: string, x: number, y: number, fill = 0xb7c8c8) {
  const node = new Text({ text, style: { fontFamily: "monospace", fontSize: 12, fill } });
  node.position.set(x, y);
  return node;
}

function value<A, E>(result: Result.Result<A, E>): A {
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}

/** Compose the same occupied cells into a ring, rendered with two independent treatments. */
function ring(faces: readonly Face[], tiled: Texture, merged: boolean) {
  const group = new Container();
  const union = value(rectangleCoverage(faces));
  if (merged) {
    group.addChild(
      sharedShadow(union, shadow),
      coverageSurface(union, { fill: pattern(tiled), outline: { color: mint, width: 1.4 } }),
    );
  } else {
    group.addChild(
      seamedSurface(
        faces.map((face, index) => ({
          contour: rectContour(face),
          treatment: {
            fill: index % 2 === 0 ? 0x3c8175 : 0x30675e,
            outline: { color: 0x173532, width: 2 },
          },
        })),
        shadow,
      ),
    );
  }
  return group;
}

function contactStrip(tiled: Texture, picture: Texture) {
  const root = new Container();
  root.addChild(label("PARTIAL  /  OVERLAP  /  GAP", 0, 68, ochre));
  const slots = value(grid(zero, { x: tileWidth, y: 0 }, { x: 0, y: tileHeight }, 5, 2));
  const owners = value(
    gridOccupancy([
      {
        owner: "first",
        cells: [
          { column: 0, row: 0 },
          { column: 0, row: 1 },
        ],
      },
      { owner: "second", cells: [{ column: 1, row: 0 }] },
      { owner: "overhang", cells: [{ column: 2, row: 1 }] },
      { owner: "island", cells: [{ column: 4, row: 0 }] },
    ]),
  );
  const occupancy = value(
    repeat(slots, ({ index }) => {
      const owner = owners.ownerAt({ column: index % 5, row: Math.floor(index / 5) });
      return surface(contour(1, 1, tileWidth - 2, tileHeight - 2), {
        ...(owner && { fill: { color: 0x805b43, alpha: 0.32 } }),
        outline: { color: 0x805b43, width: 1 },
      });
    }),
  );
  root.addChild(occupancy.root);
  // Visible contact is specified directly, not fitted into the occupied cells.
  root.addChild(
    seamedSurface(
      [
        {
          contour: contour(-9, 4, 61, 26),
          treatment: { fill: 0x96633e, outline: { color: ochre, width: 1 } },
        },
        {
          contour: contour(52, 17, 46, 32),
          treatment: { fill: 0xb8774c, outline: { color: ochre, width: 1 } },
        },
        {
          contour: contour(90, 27, 49, 28),
          treatment: { fill: pattern(tiled), outline: { color: mint, width: 1 } },
        },
      ],
      { offset: { x: 4, y: 6 }, fill: { color: dark, alpha: 0.85 } },
    ),
  );
  const island = seamedSurface(
    [
      {
        contour: new GraphicsPath().poly([157, 6, 211, 1, 217, 37, 166, 36]),
        treatment: { fill: 0x5a4b77, outline: { color: lilac, width: 1 } },
      },
    ],
    { offset: { x: 4, y: 6 }, fill: { color: dark, alpha: 0.85 } },
  );
  const inset = image(picture);
  inset.position.set(181, 13);
  inset.scale.set(1.2);
  island.addChild(inset);
  root.addChild(island);
  return { root, island };
}

export function runConnectedProof(world: WorldActor, assets: TextureAssets) {
  let seamed: Container | undefined;
  let seamless: Container | undefined;
  let strip: ReturnType<typeof contactStrip> | undefined;
  return mountPrepared(
    world,
    Effect.gen(function* () {
      const [tiled, picture] = yield* Effect.all([assets.pattern(hatch), assets.image(hatch)], {
        concurrency: 2,
      });
      const occupancy = value(
        gridOccupancy(
          Array.from({ length: 12 }, (_, index) => ({
            column: index % 4,
            row: Math.floor(index / 4),
          }))
            .filter(({ column, row }) => row !== 1 || column === 0 || column === 3)
            .map((cell, owner) => ({ owner, cells: [cell] })),
        ),
      );
      const faces = occupancy.cells.map(({ cell }) => ({
        x: cell.column * tileWidth,
        y: cell.row * tileHeight,
        width: tileWidth,
        height: tileHeight,
      }));
      const panels = value(linear({ x: -216, y: -106 }, { x: 246, y: 0 }, 2));
      return () => {
        const root = new Container();
        // A repeated slot wraps a complete surface assembly, not just a shape.
        const repeated = value(
          repeat(panels, ({ index }) => {
            const merged = index === 1;
            const panel = new Container();
            const plate = ring(faces, tiled, merged);
            panel.addChild(
              label(merged ? "SEAMLESS / SHARED SHADOW" : "VISIBLE SEAMS / TILE SHADOWS", 0, -25),
              plate,
            );
            // A second layer with its own silhouette and a textured insert.
            const ledge = surface(contour(13, 100, 150, 7), { fill: merged ? 0x527c78 : 0x3b6159 });
            const insert = image(picture);
            insert.position.set(145, 96);
            panel.addChild(ledge, insert);
            if (merged) seamless = panel;
            else seamed = panel;
            return panel;
          }),
        );
        strip = contactStrip(tiled, picture);
        strip.root.position.set(40, 65);
        // A native transformed parent exercises local-to-World conversion.
        const lowerFrame = new Container({ rotation: -0.08, scale: { x: 1.04, y: 0.96 } });
        lowerFrame.addChild(strip.root);
        root.addChild(repeated.root, lowerFrame);
        return root;
      };
    }),
    {
      bind: (space) =>
        Effect.gen(function* () {
          if (!seamed || !seamless || !strip) throw new Error("Connected proof not built");
          handle(space, seamed, { x: 0, y: 0 }, mint);
          handle(space, seamless, { x: 176, y: 0 }, mint);
          const plate = handle(space, seamless, { x: 13, y: 107 }, mint);
          const edge = handle(space, strip.root, { x: -9, y: 4 }, ochre);
          // A finite gap is separation, not an implicit attachment to the occupied cell.
          // This explicit link joins two authored points across different native spaces.
          yield* space.attach(edge, plate);
          handle(space, strip.root, { x: 96, y: 55 }, ochre);
          handle(space, strip.island, { x: 217, y: 37 }, lilac);
        }),
    },
  );
}
