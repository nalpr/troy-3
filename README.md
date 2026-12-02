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

## The game — 9 levels, each won only when the engine says so

Wordless tutorial: a neon ghost hand performs the next move (on start, after 9 s idle, and right
after a refusal). The advice toast is picked by the engine's own refusal reason; while you hold
something, final-beast `chooseSnap` lights the drop target you're near. Progress (cleared levels +
current level) is itself a World document (`progress`), saved with `export` and loaded with the
validated `prepareRestore` — a corrupt save is refused whole.

| # | Level | Place | Engine idea | Win (engine-verified) | Wrong move shown |
|---|---|---|---|---|---|
| 1 | ✕ SEAT | RING | `attach` edit | `attachment` edge de→st-fail exists | dropping De on LODiVi only blushes (touch ≠ belong) |
| 2 | 〰 BEND | RING | `movePathControl`, live path anchors, joints | a red horn moved and every seated div still on its station | violet horn → `relationship` (DeDiVi's two joints) |
| 3 | ⟳ WHOLE | RING | `attach` × 2, behavior score | 7 seats attached (no holes in the music) | a div on someone else's seat is refused by name |
| 4 | ⎙ CARRY | FORGE | simulation + motion + Rapier blocking | motion reports carrier×shelf | first carry blocked by De (`collision`) |
| 5 | ⊘ SLALOM | FORGE | collision overlap queries | delivered with two blockers moved | drop into the pillar → refused (overlap) |
| 6 | ♥ WANT | VAULT | `areaContains`, `evaluateArea` | LODiVi inside ♥ and the reading is 1.0 | ⟳ truth reads 0.4 |
| 7 | ⎙ RECORD | VAULT | `area-policy` edit, `export`, `prepareRestore` | Σ≤1 and a byte-exact restore after a change | ☠ forged document refused whole (`area`) |
| 8 | ⏱ RITUAL | VAULT | `timedTranslation` cues | all seven relics on their ritual seats | holding a div refuses its cue (`gesture`) |
| 9 | ≡ TRIAD | VAULT | `arrange` (alignment + distribution, persisted) | a persisted distribution edge over 3 relics | two in truth do nothing |

Proofs: `bun test ./src` plays every level headlessly (wins + wrong moves + progress round-trip);
`node tools/levels-proof.mjs` plays all nine in Chrome at 1440×900 and 390×844.

## Structure
- `src/engine.ts` — the one door into the vendor (catalog fails if it exports a dead name).
- `src/world/model.ts` — the three World documents, headless (tested by `bun test`).
- `src/world/{ring,forge,vault}.ts` — the places; `src/world/main.ts` — one navigation.
- `src/game/` — `levels.ts` (headless level table), `rules.ts` (seat + truth rules), `progress.ts`, `game.ts`, `coach.ts`.
- `src/kit/` — tiny: `projection.ts` (headless World → Pixi + projected grabs), `feel.ts`, `hud.ts`
  (glyph buttons + pinch→WHEEL), `rapier.ts` (checked loader), `boot.ts`.
- `src/site.ts` → `tools/build.ts` generates every page; `tools/catalog.ts` → `CATALOG.md` + `/map/`.

`bun install --frozen-lockfile && bun run verify` (typecheck, tests, catalog freshness, build, the
engine's own verify).

_Status: playable — 9 levels. See TROY2-PATTERNS.md, FRICTION.md and CATALOG.md._
