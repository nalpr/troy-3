# Patterns from Troy 3 worth taking back to Troy 2 (ranked)

1. **Headless authority + projection.** One `WorldExecution` owns every committed document; pages
   only draw (`kit/projection.ts`) and turn grabs into prepare → preview → commit/restore
   transactions (`bindProjectedGrab`). Kills Troy 2's per-team motor/gesture code and makes every
   rule testable under `bun test` with no Pixi.
2. **Wins and rules are engine facts, not UI state.** Level wins read documents (`attachment`
   edges, path specs, `evaluateArea`, distribution edges) or engine-reported events (motion's
   obstruction pair). Troy 2 teams can expose "goals" the same way.
3. **Refusal reason → feeling → advice.** One `feel.listen` channel; the coach picks advice by the
   reason's head (`relationship`, `collision`, `proposal`, `area`, `gesture`). Troy 2 shows refusals
   but never tells you what to try.
4. **Document-shaped persistence.** Progress and saves are World documents loaded through the
   validated `prepareRestore` (corrupt = refused whole). Replace Troy 2's ad-hoc localStorage JSON.
5. **One `engine.ts` door + generated catalog that fails on dead exports.** Troy 2 has the catalog;
   add the "door must not export unused names" check.
6. **Hit areas belong to the projection.** Glyph art is `eventMode: "none"`; the projection gives
   every item one finger-sized `hitArea`. (Troy 3 lost all div grabs until this was fixed.)
7. **Taps vs grabs.** Anything bound as a grab swallows taps; keep "tap to act" objects unbound
   (the forge carrier) or give them a button.
8. **Ghost-hand tutorial from level data.** Ghost steps are targets (node/anchor ids, horns, points,
   HUD buttons) resolved to screen each frame through `projectLens` — no screen coordinates authored.
9. **Settle on arrival, never on Return.** Entering a place eases to its document focus; Return
   stays the engine's exact lens.
10. **Fit the home view to the viewport below the chrome** (`min(w/740, (h-150)/760)`), so phones
    never crop the ring.
