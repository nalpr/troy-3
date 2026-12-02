import { stageConstruction, type Construction, type ConstructionEdit } from "./world-construction";
import { decodeWorld, readWorld, WorldRejected, type WorldDocument } from "./world-document";

export type WorldSnapshot = Construction & Readonly<{ revision: number }>;
export type WorldChange = Readonly<{
  world: string;
  edits: readonly ConstructionEdit[];
}>;
export type PreparedWorlds = Readonly<{
  preview: (world: string) => Construction | undefined;
  footprint: (world: string) => readonly (readonly string[])[] | undefined;
}>;
type Drafts = Readonly<{
  reads: ReadonlyMap<string, number>;
  staged: ReadonlyMap<string, Construction>;
}>;

// The codec gives us detached data, not objects owned by a caller or renderer.
function freeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

const rejection = (world: string, reason: WorldRejected["reason"], detail?: string) =>
  new WorldRejected({ world, reason, detail });

/** Owns committed Worlds. Preparation never writes here; publication never yields or calls adapters. */
export class WorldExecution {
  readonly #worlds = new Map<string, WorldSnapshot>();
  readonly #prepared = new WeakMap<PreparedWorlds, Drafts>();
  readonly #observers = new Map<string, Set<(snapshot: WorldSnapshot) => void>>();

  private constructor() {}

  static open(documents: readonly WorldDocument[]): WorldExecution | WorldRejected {
    const execution = new WorldExecution();
    for (const input of documents) {
      const document = decodeWorld(input);
      if (document instanceof WorldRejected) return document;
      const { id } = document;
      if (execution.#worlds.has(id)) return rejection(id, "identity");
      const staged = stageConstruction(document);
      if (staged instanceof WorldRejected) return staged;
      execution.#worlds.set(id, freeze({ ...staged, revision: 0 }));
    }
    for (const { document } of execution.#worlds.values()) {
      const invalid = document.entrances.find(
        ({ destination }) => !execution.#worlds.has(destination),
      );
      if (invalid) return rejection(document.id, "entrance", invalid.destination);
    }
    return execution;
  }

  read(world: string): WorldSnapshot | undefined {
    return this.#worlds.get(world);
  }

  /** Ordered, post-publication observations. The caller owns this subscription. */
  observe(world: string, receive: (snapshot: WorldSnapshot) => void) {
    const group = this.#observers.get(world) ?? new Set();
    this.#observers.set(world, group);
    group.add(receive);
    return () => {
      group.delete(receive);
      if (!group.size && this.#observers.get(world) === group) this.#observers.delete(world);
    };
  }

  export(world: string): string | WorldRejected {
    const snapshot = this.read(world);
    return snapshot ? JSON.stringify(snapshot.document) : rejection(world, "unknown-world");
  }

  prepare(
    changes: readonly WorldChange[],
    observe: readonly string[] = [],
    trace = false,
  ): PreparedWorlds | WorldRejected {
    if (!changes.length) return rejection("", "proposal");
    const staged = new Map<string, Construction>();
    const footprints = trace ? new Map<string, readonly (readonly string[])[]>() : undefined;
    for (const { world, edits } of changes) {
      if (staged.has(world) || !edits.length) return rejection(world, "proposal");
      const current = this.read(world);
      if (!current) return rejection(world, "unknown-world");
      const footprint: (readonly string[])[] | undefined = footprints ? [] : undefined;
      const result = stageConstruction(current.document, edits, footprint);
      if (result instanceof WorldRejected) return result;
      staged.set(world, freeze(result));
      if (footprint) footprints?.set(world, freeze(footprint));
    }
    return this.proposal(staged, observe, footprints);
  }

  prepareRestore(world: string, text: string): PreparedWorlds | WorldRejected {
    if (!this.read(world)) return rejection(world, "unknown-world");
    const document = readWorld(text);
    if (document instanceof WorldRejected)
      return rejection(world, document.reason, document.detail);
    if (document.id !== world) return rejection(world, "identity", document.id);
    const staged = stageConstruction(document);
    if (staged instanceof WorldRejected) return staged;
    return this.proposal(new Map([[world, freeze(staged)]]), []);
  }

  private proposal(
    staged: ReadonlyMap<string, Construction>,
    observe: readonly string[],
    footprints?: ReadonlyMap<string, readonly (readonly string[])[]>,
  ): PreparedWorlds | WorldRejected {
    const affected = new Set([...observe, ...staged.keys()]);
    for (const { document } of staged.values()) {
      for (const { destination } of document.entrances) {
        if (!this.#worlds.has(destination)) return rejection(document.id, "entrance", destination);
        affected.add(destination);
      }
    }
    const reads = new Map<string, number>();
    for (const id of affected) {
      const entry = this.#worlds.get(id);
      if (!entry) return rejection(id, "unknown-world");
      reads.set(id, entry.revision);
    }
    const token = freeze({
      preview: (id: string) => staged.get(id),
      footprint: (id: string) => footprints?.get(id),
    });
    this.#prepared.set(token, { reads, staged });
    return token;
  }

  commit(token: PreparedWorlds): readonly WorldSnapshot[] | WorldRejected {
    const drafts = this.#prepared.get(token);
    if (!drafts) return rejection("", "proposal");
    this.#prepared.delete(token);
    for (const [world, revision] of drafts.reads) {
      if (this.read(world)?.revision !== revision) return rejection(world, "stale");
    }
    const publication = Object.freeze(
      [...drafts.staged].map(([id, construction]) =>
        freeze({ ...construction, revision: drafts.reads.get(id)! + 1 }),
      ),
    );
    for (const snapshot of publication) this.#worlds.set(snapshot.document.id, snapshot);
    for (const snapshot of publication) {
      const group = this.#observers.get(snapshot.document.id);
      if (!group?.size) continue;
      const admitted = [...group];
      queueMicrotask(() => {
        for (const receive of admitted) if (group.has(receive)) receive(snapshot);
      });
    }
    return publication;
  }

  discard(token: PreparedWorlds) {
    this.#prepared.delete(token);
  }
}

export type ScheduledEdit = Readonly<{
  tick: number;
  order: number;
  changes: readonly WorldChange[];
}>;

/** A bounded batch of due events, supplied by an explicit logical clock, not a renderer. */
export function runScheduled(execution: WorldExecution, due: readonly ScheduledEdit[]) {
  const events = [...due].sort((a, b) => a.tick - b.tick || a.order - b.order);
  if (
    events.some(
      ({ tick, order }, i) =>
        !Number.isSafeInteger(tick) ||
        tick < 0 ||
        !Number.isSafeInteger(order) ||
        order < 0 ||
        (i > 0 && tick === events[i - 1]!.tick && order === events[i - 1]!.order),
    )
  )
    return rejection("", "schedule");
  return events.map(({ tick, order, changes }) => {
    const prepared = execution.prepare(changes);
    return {
      tick,
      order,
      outcome: prepared instanceof WorldRejected ? prepared : execution.commit(prepared),
    };
  });
}
