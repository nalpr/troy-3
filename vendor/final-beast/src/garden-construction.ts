import type { OperationDefinition } from "./construction-operation";
import { makePath, PathRejected, type PathSpec } from "./path-geometry";
import { authoredPathRun } from "./path-run";
import { transformAt, zero } from "./spatial-affine";
import { defineSnapRules } from "./spatial-tool";
import { emptyWorld, WorldRejected, type WorldDocument, type WorldPath } from "./world-document";
import type { ConstructionEdit } from "./world-construction";

export const GARDEN_ID = "music-garden";
export const QUIET_SIGN_ID = "quiet-sign";
export const PLANTER_IDS = ["pot-a", "pot-b", "pot-c"] as const;
export const POT_IDS = [...PLANTER_IDS, "pot-d"] as const;
export const LANTERN_IDS = ["lantern-1", "lantern-2", "lantern-3"] as const;
export const ROW = "planter-row";
export const OUTER = "planter-outer";
export const WALK = "pond-walk";
export const GARDEN_AREA_CAP = 1;
export const START = {
  "pot-a": { x: -34, y: 104 },
  "pot-b": { x: 6, y: 88 },
  "pot-c": { x: 46, y: 106 },
  "pot-d": { x: 6, y: 176 },
} as const;
export const POND_WALK: PathSpec = {
  start: { x: 80, y: 108 },
  segments: [
    { kind: "cubic", first: { x: 100, y: 80 }, second: { x: 70, y: 50 }, to: { x: 86, y: 36 } },
    { kind: "quadratic", control: { x: 108, y: 42 }, to: { x: 138, y: 38 } },
  ],
};
export const GARDEN_AREAS: WorldDocument["areas"] = [
  {
    id: "sun",
    label: "SUN PATCH",
    shape: { kind: "ellipse", x: -2, y: 110, rx: 72, ry: 46 },
    intensity: 0.7,
    edge: "inclusive",
  },
  {
    id: "mist",
    label: "MIST BAND",
    shape: { kind: "ellipse", x: 34, y: 88, rx: 62, ry: 40 },
    intensity: 0.6,
    edge: "inclusive",
  },
];

export function gardenDocument(sign: { x: number; y: number }): WorldDocument {
  return {
    ...emptyWorld(GARDEN_ID),
    areas: GARDEN_AREAS,
    nodes: [
      ...POT_IDS.map((id) => ({
        id,
        kind: "pot",
        parent: null,
        pose: transformAt(START[id].x, START[id].y),
      })),
      { id: QUIET_SIGN_ID, kind: "sign", parent: null, pose: transformAt(sign.x, sign.y) },
    ],
  };
}

const rowRoles = ["left", "middle", "right"] as const;
export const gardenRow = {
  id: "garden.planter-row",
  version: 1,
  steps: [
    { kind: "row", members: rowRoles },
    { kind: "group", group: "row", members: rowRoles },
    { kind: "badge", badge: "badge", parent: "row" },
    { kind: "attach", marker: "badge", target: "left", scope: "row" },
  ],
} as const satisfies OperationDefinition;

export const gardenRowGrant = { world: GARDEN_ID, nodes: [...PLANTER_IDS, ROW, "row-badge"] };
export const gardenRowCommand = (selected: readonly string[]) => ({
  world: GARDEN_ID,
  targets: {
    ...Object.fromEntries(
      rowRoles.flatMap((role, i) => (selected[i] ? [[role, selected[i]]] : [])),
    ),
    row: ROW,
    badge: "row-badge",
  },
  points: {},
});

export const rowGrip = { x: 6, y: 127 };
export const plantingGuides = defineSnapRules({
  enter: 13,
  leave: 20,
  guides: [{ id: "planting-guide", at: { x: 96, y: 136 }, priority: 1 }],
});
export const positionRow = {
  id: "garden.position-row",
  version: 1,
  steps: [{ kind: "translate", node: "row", delta: "by" }],
} as const satisfies OperationDefinition;

export function layGardenWalk(): readonly ConstructionEdit[] {
  const path: WorldPath = {
    frame: WALK,
    spec: POND_WALK,
    anchors: LANTERN_IDS.map((id, i) => ({
      id: `${id}:anchor`,
      at: { kind: "proportion", value: 0.18 + i * 0.3 },
      policy: "clamp",
    })),
  };
  return [
    { kind: "place", node: { id: WALK, kind: "walk", parent: null, pose: transformAt(0, 0) } },
    { kind: "path", path },
    ...LANTERN_IDS.flatMap((id): ConstructionEdit[] => [
      { kind: "place", node: { id, kind: "lantern", parent: null, pose: transformAt(0, 0) } },
      {
        kind: "attach",
        a: { node: id, scope: id, point: zero },
        b: { node: `${id}:anchor`, scope: WALK, point: zero },
      },
    ]),
  ];
}

export function gardenWalkMetric(path: WorldPath) {
  const geometry = makePath(path.spec);
  if (geometry instanceof PathRejected) return;
  const metric = geometry.in({ kind: "local" });
  if (!(metric instanceof PathRejected)) return metric;
}

export const gardenWalkRun = (document: WorldDocument) =>
  document.pathRuns?.instances.find(({ frame }) => frame === WALK);

export function adjustGardenRun(
  document: WorldDocument,
  action: "link" | "extent",
): ConstructionEdit | WorldRejected {
  const path = document.paths.find(({ frame }) => frame === WALK);
  const current = gardenWalkRun(document);
  const reject = (detail: string) =>
    new WorldRejected({ world: GARDEN_ID, reason: "path-run", detail });
  if (!path) return reject("Lay the pond walk first.");
  if (action === "link") {
    if (current) return reject("The pond walk is already linked.");
    const definition = authoredPathRun("garden.walk", path.spec, { min: 40, max: 300 });
    if (definition instanceof PathRejected) return reject(definition.reason);
    return {
      kind: "path-run",
      definition,
      instance: {
        id: "working-walk",
        frame: WALK,
        definition: definition.id,
        link: "live",
        resolved: 1,
      },
    };
  }
  if (!current) return reject("Link the pond walk first.");
  const definition = document.pathRuns!.definitions.find(
    ({ id, version }) => id === current.definition && version === current.resolved,
  )!;
  const extent = current.extent === undefined ? definition.extent.default + 20 : undefined;
  const { extent: _, ...binding } = current;
  return {
    kind: "path-run",
    definition,
    instance: extent === undefined ? binding : { ...binding, extent },
  };
}
