import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Container } from "pixi.js";
import { bindLanguageObservation, LANGUAGE_ROOM, openLanguageRoom } from "./language-room";
import { projectLens } from "./lens";
import type { NoteIntent } from "./note-audio";
import { createObservation } from "./observation";
import type { SecondaryObservation } from "./observation-session";
import { zero } from "./spatial-affine";
import { WorldNavigation, type WorldScene } from "./world-navigation";

test("a foreground strike plays one cue while the same identity is inspected from two scales", async () => {
  const notes: NoteIntent[] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const room = yield* openLanguageRoom((note) => {
        notes.push(note);
      });
      const viewport = { width: 260, height: 150 };
      const fern = room.targets().find(({ id }) => id === "fern")!;
      for (const zoom of [0.64, 4]) {
        const view = createObservation({ ...fern.at, zoom }, room.targets);
        view.inspect(projectLens(view.read(), viewport, fern.at), viewport);
        expect(view.selection()?.id).toBe("fern");
        view.toggleGlyph();
      }
      expect(notes).toEqual([]);
      expect(room.strike({ x: 0, y: -70 })).toBeUndefined();
      expect(room.strike(fern.at)).toBe("fern");
      yield* Effect.repeat(Effect.yieldNow, { times: 8 });
      yield* TestClock.adjust(200);
      yield* Effect.repeat(Effect.yieldNow, { times: 8 });
      expect(room.pulse("fern")).toBeGreaterThan(0);
      expect(room.pulse("gear")).toBe(0);
      expect(notes).toEqual([{ midi: 65, durationMs: 360, at: fern.at }]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("the chime consumer restores its observation from the existing navigation visit without its UI", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const room = yield* openLanguageRoom(() => {});
      const viewport = { width: 400, height: 260 };
      let lens = { ...zero, zoom: 2 };
      const camera = {
        read: () => lens,
        write: (value: typeof lens) => {
          lens = value;
        },
        viewport: () => viewport,
        zoomRange: { min: 0.1, max: 8 },
      };
      const scene = (id: string): WorldScene => ({
        id,
        view: () => ({ container: new Container(), sync: () => {} }),
        tick: () => {},
        tap: () => {},
      });
      const home = scene(LANGUAGE_ROOM);
      const next = scene("other");
      const nav = new WorldNavigation(camera, home, [
        {
          id: "look-through",
          label: "Look through",
          source: home,
          at: zero,
          radius: 45,
          apertureRadius: 38,
          destination: { world: next, focus: zero, zoom: 1.5 },
        },
      ]);
      let shown: SecondaryObservation | undefined;
      let foregroundGlow = false;
      const detach = bindLanguageObservation(nav, room, {
        capture: () => ({ foregroundGlow, overviewOpen: true }),
        show: (overview, saved) => {
          shown = overview;
          foregroundGlow = saved?.foregroundGlow ?? true;
        },
      });
      expect(shown?.readWorld()).toBe(room.readWorld());
      expect(nav.authorize(shown!, "entrance")).toMatchObject({ reason: "read-only" });
      foregroundGlow = false;
      shown?.pan({ x: 4, y: 9 });
      const before = shown;
      const expected = before?.snapshot().lens;
      const settle = () => {
        nav.tick(0);
        nav.tick(350);
        nav.tick(0);
      };
      nav.zoom(nav.observations.foreground(), { x: 200, y: 130 }, -1, lens);
      settle();
      expect(shown).toBeUndefined();
      const prior = lens;
      camera.write({ ...lens, zoom: 0.5 });
      nav.zoom(nav.observations.foreground(), { x: 200, y: 130 }, 1, prior);
      settle();
      expect(shown).toBe(before);
      expect(shown?.snapshot().lens).toEqual(expected);
      expect(foregroundGlow).toBe(false);
      expect(lens).toEqual({ ...zero, zoom: 2 });
      detach();
      nav.root.destroy({ children: true });
    }).pipe(Effect.scoped),
  );
});
