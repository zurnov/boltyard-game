// Issue #97: the named areas of foundry2.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts foundry2` and tests/mapAreas.test.ts.

import type { MapArea } from './types';

export const FOUNDRY2_AREAS: MapArea[] = [
  // ---- sunk floors: the casting floor (-3.5) and the south lane's pits (-7)
  // the bowl north of the crucible, its two lane slopes and the ramp in the north connector
  { name: 'Casting Floor', poly: [[-22, -2], [22, -2], [22, 22], [5, 22], [5, 33], [-5, 33], [-5, 22], [-22, 22]], maxY: -1.75 },
  // the pit, its two notches and the mouth of the cut east of the pump house
  { name: 'Slag Pit', poly: [[-36, -72], [43, -72], [43, -64], [22, -64], [22, -40], [-35, -40], [-35, -48], [-14, -48], [-14, -52], [-36, -52]], maxY: -1 },
  { name: 'Pump House', poly: [[-44, -72], [-36, -72], [-36, -52], [-44, -52]], maxY: -1 }, // the cut under the pump house
  { name: 'Cut', poly: [[-72, -72], [-44, -72], [-44, -52], [-72, -52]], maxY: -1 },
  { name: 'Underpass', poly: [[22, -62], [80, -62], [80, -52], [22, -52]], maxY: -1 },

  // ---- upper floors (+7) and the pour stage (+3.5)
  // the hall deck with its ramp, the bridge to the Ladle roof and the crane rail to the gantry
  { name: 'Casting Hall Roof', poly: [[-93, 65], [-72, 65], [-72, 46], [-50, 46], [-50, 30], [-42, 30], [-42, 46], [-40, 46], [-40, 64], [-12, 64], [-12, 66], [-4, 66], [-4, 72], [-93, 72]], minY: 3.5 },
  // the gantry across the crane bay with the twin bay ramps and their landings
  { name: 'Gantry', poly: [[-12, 40], [-4, 40], [-4, 30], [4, 30], [4, 40], [12, 40], [12, 66], [4, 66], [4, 72], [-4, 72], [-4, 66], [-12, 66]], minY: 3.5 },
  // the shop deck with its ramp and the bridge from the gantry
  { name: 'Pattern Shop Roof', poly: [[4, 30], [72, 30], [72, 37], [93, 37], [93, 44], [40, 44], [40, 40], [4, 40]], minY: 3.5 },
  { name: 'Ladle Roof', poly: [[-50, -30], [-40, -30], [-40, 30], [-50, 30]], minY: 3.5 },
  { name: 'Furnace Roof', poly: [[40, -30], [50, -30], [50, 30], [40, 30]], minY: 3.5 },
  // the stage, its wings along the south row and the three ramps up
  { name: 'Pour Stage', poly: [[-36, -22], [-5, -22], [-5, -33], [5, -33], [5, -22], [35, -22], [35, -14], [31, -14], [31, -3], [23, -3], [23, -14], [12, -14], [12, -4], [-12, -4], [-12, -14], [-24, -14], [-24, -3], [-32, -3], [-32, -14], [-36, -14]], minY: 1.75 },

  // ---- street level (0): these tile the whole map
  // the island in the slag pit and its bridge from the north rim (street height, over the pit)
  { name: 'Island', poly: [[-5, -64], [5, -64], [5, -54], [3, -54], [3, -40], [-3, -40], [-3, -54], [-5, -54]] },
  // the base yards with their back lots
  { name: 'Red Base', poly: [[-100, -72], [-72, -72], [-72, -30], [-76, -30], [-76, 30], [-72, 30], [-72, 72], [-100, 72]] },
  { name: 'Blue Base', poly: [[56, -72], [100, -72], [100, 72], [72, 72], [72, 30], [76, 30], [76, -30], [56, -30]] },
  // mid lane: gate courtyards, gatehouse passages and the yard (the rows' connector gaps with them)
  { name: 'Red Courtyard', poly: [[-76, -30], [-50, -30], [-50, 30], [-76, 30]] },
  { name: 'Ladle House', poly: [[-50, -30], [-40, -30], [-40, 30], [-50, 30]] },
  { name: 'Pour Yard', poly: [[-40, -30], [40, -30], [40, 30], [-40, 30]] },
  { name: 'Furnace', poly: [[40, -30], [50, -30], [50, 30], [40, 30]] },
  { name: 'Blue Courtyard', poly: [[50, -30], [76, -30], [76, 30], [50, 30]] },
  // north lane
  { name: 'Casting Hall', poly: [[-72, 46], [-40, 46], [-40, 72], [-72, 72]] },
  // the bay and the street south of the hall
  { name: 'Crane Bay', poly: [[-72, 30], [40, 30], [40, 72], [-40, 72], [-40, 46], [-72, 46]] },
  { name: 'Pattern Shop', poly: [[40, 30], [72, 30], [72, 44], [40, 44]] },
  { name: 'Alley', poly: [[40, 44], [72, 44], [72, 72], [40, 72]] },
  // south lane
  { name: 'Rim Street', poly: [[-72, -72], [22, -72], [22, -30], [-72, -30]] },
  { name: 'Loading Dock', poly: [[22, -72], [56, -72], [56, -30], [22, -30]] },
];
