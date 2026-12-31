// Issue #97: the named areas of gulch3.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts gulch3` and tests/mapAreas.test.ts.
//
// The Gulch on terrain keeps the live Gulch's names (gulch2.areas.ts) for the same places: the
// towns, the bases, the roofs and the crossings are the same pieces. What differs is the riverbed:
// its banks slope from the street (0) to the bed (-7) with no floor between, so the bed areas are
// cut by outline, not height: each follows the bank's half-way contour (-3.5 m) along the river's
// centre line (RIVER and GORGE in gulch3.ts: 8 m of bed and a 32° bank make it 13 m off the line
// in the reaches and the pool; 7 m of bed and a 45° cliff make it 10.5 m off it in the gorge). The
// washes into the bed belong to the bed below that contour and to the street above it. Height
// bands only where floors stack in plan: the Rail bridge over the Bridge pool, the Trestle over
// the South gorge, and the roofs over their buildings.

import type { MapArea } from './types';

/** Halfway between the street (0) and the upper floors (+7). */
const UPPER = 3.5;
/**
 * The Rail bridge deck (0) over the Bridge pool: the abutments' 45° rock rises to 1 m under each end
 * of the deck, so the cut sits 1 m under the deck top (a robot on the deck stands at 0): the ground
 * under the deck is the pool's except its last metre at each end (x beyond ±13).
 */
const DECK = -1;

export const GULCH3_AREAS: MapArea[] = [
  // ---- +7: the trestle, the two buildings it joins, and the four roofs on the banks
  { name: 'Trestle', poly: [[-6, -66], [22, -66], [22, -56], [-6, -56]], minY: UPPER },
  { name: 'Shed Roof', poly: [[-40, -70], [-6, -70], [-6, -48], [-40, -48]], minY: UPPER },
  { name: 'Tower Roof', poly: [[22, -70], [56, -70], [56, -38], [22, -38]], minY: UPPER },
  { name: 'Tipple Deck', poly: [[-44, 4], [-24, 4], [-24, 18], [-44, 18]], minY: UPPER },
  { name: 'Scale Roof', poly: [[-54, -34], [-40, -34], [-40, -22], [-54, -22]], minY: UPPER },
  // the Engine house deck and its boiler hall's sloped roof beside it
  { name: 'Engine Roof', poly: [[26, -26], [60, -26], [60, -4], [26, -4]], minY: UPPER },
  // ---- the Rail bridge deck (0) over the Bridge pool
  { name: 'Rail Bridge', poly: [[-15, -9], [15, -9], [15, 9], [-15, 9]], minY: DECK },
  // ---- the riverbed (-7, the pool's bowl -8.5): the North reach under the arch to the north bend,
  // the pool to the south bend, the gorge under the trestle
  { name: 'The Ford', poly: [[-21, 70], [5, 70], [5, 37], [13, 23], [13, 22], [-16, 22], [-21, 31]] },
  { name: 'Bridge Pool', poly: [[-16, 22], [13, 22], [13, -15], [20, -28], [-9, -28], [-13, -21], [-13, 17]] },
  { name: 'South Gorge', poly: [[-9, -28], [20, -28], [19, -33], [19, -70], [-3, -70], [-3, -36], [-6, -33]] },
  // ---- red's bank, Cinder flats (0)
  { name: 'Red Base', poly: [[-102, -39], [-77, -39], [-77, 15], [-102, 15]] },
  // round the barn: the lane west of it, the Wagon road north of it, the street east of it
  { name: 'Ore Barn', poly: [[-102, 15], [-77, 15], [-77, 20], [-44, 20], [-44, 18], [-42, 18], [-42, 70], [-102, 70]] },
  // Mule cut down to the Ford, the rim north of it under the Rock arch, the north corner
  { name: 'Mule Cut', poly: [[-42, 18], [-6, 18], [-6, 70], [-42, 70]] },
  // the rail street to the bridge under the tipple and red's pool cut
  { name: 'Coal Tipple', poly: [[-44, -10], [-40, -10], [-40, -26], [-6, -26], [-6, 18], [-44, 18]] },
  // the square outside the mid gate
  { name: 'Cinder Flats', poly: [[-77, -34], [-62, -34], [-62, -22], [-54, -22], [-54, -16], [-48, -16], [-48, -26], [-40, -26], [-40, -10], [-44, -10], [-44, 20], [-77, 20]] },
  // the alley with the roof pad, the gate street east of the house and red's gorge cut
  { name: 'Scale House', poly: [[-62, -34], [-40, -34], [-40, -48], [0, -48], [0, -26], [-48, -26], [-48, -16], [-54, -16], [-54, -22], [-62, -22]] },
  // the south street, the south gate's lane and the Wagon road to the shed ramp
  { name: 'Gang House', poly: [[-102, -70], [-40, -70], [-40, -34], [-77, -34], [-77, -39], [-102, -39]] },
  { name: 'Freight Shed', poly: [[-40, -70], [-3, -70], [-3, -48], [-40, -48]] },
  // ---- blue's bank, Steam row (0)
  { name: 'Blue Base', poly: [[77, -15], [102, -15], [102, 39], [77, 39]] },
  // the Wash, its top and the back road under Signal hill to the north gate
  { name: 'The Wash', poly: [[2, 48], [38, 48], [38, 39], [102, 39], [102, 70], [2, 70]] },
  // the rim street by the office and blue's pool cut
  { name: 'Yard Office', poly: [[2, 6], [44, 6], [44, 39], [38, 39], [38, 48], [2, 48]] },
  // the square outside the mid gate
  { name: 'Steam Row', poly: [[44, -4], [77, -4], [77, 39], [44, 39]] },
  // round the engine house: the rail street north of it, the bank, the strip south of it and blue's gorge cut
  { name: 'Engine House', poly: [[2, -38], [60, -38], [60, -4], [44, -4], [44, 6], [2, 6]] },
  // the alley with the roof pad, the south gate's lane and the Pipeline road to the house ramp
  { name: 'Pump Shed', poly: [[56, -70], [102, -70], [102, -15], [77, -15], [77, -4], [60, -4], [60, -38], [56, -38]] },
  { name: 'Tower House', poly: [[19, -70], [56, -70], [56, -38], [19, -38]] },
];
