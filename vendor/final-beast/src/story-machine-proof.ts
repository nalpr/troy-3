import { Effect } from "effect";
import { Container, Graphics, Text } from "pixi.js";
import { FEELINGS, HEROES, startStory, storyDocument, type StoryMachine } from "./story-machine";
import { editWorld, type WorldActor } from "./world";
import { WorldRejected } from "./world-document";
import { WorldExecution } from "./world-execution";

const stageText = (text: string, x: number, y: number, fontSize: number, fill = 0xeeeece) =>
  new Text({
    text,
    position: { x, y },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize, fill, letterSpacing: 1 },
  });

function moonStage() {
  const root = new Container({ label: "Moon Gate stage" });
  const set = new Graphics()
    .roundRect(-288, -192, 576, 384, 22)
    .fill(0x17243c)
    .stroke({ color: 0x548590, width: 2 })
    .circle(112, -106, 35)
    .fill({ color: 0xd6e8ca, alpha: 0.9 })
    .circle(129, -112, 30)
    .fill(0x17243c)
    .roundRect(-239, 55, 480, 28, 8)
    .fill(0x3a495c)
    .stroke({ color: 0x67869a, width: 1.5 })
    .roundRect(128, -42, 72, 97, 18)
    .fill(0x14303e)
    .stroke({ color: 0x70929f, width: 3 })
    .roundRect(-66, 48, 25, 7, 3)
    .fill(0xb1937c);
  for (const x of [-212, -145, -55, 15, 100, 143, 227])
    set.moveTo(x, 62).lineTo(x, 76).stroke({ color: 0x82979a, width: 1 });
  const light = new Graphics({ visible: false })
    .circle(164, 6, 62)
    .fill({ color: 0xffd57b, alpha: 0.12 })
    .roundRect(136, -34, 56, 87, 14)
    .fill({ color: 0xffd57b, alpha: 0.32 })
    .roundRect(128, -42, 72, 97, 18)
    .stroke({ color: 0xffd57b, width: 3 });
  const hero = new Container();
  const moth = new Graphics()
    .ellipse(-12, -4, 15, 10)
    .fill(0x9ce6e1)
    .ellipse(12, -4, 15, 10)
    .fill(0x9ce6e1)
    .circle(0, 0, 7)
    .fill(0xffe4a3);
  const fox = new Graphics()
    .poly([-19, -14, -4, -9, 6, -9, 19, -16, 15, 13, -12, 13])
    .fill(0xf1a16e)
    .poly([-12, 8, 15, 8, 0, 18])
    .fill(0xffe4a3)
    .circle(-6, 0, 2)
    .fill(0x17243c)
    .circle(6, 0, 2)
    .fill(0x17243c);
  hero.addChild(moth, fox);
  const lantern = new Graphics()
    .roundRect(-8, -10, 16, 20, 4)
    .fill(0xffd57b)
    .stroke({ color: 0x80664f, width: 2 })
    .moveTo(-4, -11)
    .quadraticCurveTo(0, -17, 4, -11)
    .stroke({ color: 0xffd57b, width: 2 });
  const badge = stageText("◆ MOON GATE REACHED", 0, 144, 15, 0xffd57b);
  root.addChild(
    set,
    light,
    lantern,
    hero,
    badge,
    stageText("STORY MACHINE", 0, -157, 23),
    stageText("THE MOON GATE", 0, -123, 14, 0xa9d6df),
    stageText("CAST A HERO  ·  CARRY THE LIGHT ACROSS", 0, 111, 12, 0xa9d6df),
  );
  return {
    root,
    paint(state: ReturnType<StoryMachine["snapshot"]>) {
      hero.position.copyFrom(state.hero);
      hero.alpha = state.choice ? 1 : 0.45;
      moth.visible = state.choice?.hero !== "Fox";
      fox.visible = state.choice?.hero === "Fox";
      lantern.position.set(
        state.gateLit ? state.hero.x + 30 : -54,
        state.gateLit ? state.hero.y + 4 : 35,
      );
      light.visible = state.gateLit;
      badge.visible = state.milestone !== null;
    },
  };
}

const progressKey = "final-beast:story-machine:progress:v1";

function storyControls(story: StoryMachine) {
  const panel = document.createElement("section");
  panel.id = "story-controls";
  panel.setAttribute("aria-label", "Story Machine controls");
  const status = document.createElement("p");
  status.role = "status";
  const button = (label: string, act: () => void) => {
    const control = document.createElement("button");
    control.type = "button";
    control.textContent = label;
    control.onclick = act;
    return control;
  };
  let hero: (typeof HEROES)[number] | undefined;
  let feeling: (typeof FEELINGS)[number] | undefined;
  let saved = "";
  const cast = () => {
    if (hero && feeling) story.choose({ hero, feeling });
  };
  const heroes = HEROES.map((name) =>
    button(`Choose ${name}`, () => {
      hero = name;
      cast();
    }),
  );
  const feelings = FEELINGS.map((name) =>
    button(`Feel ${name}`, () => {
      feeling = name;
      cast();
    }),
  );
  const prop = button("Pick up lantern", () => story.holdLantern(!story.snapshot().gateLit));
  const play = button("Play scene", () => {
    if (story.snapshot().playback === "performing") story.pause();
    else story.play();
  });
  const reset = button("Reset playback", () => story.reset());
  const save = button("Save progress", () => {
    try {
      localStorage.setItem(progressKey, story.exportProgress());
      saved = "Progress saved.";
    } catch {
      saved = "Progress storage unavailable.";
    }
  });
  const restore = button("Restore progress", () => {
    try {
      const payload = localStorage.getItem(progressKey);
      saved = !payload
        ? "No saved progress."
        : story.restoreProgress(payload)
          ? "Saved progress is invalid."
          : "Progress restored.";
    } catch {
      saved = "Progress storage unavailable.";
    }
  });
  const title = document.createElement("strong");
  title.textContent = "Cast the Moon Gate";
  panel.append(title, ...heroes, ...feelings, prop, play, reset, save, restore, status);
  document.body.append(panel);
  return {
    refresh(state: ReturnType<StoryMachine["snapshot"]>) {
      const idle = state.playback === "idle";
      heroes.forEach((control, index) => {
        control.disabled = !idle;
        control.setAttribute("aria-pressed", String(hero === HEROES[index]));
      });
      feelings.forEach((control, index) => {
        control.disabled = !idle;
        control.setAttribute("aria-pressed", String(feeling === FEELINGS[index]));
      });
      play.disabled = !state.choice;
      const label = idle
        ? "Play scene"
        : state.playback === "paused"
          ? "Resume scene"
          : "Pause scene";
      if (play.textContent !== label) play.textContent = label;
      const propLabel = state.gateLit ? "Set down lantern" : "Pick up lantern";
      if (prop.textContent !== propLabel) prop.textContent = propLabel;
      const text = [
        state.choice
          ? `${state.choice.feeling} ${state.choice.hero}`
          : "Choose a hero and a feeling.",
        state.gateLit ? "Gate lit" : "Gate dark",
        state.milestone ? "Moon Gate reached" : "No milestone",
        state.rejection && `Cue rejected: ${state.rejection.reason}`,
        saved,
      ]
        .filter(Boolean)
        .join(" · ");
      if (status.textContent !== text) status.textContent = text;
      status.dataset.revision = String(state.revision);
      status.dataset.heroX = String(state.hero.x);
    },
    dispose: () => panel.remove(),
  };
}

export const mountStoryMachine = Effect.fn("StoryMachine.mount")(function* (world: WorldActor) {
  const live = world.getSnapshot().context.live!;
  const execution = WorldExecution.open([storyDocument()]);
  if (execution instanceof WorldRejected) return yield* execution;
  const stage = moonStage();
  yield* editWorld(world, (space) => space.mount(() => stage.root));
  live.camera.write({ x: 0, y: 0, zoom: Math.min(1, live.camera.viewport().width / 592) });
  const story = yield* startStory(
    execution,
    () => world.getSnapshot().context.lease?.mode === "grab",
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const controls = storyControls(story);
      const paint = () => {
        const state = story.snapshot();
        stage.paint(state);
        controls.refresh(state);
      };
      const unsubscribe = live.onFrame(paint);
      paint();
      return () => {
        unsubscribe();
        controls.dispose();
      };
    }),
    (dispose) => Effect.sync(dispose),
  );
});
