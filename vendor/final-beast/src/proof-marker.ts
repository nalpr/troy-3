import { Circle, Graphics, type Container, type PointData } from "pixi.js";
import type { Anchor } from "./attachment";
import type { SpatialWorld } from "./spatial-world";

/** An optional marker for an authored anchor; the anchor does not depend on it. */
export function handle(
  space: SpatialWorld,
  scope: Container,
  point: PointData,
  color: number,
  node: Container = scope,
): Anchor {
  const marker = new Graphics().circle(0, 0, 5).fill(0x121819).stroke({ color, width: 2 });
  marker.position.copyFrom(scope.toLocal(point, node));
  marker.hitArea = new Circle(0, 0, 13);
  scope.addChild(marker);
  const anchor = { node, scope, point };
  space.bindGrab(anchor, marker);
  return anchor;
}
