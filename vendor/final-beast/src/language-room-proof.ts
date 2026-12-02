import { Effect } from "effect";
import { Container, Graphics, Text } from "pixi.js";
import { makeFocusControl } from "./focus-control";
import {
  bindLanguageObservation,
  chimes,
  LANGUAGE_ROOM,
  openLanguageRoom,
  type LanguageRoom,
} from "./language-room";
import { makeNoteOutput, webAudioDevice } from "./note-audio";
import { mountObservationPanel } from "./observation-panel";
import type { SecondaryObservation } from "./observation-session";
import { FocusRejected } from "./spatial-focus";
import { editWorld, type WorldActor } from "./world";
import { WorldNavigation, type WorldScene } from "./world-navigation";

function inscription(text: string, x: number, y: number, size: number, fill = 0xdbead9) {
  return new Text({
    text,
    position: { x, y },
    anchor: 0.5,
    style: { fontFamily: "monospace", fontSize: size, fill, letterSpacing: 1.2 },
  });
}

function languageView(room: LanguageRoom, zoom: () => number, show: () => boolean) {
  const container = new Container({ label: "Language of Worlds" });
  const background = new Graphics()
    .roundRect(-246, -178, 492, 356, 18)
    .fill(0x152324)
    .stroke({ color: 0x627f70, width: 2 })
    .roundRect(-223, -62, 212, 166, 18)
    .fill(0x223f38)
    .roundRect(11, -62, 212, 166, 18)
    .fill(0x403331)
    .moveTo(-246, 126)
    .lineTo(246, 126)
    .stroke({ color: 0x627f70, width: 1 });
  container.addChild(
    background,
    inscription("THE LANGUAGE OF WORLDS", 0, -137, 21),
    inscription("FOREST / MACHINE", 0, -106, 13, 0xa9c8b7),
    inscription("FIND A CHIME · FOCUS · TAP TO HEAR IT", 0, 151, 11, 0xa9c8b7),
  );
  const entries = chimes.map((chime, index) => {
    const anchor = room.targets()[index]!.at;
    const key = new Container({ label: chime.id, position: anchor });
    const glow = new Graphics({ alpha: 0 })
      .circle(0, 0, 43)
      .fill({ color: chime.color, alpha: 0.2 })
      .circle(0, 0, 38)
      .stroke({ color: chime.color, width: 2 });
    const silhouette = new Graphics()
      .circle(0, 0, 32)
      .fill(chime.color)
      .circle(0, 0, 11)
      .fill(0x172e2a);
    const detail = new Graphics()
      .circle(0, 0, 32)
      .fill(0x192f2e)
      .stroke({ color: chime.color, width: 2 });
    if (chime.id === "fern") {
      detail
        .moveTo(-14, 19)
        .quadraticCurveTo(-8, 10, 15, -19)
        .stroke({ color: chime.color, width: 2 });
      for (const slot of [-1, 0, 1]) {
        detail
          .ellipse(-8 + slot * 5, -1 - slot * 9, 9, 4)
          .fill(chime.color)
          .ellipse(6 + slot * 5, 4 - slot * 9, 8, 4)
          .fill(0x52a783);
      }
    } else {
      for (let i = 0; i < 12; i++) {
        const angle = (i * Math.PI) / 6;
        detail.circle(Math.cos(angle) * 21, Math.sin(angle) * 21, 4).fill(chime.color);
      }
      detail
        .circle(0, 0, 15)
        .stroke({ color: chime.color, width: 4 })
        .circle(0, 0, 4)
        .fill(chime.color);
    }
    key.addChild(glow, silhouette, detail, inscription(chime.label, 0, 59, 13));
    container.addChild(key);
    return { chime, glow, silhouette, detail };
  });
  return {
    container,
    sync() {
      const detailed = zoom() >= 1.2;
      for (const { chime, glow, silhouette, detail } of entries) {
        silhouette.visible = !detailed;
        detail.visible = detailed;
        glow.alpha = show() ? room.pulse(chime.id) : 0;
      }
    },
  };
}

export const mountLanguageRoom = Effect.fn("LanguageRoom.mount")(function* (world: WorldActor) {
  const live = world.getSnapshot().context.live!;
  const sound = yield* makeNoteOutput(webAudioDevice(), live.camera.read);
  const room = yield* openLanguageRoom(sound.play);
  let overview: SecondaryObservation | undefined;
  let foregroundGlow = true;
  const scene: WorldScene = {
    id: LANGUAGE_ROOM,
    view: () =>
      languageView(
        room,
        () => live.camera.read().zoom,
        () => foregroundGlow,
      ),
    tick: () => {},
    tap: (at) => {
      if (room.strike(at)) sound.unlock();
    },
  };
  const navigation = new WorldNavigation(live.camera, scene, []);
  yield* editWorld(world, (space) => space.mount(() => navigation.root));
  live.camera.write({ x: 0, y: 0, zoom: Math.min(1, live.camera.viewport().width / 520) });
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const monitor = mountObservationPanel(live, {
        title: "Chime overview",
        observation: () => overview,
        view: () =>
          languageView(
            room,
            () => overview!.read().zoom,
            () => overview?.showsGlyph() ?? false,
          ),
      });
      const detachObservation = bindLanguageObservation(navigation, room, {
        capture: () => ({ foregroundGlow, overviewOpen: monitor.isOpen() }),
        show(next, saved) {
          overview = next;
          if (next) {
            foregroundGlow = saved?.foregroundGlow ?? true;
            monitor.setOpen(saved?.overviewOpen ?? true);
          }
          monitor.refresh(Boolean(next));
        },
      });
      const panel = document.createElement("section");
      panel.id = "language-controls";
      panel.setAttribute("aria-label", "Language of Worlds controls");
      panel.append(
        makeFocusControl(
          chimes.map(({ label, id }) => ({
            label,
            target: { world: LANGUAGE_ROOM, kind: "object", id },
          })),
          (target) =>
            world.getSnapshot().matches({ session: { ready: "free" } })
              ? navigation.focus(navigation.observations.foreground(), target, room.bounds)
              : new FocusRejected({ reason: "busy" }),
        ),
      );
      const toggle = document.createElement("button");
      toggle.textContent = "Hide foreground glow";
      toggle.onclick = () => {
        foregroundGlow = !foregroundGlow;
        toggle.setAttribute("aria-pressed", String(!foregroundGlow));
      };
      const status = document.createElement("p");
      status.className = "chime-status";
      status.role = "status";
      panel.append(toggle, status);
      document.body.append(panel);
      const stopTap = live.onTap((at) => navigation.tap(navigation.observations.foreground(), at));
      const stopFrame = live.onFrame((ms) => {
        navigation.tick(ms);
        monitor.refresh(Boolean(overview));
        const { played, last } = room.snapshot();
        const label = played ? `${last} · Notes: ${played}` : "Tap a chime · Notes: 0";
        if (status.textContent !== label) status.textContent = label;
        status.dataset.representation = live.camera.read().zoom >= 1.2 ? "detail" : "silhouette";
        status.dataset.audio = sound.state();
      });
      return () => {
        stopFrame();
        stopTap();
        detachObservation();
        monitor.dispose();
        panel.remove();
      };
    }),
    (dispose) => Effect.sync(dispose),
  );
});
