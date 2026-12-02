/**
 * The only chrome: a few glyph buttons (wordless), plus a pinch → WHEEL bridge (final-beast
 * zooms and enters Worlds on WHEEL; it has no pinch yet — FRICTION #1).
 */
import type { WorldActor } from "../engine";

export type Button = { glyph: string; title: string; place?: string; act: () => void; cls?: string };
export function makeHud(world: WorldActor, mount: HTMLElement) {
  const bar = document.createElement("nav");
  bar.className = "hud";
  document.body.append(bar);
  const buttons = new Map<HTMLButtonElement, Button>();
  const add = (b: Button) => {
    const el = document.createElement("button");
    el.className = `btn ${b.cls ?? ""}`;
    el.textContent = b.glyph;
    el.title = b.title;
    el.setAttribute("aria-label", b.title);
    el.dataset.act = b.cls ?? b.title;
    el.onpointerdown = (e) => e.stopPropagation();
    el.onclick = () => b.act();
    bar.append(el);
    buttons.set(el, b);
    return el;
  };
  // pinch: two touches cancel the pan lease and become WHEEL at their midpoint
  const touches = new Map<number, { x: number; y: number }>();
  let span = 0;
  const local = (e: PointerEvent) => {
    const r = mount.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch") return;
    touches.set(e.pointerId, local(e));
    if (touches.size === 2) {
      world.send({ type: "CANCEL" });
      const [a, b] = [...touches.values()] as [{ x: number; y: number }, { x: number; y: number }];
      span = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const move = (e: PointerEvent) => {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, local(e));
    if (touches.size !== 2 || span <= 0) return;
    const [a, b] = [...touches.values()] as [{ x: number; y: number }, { x: number; y: number }];
    const next = Math.hypot(a.x - b.x, a.y - b.y);
    if (next <= 0) return;
    world.send({ type: "WHEEL", at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, delta: -600 * Math.log(next / span) });
    span = next;
  };
  const up = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) span = 0;
  };
  mount.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  return {
    add,
    /** show only the active place's buttons */
    refresh(place: string, inside: boolean) {
      for (const [el, b] of buttons) el.hidden = b.place === "inside" ? !inside : b.place !== undefined && b.place !== place;
    },
    dispose() {
      mount.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      bar.remove();
    },
  };
}
