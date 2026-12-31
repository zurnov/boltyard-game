# Map redesign — handoff (2026-11-12)

For the session that builds the map redesign. Read this first, then `research/map-design.md`
(level-design research with sources), then the Status table of `PLAN.md`.

## What the owner asked for (his words, lightly tidied)
- Rework the existing maps: make them **bigger** and more like **Counter-Strike** maps —
  **tunnels, underpasses, new floors**, more dynamic. Right now they are like **mirrored
  maps**: small quadrants with a lot of stuff in them.
- Start with a **prototype** (blockout), the way Highmark was built.
- "Be really invested in good map design. Research it." The mechanics are good; small busy
  maps make the game worse.
- "Design" means **level design now** (layout, routes, heights, sight lines, timings).
  **Visual design comes later.**

## Standing rules that apply
- Principles only: never copy an existing map's layout, names or art.
- Building uses the `tdd` skill; seams (public interfaces under test) are confirmed with the
  owner before any test is written.
- The main checkout is shared with other sessions: no branch switches there, stage files by
  explicit path, never `git add -A`.

## What the code allows (checked in the code on 2026-11-12)
- Maps: `src/shared/maps/*.ts`. Foundry, Drydock, Frostworks and Gulch are 80 × 60 m and
  mirrored across x = 0; Wrenfield 128 × 88; Highmark 240 × 168 (theme `blockout`, built from
  small builders with an origin: `hall()`, `wallX` / `wallZ` with door and window gaps,
  `slab()` with a hole, `withMirrorZ`). Registry and `BATTLE_MAP_IDS`:
  `src/shared/maps/index.ts`. Plan images: `npx tsx scripts/map-plan.ts <id>` (draws the
  long clear sight lines with lengths). Shots: `scripts/blockout-shots.mjs`.
- Nav (`src/sim/nav/grid.ts`) is a layered 2.5D grid: at most **3 floors per column**
  (`NAV_MAX_LAYERS`; a roof above 7 m also takes a slot), floors **≤ 7 m** (`NAV_MAX_FLOOR`),
  step 0.45 m, one-way drops ≤ 7.5 m (no damage), lower floors need headroom
  (`NAV_MIN_HEADROOM`). Tunnels under decks already work (Highmark).
- **Below ground is possible**: nav has no lower limit; projectiles are removed below
  y = −10 and robots die below y = −20. So a sunken underpass / cutting down to about −6 m
  works, but `arenaShell()` lays one ground slab (top at 0): a sunken route needs the ground
  split into tiles around holes (a new kit helper). Check the contact-shadow skirts and the
  camera in a cutting once it exists.
- Covered spaces need an `InteriorDef` (`base`, `top`; `floors: 0` for overhead decks) so
  the camera cutaway works.
- `tests/maps.test.ts`: size limits per class (`COMBAT` / `LARGE` / `XL` lists), **mirror
  symmetry for every combat map** (a non-mirrored map needs this replaced, e.g. a 180°
  rotational-symmetry check or a travel-time-parity check), every spawn reaches every
  objective by ramp alone, no pits, camera room at spawns.
- Modes: TDM, Battery Run, Bomb Squad. All objectives sit in the two bases, so every map is
  a **base-to-base** map.
- Robots: capsule Ø 1.8 m, widest chassis ~2.3 × 2.8 m, top 3.2 m; no jumping; jump pads and
  lifts exist.

## Proposed direction (not yet agreed with the owner)
- Start with **Foundry**, about 220 × 160 m.
- **180° rotational symmetry** instead of a mirror: fair for symmetric modes, but each lane
  changes along its length, so it does not read as a mirror.
- **Three lanes plus connectors** and a contested mid; one chokepoint per lane; no single
  spot that covers every chokepoint.
- **Three heights**: −6 m underpass / cutting, 0 m street, +7 m upper floors and catwalks.
  Every high spot has a flank and a ground approach; drop-downs as one-way shortcuts.
- Few, deliberate sight-line breakers instead of clutter; mix of short (≈15 m), medium
  (≈60 m) and a few long (80–120 m) lines.
- Measure **travel-time parity** (each team's time to mid and to each lane's chokepoint,
  from the nav grid) and run bot sims per side (`npm run sim -- --maps=<id>`).

## Corrections to `research/map-design.md`
- Its BOLTYARD-scale numbers (section on scale) are the research agent's own estimates, not
  from sources. Use the numbers proven on Highmark instead: hallways and bridges ≥ 8 m clear,
  tunnels ~12 m, doors 6–10 m, ceilings 5 m clear, storey 7 m, ramps 10 m wide at 1 : 3.
  Its ramp figure (~1.43 m run per 1 m rise) is the steepest slope robots can climb, not a
  comfortable one; 6–8 m lanes are too tight for two robots to pass and strafe.
- Not read by the agent: Valve's level-design wiki pages (blocked to automated fetching)
  and the GDC talk "Community Level Design for Competitive" (found, not watched). No source
  gave hard CS numbers for lane widths or time to first contact.
