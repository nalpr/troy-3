import { Clock, Data, Effect, Queue, Schema } from "effect";
import { makePath, PathRejected } from "./path-geometry";
import { applyAffine } from "./spatial-affine";
import type { WorldExecution, WorldSnapshot } from "./world-execution";

const Port = Schema.Struct({
  node: Schema.NonEmptyString,
  payload: Schema.Literals(["note", "light"]),
});
const Note = Schema.Struct({
  midi: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 127 })),
});
const NoteRouteDefinitionSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  version: Schema.Literal(1),
  from: Schema.Struct({ port: Schema.NonEmptyString, payload: Port.fields.payload }),
  to: Port,
  path: Schema.NonEmptyString,
  arrival: Schema.NonEmptyString,
  semitones: Schema.Int.check(Schema.isBetween({ minimum: -24, maximum: 24 })),
  unitsPerSecond: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 1000 })),
});
export type NoteRouteDefinition = typeof NoteRouteDefinitionSchema.Type;
export type RoutePolicy = "departure-time" | "live";
export class SignalRejected extends Data.TaggedError("SignalRejected")<{
  readonly reason:
    | "definition"
    | "ports"
    | "cycle"
    | "source"
    | "unavailable"
    | "range"
    | "path"
    | "busy";
}> {}
const reject = (reason: SignalRejected["reason"]) => new SignalRejected({ reason });
const decode = Schema.decodeUnknownResult(NoteRouteDefinitionSchema);
const decodeNote = Schema.decodeUnknownResult(Note);

export function compileNoteRoute(input: unknown) {
  const decoded = decode(input, { onExcessProperty: "error" });
  if (decoded._tag === "Failure") return reject("definition");
  const { from, to } = decoded.success;
  if (from.payload !== "note" || to.payload !== "note") return reject("ports");
  // Batch C has one directed connection, so its only possible cycle is self-delivery.
  if (from.port === to.node) return reject("cycle");
  return { _tag: "CompiledNoteRoute" as const, definition: decoded.success };
}
type CompiledRoute = Extract<ReturnType<typeof compileNoteRoute>, { _tag: "CompiledNoteRoute" }>;
type Delivery = Readonly<{ midi: number; departed: number; arrived: number }>;
export type NoteProducer = Readonly<{
  port: string;
  note: () => typeof Note.Type | undefined;
}>;
function geometry(route: NoteRouteDefinition, snapshot: WorldSnapshot | undefined) {
  const path = snapshot?.document.paths.find(({ frame }) => frame === route.path);
  const anchor = path?.anchors.find(({ id }) => id === route.arrival);
  const frame = snapshot?.poses.find(({ id }) => id === route.path)?.matrix;
  if (
    !snapshot ||
    !path ||
    !anchor ||
    !frame ||
    !snapshot.document.nodes.some(({ id }) => id === route.to.node)
  )
    return;
  const curve = makePath(path.spec);
  if (curve instanceof PathRejected) return;
  const measure = curve.in({ kind: "local" });
  if (measure instanceof PathRejected) return;
  const end = measure.sample(anchor.at, anchor.policy);
  if (end instanceof PathRejected) return;
  return { measure, frame, distance: end.distance, revision: snapshot.revision };
}
type Geometry = NonNullable<ReturnType<typeof geometry>>;
type Flight = {
  midi: number;
  departed: number;
  policy: RoutePolicy;
  geometry: Geometry;
  travelled: number;
  changedAt: number;
  due: number;
};
type SignalState =
  | { kind: "idle" }
  | { kind: "travelling"; due: number; departed: number; midi: number; policy: RoutePolicy }
  | { kind: "delivered"; delivery: Delivery }
  | { kind: "cancelled"; reason: "cancelled" | "path" };

/** One in-flight note. The route owns transit; the glyph only reads its position. */
export const startNoteRoute = Effect.fn("NoteRoute.open")(function* (
  compiled: CompiledRoute,
  execution: WorldExecution,
  world: string,
  producer: NoteProducer,
  receive: (delivery: Delivery) => void,
) {
  const { definition } = compiled;
  if (definition.from.port !== producer.port) return yield* reject("source");
  const speed = definition.unitsPerSecond / 1000;
  const clock = yield* Clock.Clock;
  const now = () => clock.currentTimeMillisUnsafe();
  const wake = yield* Queue.sliding<void>(1);
  const changed = () => Queue.offerUnsafe(wake, undefined);
  let flight: Flight | undefined;
  let state: SignalState = { kind: "idle" };
  let closed = false;
  const distanceAt = (pulse: Flight, at: number) =>
    pulse.travelled + Math.max(0, at - pulse.changedAt) * speed;
  const cancel = (reason: "cancelled" | "path" = "cancelled") => {
    if (!flight) return;
    flight = undefined;
    state = { kind: "cancelled", reason };
    changed();
  };
  const update = (snapshot: WorldSnapshot) => {
    const pulse = flight;
    if (!pulse || pulse.policy !== "live" || snapshot.revision <= pulse.geometry.revision) return;
    const at = now();
    if (pulse.due <= at) return; // An earlier arrival wins even when the device wakes late.
    const latest = geometry(definition, snapshot);
    if (!latest) return cancel("path");
    pulse.travelled = distanceAt(pulse, at);
    pulse.changedAt = at;
    pulse.geometry = latest;
    pulse.due = at + Math.max(0, latest.distance - pulse.travelled) / speed;
    if (state.kind === "travelling") state = { ...state, due: pulse.due };
    changed();
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => execution.observe(world, update)),
    (unsubscribe) =>
      Effect.sync(() => {
        closed = true;
        unsubscribe();
        cancel();
      }),
  );
  yield* Effect.forkScoped(
    Effect.forever(
      Effect.gen(function* () {
        const pulse = flight;
        if (!pulse) return yield* Queue.take(wake);
        if (pulse.due > now())
          return yield* Effect.raceFirst(
            Effect.suspend(() => Effect.sleep(Math.max(0, pulse.due - now()))),
            Queue.take(wake),
          );
        flight = undefined;
        const delivery = { midi: pulse.midi, departed: pulse.departed, arrived: pulse.due };
        state = { kind: "delivered", delivery };
        receive(delivery);
      }),
    ).pipe(Effect.interruptible),
  );
  return {
    send(policy: RoutePolicy) {
      if (closed || flight) return reject("busy");
      const input = producer.note();
      if (!input) return reject("unavailable");
      const note = decodeNote(input);
      if (note._tag === "Failure") return reject("range");
      const midi = note.success.midi + definition.semitones;
      if (midi < 0 || midi > 127) return reject("range");
      const shape = geometry(definition, execution.read(world));
      if (!shape) return reject("path");
      const departed = now();
      const due = departed + shape.distance / speed;
      flight = { midi, departed, policy, geometry: shape, travelled: 0, changedAt: departed, due };
      state = { kind: "travelling", midi, departed, due, policy };
      changed();
    },
    cancel: () => cancel(),
    snapshot: () => state,
    position: () => {
      if (!flight) return;
      const { measure, frame, distance } = flight.geometry;
      const sample = measure.sample(
        { kind: "distance", value: Math.min(distance, distanceAt(flight, now())) },
        "clamp",
      );
      if (!(sample instanceof PathRejected)) return applyAffine(frame, sample.position);
    },
  };
});
export type NoteRoute = Effect.Success<ReturnType<typeof startNoteRoute>>;
