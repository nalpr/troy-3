import { Data, Schema } from "effect";
import type { Point } from "./spatial-affine";
import type { CameraPort } from "./world";

const SpatialTargetSchema = Schema.Struct({
  world: Schema.NonEmptyString,
  kind: Schema.Literals(["area", "object"]),
  id: Schema.NonEmptyString,
});
export type SpatialTarget = typeof SpatialTargetSchema.Type;
export type FocusBounds = Readonly<{ at: Point; width: number; height: number }>;
export type TargetBounds = (target: SpatialTarget) => FocusBounds | undefined;

export class FocusRejected extends Data.TaggedError("FocusRejected")<{
  readonly reason: "target" | "scope" | "missing" | "busy";
}> {}
const decode = Schema.decodeUnknownResult(SpatialTargetSchema);

/** Frame a committed target without producing a zoom gesture or a World visit. */
export function focusSpatialTarget(
  camera: CameraPort,
  activeWorld: string,
  input: unknown,
  lookup: TargetBounds,
) {
  const target = decode(input, { onExcessProperty: "error" });
  if (target._tag === "Failure") return new FocusRejected({ reason: "target" });
  if (target.success.world !== activeWorld) return new FocusRejected({ reason: "scope" });
  const bounds = lookup(target.success);
  if (!bounds) return new FocusRejected({ reason: "missing" });
  const { width, height } = camera.viewport();
  // Rectangular Areas may be line-like: one zero dimension is valid, but both
  // are not. Non-finite and negative bounds have no valid framing scale.
  const valid = (value: number) => Number.isFinite(value) && value >= 0;
  if (
    !valid(bounds.width) ||
    !valid(bounds.height) ||
    (bounds.width === 0 && bounds.height === 0) ||
    !Number.isFinite(bounds.at.x) ||
    !Number.isFinite(bounds.at.y)
  )
    return new FocusRejected({ reason: "target" });
  const scale = Math.min(
    bounds.width === 0 ? Infinity : width / bounds.width,
    bounds.height === 0 ? Infinity : height / bounds.height,
  );
  const zoom = scale * 0.8;
  const { min, max } = camera.zoomRange;
  if (!Number.isFinite(zoom) || !(zoom > 0)) return new FocusRejected({ reason: "target" });
  camera.write({ ...bounds.at, zoom: Math.max(min, Math.min(max, zoom)) });
}
