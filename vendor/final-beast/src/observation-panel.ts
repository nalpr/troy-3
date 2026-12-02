import { Container, Graphics } from "pixi.js";
import { projectLens } from "./lens";
import type { Observation } from "./observation";
import type { Point } from "./spatial-affine";
import type { LiveWorld } from "./world";

type View = Readonly<{ container: Container; sync: () => void }>;

/** Draws an independent projection in the same Pixi stage, behind a DOM input surface. */
export function mountObservationPanel(
  live: LiveWorld,
  options: {
    title: string;
    observation: () => Observation | undefined;
    view: () => View;
  },
) {
  const panel = document.createElement("details");
  panel.className = "observation-panel";
  const summary = document.createElement("summary");
  summary.textContent = options.title;
  const surface = document.createElement("div");
  surface.className = "observation-surface";
  surface.tabIndex = 0;
  surface.setAttribute(
    "aria-label",
    "Read-only World view: drag to pan, wheel to zoom, tap to inspect",
  );
  const status = document.createElement("p");
  status.role = "status";
  const glyph = document.createElement("button");
  glyph.type = "button";
  glyph.textContent = "Hide overview glyph";
  glyph.onclick = () => options.observation()?.toggleGlyph();
  panel.append(summary, surface, glyph, status);
  document.body.append(panel);
  const stage = new Container({ label: "Independent observation", eventMode: "none" });
  const frame = new Container();
  const clip = new Graphics();
  const backing = new Graphics();
  const eye = new Container();
  const outline = new Graphics().circle(0, 0, 12).stroke({ color: 0xffd786, width: 2 });
  frame.addChild(backing, eye, outline);
  stage.addChild(frame, clip);
  frame.mask = clip;
  const detach = live.addOverlay(stage);
  let view: View | undefined;
  let offset: { width: number; height: number } | undefined;
  let press: { pointer: number; start: Point; last: Point; dragged: boolean } | undefined;
  const point = (event: PointerEvent | WheelEvent) => {
    const bounds = surface.getBoundingClientRect();
    return {
      at: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
      viewport: bounds,
    };
  };
  surface.onpointerdown = (event) => {
    if (event.button !== 0 || press || !options.observation()) return;
    const { at } = point(event);
    surface.setPointerCapture(event.pointerId);
    press = { pointer: event.pointerId, start: at, last: at, dragged: false };
  };
  surface.onpointermove = (event) => {
    if (press?.pointer !== event.pointerId) return;
    const { at } = point(event);
    if (Math.hypot(at.x - press.start.x, at.y - press.start.y) > 4) press.dragged = true;
    if (!press.dragged) return;
    options.observation()?.pan({ x: at.x - press.last.x, y: at.y - press.last.y });
    press.last = at;
  };
  surface.onpointerup = (event) => {
    if (press?.pointer !== event.pointerId) return;
    if (!press.dragged) {
      const { at, viewport } = point(event);
      options.observation()?.inspect(at, viewport);
    }
    press = undefined;
  };
  surface.onlostpointercapture = surface.onpointercancel = (event) => {
    if (press?.pointer === event.pointerId) press = undefined;
  };
  surface.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (press) return;
      const { at, viewport } = point(event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.height : 1;
      options.observation()?.zoom(at, viewport, event.deltaY * unit);
    },
    { passive: false },
  );
  panel.onkeydown = (event) => event.stopPropagation();

  function clearView() {
    const pointer = press?.pointer;
    press = undefined;
    if (pointer !== undefined && surface.hasPointerCapture(pointer))
      surface.releasePointerCapture(pointer);
    if (view && !view.container.destroyed) view.container.destroy({ children: true });
    view = undefined;
  }
  return {
    refresh(available: boolean) {
      panel.hidden = !available;
      const observation = available && panel.open ? options.observation() : undefined;
      stage.visible = Boolean(observation);
      if (!observation) {
        clearView();
        return;
      }
      if (!view) {
        view = options.view();
        eye.addChild(view.container);
      }
      const bounds = surface.getBoundingClientRect();
      stage.position.set(bounds.x, bounds.y);
      if (bounds.width !== offset?.width || bounds.height !== offset.height) {
        offset = { width: bounds.width, height: bounds.height };
        clip.clear().rect(0, 0, bounds.width, bounds.height).fill(0xffffff);
        backing.clear().rect(0, 0, bounds.width, bounds.height).fill(0x172a26);
      }
      const lens = observation.read();
      eye.position.set(bounds.width / 2, bounds.height / 2);
      eye.pivot.set(lens.x, lens.y);
      eye.scale.set(lens.zoom);
      view.sync();
      const selected = observation.selection();
      outline.visible = Boolean(selected);
      if (selected) outline.position.copyFrom(projectLens(lens, bounds, selected.at));
      glyph.setAttribute("aria-pressed", String(!observation.showsGlyph()));
      const label = selected
        ? `Inspecting ${selected.label}`
        : "Drag to pan · wheel to zoom · tap to inspect";
      if (status.textContent !== label) status.textContent = label;
    },
    setOpen: (open: boolean) => {
      panel.open = open;
    },
    isOpen: () => panel.open,
    view: () => view?.container,
    dispose() {
      panel.remove();
      clearView();
      detach();
      if (!stage.destroyed) stage.destroy({ children: true });
    },
  };
}
