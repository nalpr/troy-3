# FRICTION — engine gaps met by Troy 3

1. **No pinch.** The World zooms/enters on WHEEL only. `kit/hud.ts` turns two touches into `CANCEL` + `WHEEL` events.
2. **No detach.** Once De is attached it belongs for good (no edge removal in `ConstructionEdit`).
3. **Entrance zoom is absolute.** A destination zoom that fits a phone is wrong on desktop; Troy 3 scales the document's nominal zoom by the viewport at admission.
4. **Collision is not persisted.** Colliders live beside the document (`forgeColliders`), not in it; and Rapier must be fetched at runtime (3.4 MB) because it is deliberately not vendored.
5. **Projected grabs can't overlap-check natively.** `Projection.grab` adds a `check` hook that asks the same collision queries before admitting a drop.
