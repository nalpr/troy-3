/**
 * TROY·3 — one World, three places. The headless WorldExecution holds three World documents
 * (ring, forge, vault); final-beast WorldNavigation projects them through one camera with
 * entrances anchored on live objects (TiDivi's eye → VAULT, DiViS's slot → FORGE).
 * Zoom (wheel / pinch) into a door to enter; zoom out (or ↩) to Return to the exact view.
 */
import { Effect } from "effect";
import {
  constructionPoint,
  editWorld,
  EntranceRejected,
  makeNoteOutput,
  mountObservationPanel,
  projectLens,
  WorldExecution,
  WorldNavigation,
  WorldRejected,
  type SecondaryObservation,
} from "../engine";
import { boot, hold } from "../kit/boot";
import { makeFeel } from "../kit/feel";
import { makeHud } from "../kit/hud";
import { webAudioDevice } from "../engine";
import { makeForge } from "./forge";
import { sigil } from "./lore";
import { FORGE, forgeDocument, RING, ringDocument, VAULT, vaultDocument } from "./model";
import { makeRing } from "./ring";
import { makeVault } from "./vault";
import { makeGame } from "../game/game";
import { makeProgress, progressDocument } from "../game/progress";

boot((world, live) =>
  Effect.gen(function* () {
    const execution = WorldExecution.open([ringDocument(), forgeDocument(), vaultDocument(), progressDocument()]);
    if (execution instanceof WorldRejected) return yield* execution;
    const feel = makeFeel();
    yield* Effect.addFinalizer(() => Effect.sync(feel.dispose));
    const sound = yield* makeNoteOutput(webAudioDevice(), () => {
      const l = live.camera.read();
      return { x: l.x, y: l.y };
    });
    const hud = makeHud(world, document.getElementById("world")!);
    yield* Effect.addFinalizer(() => Effect.sync(hud.dispose));
    const ctx = { live, execution, feel, sound, hud } as const;
    const ring = yield* makeRing(ctx);
    const forge = yield* makeForge(ctx);
    const vault = yield* makeVault(ctx);
    const places = { [RING]: ring, [FORGE]: forge, [VAULT]: vault } as const;

    // ---- one navigation: home = RING; entrances come from the RING document
    const navigation = new WorldNavigation(live.camera, ring.scene, [], [forge.scene, vault.scene]);
    const fit = () => {
      const v = live.camera.viewport();
      return Math.min(1.1, v.width / 920, v.height / 700);
    };
    for (const e of execution.read(RING)!.document.entrances) {
      const object = ring.object(e.object);
      const destination = places[e.destination as keyof typeof places];
      if (!object || !destination) return yield* new EntranceRejected({ reason: "missing-reference" });
      const admitted = navigation.admitEntrance({
        id: e.id,
        label: e.destination === VAULT ? sigil.look : sigil.print,
        source: ring.scene,
        object,
        point: e.point,
        radius: e.radius,
        apertureRadius: e.apertureRadius,
        destination: { world: destination.scene, focus: e.focus, zoom: e.zoom * fit() },
      });
      if (admitted instanceof EntranceRejected) return yield* admitted;
    }
    yield* editWorld(world, (space) => space.mount(() => navigation.root));
    const home = () => {
      const v = live.camera.viewport();
      // fit the whole ring (horns + sigils ≈ 720 wide) below the level card
      const zoom = Math.min(1.3, v.width / 740, (v.height - 150) / 760);
      return { x: 0, y: -60 / zoom, zoom };
    };
    live.camera.write(home());

    // ---- Lenses: a read-only second Lens on the VAULT, preserved across visits
    const { observations } = navigation;
    let overview: SecondaryObservation | undefined;
    const monitor = mountObservationPanel(live, { title: "◉", observation: () => overview, view: () => vault.projection.view("preview") });
    yield* Effect.addFinalizer(() => Effect.sync(() => monitor.dispose()));
    yield* hold(() => observations.bind(VAULT, { read: () => ({ ...vault.projection.current(), revision: vault.projection.committed.revision }), targets: vault.targets }));
    yield* hold(() =>
      observations.preserve<{ open: boolean }>(VAULT, {
        capture: () => ({ open: monitor.isOpen() }),
        leave: () => {
          overview = undefined;
          vault.leave();
        },
        restore: (saved) => {
          overview = observations.secondary("vault-eye", { x: 0, y: 0, zoom: 0.24 });
          monitor.setOpen(saved?.open ?? true);
        },
      }),
    );
    yield* hold(() => observations.preserve(FORGE, { capture: () => undefined, leave: () => forge.leave(), restore: () => {} }));
    yield* hold(() => observations.preserve(RING, { capture: () => undefined, leave: () => ring.play(false), restore: () => ring.play(true) }));

    // ---- chrome: ↩ Return, sound, and the vault's record buttons
    const back = () => {
      const top = navigation.snapshot().activeVisit;
      if (!top || navigation.transitioning) return;
      const v = live.camera.viewport();
      const lens = live.camera.read();
      world.send({ type: "WHEEL", at: { x: v.width / 2, y: v.height / 2 }, delta: 600 * Math.log(lens.zoom / top.returnZoom) + 2 });
    };
    hud.add({ glyph: "↩", title: "return", place: "inside", act: back, cls: "back" });
    hud.add({ glyph: "♪", title: "sound", act: () => (sound.unlock(), sound.setMuted(!sound.muted())), cls: "sound" });
    hud.add({ glyph: "⎙", title: "save", place: VAULT, act: () => vault.actions.save(), cls: "save" });
    hud.add({ glyph: "⟲", title: "restore", place: VAULT, act: () => vault.actions.restore(), cls: "restore" });
    hud.add({ glyph: "☠", title: "forged restore", place: VAULT, act: () => vault.actions.forge(), cls: "forge" });
    hud.add({ glyph: "⏱", title: "ritual", place: VAULT, act: () => vault.actions.ritual(), cls: "ritual" });
    hud.add({ glyph: "⎆", title: "carry", place: FORGE, act: () => (sound.unlock(), forge.carry()), cls: "carry" });

    // ---- the game: levels over the one World; progress is itself a World document
    const progress = makeProgress(execution, (() => {
      try {
        return localStorage;
      } catch {
        return undefined;
      }
    })());
    const lost = progress.load();
    if (lost) console.info("progress refused, starting fresh:", lost.reason);
    const doorOf = (place: string) => {
      const e = execution.read(RING)!.document.entrances.find((x) => x.destination === place);
      const node = e && ring.object(e.object);
      if (!e || !node) return;
      const g = node.toGlobal(e.point);
      return { x: g.x, y: g.y };
    };
    const game = makeGame({
      live,
      execution,
      progress,
      feel,
      sound,
      counters: () => {
        const f = forge.facts() as { delivered: number };
        const v = vault.facts() as { exactRestores: number; refusedRestores: number; cues: number; refusedCues: number };
        return { delivered: f.delivered, exactRestores: v.exactRestores, forgedRefused: v.refusedRestores, cuesLanded: v.cues, cuesRefused: v.refusedCues };
      },
      reset: (place) => (place === FORGE ? forge.reset() : place === VAULT ? vault.reset() : undefined),
      active: () => navigation.snapshot().active,
      door: doorOf,
    });
    yield* Effect.addFinalizer(() => Effect.sync(() => game.dispose()));

    // ---- the World's own input + clock drive everything
    // Arrival settles the entered place to its document focus (the handoff lands it where the door was).
    const focusOf = new Map(execution.read(RING)!.document.entrances.map((e) => [e.destination, e.focus] as const));
    let arrived = RING as string;
    let settle: { from: { x: number; y: number; zoom: number }; to: { x: number; y: number }; t: number } | undefined;
    let resume: (() => void) | undefined;
    let frames = 0;
    yield* hold(() =>
      live.onZoom((at, delta, before) => {
        navigation.zoom(observations.foreground(), at, delta, before);
        if (navigation.transitioning) resume ??= live.suspendInput();
      }),
    );
    yield* hold(() => live.onTap((at) => navigation.tap(observations.foreground(), at)));
    const unlock = () => sound.unlock();
    yield* hold(() => (window.addEventListener("pointerdown", unlock, { once: true }), () => window.removeEventListener("pointerdown", unlock)));
    yield* hold(() =>
      live.onFrame((ms) => {
        frames++;
        navigation.tick(ms);
        feel.tick(ms);
        game.tick(ms);
        monitor.refresh(Boolean(overview));
        const snap = navigation.snapshot();
        if (!navigation.transitioning && snap.active !== arrived) {
          arrived = snap.active;
          const to = focusOf.get(arrived);
          settle = to && { from: { ...live.camera.read() }, to, t: 0 };
        }
        if (settle && !navigation.transitioning) {
          settle.t = Math.min(1, settle.t + ms / 380);
          const k = settle.t * settle.t * (3 - 2 * settle.t);
          const { from, to } = settle;
          live.camera.write({ x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, zoom: from.zoom });
          if (settle.t >= 1) settle = undefined;
        } else settle = undefined;
        hud.refresh(snap.active, snap.visits.length > 0);
        document.body.dataset.place = snap.active;
        if (!navigation.transitioning && resume) {
          resume();
          resume = undefined;
        }
      }),
    );
    yield* hold(() => () => resume?.());

    // ---- proof hooks (headless runs): facts only, no back doors into the engine
    const w = window as unknown as Record<string, unknown>;
    w.__troy3 = {
      nav: () => ({ ...navigation.snapshot(), transition: navigation.transitioning }),
      facts: () => ({ ring: ring.facts(), forge: forge.facts(), vault: vault.facts(), frames, feelings: feel.log() }),
      screen: (place: keyof typeof places, id: string) => {
        const p = places[place];
        const node = p.object(id);
        if (!node || node.destroyed) return;
        const g = node.getGlobalPosition();
        return { x: g.x, y: g.y };
      },
      world: (place: keyof typeof places, id: string) => {
        const m = places[place].projection.committed.poses.find((q) => q.id === id)?.matrix;
        return m && projectLens(live.camera.read(), live.camera.viewport(), { x: m.tx, y: m.ty });
      },
      anchor: (place: keyof typeof places, id: string) => {
        const p = constructionPoint(places[place].projection.committed, id, { x: 0, y: 0 });
        return p && projectLens(live.camera.read(), live.camera.viewport(), p);
      },
      worldToScreen: (x: number, y: number) => projectLens(live.camera.read(), live.camera.viewport(), { x, y }),
      lens: () => live.camera.read(),
      failSeat: () => {
        const m = ring.projection.committed.poses.find((q) => q.id === "st-fail")?.matrix;
        return m && projectLens(live.camera.read(), live.camera.viewport(), { x: m.tx, y: m.ty });
      },
      game: () => game.facts(),
      start: (i: number) => game.start(i),
      doorOf,
      door: (id: string) => {
        const e = execution.read(RING)!.document.entrances.find((x) => x.object === id);
        const node = ring.object(id);
        if (!e || !node) return;
        const g = node.toGlobal(e.point);
        return { x: g.x, y: g.y };
      },
      overview: () => overview?.snapshot(),
    };
    yield* Effect.addFinalizer(() => Effect.sync(() => delete w.__troy3));
  }),
);
