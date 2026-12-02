# TROY·3

**Fewer, deeper, stable.** One World, three places, built only on the real
[final-beast](https://github.com/nalpr/final-beast) at `9023e16` (vendored unmodified in
`vendor/final-beast`, checked by `vendor/final-beast.sha256`). Live: https://nalpr.github.io/troy-3/ ·
engine map: https://nalpr.github.io/troy-3/map/

The world is **Divis**, Nima's collective of divs (دیو): geometric, a bit scary, one colour each.
*Different instincts. Same direction.*

| Place | How you get there | What the engine does there |
| --- | --- | --- |
| **RING** (home) | — | The operating loop LOOK→WANT→ORGANIZE→PREPARE→PRINT→FAIL→GIVE→REPEAT is one closed **path** with **live anchors**. Seated divs are **joined** to their stations: drag a horn (path control) and the loop reshapes with everyone on it; grab any div and the whole family moves. **DeDiVi** is one rigid body joined at two distance anchors on the first arc: drag that violet horn and the solver refuses (`relationship`). **De** starts loose; touching is not belonging — only dropping it on the empty ✕ seat runs `attach`. A **behavior score** walks a spark round the loop and each div sings on its beat. |
| **FORGE** | zoom into DiViS's print slot | ODiVi carries a print to oDivi's shelf: **simulation** (fixed step, engine time) running **motion** through the constraint solver, **blocked by collision** (pinned Rapier through the documented adapter). The first carry stops at De and names the pair. Carry De away; a drop that would overlap is refused. Ticks only while entered. |
| **VAULT** | zoom into TiDivi's eye | **Areas** colour every div (appearance only); tap the altar to flip `strongest ⇄ capped-sum`. ⎙ **save** / ⟲ **restore** the World document (validated before replacing); ☠ DeDiVi's forged document is refused whole. ⏱ a **ritual score** whose cues are headless **timed commands**; a cue that lands while you hold a div is refused (`gesture`). A second read-only **Lens** (bottom-left) survives Return exactly. |

Laws: family, joint and line · touching isn't belonging · a tap never navigates (it sings) · zoom is
navigation and ↩ Returns to the exact view · refusals are feelings that name the engine reason.

## Structure
- `src/engine.ts` — the one door into the vendor (catalog fails if it exports a dead name).
- `src/world/model.ts` — the three World documents, headless (tested by `bun test`).
- `src/world/{ring,forge,vault}.ts` — the places; `src/world/main.ts` — one navigation.
- `src/kit/` — tiny: `projection.ts` (headless World → Pixi + projected grabs), `feel.ts`, `hud.ts`
  (glyph buttons + pinch→WHEEL), `rapier.ts` (checked loader), `boot.ts`.
- `src/site.ts` → `tools/build.ts` generates every page; `tools/catalog.ts` → `CATALOG.md` + `/map/`.

`bun install --frozen-lockfile && bun run verify` (typecheck, tests, catalog freshness, build, the
engine's own verify).

_Status: first published increment — see FRICTION.md and CATALOG.md._
