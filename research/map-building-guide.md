# How to build a large "measured" map (blockout first)

For builders. Read this, then `research/level-design.md` (the reasons), then
`src/shared/maps/foundry2.ts` (the reference map) and PLAN §5 "Stage 15" (what was learnt
building it). The owner's brief: bigger maps that play like good team-shooter maps — lanes,
tunnels, underpasses, extra floors — and **not mirrored**. "Small quadrants full of clutter"
is the thing to avoid. Principles only: never copy another game's layout, names or art.

## The contract (tests/maps.test.ts holds most of it)

- Size about 190–210 × 136–150 m (a 21–23 s straight crossing at 9 m/s). Theme `blockout`,
  name "<Map> (blockout)". Red base on −X, blue on +X, 5 spawns each, `spawnYaw` 90 / −90,
  camera bay behind the spawns (`arenaWalls` with a bay).
- **No symmetry of any kind**: the two halves are different places with the same *worth*.
- **At least three floor heights, at least two of them the map's own** (issue #94). The shared
  levels are sunk (−7 m), street (0) and upper (+7 m: `NAV_MAX_FLOOR` is 7, and a 7 m drop is
  legal); on top of whichever of them it uses, each map has at least two level floors of
  ≥ 150 m² at heights of its own — a +3.5 m mezzanine, a −3.5 m bench or apron, a +2 to +4 m
  slope top, a +10 m deck. Keep to a few heights, about one robot height (3.5 m) apart: the
  Foundry uses five (−7, −3.5, 0, +3.5, +7), and more than that stops reading; a +2 m step only
  lifts the gun over low cover. One height idea per map (it may step both down and up, as the
  Foundry's casting floor and pour stage do), built from pieces (boxes, ramps, prisms, convex
  pieces), not terrain. `tests/verticalProfile.test.ts`; `npx tsx scripts/map-fairness.ts <id>`
  prints the levels.
- **At least two ramp pitches**: 1 : 3 for connectors (short and committal: 21 m for 7 m), and at
  least one 1 : 4 to 1 : 8 slope ≥ 10 m wide used as a lane (wide and gentle: height play, not
  just a way up). Nothing steeper than 1 : 3.
- Every spawn reaches every objective and pick-up **by ramp** (no pad or lift needed); pads and
  lifts are shortcuts. ≥ 2 pads, ≥ 1 lift, 8–24 pick-ups, some slow terrain somewhere.
- `MapDef.fairness` declares ≥ 6 contested points (the ground the teams meet on) and 2–3
  entrances per base in matching order. Limits: both teams within **1 s** at every contested
  point and on every objective run; owners ≥ 8 s earlier than the enemy at each of their
  entrances; matching entrances within 1.5 s. `npx tsx scripts/map-fairness.ts <id>`.
- Covered floor needs an `InteriorDef` (rooms: `floors` ≥ 1; anything overhead — bridges,
  decks, slabs over a pit: `floors: 0`; for sunk floors set `base` and `top`).

## Numbers (robot: capsule Ø 1.8 m, widest chassis 2.3 × 2.8 m, 3.2 m tall; no jump)

| Thing | Value |
|---|---|
| Doors, passages, connectors | ≥ 8 m wide |
| Bridges and catwalks | ≥ 8 m wide; with cross screens leave ≥ 4 m to pass |
| Ceilings | ≥ 6 m clear: storey 7 m (6 m wall + 1 m slab); a covered sunk space at −7 m under a 1 m street slab. Lower ceilings make the camera move in (see below) |
| Ramps | 1 : 3 connectors (21 m for 7 m: street to deck and sunk floor to street; 10.5 m for 3.5 m), 7–10 m wide. Lane slopes 1 : 4 to 1 : 8 (21–28 m for 3.5 m), ≥ 10 m wide |
| Half storey | 3.5 m: hides a robot, and its top is floor reached by its own ramp. Keep it open above or roofed at 10 m or more: the nav grid wants 3.2 m of headroom and the camera 6 m, so a +3.5 m floor cannot sit under a +7 m deck |
| Lifts | 6 × 6 m platform, hole 0.5 m larger each side |
| Blocks sight | masses ≥ 7 m; use 9 m (`tall`) when nobody should stand on top |
| Hides a robot | 3 m walls. 2.2 m "low" cover hides the body only. 1.2 m parapets hide nothing |
| First contact (bots) | 10–14 s is good; under 8 s is rushed |
| Sight lines | ground: none over ~90 m; one or two deliberate long lanes of 90–130 m (upper level is the natural place); nothing over 150 m |

The camera (since 2026-11-13) aims through a point 3.7–4.0 m above the floor and sits 10 m behind
it on the aim line. Looking across a floor it sees over nothing of 6 m or more; 4 m blocks hide a
robot behind them at level aim. Walls and ceilings never vanish: where one is in the way, the
camera moves in and the robot grows on screen. Aiming 7° down puts the camera about 5.2 m up, so
a ceiling needs 6 m clear for the full distance (`npx tsx scripts/interior-boom.ts <map>` measures
every `interiors` space). A room shorter than 10 m behind the robot shortens it too; that is
expected.

## Rules learnt on the Foundry (each cost a fix)

1. **Lanes first.** Two or three routes with different characters, joined by a few connectors;
   one choke per route; no single spot covers all chokes. Decide the idea of each lane in a
   sentence before placing a box.
2. **Measure early, tune by moving things.** A connector or a ramp 5 m off the centre line
   gives one team about 1 s. Put shared things (mid connectors, the way up to a contested
   deck) on the centre line or give each team its own. Home-side differences are fine.
3. **No drop straight ahead of an arrival.** Within 8 m ahead of every ramp top, bridge end or
   pad landing there is floor or a wall — never a hole or an edge. Lift shafts stand out of the
   line of arrivals and open across the direction of travel.
4. **Upper floors need 3 m cover**: shielded from one or two sides, never all round, two ways
   out of every sheltered spot. Open edges are fine (dropping off is a choice); edges you
   arrive at are railed.
5. **No hazard funnels.** A hazard strip with narrow safe crossings makes mine traps. Hazard
   and slow terrain go on an optional short cut, never across a main lane.
6. **A base has three ground entrances**, never more than two visible from one spot inside,
   a baffle between the gate and the lane, screens inside the side gates. No upper entrance
   into a base; upper routes end on decks that overlook the approaches.
7. **Close long lines with masses, not clutter.** Run `scripts/map-plan.ts` and fix every
   line it lists that you did not intend. Two masses that overlap by ≥ 4 m across a lane,
   staggered along it, break it without blocking it.
8. **A pit needs a ramp out** or it is not floor (the nav grid keeps only floor reachable both
   ways). A cut beside a wall should be ≥ 14 m wide for the camera.
9. **A ramp into a pit is cut into the rim**, lying in its own notch (a pit rectangle of the
   ramp's size beside the pit), not built as a wedge standing inside the pit. A wedge inside
   the pit ends up between the camera and a robot standing on the pit floor beside it; a
   notched ramp leaves the pit's walls flat. (Seen in the Foundry's slag pit.)
10. **Every area has a name and a landmark**; the two halves are recognisably different. The
    names go into `MapDef.areas` (issue #97; `<id>.areas.ts` beside the map, sign-board words) for
    the HUD, callouts and the kill feed; `tests/mapAreas.test.ts` wants every walkable nav node in one.
11. **Height shapes first contact by breaking lines, not by climbing** (issue #94). Climbing adds
    almost no time; what holds the teams apart is a solid half storey or a bench edge between
    their arrival points, and ramps laid across the straight line rather than along it. Picture
    where the teams first see each other, then put the map's own heights there.
12. **Every raised floor has a counter**: an equal or higher spot that sees it, or a covered way
    to its foot; two ways off (a ramp and a drop of 7.5 m or less); no line onto a spawn exit;
    and the hold point at or below the floors around it, never on a peak beside one team's way
    in. Cover beside a gentle lane is robot height (3 m), since the high end sees over low cover.

## Shape (owner, 2026-11-12: "all the maps are rectangular now, I want more out-of-shape shapes")

The playable area must not read as a rectangle, and the things in it must not all be
axis-aligned boxes.

- **The outline.** The bounds stay a rectangle (the nav grid needs one), but the floor inside it
  is a shape of its own: an L, a T, a cross, an hourglass, a bowl with cut corners, lobes for
  the bases, a pinched waist, a notch where a building or a cliff pushes in. Fill what is left
  with a few big out-of-bounds masses (material `wall`, ≥ 10 m, one mass per region — a region
  the nav grid cannot reach is simply not floor). Aim for a quarter to a third of the bounding
  rectangle being out of bounds. The two base ends keep the straight end wall with the camera
  bay behind the spawns.
- **Angles and curves.** Primitives take `rotY` (degrees): use diagonal walls and masses (30°,
  45°, 60°), buildings set at an angle to the lanes, lanes that bend. Cylinders for towers,
  tanks, pillars and rounded corners. A diagonal mass breaks a sight line in two directions at
  once. Keep rotated pieces few and large: each costs the same as any other piece, and nav
  cells along a diagonal edge are jagged, so leave passages ≥ 9 m beside them.
- **Shapes that are not boxes** (issue #93). Two more kinds, built with `kit.ts`:
  - `prism(points, h, material, base)`: a convex outline of 3–12 world x/z points (either
    winding) extruded from `base` to `base + h`. A corner of the map cut off by one triangle, a
    wedged mass, a chamfered building, one facet of a curved wall. `chamfered(box, cut)` turns a
    box into an eight-sided prism with the same pos, size and turn (a rock, a heap);
    `cutPrism(box, rect)` cuts a turned out-of-bounds box at the arena wall's outer face.
  - `convexPiece(points, material)`: the convex hull of 4–24 world points; its top may slope (a
    bank, a tapering tor, a faceted rock). Robots drive up a slope of 1 : 3 or gentler.
  - A shape that is not convex (an L, a ring, a curved wall) is a union of convex pieces.
  - Both are real colliders (Rapier convex hulls): movement, shots, sight lines, lag
    compensation and the nav grid see the true shape; terrain zones (`slow`, `hazard`), plans,
    thumbnails and the look engine read their outline (`shared/maps/solids.ts`). Prisms get the
    engine's trims like boxes (cornices, caps, bands, pilasters along every side); a theme's own
    box-only dressing skips them unless the theme opts in (the quarry theme does).
  - Cost: a prism of n sides draws 8n − 4 triangles (a box 44), in the same batches; Frostworks'
    ten prisms (its corners, two turned faces, four faceted rocks) came in at −1 draw call and
    −0.7% triangles at spawn.
  - Every piece of every map is checked (`tests/solids.test.ts`); `npx tsx scripts/map-plan.ts`
    draws them by outline.
- **Still measured.** An odd shape must not buy one team anything: the fairness limits, the
  sight-line limits and rule 3 hold as before. Check the plan images; the tools draw rotated
  pieces correctly.
- **Not allowed to suffer:** the camera (no narrow wedges where two walls meet at a sharp angle
  around floor — close them off or blunt them), readability (lanes still have names and
  landmarks), performance.

## Performance (a rule from the owner, not a preference)

Good performance is a goal of the game: no map and no decoration pass lands if it makes the game
run worse than its budget. The target is an M1 Pro MacBook at native Retina resolution.

- **Measure before you report.** For the spawn view and for a mid-battle frame, record main-pass
  draw calls and triangles (`npm run check:budget -- --only=<id>` once the map has budgets; the
  "Battle frame" line of `scripts/blockout-shots.mjs` otherwise) and put the numbers in your
  report next to the Foundry's (blockout: about 70 calls / 190k triangles at spawn, 124 / 162k
  mid-battle; decorated: 154 / 330k and 208 / 308k).
- **Blockouts stay lean.** Few, large primitives: one wall with gaps instead of many segments,
  one mass instead of a stack of boxes, no rows of small pieces. A blockout map should come in
  near the Foundry blockout's numbers.
- **Decoration is batched.** Merged or instanced meshes, shared materials, no point lights, no
  per-object materials, nothing that recomputes every frame. A new map gets its own entries in
  `scripts/budget-check.mjs` and must pass them.
- **Over budget means fix it or do not land it** — not a note for later.

## Decoration (a theme for a large map)

A large map is decorated by the **large-map engine** (`src/client/render/world/dressing/large/`)
from a **theme spec**. You do not write dressing code per building: the engine reads the map,
sorts every piece into a class by rules on its shape, height, the map's floor levels and its
team tag, and the spec says what each class looks like. The Foundry (`foundry2`, theme
`ironworks`) is the first theme and the worked example: read `large/themes/ironworks.ts` first.

**The files.**
- `large/plan.ts` — the rules (pure, under test in `tests/largePlan.test.ts`): `classify` (the
  classes below), `dropEdges`, `pitWalls`, `footRuns` (where a wall meets the floor),
  `outOfBoundsFaces` (out-of-bounds masses cut at the arena wall, their faces).
- `large/spec.ts` — the shape of a spec, every field commented. **Read it.**
- `large/engine.ts` — draws the look from a spec. You should not need to change it.
- `large/registry.ts` — finds the spec by the map's `theme` string. Every file in
  `large/themes/` registers itself; there is no shared list to edit.
- `large/themes/<name>.ts` — one file per theme. **This is the file you create.**

**How to add a theme (the whole procedure).**
1. Create `src/client/render/world/dressing/large/themes/<name>.ts`. Copy `ironworks.ts`, rename
   the constant, set `id: '<name>'` (it must equal the file name, or the game stops at load with
   a message), end the file with `export default <CONST>;`. Pick a name no built-in theme uses
   (`foundry`, `drydock`, `frostworks`, `gulch`, `testyard`, `blockout`, `default`):
   for example `canyon`, `shipyard`, `quarry`, `township`.
2. In the map file change one line: `theme: 'blockout'` → `theme: '<name>'` (and drop
   "(blockout)" from `name` when the owner agrees). Nothing else in the map changes.
3. Fill the spec (below), take shots, compare, repeat. Then budgets, then report.

**What a spec contains** (`spec.ts`; only `id`, `look`, `kit`, `surfaces` are required — leave
any other part out and the engine draws nothing for it):
- `look` — sky, fog, sun, fill light, exposure, saturation (as `THEMES` in `themes.ts`). The five
  themes in `large/themes/` are there to start from (and `THEMES` still holds the old small maps'
  looks: `gulch`, `drydock`, `frostworks`).
- `kit` — colours of the shared dressing (wall lamps, pipes, brackets, far ground, banners):
  copy a `kit` from one of the five themes in `large/themes/`.
- `objects` — whose lifts and crates to use (`'frostworks'` gives frosted crates, …).
- `outOfBoundsTags` — if the map marks out-of-bounds masses with a tag other than `wall`
  (Wrenfield uses `hill`), name it here, e.g. `/^(wall|hill)$/`; otherwise those masses are
  dressed as buildings.
- `surfaces` — a surface (texture style + colour, `look(...)` helper) per class of piece:
  | Class | What the rules put in it |
  |---|---|
  | `floor.sunk` / `floor.street` | ground pieces (bottom = the map's lowest), by the level of their top |
  | `deck.sunk/street/upper`, `deck.dock` | slabs ≤ 1.5 m thick whose top is a floor level; `dock` for tags containing "dock" |
  | `mass.red/blue/neutral` | buildings taller than the top floor, thin walls > 2.6 m, and roof blocks of a team (by the tag ending `Red` / `Blue`) |
  | `perimeter`, `outOfBounds` | the arena wall (tag `wall`, ≤ 2.2 m thick); thick `wall` masses (and `outOfBoundsTags`) |
  | `screen` | ≤ 1.5 m thin, ≤ 4 m tall, standing ≥ 3 m up (3 m screens on upper floors) |
  | `cover` | ≤ 2.6 m: low walls, crates, bins |
  | `parapet` | ≤ 1.5 m thin and ≤ 1.5 m tall: parapets, kerbs and 1.2 m rails along pit rims |
  | `ramp`, `cylinder` | ramps; cylinders the landmark does not claim (towers, tanks, pillars, hoodoos) |
  | `plinth`, `block`, `spawnDock` | blocks from a pit floor up to a level; blocks between levels; the spawn docks |
- `trims` — cornices, plinths, pilasters / ribs, roof clutter (masses); caps and straps (walls,
  the arena wall, out-of-bounds masses); roof skin and bands (team roof blocks); beams under
  upper decks; courses on blocks; screen caps; cylinder rings. Each is optional; a team finish
  has `red`, `blue`, `neutral`.
- `edges` (band on deck/roof edges and shallow drops, kerb angle on deep pit rims, painted line),
  `pitWalls` (facing, joints, pipes round sunk floors; leave `allLevels` off — the Foundry keeps it
  on only because its shipped look faces building walls above roofs too), `ramps` (stringers, treads, chevrons), `perimeter` (wall
  furniture with your signs, pilasters, the foot line), `outOfBounds` (pilasters, foot line and
  lamps on the faces toward the arena, so they read as the perimeter), `bases`, `farGround`,
  `liquids`, `markings` (lift frames, pad rings), `lamps` (glow strips under covered floors),
  `boards` (name boards: one style, a table of `{ sign, at, face, y }` for your map),
  `floor` (`detail`: `'industrial' | 'frost' | 'dry'`, wear decals), `particles` (smoke colour,
  floating motes).
- `backdrop(x)` — what stands beyond the walls. Reuse a builder from `dressing/backdrops.ts`
  (`foundryBackdrop`, `frostBackdrop`, `defaultBackdrop`; the canyon, orbital and town themes
  draw their own) or write your own in your theme file with `x.c.far` (no shadows) and unlit materials.
- `landmark(x)` and `claims(p, cls)` — your map's special pieces (the Foundry's crucible and
  furnace mouths are in `ironworks.ts`). `claims` tells the engine to leave those pieces to you.
  Use `x.batch(p)` for dressing on a piece (it opens with a room's cutaway), `x.mat(finish)` for
  materials, `x.fx.smoke/steam/embers` for particles.

**What must stay true.**
- **No gameplay change.** Do not touch the map's pieces, spawns, pads, lifts, pick-ups,
  `interiors` or `fairness`; the only map edit is the `theme` string (and the name). Dressing
  never collides. If a look needs a piece moved, stop and ask.
- **Readability.** Level by floor surface (sunk, street and upper floors clearly different),
  team by building surface (red's and blue's buildings tell apart at a glance, neutral ones
  neither), cover by shape (3 m screens, low cover and 1.2 m parapets look different from each
  other), drop edges marked, ramps chevroned, lifts and pads marked, hazards (slag, coolant,
  slush, water) unmistakable.
- **Cutaway.** Dressing on a room's pieces goes in `x.batch(p)` (never `c.near` directly);
  decals and sign boards have no cutaway variant, so never put them on a room's walls or
  ceilings. Check every room and tunnel with the battle camera.
- **Budgets.** No point lights; every finish from the spec (shared, cached materials); merged
  geometry only; nothing per frame except particles. The decorated Foundry at spawn on Medium:
  **main pass 152 draw calls / 334k triangles, shadow 16 / 91k** (budgets 180 / 400k, 30 / 200k;
  of that the dressing is 71 calls / 143k triangles).
  Your map must stay at or under the Foundry's numbers. In `scripts/budget-check.mjs` replace
  your map's own line `...blockoutRework('<id>'),` with
  `...decoratedLargeMap('<id>', { calls, tris, shadowCalls, shadowTris })` (your measured spawn
  numbers plus about 10%), and run `node scripts/budget-check.mjs --only=<id>`; it must say
  "all budgets met".

**Shots and comparing.** Check `curl -s http://localhost:8080/healthz` on its own first and do
not start a browser while `clients` > 0. Before your first change, take the blockout set
(`node scripts/blockout-shots.mjs --map=<id> --size=1280x720 --quality=medium`, into
`shots/blockout/<id>/1280x720/`) and copy it aside; after each round take the set again and
look at each pair side by side: both overviews (nothing floating, doubled or sticking out past
the arena wall; every class has its surface), every landmark view, every `inside` shot (the
cutaway opens; dressing goes with it; the robot and the enemy are in view and readable).

**What to report.** The theme file; what each class looks like and why (the readability rules
above); the shots (paths) with what you checked in each; the budget numbers before (blockout)
and after, next to the Foundry's; `npm run typecheck` and `npm test`; and anything the rules
got wrong on your map (say what the piece is and where) rather than working round it in the
map.

## Terrain: ground that is not flat (issues #89, #92)

A map may have natural ground under its pieces: `MapDef.terrain`, a grid of heights on 2 m cells
(one Rapier collider; nav treats it as floor up to 30°, at any height). Shape it in code with the
feature kit, `src/shared/maps/terrainKit.ts`; `src/shared/maps/terrainlab.ts` is the worked example.

```ts
terrain: defineTerrain({
  bounds,                       // the map's bounds; the grid reaches 2 m past them, under the walls
  features: [                   // applied in this order to ground at `base` (0)
    noise({ seed: 7, amplitude: 0.3, scale: 14, octaves: 2 }),
    wash({ path: [[-90, -10], [0, 4], [90, -6]], bed: [-2, -3], width: 12, grade: 0.4 }),
    plateau({ shape: [[-60, 30], [-30, 40], [-25, 62], [-58, 66]], height: 7, grade: 0.364 }),
    bench({ shape: { min: [40, -20], max: [60, 0] }, y: 0.5, grade: 0.3 }),
  ],
  hash: '00000000',             // the pin: run tests/terrain.test.ts, copy the hash it reports (see below)
}),
```

**The features.** Slopes are always grades (rise per metre): 0.364 = 20°, 0.577 = 30°,
0.625 = 32°, 0.7 = 35°, 0.85 = 40°.
| Feature | What it makes | Meets the ground by |
|---|---|---|
| `plateau({ shape, height, grade })` | a flat top over a rectangle or any polygon, sides by distance out of it | raise |
| `hill({ at, height, grade, top })` | a round hill, flat out to radius `top`, smooth side | raise |
| `ridge({ path, height, grade, top })` | a crest `top` m wide along a polyline, round ends, smooth sides | raise |
| `bank({ line, top, grade, toward })` | a level at `top` behind a crest line (its end legs run on), falling toward `toward` | raise |
| `wash({ path, bed, width, grade })` | a channel or river bed: flat bed (or sloping `[start, end]`), sides at the grade | carve |
| `hollow({ at, bed, grade, radius })` | a bowl | carve |
| `bench({ shape, y, grade })` | a pad levelled at `y`; round it the ground is pulled toward `y` at the grade (cut and fill) | level |
| `flatten({ shape, y })` | the same with a hard edge (a step): only where nobody crosses the edge | level |
| `noise({ seed, amplitude, scale, octaves })` | seeded bumps within ±amplitude; steepest about 3, 4, 5 × amplitude / scale for 1, 2, 3 octaves (1.4 × that diagonally) | add |
| `intersect(a, b, …)` | where raises all stand, the lowest (a shelf with a different grade on each side, from two banks) | raise |
| `custom(mode, field)` | a field of your own (a raise may return −Infinity for "no effect") | as given |

**Order matters.** A raise is a top whose sides fall at their grade until they meet the ground; a
carve is a bed whose sides rise until they meet the ground; neither touches ground beyond that. A
later carve cuts into an earlier raise (a wash through a hill: what you want for a river cut); a
later raise stands in an earlier carve. A bowl's side runs on far: a 3 m hollow at grade 0.286 still
cuts at 9 m forty metres away, so put hollows and washes **before** the raises they must not cut.
Noise goes first (later features override it where they stand above it), benches last (pads under
buildings, lifts, flag stands, spawns). `edge: 'linear'` (plateau, bank: the default) gives the
exact grade all the way down, which nav and drive times read; `edge: 'smooth'` (hill, ridge) eases
in and out, its steepest point at the grade given, and stops at `base`: set `base` to the height of
the ground round it, or lower ground leaves a step at its foot. Level ground with the kit's `bench`
or `flatten` (any outline, in order with the rest); `TerrainDef.flatten` (#89's core: rectangles,
applied after all the features) is for heights typed or loaded by hand.

**Slope limits.** Nav: terrain is floor up to 30° (grade 0.577). The controller climbs to 35° and
slides from 40°: 30–35° is climbable but bots keep off it; over 40° robots slide off. Keep grades
for lanes ≤ 20° (uphill is cos² slower: 12% at 20°), banks that should stop bots at 31–34°, cliffs
at ≥ 41° (40.4° is too close to the slide limit to be reliable). A bench's skirt keeps every vertex
within grade × distance of the pad, but where it meets noise a triangle can be a little steeper.

**Determinism.** Every side (page, server, room workers) bakes the heights from the map's code,
so they must be the same bytes everywhere: in a feature or a `custom` field use only + − × ÷ and
`Math.sqrt` / `floor` / `abs` / `min` / `max` (never `sin`, `pow`, `hypot`, `exp`, `**`). The
`hash` field pins `terrainHash` of the baked heights next to the ground it pins:
`tests/terrain.test.ts` bakes every map with terrain in the test thread and in a worker thread and
holds both to it. Change the ground, run the test, and copy the new hash into the map in the same
commit (the diff then says the ground changed). A map without terrain is untouched by all of this.

**Points on terrain.** Write spawns, bases, pick-ups, pads, lifts, props and fairness points at
`y = 0`: registration snaps them onto the ground (`snapToTerrain`), except points standing on a
built top. Pieces standing on terrain go down below the ground under them (walls from the lowest
ground − 2 m; cover sunk 1 m) so no gap shows on a slope; or stand them on a `bench`. Slow and
hazard zones over terrain are decals with `drape: true` (they follow the ground).

**Tools.**
- `npx tsx scripts/map-plan.ts <id>`: the ground plan tints terrain by height, draws contours
  (1 m, every 5 m bold and labelled; 2 m / 10 m over 30 m of relief), hatches 30–35° slopes and
  cliffs > 35°, and shows ground reached only up a cliff. Levels count from the ground under each
  point, and sight lines run between turret heights over the ground at both ends.
- `npm run bake:terrain [-- <id>] [--check]`: per map, the grid, the height range, the share of
  floor / climbable / cliff, the hash against the pin, the bake time, and `shots/terrain/<id>.bin`
  (`terrainBin.ts`, lossless float32; the game never reads it: it is for tools).
- Bake time: Terrain Lab (120 × 80 m, 10 features) about 3 ms; a 220 × 150 m map with 22
  features about 13 ms warm, 36 ms on a cold first run. It happens once per map per process (the
  page, the server, each room worker), when the map is registered.

## Tools

- `src/shared/maps/kit.ts`: `arenaWalls`, `sunkenGround(W, D, pits)`, `wallX` / `wallZ` with
  door and window gaps, `slab` with a hole, `span`, `ramp`, `pillar`, `decal`.
- `src/shared/maps/terrainKit.ts`: natural ground (see "Terrain" above).
- `npx tsx scripts/map-plan.ts <id>` → `shots/<id>/layout.png`, `layout-upper.png`,
  `layout-lower.png`, plus the fairness tables and every sight line ≥ 60 m on the console.
- `npx tsx scripts/map-fairness.ts <id>`.
- `npx tsx scripts/map-areas.ts <id>` (the named areas over the nav grid: floor no area claims,
  nodes per area, a picture per nav layer) and `npx vitest run tests/mapAreas.test.ts -t <id>`.
- `npx vitest run tests/maps.test.ts -t <id>` (reachability, pads, no pits, camera room at
  spawns, the measured-map limits).
- `npx tsx scripts/headless-match.ts --maps=<id> --quiet 1 2 3 4 5 6 7 8` (bot matches:
  length, timeouts, first contact, stuck robots).
- `node scripts/blockout-shots.mjs --map=<id> --size=1280x720 --quality=medium` (add camera
  tables for the map in that script). This machine also runs the live game server: check
  `curl -s http://localhost:8080/healthz` first and do not start a browser while `clients` > 0.
- Test maps built by hand need unique ids: nav grids are cached by map id.

## Order of work

1. Write the idea: lanes, levels, landmarks, where the teams meet — as the file's header comment.
2. Add the map to the test lists (`COMBAT`, `XL`, `MEASURED`, the registry test) and watch it fail.
3. Ground, bases, lanes; register it; draw the plan; look at it.
4. Fairness points; tune until every limit holds.
5. Sight lines; arrivals (rule 3); upper cover (rule 4).
6. Bot matches; in-game shots (overview, each landmark, each covered or sunk place with the
   battle camera); fix what you see.
7. Report with the plan images, the fairness table, the sight-line list and the bot table.

## Second look pass: shape (2026-11-13)

A first pass gives every class a surface; a map still reads as textured boxes until its theme
adds shape in `landmark(x)`: roofs that fit the place, uneven out-of-bounds tops, rooms that say
what they are, frames at openings, one landmark seen from most of the map. Rules that came with it:

- **Dressing never lies about collision.** Up to 4 m over any floor a robot can stand on it stays
  within 0.3 m of the collision box it sits on; nothing solid-looking stands on a walkable floor
  or hangs lower than 3.6 m over one (inside rooms keep ceiling fittings above about 5.4 m: the
  camera rides at 4.5–5.3 m there); no opening, window gap, drop edge or ramp is hidden.
- **Rooms are seen from inside.** The camera no longer opens rooms (6a5ba53), so the "Cutaway"
  note above only means: keep using `x.batch(p)`; judge by the `inside` shots.
- **Wall furniture belongs where floor meets wall.** Dressing faces hidden behind other pieces
  cost the Drydock 60k triangles; place lamps, pipes and pilasters only on faces a robot can see.
- **Signs share one texture.** One atlas for all name boards is one draw call (Gulch: 11 → 1).
- **The hold point's floor** is neutral and mid-dark so red, blue and warm white all read.
- **Ceiling for a decorated map** (spawn, Medium): main pass 170 draw calls / 360k triangles,
  shadow 24 / 150k.
- **A roof meant to be driven on** is drawn as one or two plain planes at 1 : 3 or shallower,
  eaves and ridge on round coordinates, nothing standing on it, so `ramp` pieces can copy it.
