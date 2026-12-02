/**
 * VAULT — entered through TiDivi's eye. TiDivi keeps the record.
 * - AREAS: three authored regions (♥ want, ◉ watch, ⟳ truth). Each div's aura is read from the
 *   Areas at its anchor (appearance only — Areas never move anything). Tap the altar to switch the
 *   policy (strongest ⇄ capped-sum): a committed `area-policy` edit, so it is saved too.
 * - DOCUMENT: ⎙ saves the World document (JSON), ⟲ restores it — validated before replacing.
 *   ☠ is DeDiVi's forgery: the saved document with one lie in it; the engine refuses it whole.
 * - TIMED COMMANDS: ⏱ plays a ritual score; each cue is a headless `timedTranslation` that walks one
 *   div to the altar. A cue that lands while you hold a div is refused (`gesture`): the hand wins.
 * - LENS: a second, read-only Lens of this same live World (bottom-left). Pan/zoom it freely; it can
 *   never edit or enter. Return home and come back: both Lenses come back exactly.
 */
import { Effect } from "effect";
import { Container, Graphics } from "pixi.js";
import {
  compileBehavior,
  constructionPoint,
  evaluateMembers,
  makeBehaviorTimeline,
  startPlayback,
  timedTranslation,
  WorldRejected,
  type Construction,
  type InspectionTarget,
  type WorldScene,
} from "../engine";
import { inTruth, truthEdit } from "../game/rules";
import { Projection, type View } from "../kit/projection";
import { base, neon } from "../style/tokens";
import { floor, frame, glyph } from "./draw";
import { monster } from "./glyphs";
import { div, type DivId } from "./lore";
import { ALTAR, forge, relics, ritualGrant, ritualScore, ritualSeat, VAULT, vaultAreas } from "./model";
import { DIV_SCALE, type Ctx, type Place } from "./place";

const O = { x: 0, y: 0 };
const areaColor: Record<string, number> = { want: neon.red, watch: 0x3fa9ff, truth: neon.violet };
const STORE = "troy3.vault";

function look(node: { id: string }) {
  const c = new Container();
  const aura = new Graphics({ label: "aura", eventMode: "none" }).circle(0, 0, 58).fill({ color: 0xffffff, alpha: 0.18 }).circle(0, 0, 58).stroke({ color: 0xffffff, width: 3 });
  aura.alpha = 0;
  const m = monster(node.id);
  m.root.scale.set(DIV_SCALE);
  c.addChild(aura, m.root);
  return c;
}

export const makeVault = Effect.fn("Troy3.vault")(function* (ctx: Ctx) {
  const { live, execution, feel, sound } = ctx;
  const projection = new Projection(execution, VAULT, look);
  let fg: View | undefined;
  let holding = 0;
  let saved: string | undefined = (() => {
    try {
      return localStorage.getItem(STORE) ?? undefined;
    } catch {
      return undefined;
    }
  })();
  const counts = { saves: 0, restores: 0, refusedRestores: 0, cues: 0, refusedCues: 0, policyFlips: 0, exactRestores: 0, arranged: 0 };
  const unbind: (() => void)[] = [];
  yield* Effect.addFinalizer(() => Effect.sync(() => unbind.splice(0).forEach((f) => f())));
  const item = (id: string) => fg?.items.get(id);
  const point = (id: string, c: Construction = projection.current()) => constructionPoint(c, id, O) ?? O;

  // ---- the ritual: a score whose cues are headless timed commands
  const step = timedTranslation(execution, ritualGrant, () => holding > 0);
  if (step instanceof WorldRejected) return yield* step;
  const score = compileBehavior(ritualScore);
  if (score._tag !== "CompiledBehavior") return yield* score;
  const timeline = yield* makeBehaviorTimeline();
  const ritual = yield* startPlayback(timeline, score, {
    id: "vault.ritual",
    services: ["construction", "expression"],
    conditions: {},
    actions: Object.fromEntries(
      relics.map((r, i) => [
        `seat-${i}`,
        {
          service: "construction" as const,
          run: () =>
            Effect.suspend(() => {
              const from = point(r.id, projection.committed);
              const seat = ritualSeat(i);
              return step({ world: VAULT, targets: { subject: r.id }, points: { by: { x: seat.x - from.x, y: seat.y - from.y } } });
            }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  counts.cues++;
                  feel.show(item(r.id), "sing");
                  sound.play({ midi: div(r.id).midi, durationMs: 220, at: ritualSeat(i) });
                }),
              ),
              Effect.catch((e: WorldRejected) =>
                Effect.sync(() => {
                  counts.refusedCues++;
                  feel.show(item(r.id), "no", div(r.id).name, `${e.reason}${e.detail ? ` ${e.detail}` : ""}`);
                }),
              ),
            ),
        },
      ]),
    ),
  });

  /** ⟳ truth: three relics inside are lined up by the engine's `arrange` (persisted edges) */
  const lineUp = () => {
    const edit = truthEdit(projection.committed, relics.map((r) => r.id));
    if (!edit) return;
    const refused = projection.apply([edit]);
    if (refused) return refuse("dedivi", refused);
    counts.arranged++;
    for (const r of relics) if (inTruth(projection.committed, r.id)) feel.show(item(r.id), "yes");
    sound.play({ midi: 76, durationMs: 220, at: O });
    sound.play({ midi: 83, durationMs: 420, at: O });
  };
  const refuse = (who: DivId, r: WorldRejected) => feel.show(item(who), "no", div(who).name, `${r.reason}${r.detail ? ` ${r.detail}` : ""}`);
  const actions = {
    save() {
      const text = execution.export(VAULT);
      if (text instanceof WorldRejected) return refuse("tidivi", text);
      saved = text;
      counts.saves++;
      try {
        localStorage.setItem(STORE, text);
      } catch {
        /* private mode: memory only */
      }
      feel.show(item("tidivi"), "yes");
      sound.play({ midi: 64, durationMs: 200, at: point("tidivi") });
    },
    restore(text = saved, who: DivId = "tidivi") {
      if (!text) return refuse(who, new WorldRejected({ world: VAULT, reason: "document", detail: "nothing saved" }));
      const before = execution.export(VAULT);
      const prepared = execution.prepareRestore(VAULT, text);
      const done = prepared instanceof WorldRejected ? prepared : execution.commit(prepared);
      if (done instanceof WorldRejected) {
        counts.refusedRestores++;
        refuse(who, done);
        if (who === "dedivi") feel.show(item("dedivi"), "yes"); // the Evil Tutor laughs anyway
        return;
      }
      counts.restores++;
      if (before !== text && execution.export(VAULT) === text) counts.exactRestores++;
      for (const r of relics) feel.show(item(r.id), "sing");
      sound.play({ midi: 76, durationMs: 300, at: O });
    },
    forge() {
      if (!saved) return refuse("dedivi", new WorldRejected({ world: VAULT, reason: "document", detail: "nothing saved" }));
      this.restore(forge(saved), "dedivi");
    },
    ritual() {
      sound.unlock();
      ritual.send("STOP");
      ritual.send("PLAY");
    },
  };

  const auras = (view: View, cur: Construction) => {
    const members = relics.map((r) => ({ id: r.id, anchor: point(r.id, cur) }));
    const read = evaluateMembers(vaultAreas, members, cur.document.areaPolicy);
    for (const [id, reading] of read) {
      const aura = view.items.get(id)?.getChildByLabel("aura") as Graphics | null;
      if (!aura) continue;
      let top = "";
      let v = 0;
      for (const [area, x] of reading.contributions) if (x > v) [top, v] = [area, x];
      aura.tint = areaColor[top] ?? 0xffffff;
      aura.alpha = reading.total;
      aura.scale.set(0.8 + reading.total * 0.5);
    }
  };

  const makeView = (kind: "foreground" | "preview") => {
    const zones = new Graphics({ eventMode: "none" });
    const altar = glyph("max", neon.cyan, 22);
    let policy = "";
    const view = projection.view(kind, {
      under: (layer) => {
        layer.addChild(frame(900, 620, 0x3fa9ff), floor(860, 580, 40), zones);
        const ring = new Graphics({ eventMode: "none" }).circle(ALTAR.x, ALTAR.y, ALTAR.r).stroke({ color: neon.cyan, width: 3 }).circle(ALTAR.x, ALTAR.y, 150).stroke({ color: base.dim, width: 1 });
        layer.addChild(ring, altar);
        vaultAreas.forEach((a) => {
          const g = glyph(a.label, areaColor[a.id]!, 26);
          g.position.set(a.shape.x + (a.shape.kind === "ellipse" ? a.shape.rx * 0.55 : a.shape.width * 0.42), a.shape.y + (a.shape.kind === "ellipse" ? -a.shape.ry * 0.62 : 0));
          layer.addChild(g);
        });
      },
      after: (v, cur) => {
        if (cur.document.areaPolicy !== policy) {
          policy = cur.document.areaPolicy;
          altar.text = policy === "strongest" ? "max" : "Σ≤1";
          zones.clear();
          for (const a of vaultAreas) {
            const c = areaColor[a.id]!;
            const fill = { color: c, alpha: policy === "strongest" ? 0.1 * a.intensity + 0.04 : 0.07 };
            if (a.shape.kind === "ellipse") zones.ellipse(a.shape.x, a.shape.y, a.shape.rx, a.shape.ry).fill(fill).ellipse(a.shape.x, a.shape.y, a.shape.rx, a.shape.ry).stroke({ color: c, width: 2, alpha: 0.7 });
            else {
              const s = a.shape;
              zones.rect(s.x - s.width / 2, s.y - s.height / 2, s.width, s.height).fill(fill).rect(s.x - s.width / 2, s.y - s.height / 2, s.width, s.height).stroke({ color: c, width: 2, alpha: 0.7 });
            }
          }
        }
        auras(v, cur);
      },
    });
    if (kind === "foreground") {
      fg = view;
      for (const [id, node] of view.items) {
        unbind.push(
          live.space.bindProjectedGrab(node, () => {
            holding++;
            let open = true;
            return projection.grab((_b, edit) => [{ kind: "move", id, edit }], {
              ended: () => open && ((open = false), holding--),
              committed: () => {
                if (open) ((open = false), holding--);
                lineUp();
              },
              refused: (r) => refuse(id as DivId, r),
            });
          }),
        );
      }
    }
    return { container: view.container, sync: view.sync };
  };

  const targets = (w: Construction): readonly InspectionTarget[] =>
    relics.map((r) => ({ id: r.id, label: div(r.id).name, at: constructionPoint(w, r.id, O) ?? O, radius: 50 }));

  const scene: WorldScene = {
    id: VAULT,
    tickPolicy: "entered",
    view: (kind) => makeView(kind === "preview" ? "preview" : "foreground"),
    tick: () => {},
    tap: (at) => {
      sound.unlock();
      if (Math.hypot(at.x - ALTAR.x, at.y - ALTAR.y) <= ALTAR.r) {
        const next = projection.committed.document.areaPolicy === "strongest" ? "capped-sum" : "strongest";
        const refused = projection.apply([{ kind: "area-policy", policy: next }]);
        if (refused) return refuse("tidivi", refused);
        counts.policyFlips++;
        sound.play({ midi: next === "strongest" ? 64 : 59, durationMs: 300, at: O });
        for (const r of relics) feel.show(item(r.id), "sing");
        return;
      }
      for (const r of relics) {
        const p = point(r.id);
        if (Math.hypot(p.x - at.x, p.y - at.y) > 52) continue;
        feel.show(item(r.id), "yes");
        sound.play({ midi: div(r.id).midi, durationMs: 300, at: p });
        return;
      }
    },
  };
  const place: Place & { actions: typeof actions; targets: typeof targets; leave: () => void; reset: () => void } = {
    id: VAULT,
    scene,
    projection,
    object: item,
    actions,
    targets,
    leave: () => {
      ritual.send("STOP");
    },
    reset: () => {
      ritual.send("STOP");
    },
    facts: () => {
      const c = projection.committed;
      return {
        revision: c.revision,
        policy: c.document.areaPolicy,
        saved: Boolean(saved),
        ritual: ritual.state(),
        holding,
        ...counts,
        positions: Object.fromEntries(relics.map((r) => [r.id, point(r.id, c)])),
      };
    },
  };
  return place;
});
