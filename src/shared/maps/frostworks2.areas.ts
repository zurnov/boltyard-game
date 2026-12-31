// Issue #97: the named areas of frostworks2.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts frostworks2` and tests/mapAreas.test.ts.
//
// Levels: the Pit and the Icebore -7, the benches -3.5, the rim road 0, the spoil terrace +3.5,
// the terraces, the Conveyor and the Crusher roof +7, the shed roofs 7..13.

import type { MapArea } from './types';

/** An axis-aligned outline x0..x1 × z0..z1. */
const rect = (x0: number, x1: number, z0: number, z1: number): [number, number][] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

export const FROSTWORKS2_AREAS: MapArea[] = [
  // ---- under the south band (-7, covered; its two portal ramps up to the street): the stem from
  // the pit's south wall to the junction chamber, the west gallery to the Spoil portal, the east
  // gallery to the Pond portal. The rim road over it is street.
  {
    name: 'Icebore',
    poly: [[-43, -70], [70, -70], [70, -25], [60, -25], [60, -46], [21, -46], [21, -26], [11, -26], [11, -60], [-43, -60]],
    maxY: -1.5,
  },

  // ---- upper floors (+7 and the roofs)
  { name: 'Conveyor', poly: rect(-5, 5, -26, 24), minY: 3.5 },
  { name: 'Crusher Roof', poly: rect(-16, 16, 24, 45), minY: 3.5 },
  // the shelf and the upper half of its ramp from blue's apron
  { name: 'Ice Shelf', poly: rect(16, 68, 35, 43), minY: 3.5 },
  // red's high ground and the upper half of its ramp from the west
  { name: 'Hopper', poly: [[-12, -52], [10, -52], [10, -26], [-12, -26], [-12, -38], [-33, -38], [-33, -46], [-12, -46]], minY: 3.5 },
  // the roofs robots drive on: red's west ore shed, blue's machine shed
  { name: 'Ore Shed', poly: rect(10, 22, -55, -41), minY: 3.5 },
  { name: 'Machine Shed', poly: rect(45, 55, -24, 2), minY: 3.5 },

  // ---- the bowl (open above): the pit floor with the Crusher steps, and the two benches
  { name: 'The Pit', poly: [[-34, -26], [34, -26], [34, 24], [-16, 24], [-16, 45], [-26, 45], [-26, 24], [-34, 24]] },
  // red's way down: the 1 : 4 slope from its opening, the bench (-3.5), the ramp north to the floor
  { name: 'Red Cut', poly: [[-59, -18], [-45, -18], [-45, -22], [-34, -22], [-34, 2], [-45, 2], [-45, -8], [-59, -8]] },
  // blue's way down: the ramp from its opening, the bench (-3.5), the ramp south to the floor
  { name: 'Blue Chute', poly: [[34, -8], [43, -8], [43, 5], [46, 5], [46, 6], [57, 6], [57, 16], [46, 16], [46, 19], [34, 19]] },

  // ---- the rim road (0) and the flanks, edge to edge
  { name: 'Crusher House', poly: rect(-16, 16, 24, 45) },
  // the terrace (+3.5) with its ramps, and the south band east of it
  { name: 'Spoil Terrace', poly: rect(16, 70, -74, -57) },
  { name: 'Red Base', poly: rect(-98, -77, -51, -3) },
  { name: 'Blue Base', poly: rect(76, 98, 2, 51) },
  // red's apron, outside its main gate, behind the baffle
  { name: 'Red Gate', poly: rect(-77, -45, -51, -3) },
  // blue's apron, outside its main gate, with the foot of the Ice shelf ramp
  { name: 'Blue Gate', poly: rect(47, 76, 2, 43) },
  // north-west flank outside red's yard gate, by the ore bin
  { name: 'Sorting Yard', poly: rect(-98, -45, -3, 36) },
  // south-east flank outside blue's yard gate and the Settling-ponds opening, the Pond portal's top
  { name: 'Settling Ponds', poly: [[45, -57], [86, -57], [86, -14], [98, -14], [98, 2], [55, 2], [55, -24], [45, -24]] },
  // the rim between the Hoist drum and the Crusher steps, where the west pad lands
  { name: 'West Rim', poly: rect(-45, -26, 2, 45) },
  // the rim between the pit and the machine shed, round to the Crusher house's east door
  { name: 'East Rim', poly: [[16, 24], [34, 24], [34, -33], [45, -33], [45, 2], [47, 2], [47, 35], [16, 35]] },
  // the covered arcade, the Arcade ramp up from the pit, the ore sheds and the alley between them
  { name: 'Arcade', poly: [[10, -57], [45, -57], [45, -33], [34, -33], [34, -26], [10, -26]] },
  // the rim road west of the Hopper and the south band behind it: the spoil heap, the Spoil
  // portal's top, red's back gate
  { name: 'Spoil Heap', poly: [[-98, -74], [16, -74], [16, -57], [10, -57], [10, -22], [-45, -22], [-45, -51], [-98, -51]] },
  // the north band behind the Crusher house (the winch yard) and the north-west way round the crag
  { name: 'Winch House', poly: [[-98, 36], [-45, 36], [-45, 45], [16, 45], [16, 43], [30, 43], [30, 74], [-98, 74]] },
  // the north-east band behind the Ice shelf: the pump tower and pump house, blue's back gate
  { name: 'Pump Tower', poly: rect(30, 98, 43, 74) },
];
