import { expect, test } from "bun:test";
import { createEffectActor, sendAndAwait, waitFor } from "@xstate/effect";
import { Deferred, Effect, Scope, Stream } from "effect";
import { Container, Texture, TextureSource, Ticker } from "pixi.js";
import { gestureMachine, type Ending } from "./gesture";
import { grabFeedback } from "./grab-feedback";
import { constructionMachine, mountPrepared } from "./prepared-composition";
import { SpatialWorld } from "./spatial-world";
import { image, makeTextureAssets, pattern, TextureUnavailable } from "./texture-assets";
import {
  editWorld,
  startWorld,
  stopWorld,
  WorldHost,
  WorldUnavailable,
  type LiveWorld,
} from "./world";

const configuration = { zoom: 1, minZoom: 0.1, maxZoom: 8 };
const timeout = { timeout: "2 seconds" } as const;

const fakeLive = (
  finish?: (ending: Ending) => void,
  released: (token: number) => void = () => {},
) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const root = new Container();
    yield* Effect.addFinalizer(() => Effect.sync(() => root.destroy({ children: true })));
    const space = new SpatialWorld(root, yield* Scope.fork(scope));
    const keyboard = {
      open: () =>
        Effect.succeed({ finish: (ending: Ending) => Effect.sync(() => finish?.(ending)) }),
      released,
    };
    const pan = yield* createEffectActor(gestureMachine, { input: keyboard });
    const grab = yield* createEffectActor(gestureMachine, { input: keyboard });
    return {
      space,
      pan,
      grab,
      camera: {
        read: () => ({ x: 0, y: 0, zoom: 1 }),
        write: () => {},
        viewport: () => ({ width: 1, height: 1 }),
        zoomRange: { min: 0.1, max: 8 },
      },
      activate: () => {},
      zoom: () => {},
      replaceFeedback: () => Effect.void,
      onZoom: () => () => {},
      onTap: () => () => {},
      onFrame: () => () => {},
      suspendInput: () => () => {},
      addOverlay: () => () => {},
    } satisfies LiveWorld;
  });

test("only the lease's pointer and press token can deliver its tap-candidate release", async () => {
  const endings: Ending[] = [];
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* startWorld(configuration);
        const ready = (state: ReturnType<typeof world.getSnapshot>) =>
          state.matches({ session: { ready: "free" } });
        yield* waitFor(world, ready, timeout);
        const at = { x: 20, y: 30 };
        const press = (pointer: number, token: number) =>
          sendAndAwait(world, {
            type: "PRESS",
            press: { pointer, token, at, anchor: undefined },
            end: Deferred.makeUnsafe<Ending>(),
          });
        const release = (pointer: number, token: number) =>
          sendAndAwait(world, { type: "RELEASE", pointer, token, at, tapCandidate: true });
        yield* press(8, 1);
        yield* press(9, 2);
        expect((yield* release(9, 2)).context.lease?.press.token).toBe(1);
        expect((yield* release(8, 0)).context.lease?.press.token).toBe(1);
        expect(endings).toEqual([]);
        yield* release(8, 1);
        yield* waitFor(world, ready, timeout);
        expect(endings).toEqual([{ type: "RELEASE", at, tapCandidate: true }]);

        yield* press(8, 3);
        yield* sendAndAwait(world, { type: "CANCEL", pointer: 8 });
        yield* release(8, 3);
        yield* waitFor(world, ready, timeout);
        expect(endings).toEqual([{ type: "RELEASE", at, tapCandidate: true }, { type: "CANCEL" }]);
      }),
    ).pipe(
      Effect.provideService(WorldHost, {
        session: (_view, world) =>
          Stream.unwrap(
            Effect.map(
              fakeLive(
                (ending) => endings.push(ending),
                (token) => world.send({ type: "LEASE_END", token }),
              ),
              (live) => Stream.concat(Stream.make(live), Stream.never),
            ),
          ),
      }),
    ),
  );
});

test("the World gates edits while starting; failure, retry, removal and shutdown release their scopes", async () => {
  const ready = Effect.scoped(
    Effect.gen(function* () {
      const settle = yield* Deferred.make<void>();
      let attempts = 0;
      let closes = 0;
      const runtime = {
        session: () =>
          Stream.unwrap(
            Effect.gen(function* () {
              attempts++;
              yield* Effect.addFinalizer(() =>
                Effect.sync(() => {
                  closes++;
                }),
              );
              if (attempts === 1) {
                yield* Deferred.await(settle);
                return yield* new WorldUnavailable({ reason: "start" });
              }
              const live = yield* fakeLive();
              return Stream.concat(Stream.make(live), Stream.never);
            }),
          ),
      };
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const world = yield* startWorld(configuration);
          expect(world.getSnapshot().matches({ session: "starting" })).toBe(true);
          const notReady = yield* Effect.flip(
            editWorld(world, () => Effect.die("not operational")),
          );
          expect(notReady).toMatchObject({ _tag: "WorldUnavailable", reason: "inactive" });
          yield* Deferred.succeed(settle, undefined);
          const failed = yield* waitFor(world, (state) => state.matches("failed"), timeout);
          expect(failed.context.failure?.reason).toBe("start");
          expect(closes).toBe(1);
          yield* sendAndAwait(world, { type: "RETRY" });
          yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
          const a = yield* editWorld(world, (space) => space.mount(() => new Container()));
          const b = yield* editWorld(world, (space) => space.mount(() => new Container()));
          const inner = yield* editWorld(world, (space) => space.mount(() => new Container(), a));
          yield* editWorld(world, (space) => space.remove(a));
          expect(a.destroyed).toBe(true);
          expect(inner.destroyed).toBe(true);
          expect(b.destroyed).toBe(false);
          yield* stopWorld(world);
          return { b, counts: () => [attempts, closes] as const };
        }),
      ).pipe(Effect.provideService(WorldHost, runtime));
    }),
  );
  const { b, counts } = await Effect.runPromise(ready);
  expect(b.destroyed).toBe(true);
  expect(counts()).toEqual([2, 2]);
});

test("stopping a pending load prevents a late READY event, and eventual release occurs once", async () => {
  let opened = 0;
  let closed = 0;
  let published = 0;
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const finish = yield* Deferred.make<void>();
        const runtime = {
          session: () =>
            Stream.unwrap(
              Effect.gen(function* () {
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => {
                    closed++;
                  }),
                );
                opened++;
                yield* Deferred.succeed(started, undefined);
                yield* Effect.uninterruptible(Deferred.await(finish));
                const live = yield* fakeLive();
                return Stream.concat(Stream.make(live), Stream.never);
              }),
            ),
        };
        yield* Effect.scoped(
          Effect.gen(function* () {
            const world = yield* startWorld(configuration);
            const sub = world.subscribe((state) => {
              if (state.matches({ session: "ready" })) published++;
            });
            yield* Effect.addFinalizer(() => Effect.sync(() => sub.unsubscribe()));
            yield* Deferred.await(started);
            yield* stopWorld(world);
            yield* Deferred.succeed(finish, undefined);
          }),
        ).pipe(Effect.provideService(WorldHost, runtime));
      }),
    ),
  );
  expect([opened, closed, published]).toEqual([1, 1, 0]);
});

test("a replacement feedback visual immediately reflects the active actor and releases the old binding", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const stage = new Container();
        const ticker = new Ticker();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            ticker.destroy();
            stage.destroy({ children: true });
          }),
        );
        const actor = yield* createEffectActor(gestureMachine, {
          input: {
            open: () => Effect.succeed({ finish: () => Effect.void }),
            released: () => {},
          },
        });
        const owner = yield* Scope.fork(yield* Effect.scope);
        let sample = { x: 21, y: 27 };
        const feedback = grabFeedback(owner, stage, ticker, actor, () => sample);
        const old = yield* feedback.replace();
        expect(old.visible).toBe(false);
        const end = yield* Deferred.make<Ending>();
        yield* sendAndAwait(actor, {
          type: "BEGIN",
          request: {
            press: {
              pointer: 1,
              token: 7,
              at: { x: 1, y: 2 },
              anchor: 1,
            },
            end,
          },
        });
        yield* waitFor(actor, (state) => state.matches("active"), timeout);

        const next = yield* feedback.replace();
        expect(old.destroyed).toBe(true);
        expect(ticker.count).toBe(1);
        expect(stage.children).toEqual([next]);
        expect(next.visible).toBe(true);
        expect(next.x).toBe(21);
        expect(actor.getSnapshot().context.request?.press.token).toBe(7);
        sample = { x: 44, y: 51 };
        ticker.update(100);
        expect(next.x).toBe(44);
        yield* sendAndAwait(actor, { type: "CANCEL" });
        yield* waitFor(actor, (state) => state.matches("idle"), timeout);
        expect(next.visible).toBe(false);
      }),
    ),
  );
});

const testWorld = WorldHost.of({
  session: () =>
    Stream.unwrap(Effect.map(fakeLive(), (live) => Stream.concat(Stream.make(live), Stream.never))),
});

test("prepared nodes retain sampler-specific textures until the last consumer is removed", async () => {
  const released: string[] = [];
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const assets = yield* makeTextureAssets((_url, sampling) =>
          Effect.acquireRelease(
            Effect.sync(() => new Texture({ source: new TextureSource() })),
            (texture) =>
              Effect.sync(() => {
                texture.destroy(true);
                released.push(sampling);
              }),
          ),
        );
        const world = yield* startWorld(configuration);
        const spriteMaker = Effect.map(assets.image("tile"), (texture) => () => image(texture));
        const first = yield* mountPrepared(world, spriteMaker);
        const second = yield* mountPrepared(world, spriteMaker);
        const sampled = yield* mountPrepared(
          world,
          Effect.map(assets.pattern("tile"), (texture) => () => image(pattern(texture).texture)),
        );
        expect(first.texture).toBe(second.texture);
        expect(first.texture).not.toBe(sampled.texture);
        expect(first.texture.source.style.addressModeU).toBe("clamp-to-edge");
        expect(sampled.texture.source.style.addressModeU).toBe("repeat");
        const borrowed = first.texture;
        yield* editWorld(world, (space) => space.remove(first));
        expect(first.destroyed).toBe(true);
        expect(borrowed.destroyed).toBe(false);
        expect(released).toEqual([]);
        yield* editWorld(world, (space) => space.remove(second));
        expect(released).toEqual(["image"]);
        expect(sampled.texture.destroyed).toBe(false);
        yield* editWorld(world, (space) => space.remove(sampled));
        expect(released).toEqual(["image", "repeat"]);
      }),
    ).pipe(Effect.provideService(WorldHost, testWorld)),
  );
  expect(released).toEqual(["image", "repeat"]);
});

test("a pending dependency leaves the World editable; cancellation disposes it with no late mount", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* startWorld(configuration);
        yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
        const started = yield* Deferred.make<void>();
        const permit = yield* Deferred.make<void>();
        const closed = yield* Deferred.make<void>();
        let mounted = 0;
        let releases = 0;
        const prepare = Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              releases++;
            }).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
          );
          yield* Deferred.succeed(started, undefined);
          yield* Effect.uninterruptible(Deferred.await(permit));
          return () => {
            mounted++;
            return new Container();
          };
        });
        const construction = yield* createEffectActor(constructionMachine, {
          input: { prepare: mountPrepared(world, prepare).pipe(Effect.asVoid) },
        });
        yield* Deferred.await(started);
        expect(construction.getSnapshot().matches("loading")).toBe(true);
        yield* editWorld(world, (space) => space.mount(() => new Container()));
        yield* sendAndAwait(construction, { type: "CANCEL" });
        yield* Deferred.succeed(permit, undefined);
        yield* Deferred.await(closed);
        expect(construction.getSnapshot().matches("cancelled")).toBe(true);
        expect([mounted, releases]).toEqual([0, 1]);
        expect(yield* editWorld(world, (space) => Effect.succeed(space.root.children.length))).toBe(
          1,
        );
      }),
    ).pipe(Effect.provideService(WorldHost, testWorld)),
  );
});

test("a failed dependency mounts nothing and a new attempt can mount normally", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* startWorld(configuration);
        yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
        let attempts = 0;
        const prepare = Effect.suspend(() =>
          ++attempts === 1
            ? new TextureUnavailable({ url: "fixture", cause: "decode" })
            : Effect.succeed(() => new Container()),
        );
        const construction = yield* createEffectActor(constructionMachine, {
          input: { prepare: mountPrepared(world, prepare).pipe(Effect.asVoid) },
        });
        yield* waitFor(construction, (snapshot) => snapshot.matches("failed"), timeout);
        expect(yield* editWorld(world, (space) => Effect.succeed(space.root.children.length))).toBe(
          0,
        );
        yield* sendAndAwait(construction, { type: "RETRY" });
        yield* waitFor(construction, (snapshot) => snapshot.matches("ready"), timeout);
        expect(yield* editWorld(world, (space) => Effect.succeed(space.root.children.length))).toBe(
          1,
        );
      }),
    ).pipe(Effect.provideService(WorldHost, testWorld)),
  );
});

test.each([true, false])(
  "cancelling a staged binding with delayed native completion=%s cleans its subtree and lease",
  async (delayed) => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const world = yield* startWorld(configuration);
          yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
          const started = yield* Deferred.make<void>();
          const permit = yield* Deferred.make<void>();
          const released = yield* Deferred.make<void>();
          let releases = 0;
          let staged: Container | undefined;
          let descendant: Container | undefined;
          let anchor: number | undefined;
          const prepare = Effect.gen(function* () {
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                releases++;
              }).pipe(Effect.andThen(Deferred.succeed(released, undefined))),
            );
            return () => {
              staged = new Container();
              return staged;
            };
          });
          const construction = yield* createEffectActor(constructionMachine, {
            input: {
              prepare: mountPrepared(world, prepare, {
                bind: (space, node) =>
                  Effect.gen(function* () {
                    descendant = yield* space.mount(() => new Container(), node);
                    anchor = space.bindGrab({
                      node: descendant,
                      scope: node,
                      point: { x: 0, y: 0 },
                    });
                    yield* Deferred.succeed(started, undefined);
                    const wait = Deferred.await(permit);
                    yield* delayed ? Effect.uninterruptible(wait) : wait;
                  }),
              }).pipe(Effect.asVoid),
            },
          });
          yield* Deferred.await(started);
          expect(staged?.visible).toBe(false);
          yield* sendAndAwait(construction, { type: "CANCEL" });
          if (delayed) {
            expect(staged?.visible).toBe(false);
            yield* Deferred.succeed(permit, undefined);
          }
          yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
          if (!delayed) yield* Deferred.succeed(permit, undefined);
          expect(construction.getSnapshot().matches("cancelled")).toBe(true);
          expect(staged?.destroyed).toBe(true);
          expect(descendant?.destroyed).toBe(true);
          expect(releases).toBe(1);
          expect(yield* Deferred.isDone(released)).toBe(true);
          yield* editWorld(world, (space) =>
            Effect.sync(() => {
              expect(space.root.children).toHaveLength(0);
              expect(anchor).toBeDefined();
              expect(space.anchor(anchor!)).toBeUndefined();
            }),
          );
        }),
      ).pipe(Effect.provideService(WorldHost, testWorld)),
    );
  },
);

test("a binding failure removes the unpublished subtree and releases its resources", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const world = yield* startWorld(configuration);
        let releases = 0;
        let built: Container | undefined;
        const prepare = Effect.gen(function* () {
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              releases++;
            }),
          );
          return () => {
            const node = new Container();
            built = node;
            return node;
          };
        });
        const failure = yield* Effect.flip(
          mountPrepared(world, prepare, { bind: () => Effect.fail("binding") }),
        );
        expect(failure).toBe("binding");
        expect(built?.destroyed).toBe(true);
        expect(releases).toBe(1);
        expect(yield* editWorld(world, (space) => Effect.succeed(space.root.children.length))).toBe(
          0,
        );
      }),
    ).pipe(Effect.provideService(WorldHost, testWorld)),
  );
});

test("removing a native nested subtree closes its registered descendants and drops their links", async () => {
  const worldTest = Effect.scoped(
    Effect.gen(function* () {
      const world = yield* startWorld(configuration);
      yield* waitFor(world, (state) => state.matches({ session: { ready: "free" } }), timeout);
      yield* editWorld(world, (space) =>
        Effect.gen(function* () {
          const group = yield* space.mount(() => new Container());
          const removed = group.addChild(new Container());
          const sibling = group.addChild(new Container());
          let released = 0;
          const inner = yield* space.mount(
            () => new Container(),
            removed,
            Effect.sync(() => {
              released++;
            }),
          );
          const origin = { x: 0, y: 0 };
          const a = { node: inner, scope: removed, point: origin };
          const b = { node: sibling, scope: sibling, point: origin };
          const id = space.bindGrab(a);
          yield* space.attach(a, b);
          yield* space.remove(removed);
          expect(removed.destroyed).toBe(true);
          expect(inner.destroyed).toBe(true);
          expect(released).toBe(1);
          expect(space.anchor(id)).toBeUndefined();
          expect(sibling.destroyed).toBe(false);
          yield* space.transform(sibling, { translate: { x: 14, y: 5 } });
          expect(space.point(b)).toMatchObject({ x: 14, y: 5 });
        }),
      );
    }),
  );
  await Effect.runPromise(worldTest.pipe(Effect.provideService(WorldHost, testWorld)));
});
