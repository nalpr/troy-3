import type { PointData } from "pixi.js";

/** A camera view over one World: the World point at screen centre, plus scale. */
export type Lens = Readonly<{ x: number; y: number; zoom: number }>;
export type Viewport = Readonly<{ width: number; height: number }>;

export function projectLens(lens: Lens, viewport: Viewport, point: Readonly<PointData>): PointData {
  return {
    x: (point.x - lens.x) * lens.zoom + viewport.width / 2,
    y: (point.y - lens.y) * lens.zoom + viewport.height / 2,
  };
}

export function unprojectLens(
  lens: Lens,
  viewport: Viewport,
  point: Readonly<PointData>,
): PointData {
  return {
    x: (point.x - viewport.width / 2) / lens.zoom + lens.x,
    y: (point.y - viewport.height / 2) / lens.zoom + lens.y,
  };
}

/**
 * Place a World focus at a chosen screen point. The Lens remains the entrance's
 * authored focus and zoom; only its camera pivot carries the handoff anchor.
 */
export function lensAt(
  focus: Readonly<PointData>,
  screen: Readonly<PointData>,
  viewport: Viewport,
  zoom: number,
): Lens {
  return {
    x: focus.x - (screen.x - viewport.width / 2) / zoom,
    y: focus.y - (screen.y - viewport.height / 2) / zoom,
    zoom,
  };
}
