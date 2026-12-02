import { Effect } from "effect";
import { Container, Graphics, Text, type PointData } from "pixi.js";
import { makeFocusControl } from "./focus-control";
import {
  createLanternVisual,
  createPotVisual,
  GARDEN_AREAS,
  mountGardenBuild,
  paintWalkStroke,
  type GardenBuild,
  type Pot,
} from "./garden-build";
import type { Lens, Viewport } from "./lens";
import {
  GARDEN_ID,
  gardenDocument,
  LANTERN_IDS,
  POT_IDS,
  QUIET_SIGN_ID,
  WALK,
} from "./garden-construction";
import { startGardenInstrument, type GardenInstrument } from "./garden-instrument";
import { startGardenPond } from "./garden-pond";
import { applyLocal, GardenProjection } from "./garden-projection";
import { makeNoteOutput, webAudioDevice, type NoteOutput } from "./note-audio";
import type { NoteRoute, RoutePolicy } from "./note-route";
import type { InspectionTarget, Observation } from "./observation";
import { mountObservationPanel } from "./observation-panel";
import type { ObservedWorld, SecondaryObservation } from "./observation-session";
import { transformAt, zero, type LocalTransform, type Point } from "./spatial-affine";
import { FocusRejected } from "./spatial-focus";
import { constructionPoint } from "./world-construction";
import { editWorld, requestEdit, type CameraPort, type WorldActor } from "./world";
import {
  emptyWorld,
  WorldRejected,
  type WorldDocument,
  type WorldEntrance,
} from "./world-document";
import { worldDocumentControls } from "./world-document-controls";
import { runScheduled, WorldExecution } from "./world-execution";
import {
  EntranceRejected,
  WorldNavigation,
  type Entrance,
  type EntranceInput,
  type WorldScene,
} from "./world-navigation";

export const SEED_START_LENS: Lens = { x: 0, y: 0, zoom: 1 };

export function seedStartLens(viewport: Viewport): Lens {
  return { ...SEED_START_LENS, zoom: Math.min(1, viewport.width / 560) };
}

export const GARDEN_PLOT = {
  x: -82,
  y: 42,
  columns: 3,
  rows: 2,
  cellWidth: 62,
  cellHeight: 50,
} as const;
const GARDEN_POND = { x: 160, y: 36, radiusX: 76, radiusY: 46 } as const;

type Door = Omit<Entrance, "source" | "destination"> & {
  readonly destination: Omit<Entrance["destination"], "world">;
};

export const ENTRANCES = [
  {
    id: "meadow-door",
    label: "A · MEADOW",
    at: { x: -176, y: 6 },
    radius: 74,
    apertureRadius: 62,
    destination: { focus: { x: GARDEN_PLOT.x, y: GARDEN_PLOT.y }, zoom: 1.35 },
  },
  {
    id: "pond-door",
    label: "B · POND",
    at: { x: 176, y: 6 },
    radius: 74,
    apertureRadius: 62,
    destination: { focus: { x: GARDEN_POND.x, y: GARDEN_POND.y }, zoom: 1.15 },
  },
] as const satisfies readonly Door[];

export const SEED_STONE = {
  id: "seed-stone",
  label: "SEED STONE",
  at: { x: -82, y: -105 },
  radius: 48,
  apertureRadius: 38,
  destination: { focus: ENTRANCES[1].at, zoom: 1 },
} as const satisfies Door;

/** The ordinary Garden sign gains an entrance only through admitted authoring. */
export const QUIET_SIGN = {
  id: "quiet-sign-entrance",
  nodeLabel: "Quiet sign",
  label: "QUIET ALCOVE",
  at: { x: 36, y: -142 },
  apertureAt: { x: 108, y: 16 },
  radius: 70,
  apertureRadius: 50,
} as const;

/** The Quiet Alcove view's own native object points back into the Garden. */
export const QUIET_GATE = {
  id: "garden-gate-entrance",
  nodeLabel: "Garden gate",
  label: "GARDEN",
  at: { x: -120, y: 150 },
  apertureAt: { x: 0, y: 46 },
  radius: 70,
  apertureRadius: 50,
} as const;

export const QUIET_LANDING = { focus: { x: 0, y: 0 }, zoom: 1.35 } as const;
export const QUIET_PENDULUM_PERIOD = 900;
const SIGN_FACE = { x: -54, y: -38, width: 108, height: 50 } as const;
const doorway = ({ at, apertureAt }: { at: PointData; apertureAt: PointData }) => ({
  x: at.x + apertureAt.x,
  y: at.y + apertureAt.y,
});

export function quietPendulumAngle(ticks: number): number {
  return Math.sin(ticks / QUIET_PENDULUM_PERIOD) * 0.55;
}

type Plant = Readonly<{
  id: number;
  column: number;
  row: number;
  color: number;
  pose?: LocalTransform;
}>;
type GardenRenderer = GardenBuild | GardenProjection;
const PLANT_COLORS = [0xffb3c8, 0xffd166, 0xa2bfff, 0x92dbc6, 0xdaafe9] as const;
const plantKey = ({ id, column, row }: Plant) => `plant:${id}:${column}:${row}`;

function plantFromId(key: string): Plant | undefined {
  const match = /^plant:([1-6]):([0-2]):([0-1])$/.exec(key);
  if (!match) return;
  const id = Number(match[1]);
  const column = Number(match[2]);
  const row = Number(match[3]);
  return { id, column, row, color: PLANT_COLORS[(id - 1) % PLANT_COLORS.length]! };
}

function canProjectGarden(document: WorldDocument): boolean {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  if (
    nodes.get(QUIET_SIGN_ID)?.kind !== "sign" ||
    !POT_IDS.every((id) => nodes.get(id)?.kind === "pot")
  )
    return false;
  const reserved = ["planter-row", "planter-outer"];
  if (reserved.some((id) => nodes.has(id) && nodes.get(id)?.kind !== "group")) return false;
  const walk = document.paths[0];
  if (
    document.paths.length > 1 ||
    document.entrances.length > 1 ||
    (walk &&
      (walk.frame !== WALK ||
        walk.anchors.length !== LANTERN_IDS.length ||
        LANTERN_IDS.some(
          (id, i) => walk.anchors[i]?.id !== `${id}:anchor` || nodes.get(id)?.kind !== "lantern",
        )))
  )
    return false;
  const plants = document.nodes
    .filter(({ kind }) => kind === "plant")
    .map(({ id }) => plantFromId(id));
  if (
    plants.length > GARDEN_PLOT.columns * GARDEN_PLOT.rows ||
    plants.some((plant) => !plant) ||
    new Set(plants.map((plant) => plant?.id)).size !== plants.length ||
    new Set(plants.map((plant) => `${plant?.column}:${plant?.row}`)).size !== plants.length
  )
    return false;
  return document.nodes.every(
    ({ id, kind, parent }) =>
      (!parent || nodes.get(parent)?.kind === "group") &&
      (id !== WALK || kind === "walk") &&
      (id !== "row-badge" || kind === "badge") &&
      (!LANTERN_IDS.some((lantern) => lantern === id) || kind === "lantern") &&
      (kind === "group" ||
        (kind === "pot" && POT_IDS.some((pot) => pot === id)) ||
        (kind === "sign" && id === QUIET_SIGN_ID && parent === null) ||
        (kind === "plant" && parent === null && Boolean(plantFromId(id))) ||
        (kind === "walk" && id === walk?.frame) ||
        (kind === "lantern" && Boolean(walk) && LANTERN_IDS.some((lantern) => lantern === id)) ||
        (kind === "badge" && id === "row-badge")),
  );
}

export function gardenCellCenter(column: number, row: number): PointData {
  return {
    x: GARDEN_PLOT.x + (column - (GARDEN_PLOT.columns - 1) / 2) * GARDEN_PLOT.cellWidth,
    y: GARDEN_PLOT.y + (row - (GARDEN_PLOT.rows - 1) / 2) * GARDEN_PLOT.cellHeight,
  };
}

function seedView(readTicks: () => number) {
  const root = new Container({ label: "Seed view" });
  const stars = new Graphics();
  for (let index = 0; index < 54; index++) {
    const angle = index * 2.399963;
    const radius = 180 + (index % 8) * 32;
    stars
      .circle(
        Math.cos(angle) * radius * 1.8,
        Math.sin(angle) * radius * 0.92,
        index % 6 === 0 ? 1.8 : 1,
      )
      .fill({ color: index % 3 === 0 ? 0xefbc7c : 0x9db8a6, alpha: 0.55 });
  }
  root.addChild(stars);

  const ring = new Container({ rotation: -0.23 });
  ring.addChild(
    new Graphics().ellipse(0, 0, 226, 68).stroke({ color: 0x7a8f6a, width: 1.5, alpha: 0.55 }),
    new Graphics().ellipse(0, 0, 204, 58).stroke({ color: 0xefbc7c, width: 0.8, alpha: 0.32 }),
  );
  root.addChild(ring);

  const planet = new Graphics()
    .circle(0, 0, 126)
    .fill(0x2c5145)
    .stroke({ color: 0x74b392, width: 2 });
  planet.circle(-45, -31, 31).fill({ color: 0x3d6b58, alpha: 0.92 });
  planet.circle(42, 24, 24).fill({ color: 0x3d6b58, alpha: 0.82 });
  planet.circle(20, -58, 18).fill({ color: 0x3d6b58, alpha: 0.72 });
  planet.circle(-48, 58, 14).fill({ color: 0x3d6b58, alpha: 0.65 });
  root.addChild(planet);

  const sprout = new Graphics().moveTo(0, 22).lineTo(0, -22).stroke({ color: 0x9be36b, width: 3 });
  sprout.ellipse(-11, -10, 12, 5).fill(0x9be36b);
  sprout.ellipse(11, -17, 12, 5).fill(0x7fc5a4);
  root.addChild(sprout);

  const orbit = new Container({ label: "Seed orbit" });
  orbit.addChild(
    new Graphics().circle(0, 0, 7).fill(0xefbc7c).stroke({ color: 0xffe9a8, width: 1 }),
  );
  root.addChild(orbit);

  const title = new Text({
    text: "SEED PLANET",
    position: { x: 0, y: -218 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 22, fill: 0xe3ebdf, letterSpacing: 4 },
  });
  const hint = new Text({
    text: "ZOOM INTO A DOOR · WHEEL OUT TO RETRACE",
    position: { x: 0, y: 224 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 12, fill: 0x9db8a6, letterSpacing: 2 },
  });
  root.addChild(title, hint);
  return {
    container: root,
    sync: () => {
      const phase = readTicks() / 2400;
      orbit.position.set(Math.cos(phase) * 226, Math.sin(phase) * 68);
    },
  };
}

function quietSign(): Container {
  const sign = new Container({
    label: QUIET_SIGN.nodeLabel,
    position: QUIET_SIGN.at,
  });
  sign.addChild(
    new Graphics().roundRect(-35, 2, 7, 58, 3).fill(0x5b402e),
    new Graphics().roundRect(28, 2, 7, 58, 3).fill(0x5b402e),
    new Graphics()
      .roundRect(SIGN_FACE.x, SIGN_FACE.y, SIGN_FACE.width, SIGN_FACE.height, 7)
      .fill(0x3f5b4c)
      .stroke({ color: 0xd9c68d, width: 2 }),
    new Text({
      text: QUIET_SIGN.label,
      anchor: 0.5,
      position: { x: 0, y: -22 },
      style: { fontFamily: "monospace", fontSize: 12, fill: 0xefdbc0, letterSpacing: 1 },
    }),
    new Text({
      text: "GARDEN SIGN",
      anchor: 0.5,
      position: { x: 0, y: -5 },
      style: { fontFamily: "monospace", fontSize: 8, fill: 0x9db8a6, letterSpacing: 1 },
    }),
  );
  return sign;
}

function quietGate(): Container {
  const gate = new Container({
    label: QUIET_GATE.nodeLabel,
    position: QUIET_GATE.at,
  });
  gate.addChild(
    new Graphics()
      .roundRect(-42, -6, 84, 104, 16)
      .fill(0x224236)
      .stroke({ color: 0x77947d, width: 2 }),
    new Graphics()
      .roundRect(-31, 8, 62, 78, 11)
      .fill(0x101b18)
      .stroke({ color: 0x6fae8f, width: 1, alpha: 0.8 }),
  );
  return gate;
}

function flower(plant: Plant): { node: Container; sway: Container } {
  const node = new Container({ label: `plant-${plant.id}` });
  const sway = new Container();
  sway.addChild(
    new Graphics().moveTo(0, 3).lineTo(0, -21).stroke({ color: 0x7fc5a4, width: 2.2, alpha: 0.95 }),
    new Graphics().ellipse(6, -11, 8, 3.4).fill({ color: 0x6fae8f, alpha: 0.95 }),
  );
  const petals = new Graphics();
  for (let index = 0; index < 5; index++) {
    const angle = (index / 5) * Math.PI * 2;
    petals.circle(Math.cos(angle) * 5.5, -27 + Math.sin(angle) * 5.5, 4.2).fill(plant.color);
  }
  petals.circle(0, -27, 3.6).fill(0xffe9a8);
  sway.addChild(petals);
  node.addChild(sway);
  return { node, sway };
}

function gardenView(
  readPlants: () => readonly Plant[],
  readTicks: () => number,
  preview = false,
  model: () => GardenRenderer | undefined = () => undefined,
  readDocument?: () => WorldDocument,
  readPulse: (id: string) => number = () => 0,
  overviewSignal?: () => Point | undefined,
) {
  const root = new Container({ label: "Garden view" });
  root.addChild(
    new Graphics()
      .roundRect(-760, -430, 1520, 860, 40)
      .fill({ color: 0x15241f, alpha: 0.98 })
      .stroke({ color: 0x315244, width: 2 }),
    new Graphics()
      .roundRect(-730, -400, 1460, 800, 30)
      .fill(0x1d3028)
      .stroke({ color: 0x294438, width: 1 }),
  );

  for (let row = 0; row < GARDEN_PLOT.rows; row++) {
    for (let column = 0; column < GARDEN_PLOT.columns; column++) {
      const cell = gardenCellCenter(column, row);
      const soil = new Graphics()
        .roundRect(
          cell.x - GARDEN_PLOT.cellWidth / 2,
          cell.y - GARDEN_PLOT.cellHeight / 2,
          GARDEN_PLOT.cellWidth,
          GARDEN_PLOT.cellHeight,
          9,
        )
        .fill(0x3b2a22)
        .stroke({ color: 0x6b4a36, width: 1.5, alpha: 0.85 });
      soil
        .circle(cell.x - 13, cell.y - 7, 1.6)
        .fill({ color: 0x6b4a36, alpha: 0.8 })
        .circle(cell.x + 11, cell.y + 9, 1.4)
        .fill({ color: 0x6b4a36, alpha: 0.65 });
      root.addChild(soil);
    }
  }

  root.addChild(
    new Graphics()
      .ellipse(GARDEN_POND.x, GARDEN_POND.y, GARDEN_POND.radiusX, GARDEN_POND.radiusY)
      .fill(0x1d4b5b)
      .stroke({ color: 0x69b7c9, width: 2 }),
    new Graphics()
      .ellipse(GARDEN_POND.x, GARDEN_POND.y, GARDEN_POND.radiusX * 0.58, GARDEN_POND.radiusY * 0.52)
      .stroke({ color: 0x9adbe6, width: 1.2, alpha: 0.55 }),
    new Graphics()
      .ellipse(
        GARDEN_POND.x - 14,
        GARDEN_POND.y + 8,
        GARDEN_POND.radiusX * 0.24,
        GARDEN_POND.radiusY * 0.2,
      )
      .fill({ color: 0x2b6677, alpha: 0.85 }),
  );

  const tree = new Container({ position: { x: -252, y: -104 } });
  tree.addChild(
    new Graphics().roundRect(-9, -8, 18, 58, 7).fill(0x5b402e),
    new Graphics().circle(-16, -26, 34).fill(0x2e6048).stroke({ color: 0x417d5e, width: 1 }),
    new Graphics().circle(18, -34, 29).fill(0x356b50).stroke({ color: 0x417d5e, width: 1 }),
    new Graphics().circle(1, -52, 24).fill(0x3c7657),
  );
  root.addChild(tree);
  root.addChild(
    new Graphics().circle(-360, 90, 15).fill(0x2b4a3b).stroke({ color: 0x47745b, width: 1 }),
    new Graphics().circle(342, -72, 20).fill(0x2b4a3b).stroke({ color: 0x47745b, width: 1 }),
    new Graphics().circle(384, 130, 11).fill(0x2b4a3b).stroke({ color: 0x47745b, width: 1 }),
  );

  const stone = new Graphics({ position: SEED_STONE.at })
    .ellipse(0, 0, 49, 46)
    .fill(0x40594d)
    .stroke({ color: 0x77947d, width: 2 });
  root.addChild(stone);
  for (const entrance of ENTRANCES) {
    const focus = entrance.destination.focus;
    root.addChild(
      new Graphics()
        .circle(focus.x, focus.y, 14)
        .stroke({ color: 0xefbc7c, width: 2, alpha: 0.95 })
        .circle(focus.x, focus.y, 4)
        .fill(0xefbc7c),
    );
  }

  const title = new Text({
    text: "MUSIC GARDEN",
    position: { x: 0, y: -190 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 21, fill: 0xe7e0c2, letterSpacing: 4 },
  });
  const hint = new Text({
    text: "TAP SOIL TO PLANT · TAP THE SIGN · WHEEL OUT TO RETRACE",
    position: { x: 0, y: 210 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 12, fill: 0x9db8a6, letterSpacing: 2 },
  });
  const notes = new Text({
    text: "♪",
    position: { x: -330, y: -34 },
    alpha: 0.8,
    style: { fontFamily: "serif", fontSize: 26, fill: 0xefbc7c },
  });
  const secondNote = new Text({
    text: "♪",
    position: { x: 292, y: 128 },
    alpha: 0.75,
    style: { fontFamily: "serif", fontSize: 18, fill: 0xa2bfff },
  });
  const flowers = new Container();
  const sign = quietSign();
  root.addChild(title, hint, notes, secondNote, flowers, sign);
  const plantNodes = new Map<number, ReturnType<typeof flower> & { pulse: Graphics }>();
  const previewLayer = new Container({ label: "Garden preview model" });
  if (preview) root.addChild(previewLayer);
  const previewNodes = new Map<string, Container>();
  const previewPots = new Map<string, Pot>();
  let paintedDocument: WorldDocument | undefined;
  let projection: GardenProjection | undefined;
  const signal = overviewSignal && root.addChild(pondGlyph());

  return {
    container: root,
    sync: () => {
      const phase = readTicks() / 900;
      const plants = readPlants();
      const live = new Set(plants.map((plant) => plant.id));
      for (const [id, entry] of plantNodes) {
        if (live.has(id)) continue;
        entry.node.destroy({ children: true });
        plantNodes.delete(id);
      }
      for (const plant of plants) {
        let entry = plantNodes.get(plant.id);
        if (!entry) {
          const visual = flower(plant);
          const pulse = new Graphics({ label: "Flower pulse", alpha: 0, eventMode: "none" })
            .circle(0, -27, 18)
            .fill({ color: plant.color, alpha: 0.28 })
            .circle(0, -27, 22)
            .stroke({ color: plant.color, width: 2 });
          visual.sway.addChildAt(pulse, 0);
          entry = { ...visual, pulse };
          entry.node.position.copyFrom(gardenCellCenter(plant.column, plant.row));
          flowers.addChild(entry.node);
          plantNodes.set(plant.id, entry);
        }
        if (plant.pose) applyLocal(entry.node, plant.pose);
        // Sway is visual; the structural plant node keeps its authored pose.
        entry.sway.rotation = Math.sin(phase + plant.id * 1.7) * 0.055;
        entry.pulse.alpha = !preview || overviewSignal ? readPulse(plantKey(plant)) : 0;
      }
      if (signal) {
        const position = overviewSignal?.();
        signal.visible = Boolean(position);
        if (position) signal.position.copyFrom(position);
      }
      const next = readDocument?.();
      const build = model();
      if (next !== paintedDocument) {
        const pose = next?.nodes.find(({ id }) => id === QUIET_SIGN_ID)?.pose;
        if (pose) applyLocal(sign, pose);
        paintedDocument = next;
      }
      if (build instanceof GardenProjection) {
        if (!preview) build.sync();
        else {
          if (!projection) {
            const view = new GardenProjection(undefined, root, build.execution, readTicks);
            root.once("destroyed", () => view.dispose());
            projection = view;
          }
          projection.sync();
        }
      } else if (preview) {
        renderGardenPreview(previewLayer, previewNodes, previewPots, build);
      }
    },
  };
}

function renderGardenPreview(
  layer: Container,
  nodes: Map<string, Container>,
  pots: Map<string, Pot>,
  build: GardenBuild | undefined,
) {
  if (!build) return;
  const snapshot = build.snapshot();
  const keep = new Set<string>();
  const add = (key: string, make: () => Container) => {
    keep.add(key);
    let node = nodes.get(key);
    if (!node) {
      node = make();
      layer.addChild(node);
      nodes.set(key, node);
    }
    return node;
  };
  const areas = add("areas", () => new Graphics());
  if (areas instanceof Graphics) {
    areas.clear();
    for (const area of GARDEN_AREAS) {
      if (area.shape.kind !== "ellipse") continue;
      const color = area.id === "sun" ? 0xffd166 : 0x9adbe6;
      areas
        .ellipse(area.shape.x, area.shape.y, area.shape.rx, area.shape.ry)
        .fill({ color, alpha: 0.05 })
        .stroke({ color, width: 1, alpha: 0.4 });
    }
  }
  const livePots = new Set<string>();
  for (const pot of snapshot.pots) {
    if (pot.parent === "removed") continue;
    livePots.add(pot.id);
    let visual = pots.get(pot.id);
    if (!visual) {
      visual = createPotVisual(pot.id as Pot["id"]);
      visual.selection.alpha = 0;
      layer.addChild(visual.node);
      pots.set(pot.id, visual);
      nodes.set(`pot:${pot.id}`, visual.node);
    }
    keep.add(`pot:${pot.id}`);
    visual.node.position.set(pot.x, pot.y);
    visual.node.rotation = pot.rotation;
    visual.node.scale.set(pot.scaleX, pot.scaleY);
    visual.node.skew.set(pot.skewX, pot.skewY);
    visual.sunGlow.alpha = (pot.sun ?? 0) * 0.9;
    visual.mistGlow.alpha = (pot.mist ?? 0) * 0.9;
    visual.selection.alpha = 0;
  }
  for (const [id, visual] of pots) {
    if (livePots.has(id)) continue;
    nodes.delete(`pot:${id}`);
    visual.node.destroy({ children: true });
    pots.delete(id);
  }
  if (snapshot.walk) {
    const frame = add("walk-frame", () => new Container({ label: "preview:pond-walk-frame" }));
    frame.position.set(snapshot.walk.framePose.x, snapshot.walk.framePose.y);
    frame.rotation = snapshot.walk.framePose.rotation;
    frame.scale.set(snapshot.walk.framePose.scaleX, snapshot.walk.framePose.scaleY);
    frame.skew.set(snapshot.walk.framePose.skewX, snapshot.walk.framePose.skewY);
    let stroke = frame.getChildByLabel("preview:pond-walk-stroke") as Graphics | undefined;
    if (!stroke) {
      stroke = new Graphics({ label: "preview:pond-walk-stroke" });
      frame.addChild(stroke);
    }
    paintWalkStroke(stroke, snapshot.walk.localPoints);
    for (const lantern of snapshot.walk.lanterns) {
      const key = `lantern:${lantern.id}`;
      const existing = nodes.get(key);
      const node = existing ?? createLanternVisual(lantern.id);
      if (!existing) {
        node.label = `preview:${key}`;
        layer.addChild(node);
        nodes.set(key, node);
      }
      keep.add(key);
      node.position.set(lantern.x, lantern.y);
      node.rotation = lantern.rotation;
      node.scale.set(lantern.scaleX, lantern.scaleY);
      node.skew.set(lantern.skewX, lantern.skewY);
    }
  }
  for (const [key, node] of nodes) {
    if (keep.has(key)) continue;
    node.destroy({ children: true });
    nodes.delete(key);
  }
}

function quietView(readTicks: () => number) {
  const root = new Container({ label: "Quiet Alcove view" });
  root.addChild(
    new Graphics()
      .roundRect(-620, -330, 1240, 660, 42)
      .fill({ color: 0x15241f, alpha: 0.99 })
      .stroke({ color: 0x315244, width: 2 }),
    new Graphics()
      .roundRect(-586, -296, 1172, 592, 30)
      .fill(0x1b2f29)
      .stroke({ color: 0x294438, width: 1 }),
    new Graphics()
      .moveTo(-480, 176)
      .quadraticCurveTo(0, 216, 480, 176)
      .stroke({ color: 0x2d493c, width: 3, alpha: 0.85 }),
  );

  const pendulum = new Container({
    label: "Alcove pendulum",
    position: { x: 0, y: -60 },
  });
  pendulum.addChild(
    new Graphics().moveTo(0, 0).lineTo(0, 180).stroke({ color: 0x9db8a6, width: 3, alpha: 0.9 }),
    new Graphics().circle(0, 0, 8).fill(0xefbc7c).stroke({ color: 0xffe9a8, width: 1 }),
    new Graphics()
      .circle(0, 180, 30)
      .fill(0xefbc7c)
      .stroke({ color: 0xffe9a8, width: 2 })
      .circle(0, 180, 12)
      .fill({ color: 0xfff1c4, alpha: 0.75 }),
  );
  root.addChild(pendulum);

  root.addChild(quietGate());

  const title = new Text({
    text: "QUIET ALCOVE",
    position: { x: 0, y: -138 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 21, fill: 0xe7e0c2, letterSpacing: 4 },
  });
  const hint = new Text({
    text: "WHEEL OUT TO RETRACE",
    position: { x: 0, y: 285 },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: 11, fill: 0x9db8a6, letterSpacing: 2 },
  });
  root.addChild(title, hint);

  return {
    container: root,
    sync: () => {
      pendulum.rotation = quietPendulumAngle(readTicks());
    },
  };
}

function cellAt(point: PointData): { column: number; row: number } | undefined {
  for (let row = 0; row < GARDEN_PLOT.rows; row++) {
    for (let column = 0; column < GARDEN_PLOT.columns; column++) {
      const center = gardenCellCenter(column, row);
      if (
        Math.abs(point.x - center.x) <= GARDEN_PLOT.cellWidth / 2 &&
        Math.abs(point.y - center.y) <= GARDEN_PLOT.cellHeight / 2
      ) {
        return { column, row };
      }
    }
  }
}

export function createWorlds(camera: CameraPort, authority?: WorldExecution) {
  let seedTicks = 0;
  let seedInputs = 0;
  const seed: WorldScene = {
    id: "seed-planet",
    view: () => seedView(() => seedTicks),
    tick: (delta) => {
      seedTicks += delta;
    },
    tap: () => {
      seedInputs++;
    },
  };
  let quietTicks = 0;
  let quietSelected = false;
  const alcove: WorldScene = {
    id: "quiet-alcove",
    tickPolicy: "entered",
    view: () => quietView(() => quietTicks),
    tick: (delta) => {
      quietTicks += delta;
    },
    tap: () => {},
  };
  let gardenTicks = 0;
  let rejectedEdits = 0;
  let nextPlantId = 1;
  let gardenBuild: GardenRenderer | undefined;
  let instrument: GardenInstrument | undefined;
  let overview: (() => ReturnType<Observation["snapshot"]> | undefined) | undefined;
  let overviewProjection: (() => Container | undefined) | undefined;
  const plants: Plant[] = [];
  const readDocument = authority && (() => authority.read(GARDEN_ID)!.document);
  let plantedDocument: WorldDocument | undefined;
  let projectedPlants: Plant[] = [];
  const readPlants = () => {
    const doc = readDocument?.();
    if (!doc) return plants;
    if (doc !== plantedDocument) {
      projectedPlants = doc.nodes
        .filter(({ kind }) => kind === "plant")
        .map(({ id, pose }) => ({ ...plantFromId(id)!, pose }));
      plantedDocument = doc;
    }
    return projectedPlants;
  };
  const garden: WorldScene = {
    id: "music-garden",
    view: (kind) =>
      gardenView(
        readPlants,
        () => gardenTicks,
        kind === "preview",
        () => gardenBuild,
        readDocument,
        (id) => instrument?.pulse(id) ?? 0,
      ),
    tick: (delta) => {
      gardenTicks += delta;
    },
    tap: (point) => {
      if (gardenBuild?.tap(point)) return;
      if (!quietBound() && quietSignObject?.parent === gardenRoot && !quietSignObject.destroyed) {
        const local = quietSignObject.toLocal(point, gardenRoot);
        const { x, y, width, height } = SIGN_FACE;
        if (local.x >= x && local.x <= x + width && local.y >= y && local.y <= y + height) {
          quietSelected = true;
          return;
        }
      }
      const cell = cellAt(point);
      if (
        !cell ||
        readPlants().some(({ column, row }) => column === cell.column && row === cell.row)
      )
        return;
      if (gardenBuild instanceof GardenProjection) {
        const used = new Set(readPlants().map(({ id }) => id));
        const ordinal = Array.from(
          { length: GARDEN_PLOT.columns * GARDEN_PLOT.rows },
          (_, i) => i + 1,
        ).find((id) => !used.has(id));
        if (!ordinal) return;
        const id = `plant:${ordinal}:${cell.column}:${cell.row}`;
        const at = gardenCellCenter(cell.column, cell.row);
        if (
          gardenBuild.apply([
            {
              kind: "place",
              node: { kind: "plant", id, parent: null, pose: transformAt(at.x, at.y) },
            },
          ])
        )
          rejectedEdits++;
        return;
      }
      const id = nextPlantId++;
      plants.push({ id, ...cell, color: PLANT_COLORS[(id - 1) % PLANT_COLORS.length]! });
    },
  };
  const navigation = new WorldNavigation(camera, seed, [
    ...ENTRANCES.map((door) => ({
      ...door,
      source: seed,
      destination: { ...door.destination, world: garden },
    })),
    { ...SEED_STONE, source: garden, destination: { ...SEED_STONE.destination, world: seed } },
    {
      id: QUIET_GATE.id,
      label: QUIET_GATE.label,
      at: doorway(QUIET_GATE),
      radius: QUIET_GATE.radius,
      apertureRadius: QUIET_GATE.apertureRadius,
      source: alcove,
      destination: { world: garden, focus: doorway(QUIET_SIGN), zoom: 1.35 },
    },
  ]);
  const seedRoot = navigation.rootOf(seed);
  const gardenRoot = navigation.rootOf(garden);
  const quietRoot = navigation.rootOf(alcove);
  const quietSignObject = gardenRoot.getChildByLabel(QUIET_SIGN.nodeLabel);
  if (!quietSignObject) {
    throw new Error("The Music Garden is missing its Quiet Alcove sign");
  }
  const storedEntrance = () => readDocument?.().entrances.find(({ id }) => id === QUIET_SIGN.id);
  const quietBound = () =>
    authority ? Boolean(storedEntrance()) : navigation.hasEntrance(QUIET_SIGN.id);
  const quietBinding: WorldEntrance = {
    id: QUIET_SIGN.id,
    object: QUIET_SIGN_ID,
    destination: alcove.id,
    point: QUIET_SIGN.apertureAt,
    focus: QUIET_LANDING.focus,
    zoom: QUIET_LANDING.zoom,
    radius: QUIET_SIGN.radius,
    apertureRadius: QUIET_SIGN.apertureRadius,
  };
  const entranceInput = (binding: WorldEntrance): EntranceInput => ({
    id: binding.id,
    label: QUIET_SIGN.label,
    source: garden,
    object: quietSignObject,
    point: binding.point,
    radius: binding.radius,
    apertureRadius: binding.apertureRadius,
    destination: { world: alcove, focus: binding.focus, zoom: binding.zoom },
  });
  const makeQuietEntrance = (): Entrance | EntranceRejected => {
    if (navigation.activeWorld !== garden) return new EntranceRejected({ reason: "not-active" });
    if (quietBound()) return new EntranceRejected({ reason: "duplicate-entrance" });
    if (!quietSelected) return new EntranceRejected({ reason: "not-selected" });
    const input = entranceInput(quietBinding);
    if (gardenBuild instanceof GardenProjection) {
      const check = navigation.checkEntrance(input);
      if (check instanceof EntranceRejected) return check;
      const failure = gardenBuild.apply([{ kind: "entrance", entrance: quietBinding }]);
      if (failure) return new EntranceRejected({ reason: "invalid-reference" });
    }
    const admitted = navigation.admitEntrance(input);
    if (!(admitted instanceof EntranceRejected)) quietSelected = false;
    return admitted;
  };
  const restoreGarden = (text: string) => {
    const fail = (reason: WorldRejected["reason"], detail?: string) =>
      new WorldRejected({ world: GARDEN_ID, reason, detail });
    if (
      !authority ||
      !(gardenBuild instanceof GardenProjection) ||
      navigation.transitioning ||
      navigation.activeWorld !== garden
    )
      return fail("proposal", "Garden is busy or not entered");
    const prepared = authority.prepareRestore(GARDEN_ID, text);
    if (prepared instanceof WorldRejected) return prepared;
    const { document } = prepared.preview(GARDEN_ID)!;
    if (!canProjectGarden(document)) return fail("document", "unsupported Garden construction");
    const before = storedEntrance();
    const next = document.entrances[0];
    if (
      next &&
      (next.id !== QUIET_SIGN.id || next.destination !== alcove.id || next.object !== QUIET_SIGN_ID)
    )
      return fail("entrance", "unsupported entrance");
    const changed = JSON.stringify(before) !== JSON.stringify(next);
    if (changed && before && !navigation.canRemoveEntrance(before.id))
      return fail("entrance", "active visit");
    if (
      changed &&
      next &&
      navigation.checkEntrance(entranceInput(next), before?.id) instanceof EntranceRejected
    )
      return fail("entrance", "unreachable from this viewport");
    const result = authority.commit(prepared);
    if (result instanceof WorldRejected) return result;
    if (changed && before) navigation.removeEntrance(before.id);
    if (changed && next) navigation.admitEntrance(entranceInput(next));
    quietSelected = false;
    gardenBuild.clearSelection();
    return result[0]!;
  };
  return {
    navigation,
    seed,
    garden,
    alcove,
    seedRoot,
    gardenRoot,
    quietRoot,
    quietSign: quietSignObject,
    bindGarden: (build: GardenRenderer) => {
      gardenBuild = build;
      build.sync();
    },
    gardenBuild: () => gardenBuild,
    bindInstrument: (next: GardenInstrument) => {
      instrument = next;
    },
    bindOverview: (next: typeof overview, view: typeof overviewProjection) => {
      overview = next;
      overviewProjection = view;
    },
    overviewProjection: () => overviewProjection?.(),
    overviewView: (signal: () => Point | undefined) =>
      gardenView(
        readPlants,
        () => gardenTicks,
        true,
        () => gardenBuild,
        readDocument,
        (id) => instrument?.pulse(id) ?? 0,
        signal,
      ),
    inspectionTargets: (committed: ObservedWorld): readonly InspectionTarget[] => {
      return committed.document.nodes
        .flatMap(({ id, kind }) => {
          const target =
            kind === "pot"
              ? { y: 6, radius: 24 }
              : kind === "plant"
                ? { y: -24, radius: 13 }
                : kind === "lantern"
                  ? { y: -5, radius: 14 }
                  : undefined;
          if (!target) return [];
          const at = constructionPoint(committed, id, { ...zero, y: target.y });
          return at
            ? [{ id, label: kind === "plant" ? "flower" : id, at, radius: target.radius }]
            : [];
        })
        .reverse();
    },
    bedPlants: (row: number) =>
      readPlants()
        .filter((plant) => plant.row === row)
        .toSorted((a, b) => a.column - b.column)
        .map((plant) => ({ id: plantKey(plant), column: plant.column })),
    readGardenTicks: () => gardenTicks,
    tap: (at: PointData) => {
      if (navigation.tap(navigation.observations.foreground(), at) === garden) rejectedEdits++;
    },
    makeQuietEntrance,
    restoreGarden,
    entranceControl: () => ({
      inGarden: navigation.activeWorld === garden,
      transitioning: navigation.transitioning,
      selected: quietSelected,
      bound: quietBound(),
    }),
    restoreSignSelection: (selected: boolean) => {
      quietSelected = selected && !quietBound();
    },
    focus: (target: unknown) =>
      navigation.focus(navigation.observations.foreground(), target, ({ world, kind, id }) => {
        const committed = authority?.read(world);
        if (!committed || world !== GARDEN_ID) return;
        if (kind === "area") {
          const shape = committed.document.areas.find((area) => area.id === id)?.shape;
          if (!shape) return;
          return {
            at: { x: shape.x, y: shape.y },
            width: shape.kind === "ellipse" ? shape.rx * 2 : shape.width,
            height: shape.kind === "ellipse" ? shape.ry * 2 : shape.height,
          };
        }
        const at = constructionPoint(committed, id, zero);
        if (at && committed.document.nodes.some((node) => node.id === id))
          return { at, width: 110, height: 110 };
      }),
    snapshot: () => ({
      ...navigation.snapshot(),
      seed: { ticks: seedTicks, inputs: seedInputs },
      garden: {
        ticks: gardenTicks,
        plants: readPlants().map((plant) => ({ ...plant })),
        rejectedEdits,
        build: gardenBuild?.snapshot(),
        revision: authority?.read(GARDEN_ID)?.revision,
        resources: gardenBuild instanceof GardenProjection ? gardenBuild.resources() : undefined,
        overview: overview?.(),
        notes: instrument?.notes(),
      },
      quiet: {
        selected: quietSelected,
        bound: quietBound(),
        ticks: quietTicks,
        angle: quietPendulumAngle(quietTicks),
      },
    }),
  };
}

export type WorldsSnapshot = ReturnType<ReturnType<typeof createWorlds>["snapshot"]>;
type WorldsWindow = Window & { __finalBeastWorlds?: ReturnType<typeof createWorlds> };

function makeWorldControl(world: WorldActor, construction: ReturnType<typeof createWorlds>) {
  const panel = document.createElement("section");
  panel.id = "worlds-controls";
  panel.setAttribute("aria-label", "World entrance authoring");
  const status = document.createElement("p");
  status.id = "worlds-control-status";
  status.setAttribute("role", "status");
  const button = document.createElement("button");
  button.id = "worlds-make-entrance";
  button.type = "button";
  button.setAttribute("aria-describedby", status.id);
  button.textContent = "Make Entrance";
  panel.append(status, button);
  document.body.append(panel);

  let disposed = false;
  let busy = false;
  let feedback = "";
  let previous = "";

  const refresh = () => {
    if (disposed) return;
    const { inGarden, transitioning, selected, bound } = construction.entranceControl();
    panel.hidden = !inGarden || transitioning;
    if (panel.hidden) return;
    const enabled = selected && !busy && !bound;
    const message = busy
      ? "Making entrance…"
      : bound
        ? "Zoom into the aperture beside the sign."
        : feedback ||
          (selected ? "Quiet Alcove sign selected." : "Tap the Quiet Alcove sign to select it.");
    const next = `${message}|${enabled}|${bound}`;
    if (next === previous) return;
    previous = next;
    button.hidden = bound;
    button.disabled = !enabled;
    status.textContent = message;
  };

  const click = () => {
    if (button.disabled || panel.hidden || disposed) return;
    busy = true;
    feedback = "";
    refresh();
    requestEdit(
      world,
      () =>
        Effect.sync(() => {
          const result = construction.makeQuietEntrance();
          if (result instanceof EntranceRejected) feedback = `Entrance rejected: ${result.reason}.`;
          busy = false;
          refresh();
        }),
      () => {
        busy = false;
        feedback = "Finish the current gesture and try again.";
        refresh();
      },
    );
  };

  button.addEventListener("click", click);
  refresh();
  return {
    refresh,
    dispose: () => {
      disposed = true;
      button.removeEventListener("click", click);
      panel.remove();
    },
  };
}

type GardenAction = () => Effect.Effect<void, unknown>;

function makeGardenControl(
  world: WorldActor,
  construction: ReturnType<typeof createWorlds>,
  build: GardenRenderer,
) {
  const panel = document.createElement("section");
  panel.id = "garden-controls";
  panel.setAttribute("aria-label", "Garden construction");
  const status = document.createElement("p");
  status.id = "garden-control-status";
  status.setAttribute("role", "status");
  const buttons = new Map<string, HTMLButtonElement>();
  const tools = document.createElement("details");
  const toolsSummary = document.createElement("summary");
  toolsSummary.className = "garden-tools-summary";
  toolsSummary.textContent = "Garden tools";
  const narrow = window.matchMedia("(max-width: 520px)");
  const syncTools = () => {
    tools.open = !narrow.matches;
  };
  syncTools();
  narrow.addEventListener("change", syncTools);
  tools.append(toolsSummary);
  const add = (id: string, text: string, action: GardenAction) => {
    const button = document.createElement("button");
    button.id = id;
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", () => run(action));
    buttons.set(id, button);
    tools.append(button);
  };
  panel.append(status, tools);
  document.body.append(panel);

  let disposed = false;
  let busy = false;
  let feedback = "";
  let previous = "";
  const reason = (error: unknown) =>
    typeof error === "object" && error && "reason" in error
      ? String((error as { reason: unknown }).reason)
      : "rejected";

  const run = (action: GardenAction) => {
    if (busy || disposed) return;
    const navigation = construction.navigation;
    if (navigation.authorize(navigation.observations.foreground(), "interact")) return;
    busy = true;
    feedback = "";
    refresh();
    requestEdit(
      world,
      () =>
        Effect.matchEffect(action(), {
          onFailure: (error) =>
            Effect.sync(() => {
              feedback = `Rejected: ${reason(error)}.`;
              busy = false;
              refresh();
            }),
          onSuccess: () =>
            Effect.sync(() => {
              busy = false;
              refresh();
            }),
        }),
      () => {
        busy = false;
        feedback = "Finish the current gesture and try again.";
        refresh();
      },
    );
  };

  add("garden-align", "Align & link row", () => build.alignRow());
  add("garden-group", "Group row + pot D", () => build.groupOuter());
  add("garden-extract", "Extract selected pot", () => build.extractSelected());
  add("garden-separate", "Separate outer group", () => build.separateOuter());
  add("garden-walk", "Lay pond walk", () => build.layWalk());
  add("garden-policy", "Use Capped Sum", () =>
    Effect.sync(() => {
      build.setPolicy(build.areaPolicy === "strongest" ? "capped-sum" : "strongest");
    }),
  );
  add("garden-range", "Try lantern beyond end", () => build.rejectLanternRange());
  if (build instanceof GardenProjection) {
    const { details, button } = worldDocumentControls({
      title: "Garden",
      world: GARDEN_ID,
      execution: build.execution,
      run,
      restore: (text) => {
        const result = construction.restoreGarden(text);
        if (result instanceof WorldRejected) return result;
      },
    });
    details.append(
      button("Link pond walk", () => build.adjustWalk("link")),
      button("Change linked walk extent", () => build.adjustWalk("extent")),
      button("Run ordered cue", () =>
        Effect.sleep("100 millis").pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const outcome = runScheduled(build.execution, [
                {
                  tick: 1,
                  order: 2,
                  changes: [
                    {
                      world: GARDEN_ID,
                      edits: [{ kind: "move", id: "pot-d", edit: { translate: { x: 10, y: 0 } } }],
                    },
                  ],
                },
                {
                  tick: 1,
                  order: 1,
                  changes: [
                    { world: GARDEN_ID, edits: [{ kind: "area-policy", policy: "capped-sum" }] },
                  ],
                },
              ]);
              build.sync();
              const failure =
                outcome instanceof WorldRejected
                  ? outcome
                  : outcome.find(({ outcome: result }) => result instanceof WorldRejected)?.outcome;
              return failure instanceof WorldRejected ? Effect.fail(failure) : Effect.void;
            }),
          ),
        ),
      ),
    );
    tools.append(details);
    tools.append(
      makeFocusControl(
        [
          { label: "Mist Band", target: { world: GARDEN_ID, kind: "area", id: "mist" } },
          { label: "Sun Patch", target: { world: GARDEN_ID, kind: "area", id: "sun" } },
          {
            label: "Far lantern",
            target: { world: GARDEN_ID, kind: "object", id: LANTERN_IDS[2] },
          },
        ],
        (target) =>
          world.getSnapshot().matches({ session: { ready: "free" } })
            ? construction.focus(target)
            : new FocusRejected({ reason: "busy" }),
      ),
    );
  }

  const refresh = () => {
    if (disposed) return;
    const { inGarden, transitioning } = construction.entranceControl();
    panel.hidden = !inGarden || transitioning;
    if (panel.hidden) return;
    const state = build.controlState();
    const selected = state.selected.length;
    const message = busy
      ? "Applying…"
      : feedback ||
        (build instanceof GardenProjection && build.rowPositionFeedback()) ||
        (state.outer
          ? `${selected} selected · drag the mint group handle or extract a pot.`
          : state.row
            ? build instanceof GardenProjection
              ? "Drag the turquoise grip to the planting guide, or group with pot D."
              : "Row linked. Group it with pot D."
            : `${selected}/3 pots selected. Tap pots, then align.`);
    const policy = state.policy === "strongest" ? "Use Capped Sum" : "Use Strongest";
    const next = `${message}|${policy}|${JSON.stringify(state)}|${busy}`;
    if (next === previous) return;
    previous = next;
    status.textContent = message;
    const enabled: Record<string, boolean> = {
      "garden-align": state.align,
      "garden-group": state.group,
      "garden-extract": state.extract,
      "garden-separate": state.separate,
      "garden-walk": state.walk,
      "garden-policy": true,
      "garden-range": state.slide,
    };
    for (const [id, button] of buttons) button.disabled = busy || !enabled[id];
    buttons.get("garden-policy")!.textContent = policy;
  };

  refresh();
  return {
    refresh,
    dispose: () => {
      disposed = true;
      narrow.removeEventListener("change", syncTools);
      panel.remove();
    },
  };
}

function pondGlyph() {
  return new Graphics({ label: "Pond note pulse", visible: false, eventMode: "none" })
    .circle(0, 0, 12)
    .fill({ color: 0xffdc8f, alpha: 0.28 })
    .circle(0, 0, 8)
    .stroke({ color: 0xffdc8f, width: 2 })
    .circle(0, 0, 3)
    .fill(0xffefb8);
}

function makeInstrumentControl(
  instrument: GardenInstrument,
  sound: NoteOutput,
  pond: NoteRoute,
  root: Container,
) {
  const panel = document.createElement("details");
  panel.id = "garden-instrument";
  panel.hidden = true;
  const summary = document.createElement("summary");
  summary.textContent = "Garden instrument";
  const hint = document.createElement("p");
  hint.textContent = "Plant notes in either row. Meadow is the top row; Mist is the bottom.";
  const status = document.createElement("p");
  status.role = "status";
  const controls = instrument.beds.map((bed) => {
    const row = document.createElement("div");
    row.dataset.bed = bed.id;
    const play = document.createElement("button");
    const stop = document.createElement("button");
    stop.textContent = `Stop ${bed.name}`;
    play.onclick = () => {
      if (bed.state() === "playing") bed.send("PAUSE");
      else {
        sound.unlock();
        bed.send("PLAY");
      }
    };
    stop.onclick = () => bed.send("STOP");
    row.append(play, stop);
    return { bed, row, play, stop };
  });
  const mute = document.createElement("button");
  mute.textContent = "Mute sound";
  mute.setAttribute("aria-pressed", "false");
  mute.onclick = () => {
    sound.setMuted(!sound.muted());
    if (!sound.muted()) sound.unlock();
    mute.setAttribute("aria-pressed", String(sound.muted()));
  };
  const signal = document.createElement("details");
  const signalTitle = document.createElement("summary");
  signalTitle.textContent = "Pond signal";
  const policy = document.createElement("button");
  policy.textContent = "Use live path timing";
  let mode: RoutePolicy = "departure-time";
  policy.onclick = () => {
    mode = mode === "live" ? "departure-time" : "live";
    policy.textContent =
      mode === "live" ? "Use departure-time path timing" : "Use live path timing";
  };
  const send = document.createElement("button");
  send.textContent = "Send pond note";
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel pond note";
  const glyph = document.createElement("button");
  glyph.textContent = "Hide pulse glyph";
  glyph.setAttribute("aria-pressed", "false");
  const signalStatus = document.createElement("p");
  signalStatus.id = "pond-signal-status";
  signalStatus.role = "status";
  let hidden = false;
  let failed: string | undefined;
  const pulse = pondGlyph();
  root.addChild(pulse);
  send.onclick = () => {
    const rejected = pond.send(mode);
    if (!rejected) sound.unlock();
    failed =
      rejected?.reason === "unavailable"
        ? "Plant a flower first."
        : rejected?.reason === "path"
          ? "Lay the pond walk first."
          : rejected?.reason;
  };
  cancel.onclick = () => {
    failed = undefined;
    pond.cancel();
  };
  glyph.onclick = () => {
    hidden = !hidden;
    glyph.setAttribute("aria-pressed", String(hidden));
  };
  signal.append(signalTitle, policy, send, cancel, glyph, signalStatus);
  panel.append(summary, hint, ...controls.map(({ row }) => row), mute, status, signal);
  document.body.append(panel);
  return {
    refresh(entered: boolean) {
      panel.hidden = !entered;
      const at = entered && !hidden ? pond.position() : undefined;
      pulse.visible = Boolean(at);
      if (at) pulse.position.copyFrom(at);
      if (!entered || !panel.open) return;
      for (const { bed, play, stop } of controls) {
        const state = bed.state();
        const title = state === "playing" ? "Pause" : state === "paused" ? "Resume" : "Play";
        const label = `${title} ${bed.name}`;
        if (play.textContent !== label) play.textContent = label;
        play.disabled = state !== "playing" && !bed.planted();
        stop.disabled = state === "idle";
      }
      const accent = instrument.accent();
      const result = accent?.error
        ? `Accent rejected: ${accent.error.reason}`
        : accent
          ? "Accent moved"
          : "No accent yet";
      const text = `Notes: ${instrument.notes()} · Audio: ${sound.muted() ? "muted" : sound.state()} · ${result}`;
      if (status.textContent !== text) status.textContent = text;
      if (signal.open) {
        const transit = pond.snapshot();
        signalStatus.dataset.state = transit.kind;
        signalStatus.dataset.due = transit.kind === "travelling" ? String(transit.due) : "";
        const message =
          failed ??
          (transit.kind === "idle"
            ? "The lantern answers an octave higher."
            : transit.kind === "cancelled"
              ? transit.reason === "path"
                ? "Path no longer available."
                : "Note cancelled."
              : transit.kind === "travelling"
                ? `Note ${transit.midi} travelling · ${transit.policy}`
                : `Lantern received note ${transit.delivery.midi}.`);
        if (signalStatus.textContent !== message) signalStatus.textContent = message;
        send.disabled = transit.kind === "travelling";
        cancel.disabled = transit.kind !== "travelling";
        policy.disabled = transit.kind === "travelling";
      }
    },
    snapshot: () => ({ glyphHidden: hidden, open: panel.open, signalOpen: signal.open }),
    restore(state?: { glyphHidden: boolean; open: boolean; signalOpen: boolean }) {
      hidden = state?.glyphHidden ?? false;
      glyph.setAttribute("aria-pressed", String(hidden));
      panel.open = state?.open ?? false;
      signal.open = state?.signalOpen ?? false;
    },
    dispose: () => {
      panel.remove();
      if (!pulse.destroyed) pulse.destroy();
    },
  };
}

export const mountWorlds = (world: WorldActor, cutover = false) =>
  Effect.gen(function* () {
    const live = world.getSnapshot().context.live;
    if (!live) return yield* Effect.die("The Worlds proof requires a live World");
    const construction = yield* editWorld(world, (space) =>
      Effect.gen(function* () {
        const authority =
          cutover &&
          WorldExecution.open([
            emptyWorld("seed-planet"),
            gardenDocument(QUIET_SIGN.at),
            emptyWorld("quiet-alcove"),
          ]);
        if (authority instanceof WorldRejected) return yield* Effect.fail(authority);
        const worlds = createWorlds(live.camera, authority || undefined);
        yield* space.mount(() => worlds.navigation.root);
        for (const root of worlds.navigation.worldRoots()) space.registerBoundary(root);
        worlds.bindGarden(
          authority
            ? new GardenProjection(space, worlds.gardenRoot, authority, worlds.readGardenTicks)
            : yield* mountGardenBuild(space, worlds.gardenRoot, worlds.readGardenTicks),
        );
        return worlds;
      }),
    );
    live.camera.write(seedStartLens(live.camera.viewport()));
    const garden = construction.gardenBuild();
    const entered = () => {
      const visit = construction.entranceControl();
      return visit.inGarden && !visit.transitioning;
    };
    const instrumentControl =
      garden instanceof GardenProjection
        ? yield* Effect.gen(function* () {
            const sound = yield* makeNoteOutput(webAudioDevice(), () =>
              entered() ? live.camera.read() : undefined,
            );
            const instrument = yield* startGardenInstrument({
              execution: garden.execution,
              entered,
              held: () => world.getSnapshot().context.lease?.mode === "grab",
              plants: construction.bedPlants,
              audio: sound,
            });
            construction.bindInstrument(instrument);
            const pond = yield* startGardenPond(garden.execution, sound, instrument.pondOutput);
            return yield* Effect.acquireRelease(
              Effect.sync(() => {
                const controls = makeInstrumentControl(
                  instrument,
                  sound,
                  pond,
                  construction.gardenRoot,
                );
                const observations = construction.navigation.observations;
                const unbind = observations.bind(GARDEN_ID, {
                  read: () => garden.committed,
                  targets: construction.inspectionTargets,
                });
                let overview: SecondaryObservation | undefined;
                const monitor = mountObservationPanel(live, {
                  title: "Garden overview",
                  observation: () => overview,
                  view: () =>
                    construction.overviewView(() =>
                      overview?.showsGlyph() ? pond.position() : undefined,
                    ),
                });
                construction.bindOverview(() => overview?.snapshot(), monitor.view);
                const capture = () => ({
                  selected: garden.controlState().selected,
                  signSelected: construction.entranceControl().selected,
                  overviewOpen: monitor.isOpen(),
                  expression: controls.snapshot(),
                });
                const refresh = () => {
                  controls.refresh(Boolean(overview));
                  monitor.refresh(Boolean(overview));
                };
                const detach = observations.preserve<ReturnType<typeof capture>>(GARDEN_ID, {
                  capture,
                  leave() {
                    overview = undefined;
                    instrument.leave();
                    pond.cancel();
                    refresh();
                  },
                  restore(saved) {
                    overview = observations.secondary("garden-overview", {
                      x: 36,
                      y: 54,
                      zoom: 0.66,
                    });
                    garden.setSelection(saved?.selected ?? []);
                    construction.restoreSignSelection(saved?.signSelected ?? false);
                    controls.restore(saved?.expression);
                    monitor.setOpen(saved?.overviewOpen ?? false);
                    refresh();
                  },
                });
                return {
                  refresh,
                  dispose() {
                    detach();
                    unbind();
                    monitor.dispose();
                    controls.dispose();
                  },
                };
              }),
              (control) => Effect.sync(control.dispose),
            );
          })
        : undefined;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        let resumeInput: (() => void) | undefined;
        const { navigation } = construction;
        const control = makeWorldControl(world, construction);
        const gardenControl = garden ? makeGardenControl(world, construction, garden) : undefined;
        const stopZoom = live.onZoom((at, delta, before) => {
          navigation.zoom(navigation.observations.foreground(), at, delta, before);
          if (navigation.transitioning) resumeInput ??= live.suspendInput();
        });
        const stopTap = live.onTap((at) => construction.tap(at));
        const stopFrame = live.onFrame((deltaMS) => {
          navigation.tick(deltaMS);
          if (!(garden instanceof GardenProjection)) garden?.sync();
          control.refresh();
          gardenControl?.refresh();
          instrumentControl?.refresh();
          if (!navigation.transitioning && resumeInput) {
            resumeInput();
            resumeInput = undefined;
          }
        });
        const debug = window as WorldsWindow;
        debug.__finalBeastWorlds = construction;
        return () => {
          stopZoom();
          stopTap();
          stopFrame();
          control.dispose();
          gardenControl?.dispose();
          if (garden instanceof GardenProjection) garden.dispose();
          resumeInput?.();
          if (debug.__finalBeastWorlds === construction) delete debug.__finalBeastWorlds;
        };
      }),
      (detach) => Effect.sync(detach),
    );
    return construction;
  });
