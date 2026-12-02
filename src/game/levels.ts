/**
 * THE GAME — nine small levels over the one World. Each level teaches one engine idea, starts from
 * its own World document (loaded through the engine's validated restore), and is WON only when the
 * engine itself says so: an `attachment` edge exists, every joint still holds on a reshaped path,
 * motion reports the carrier×shelf contact, `evaluateArea` reads 1, a restore is byte-exact, timed
 * commands landed every relic, an `arrange` was persisted. Headless: `bun test` plays every level.
 */
import {
  areaContains,
  constructionPoint,
  evaluateArea,
  pathControlPoint,
  type Construction,
  type WorldDocument,
} from "../engine";
import { divs } from "../world/lore";
import {
  FORGE,
  forgeDocument,
  RING,
  ringDocument,
  ringSpec,
  relics,
  ritualSeat,
  stationOf,
  VAULT,
  vaultAreas,
  vaultDocument,
  type RingSetup,
} from "../world/model";
import { seatedAt } from "./rules";

const O = { x: 0, y: 0 };
export type PlaceId = typeof RING | typeof FORGE | typeof VAULT;
/** Engine-reported counts since the level started (motion contacts, restores, cues). */
export type Counters = Readonly<{ delivered: number; exactRestores: number; forgedRefused: number; cuesLanded: number; cuesRefused: number }>;
export type Read = (world: PlaceId) => Construction;
/** A place in the level's world: a node or anchor id, a horn (path control), or a point. */
export type Target = Readonly<{ id: string } | { horn: number } | { point: Readonly<{ x: number; y: number }> }>;
export type Ghost =
  | Readonly<{ kind: "drag"; from: Target; to: Target }>
  | Readonly<{ kind: "tap"; at: Target }>
  | Readonly<{ kind: "button"; button: string }>;

export type Level = Readonly<{
  id: string;
  place: PlaceId;
  name: string;
  sigil: string;
  /** the engine names this level is built on (shown on the card, mapped in the catalog) */
  teaches: readonly string[];
  /** one line, glyph-first */
  goal: string;
  start: () => WorldDocument;
  won: (read: Read, c: Counters) => boolean;
  /** the first moves, shown by the ghost hand */
  ghost: readonly Ghost[];
  /** refusal head → what to try (the engine's own reason picks the advice) */
  advice: Readonly<Record<string, string>>;
  /** a live engine reading shown on the card (e.g. an Area reading) */
  gauge?: (read: Read) => string;
}>;

const near = (a: { x: number; y: number } | undefined, b: { x: number; y: number } | undefined, eps = 0.5) =>
  !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) <= eps;
const allHeld = (c: Construction) =>
  [...seatedAt(c)].every(([station, who]) => near(constructionPoint(c, who, O), constructionPoint(c, station, O)));
const ring = (setup: RingSetup) => () => ringDocument(setup);
const lodiviReading = (c: Construction) =>
  evaluateArea(vaultAreas, constructionPoint(c, "lodivi", O) ?? O, c.document.areaPolicy);

export const levels: readonly Level[] = [
  {
    id: "seat",
    place: RING,
    name: "SEAT",
    sigil: "✕",
    teaches: ["attach (ConstructionEdit)", "constructionPoint"],
    goal: "De → ✕",
    start: ring({}),
    won: (read) => seatedAt(read(RING)).get(stationOf("de")) === "de",
    ghost: [{ kind: "drag", from: { id: "de" }, to: { id: stationOf("de") } }],
    advice: { touch: "touching ≠ belonging · the empty ✕ seat", seat: "one seat each · De's is ✕" },
  },
  {
    id: "bend",
    place: RING,
    name: "BEND",
    sigil: "〰",
    teaches: ["movePathControl", "path anchors (proportion)", "attachment joints"],
    goal: "drag a red horn · the family rides",
    start: ring({ deSeated: true }),
    won: (read) => {
      const c = read(RING);
      const spec = c.document.paths[0]!.spec;
      const moved = [1, 2, 3].some((i) => {
        const a = pathControlPoint(spec, { kind: "control", segment: i });
        const b = pathControlPoint(ringSpec, { kind: "control", segment: i });
        return a && b && Math.hypot(a.x - b.x, a.y - b.y) > 24;
      });
      return moved && allHeld(c) && seatedAt(c).size === 7;
    },
    ghost: [{ kind: "drag", from: { horn: 1 }, to: { point: { x: 330, y: 330 } } }],
    advice: { relationship: "⛓ violet = DeDiVi's lock · bend a red horn" },
  },
  {
    id: "whole",
    place: RING,
    name: "WHOLE",
    sigil: "⟳",
    teaches: ["attach", "behavior timeline (score)"],
    goal: "fill the holes · ▤ ✂",
    start: ring({ deSeated: true, loose: [{ id: "odivi", x: -70, y: -50 }, { id: "cudivi", x: 80, y: -40 }] }),
    won: (read) => seatedAt(read(RING)).size === 7,
    ghost: [
      { kind: "drag", from: { id: "odivi" }, to: { id: stationOf("odivi") } },
      { kind: "drag", from: { id: "cudivi" }, to: { id: stationOf("cudivi") } },
    ],
    advice: { seat: "follow the sigil · ▤ oDivi · ✂ cudivi", touch: "touching ≠ belonging · find its sigil" },
  },
  {
    id: "carry",
    place: FORGE,
    name: "CARRY",
    sigil: "⎙",
    teaches: ["simulation (fixed step)", "motion", "collision blocking (Rapier)"],
    goal: "⎙ → shelf · clear the lane",
    start: () => forgeDocument(),
    won: (_r, c) => c.delivered >= 1,
    ghost: [
      { kind: "drag", from: { id: "de" }, to: { point: { x: 40, y: 190 } } },
      { kind: "tap", at: { id: "carrier" } },
    ],
    advice: { collision: "⊘ something is in the lane · move it off the line", proposal: "⊘ no drop may overlap · find open floor" },
  },
  {
    id: "slalom",
    place: FORGE,
    name: "SLALOM",
    sigil: "⊘",
    teaches: ["collision queries (overlap)", "motion blocking"],
    goal: "two in the lane · ⎙ → shelf",
    start: () => forgeDocument({ de: { x: -90, y: 40 }, cudivi: { x: 170, y: 40 } }),
    won: (_r, c) => c.delivered >= 1,
    ghost: [
      { kind: "drag", from: { id: "cudivi" }, to: { point: { x: 170, y: 190 } } },
      { kind: "drag", from: { id: "de" }, to: { point: { x: -90, y: 190 } } },
      { kind: "tap", at: { id: "carrier" } },
    ],
    advice: { collision: "⊘ the lane must be empty · both off the line", proposal: "⊘ no drop may overlap · find open floor" },
  },
  {
    id: "want",
    place: VAULT,
    name: "WANT",
    sigil: "♥",
    teaches: ["areaContains", "evaluateArea"],
    goal: "LODiVi glows 1.0 in ♥",
    start: () => vaultDocument(),
    won: (read) => {
      const c = read(VAULT);
      const p = constructionPoint(c, "lodivi", O);
      return !!p && areaContains(vaultAreas[0]!, p) && lodiviReading(c).total >= 1;
    },
    gauge: (read) => `♥ LODiVi ▦ ${lodiviReading(read(VAULT)).total.toFixed(2)}`,
    ghost: [{ kind: "drag", from: { id: "lodivi" }, to: { point: { x: -190, y: -40 } } }],
    advice: { area: "▦ areas only colour · ♥ reads 1" },
  },
  {
    id: "record",
    place: VAULT,
    name: "RECORD",
    sigil: "⎙",
    teaches: ["area-policy edit", "WorldExecution.export", "prepareRestore"],
    goal: "Σ≤1 · ⎙ · move · ⟲ exact",
    start: () => vaultDocument(),
    won: (read, c) => c.exactRestores >= 1 && read(VAULT).document.areaPolicy === "capped-sum",
    gauge: (read) => `altar ${read(VAULT).document.areaPolicy === "strongest" ? "max" : "Σ≤1"}`,
    ghost: [
      { kind: "tap", at: { point: { x: 0, y: 0 } } },
      { kind: "button", button: "save" },
      { kind: "drag", from: { id: "tidivi" }, to: { point: { x: 220, y: -40 } } },
      { kind: "button", button: "restore" },
    ],
    advice: { area: "☠ DeDiVi forged it · refused whole · ⟲ your own ⎙", document: "⎙ first, then ⟲ your own" },
  },
  {
    id: "ritual",
    place: VAULT,
    name: "RITUAL",
    sigil: "⏱",
    teaches: ["timedTranslation (headless timed commands)", "behavior cues"],
    goal: "⏱ · hands off · all seven seated",
    start: () => vaultDocument(),
    won: (read) => {
      const c = read(VAULT);
      return relics.every((r, i) => near(constructionPoint(c, r.id, O), ritualSeat(i), 1));
    },
    ghost: [{ kind: "button", button: "ritual" }],
    advice: { gesture: "✋ the hand wins · let go and ⏱ again" },
  },
  {
    id: "triad",
    place: VAULT,
    name: "TRIAD",
    sigil: "≡",
    teaches: ["arrange (alignment + distribution, persisted)", "areaContains"],
    goal: "three in ⟳ truth · they line up",
    start: () => vaultDocument(),
    won: (read) => read(VAULT).document.edges.some((e) => e.kind === "distribution" && e.anchors.length >= 3),
    ghost: [{ kind: "drag", from: { id: "odivi" }, to: { point: { x: -230, y: 160 } } }],
    advice: { relationship: "≡ they are one family now · they move together" },
  },
];

export const levelIndex = (id: string) => levels.findIndex((l) => l.id === id);
export const divName = (id: string) => divs.find((d) => d.id === id)?.name ?? id;
