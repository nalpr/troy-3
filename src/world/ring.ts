/**
 * RING — home. The Divis operating loop as ONE closed final-beast path with live anchors.
 * - Each seated div is JOINED (attachment) to its station anchor, so reshaping the loop (drag a
 *   horn = a path control) moves every div; grabbing any seated div moves the whole family.
 * - DeDiVi, the two-faced Evil Tutor, is one rigid body joined at TWO distance anchors on the first
 *   arc: reshape that arc and the solver refuses (`relationship`) — every pose is restored.
 * - De (failure) starts loose. Touching a seat is not belonging; only dropping it ON the empty FAIL
 *   seat runs an explicit `attach`.
 * - The loop is also a score (behavior timeline): a spark walks LOOK→…→REPEAT; each seated div
 *   sings its note on its beat. A missing div is a hole in the music.
 * - TiDivi's eye and DiViS's slot are entrances (world navigation): zoom into them to enter.
 */
import { Clock, Effect } from "effect";
import { Container, Graphics } from "pixi.js";
import {
  compileBehavior,
  constructionPoint,
  makeBehaviorTimeline,
  makePath,
  movePathControl,
  pathControlPoint,
  PathRejected,
  startPlayback,
  WorldRejected,
  type Construction,
  type PathSpec,
  type WorldScene,
} from "../engine";
import { Projection, type View } from "../kit/projection";
import { base, neon } from "../style/tokens";
import { floor, glyph } from "./draw";
import { glyphColor, monster } from "./glyphs";
import { div, loop, sigil, type DivId } from "./lore";
import { BEAT, DE_SEAT, loopScore, R, RING, stationAt, stationId } from "./model";
import { DIV_SCALE, type Ctx, type Place } from "./place";

const O = { x: 0, y: 0 };
const horns = [0, 1, 2, 3] as const;
const GUARDED = 0;

function seatedAt(now: Construction) {
  const by = new Map<string, string>();
  for (const e of now.document.edges) if (e.kind === "attachment" && e.b.node.startsWith("st-")) by.set(e.b.node, e.a.node);
  return by;
}

function look(node: { id: string; kind: string }) {
  if (node.kind !== "div" && node.kind !== "lock") return;
  const c = new Container();
  const m = monster(node.id);
  m.root.scale.set(node.kind === "lock" ? DIV_SCALE * 1.1 : DIV_SCALE);
  c.addChild(m.root);
  return c;
}

export const makeRing = Effect.fn("Troy3.ring")(function* (ctx: Ctx) {
  const { live, execution, feel, sound } = ctx;
  const projection = new Projection(execution, RING, look);
  const clock = yield* Clock.Clock;
  const now = () => clock.currentTimeMillisUnsafe();
  let fg: View | undefined;
  let beat = -1;
  let beatAt = 0;
  let playing = false;
  let holes = 0;
  const unbind: (() => void)[] = [];
  yield* Effect.addFinalizer(() => Effect.sync(() => unbind.splice(0).forEach((f) => f())));

  const item = (id: string) => fg?.items.get(id);
  const point = (id: string) => constructionPoint(projection.current(), id, O) ?? O;

  // ---- the score
  const compiled = compileBehavior(loopScore);
  if (compiled._tag !== "CompiledBehavior") return yield* compiled;
  const timeline = yield* makeBehaviorTimeline();
  const onBeat = (i: number) => {
    beat = i;
    beatAt = now();
    const station = stationId(loop[i]!);
    const who = seatedAt(projection.committed).get(station) ?? (loop[i] === "repeat" ? "dedivi" : undefined);
    if (who) {
      feel.show(item(who), "sing");
      sound.play({ midi: div(who as DivId).midi, durationMs: 240, at: point(who) });
    } else {
      holes++;
      sound.play({ midi: 37, durationMs: 380, at: point(station) });
    }
  };
  const playback = yield* startPlayback(timeline, compiled, {
    id: "ring.loop",
    services: ["expression"],
    conditions: {},
    actions: Object.fromEntries(loop.map((step, i) => [step, { service: "expression" as const, run: () => Effect.sync(() => onBeat(i)) }])),
  });

  // ---- drawing that is not a node: the loop stroke, station sigils, horns, the spark
  const makeView = (kind: "foreground" | "preview") => {
    const stroke = new Graphics({ eventMode: "none" });
    const spark = new Graphics({ eventMode: "none" }).circle(0, 0, 22).fill({ color: neon.acid, alpha: 0.18 }).poly([0, -14, 9, 0, 0, 14, -9, 0], true).fill(neon.acid);
    const sigils = loop.map((step) => glyph(sigil[step], base.dim, 24));
    const hornViews = horns.map((i) =>
      new Graphics({ label: `horn-${i}` })
        .poly([0, -16, 14, 0, 0, 16, -14, 0], true)
        .fill({ color: base.void })
        .poly([0, -16, 14, 0, 0, 16, -14, 0], true)
        .stroke({ color: i === GUARDED ? neon.violet : neon.red, width: 3 }),
    );
    const hornLines = new Graphics({ eventMode: "none" });
    let drawn: PathSpec | undefined;
    let drawnAt = { x: NaN, y: NaN };
    const view = projection.view(kind, {
      under: (layer) => {
        layer.addChild(floor(1400, 1400, 50), hornLines, stroke, ...sigils, spark);
        if (kind === "foreground") layer.addChild(...hornViews);
      },
      after: (_v, cur) => {
        const at = constructionPoint(cur, "loop", O) ?? O;
        const path = cur.document.paths[0]!;
        if (path.spec !== drawn || at.x !== drawnAt.x || at.y !== drawnAt.y) {
          drawn = path.spec;
          drawnAt = at;
          const s = path.spec;
          stroke.clear();
          for (const style of [{ width: 26, alpha: 0.07 }, { width: 9, alpha: 0.16 }, { width: 2.5, alpha: 0.95 }]) {
            stroke.moveTo(s.start.x + at.x, s.start.y + at.y);
            for (const seg of s.segments)
              if (seg.kind === "quadratic") stroke.quadraticCurveTo(seg.control.x + at.x, seg.control.y + at.y, seg.to.x + at.x, seg.to.y + at.y);
            stroke.closePath().stroke({ color: neon.red, ...style });
          }
          hornLines.clear();
          s.segments.forEach((seg, i) => {
            if (seg.kind !== "quadratic") return;
            const from = i === 0 ? s.start : s.segments[i - 1]!.to;
            hornLines.moveTo(from.x + at.x, from.y + at.y).lineTo(seg.control.x + at.x, seg.control.y + at.y).lineTo(seg.to.x + at.x, seg.to.y + at.y);
            hornViews[i]?.position.set(seg.control.x + at.x, seg.control.y + at.y);
          });
          hornLines.stroke({ color: base.dim, width: 1, alpha: 0.7 });
        }
        const seats = seatedAt(cur);
        loop.forEach((step, i) => {
          const p = constructionPoint(cur, stationId(step), O) ?? O;
          const dx = p.x - at.x;
          const dy = p.y - at.y;
          const k = 1 + 62 / Math.max(1, Math.hypot(dx, dy));
          const s = sigils[i]!;
          s.position.set(at.x + dx * k, at.y + dy * k);
          const owner = seats.get(stationId(step)) ?? (step === "repeat" ? "dedivi" : undefined);
          const lit = i === beat;
          s.style.fill = owner ? (lit ? glyphColor[owner]! : base.dim) : lit ? neon.red : 0x5a2030;
          s.scale.set(lit ? 1.35 : 1);
        });
        if (beat >= 0) {
          const geometry = makePath(path.spec);
          const metric = geometry instanceof PathRejected ? geometry : geometry.in({ kind: "local" });
          if (!(metric instanceof PathRejected)) {
            const t = Math.min(1, (now() - beatAt) / BEAT);
            const sample = metric.sample({ kind: "proportion", value: stationAt(beat) + t / loop.length }, "wrap");
            if (!(sample instanceof PathRejected)) spark.position.set(sample.position.x + at.x, sample.position.y + at.y);
          }
        }
        spark.visible = playing && beat >= 0;
      },
    });
    if (kind === "foreground") {
      fg = view;
      bindGrabs(view, hornViews);
    }
    return { container: view.container, sync: view.sync };
  };

  // ---- grabs: every div, and the four horns (path controls)
  const bindGrabs = (view: View, hornViews: Graphics[]) => {
    for (const [id, node] of view.items) {
      unbind.push(
        live.space.bindProjectedGrab(node, () =>
          projection.grab((_b, edit) => [{ kind: "move", id, edit }], {
            committed: () => (id === "de" ? settle() : undefined),
          }),
        ),
      );
    }
    hornViews.forEach((handle, i) => {
      const slot = { kind: "control" as const, segment: i };
      unbind.push(
        live.space.bindProjectedGrab(handle, () =>
          projection.grab(
            (b, edit) => {
              const path = b.document.paths[0]!;
              const from = pathControlPoint(path.spec, slot);
              if (!from || !edit.translate) return new WorldRejected({ world: RING, reason: "path", detail: "translate only" });
              const spec = movePathControl(path.spec, slot, { x: from.x + edit.translate.x, y: from.y + edit.translate.y });
              return spec instanceof PathRejected ? new WorldRejected({ world: RING, reason: "path", detail: spec.reason }) : [{ kind: "path", path: { ...path, spec } }];
            },
            {
              refused: (r) => {
                feel.show(item("dedivi"), "no", "DeDiVi", `${r.reason}${r.detail ? ` ${r.detail}` : ""}`);
                feel.show(handle, "no");
              },
              committed: () => feel.show(handle, "yes"),
            },
          ),
        ),
      );
    });
  };

  /** De was let go: touching is not belonging. Only the empty FAIL seat, and only by `attach`. */
  const settle = () => {
    const c = projection.committed;
    if (seatedAt(c).get(DE_SEAT) === "de") return;
    const de = constructionPoint(c, "de", O)!;
    const seat = constructionPoint(c, DE_SEAT, O)!;
    if (Math.hypot(de.x - seat.x, de.y - seat.y) <= 48) {
      const refused = projection.apply([{ kind: "attach", a: { node: "de", scope: "de", point: O }, b: { node: DE_SEAT, scope: "loop", point: O } }]);
      if (refused) feel.show(item("de"), "no", "De", refused.reason);
      else {
        feel.show(item("de"), "yes");
        sound.play({ midi: 60, durationMs: 500, at: seat });
      }
      return;
    }
    for (const [id] of fg?.items ?? []) {
      if (id === "de") continue;
      const p = constructionPoint(c, id, O)!;
      if (Math.hypot(de.x - p.x, de.y - p.y) < 90) {
        feel.show(item("de"), "blush");
        feel.show(item(id), "blush");
      }
    }
  };

  const scene: WorldScene = {
    id: RING,
    view: (kind) => makeView(kind === "preview" ? "preview" : "foreground"),
    tick: () => {
      if (playing && playback.state() === "idle") playback.send("PLAY");
    },
    tap: (at) => {
      // a tap never navigates: it makes a div sing its note
      let best: string | undefined;
      let d = 56;
      for (const [id] of fg?.items ?? []) {
        const p = point(id);
        const k = Math.hypot(p.x - at.x, p.y - at.y);
        if (k < d) [best, d] = [id, k];
      }
      if (!best) return;
      sound.unlock();
      feel.show(item(best), "yes");
      sound.play({ midi: div(best as DivId).midi, durationMs: 320, at: point(best) });
    },
  };

  const place: Place & { play: (on: boolean) => void } = {
    id: RING,
    scene,
    projection,
    object: item,
    play(on) {
      playing = on;
      playback.send(on ? "PLAY" : "STOP");
    },
    facts: () => {
      const c = projection.committed;
      return {
        revision: c.revision,
        seats: Object.fromEntries(seatedAt(c)),
        deSeated: seatedAt(c).get(DE_SEAT) === "de",
        beat,
        holes,
        playback: playback.state(),
        loop: constructionPoint(c, "loop", O),
        horns: c.document.paths[0]!.spec.segments.map((s) => (s.kind === "quadratic" ? s.control : undefined)),
        R,
      };
    },
  };
  return place;
});
