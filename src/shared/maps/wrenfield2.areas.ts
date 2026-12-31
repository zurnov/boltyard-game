// Issue #97: the named areas of wrenfield2.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts wrenfield2` and tests/mapAreas.test.ts.
//
// Levels: the Culvert at -7 with a weir at each head at -3.5, the town at 0, the green (a bank) at
// +3.5, roofs / bandstand / footbridge at +7 (#157); the bands put the weirs in the Culvert and the
// green in the town (-1.75, +5.25). Names come from the town theme's boards (themes/town.ts):
// street plates (High Street, Cobb Lane, Brewer's Yard, The Square, The Green, Mill / Brook
// Reach, North Lane), fascias and plaques (Memorial Hall, Lych Gate, Post Office, Market Hall, Wren Mill, Wren &
// Anchor, the school, the coachworks, the garage, the bandstand). Drawn from the layout of
// 2026-11-16, with the green and the weirs of #157.

import type { MapArea } from './types';

/** Below this: the Culvert. At or above UPPER: the roofs, the bandstand and the footbridge. */
const SUNK = -1.75;
const UPPER = 5.25;

export const WRENFIELD2_AREAS: MapArea[] = [
  // ---- the Culvert (-7) --------------------------------------------------------------------
  // red's reach under the High Street kerb, Church lane's underpass and the ramp up to the mill yard
  { name: 'Mill Reach', maxY: SUNK, poly: [[-66, -14], [-6, -14], [-6, 0], [-58, 0], [-58, 22], [-66, 22]] },
  { name: 'Sluice Chamber', maxY: SUNK, poly: [[-6, -20], [22, -20], [22, 0], [-6, 0]] },
  // blue's reach, the bend with the puddle, the outfall and the ramp up to the north lane
  { name: 'Brook Reach', maxY: SUNK, poly: [[22, -20], [38, -20], [38, 16], [66, 16], [66, 54], [56, 54], [56, 32], [22, 32]] },

  // ---- upper floors (+7) -------------------------------------------------------------------
  { name: 'Footbridge', minY: UPPER, poly: [[2, -32], [12, -32], [12, -20], [2, -20]] },
  // the deck over the sluice chamber, the plinth, red's ramp from the green, the reach bridge,
  // blue's landing and its ramp from the square
  {
    name: 'Bandstand',
    minY: UPPER,
    poly: [[-6, -20], [12, -20], [12, 0], [22, 0], [22, 2], [38, 2], [38, -20], [46, -20], [46, 10], [22, 10], [22, 16], [-27, 16], [-27, 8], [-6, 8]],
  },
  // the roof terrace at the footbridge's end (and the ridge behind it)
  { name: 'School Roof', minY: UPPER, poly: [[-6, -80], [18, -80], [18, -32], [-6, -32]] },
  // with its ramp from Cobb lane
  { name: 'Terrace Roof', minY: UPPER, poly: [[-96, -80], [-48, -80], [-48, -38], [-74, -38], [-74, -62], [-96, -62]] },
  // with Brewer's bridge from the Terrace's roof
  { name: 'Pub Roof', minY: UPPER, poly: [[-48, -80], [-14, -80], [-14, -38], [-48, -38]] },
  // with the Coach bridge to the garage's roof
  { name: 'Coachworks Roof', minY: UPPER, poly: [[40, -80], [64, -80], [64, -36], [56, -36], [56, -48], [40, -48]] },
  { name: 'Garage Roof', minY: UPPER, poly: [[54, -36], [76, -36], [76, -14], [54, -14]] },

  // ---- the town (0): edge to edge over the whole footprint ----------------------------------
  { name: 'Red Base', poly: [[-110, -48], [-77, -48], [-77, -8], [-110, -8]] },
  // red's back lane, south of the base, west of the Terrace
  { name: 'Cobb Lane', poly: [[-110, -80], [-74, -80], [-74, -48], [-110, -48]] },
  // the mill yard north of red's base (the mill stands in it)
  { name: 'Wren Mill', poly: [[-110, -8], [-58, -8], [-58, 80], [-110, 80]] },
  // High Street from red's main gate past the baffle (and the corner by Cobb lane)
  { name: 'High Street', poly: [[-77, -48], [-74, -48], [-74, -38], [-60, -38], [-60, -14], [-77, -14]] },
  { name: 'Memorial Hall', poly: [[-60, -38], [-40, -38], [-40, -14], [-60, -14]] },
  // the kiosk (south side) and the lych gate (north side)
  { name: 'Lych Gate', poly: [[-40, -38], [-6, -38], [-6, -14], [-40, -14]] },
  // the lane over the Mill reach from the lych gate up to the green (its plate stands at its south end)
  { name: 'Church Lane', poly: [[-36, -14], [-26, -14], [-26, 0], [-36, 0]] },
  // the green under the hill
  { name: 'The Green', poly: [[-26, 0], [-6, 0], [-6, 30], [-46, 30], [-46, 0]] },
  // the street under the footbridge, in front of the school
  { name: 'Under Bridge', poly: [[-6, -32], [18, -32], [18, -14], [-6, -14]] },
  { name: 'Post Office', poly: [[18, -36], [32, -36], [32, -14], [18, -14]] },
  // the bend: the clock tower, the gate into the school yard, the corridor past the garage
  { name: 'The Square', poly: [[18, -49], [40, -49], [40, -36], [54, -36], [54, -14], [32, -14], [32, -36], [18, -36]] },
  // blue's street, the market hall in its elbow, up to blue's main gate
  { name: 'Market Hall', poly: [[22, -14], [76, -14], [76, 34], [22, 34]] },
  { name: 'North Lane', poly: [[56, 34], [76, 34], [76, 48], [110, 48], [110, 80], [56, 80]] },
  { name: 'Blue Base', poly: [[76, 6], [110, 6], [110, 48], [76, 48]] },
  // blue's back lane, south of the base (the pad to the garage roof)
  { name: 'Back Lane', poly: [[76, -40], [110, -40], [110, 6], [76, 6]] },
  // the houses and their yards, west to east
  { name: 'The Terrace', poly: [[-74, -80], [-48, -80], [-48, -38], [-74, -38]] },
  { name: "Brewer's Yard", poly: [[-48, -80], [-38, -80], [-38, -38], [-48, -38]] },
  // the pub, and the narrow yard between it and the school
  { name: 'Wren & Anchor', poly: [[-38, -80], [-6, -80], [-6, -38], [-38, -38]] },
  { name: 'School', poly: [[-6, -80], [18, -80], [18, -32], [-6, -32]] },
  { name: 'School Yard', poly: [[18, -80], [40, -80], [40, -49], [18, -49]] },
  // the coachworks and its walled coach yard
  { name: 'Coachworks', poly: [[40, -80], [64, -80], [64, -36], [40, -36]] },
  { name: 'Wren Garage', poly: [[54, -36], [76, -36], [76, -14], [54, -14]] },
];
