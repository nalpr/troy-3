import { describe, expect, test } from "bun:test";
import { constructionPoint, movePathControl, pathControlPoint, WorldExecution, WorldRejected, type ConstructionEdit } from "../engine";
import { FORGE, forgeDocument, RING, ringDocument, relics, ritualSeat, VAULT, vaultDocument } from "../world/model";
import { levels, type Counters, type PlaceId } from "./levels";
import { makeProgress, progressDocument, PROGRESS } from "./progress";
import { seatVerdict, truthEdit } from "./rules";

const O = { x: 0, y: 0 };
const zero: Counters = { delivered: 0, exactRestores: 0, forgedRefused: 0, cuesLanded: 0, cuesRefused: 0 };
function open(id: string) {
  const x = WorldExecution.open([ringDocument(), forgeDocument(), vaultDocument(), progressDocument()]);
  if (x instanceof WorldRejected) throw x;
  const level = levels.find((l) => l.id === id)!;
  const p = x.prepareRestore(level.place, JSON.stringify(level.start()));
  if (p instanceof WorldRejected) throw p;
  x.commit(p);
  const read = (w: PlaceId) => x.read(w)!;
  const apply = (w: string, edits: ConstructionEdit[]) => {
    const p = x.prepare([{ world: w, edits }]);
    if (p instanceof WorldRejected) return p;
    const d = x.commit(p);
    return d instanceof WorldRejected ? d : undefined;
  };
  const moveTo = (w: string, id: string, to: { x: number; y: number }) => {
    const at = constructionPoint(read(w as PlaceId), id, O)!;
    return apply(w, [{ kind: "move", id, edit: { translate: { x: to.x - at.x, y: to.y - at.y } } }]);
  };
  const won = (c: Counters = zero) => level.won(read, c);
  return { x, read, apply, moveTo, won, level };
}
const drop = (g: ReturnType<typeof open>, id: "de" | "odivi" | "cudivi", station: string) => {
  expect(g.moveTo(RING, id, constructionPoint(g.read(RING), station, O)!)).toBeUndefined();
  const v = seatVerdict(g.read(RING), id);
  if (v.kind === "attach") expect(g.apply(RING, [v.edit])).toBeUndefined();
  return v;
};

describe("every level starts from a valid World document and is winnable; wrong moves are refused or don't win", () => {
  test("levels are well-formed", () => {
    expect(levels.length).toBe(9);
    for (const l of levels) expect(open(l.id).won()).toBe(false);
  });
  test("1 SEAT: touching is not belonging; the ✕ seat attaches", () => {
    const g = open("seat");
    expect(g.moveTo(RING, "de", { x: constructionPoint(g.read(RING), "lodivi", O)!.x - 30, y: constructionPoint(g.read(RING), "lodivi", O)!.y })).toBeUndefined();
    const touch = seatVerdict(g.read(RING), "de");
    expect(["touch", "wrong-seat"]).toContain(touch.kind);
    expect(g.won()).toBe(false);
    expect(drop(g, "de", "st-fail").kind).toBe("attach");
    expect(g.won()).toBe(true);
  });
  test("2 BEND: the violet horn is refused by DeDiVi's two joints; a red horn wins with the family riding", () => {
    const g = open("bend");
    const bend = (segment: number, by: { x: number; y: number }) => {
      const path = g.read(RING).document.paths[0]!;
      const from = pathControlPoint(path.spec, { kind: "control", segment })!;
      const spec = movePathControl(path.spec, { kind: "control", segment }, { x: from.x + by.x, y: from.y + by.y });
      if (!("segments" in spec)) throw spec;
      return g.apply(RING, [{ kind: "path", path: { ...path, spec } }]);
    };
    const refused = bend(0, { x: 60, y: -40 });
    expect(refused?.reason).toBe("relationship");
    expect(g.won()).toBe(false);
    expect(bend(1, { x: 70, y: 70 })).toBeUndefined();
    expect(g.won()).toBe(true);
  });
  test("3 WHOLE: a wrong seat is named; both own seats complete the loop", () => {
    const g = open("whole");
    expect(drop(g, "cudivi", "st-organize").kind).toBe("wrong-seat");
    expect(drop(g, "odivi", "st-organize").kind).toBe("attach");
    expect(g.won()).toBe(false);
    expect(drop(g, "cudivi", "st-prepare").kind).toBe("attach");
    expect(g.won()).toBe(true);
  });
  test("4/5 CARRY, SLALOM: the lane starts blocked; only an engine-reported delivery wins", () => {
    for (const id of ["carry", "slalom"]) {
      const g = open(id);
      const lane = (n: string) => Math.abs(constructionPoint(g.read(FORGE), n, O)!.y - 40) < 1;
      expect(lane("de")).toBe(true);
      if (id === "slalom") expect(lane("cudivi")).toBe(true);
      expect(g.won()).toBe(false);
      expect(g.won({ ...zero, delivered: 1 })).toBe(true);
    }
  });
  test("6 WANT: ⟳ truth reads 0.4 (no win); ♥ reads 1 (win)", () => {
    const g = open("want");
    expect(g.moveTo(VAULT, "lodivi", { x: -230, y: 160 })).toBeUndefined();
    expect(g.level.gauge!(g.read)).toContain("0.40");
    expect(g.won()).toBe(false);
    expect(g.moveTo(VAULT, "lodivi", { x: -190, y: -40 })).toBeUndefined();
    expect(g.won()).toBe(true);
  });
  test("7 RECORD: the forged document is refused whole; Σ≤1 + exact restore wins", () => {
    const g = open("record");
    expect(g.apply(VAULT, [{ kind: "area-policy", policy: "capped-sum" }])).toBeUndefined();
    const saved = g.x.export(VAULT) as string;
    expect(g.moveTo(VAULT, "tidivi", { x: 220, y: -40 })).toBeUndefined();
    const forged = JSON.parse(saved);
    forged.areas[0].intensity = 6.66;
    expect(g.x.prepareRestore(VAULT, JSON.stringify(forged))).toBeInstanceOf(WorldRejected);
    const p = g.x.prepareRestore(VAULT, saved);
    if (p instanceof WorldRejected) throw p;
    g.x.commit(p);
    expect(g.x.export(VAULT)).toBe(saved);
    expect(g.won({ ...zero, exactRestores: 1 })).toBe(true);
  });
  test("8 RITUAL: all seven at their seats wins", () => {
    const g = open("ritual");
    relics.slice(0, 6).forEach((r, i) => g.moveTo(VAULT, r.id, ritualSeat(i)));
    expect(g.won()).toBe(false);
    g.moveTo(VAULT, relics[6]!.id, ritualSeat(6));
    expect(g.won()).toBe(true);
  });
  test("9 TRIAD: two in truth do nothing; the third triggers a persisted arrange that moves as one", () => {
    const g = open("triad");
    const ids = relics.map((r) => r.id);
    expect(truthEdit(g.read(VAULT), ids)).toBeUndefined();
    expect(g.moveTo(VAULT, "odivi", { x: -230, y: 160 })).toBeUndefined();
    const edit = truthEdit(g.read(VAULT), ids)!;
    expect(edit.kind).toBe("arrange");
    expect(g.apply(VAULT, [edit])).toBeUndefined();
    expect(g.won()).toBe(true);
    const ys = ["odivi", "cudivi", "de"].map((id) => constructionPoint(g.read(VAULT), id, O)!.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(1e-6);
    const before = constructionPoint(g.read(VAULT), "de", O)!;
    expect(g.moveTo(VAULT, "odivi", { x: -230, y: 120 })).toBeUndefined();
    const after = constructionPoint(g.read(VAULT), "de", O)!;
    expect(Math.abs(after.y - before.y)).toBeGreaterThan(30); // the family moved together
  });
  test("progress is a World document: cleared levels + cursor survive export/restore; a corrupt save is refused whole", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const g = open("seat");
    const p = makeProgress(g.x, storage);
    expect(p.unlocked(1)).toBe(false);
    p.clear("seat");
    p.goto(1);
    expect(p.unlocked(1)).toBe(true);
    const h = open("seat");
    const q = makeProgress(h.x, storage);
    expect(q.load()).toBeUndefined();
    expect(q.cleared("seat") && q.current() === 1).toBe(true);
    store.set([...store.keys()][0]!, '{"id":"progress","nodes":[{"id":"cursor"}]}');
    const k = open("seat");
    const r = makeProgress(k.x, storage);
    expect(r.load()).toBeInstanceOf(WorldRejected);
    expect(r.current()).toBe(0);
    expect(k.read(PROGRESS as never)).toBeDefined();
  });
});
