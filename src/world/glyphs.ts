import { Container, GraphicsPath, Text } from "pixi.js";
import { surface } from "../engine";
import { base, font, neon } from "../style/tokens";

/**
 * The Divis as neon glyph monsters (ported from Troy 2's divis/glyphs.ts, which follows Nima's
 * Drive lore: "Seven Monsters: Design Language Sheet", "Character & Geometry Decisions").
 * Geometric, a bit scary, no hands or legs, one colour each. Every part is a final-beast `surface`.
 * `face` is the part that reacts (feelings, taps).
 */
export const glyphColor: Record<string, number> = {
  dedivi: neon.violet, // purple — evil tutor, truths
  lodivi: neon.red, // red — desire
  "odivi-carrier": neon.acid, // green — carrier, loyalty
  cudivi: neon.cyan, // teal — cutting, making
  divis: neon.magenta, // purple maker
  de: 0xf2dcb0, // beige — failure that rights itself
  odivi: neon.amber, // orange — organization, provision
  tidivi: 0x3fa9ff, // blue — technology, observation
};
export const instinct: Record<string, string> = { look: "◉", want: "♥", organize: "▤", prepare: "✂", print: "⎙", fail: "✕", give: "◫", repeat: "⟳" };

const P = (pts: number[]) => new GraphicsPath().poly(pts, true);
const spikes = (n: number, r: number, q: number, rot = -Math.PI / 2) =>
  Array.from({ length: n * 2 }, (_, i) => {
    const a = rot + (i * Math.PI) / n;
    const d = i % 2 ? q : r;
    return [Math.cos(a) * d, Math.sin(a) * d];
  }).flat();
const zig = (x0: number, x1: number, y: number, h: number, n: number) => {
  const pts: number[] = [];
  for (let k = 0; k <= n; k++) pts.push(x0 + ((x1 - x0) * k) / n, y + (k % 2 ? h : 0));
  return pts;
};

/** One part: a dark plate with a neon rim plus its halo (the glow). */
function part(contour: GraphicsPath, color: number, fill = 0.14, width = 3.5) {
  const c = new Container({ eventMode: "none" });
  c.addChild(
    surface(contour, { outline: { color, width: width * 5, alpha: 0.12, join: "miter" } }),
    surface(contour, { fill: { color: base.void }, outline: { color, width, join: "miter" } }),
  );
  if (fill) c.addChild(surface(contour, { fill: { color, alpha: fill } }));
  return c;
}
const solid = (contour: GraphicsPath, color: number) => surface(contour, { fill: { color } });
const lines = (contour: GraphicsPath, color: number, width = 3) => surface(contour, { outline: { color, width, join: "miter", cap: "square" } });

export function monster(id: string) {
  const color = glyphColor[id] ?? neon.magenta;
  const root = new Container({ eventMode: "none" });
  const face = new Container({ eventMode: "none" });
  switch (id) {
    case "lodivi": {
      // a spiked crown of desire around a jaw that opens, layered teeth
      root.addChild(part(P(spikes(9, 92, 64)), color));
      face.addChild(part(P([-52, -6, 0, -34, 52, -6, 40, 40, 0, 58, -40, 40]), color, 0.05, 3));
      face.addChild(lines(new GraphicsPath().poly(zig(-46, 46, -4, 16, 8), false), color, 3), lines(new GraphicsPath().poly(zig(-38, 38, 42, -14, 6), false), color, 3));
      face.addChild(solid(P([-40, -48, -18, -40, -36, -30]), color), solid(P([40, -48, 18, -40, 36, -30]), color));
      break;
    }
    case "tidivi": {
      // a hex body under one huge indexed eye that turns
      root.addChild(part(new GraphicsPath().regularPoly(0, 34, 70, 6, Math.PI / 6), color));
      root.addChild(solid(P([-60, -30, -78, -96, -34, -54]), color), solid(P([60, -30, 78, -96, 34, -54]), color));
      face.y = -26;
      face.addChild(part(new GraphicsPath().circle(0, 0, 54), color, 0.06));
      face.addChild(part(new GraphicsPath().circle(0, 0, 26), color, 0.4, 3), solid(new GraphicsPath().rect(-4, -44, 8, 22), color));
      break;
    }
    case "dedivi": {
      // horned evil tutor; the face reverses (truths)
      root.addChild(part(P([-74, 46, -88, -78, -36, -28, 0, -96, 36, -28, 88, -78, 74, 46, 0, 92]), color));
      face.addChild(solid(P([-48, -4, -12, 8, -40, 22]), color), solid(P([48, -4, 12, 8, 40, 22]), color));
      face.addChild(lines(new GraphicsPath().poly(zig(-44, 44, 44, 12, 8), false), color, 3));
      break;
    }
    case "odivi": {
      // castle of compartments: towers, a sliding drawer
      root.addChild(part(P([-78, 92, -78, -40, -60, -40, -60, -86, -32, -86, -32, -40, 32, -40, 32, -86, 60, -86, 60, -40, 78, -40, 78, 92]), color));
      root.addChild(solid(new GraphicsPath().rect(-34, -12, 18, 18), color), solid(new GraphicsPath().rect(16, -12, 18, 18), color));
      face.addChild(part(new GraphicsPath().rect(-56, 30, 112, 40), color, 0.25, 3), solid(new GraphicsPath().rect(-12, 46, 24, 6), color));
      break;
    }
    case "odivi-carrier": {
      // an opening shell (the face) over a loyal carrier base with a slot for cargo
      root.addChild(part(P([-84, 30, 84, 30, 64, 88, -64, 88]), color));
      root.addChild(solid(new GraphicsPath().rect(-40, 50, 18, 12), color), solid(new GraphicsPath().rect(22, 50, 18, 12), color));
      face.addChild(part(new GraphicsPath().moveTo(-84, 24).lineTo(-64, -50).lineTo(-20, -86).lineTo(20, -86).lineTo(64, -50).lineTo(84, 24).closePath(), color));
      face.addChild(lines(new GraphicsPath().moveTo(-50, -10).lineTo(0, -60).lineTo(50, -10), color, 2.5));
      break;
    }
    case "cudivi": {
      // shark-like cutter: a fin and two chomping rows of teeth
      root.addChild(part(P([-92, 20, -40, -40, -10, -96, 10, -44, 92, -10, 70, 70, -70, 70]), color));
      root.addChild(solid(P([30, -22, 50, -10, 30, -4]), color));
      face.addChild(lines(new GraphicsPath().poly(zig(-64, 64, 14, 22, 10), false), color, 3.5), lines(new GraphicsPath().poly(zig(-58, 58, 56, -20, 9), false), color, 3.5));
      break;
    }
    case "de": {
      // the wobbling egg that rights itself, two stalk eyes
      root.addChild(part(new GraphicsPath().poly([-58, 84, -78, 10, -46, -60, 0, -84, 46, -60, 78, 10, 58, 84], true), color));
      face.addChild(part(new GraphicsPath().circle(-26, -36, 16), color, 0.5, 2.5), part(new GraphicsPath().circle(28, -28, 12), color, 0.5, 2.5));
      face.addChild(lines(new GraphicsPath().moveTo(-24, 30).lineTo(-6, 22).lineTo(12, 34).lineTo(28, 26), color, 3));
      break;
    }
    default: {
      // DiViS the maker: an isometric cube with one eye and a print slot
      root.addChild(part(P([0, -96, 84, -48, 84, 52, 0, 100, -84, 52, -84, -48]), color));
      root.addChild(lines(new GraphicsPath().moveTo(-84, -48).lineTo(0, 0).lineTo(84, -48).moveTo(0, 0).lineTo(0, 100), color, 2));
      root.addChild(solid(P([0, -70, 30, -52, 0, -34, -30, -52]), color), solid(P([-40, 70, -40, -50, -25, -50]), color), solid(P([40, 70, 40, -50, 25, -50]), color));
      face.addChild(part(new GraphicsPath().rect(-54, 30, 40, 14), color, 0.4, 2.5), part(new GraphicsPath().rect(14, 30, 40, 14), color, 0.4, 2.5));
      root.addChild(solid(P([-70, -110, -54, -60, -86, -66]), color), solid(P([70, -110, 54, -60, 86, -66]), color));
    }
  }
  root.addChild(face);
  return { root, face, color };
}

