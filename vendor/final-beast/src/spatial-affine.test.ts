import { expect, test } from "bun:test";
import { Container } from "pixi.js";
import { appendAffine, applyAffine, invertAffine, localAffine } from "./spatial-affine";

test("renderer-free affine math matches native transforms in a reflected nested hierarchy", () => {
  const frame = new Container();
  const child = frame.addChild(new Container());
  frame.position.set(53, -9);
  frame.rotation = 0.32;
  frame.scale.set(-1.7, 0.45);
  frame.origin.set(4, 10);
  child.position.set(-12, 17);
  child.rotation = -0.27;
  child.scale.set(2.1, 0.83);
  child.skew.set(0.18, -0.06);
  child.pivot.set(7, -3);
  const local = { x: 4, y: -6 };
  const matrix = appendAffine(localAffine(frame), localAffine(child));
  const point = applyAffine(matrix, local);
  const expected = child.toGlobal(local);
  expect(point.x).toBeCloseTo(expected.x, 11);
  expect(point.y).toBeCloseTo(expected.y, 11);
  const restored = applyAffine(invertAffine(matrix)!, point);
  expect(restored.x).toBeCloseTo(local.x, 11);
  expect(restored.y).toBeCloseTo(local.y, 11);
  frame.destroy({ children: true });
});
