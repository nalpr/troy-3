import { lensAt, unprojectLens, type Lens, type Viewport } from "./lens";
import type { Point } from "./spatial-affine";

export type InspectionTarget = Readonly<{ id: string; label: string; at: Point; radius: number }>;

/** Candidates are in front-to-back presentation order. */
export function inspectAt(targets: readonly InspectionTarget[], point: Point) {
  return targets.find(
    (entry) => Math.hypot(point.x - entry.at.x, point.y - entry.at.y) <= entry.radius,
  );
}

/** This Lens can change its framing and inspection, never the observed World. */
export function createObservation(initial: Lens, read: () => readonly InspectionTarget[]) {
  let lens = initial;
  let selected: string | undefined;
  let showGlyph = true;
  function selection() {
    const target = selected === undefined ? undefined : read().find(({ id }) => id === selected);
    selected = target?.id;
    return target;
  }
  return {
    read: () => lens,
    pan: (delta: Point) => {
      lens = { ...lens, x: lens.x - delta.x / lens.zoom, y: lens.y - delta.y / lens.zoom };
    },
    zoom: (at: Point, viewport: Viewport, delta: number) => {
      if (!Number.isFinite(delta)) return;
      const next = Math.min(6, Math.max(0.15, lens.zoom * Math.exp(-delta / 600)));
      lens = lensAt(unprojectLens(lens, viewport, at), at, viewport, next);
    },
    inspect: (at: Point, viewport: Viewport) => {
      const point = unprojectLens(lens, viewport, at);
      selected = inspectAt(read(), point)?.id;
    },
    selection,
    toggleGlyph: () => {
      showGlyph = !showGlyph;
    },
    showsGlyph: () => showGlyph,
    snapshot: () => ({ lens, selected: selection()?.id, showGlyph }),
  };
}
export type Observation = ReturnType<typeof createObservation>;
