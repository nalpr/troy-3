import { Effect } from "effect";
import { Container, GraphicsPath, Text, type Texture } from "pixi.js";
import { mountPrepared } from "./prepared-composition";
import { handle } from "./proof-marker";
import { grid, linear, radial, repeat } from "./repetition";
import { paintSurface, surface } from "./surface";
import { image, pattern, type TextureAssets } from "./texture-assets";
import { editWorld, type WorldActor } from "./world";

const mint = 0x92dbc6;
const violet = 0xcfa7e9;
const gold = 0xefbc7c;
const ink = 0xe3ebdf;
const zero = { x: 0, y: 0 };

const tileUrl = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path fill="#203d3d" d="M0 0h24v24H0z"/>
    <path fill="#66aa9d" d="M0 0h12v12H0zM12 12h12v12H12z"/>
    <path fill="#efbc7c" d="M10 10h4v4h-4z"/>
  </svg>`,
)}`;

export const runSurfaceProof = (world: WorldActor) =>
  editWorld(world, (space) =>
    Effect.gen(function* () {
      const contour = new GraphicsPath().rect(-52, -27, 104, 54);
      const base = yield* space.mount(
        () =>
          new Container({
            position: { x: -90, y: -15 },
            rotation: -0.27,
          }),
      );
      const face = base.addChild(surface(contour, { fill: 0x3a776e }));
      const parent = yield* space.mount(
        () =>
          new Container({
            position: { x: 85, y: 34 },
            rotation: 0.24,
            scale: { x: 1, y: 0.8 },
          }),
      );
      const outlined = yield* space.mount(() => new Container(), parent);
      const edge = outlined.addChild(surface(contour, { outline: { color: violet, width: 2 } }));
      const text = yield* space.mount(() => new Container({ position: { x: 16, y: -75 } }));
      const type = text.addChild(
        new Text({
          text: "Text",
          anchor: { x: 0, y: 1 },
          style: { fontFamily: "monospace", fontSize: 23, fill: ink },
        }),
      );

      yield* space.attach(
        handle(space, outlined, { x: -52, y: 0 }, violet, edge),
        handle(space, base, { x: 52, y: 0 }, mint, face),
      );
      yield* space.attach(
        handle(space, text, zero, ink, type),
        handle(space, outlined, { x: 0, y: -27 }, violet, edge),
      );
      // Repaint after the anchors have been installed; the edge becomes thicker, not longer.
      paintSurface(edge, contour, { outline: { color: violet, width: 5 } });
      handle(space, base, { x: -52, y: 0 }, mint, face);
      handle(space, outlined, { x: 52, y: 0 }, violet, edge);
    }),
  );

function leaf(index: number, picture: Texture, tiled: Texture) {
  const node = new Container();
  const contour = new GraphicsPath().poly([-29, -23, 24, -23, 35, -9, 35, 22, -29, 22]);
  node.addChild(surface(contour, { fill: pattern(tiled) }));
  const outline = node.addChild(
    surface(contour, { outline: { color: mint, width: 1.6, alpha: 0.72 } }),
  );
  const sprite = image(picture, { anchor: 0.5 });
  sprite.position.set(42, -15);
  sprite.scale.set(0.58);
  node.addChild(sprite);
  const text = new Text({
    text: String(index + 1),
    style: { fontFamily: "monospace", fontSize: 13, fill: ink },
    anchor: 0.5,
  });
  text.position.set(42, 10);
  node.addChild(text);
  return { node, outline, sprite };
}

export const runRepetitionProof = (world: WorldActor, assets: TextureAssets) =>
  Effect.gen(function* () {
    const badgeSlots = yield* Effect.fromResult(
      grid({ x: -43, y: -29 }, { x: 84, y: 0 }, { x: 0, y: 59 }, 2, 2),
    );
    const orbit = yield* Effect.fromResult(
      radial(zero, {
        count: 4,
        radius: 174,
        start: 0,
        sweep: 2 * Math.PI,
        facing: "radial",
      }),
    );
    const line = yield* Effect.fromResult(linear({ x: -24, y: 0 }, { x: 24, y: 0 }, 3));
    let firstOutline: Container | undefined;
    let firstImage: Container | undefined;
    yield* mountPrepared(
      world,
      Effect.gen(function* () {
        const [picture, tiled] = yield* Effect.all(
          [assets.image(tileUrl), assets.pattern(tileUrl)],
          {
            concurrency: 2,
          },
        );
        return () => {
          // These placement plans are already validated; all factories return fresh nodes.
          const orbits = repeat(orbit, ({ index: section }) => {
            const tiles = repeat(badgeSlots, ({ index }) => {
              const tile = leaf(index, picture, tiled);
              if (section === 0 && index === 0) firstOutline = tile.outline;
              if (section === 0 && index === 3) firstImage = tile.sprite;
              return tile.node;
            });
            if (tiles._tag === "Failure") throw tiles.failure;
            return tiles.success.root;
          });
          if (orbits._tag === "Failure") throw orbits.failure;
          const glyphs = repeat(line, ({ index }) =>
            surface(new GraphicsPath().circle(0, 0, 3 + index), { fill: gold }),
          );
          if (glyphs._tag === "Failure") throw glyphs.failure;
          const group = new Container({ position: { x: -25, y: 0 }, rotation: 0.1 });
          group.addChild(glyphs.success.root);
          const root = new Container();
          root.addChild(orbits.success.root, group);
          return root;
        };
      }),
      {
        bind: (space, root) =>
          Effect.gen(function* () {
            const first = root.children[0]?.children[0];
            const link = root.children[1];
            if (!first || !link || !firstOutline || !firstImage)
              throw new Error("Missing proof geometry");
            handle(space, link, { x: -36, y: 0 }, gold);
            const outward = handle(space, link, { x: 69, y: -29 }, gold);
            // The outline vertex names the grid as its scope, not the radial parent.
            yield* space.attach(
              handle(space, first, { x: -29, y: -23 }, mint, firstOutline),
              outward,
            );
            handle(space, first, zero, mint, firstImage);
          }),
      },
    );
  });
