/**
 * The coach: nearly wordless chrome for the game. A level strip (sigils), one goal card, a ghost
 * hand that performs the next move, an advice toast picked by the engine's refusal reason, a
 * snap-guide ring (final-beast `chooseSnap`) that lights the target when a held thing is close,
 * and the win stamp. Pure DOM; it never touches the World — `game.ts` feeds it screen points.
 */
import type { Level } from "./levels";

type P = { x: number; y: number };
export type GhostFrame =
  | { kind: "drag"; from: P; to: P }
  | { kind: "tap"; at: P }
  | { kind: "zoom"; at: P }
  | { kind: "back"; at: P };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement = document.body) => {
  const e = document.createElement(tag);
  e.className = cls;
  parent.append(e);
  return e;
};

export function makeCoach(levels: readonly Level[], pick: (i: number) => void) {
  const strip = el("nav", "levels");
  const chips = levels.map((l, i) => {
    const b = el("button", "chip", strip);
    b.innerHTML = `<b>${l.sigil}</b><i>${i + 1}</i>`;
    b.title = `${i + 1} ${l.name}`;
    b.onpointerdown = (e) => e.stopPropagation();
    b.onclick = () => pick(i);
    return b;
  });
  const card = el("section", "card");
  const head = el("header", "", card);
  const goal = el("p", "goal", card);
  const gauge = el("p", "gauge", card);
  const hintBtn = el("button", "hint", card);
  hintBtn.textContent = "?";
  hintBtn.title = "show me";
  hintBtn.onpointerdown = (e) => e.stopPropagation();
  const advice = el("output", "advice");
  const ghost = el("div", "ghost");
  const guide = el("div", "guide");
  const stamp = el("div", "stamp");
  let ghostT = 0;
  let ghostOn = 0; // ms left
  let adviceUntil = 0;
  let clock = 0;
  return {
    onHint(f: () => void) {
      hintBtn.onclick = f;
    },
    level(i: number, l: Level, state: (j: number) => "locked" | "open" | "cleared") {
      head.innerHTML = `<b>${l.sigil}</b> ${i + 1}·${l.name} <small>${l.place}</small>`;
      goal.textContent = l.goal;
      card.title = l.teaches.join(" · ");
      card.dataset.teach = l.teaches.join(" · ");
      chips.forEach((c, j) => {
        c.dataset.state = state(j);
        c.classList.toggle("now", j === i);
        c.disabled = state(j) === "locked";
      });
      card.classList.remove("in");
      void card.offsetWidth;
      card.classList.add("in");
    },
    gauge(text: string | undefined) {
      gauge.textContent = text ?? "";
      gauge.hidden = !text;
    },
    showGhost(ms = 5200) {
      ghostOn = ms;
      ghostT = 0;
    },
    hideGhost() {
      ghostOn = 0;
    },
    ghostVisible: () => ghostOn > 0,
    advise(text: string) {
      advice.textContent = text;
      advice.classList.remove("on");
      void advice.offsetWidth;
      advice.classList.add("on");
      adviceUntil = clock + 3600;
    },
    adviceText: () => (clock < adviceUntil ? advice.textContent : ""),
    guide(at: P | undefined) {
      guide.hidden = !at;
      if (at) guide.style.translate = `${at.x}px ${at.y}px`;
    },
    win(l: Level, all: boolean) {
      stamp.innerHTML = all ? `<b>⟳</b><span>DIVIS · ALL CLEAR</span>` : `<b>${l.sigil}</b><span>${l.name} ✓</span>`;
      stamp.classList.remove("on");
      void stamp.offsetWidth;
      stamp.classList.add("on");
    },
    tick(ms: number, frame: GhostFrame | undefined) {
      clock += ms;
      if (clock >= adviceUntil) advice.classList.remove("on");
      ghostOn = Math.max(0, ghostOn - ms);
      ghost.hidden = !frame || ghostOn <= 0;
      if (ghost.hidden || !frame) return;
      ghostT = (ghostT + ms) % 1700;
      const k = Math.min(1, Math.max(0, (ghostT - 250) / 1000));
      const e = k * k * (3 - 2 * k);
      let at: P;
      ghost.dataset.kind = frame.kind;
      if (frame.kind === "drag") at = { x: frame.from.x + (frame.to.x - frame.from.x) * e, y: frame.from.y + (frame.to.y - frame.from.y) * e };
      else at = frame.kind === "tap" ? frame.at : frame.at;
      ghost.classList.toggle("press", frame.kind === "drag" ? ghostT > 150 && ghostT < 1350 : ghostT % 850 < 260);
      ghost.style.translate = `${at.x}px ${at.y}px`;
    },
    dispose() {
      for (const e of [strip, card, advice, ghost, guide, stamp]) e.remove();
    },
  };
}
