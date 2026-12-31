// Issue #97: the named areas of gulch2.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts gulch2` and tests/mapAreas.test.ts.
//
// A board names the ground in front of it (CINDER FLATS and STEAM ROW on the baffles outside the
// mid gates, ORE BARN on the barn's east face, SCALE HOUSE over the gate street, ENGINE HOUSE over
// the rail street, YARD OFFICE over the blue pool ramp ...); a +7 floor on the same building is its
// Roof or Deck. The names are shared with the Gulch on terrain (gulch3.areas.ts).

import type { MapArea } from './types';

/** Halfway between the street (0) and the upper floors (+7). */
const UPPER = 3.5;
/** Halfway between the riverbed (-7) and the street (0). */
const SUNK = -3.5;

export const GULCH2_AREAS: MapArea[] = [
  // ---- +7: the trestle, the two buildings it joins, and the four roofs on the banks
  { name: 'Trestle', poly: [[-6, -66], [22, -66], [22, -56], [-6, -56]], minY: UPPER },
  { name: 'Shed Roof', poly: [[-40, -70], [-6, -70], [-6, -48], [-40, -48]], minY: UPPER },
  { name: 'Tower Roof', poly: [[22, -70], [56, -70], [56, -36], [22, -36]], minY: UPPER },
  { name: 'Tipple Deck', poly: [[-44, 4], [-24, 4], [-24, 18], [-44, 18]], minY: UPPER },
  { name: 'Scale Roof', poly: [[-54, -34], [-40, -34], [-40, -22], [-54, -22]], minY: UPPER },
  // the Engine house deck and its boiler hall's sloped roof beside it
  { name: 'Engine Roof', poly: [[26, -26], [60, -26], [60, -4], [26, -4]], minY: UPPER },
  // ---- the Rail bridge deck (0) over the Bridge pool
  { name: 'Rail Bridge', poly: [[-14, -9], [14, -9], [14, 9], [-14, 9]], minY: SUNK },
  // ---- the riverbed (-7): its three reaches (the ramps into it belong to the streets above them)
  { name: 'The Ford', poly: [[-22, 22], [6, 22], [6, 70], [-22, 70]] },
  { name: 'Bridge Pool', poly: [[-14, -24], [14, -24], [14, 22], [-14, 22]] },
  { name: 'South Reach', poly: [[-6, -70], [22, -70], [22, -24], [-6, -24]] },
  // ---- red's bank, Cinder flats (0)
  { name: 'Red Base', poly: [[-102, -39], [-77, -39], [-77, 15], [-102, 15]] },
  // round the barn: the lane west of it, the Wagon road north of it, the street east of it
  { name: 'Ore Barn', poly: [[-102, 15], [-77, 15], [-77, 20], [-44, 20], [-44, 18], [-35, 18], [-35, 48], [-22, 48], [-22, 70], [-102, 70]] },
  { name: 'Mule Cut', poly: [[-35, 18], [-22, 18], [-22, 48], [-35, 48]] },
  // the rail street to the bridge under the tipple, the north corner and red's pool ramp
  { name: 'Coal Tipple', poly: [[-44, -10], [-35, -10], [-35, -21], [-14, -21], [-14, 22], [-22, 22], [-22, 18], [-44, 18]] },
  // the square outside the mid gate
  { name: 'Cinder Flats', poly: [[-77, -34], [-62, -34], [-62, -22], [-54, -22], [-54, -16], [-48, -16], [-48, -21], [-35, -21], [-35, -10], [-44, -10], [-44, 20], [-77, 20]] },
  // the alley with the roof pad, the gate street east of the house and red's south ramp
  { name: 'Scale House', poly: [[-62, -34], [-40, -34], [-40, -48], [-6, -48], [-6, -21], [-48, -21], [-48, -16], [-54, -16], [-54, -22], [-62, -22]] },
  // the south street, the south gate's lane and the Wagon road to the shed ramp
  { name: 'Gang House', poly: [[-102, -70], [-40, -70], [-40, -34], [-77, -34], [-77, -39], [-102, -39]] },
  { name: 'Freight Shed', poly: [[-40, -70], [-6, -70], [-6, -48], [-40, -48]] },
  // ---- blue's bank, Steam row (0)
  { name: 'Blue Base', poly: [[77, -15], [102, -15], [102, 39], [77, 39]] },
  // the Wash ramp, its top and the back road under Signal hill to the north gate
  { name: 'The Wash', poly: [[6, 48], [38, 48], [38, 39], [102, 39], [102, 70], [6, 70]] },
  // the rim street by the office and blue's pool ramp
  { name: 'Yard Office', poly: [[6, 10], [44, 10], [44, 39], [38, 39], [38, 48], [6, 48]] },
  // the square outside the mid gate
  { name: 'Steam Row', poly: [[44, -4], [77, -4], [77, 39], [44, 39]] },
  // round the engine house: the rail street north of it, the rim, the strip south of it and blue's south ramp
  { name: 'Engine House', poly: [[14, -36], [60, -36], [60, -4], [44, -4], [44, 10], [14, 10]] },
  // the alley with the roof pad, the south gate's lane and the Pipeline road to the house ramp
  { name: 'Pump Shed', poly: [[56, -70], [102, -70], [102, -15], [77, -15], [77, -4], [60, -4], [60, -36], [56, -36]] },
  { name: 'Tower House', poly: [[22, -70], [56, -70], [56, -36], [22, -36]] },
];
