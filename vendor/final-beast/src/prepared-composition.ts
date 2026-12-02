import { createEffectLogic, setupEffect, waitFor } from "@xstate/effect";
import { Data, Deferred, Effect, Exit, Scope } from "effect";
import type { Container } from "pixi.js";
import { editWorld, WorldUnavailable, type WorldActor } from "./world";
import type { SpatialWorld } from "./spatial-world";
import { types } from "xstate";

class PreparationCancelled extends Data.TaggedError("PreparationCancelled") {}

/**
 * Dependencies load outside the edit lease. The admitted edit stages a hidden
 * subtree; a successful bind is the commit point. Bindings should only register
 * or edit the staged subtree and its relationships, not unrelated World state.
 */
export function mountPrepared<T extends Container, E, BindingError = never>(
  world: WorldActor,
  prepare: Effect.Effect<() => T, E, Scope.Scope>,
  options?: Readonly<{
    parent?: Container;
    bind?: (space: SpatialWorld, node: T) => Effect.Effect<void, BindingError>;
  }>,
) {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const resources = yield* Scope.make();
      const cancellation = yield* Deferred.make<void>();
      const state = { phase: "pending" as "pending" | "binding" | "cancelled" | "committed" };
      const close = Scope.close(resources, Exit.void);
      const cancel = Effect.suspend(() => {
        const phase = state.phase;
        if (phase === "committed" || phase === "cancelled") return Effect.void;
        state.phase = "cancelled";
        return phase === "pending"
          ? close
          : Deferred.succeed(cancellation, undefined).pipe(Effect.asVoid);
      });
      return yield* restore(
        Effect.gen(function* () {
          const make = yield* Scope.provide(prepare, resources);
          while (true) {
            const snapshot = yield* waitFor(
              world,
              (snapshot) =>
                snapshot.matches({ session: { ready: "free" } }) ||
                snapshot.matches("failed") ||
                snapshot.matches("stopped"),
            );
            if (!snapshot.matches({ session: { ready: "free" } })) {
              return yield* new WorldUnavailable({ reason: "inactive" });
            }
            const result = yield* Effect.result(
              editWorld(world, (space) =>
                Effect.uninterruptibleMask((interruptible) =>
                  Effect.gen(function* () {
                    if (state.phase !== "pending") return yield* new PreparationCancelled();
                    state.phase = "binding";
                    let wasVisible = true;
                    const node = yield* space
                      .mount(
                        () => {
                          const staged = make();
                          if (!staged.parent && !staged.destroyed) {
                            wasVisible = staged.visible;
                            staged.visible = false;
                          }
                          return staged;
                        },
                        options?.parent,
                        close,
                      )
                      .pipe(Effect.onExit((exit) => (Exit.isFailure(exit) ? close : Effect.void)));
                    return yield* Effect.gen(function* () {
                      const bind = options?.bind;
                      if (bind) {
                        yield* interruptible(
                          Effect.raceFirst(
                            Effect.suspend(() => bind(space, node)),
                            Deferred.await(cancellation).pipe(
                              Effect.andThen(Effect.fail(new PreparationCancelled())),
                            ),
                          ),
                        );
                      }
                      return yield* Effect.suspend(() => {
                        if (state.phase !== "binding")
                          return Effect.fail(new PreparationCancelled());
                        state.phase = "committed";
                        node.visible = wasVisible;
                        return Effect.succeed(node);
                      });
                    }).pipe(
                      Effect.onExit((exit) =>
                        Exit.isFailure(exit) ? space.remove(node) : Effect.void,
                      ),
                    );
                  }),
                ),
              ),
            );
            if (result._tag === "Success") return result.success;
            if (!(result.failure instanceof WorldUnavailable) || result.failure.reason !== "busy") {
              return yield* Effect.fail(result.failure);
            }
          }
        }),
      ).pipe(Effect.ensuring(cancel));
    }),
  );
}

type Construction = Readonly<{ prepare: Effect.Effect<void, unknown> }>;
const prepare = createEffectLogic(({ input }: { input: Construction }) => input.prepare);

const setup = setupEffect({
  actors: { prepare },
  schemas: {
    input: types<Construction>(),
    context: types<{ job: Construction; failure: unknown }>(),
    events: { CANCEL: types<Record<never, never>>(), RETRY: types<Record<never, never>>() },
  },
});

export const constructionMachine = setup.createMachine({
  initial: "loading",
  context: ({ input }) => ({ job: input, failure: undefined }),
  states: {
    loading: {
      invoke: {
        src: "prepare",
        input: ({ context }) => context.job,
        onDone: () => ({ target: "ready" }),
        onError: ({ event }) => ({ target: "failed", context: { failure: event.error } }),
      },
      on: { CANCEL: { target: "cancelled" } },
    },
    ready: {},
    failed: { on: { RETRY: { target: "loading", context: { failure: undefined } } } },
    cancelled: {},
  },
});
