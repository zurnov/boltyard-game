# Level design research for the map reworks (2026-11-12)

Purpose: principles for reworking Foundry, Drydock, Frostworks and Gulch into bigger maps that
play like good team-shooter maps (Counter-Strike, Team Fortress) rather than mirrored quadrants.
Principles only: no layout, name or art is taken from any existing map.

Status: the Foundry blockout is built (`src/shared/maps/foundry2.ts`, PLAN §5 "Stage 15") and
waits for the owner's play test. Sections 1–3 are the research; section 4 is the first concept
sketch, kept for the record; section 6 says how the built map differs from it.

## 1. What the sources agree on

Sources read: World of Level Design (CS layout and choke-point articles), The Level Design Book
(typology, flow, metrics, map balance), Game Developer "Deathmatch Map Design: The Architecture
of Flow", a Dignitas article on what makes a CS map favour defenders, a Halo forging article on
symmetry types. Not readable today (blocked or moved): Valve's TF2 design-theory wiki, the
tf2maps pattern thread, Epic's Gears of War map-theory page, PC Gamer on Halo 3's High Ground.
So the attack/defend section below rests on fewer sources than the rest.

1. **Two or three main routes, joined by a few connectors.** More routes than that and players
   cannot predict where the enemy is, so fights turn random. Connectors never sit inside a
   choke point.
2. **One choke point per route, three or four on the map.** No single position may cover all
   of them. A choke is where most of the playing time is spent, so that is where the design
   effort goes.
3. **Timing decides everything.** Walk each team from spawn to each choke and adjust the
   geometry until both arrive at nearly the same time, the side defending that ground a few
   seconds early. Attackers must never pass a choke before defenders can be there.
4. **A position worth holding has two or three entrances**, at most two visible from one
   spot. One entrance makes it a fortress, four make it indefensible.
5. **What tilts a map toward one side:** rotation time between objectives, how many angles a
   player entering an area must check, and how many entrances it has.
6. **Sightlines are chosen, not left over.** Mix a few long lanes with close areas, and mark
   which is which. Err toward too little cover: too much hides the fight. Avoid repeated
   waist-high boxes; let cover be part of the building.
7. **Height is a distance tool, used sparingly.** High ground wins sightline contests, so every
   high spot needs a weakness: a second way up, a flank below it, or exposure from another
   high spot.
8. **Every strong point has a counter strong point**, so fights move instead of settling.
9. **Symmetry is the cheap way to be fair.** Asymmetric maps are fair only through measurement
   and play-testing, or through rules (teams swap sides). Perceived fairness matters more than
   exact numbers.
10. **Size standards are set in seconds, not metres**: corner to corner, objective to
    objective, time to first contact. A good route never needs a U-turn to find.

## 2. What that means in BOLTYARD's numbers

| Fact (from the code) | Design consequence |
|---|---|
| Speeds 6.0–11.5 m/s, sprint +35%. Reference build: 9 m/s | 1 s ≈ 9 m. All timings below use 9 m/s |
| One round, one life, about 5 minutes | Like a CS round: information, timing and rotations matter more than raw aim. Routes must stay learnable |
| Most guns reach 45–90 m; Thumper 120, Longshot 150; close guns 12–30 | Close areas 10–25 m, normal lanes 40–70 m, one or two long lanes of 90–130 m, nothing over 150 m |
| Camera pivot (P0) 3.7–4.0 m above the floor, 10 m behind (until the camera change of 2026-11-13: 5.5 m, 12 m) | Looking across a floor (aim −10° … level) the camera sees over nothing of 6 m or more; 4 m blocks hide a robot behind them at level aim, the camera rises over them when aiming down. Round corners as before. Low cover (2.2 m) protects the body only. Holding a corner is strong, so every hold needs a second approach |
| No jump; step 0.45 m; drops up to 7.5 m, one way, no damage | Upper floors at +7 m are one-way exits everywhere along their edge. Ways up are ramps, lifts and pads, and those are the real choke points of the upper level |
| Nav: three floors per column, floors up to 7 m, nothing forbids floors below 0; projectiles end at y < −10 | Three levels are possible now: −7 m (cuts and underpasses; −6 m until the camera change of 2026-11-13), 0 m, +7 m. A sunken route needs the ground slab split around the hole (new kit helper) |
| Ceilings need 6 m clear (5 m until 2026-11-13: the closer camera moves in under lower ones); covered spaces need an `InteriorDef` | Underpass: floor −7, slab underside −1. Halls: 6 m storey |
| Objectives sit in the two bases in all three modes | Every current mode is base to base. Battery Run needs four crossings to win, so crossing time drives match length |
| Highmark (216 m between bases): contact 10–12 s, objective modes time out in 2 of 8 bot matches | 224 m is the upper limit for base-to-base maps. Measure before committing to it |

Targets for a reworked base-to-base map:

- First contact 12–18 s (Foundry today: 3.4 s; Highmark: 10–12 s).
- Base to base 23–32 s depending on the route; the shortest route is the most exposed.
- Home team reaches its own choke 8–10 s before the enemy can; both teams reach each contested
  mid position within 1 s of each other.
- Each base: three ground entrances and one upper one, never more than two visible from one
  spot inside.

## 3. Three ways to be fair without a mirror

| Model | How it is fair | Cost | Fits |
|---|---|---|---|
| **A. Unique halves, measured** | Every area differs. Tests hold the numbers equal: route times per lane, time to each contested position, entrances and high spots per base, and a bot win rate near 50% with sides swapped | Design and tuning time. No new game code beyond the measuring tools | All three current modes. First rework (Foundry) |
| **B. Attack / defend** | One team attacks two sites, the other defends, teams swap at half-time. The map may be fully one-sided | A new mode: rules, two rounds with a swap, HUD, bots. Then the map | A later rework, for example Gulch (the bridge and the riverbed already suggest an assault) |
| **C. Both** | A unique-halves map whose two strongest mid areas can serve as sites later | Slightly constrains the layout of A | Foundry, if B is wanted soon |

Rotational (180°) symmetry was considered and dropped: the owner reads it as mirrored.

## 4. Foundry rework, concept A (sketch: `foundry-rework-concept.png`)

224 × 160 m, levels −6 / 0 / +7 m, theme `blockout`. Each lane changes character along its
length, and the two halves are different buildings.

- **North lane, indoor then open.** Red's side is the Casting Hall: a 36 × 30 m interior with
  catwalks at +7 m on three sides and a lift. A crane rail at +7 m runs from the hall to the
  gantry. Blue's side is an alley between a solid shop and the Pattern shop, whose roof deck
  bridges to the same gantry. The contested ground is the crane bay under the gantry.
- **Mid, short and exposed.** Courtyard, then a gatehouse with a ground passage (Ladle house on
  red's side, Furnace arch on blue's), then the Pour yard. A molten channel splits the yard,
  with two bridges. The crucible tower and an ingot stack are the only sightline breakers.
- **South lane, low.** Red's side is an open cut at −6 m with a rim street above it. It runs
  into the Slag pit (−6 m, a mound in the middle, ramps out both ways). Blue's side is a
  covered underpass at −6 m under a loading dock, with a loading gantry at +7 m above the
  street.
- **Connectors.** A home connector on each side of each base, and the gantry, which joins the
  north lane to mid at +7 m.

Rough route lengths from the sketch, at 9 m/s: mid 206 m (23 s), north 276 m (31 s), south
289 m (32 s).

Known risks of the concept:
- Size. Highmark's objective modes already run long at this width. The blockout should be
  measured with bot matches early; shrinking to about 190 × 140 m is the fallback.
- The camera in the open cut: a robot at −6 m beside a 6 m wall. The cut is 14 m wide to keep
  the 12 m boom free in most directions; this needs a look in the blockout shots.
- Bots have never used a floor below 0 m. Nav should handle it; it is unproven.

## 5. Proposed test seams (to be confirmed by the owner before any test is written)

1. **Map kit** (`src/shared/maps/kit.ts`): the wall, slab and gap builders move out of
   `highmark.ts` unchanged, plus one new builder for a ground slab with sunken areas. Tested
   through the nav grid of a tiny map: floor at −6 m inside the hole, at 0 m around it, no
   column without floor.
2. **Fairness measures** (new, `src/sim/nav/measure.ts`, pure functions over the nav grid):
   travel time between two points for a given speed, and a parity report for a map (per lane,
   per contested position). Tested on small hand-made maps with known answers. Used by the map
   tests and by `scripts/map-plan.ts`.
3. **Map contract** (`tests/maps.test.ts`): a new class of map, "measured", which replaces the
   mirror test with parity limits (route times within 1 s, contested positions within 1 s,
   equal entrance counts) and keeps every existing check (reachability by ramp, no pits,
   camera room at spawns, pad arcs).

The map itself is data. It is written to make the contract pass and then judged by plan images,
blockout shots, bot matches and the owner's play test.

## 6. What was built (2026-11-12) and how it differs from concept A

The owner chose 200 × 144 m (a 22 s crossing) over 224 × 160 m. Plans drawn from the map data:
`npx tsx scripts/map-plan.ts foundry2` → `shots/foundry2/layout.png`, `layout-upper.png`,
`layout-lower.png`. Numbers: PLAN §5 "Stage 15".

Changes made while measuring, and why:

- **The mid connectors moved to the centre line.** In the sketch the north connector sat on
  red's side and the south one on blue's. Measured, each gave its near team a 2–3 s head start.
  Both now open at x = 0 and the crucible stands between them, so there is no line through both.
- **The gatehouse passages are almost opposite each other** (2 m off the axis each way) for the
  same reason; the crucible also closes the passage-to-passage line.
- **Twin ramps up to the gantry**, one each side, instead of one on blue's side (1.9 s in blue's
  favour). The ground between them, under the gantry, became the north lane's choke.
- **The slag pit, its island and the island bridge shifted west** by 5–9 m until both teams
  reach them together; the pit ramps turned to run north so the bridge does not cover them.
- **The cut is 20 m wide and reaches the south wall**; a pump house bridges it. Without it a
  199 m ground-level line ran over the cut, the pit and the dock.
- **Screens inside the base side gates** close a 136 m line from back lot to back lot through
  the yard.
- **No loading gantry in the south.** The lanes keep one idea each: north high, mid flat and
  short, south low.
- **No upper entrance into the bases.** Three ground gates are already the upper limit for a
  position that must be defensible; the upper routes end on decks that overlook the approaches.

What the measurements cannot tell, and the play test should: whether the open cut (seen from
both rims) is a fair trade against blue's covered underpass; whether 8–10 s to first contact
feels rushed; whether the gatehouse roofs dominate the yard.
