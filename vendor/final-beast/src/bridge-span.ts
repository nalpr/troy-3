import type { OperationDefinition } from "./construction-operation";
import { PathRejected } from "./path-geometry";
import { authoredPathRun, runKey } from "./path-run";
import { applyAffine, invertAffine, transformAt, zero } from "./spatial-affine";
import { defineSnapRules } from "./spatial-tool";
import { constructionPoint, type Construction, type ConstructionEdit } from "./world-construction";
import { emptyWorld, WorldRejected, type WorldDocument } from "./world-document";

export const BRIDGE_ID = "bridge-span";
export const bankSockets = defineSnapRules({
  enter: 2,
  leave: 3,
  guides: [
    { id: "far-bank", at: { x: 22, y: 0 }, priority: 2 },
    { id: "near-ledge", at: { x: 20, y: 0 }, priority: 1 },
  ],
});

export function bridgeSpan(id = BRIDGE_ID): WorldDocument {
  return {
    ...emptyWorld(id),
    nodes: [
      { id: "beam", kind: "deck", parent: null, pose: transformAt(0, 0) },
      { id: "lamp", kind: "signal", parent: null, pose: transformAt(5, 0) },
    ],
    paths: [
      {
        frame: "beam",
        spec: { start: zero, segments: [{ kind: "line", to: { x: 10, y: 0 } }] },
        anchors: [{ id: "station", at: { kind: "proportion", value: 0.5 }, policy: "reject" }],
      },
    ],
    edges: [
      {
        kind: "attachment",
        a: { node: "lamp", scope: "lamp", point: zero },
        b: { node: "station", scope: "beam", point: zero },
      },
    ],
  };
}

const moveEnd = { kind: "line-end", frame: "frame", end: "end" } as const;
export const setBridgeEnd = {
  id: "bridge.position-end",
  version: 1,
  steps: [moveEnd],
} as const satisfies OperationDefinition;
export const extendBridge = {
  id: "bridge.extend-and-group",
  version: 1,
  steps: [
    { kind: "group", group: "assembly", members: ["frame", "marker"] },
    { kind: "group", group: "overpass", members: ["assembly"] },
    moveEnd,
  ],
} as const satisfies OperationDefinition;
export const bridgeGrant = (world = BRIDGE_ID) => ({
  world,
  nodes: ["beam", "lamp", "station", "deck-assembly", "overpass"],
});
export const bridgeCommand = (world = BRIDGE_ID, end = { x: 22, y: 0 }) => ({
  world,
  targets: { frame: "beam", marker: "lamp", assembly: "deck-assembly", overpass: "overpass" },
  points: { end },
});

export const BRIDGE_REFERENCE = "reference-deck";
export const BRIDGE_CLAMP = "span-clamp";
export const bridgeLive = (document: WorldDocument) =>
  document.pathRuns?.instances.find(({ id }) => id === "working-span");
const runError = (detail: string) =>
  new WorldRejected({ world: BRIDGE_ID, reason: "path-run", detail });

export function linkBridge(document: WorldDocument): readonly ConstructionEdit[] | WorldRejected {
  const current = document.paths.find(({ frame }) => frame === "beam")!;
  const definition = authoredPathRun("bridge.deck", current.spec, { min: 4, max: 30 });
  if (definition instanceof PathRejected) return runError(definition.reason);
  const referenceStation = "reference-station";
  const referenceLamp = "reference-lamp";
  const add = (id: string, kind: string, x: number, y: number): ConstructionEdit => ({
    kind: "place",
    node: { id, kind, parent: null, pose: transformAt(x, y) },
  });
  return [
    add(BRIDGE_REFERENCE, "deck", 0, 8),
    {
      kind: "path",
      path: {
        frame: BRIDGE_REFERENCE,
        spec: definition.shape,
        anchors: [
          { id: referenceStation, at: { kind: "proportion", value: 0.5 }, policy: "reject" },
        ],
      },
    },
    add(referenceLamp, "signal", 0, 8),
    {
      kind: "attach",
      a: { node: referenceLamp, scope: referenceLamp, point: zero },
      b: { node: referenceStation, scope: BRIDGE_REFERENCE, point: zero },
    },
    {
      kind: "path-run",
      definition,
      instance: {
        id: "working-span",
        frame: "beam",
        definition: definition.id,
        link: "live",
        resolved: 1,
      },
    },
    {
      kind: "path-run",
      definition,
      instance: {
        id: "reference-span",
        frame: BRIDGE_REFERENCE,
        definition: definition.id,
        link: "pinned",
        resolved: 1,
      },
    },
  ];
}

export function adjustBridgeRun(
  document: WorldDocument,
  action: "version" | "extent",
): readonly ConstructionEdit[] | WorldRejected {
  const live = bridgeLive(document);
  if (!live) return runError("The working span is not linked.");
  const definition = document.pathRuns!.definitions.find(
    ({ id, version }) => runKey(id, version) === runKey(live.definition, live.resolved),
  )!;
  if (action === "extent")
    return [{ kind: "path-run", definition, instance: { ...live, extent: 18 } }];
  if (definition.version >= 3) return runError("No authored replacement.");
  const next =
    definition.version === 1
      ? { ...definition, version: 2, extent: { ...definition.extent, default: 22 } }
      : {
          ...definition,
          version: 3,
          shape: {
            ...definition.shape,
            start: { ...definition.shape.start, x: definition.shape.start.x + 1 },
          },
        };
  const { extent: _extent, ...binding } = live;
  return [{ kind: "path-run", definition: next, instance: { ...binding, resolved: next.version } }];
}

export function clampBridge(view: Construction): readonly ConstructionEdit[] | WorldRejected {
  const lamp = constructionPoint(view, "lamp", zero);
  const beam = view.poses.find(({ id }) => id === "beam");
  const frame = beam && invertAffine(beam.matrix);
  if (!lamp || !frame) return runError("Missing clamp reference.");
  const post = { node: BRIDGE_CLAMP, scope: BRIDGE_CLAMP, point: zero };
  return [
    {
      kind: "place",
      node: { id: post.node, kind: "fixture", parent: null, pose: transformAt(lamp.x, lamp.y) },
    },
    {
      kind: "attach",
      a: post,
      b: { node: "beam", scope: "beam", point: applyAffine(frame, lamp) },
    },
    { kind: "attach", a: post, b: { node: "lamp", scope: "lamp", point: zero } },
  ];
}
