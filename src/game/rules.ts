/**
 * The two Divis rules that turn a drop into a structural edit. Headless (tested by `bun test`):
 * - SEAT: touching is not belonging. A loose div dropped on ITS OWN empty station is `attach`ed;
 *   anywhere else nothing is written (a touch only blushes, a wrong seat is refused by name).
 * - TRUTH: three relics standing inside ⟳ truth (`areaContains`) are lined up by the engine's
 *   `arrange` — aligned on y and equally distributed on x, persisted as edges, so they now move
 *   as one family.
 */
import { areaContains, constructionPoint, type Construction, type ConstructionEdit } from "../engine";
import { divs, type DivId } from "../world/lore";
import { stationOf, vaultAreas } from "../world/model";

const O = { x: 0, y: 0 };
export const SEAT_REACH = 48;
const at = (node: string, scope = node) => ({ node, scope, point: O });

export function seatedAt(c: Construction) {
  const by = new Map<string, string>();
  for (const e of c.document.edges) if (e.kind === "attachment" && e.b.node.startsWith("st-")) by.set(e.b.node, e.a.node);
  return by;
}

export type SeatVerdict =
  | Readonly<{ kind: "attach"; edit: ConstructionEdit; station: string }>
  | Readonly<{ kind: "wrong-seat"; station: string; owner: string }>
  | Readonly<{ kind: "touch"; others: readonly string[] }>
  | Readonly<{ kind: "none" }>;

/** What dropping loose div `id` here means. Seated divs never ask (their joints carry them). */
export function seatVerdict(c: Construction, id: DivId): SeatVerdict {
  const seats = seatedAt(c);
  if ([...seats.values()].includes(id)) return { kind: "none" };
  const p = constructionPoint(c, id, O);
  if (!p) return { kind: "none" };
  const own = stationOf(id);
  for (const d of divs) {
    const station = stationOf(d.id);
    if (station === "st-repeat") continue;
    const s = constructionPoint(c, station, O);
    if (!s || Math.hypot(p.x - s.x, p.y - s.y) > SEAT_REACH) continue;
    if (station === own && !seats.has(station))
      return { kind: "attach", station, edit: { kind: "attach", a: at(id), b: at(station, "loop") } };
    return { kind: "wrong-seat", station, owner: d.id };
  }
  const others = divs.filter((d) => d.id !== id && (() => {
    const q = constructionPoint(c, d.id, O);
    return q && Math.hypot(p.x - q.x, p.y - q.y) < 90;
  })()).map((d) => d.id);
  return others.length ? { kind: "touch", others } : { kind: "none" };
}

const truth = vaultAreas.find((a) => a.id === "truth")!;
export const inTruth = (c: Construction, id: string) => {
  const p = constructionPoint(c, id, O);
  return !!p && areaContains(truth, p);
};
const arranged = (c: Construction) => c.document.edges.some((e) => e.kind === "distribution");

/** Three loose relics in ⟳ truth → one `arrange` edit (aligned y, equal x, persisted). */
export function truthEdit(c: Construction, relics: readonly string[]): ConstructionEdit | undefined {
  if (arranged(c)) return;
  const inside = relics.filter((id) => inTruth(c, id));
  if (inside.length < 3) return;
  const three = inside
    .map((id) => ({ id, x: constructionPoint(c, id, O)!.x }))
    .sort((a, b) => a.x - b.x)
    .slice(0, 3)
    .map((r) => r.id);
  const anchors = three.map((id) => at(id));
  const y = { coordinate: "y" as const, kind: "world" as const };
  return {
    kind: "arrange",
    spec: {
      alignments: anchors.slice(1).map((b) => ({ a: anchors[0]!, b, axis: y })),
      distribution: { anchors, axis: { coordinate: "x", kind: "world" }, spacing: { kind: "fixed", gaps: 150 }, references: [0] },
      references: [anchors[0]!],
      persist: { alignments: true, distribution: true },
    },
  };
}
