import { createEffectLogic, setupEffect } from "@xstate/effect";
import { Data, Deferred, Effect, type Scope } from "effect";
import { types } from "xstate";
import type { PointData } from "pixi.js";

export type Mode = "pan" | "grab";
export type Press = Readonly<{
  token: number;
  pointer: number;
  at: Readonly<PointData>;
  anchor: number | undefined;
}>;
export type Release = Readonly<{
  type: "RELEASE";
  at: Readonly<PointData>;
  tapCandidate: boolean;
}>;
export type Ending = Release | { readonly type: "CANCEL" };

export class GestureRejected extends Data.TaggedError("GestureRejected")<{
  readonly reason: "pointer" | "target" | "conflict";
}> {}

interface ActiveGesture {
  readonly finish: (end: Ending) => Effect.Effect<void, GestureRejected>;
}
interface GestureInput {
  readonly open: (press: Press) => Effect.Effect<ActiveGesture, GestureRejected, Scope.Scope>;
  readonly released: (token: number) => void;
}
type Request = Readonly<{ press: Press; end: Deferred.Deferred<Ending> }>;

const track = createEffectLogic(
  ({ input }: { input: { readonly service: GestureInput; readonly request: Request } }) =>
    Effect.gen(function* () {
      const gesture = yield* input.service.open(input.request.press);
      const end = yield* Deferred.await(input.request.end);
      yield* gesture.finish(end);
    }),
);

const setup = setupEffect({
  actors: { track },
  actions: {
    end: ({ request, event }: { readonly request: Request; readonly event: Ending }) =>
      Deferred.succeed(request.end, event).pipe(Effect.asVoid),
    release: ({ service, token }: { readonly service: GestureInput; readonly token: number }) =>
      Effect.sync(() => service.released(token)),
  },
  schemas: {
    input: types<GestureInput>(),
    context: types<{ service: GestureInput; request: Request | undefined }>(),
    actions: {
      end: { params: types<{ request: Request; event: Ending }>() },
      release: { params: types<{ service: GestureInput; token: number }>() },
    },
    events: {
      BEGIN: types<{ request: Request }>(),
      RELEASE: types<Omit<Release, "type">>(),
      CANCEL: types<Record<never, never>>(),
    },
  },
});

/** Independent navigation and grab actors use this same pointer lifetime. */
export const gestureMachine = setup.createMachine({
  context: ({ input }) => ({ service: input, request: undefined }),
  initial: "idle",
  states: {
    idle: {
      on: {
        BEGIN: ({ event }) => ({ target: "active", context: { request: event.request } }),
      },
    },
    active: {
      invoke: {
        src: "track",
        input: ({ context }) => ({ service: context.service, request: context.request! }),
        onDone: () => ({ target: "idle" }),
        onError: () => ({ target: "idle" }),
      },
      exit: ({ context, actions, self }, enq) => {
        enq(actions.release, {
          self,
          service: context.service,
          token: context.request!.press.token,
        });
      },
      on: {
        RELEASE: ({ context, event, actions, self }, enq) => {
          enq(actions.end, { self, request: context.request!, event });
        },
        CANCEL: ({ context, event, actions, self }, enq) => {
          enq(actions.end, { self, request: context.request!, event });
        },
      },
    },
  },
});
