import { createEffectActor, waitFor } from "@xstate/effect";
import { Cause, Effect } from "effect";
import { runAlignmentProof } from "./alignment-proof";
import { runAttachmentProof } from "./attachment-proof";
import { mountBridgeSpan } from "./bridge-span-proof";
import { runConnectedProof } from "./connected-proof";
import { runDistributionProof } from "./distribution-proof";
import { mountLanguageRoom } from "./language-room-proof";
import { runPathProof } from "./path-proof";
import { pixiHost } from "./pixi-world";
import { constructionMachine } from "./prepared-composition";
import { mountStoryMachine } from "./story-machine-proof";
import { makeTextureAssets } from "./texture-assets";
import { runRepetitionProof, runSurfaceProof } from "./vocabulary-proof";
import { startWorld } from "./world";
import { mountWorlds } from "./worlds";

const mount = document.getElementById("world");
if (!mount) throw new Error("Missing World mount");
const lifetime = new AbortController();

const hide = (event: PageTransitionEvent) => {
  if (!event.persisted) lifetime.abort();
};

const run = Effect.scoped(
  Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => window.addEventListener("pagehide", hide)),
      () => Effect.sync(() => window.removeEventListener("pagehide", hide)),
    );
    const proof = new URL(location.href).searchParams.get("proof");
    // The texture registry closes after the World releases its mounted textures.
    const assets =
      proof === "repetition" || proof === "connected" ? yield* makeTextureAssets() : undefined;
    const world = yield* startWorld({ zoom: 1, minZoom: 0.1, maxZoom: 8 });
    const retry = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "r" && world.getSnapshot().matches("failed"))
        world.send({ type: "RETRY" });
    };
    const diagnostic = world.subscribe({
      next: (snapshot) => {
        if (snapshot.matches("failed")) console.error(snapshot.context.failure);
      },
      error: (error) => console.error(error),
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        window.removeEventListener("keydown", retry);
        diagnostic.unsubscribe();
      }),
    );
    window.addEventListener("keydown", retry);
    if (proof === "bridge-span") {
      yield* waitFor(world, (snapshot) => snapshot.matches({ session: { ready: "free" } }));
      yield* mountBridgeSpan(world);
    } else if (proof === "story-machine") {
      yield* waitFor(world, (snapshot) => snapshot.matches({ session: { ready: "free" } }));
      yield* mountStoryMachine(world);
    } else if (proof === "language-worlds") {
      yield* waitFor(world, (snapshot) => snapshot.matches({ session: { ready: "free" } }));
      yield* mountLanguageRoom(world);
    } else if (proof === "worlds" || proof === "worlds-native") {
      yield* waitFor(world, (snapshot) => snapshot.matches({ session: { ready: "free" } }));
      yield* mountWorlds(world, proof !== "worlds-native");
    } else if (
      proof === "chain" ||
      proof === "loop" ||
      proof === "surfaces" ||
      proof === "alignment" ||
      proof === "distribution" ||
      proof === "paths"
    ) {
      yield* waitFor(world, (snapshot) => snapshot.matches({ session: { ready: "free" } }));
      if (proof === "surfaces") yield* runSurfaceProof(world);
      else if (proof === "alignment") yield* runAlignmentProof(world);
      else if (proof === "distribution") yield* runDistributionProof(world);
      else if (proof === "paths") yield* runPathProof(world);
      else yield* runAttachmentProof(world, proof);
    } else if (assets) {
      const construction = yield* createEffectActor(constructionMachine, {
        input: {
          prepare: (proof === "connected"
            ? runConnectedProof(world, assets)
            : runRepetitionProof(world, assets)
          ).pipe(Effect.asVoid),
        },
      });
      const observe = construction.subscribe({
        next: (snapshot) => {
          if (snapshot.matches("failed")) console.error(snapshot.context.failure);
        },
        error: (error) => console.error(error),
      });
      const loadKeys = (event: KeyboardEvent) => {
        if (event.key === "Escape") construction.send({ type: "CANCEL" });
        if (event.key.toLowerCase() === "r" && construction.getSnapshot().matches("failed")) {
          construction.send({ type: "RETRY" });
        }
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => window.addEventListener("keydown", loadKeys)),
        () =>
          Effect.sync(() => {
            window.removeEventListener("keydown", loadKeys);
            observe.unsubscribe();
          }),
      );
    }
    yield* waitFor(world, (snapshot) => snapshot.matches("stopped"));
  }),
).pipe(Effect.provide(pixiHost(mount)));

void Effect.runPromise(
  Effect.catchCause(run, (cause) =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.failCause(cause),
  ),
  {
    signal: lifetime.signal,
  },
).catch(console.error);
