/**
 * The one door into the real final-beast engine: vendored unmodified from
 * nalpr/final-beast@9023e16 under ../vendor/final-beast (checked by vendor/final-beast.sha256).
 * Nothing else in src/ imports the vendor tree; tools/catalog.ts maps every name below.
 */
// live World session (XState + Effect + Pixi)
export { startWorld, editWorld, type WorldActor, type LiveWorld } from "../vendor/final-beast/src/world";
export { pixiHost } from "../vendor/final-beast/src/pixi-world";
export type { ProjectedGrab, SpatialWorld } from "../vendor/final-beast/src/spatial-world";
export { surface } from "../vendor/final-beast/src/surface";
// headless World authority
export { emptyWorld, WorldRejected, type WorldDocument, type WorldNode } from "../vendor/final-beast/src/world-document";
export { WorldExecution, type PreparedWorlds } from "../vendor/final-beast/src/world-execution";
export { constructionPoint, type Construction, type ConstructionEdit } from "../vendor/final-beast/src/world-construction";
export { timedTranslation } from "../vendor/final-beast/src/timed-construction";
export { decomposeAffine, transformAt } from "../vendor/final-beast/src/spatial-affine";
export type { DriverEdit } from "../vendor/final-beast/src/constraints";
// paths
export { makePath, movePathControl, pathControlPoint, PathRejected, type PathSpec } from "../vendor/final-beast/src/path-geometry";
// Areas
export { areaContains, evaluateArea, evaluateMembers, type Area } from "../vendor/final-beast/src/areas";
// simulation, motion, collision
export { startSimulationSession, SimulationRejected, type SimulationSession } from "../vendor/final-beast/src/simulation";
export { compileMotionSimulation, motionBinding, type MotionState, type MotionIntent } from "../vendor/final-beast/src/motion";
export { MotionCollisionRejected } from "../vendor/final-beast/src/motion-blocking";
export { compileColliders, CollisionRejected, type CompiledColliders } from "../vendor/final-beast/src/collision-geometry";
export { openRapierCollisionQueries, type CollisionQueries, type RapierQueryModule } from "../vendor/final-beast/src/collision-query";
// score (behavior timeline) + notes
export { compileBehavior, makeBehaviorTimeline, startPlayback } from "../vendor/final-beast/src/behavior";
export { makeNoteOutput, webAudioDevice, type NoteOutput } from "../vendor/final-beast/src/note-audio";
// navigation + Lenses
export { WorldNavigation, EntranceRejected, type WorldScene } from "../vendor/final-beast/src/world-navigation";
export { mountObservationPanel } from "../vendor/final-beast/src/observation-panel";
export type { SecondaryObservation } from "../vendor/final-beast/src/observation-session";
export type { InspectionTarget } from "../vendor/final-beast/src/observation";
export { projectLens, unprojectLens } from "../vendor/final-beast/src/lens";
export { chooseSnap, defineSnapRules } from "../vendor/final-beast/src/spatial-tool";
