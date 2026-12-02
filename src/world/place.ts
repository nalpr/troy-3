import type { Container } from "pixi.js";
import type { LiveWorld, NoteOutput, WorldExecution, WorldScene } from "../engine";
import type { Feel } from "../kit/feel";
import type { makeHud } from "../kit/hud";
import type { Projection } from "../kit/projection";

/** What every place gets: the one live World, the one headless authority, feelings, sound, chrome. */
export type Ctx = Readonly<{
  live: LiveWorld;
  execution: WorldExecution;
  feel: Feel;
  sound: NoteOutput;
  hud: ReturnType<typeof makeHud>;
}>;

export type Place = Readonly<{
  id: string;
  scene: WorldScene;
  projection: Projection;
  /** the foreground object for a document node (entrances anchor on these) */
  object: (id: string) => Container | undefined;
  /** proof hooks: screen-independent facts about the place */
  facts: () => Record<string, unknown>;
}>;

export const DIV_SCALE = 0.4;
