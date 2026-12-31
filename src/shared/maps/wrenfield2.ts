// Map 11 — Wrenfield (theme `town`, dressing/large/themes/town.ts): the rework of Wrenfield (the suburb) as a large, NON-mirrored map.
//
// 200 x 144 m, 5v5, five floor heights: the Culvert at -7 m, a weir at each of its heads at
// -3.5 m, the town at 0 m, the green (a bank on the lower slope of Wren hill) at +3.5 m, roofs, the
// bandstand and the footbridge at +7 m. The two half storeys are the map's own (issue #94): the
// land falls from the hill to the brook. Red base on -X (south-west lobe, yard centred on z -28), blue on +X
// (north-east lobe, yard centred on z 27). Fairness is measured (MapDef.fairness,
// sim/nav/measure.ts), not mirrored. Rules and numbers: research/map-building-guide.md.
//
// THE HOUSE-TO-HOUSE MAP. The other reworks are fought across open ground between big masses;
// this one is fought THROUGH a small town: doors, rooms, yards, roofs.
//
// Outline: a boomerang, not a box. High Street runs east from red's gate, turns north-east at the
// Square and ends at blue's gate. Inside the bend lies WREN HILL (out of bounds: a 60 m dome and
// boxes, its faces cut on slants over the mill yard, the green and the north lane); the far
// corners (the town's back to the south-east, behind the coachworks) are out of bounds too, blue's
// back lane cut on the diagonal. About 40% of the bounding rectangle is not floor.
//
// Three routes:
//   High Street (0 m) — the fast, medium-range route. Red's straight stretch (the baffle, the
//     memorial on the kerb side and the kiosk on the house side, staggered, the lych gate), the
//     street under the FOOTBRIDGE, then the Square at the bend (the post office on the kerb side,
//     the CLOCK TOWER in its middle), the corridor past the garage and blue's street with the
//     MARKET HALL turned 35 degrees in its elbow. Every ground line is under ~80 m.
//   Through the houses (0 m, rooms with 6 m ceilings, 8 m doors) — on the outer side of the
//     street, five enterable buildings chained door to door across narrow yards:
//     red's Cobb lane -> THE TERRACE (two rooms side by side, lift, roof by a ramp from Cobb lane)
//     -> Brewer's yard (pad to the pub roof; the brewhouse under the bridge) -> THE WREN & ANCHOR
//     (pub: bar room and back room, roof joined to the Terrace's by Brewer's bridge, chimney) ->
//     yard 2 -> ST WREN'S SCHOOL, the middle building (a stair block between its doors, a front
//     room under the footbridge, a roof terrace with a lift; the rest of its roof is a ridge) ->
//     the school yard (garden wall with a gate on the Square) -> THE COACHWORKS (blue: lift,
//     roof) -> the coach yard (walled: door to door only; Coach bridge overhead) -> THE GARAGE
//     (car lift inside, pad from blue's back lane to its roof) -> blue's back lane. The doors are
//     offset so no line runs through two buildings.
//   The Culvert (-7 m) — the low flank along the foot of the hill: the MILL REACH (red side,
//     open below the High Street kerb, drop points in the kerb, under CHURCH LANE), the SLUICE
//     CHAMBER under the bandstand (covered; two staggered baffles, no line along the culvert),
//     the BROOK REACH (blue side, north-south, the reach bridge over it), the bend with a puddle
//     (slow) on its inside short cut, the OUTFALL. Each end is a WEIR, half a storey up (-3.5,
//     a 1 : 3 ramp across the channel), and climbs on by a slope in a notch cut into the rim:
//     red's into the mill yard (1 : 6; by red's north gate, the mill in it), blue's into the
//     north lane (1 : 5; by blue's north gate).
// The green (+3.5 m) — the lower slope of Wren hill between the Mill reach and the hill's face,
//   railed over the culvert: up from High Street by CHURCH LANE, a 1 : 4 climb over the Mill
//   reach (the lane slope), and on up to the bandstand by a 1 : 6 ramp. The bandstand looks
//   down on it.
// Upper level (+7 m): the roofs of the houses (red: Terrace + pub; blue: coachworks + garage) and,
//   in the middle, the BANDSTAND (a plinth against the hill and a deck over the sluice chamber)
//   with ONE FOOTBRIDGE across High Street to the school's roof terrace: the contested high ground.
//   Red climbs by the ramp on the green (off Church lane), blue by the ramp along the Brook reach
//   from the Square and the reach bridge; the school lift is the third way. 3 m screens on the
//   footbridge (alternate sides), the bandstand deck (south and west), the roofs (one corner each).
// Bases: three ground gates each (main onto the street, north to the culvert, south to the
//   houses), screens inside the side gates, a camera bay behind the spawns.
//
// Numbers (guide): doors and passages >= 8 m, ceilings >= 6 m clear, storey 7 m, ramps 1 : 3
// (Church lane 1 : 4, the green's ramp and the weir notches 1 : 5 and 1 : 6), lifts 6 x 6 m.
// Street masses are 11 m (they also cut the upper lines over the street); garden walls 3.5 m
// (hide a robot, the camera sees over them). Enterable buildings stay axis-aligned (the cutaway
// uses their footprints); the angles come from the solid masses. The weirs' 1 : 3 ramps stand
// in the culvert rather than in notches (guide rule 9): each spans its whole channel, so no
// robot stands on the pit floor beside one.

import type { Vec3 } from '../types';
import { block, convexPiece, decal, pillar, prism, ramp, slab, span, sunkenGround, wallX, wallZ, type Gap, type Pit } from './kit';
import { WRENFIELD2_AREAS } from './wrenfield2.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 200;
const D = 144;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/** The Culvert floor. */
const PIT = -7;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
const PARAPET = 1.2;
const LOW = 2.2;
/** Garden walls: hide a robot, the camera sees over them. */
const GARDEN = 3.5;
const PUDDLE = { slow: 0.3, solid: false };
/**
 * Half a storey (issue #94), Wrenfield's own heights: the land falls from Wren hill to the brook.
 * The green is a bank on the hill's lower slope at +HALF; each culvert head is a weir at -HALF.
 */
const HALF = 3.5;

const win = (a: number, b: number): Gap => ({ from: a, to: b, sill: 1.2, lintel: 3.6 });
/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on a floor (the upper floor unless `base` says otherwise). */
const rail = (x0: number, x1: number, z0: number, z1: number, base = UP): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', base);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'wallMid'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/** Cover on the upper floor: a 3 m wall, the least that hides a robot. */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);
/** Kerb on the culvert rim (1.2 m: robots cannot drive over it). */
const kerb = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim');
/**
 * A turned mass whose face runs from A to B, `depth` deep on the side `side` (+1: to the right
 * walking A -> B seen from above with +z up, i.e. the box's local +x side), `extra` m longer than
 * A-B at each end. Used for the diagonal outline cuts and the hill's faces.
 */
function cut(ax: number, az: number, bx: number, bz: number, depth: number, side: 1 | -1, mat = 'wall', h = 12, extra = 2): MapPrimitive {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  const rot = Math.atan2(dx, dz);
  // local +x after the turn: (cos, -sin)
  const nx = Math.cos(rot) * side;
  const nz = -Math.sin(rot) * side;
  const cx = (ax + bx) / 2 + (nx * depth) / 2;
  const cz = (az + bz) / 2 + (nz * depth) / 2;
  return block(cx, cz, depth, len + 2 * extra, h, mat, 0, { rotY: (rot * 180) / Math.PI });
}

// ---- shell: perimeter walls with a camera bay behind each team's spawns ------------------

/** Red's spawn yard is centred on z = RZ, blue's on z = BZ. */
const RZ = -28;
const BZ = 27;
const BAY = { half: 20, depth: 8, dockH: 1.4 };
function endWall(sx: -1 | 1, zc: number): MapPrimitive[] {
  const x0 = (sx * W) / 2; // inner face
  const xb = x0 + sx * BAY.depth;
  const z0 = zc - BAY.half;
  const z1 = zc + BAY.half;
  const S = (a: number, b: number, za: number, zb: number, h: number, mat: string): MapPrimitive => span(Math.min(a, b), Math.max(a, b), za, zb, h, mat);
  return [
    S(x0, x0 + sx, z1, D / 2 + 1, 10, 'wall'),
    S(x0, x0 + sx, -D / 2 - 1, z0, 10, 'wall'),
    S(xb, xb + sx, z0 - 1, z1 + 1, 10, 'wall'),
    S(x0 + sx, xb, z1, z1 + 1, 10, 'wall'),
    S(x0 + sx, xb, z0 - 1, z0, 10, 'wall'),
    S(x0, xb, z0, z1, BAY.dockH, 'dock'),
  ];
}
const shell: MapPrimitive[] = [
  span(-W / 2 - 1, W / 2 + 1, D / 2, D / 2 + 1, 10, 'wall'),
  span(-W / 2 - 1, W / 2 + 1, -D / 2 - 1, -D / 2, 10, 'wall'),
  ...endWall(-1, RZ),
  ...endWall(1, BZ),
];

// ---- ground: the street at 0 with the Culvert cut into it -------------------------------

const W1 = { x0: -50, x1: -6, z0: -14, z1: 0 }; // the Mill reach (red side), open below the kerb
const WW = { x0: -66, x1: -50, z0: -14, z1: 0 }; // red's weir: the head of the Mill reach, half a storey up (issue #94)
const RN = { x0: -66, x1: -58, z0: 0, z1: HALF * 6 }; // red head ramp notch, up from the weir into the mill yard
const CH = { x0: -6, x1: 24, z0: -20, z1: 0 }; // the Sluice chamber, under the bandstand
const E1 = { x0: 22, x1: 38, z0: -20, z1: 32 }; // the Brook reach (blue side), north-south
const E2 = { x0: 38, x1: 50, z0: 16, z1: 32 }; // the outfall, east-west
const WE = { x0: 50, x1: 66, z0: 16, z1: 32 }; // blue's weir: the head of the outfall, half a storey up
const BN = { x0: 56, x1: 66, z0: 32, z1: 32 + HALF * 5 }; // blue head ramp notch, up from the weir into the north lane (1 : 5)
const pits: Pit[] = [
  ...[W1, CH, E1, E2].map((p) => ({ ...p, floor: PIT })),
  ...[WW, RN, WE, BN].map((p) => ({ ...p, floor: -HALF })),
];

/** Underside of Church lane's bridge slab (its top is the street). */
const LANE_UNDERSIDE = -1;
/** A parapet along Church lane's 1 : 4 climb (x0..x1 across): from the slab's underside to PARAPET over the road. */
function laneParapet(x0: number, x1: number): MapPrimitive {
  const pts: Vec3[] = [];
  for (const z of [W1.z0, W1.z1]) {
    const top = (HALF * (z - W1.z0)) / (W1.z1 - W1.z0) + PARAPET;
    for (const x of [x0, x1]) pts.push([x, LANE_UNDERSIDE, z], [x, top, z]);
  }
  return convexPiece(pts, 'trim');
}

const culvert: MapPrimitive[] = [
  // Each head climbs from its weir to the street by a 1 : 6 slope in its notch ...
  ramp((RN.x0 + RN.x1) / 2, (RN.z0 + RN.z1) / 2, RN.x1 - RN.x0, RN.z1 - RN.z0, HALF, '+z', 'ramp', -HALF),
  ramp((BN.x0 + BN.x1) / 2, (BN.z0 + BN.z1) / 2, BN.x1 - BN.x0, BN.z1 - BN.z0, HALF, '+z', 'ramp', -HALF),
  // ... and the weir from the culvert floor by a 1 : 3 ramp across the whole channel.
  ramp(WW.x1 + (HALF * 3) / 2, (W1.z0 + W1.z1) / 2, W1.z1 - W1.z0, HALF * 3, HALF, '-x', 'ramp', PIT),
  ramp(WE.x0 - (HALF * 3) / 2, (E2.z0 + E2.z1) / 2, E2.z1 - E2.z0, HALF * 3, HALF, '+x', 'ramp', PIT),
  // Church lane: a side road over the Mill reach (the culvert runs under it), climbing 1 : 4 from
  // High Street onto the green, a parapet along each side.
  span(-36, -26, W1.z0, W1.z1, -LANE_UNDERSIDE, 'road', LANE_UNDERSIDE),
  ramp(-31, (W1.z0 + W1.z1) / 2, 10, W1.z1 - W1.z0, HALF, '+z', 'road'),
  laneParapet(-36.6, -36),
  laneParapet(-26, -25.4),
  // Sluice baffles in the chamber (floor to deck, staggered: no line along the culvert).
  span(0, 2, CH.z0, -8, STOREY - PIT, 'wallMid', PIT),
  span(8, 10, -12, CH.z1, STOREY - PIT, 'wallMid', PIT),
  // Puddle on the inside of the bend (the short way round the corner; the dry way is wider round).
  decal(30, 38, 16, 24, 'water', PIT, PUDDLE),
  // Kerbs on the street side (gaps = drop points).
  kerb(-66, -44, -15, -14),
  kerb(-26, -6, -15, -14),
  kerb(-6, 10, -21, -20),
  kerb(18, 38, -21, -20),
  kerb(46, 60, 16, 17), // outfall, south rim (drop points either side)
];

// ---- bases --------------------------------------------------------------------------------

const bases: MapPrimitive[] = [
  // Red yard x -100..-76, z -48..-8.
  ...wallZ(-77, -48, -8, STOREY, 'wallRed', 0, [[RZ - 4, RZ + 4]]),
  ...wallX(-9, -100, -77, STOREY, 'wallRed', 0, [[-94, -86]]),
  ...wallX(-48, -100, -77, STOREY, 'wallRed', 0, [[-92, -84]]),
  decal(-98, -80, RZ - 12, RZ + 12, 'baseRed'),
  span(-96, -84, -15, -13, STOREY, 'wallRed'),
  span(-94, -82, -43, -41, STOREY, 'wallRed'),
  tall(-70, -66, -30, -22, 'wallRed'), // baffle outside the main gate
  span(-76, -65, -14, 0, 9 - PIT, 'wallRed', PIT), // the sluice house: the mill yard meets the street only through the base
  tall(-92, -80, 6, 16, 'wallMid'), // the mill
  // Blue yard x 76..100, z 6..48.
  ...wallZ(76, 6, 48, STOREY, 'wallBlue', 0, [[BZ - 4, BZ + 4]]),
  ...wallX(47, 77, 100, STOREY, 'wallBlue', 0, [[84, 92]]),
  ...wallX(6, 77, 100, STOREY, 'wallBlue', 0, [[82, 90]]),
  decal(80, 98, BZ - 12, BZ + 12, 'baseBlue'),
  span(80, 92, 40, 42, STOREY, 'wallBlue'),
  span(82, 94, 12, 14, STOREY, 'wallBlue'),

];

// ---- High Street --------------------------------------------------------------------------

const street: MapPrimitive[] = [
  span(-56, -48, -28, -14, 11, 'wallMid'), // the memorial (north side)
  span(-34, -28, -38, -24, 11, 'wallMid'), // the kiosk (south side)
  span(-18, -10, -24, -14, 11, 'wallMid'), // the lych gate
  span(20, 28, -28, -21, 11, 'wallMid'), // the post office, on the square's kerb side
  pillar(36, -34, 10, 20, 'tower'), // the clock tower, in the middle of the bend
  // Garden walls (3.5 m: they hide a robot, the camera sees over them): the school yard (gate in
  // the middle) and the coach yard (closed: door to door).
  ...wallX(-49, 18, 40, GARDEN, 'brick', 0, [[25, 33]]),
  span(40, 41, -48, -36, GARDEN, 'brick'),
  span(41, 54, -37, -36, GARDEN, 'brick'),
  block(66, 1, 12, 6, 11, 'wallMid', 0, { rotY: 35 }), // the market hall, in the elbow of the street
];

// ---- the houses ---------------------------------------------------------------------------

/** The Terrace (red): x -74..-48, z -72..-38. Two rooms side by side; lift in the east room. */
const TERRACE_LIFT: [number, number, number, number] = [-58.5, -51.5, -58.5, -51.5];
const terrace: MapPrimitive[] = [
  ...wallZ(-74, -72, -38, STOREY, 'brick', 0, [[-68, -60]]),
  ...wallZ(-49, -72, -38, STOREY, 'brick', 0, [[-68, -60]]),
  ...wallZ(-62, -71, -39, STOREY, 'brick', 0, [[-50, -42]]),
  ...wallX(-39, -73, -49, STOREY, 'brick', 0, [[-73, -65]]),
  ...wallX(-72, -73, -49, STOREY, 'brick'),
  ...slab(-74, -48, -72, -38, 1, 'deck', STOREY, TERRACE_LIFT),
  ramp(-84.5, -67, 8, 21, UP, '+x'),
  rail(-74, -73, -63, -39),
  rail(-74, -60, -39, -38),
  screen(-60, -48, -39, -38), // hideout over the street (north and east)
  screen(-49, -48, -46, -39),
  rail(-49, -48, -64, -46),
];

/** The Wren & Anchor (red pub): x -38..-14, z -72..-38. Roof joined to the Terrace by a bridge over Brewer's yard. */
const pub: MapPrimitive[] = [
  ...wallZ(-38, -72, -38, STOREY, 'brick', 0, [[-68, -60]]),
  ...wallZ(-15, -72, -38, STOREY, 'brick', 0, [[-68, -60]]),
  ...wallZ(-27, -71, -39, STOREY, 'brick', 0, [[-50, -42]]),
  ...wallX(-39, -37, -15, STOREY, 'brick', 0, [[-24, -16]]),
  ...wallX(-72, -37, -15, STOREY, 'brick'),
  span(-36, -30, -58, -48, LOW, 'cover'), // the bar
  deckSlab(-38, -14, -72, -38),
  span(-24, -18, -58, -46, 4, 'wallUp', UP), // chimney stack
  // Bridge over Brewer's yard.
  deckSlab(-48, -38, -72, -64),
  span(-48, -38, -72, -64, STOREY, 'brick'), // the brewhouse under it
  rail(-48, -38, -65, -64),
  screen(-38, -28, -39, -38),
  rail(-15, -14, -72, -39),
];

/** St Wren's school (the middle): x -6..18, z -72..-32. A stair block between the doors; lift in the north-west. */
const SCHOOL_LIFT: [number, number, number, number] = [-5.5, 1.5, -41.5, -34.5];
const school: MapPrimitive[] = [
  ...wallZ(-6, -72, -32, STOREY, 'brick', 0, [[-68, -60]]),
  ...wallZ(17, -72, -32, STOREY, 'brick', 0, [[-64, -56]]),
  ...wallX(-33, -5, 17, STOREY, 'brick', 0, [win(-4, 1), [8, 16]]),
  ...wallX(-72, -5, 17, STOREY, 'brick'),
  span(2, 8, -66, -50, STOREY, 'brick'), // stair block
  ...slab(-6, 18, -72, -32, 1, 'deck', STOREY, SCHOOL_LIFT),
  span(-6, 18, -72, -44, 4, 'roof', UP), // the roof over the back of the school (not floor)
  span(4, 10, -60, -54, 9, 'tower', 11), // bell cote on the ridge
  rail(-6, -5, -72, -33),
  rail(-6, 2, -33, -32),
  screen(12, 18, -33, -32),
  rail(17, 18, -72, -44),
  screen(17, 18, -44, -36),
  rail(17, 18, -36, -33),
  rail(1.5, 2.5, SCHOOL_LIFT[2], SCHOOL_LIFT[3]), // the lift shaft, beside the footbridge landing
];

/** The Coachworks (blue): x 40..64, z -72..-48. */
const COACH_LIFT: [number, number, number, number] = [41.5, 48.5, -71.5, -64.5];
const coach: MapPrimitive[] = [
  ...wallZ(40, -72, -48, STOREY, 'brick', 0, [[-62, -54]]),
  ...wallZ(63, -72, -48, STOREY, 'brick'),
  ...wallX(-49, 41, 63, STOREY, 'brick', 0, [[44, 52]]),
  ...wallX(-72, 41, 63, STOREY, 'brick'),
  span(50, 56, -62, -56, STOREY, 'brick'), // inspection bay
  ...slab(40, 64, -72, -48, 1, 'deck', STOREY, COACH_LIFT),
  pillar(55, -62, 6, 4, 'tank', UP), // water tank on the roof
  rail(40, 41, -72, -48),
  rail(41, 56, -49, -48),
  // Bridge over yard 4 to the garage roof.
  deckSlab(56, 64, -48, -36),
];

/** The Garage (blue): x 54..76, z -36..-14. */
const garage: MapPrimitive[] = [
  ...wallX(-36, 55, 75, STOREY, 'brick', 0, [[56, 64]]),
  ...wallZ(75, -36, -14, STOREY, 'brick', 0, [[-32, -24]]),
  ...wallZ(54, -36, -14, STOREY, 'brick', 0, [win(-34, -30)]),
  ...wallX(-15, 55, 75, STOREY, 'brick', 0, [[65, 73]]),
  span(58, 70, -28, -24, STOREY, 'brick'), // the car lift
  deckSlab(54, 76, -36, -14),
  screen(54, 55, -36, -28), // roof: cover over the corridor (a gap to shoot through)
  screen(54, 55, -22, -14),
  // Yard wall between blue's back lane and the street.
  span(76, 78, -14, 6, STOREY, 'brick'),
];

// ---- the bandstand and the footbridge (upper level, the middle) ----------------------------

const middle: MapPrimitive[] = [
  // Bandstand: a plinth at +7 against the hill and a deck over the sluice chamber.
  span(-6, 22, 0, 16, UP, 'deck'),
  deckSlab(-6, 12, CH.z0, CH.z1),
  rail(12, 22, 0, 1), // over the open end of the chamber
  rail(21, 22, 1, 2), // over the Brook reach (the bridge lands at z 2..10)
  rail(21, 22, 10, 16),
  screen(-5, 1, CH.z0 + 1, CH.z0 + 2), // cover on the deck: shielded south and west
  screen(-5, -4, CH.z0 + 2, -12),
  rail(-6, -5, CH.z0, CH.z1), // over the Mill reach
  rail(-5, 2, CH.z0, CH.z0 + 1), // over the street (the footbridge leaves at x 2..12)
  // The green (issue #94): a bank on the lower slope of Wren hill at +HALF, between the Mill reach
  // and the hill's face; up from High Street by Church lane (1 : 4), railed over the culvert.
  prism([[-46, 0], [-6, 0], [-6, 16], [-27, 16], [-46, 10]], HALF, 'bank'),
  rail(-46, -36.6, 0, 1, HALF),
  rail(-25.4, -7, 0, 1, HALF),
  ramp(-16.5, 12, 8, 21, UP - HALF, '+x', 'ramp', HALF), // red's way up, from the green (1 : 6)
  ramp(42, -8.5, 8, 21, UP, '+z'), // blue's way up, along the Brook reach from the square ...
  span(38, 46, 2, 10, UP, 'deck'), // ... to a landing ...
  deckSlab(22, 38, 2, 10), // ... and over the Brook reach
  rail(22, 38, 2, 3),
  rail(22, 46, 9, 10),
  rail(45, 46, 2, 9),
  // Footbridge from the bandstand over High Street to the school roof.
  deckSlab(2, 12, -32, CH.z0),
  rail(2, 3, -32, CH.z0),
  rail(11, 12, -32, CH.z0),
  screen(3, 7, -27, -26),
  screen(7, 11, -31, -30),
];

// ---- outline: Wren hill inside the bend, the back corners -----------------------------------

const outline: MapPrimitive[] = [
  cut(-100, 22, -46, 30, 16, -1, 'hill', 14), // the hill's south-west face over the mill yard
  span(-100, -46, 36, 72, 14, 'hill'),
  span(-58, -46, 0, 72, 14, 'hill'), // hill foot west of the green
  cut(-46, 10, -27, 16, 12, -1, 'hill', 14), // the hill's face behind the green
  span(-46, -27, 20, 72, 14, 'hill'),
  span(-27, -6, 16, 72, 14, 'hill'),
  pillar(-10, 44, 60, 18, 'hill'), // Wren hill
  span(-6, 22, 16, 72, 16, 'hill'), // behind the bandstand
  span(22, 56, 32, 72, 16, 'hill'), // north of the outfall
  cut(56, 58, 100, 66, 12, -1), // behind the north lane, on a slant
  span(56, 100, 68, 72, 12, 'wall'),
  span(66, 76, 34, 48, 12, 'wall'), // between the main gate and the north lane
  span(64, 100, -72, -36, 12, 'wall'), // south-east, behind the coachworks
  span(76, 84, -36, -30, 12, 'wall'),
  cut(76, -38, 100, -14, 20, 1), // blue's back lane, cut on the diagonal
];

// ---- traversal, rooms -------------------------------------------------------------------

const jumpPads: JumpPadDef[] = [
  { pos: [-43, 0, -52], target: [-32, UP, -52], stopOnLanding: true }, // Brewer's yard -> pub roof
  { pos: [86, 0, -18], target: [68, UP, -20], stopOnLanding: true }, // blue's back lane -> garage roof
];

const elevators: ElevatorDef[] = [
  { pos: [-55, 0, -55], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Terrace
  { pos: [-2, 0, -38], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // school
  { pos: [45, 0, -68], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // coachworks
];

const room = (name: string, x0: number, x1: number, z0: number, z1: number, openings: InteriorDef['openings'], front: InteriorDef['front'] = '+z'): InteriorDef => ({ name, floors: 2, min: [x0, z0], max: [x1, z1], top: STOREY, front, roof: 'flat', openings });
const overhead = (name: string, x0: number, x1: number, z0: number, z1: number, base = 0, top = STOREY): InteriorDef => ({ name, floors: 0, base, min: [x0, z0], max: [x1, z1], top, front: '+x', roof: 'flat', openings: [] });
const interiors: InteriorDef[] = [
  room('The Terrace', -74, -48, -72, -38, [
    { face: '-x', from: -68, to: -60, kind: 'door' },
    { face: '+x', from: -68, to: -60, kind: 'door' },
    { face: '+z', from: -73, to: -65, kind: 'door' },
  ]),
  room('Wren & Anchor', -38, -14, -72, -38, [
    { face: '-x', from: -68, to: -60, kind: 'door' },
    { face: '+x', from: -68, to: -60, kind: 'door' },
    { face: '+z', from: -24, to: -16, kind: 'door' },
  ]),
  room("St Wren's school", -6, 18, -72, -32, [
    { face: '-x', from: -68, to: -60, kind: 'door' },
    { face: '+x', from: -64, to: -56, kind: 'door' },
    { face: '+z', from: 8, to: 16, kind: 'door' },
    { face: '+z', from: -4, to: 1, kind: 'window' },
  ]),
  room('Coachworks', 40, 64, -72, -48, [
    { face: '-x', from: -62, to: -54, kind: 'door' },
    { face: '+z', from: 44, to: 52, kind: 'door' },
  ]),
  room('Garage', 54, 76, -36, -14, [
    { face: '-z', from: 56, to: 64, kind: 'door' },
    { face: '+x', from: -32, to: -24, kind: 'door' },
    { face: '+z', from: 65, to: 73, kind: 'door' },
    { face: '-x', from: -34, to: -30, kind: 'window' },
  ]),
  { name: 'Church lane underpass', floors: 1, base: PIT, min: [-36, W1.z0], max: [-26, W1.z1], top: -1, front: '-x', roof: 'flat', openings: [] },
  overhead('Sluice chamber', CH.x0, 12, CH.z0, CH.z1, PIT, STOREY),
  overhead('Reach bridge', 22, 38, 2, 10, PIT, STOREY),
  overhead('Footbridge', 2, 12, -32, CH.z0),
  overhead("Brewer's bridge", -48, -38, -72, -64),
  overhead('Coach bridge', 56, 64, -48, -36),
];

const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const WRENFIELD2: MapDef = {
  id: 'wrenfield2',
  name: 'Wrenfield',
  theme: 'town',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [
    ...sunkenGround(W, D, pits, 'floor', 'pitFloor'),
    ...shell,
    ...culvert,
    ...bases,
    ...street,
    ...terrace,
    ...pub,
    ...school,
    ...coach,
    ...garage,
    ...middle,
    ...outline,
  ],
  spawns: {
    red: [P(-90, 0, RZ), P(-90, 0, RZ - 5), P(-90, 0, RZ + 5), P(-93, 0, RZ - 9), P(-93, 0, RZ + 9)],
    blue: [P(90, 0, BZ), P(90, 0, BZ + 5), P(90, 0, BZ - 5), P(93, 0, BZ + 9), P(93, 0, BZ - 9)],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: P(-90, 0, RZ), blue: P(90, 0, BZ) },
  batteries: { red: P(-96, 0, RZ), blue: P(96, 0, BZ) },
  bombSpawns: { red: P(-96, 0, -12), blue: P(96, 0, 44) },
  // Each target stands just behind the screen inside its base's south gate, at the screen's wall end
  // (issue #157: red's stood on the gate side of its screen, in the attackers' view and out of the
  // defenders', and Bomb Squad leaned 61 : 39 to blue).
  bombTargets: { red: P(-93, 0, -40), blue: P(90, 0, 18) },
  pickups: [
    P(-56, 0, -45), // Terrace, east room
    P(-20, 0, -56), // pub, east room
    P(12, 0, -42), // school front
    P(52, 0, -66), // coachworks
    P(62, 0, -18), // garage
    P(7, UP, -24), // footbridge
    P(-31, PIT, -7), // under Church lane
    P(31, PIT, 4), // Brook reach
    P(-60, 0, -32), // High Street west
    P(44, 0, -24), // corridor
    P(-20, HALF, 4), // the green
    P(72, 0, 54), // north lane
  ],
  jumpPads,
  elevators,
  // The footbridge and the bandstand perches stand in the middle band (|x| <= 6, its edge
  // included; ai/perches.ts), so both teams' bots use them (issue #157: at x 7 and 10 only blue's
  // could, and in King of the Yard blue sent two of five up while red held the point with all five).
  perches: [P(6, UP, -24), P(6, UP, 8), P(-60, UP, -60), P(52, UP, -60)],
  interiors,
  props: [],
  // King of the Yard: High Street at the west edge of the Square, just east of the footbridge, by
  // the school door (94% floor; red 12.0 s, blue 11.6 s). Blue's ground edge of 0.4 s answers red's
  // 0.8 s to the footbridge and the bandstand, where both teams' overlookers go (issue #157: at
  // (12, 0, -30), 0.0 s apart, red won 55% of side-swapped pairs, at (14, 0, -30) 53.5%).
  holdPoint: { pos: P(14, 0, -30), radius: 8 },
  fairness: {
    contested: [
      { name: 'footbridge', pos: P(7, UP, -24) },
      { name: 'bandstand', pos: P(10, UP, 6) },
      { name: 'under the bridge', pos: P(10, 0, -26) },
      { name: 'school front', pos: P(12, 0, -42) },
      { name: 'school hall', pos: P(12, 0, -68) },
      { name: 'sluice chamber', pos: P(5, PIT, -14) },
    ],
    entrances: {
      red: [
        { name: 'main gate', pos: P(-76.5, 0, RZ) },
        { name: 'north gate', pos: P(-90, 0, -8.5) },
        { name: 'south gate', pos: P(-88, 0, -48.5) },
      ],
      blue: [
        { name: 'main gate', pos: P(76.5, 0, BZ) },
        { name: 'north gate', pos: P(88, 0, 47.5) },
        { name: 'south gate', pos: P(86, 0, 6.5) },
      ],
    },
  },
  areas: WRENFIELD2_AREAS,
  palette: {
    sky: '#c3cfd9',
    fog: '#d3d8dc',
    fogNear: 130,
    fogFar: 400,
    ambient: '#8a8f94',
    hemiGround: '#70766a',
    sun: '#fff4e2',
    sunIntensity: 2.4,
    sunDir: [-0.4, 1, 0.4],
    materials: {
      floor: '#b9bdb4',
      pitFloor: '#9a8fc8',
      road: '#a7aaa3',
      wall: '#5f665e',
      hill: '#7f9a6a',
      bank: '#93ad78',
      dock: '#4f544d',
      wallRed: '#c47a70',
      wallBlue: '#6f8fc4',
      wallMid: '#8d939b',
      wallUp: '#d9a24e',
      brick: '#c9b9a0',
      tower: '#a08c78',
      roof: '#9b6b5a',
      tank: '#7a8288',
      deck: '#e3b25c',
      trim: '#ece8de',
      cover: '#9aa0a8',
      ramp: '#58b88e',
      lift: '#f2cc3a',
      water: '#6fa7c9',
      baseRed: '#d9534f',
      baseBlue: '#4f7fd9',
    },
  },
};
