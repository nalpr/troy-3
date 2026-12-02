import { Data } from "effect";
import type { Lens, Viewport } from "./lens";
import { createObservation, type InspectionTarget, type Observation } from "./observation";
import type { Point } from "./spatial-affine";
import type { Construction } from "./world-construction";

/** The renderer-independent shape a Lens may read. Committed and runtime Worlds both satisfy it. */
export type ObservedWorld = Construction & Readonly<{ revision: number }>;

export type ObservationAccess = Readonly<{
  world: string;
  role: "foreground" | "secondary";
  readWorld: () => ObservedWorld | undefined;
}>;
export type SecondaryObservation = ObservationAccess & Observation;
export type WorldInteraction = "interact" | "entrance";

export class ObservationRejected extends Data.TaggedError("ObservationRejected")<{
  readonly reason: "foreign" | "read-only" | "inactive";
  readonly action: WorldInteraction;
}> {}

type Source = {
  read: () => ObservedWorld | undefined;
  targets: (world: ObservedWorld) => readonly InspectionTarget[];
};
type Frame = {
  foreground: ObservationAccess;
  secondaries: Map<string, SecondaryObservation>;
};
type Binding = {
  suspend: (frame: Frame) => void;
  resume: (frame: Frame) => void;
};

/** The existing visit stack owns Frames. This controller does not keep another stack. */
export function createObservationSessions(home: string) {
  const sources = new Map<string, Source>();
  const bindings = new Map<string, Set<Binding>>();
  const issued = new WeakSet<ObservationAccess>();
  function readWorld(world: string) {
    const snapshot = sources.get(world)?.read();
    return snapshot?.document.id === world ? snapshot : undefined;
  }
  function frame(world: string): Frame {
    const foreground = Object.freeze({
      world,
      role: "foreground" as const,
      readWorld: () => readWorld(world),
    });
    issued.add(foreground);
    return { foreground, secondaries: new Map() };
  }
  const homeFrame = frame(home);
  let active = homeFrame;
  let suspended = false;
  const available = (candidate: Frame) => !suspended && active === candidate;

  const observations = {
    foreground: () => active.foreground,
    bind(world: string, source: Source) {
      if (sources.has(world)) throw new Error(`Observation source already bound: ${world}`);
      sources.set(world, source);
      return () => {
        if (sources.get(world) === source) sources.delete(world);
      };
    },
    /** A name identifies one secondary per visit. Initial framing is used only on creation. */
    secondary(name: string, initial: Lens): SecondaryObservation | undefined {
      if (suspended) return;
      const existing = active.secondaries.get(name);
      if (existing) return existing;
      const owner = active;
      const { world, readWorld } = owner.foreground;
      const local = createObservation({ ...initial }, () => {
        const snapshot = readWorld();
        return snapshot ? (sources.get(world)?.targets(snapshot) ?? []) : [];
      });
      const next = Object.freeze({
        ...local,
        world,
        readWorld,
        role: "secondary" as const,
        pan: (delta: Point) => {
          if (available(owner)) local.pan(delta);
        },
        zoom: (point: Point, viewport: Viewport, delta: number) => {
          if (available(owner)) local.zoom(point, viewport, delta);
        },
        inspect: (point: Point, viewport: Viewport) => {
          if (available(owner)) local.inspect(point, viewport);
        },
        toggleGlyph: () => {
          if (available(owner)) local.toggleGlyph();
        },
      });
      issued.add(next);
      owner.secondaries.set(name, next);
      return next;
    },
    /** Preserve adapter-local presentation without putting it in the World document. */
    preserve<State>(
      world: string,
      hook: {
        capture: () => State;
        restore: (state: State | undefined) => void;
        leave?: () => void;
      },
    ) {
      const saved = new WeakMap<Frame, State>();
      const binding = {
        suspend: (owner: Frame) => {
          saved.set(owner, hook.capture());
          hook.leave?.();
        },
        resume: (owner: Frame) => hook.restore(saved.get(owner)),
      };
      const group = bindings.get(world) ?? new Set<Binding>();
      bindings.set(world, group);
      group.add(binding);
      if (available(active) && active.foreground.world === world) binding.resume(active);
      return () => {
        group.delete(binding);
        if (!group.size && bindings.get(world) === group) bindings.delete(world);
      };
    },
  };
  return {
    frame,
    home: homeFrame,
    observations,
    suspend() {
      suspended = true;
      for (const binding of bindings.get(active.foreground.world) ?? []) binding.suspend(active);
    },
    resume(owner: Frame) {
      active = owner;
      suspended = false;
      for (const binding of bindings.get(active.foreground.world) ?? []) binding.resume(active);
    },
    authorize(owner: ObservationAccess, action: WorldInteraction) {
      if (!issued.has(owner)) return new ObservationRejected({ reason: "foreign", action });
      if (owner.role === "secondary")
        return new ObservationRejected({ reason: "read-only", action });
      if (suspended || owner !== active.foreground)
        return new ObservationRejected({ reason: "inactive", action });
    },
  };
}
