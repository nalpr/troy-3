/**
 * Progress is itself a World document ("progress"): one `cleared-<level>` node per won level and a
 * `cursor` node whose x is the current level. Edits are ordinary committed `place`/`move` edits;
 * saving is `export`, loading is the engine's validated `prepareRestore` (a corrupt save is refused
 * whole and you start fresh — never half-loaded).
 */
import { emptyWorld, transformAt, WorldExecution, WorldRejected, type WorldDocument } from "../engine";
import { levels } from "./levels";

export const PROGRESS = "progress";
const STORE = "troy3.progress.v1";

export function progressDocument(): WorldDocument {
  return { ...emptyWorld(PROGRESS), nodes: [{ id: "cursor", kind: "cursor", parent: null, pose: transformAt(0, 0) }] };
}

export function makeProgress(execution: WorldExecution, storage: Pick<Storage, "getItem" | "setItem"> | undefined) {
  const read = () => execution.read(PROGRESS)!;
  const save = () => {
    const text = execution.export(PROGRESS);
    if (typeof text === "string") storage?.setItem(STORE, text);
  };
  const commit = (prepared: ReturnType<WorldExecution["prepare"]>) => {
    if (prepared instanceof WorldRejected) return prepared;
    const done = execution.commit(prepared);
    if (done instanceof WorldRejected) return done;
    save();
  };
  const api = {
    /** load the saved progress document; a refusal leaves the fresh one in place */
    load(): WorldRejected | undefined {
      const text = storage?.getItem(STORE);
      if (!text) return;
      const prepared = execution.prepareRestore(PROGRESS, text);
      if (prepared instanceof WorldRejected) return prepared;
      const done = execution.commit(prepared);
      return done instanceof WorldRejected ? done : undefined;
    },
    cleared: (id: string) => read().document.nodes.some((n) => n.id === `cleared-${id}`),
    current: () => Math.max(0, Math.min(levels.length - 1, Math.round(read().poses.find((p) => p.id === "cursor")!.matrix.tx))),
    unlocked: (i: number) => i === 0 || api.cleared(levels[i - 1]!.id) || api.cleared(levels[i]!.id),
    clear(id: string) {
      if (api.cleared(id)) return;
      const i = levels.findIndex((l) => l.id === id);
      return commit(execution.prepare([{ world: PROGRESS, edits: [{ kind: "place", node: { id: `cleared-${id}`, kind: "cleared", parent: null, pose: transformAt(i, 1) } }] }]));
    },
    goto(i: number) {
      const from = api.current();
      if (i === from) return;
      return commit(execution.prepare([{ world: PROGRESS, edits: [{ kind: "move", id: "cursor", edit: { translate: { x: i - from, y: 0 } } }] }]));
    },
    count: () => levels.filter((l) => api.cleared(l.id)).length,
  };
  return api;
}
