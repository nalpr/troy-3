/** Small neon drawing helpers on Pixi Graphics + final-beast `repeat` for the floor grid. */
import { Container, Graphics, Text } from "pixi.js";
import { base, font } from "../style/tokens";

export function floor(w: number, h: number, step = 40, color = base.grid) {
  const g = new Graphics({ eventMode: "none" });
  for (let x = -w / 2; x <= w / 2; x += step) g.moveTo(x, -h / 2).lineTo(x, h / 2);
  for (let y = -h / 2; y <= h / 2; y += step) g.moveTo(-w / 2, y).lineTo(w / 2, y);
  g.stroke({ color, width: 1, alpha: 0.55 });
  return g;
}
export function frame(w: number, h: number, color: number) {
  const c = 18;
  const pts = [-w / 2 + c, -h / 2, w / 2, -h / 2, w / 2, h / 2 - c, w / 2 - c, h / 2, -w / 2, h / 2, -w / 2, -h / 2 + c];
  return new Graphics({ eventMode: "none" })
    .poly(pts, true)
    .fill({ color: base.void, alpha: 0.85 })
    .poly(pts, true)
    .stroke({ color, width: 14, alpha: 0.1 })
    .poly(pts, true)
    .stroke({ color, width: 2.5 });
}
export function glyph(text: string, color: number, size = 26) {
  const t = new Text({ text, style: { fontFamily: font.mono, fontSize: size, fill: color, fontWeight: "700" } });
  t.anchor.set(0.5);
  t.eventMode = "none";
  return t;
}
export const holder = (label: string) => new Container({ label });
