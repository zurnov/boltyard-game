// Issue #97: the named areas of drydock2.ts (MapDef.areas; lookup and rules in areas.ts and the
// MapArea type). Tried in order, first match wins: sunk and upper areas (with a height band)
// before the street areas under them. Names follow the sign boards. Check coverage with
// `npx tsx scripts/map-areas.ts drydock2` and tests/mapAreas.test.ts.
//
// Levels: keel trench -7, loading apron -3.5, bay floor 0, galleries / crane bridge / roof decks
// +7, the ship's decks +10 (forecastle +13). Band cuts sit midway: -3.5 (trench), -1.75 (apron),
// +3.5 (upper floors), +8.5 (ship's decks over the Saddle).

import type { MapArea } from './types';

const rect = (x0: number, x1: number, z0: number, z1: number): [number, number][] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];

export const DRYDOCK2_AREAS: MapArea[] = [
  // ---- sunk: under the hull and the berth's middle
  /** The chamber under the Saddle where the tunnel's two halves meet (Keel block on the axis). */
  { name: 'Midship', poly: rect(-7, 7, -13, 13), maxY: -3.5 },
  /** The well south of the chamber, open to the yard, with its two pads out. */
  { name: 'Hatch', poly: rect(-13, 13, -31, -13), maxY: -3.5 },
  /** Both halves of the service trench and the lower half of their ramps. */
  { name: 'Keel Tunnel', poly: rect(-56, 56, -14, 14), maxY: -3.5 },
  /** The berth's sunk middle under the crane bridge (the hold point) and the lower part of its slopes. */
  { name: 'Loading Apron', poly: rect(-21, 21, 22, 51), maxY: -1.75 },

  // ---- the ship's decks (+10): red's stern, blue's bow
  { name: 'Stern Deck', poly: rect(-35, -5, -15, 15), minY: 8.5 },
  { name: 'Bow Deck', poly: rect(5, 35, -15, 15), minY: 8.5 },

  // ---- upper floors (+7)
  /** The Saddle: the bridge deck through the notch in the hull, the contested high ground. */
  { name: 'Crane Cab', poly: rect(-5, 5, -14, 14), minY: 3.5 },
  /** The crane bridge's two spans either side of the cab: over the berth and over the yard. */
  { name: 'Crane Bridge', poly: rect(-5, 5, -54, 54), minY: 3.5 },
  /** North gallery: red's control room and the gallery west of it (red's ramp arrives there). */
  { name: 'Harbour Office', poly: rect(-104, -24, 54, 72), minY: 3.5 },
  /** North gallery: blue's control room and the gallery east of it (blue's ramp arrives there). */
  { name: 'Traffic Control', poly: rect(24, 104, 54, 72), minY: 3.5 },
  /** North gallery between the two rooms, where the bridge lands. */
  { name: 'North Gallery', poly: rect(-24, 24, 54, 72), minY: 3.5 },
  /** South gallery strip and the bridge landing. */
  {
    name: 'South Gallery',
    poly: [
      [-41, -72],
      [31, -72],
      [31, -62],
      [9, -62],
      [9, -54],
      [-9, -54],
      [-9, -62],
      [-41, -62],
    ],
    minY: 3.5,
  },
  { name: 'Customs Roof', poly: rect(-83, -64, 14, 32), minY: 3.5 },
  { name: 'Depot Roof', poly: rect(64, 83, -34, -16), minY: 3.5 },

  // ---- the bay floor (0) and the bases: no band, below everything above
  /** Red's docking arm with its two airlocks. */
  { name: 'Red Base', poly: rect(-104, -83, -72, 72) },
  { name: 'Blue Base', poly: rect(83, 104, -72, 72) },
  /** Red's two-storey house (ground floor; lift to the roof). */
  { name: 'Customs House', poly: rect(-83, -64, 14, 32) },
  /** Blue's Pump room (ground floor; pad from the courtyard to its roof). */
  { name: 'Fuel Depot', poly: rect(64, 83, -34, -16) },
  /** Red's courtyard in front of the mid gate (the CUSTOMS HOUSE / RED DOCK board) and the top of red's trench ramp. */
  {
    name: 'Red Dock',
    poly: [
      [-83, -27],
      [-56, -27],
      [-56, -14],
      [-34, -14],
      [-34, 14],
      [-83, 14],
    ],
  },
  /** Blue's courtyard (the FUEL DEPOT / BLUE DOCK board), its mouth to the berth (the Service bay) and the top of blue's trench ramp. */
  {
    name: 'Blue Dock',
    poly: [
      [34, -16],
      [83, -16],
      [83, 27],
      [57, 27],
      [57, 14],
      [34, 14],
    ],
  },
  /** The berth's south half: the long lane along the hull's north side, red's way out of the Customs house included. */
  {
    name: 'Hull Road',
    poly: [
      [-64, 14],
      [57, 14],
      [57, 27],
      [83, 27],
      [83, 32],
      [-64, 32],
    ],
  },
  /** The berth's north half: the long lane under the north gallery, both gallery ramps included. */
  { name: 'Gallery Road', poly: rect(-83, 83, 32, 72) },
  /** The yard's north edge along the hull, round the well. */
  { name: 'Hull Alley', poly: rect(-45, 45, -26, -14) },
  /** The junction under the south bridge, south of the well, and the gallery ramps. */
  {
    name: 'Bridge Foot',
    poly: [
      [-19, -26],
      [19, -26],
      [19, -54],
      [31, -54],
      [31, -72],
      [-31, -72],
      [-31, -54],
      [-19, -54],
    ],
  },
  /** Blue's half of the container maze and the tank farm. */
  { name: 'Fuel Farm', poly: rect(19, 83, -72, -14) },
  /** Red's half of the container maze, the diagonal cut and the coolant spill. */
  { name: 'West Yard', poly: rect(-83, -19, -72, -14) },
];
