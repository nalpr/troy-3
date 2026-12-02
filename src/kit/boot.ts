import { waitFor } from "@xstate/effect";
import { Cause, Effect, type Scope } from "effect";
import { pixiHost, startWorld, type LiveWorld, type WorldActor } from "../engine";

export const zoomRange = { min: 0.12, max: 4 } as const;

/**
 * Starts the real final-beast World (XState + Effect + Pixi) and runs `app` inside its scope.
 * Everything `app` acquires (listeners, sessions, playbacks, panels) is released by that scope,
 * so leaving the page leaks nothing. The renderer owns the clock: `live.onFrame`.
 */
export function boot(app: (world: WorldActor, live: LiveWorld) => Effect.Effect<unknown, unknown, Scope.Scope>) {
  const mount = document.getElementById("world")!;
  const lifetime = new AbortController();
  const hide = (e: PageTransitionEvent) => !e.persisted && lifetime.abort();
  const run = Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => window.addEventListener("pagehide", hide)),
        () => Effect.sync(() => window.removeEventListener("pagehide", hide)),
      );
      const world = yield* startWorld({ zoom: 0.5, minZoom: zoomRange.min, maxZoom: zoomRange.max });
      const watch = world.subscribe({ next: (s) => s.matches("failed") && console.error(s.context.failure) });
      yield* Effect.addFinalizer(() => Effect.sync(() => watch.unsubscribe()));
      yield* waitFor(world, (s) => s.matches({ session: { ready: "free" } }));
      yield* app(world, world.getSnapshot().context.live!);
      yield* waitFor(world, (s) => s.matches("stopped"));
    }),
  ).pipe(Effect.provide(pixiHost(mount)));
  void Effect.runPromise(
    Effect.catchCause(run, (cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.failCause(cause))),
    { signal: lifetime.signal },
  ).catch((e) => lifetime.signal.aborted || console.error(e));
}

/** Acquire a disposer-returning registration inside the current scope. */
export const hold = (register: () => () => void) => Effect.acquireRelease(Effect.sync(register), (stop) => Effect.sync(stop));
