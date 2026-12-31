# Drydock side balance: what the side-swapped matches show (issue #88)

Written 2026-11-15 by a builder for the planner. It reports findings only: no map or bot behaviour was changed. The tables come from `npm run eval:maps` (`research/map-balance.md`, seeds 1–32). The confirmation runs used fresh seeds 1001–1100, run as `npm run eval:maps -- --maps=drydock2 --modes=bombs,hold,tdm --first=1001 --seeds=100`. The closer looks used throw-away scripts on the same sim (see "How it was measured").

## The old claim

The roofs record in PLAN (Stage 15) says Drydock "leans to blue (TDM 1 : 7 on eight seeds)". Those runs dealt different rosters to each side and never swapped them.

With the rosters swapped, TDM does not lean 1 : 7:

| Run | Pairs | Red : blue : draw | Red share of pairs (95% t) | p |
|---|--:|---|---|--:|
| seeds 1–32 | 32 | 31 : 33 : 0 | 48% (40–57%) | 0.71 |
| seeds 1001–1100 (confirmation) | 100 | 85 : 110 : 5 | 44% (38–50%) | 0.045 |

The 1 : 7 came mostly from the rosters and the small sample. The larger run still shows a small blue edge in TDM, about 44 : 56, that 132 pairs do not fully settle (see "TDM" below).

## Per mode

| Mode | Seeds 1–32 (red share of pairs) | Seeds 1001–1100 (red share of pairs) | Reading |
|---|---|---|---|
| tdm | 48% (40–57%) | 44% (38–50%), p 0.045 | small blue edge, likely |
| batteries | 48% (38–59%) | not re-run | no lean seen |
| bombs | 68% (58–77%), adjusted p 0.011 | 55% (48–61%), p 0.145 | **not confirmed**: the first run drew high. At most a small red edge. |
| hold | 38% (27–48%), unadjusted | 44% (39–49%), p 0.023 | **blue lean confirmed** |
| all modes | 51% (46–55%) | 47% (44–51%) | no overall lean |

## King of the Yard: blue reaches the point first, by about 12 s

- **Objective timings (200 matches per side, fresh seeds).** The median first "Point taken" is **red 25 s, blue 13 s**. The drive time measured on the nav grid is red 12.0 s, blue 11.7 s.
- **First contact (200 matches).** In 72% of matches it is at the berth centre and in 19% at the crane cab. The median position along red's base → blue's base is 0.43, and 89% of first fights are on red's half (median x −12.8, z 19.9, on the Hull road west of the point). Blue holds the point and meets red as red comes in.
- **Where red loses the time (16 matches, seeds 1–8 swapped and not).**
  - Red's front robot stops about 66 m from the point from 4 s to 7 s after the whistle. Blue's closes steadily.
  - A per-second trace of seed 1 shows all five red robots standing at x −66…−69, z 21…23 from 4 s to 8 s, while the Customs house lift comes down. They move on when it reaches the floor.
- **Cause.**
  - The Customs house lift (`elevators[0]`, platform 6 × 6 m at (−69, 0, 27), rises 7 m, 3 s travel, 3 s dwell) stands right inside the house's **east door** (x −65, z 23–31).
  - Whenever the platform is off its low stop, the sim blocks its shaft for robots (`src/sim/nav/dynamic.ts`, `blockedCells`). That is about 9 s of every 12 s, and it closes almost the whole door.
  - Red's fastest way from its spawns to the berth passes this door (route waypoints (−69, 0, 23) → (−59, 0, 26)). So red's bots wait for the lift, or turn round it.
  - Blue's matching building, the Pump room, has no lift.
- **Why the fairness test misses it.** `src/sim/nav/measure.ts` drives a static grid where the lift is always down. It reports the hold point as red 12.0 s, blue 11.7 s, while bots in the real match are about 12 s apart.

## TDM: the first fight is in the keel tunnel, on red's side

- **Where (200 matches, fresh seeds).**
  - 95% of first fights are at the midship chamber, and 100% of them in the trench.
  - The median position is x −2.5, z −5.7, just on red's side of the Keel block and south of it. 69% are on red's half.
- **Who hits first, and how it ends.** Red hits first in 55% of matches but wins 44%:
  - when red hit first, red won 49 of 111;
  - when blue hit first, blue won 51 of 89.
- **Not proven.** Red's half of the keel tunnel runs straight from its ramp to the chamber, while blue's half doglegs (the map's own header says so). Red comes in down a long open line; blue comes in round a corner and is hidden until close. Sight-line and exposure parity is what #95 will measure.

## Bomb Squad

- **The first run did not repeat.** The 32-seed run gave 42 : 19 (69%), with an adjusted p of 0.011. On 100 fresh pairs it was 107 : 89 (55%), p 0.145. The first run sat in the high tail, the usual "winner's curse" of a screen.
- **Timings (fresh seeds).** Median first plant: red 64 s, blue 50 s. Median first defuse: red 55 s, blue 69 s.
- **Early pickups.** Red takes the trench pickup at (−24, −7, −1) at 6–9 s in nearly every match, because it lies on red's straight tunnel run. Blue's trench pickup (30, −7, 5) is on the dogleg, and blue's bots rarely take it early.
- **Not linked to the result.** Neither the timings nor the pickups were shown to decide matches.

## Proposed follow-ups (for the planner; each is a map change, to be measured after with `npm run eval:maps -- --maps=drydock2`)

1. **Customs house lift (hold lean; may also touch TDM and Bomb Squad).**
   - Move the lift off the line from red's south door to its east door, for example against the north wall.
   - Or widen the east door so a ≥ 8 m passage stays open with the platform up.
   - Then re-run hold. The target is red and blue first "Point taken" within about 2 s.
2. **Fairness test that sees lifts (tooling).**
   - Let `measure.ts` (and the map test's "measured" class) treat a lift shaft as blocked unless the route rides the lift.
   - Or report each contested time twice, with the lifts up and down.
   - Then a map whose fastest route crosses a lift footprint fails the 1 s rule, as Drydock's berth routes would.
3. **Keel tunnel exposure (TDM).**
   - Measure exposure and sight lines on both tunnel halves first (#95).
   - If red's straight half is the cause, break its line with a mass or kink like blue's dogleg, or soften blue's.
   - Re-run TDM with 100 fresh pairs.
4. **No change for Bomb Squad yet.** Re-check it after 1, since red's bomb site is by the Customs house's north gate.

## Other maps (for the record)

The 32-seed screen in `research/map-balance.md` also flagged these rows. Each was re-run on 100 fresh pairs (seeds 1001–1100):

| Row | Seeds 1–32 | Seeds 1001–1100 | Reading |
|---|---|---|---|
| gulch2 all | 58% (52–64%), Holm p 0.068 | 52% (49–55%), p 0.110 | not confirmed |
| gulch2 batteries / bombs / hold | 59% / 62% / 64% | 53% / 50% / 56% (hold p 0.070) | not confirmed; hold worth another look |
| frostworks2 tdm | 39% (32–46%), adjusted p 0.042 | 47% (41–53%), p 0.326 | not confirmed |

Of the screen's flags, only Drydock's King of the Yard repeated on fresh seeds.

## How it was measured

- **Paired matches.**
  - Every seed is played twice on the same world seed, the second time with the two rosters exchanged (`swapSides`, `scripts/side-pairs.ts`).
  - The tables come from `scripts/side-stats.ts`.
  - The pair is the unit: red's points over the pair's two matches, a draw counting ½.
  - Interval: a t interval over pairs, or over seeds in a pooled row.
- **Closer looks.** Throw-away scripts, not committed, on the same sim:
  - when each team's first robot comes within 8 m of a target;
  - the nearest robot's distance each second;
  - lane use in the first 20 s;
  - early pickups;
  - a per-second position trace.
- **Route times.** `travelTime` and `findRoute` (`src/sim/nav/measure.ts`, `astar.ts`), with and without jump pads and lifts.
