/**
 * Refusals and joys as character feelings. Driven by the World's own frame clock (`live.onFrame`,
 * one listener for the whole page); it animates only pivot/scale/tint so it never fights the
 * projection, which owns positions. `say` names the engine reason that refused, briefly.
 */
import type { Container } from "pixi.js";
import { neon } from "../style/tokens";

type Kind = "no" | "yes" | "sing" | "blush";
type Live = { node: Container; kind: Kind; t: number; dur: number; base: number };

export type Feel = ReturnType<typeof makeFeel>;
export function makeFeel() {
  const live = new Map<Container, Live>();
  const say = document.createElement("output");
  say.className = "say";
  document.body.append(say);
  let sayUntil = 0;
  let clock = 0;
  const log: { at: number; kind: Kind; who: string; why?: string }[] = [];
  const listeners = new Set<(kind: Kind, why?: string) => void>();
  const glyph: Record<string, string> = {
    relationship: "⛓", collision: "⊘", area: "▦", document: "☠", stale: "⌛", gesture: "✋", path: "〰", identity: "◌", proposal: "∅", backend: "⚠",
  };
  return {
    /** a character feels something; `why` is the engine reason (shown for refusals) */
    show(node: Container | undefined, kind: Kind, who = "", why?: string) {
      log.push({ at: clock, kind, who, why });
      for (const l of listeners) l(kind, why);
      if (log.length > 60) log.shift();
      if (why && kind === "no") {
        const head = why.split(/[ :]/)[0]!;
        say.textContent = `${glyph[head] ?? "✕"} ${why}${who ? ` · ${who}` : ""}`;
        say.classList.remove("on");
        void say.offsetWidth;
        say.classList.add("on");
        sayUntil = clock + 1600;
      }
      if (!node || node.destroyed) return;
      const prior = live.get(node);
      live.set(node, { node, kind, t: 0, dur: kind === "no" ? 620 : kind === "yes" ? 700 : 420, base: prior?.base ?? node.scale.x });
    },
    tick(ms: number) {
      clock += ms;
      if (sayUntil && clock > sayUntil) {
        say.classList.remove("on");
        sayUntil = 0;
      }
      for (const f of live.values()) {
        if (f.node.destroyed) {
          live.delete(f.node);
          continue;
        }
        f.t += ms;
        const k = Math.min(1, f.t / f.dur);
        const fade = 1 - k;
        if (f.kind === "no") {
          f.node.pivot.x = Math.sin(f.t / 22) * 9 * fade;
          f.node.tint = Math.floor(f.t / 70) % 2 ? neon.red : 0xffffff;
        } else if (f.kind === "yes") {
          f.node.scale.set(f.base * (1 + 0.28 * Math.sin(k * Math.PI) * fade));
          f.node.pivot.y = Math.abs(Math.sin(k * Math.PI * 2)) * 14 * fade;
        } else if (f.kind === "sing") {
          f.node.scale.set(f.base * (1 + 0.16 * Math.sin(k * Math.PI)));
        } else {
          f.node.tint = k < 1 ? 0xffb0d8 : 0xffffff;
        }
        if (k >= 1) {
          f.node.pivot.set(0, 0);
          f.node.scale.set(f.base);
          f.node.tint = 0xffffff;
          live.delete(f.node);
        }
      }
    },
    active: () => live.size,
    /** the game's coach hears every feeling (refusal reasons pick its advice) */
    listen(l: (kind: Kind, why?: string) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    log: () => log.slice(),
    dispose: () => say.remove(),
  };
}
