import { expect, test } from "bun:test";
import { projectLens } from "./lens";
import { createObservation, type InspectionTarget } from "./observation";

test("overview framing and inspection are local and a removed identity cannot be replaced by proximity", () => {
  const initial = { x: 0, y: 0, zoom: 1 };
  const viewport = { width: 260, height: 150 };
  let targets: InspectionTarget[] = [
    { id: "flower", label: "Flower", at: { x: 20, y: -10 }, radius: 8 },
  ];
  const primary = createObservation(initial, () => targets);
  const overview = createObservation(initial, () => targets);
  const screen = projectLens(initial, viewport, targets[0]!.at);
  overview.inspect(screen, viewport);
  overview.zoom(screen, viewport, -200);
  expect(projectLens(overview.snapshot().lens, viewport, targets[0]!.at)).toEqual(screen);
  overview.pan({ x: 40, y: 15 });
  overview.toggleGlyph();
  expect(overview.snapshot().selected).toBe("flower");
  expect(overview.snapshot().showGlyph).toBe(false);
  expect(primary.snapshot()).toEqual({ lens: initial, selected: undefined, showGlyph: true });
  targets = [{ ...targets[0]!, id: "replacement" }];
  expect(overview.snapshot().selected).toBeUndefined();
});
