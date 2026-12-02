/**
 * The three places as renderer-free final-beast World documents. Everything here is headless:
 * tests run it under `bun test` with no Pixi, and the pages project it (kit/projection.ts).
 */
import {
  emptyWorld,
  makePath,
  PathRejected,
  transformAt,
  type Area,
  type PathSpec,
  type WorldDocument,
  type WorldNode,
} from "../engine";
import { divs, loop, type DivId } from "./lore";

export const RING = "ring";
export const FORGE = "forge";
export const VAULT = "vault";

const at = (node: string, scope = node, point = { x: 0, y: 0 }) => ({ node, scope, point });
const node = (id: string, kind: string, x: number, y: number, parent: string | null = null): WorldNode => ({
  id,
  kind,
  parent,
  pose: transformAt(x, y),
});

// ---------------------------------------------------------------- RING (home): the operating loop
/** A closed devil-ring: four quadratic arcs whose controls are the four horns you drag. */
export const R = 250;
export const ringSpec: PathSpec = {
  start: { x: 0, y: -R },
  closed: true,
  segments: [
    { kind: "quadratic", control: { x: R, y: -R }, to: { x: R, y: 0 } },
    { kind: "quadratic", control: { x: R, y: R }, to: { x: 0, y: R } },
    { kind: "quadratic", control: { x: -R, y: R }, to: { x: -R, y: 0 } },
    { kind: "quadratic", control: { x: -R, y: -R }, to: { x: 0, y: -R } },
  ],
};
/** Stations ride the loop by proportion: REPEAT sits on the seam, LOOK comes first after it. */
export const stationId = (step: string) => `st-${step}`;
export const stationAt = (i: number) => ((i + 1) % loop.length) / loop.length;
/** DeDiVi's two faces hold two points on the first arc by DISTANCE from the seam (the lock). */
export const FACES = [26, 118] as const;
/** Who sits where at the start. De (failure) starts loose; its seat is FAIL. DeDiVi guards the lock. */
export const seated: readonly DivId[] = ["tidivi", "lodivi", "odivi", "cudivi", "divis", "odivi-carrier"];
export const DE_START = { x: 30, y: 40 };
export const DE_SEAT = stationId("fail");

function faces(spec: PathSpec) {
  const metric = makePath(spec);
  if (metric instanceof PathRejected) throw metric;
  const local = metric.in({ kind: "local" });
  if (local instanceof PathRejected) throw local;
  return FACES.map((d) => {
    const s = local.sample({ kind: "distance", value: d }, "reject");
    if (s instanceof PathRejected) throw s;
    return s.position;
  });
}

export const stationOf = (id: DivId) => stationId(divs.find((d) => d.id === id)!.step);
export type RingSetup = Readonly<{ loose?: readonly Readonly<{ id: DivId; x: number; y: number }>[]; deSeated?: boolean }>;

/** The ring as a level wants it: some divs loose (holes in the music), De seated or not. */
export function ringDocument(setup: RingSetup = {}): WorldDocument {
  const loose = new Map((setup.loose ?? []).map((l) => [l.id, l] as const));
  const [a, b] = faces(ringSpec) as [{ x: number; y: number }, { x: number; y: number }];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const metric = makePath(ringSpec) as Exclude<ReturnType<typeof makePath>, PathRejected>;
  const local = metric.in({ kind: "local" }) as Exclude<ReturnType<typeof metric.in>, PathRejected>;
  const pos = (step: string) => {
    const s = local.sample({ kind: "proportion", value: stationAt(loop.indexOf(step as never)) }, "wrap");
    return s instanceof PathRejected ? { x: 0, y: 0 } : s.position;
  };
  return {
    ...emptyWorld(RING),
    nodes: [
      node("loop", "loop", 0, 0),
      ...seated.map((id) => {
        const p = loose.get(id) ?? pos(divs.find((d) => d.id === id)!.step);
        return node(id, "div", p.x, p.y);
      }),
      node("dedivi", "lock", mid.x, mid.y),
      setup.deSeated ? node("de", "div", pos("fail").x, pos("fail").y) : node("de", "div", DE_START.x, DE_START.y),
    ],
    paths: [
      {
        frame: "loop",
        spec: ringSpec,
        anchors: [
          ...loop.map((step, i) => ({ id: stationId(step), at: { kind: "proportion" as const, value: stationAt(i) }, policy: "wrap" as const })),
          ...FACES.map((d, i) => ({ id: `face-${i}`, at: { kind: "distance" as const, value: d }, policy: "reject" as const })),
        ],
      },
    ],
    edges: [
      ...seated.filter((id) => !loose.has(id)).map((id) => ({ kind: "attachment" as const, a: at(id), b: at(stationOf(id), "loop") })),
      ...(setup.deSeated ? [{ kind: "attachment" as const, a: at("de"), b: at(DE_SEAT, "loop") }] : []),
      // the Evil Tutor: ONE rigid body, TWO joints. An arc reshape that changes their gap is refused.
      { kind: "attachment" as const, a: at("dedivi", "dedivi", { x: a.x - mid.x, y: a.y - mid.y }), b: at("face-0", "loop") },
      { kind: "attachment" as const, a: at("dedivi", "dedivi", { x: b.x - mid.x, y: b.y - mid.y }), b: at("face-1", "loop") },
    ],
    entrances: [
      // Doors are ordinary objects in the document: they ride the loop with their div.
      { id: "door-vault", object: "tidivi", destination: VAULT, point: { x: 0, y: -26 }, focus: { x: 0, y: 0 }, zoom: 1, radius: 70, apertureRadius: 26 },
      { id: "door-forge", object: "divis", destination: FORGE, point: { x: 0, y: 37 }, focus: { x: 0, y: 0 }, zoom: 1, radius: 70, apertureRadius: 26 },
    ],
  };
}

// ---------------------------------------------------------------- FORGE: motion that stops on collision
export const ARENA = { w: 820, h: 520 } as const;
export const CARRIER_START = { x: -300, y: 40 } as const;
export const SHELF = { x: 330, y: 40 } as const;
export const DE_POST = { x: 40, y: 40 } as const;
export const SPEED = 300;

export const CU_PARK = { x: -250, y: -170 } as const;
export type ForgeSetup = Readonly<{ de?: Readonly<{ x: number; y: number }>; cudivi?: Readonly<{ x: number; y: number }> }>;
/** The forge as a level wants it: where De and cudivi stand (in the lane = in the way). */
export function forgeDocument(setup: ForgeSetup = {}): WorldDocument {
  const de = setup.de ?? DE_POST;
  const cu = setup.cudivi ?? CU_PARK;
  return {
    ...emptyWorld(FORGE),
    nodes: [
      node("carrier", "odivi-carrier", CARRIER_START.x, CARRIER_START.y),
      node("print", "print", CARRIER_START.x, CARRIER_START.y - 58),
      node("de", "de", de.x, de.y),
      node("cudivi", "cudivi", cu.x, cu.y),
      node("shelf", "odivi", SHELF.x, SHELF.y),
      node("pillar", "pillar", 40, -170),
    ],
    // the carrier carries the print: a joint, so the solver moves it and blocking sweeps it too
    edges: [{ kind: "attachment", a: at("print"), b: at("carrier", "carrier", { x: 0, y: -58 }) }],
  };
}

const wall = (id: string, x: number, y: number, hw: number, hh: number) => ({
  id, space: { kind: "world" }, center: { x, y }, shape: { kind: "box", halfWidth: hw, halfHeight: hh }, participation: "block", category: 1, mask: 1,
});
const body = (id: string, r: number) => ({
  id, space: { kind: "node", node: id }, center: { x: 0, y: 0 }, shape: { kind: "circle", radius: r }, participation: "block", category: 1, mask: 1,
});
export const forgeColliders = {
  world: FORGE,
  version: 1,
  colliders: [
    body("carrier", 44),
    body("print", 22),
    body("de", 46),
    body("cudivi", 46),
    { ...wall("shelf", 0, 0, 46, 80), space: { kind: "node", node: "shelf" } },
    { ...wall("pillar", 0, 0, 34, 70), space: { kind: "node", node: "pillar" } },
    wall("wall-n", 0, -ARENA.h / 2 - 10, ARENA.w / 2 + 20, 10),
    wall("wall-s", 0, ARENA.h / 2 + 10, ARENA.w / 2 + 20, 10),
    wall("wall-w", -ARENA.w / 2 - 10, 0, 10, ARENA.h / 2 + 20),
    wall("wall-e", ARENA.w / 2 + 10, 0, 10, ARENA.h / 2 + 20),
  ],
} as const;
export const forgeSimulation = { id: "forge.carry", version: 1, fixedStepMs: 16, maxStepsPerAdvance: 15 } as const;
export const forgeMotion = {
  id: "forge.carrier",
  version: 1,
  participants: [{ node: "carrier", space: { kind: "world" }, velocity: { x: 0, y: 0 }, acceleration: { x: 0, y: 0 }, maxSpeed: SPEED }],
} as const;

// ---------------------------------------------------------------- VAULT: Areas, Lenses, documents, timed commands
export const vaultAreas: readonly Area[] = [
  { id: "want", label: "♥", shape: { kind: "ellipse", x: -170, y: -50, rx: 200, ry: 150 }, intensity: 1, edge: "inclusive" },
  { id: "watch", label: "◉", shape: { kind: "ellipse", x: 150, y: -70, rx: 210, ry: 160 }, intensity: 0.6, edge: "inclusive" },
  { id: "truth", label: "⟳", shape: { kind: "rect", x: 0, y: 160, width: 560, height: 150 }, intensity: 0.4, edge: "exclusive" },
];
export const relics: readonly { id: DivId; x: number; y: number }[] = [
  { id: "lodivi", x: -310, y: -170 },
  { id: "dedivi", x: 0, y: -230 },
  { id: "tidivi", x: 310, y: -180 },
  { id: "odivi-carrier", x: 330, y: 170 },
  { id: "de", x: 120, y: 220 },
  { id: "cudivi", x: -120, y: 220 },
  { id: "odivi", x: -330, y: 160 },
];
export const ALTAR = { x: 0, y: 0, r: 46 } as const;
/** The ritual: one timed headless command per div, each walking it to its seat around the altar. */
export const ritualSeat = (i: number) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / relics.length;
  return { x: Math.cos(a) * 150, y: Math.sin(a) * 150 };
};
export const ritualGrant = { world: VAULT, nodes: relics.map((r) => r.id) };
export const ritualScore = {
  id: "vault.ritual",
  version: 1,
  initial: "idle",
  requires: ["construction", "expression"],
  states: [
    { id: "idle", on: { PLAY: "ritual" } },
    {
      id: "ritual",
      on: { STOP: "idle" },
      phrase: { done: "idle", interval: 2400, count: 1, cues: relics.map((_, i) => ({ at: 1 + i * 300, action: `seat-${i}` })) },
    },
  ],
} as const;

export function vaultDocument(): WorldDocument {
  return {
    ...emptyWorld(VAULT),
    nodes: relics.map((r) => node(r.id, "div", r.x, r.y)),
    areas: vaultAreas,
    areaPolicy: "strongest",
  };
}

/** DeDiVi's forgery: a saved document with one lie in it. The engine must refuse it whole. */
export function forge(text: string): string {
  const doc = JSON.parse(text) as WorldDocument;
  return JSON.stringify({ ...doc, areas: doc.areas.map((a, i) => (i === 0 ? { ...a, intensity: 6.66 } : a)) });
}

// ---------------------------------------------------------------- the loop's score (music)
export const BEAT = 320;
export const loopScore = {
  id: "ring.loop",
  version: 1,
  initial: "idle",
  requires: ["expression"],
  states: [
    { id: "idle", on: { PLAY: "loop" } },
    {
      id: "loop",
      on: { STOP: "idle" },
      phrase: { done: "idle", interval: BEAT * loop.length, count: 32, cues: loop.map((step, i) => ({ at: 1 + i * BEAT, action: step })) },
    },
  ],
} as const;
