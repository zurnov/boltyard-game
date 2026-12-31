// Map 8 — Drydock: the rework of Orbital Drydock as a large, NON-mirrored map.
//
// 208 x 144 m bounds, 5v5, five floor heights: the keel trench at -7 m, the loading apron at
// -3.5 m, the bay floor at 0 m, galleries and the crane bridge at +7 m, the ship's deck at +10 m
// (the map's own two: the apron and the deck, issue #94). Red base on -X, blue on +X. An orbital
// cargo bay with a ship hull in its cradle on the centre line. The two halves are different places of the same
// worth; fairness is measured (MapDef.fairness, sim/nav/measure.ts), not mirrored. Rules:
// research/map-building-guide.md.
//
// The shape: not a box. The bay is a hall (x ±83) with its corners cut on the diagonal; the two
// bases sit in docking arms that stick out of its ends (x ±83..104, z ±27), each with two small
// side airlocks for its side gates. The north half (the berth) is the wide bay; the south half
// (the yard) is narrower: on red's side a long diagonal cut runs from the arm to the south
// gallery, on blue's side the Fuel farm (a tank on its edge) pushes in. Everything outside is
// out-of-bounds mass (material `wall`).
//
// "The long-range map": three lanes, each with one idea.
//
//   North berth (z 14..54) — OPEN AND LONG. A wide hangar floor between the hull and the north
//     gallery, with two deliberate ground-level sight lines (the map's identity): the Hull road
//     (z 14..22 along the hull's north side, a 9 m mass at each end) and the Gallery road
//     (z 42..54 under the gallery edge; red's gallery ramp and blue's end mass close it). Cover:
//     4 m container stacks and two 9 m container towers, set at an angle to the lanes.
//     Landmark: the crane bridge crossing overhead. Under it the berth's middle is the LOADING
//     APRON, sunk half a storey (-3.5, issue #94; the hold point): down a wide 1 : 4 slope from the
//     Gallery road (across the berth, not along it), a 1 : 3 ramp from each side, or over the edge
//     from the Hull road, which stays street along the hull.
//   Keel tunnel (under the hull) — SHORT, SUNK AND BLIND. The hull (10 m, x -34..34, z ±14)
//     lies east-west in its cradle; under it the service trench at -7 m is the shortest way
//     between the teams. Red's half runs straight from its ramp to the Midship chamber; blue's
//     half doglegs (its ramp enters 6 m further north). The chamber (x ±7, z ±12) has the Keel
//     block on the axis: it closes the line along the tunnel, the ways round it pass north and
//     south. The Hatch: the chamber opens south into a well in the yard (x ±13, z -29..-12,
//     6 m deep) with two pads that throw robots out sideways into the yard; robots drop in over
//     its east and west edges (a coaming rails the yard side).
//   South yard (z -14..-50/-62) — THE CONTAINER MAZE. Long container rows set on the diagonal
//     (they break lines in two directions at once) and a few 4 m stacks, passages >= 9 m. Ways
//     through: the Hull alley (north, around the blockers at each end), the Bridge foot (the
//     junction under the bridge south of the well), the south way past the gallery ramps. A
//     coolant spill (slow) lies on an optional short cut on red's side.
//   Upper level (+7): the North gallery along the north wall (control rooms with windows: red's
//     Harbour office, blue's Traffic control; a ramp up from the berth on each team's side), the
//     South gallery against the south wall (ramps up from each end: red's from the west, blue's
//     from the east, both arriving on the bridge landing), and the ONE crane bridge at x -5..5
//     joining them over the hull. Where it crosses the hull it runs through the Saddle, a notch
//     whose 3 m sides make the crane cab: the contested high ground, open north and south.
//   The ship's deck (+10, a reachable roof since 2026-11-13): the bow deck (rising to the
//     forecastle, +13) is blue's high ground, the stern deck (round the deckhouse) red's; each is
//     reached by two jump pads on its own team's half (Hull road and Hull alley) and left by the
//     3 m drop onto the Saddle; railed along the sides.
//   Halves: red's home ground has the Customs house (two storeys, lift, roof deck); red's north
//     gate leads into it from the base. Blue's has the Fuel depot: the Pump room (one storey,
//     roof deck reached by a pad from the courtyard), into which blue's south gate leads, and
//     the tank farm.
//   Connectors: on each team's side the courtyard in front of the mid gate joins all three
//     lanes (berth, trench ramp, yard); in the middle, on the centre line, the crane bridge
//     (upper) and the Hatch (trench <-> yard).
//   Bases: three ground gates each (mid gate behind a baffle, a side gate north and south),
//     screens inside the side gates, camera bay behind the spawns. No upper entrance.
//
// Numbers follow the Foundry blockout (robot Ø 1.8 m, top 3.2 m): doors and passages >= 8 m
// (>= 9 m beside diagonal edges), ceilings >= 6 m clear, storey 7 m, ramps 1 : 3 (the apron's slope
// 1 : 4), lifts 6 x 6 m.
// Sight lines are broken only by masses of 7 m or more; 4 m stacks hide a robot but the camera
// sees over them.

import type { Vec3 } from '../types';
import { arenaWalls, block, decal, pillar, ramp, slab, span, sunkenGround, wallX, wallZ, type Gap, type Pit } from './kit';
import { DRYDOCK2_AREAS } from './drydock2.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 208;
const D = 144;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/**
 * The keel trench. -7 since the camera change of 2026-11-13: the Keel tunnel gets 6 m clear under
 * the hull, like the halls, so the closer camera keeps its full boom there.
 */
const PIT = -7;
/** Ramp from the trench to the bay floor, 1 : 3. */
const PIT_RAMP = -PIT * 3;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
/** Out-of-bounds masses. */
const OOB = 10;
/** Hull top: 3 m above the bridge deck, so the Saddle's sides are the crane cab's walls. */
const HULL_TOP = UP + 3;
/** Container stack: hides a robot, the camera sees over it. */
const STACK = 4;
const PARAPET = 1.2;
const COOLANT = { slow: 0.35 };

type XZ = [number, number];
const win = (a: number, b: number): Gap => ({ from: a, to: b, sill: 1.2, lintel: 3.6 });
/** Window slot in a 3 m upper-floor wall. */
const slot = (a: number, b: number): Gap => ({ from: a, to: b, sill: 1.2, lintel: 2.6 });
/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on the upper floor. */
const rail = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', UP);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'cargo'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/** Out-of-bounds mass (axis-aligned). */
const out = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, OOB, 'wall');
/**
 * Cover on the upper floor: a 3 m wall, the least that hides a robot. Upper cover shields from
 * one or two sides, never all round, and every sheltered spot keeps two ways out.
 */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);
/** A rotated mass from point a to point b (its long axis), `width` across. */
function bar(a: XZ, b: XZ, width: number, h: number, mat: string): MapPrimitive {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  return block((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, width, Math.hypot(dx, dz), h, mat, 0, { rotY: (Math.atan2(dx, dz) * 180) / Math.PI });
}
/**
 * Diagonal out-of-bounds cut: one rotated mass whose inner face is the line a–b and which
 * covers everything between that line and `corner` (a corner of the bounds).
 */
function cut(a: XZ, b: XZ, corner: XZ): MapPrimitive {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  let nx = -dz / len;
  let nz = dx / len;
  const dc = (corner[0] - a[0]) * nx + (corner[1] - a[1]) * nz;
  if (dc < 0) {
    nx = -nx;
    nz = -nz;
  }
  const t = Math.abs(dc) + 1;
  return block((a[0] + b[0]) / 2 + (nx * t) / 2, (a[1] + b[1]) / 2 + (nz * t) / 2, t, len, OOB, 'wall', 0, { rotY: (Math.atan2(dx, dz) * 180) / Math.PI });
}
/**
 * Battlement along x on a deck edge (the 1 m strip z0..z1): 4 m screens every 10 m from
 * `start`, parapet in the gaps.
 */
function battlementX(x0: number, x1: number, z0: number, z1: number, start: number): MapPrimitive[] {
  const res: MapPrimitive[] = [];
  let x = x0;
  for (let m = start; m < x1; m += 10) {
    const a = Math.max(x0, m);
    const b = Math.min(x1, m + 4);
    if (b <= a) continue;
    if (a > x) res.push(rail(x, a, z0, z1));
    res.push(screen(a, b, z0, z1));
    x = b;
  }
  if (x < x1) res.push(rail(x, x1, z0, z1));
  return res;
}

// ---- ground: the bay floor with the keel trench and the hatch well ------------------------

/** Red's half of the trench, straight; its ramp runs from x -52 (top) to -31. */
const TRENCH_A = { x0: -52, x1: -7, z0: -6, z1: 4 };
/** Blue's half: a dogleg — B1 from the chamber, then B2 (6 m further north) with the ramp. */
const TRENCH_B1 = { x0: 7, x1: 26, z0: -6, z1: 4 };
const TRENCH_B2 = { x0: 16, x1: 52, z0: 0, z1: 10 };
/** Midship chamber under the Saddle, where the two halves meet. */
const CHAMBER = { x0: -7, x1: 7, z0: -13, z1: 13 };
/** The Hatch: a well south of the hull, open to the sky from z -14. */
const WELL = { x0: -13, x1: 13, z0: -29, z1: -12 };
/**
 * The loading apron (issue #94): the berth's middle, under the crane bridge, sunk half a storey
 * (-3.5) and the hold point's floor. Down by a wide 1 : 4 slope from the Gallery road (APRON_N,
 * running south: across the berth, not along it) and a 1 : 3 ramp from each side (APRON_W,
 * APRON_E); in over any edge from the Hull road. The Hull road along the hull stays street.
 */
const HALF = 3.5;
const APRON = { x0: -10, x1: 10, z0: 22, z1: 36 };
const APRON_N = { x0: APRON.x0, x1: APRON.x1, z0: APRON.z1, z1: APRON.z1 + HALF * 4 };
const APRON_W = { x0: APRON.x0 - HALF * 3, x1: APRON.x0, z0: 26, z1: 34 };
const APRON_E = { x0: APRON.x1, x1: APRON.x1 + HALF * 3, z0: 24, z1: 32 };
const pits: Pit[] = [
  ...[TRENCH_A, TRENCH_B1, TRENCH_B2, CHAMBER, WELL].map((p) => ({ ...p, floor: PIT })),
  ...[APRON, APRON_N, APRON_W, APRON_E].map((p) => ({ ...p, floor: -HALF })),
];

// ---- the outline: out-of-bounds masses -------------------------------------------------------

const outline: MapPrimitive[] = [
  // North-west: red's north airlock (x -98..-83, z 27..40) stays open; the corner is cut.
  out(-104, -98, 27, 72),
  out(-98, -64, 40, 54),
  out(-98, -83, 54, 72),
  cut([-83, 40], [-40, 72], [-83, 72]),
  // South-west: red's south airlock (z -40..-27); the long cut runs to the south gallery.
  out(-104, -98, -72, -27),
  out(-98, -83, -72, -40),
  cut([-83, -37], [-40, -62], [-83, -72]),
  // North-east: blue's north airlock (x 83..98, z 27..40); a steeper corner cut.
  out(98, 104, 27, 72),
  out(66, 98, 40, 54),
  out(83, 98, 54, 72),
  // The Service bay: blue's courtyard mouth to the berth narrows to x 57..66.
  out(66, 83, 14, 27),
  cut([83, 40], [45, 72], [83, 72]),
  // South-east: blue's south airlock (z -46..-27) and the Fuel farm, a tank on its edge.
  out(98, 104, -72, -27),
  out(83, 98, -72, -46),
  out(30, 83, -72, -62),
  out(46, 83, -62, -48),
  pillar(62, -48, 14, OOB, 'tank'),
  pillar(72, -57, 12, OOB + 2, 'tank'),
];

// ---- bases ------------------------------------------------------------------------------

const bases: MapPrimitive[] = [
  // Red yard x -104..-83, z ±26: mid gate east (behind the baffle), side gates north and south
  // into the airlocks. East wall split at z 14: its north piece is also the Customs house's
  // west wall (cut away with the house while the camera's robot is inside).
  ...wallZ(-83, -27, 27, STOREY, 'wallRed', 0, [[-4, 4], [14, 14]]),
  ...wallX(26, -104, -83, STOREY, 'wallRed', 0, [[-98, -90]]),
  ...wallX(-27, -104, -83, STOREY, 'wallRed', 0, [[-96, -88]]),
  decal(-102, -86, -12, 12, 'baseRed'),
  span(-100, -88, 15, 17, STOREY, 'wallRed'),
  span(-98, -86, -17, -15, STOREY, 'wallRed'),
  tall(-74, -71, -9, 9, 'wallRed'),
  // Blue yard x 83..104. Split at z -16: the south piece is also the Pump room's east wall.
  ...wallZ(82, -27, 27, STOREY, 'wallBlue', 0, [[-4, 4], [-16, -16]]),
  ...wallX(26, 83, 104, STOREY, 'wallBlue', 0, [[85, 93]]),
  ...wallX(-27, 83, 104, STOREY, 'wallBlue', 0, [[86, 94]]),
  decal(86, 102, -12, 12, 'baseBlue'),
  span(86, 98, 15, 17, STOREY, 'wallBlue'),
  span(88, 100, -17, -15, STOREY, 'wallBlue'),
  tall(71, 74, -10, 6, 'wallBlue'),
];

// ---- the hull, its cradle and the keel trench --------------------------------------------
//
// The ship's deck is a roof robots drive on (2026-11-13). Both halves of the hull top are floor at
// +10 (pieces marked `roofFloor`): each half of the ship is its own place, the bow an open hatch
// deck rising to the forecastle, the stern a deck round the deckhouse. The floor seen from the two
// decks together is 48 % red half / 52 % blue (the bow deck alone: 45 / 55).
//
// The way up is jump pads only (owner: "dont use ramps use jump pads it will be easier"; the
// first version had a 1 : 3 ramp from the Saddle into each half). Decision, measured (see
// tests/roofs.drydock2.test.ts): with no ramps a robot can drop from a deck to the Saddle but not
// climb back, so the decks can no longer be contested from the centre; each is its own team's
// high ground over its own half: the stern deck red's, the bow deck blue's. Two pads per deck,
// both on the owners' half, so a deck is never a one-entrance trap: one from the Hull road
// (x -40 / 38, z 21 / 20) and one from the Hull alley (x ±37, z -21). Owners reach their deck in about
// 9.6 s (red) and 9.1 s (blue); the enemy only by walking into the owners' half to the same pads,
// 8 s or more later. No pad on the Saddle: it would make the decks contested again and turn the
// Saddle into a lift to both, and the two rules cannot both hold.
//
//   Bow (east):   main deck x 5..22 at +10; the forecastle a 1 : 3 slope x 22..31 (to +13) over
//                 z ±9 and a flat x 31..33; the breakwater x 33..34 (3 m over the forecastle)
//                 closes the bow, so nothing on deck looks into blue's courtyard. Cover: the
//                 hatch coaming (2.2 m), the winch house (3 m), the capstan (2.2 m).
//   Stern (west): deck x -34..-5 at +10 round the deckhouse (x -29..-17, z ±8, 4.2 m); the
//                 poop x -34..-32 (3 m) closes the stern (red's courtyard out of sight).
//   Ways down:    the Saddle edges (3 m onto the bridge deck at +7, a bot route) and the
//                 forecastle's sides (0..3 m). Bulwarks along both sides (1.5 m; 2.2 m on the
//                 north side amidships, so the hold ring stays out of sight): no 10 m drop.
//   Hold ring:    its centre (0, 29), on the loading apron, is 17 m from the nearest deck point
//                 (5, 13), its edge 9 m; the hull side and the waist bulwark hide its floor from every deck point.
const DECK = HULL_TOP;
const ROOF = { roofFloor: true } as const;
/** Forecastle: slope x0..x1 (DECK -> top) over z ±z, flat x1..x2; the breakwater x2..34. */
const FOC = { x0: 22, x1: 31, x2: 33, z: 9, top: DECK + 3 };
const STERN_HOUSE = { x0: -29, x1: -17, z: 8, h: 4.2 };
const POOP = -32;
/** Bulwark height along the hull sides: 1.5 m, a parapet (hides nothing, stops nobody shooting down). */
const BULWARK = 1.5;
/**
 * The north bulwark amidships (x ±5..27, the part within 30 m of the hold ring) stands 2.2 m: a
 * robot at it sees nothing of the ring below (a 1.5 m rail there still shows the ring's far half).
 */
const WAIST = 27;
const WAIST_H = 2.2;
const ship: MapPrimitive[] = [
  span(5, 34, -14, 14, DECK + 1, 'hull', -1, ROOF),
  ramp((FOC.x0 + FOC.x1) / 2, 0, 2 * FOC.z, FOC.x1 - FOC.x0, FOC.top - DECK, '+x', 'hull', DECK, ROOF),
  span(FOC.x1, FOC.x2, -FOC.z, FOC.z, FOC.top - DECK, 'hull', DECK, ROOF),
  span(FOC.x2, 34, -14, 14, FOC.top + 3 - DECK, 'hull', DECK),
  span(16, 21, -5, 5, 2.2, 'hatch', DECK),
  span(9, 12, 7, 10, 3, 'winch', DECK),
  pillar(10, -9, 2.6, 2.2, 'winch', DECK),
  span(5, WAIST, 13, 14, WAIST_H, 'bulwark', DECK),
  span(WAIST, FOC.x2, 13, 14, BULWARK, 'bulwark', DECK),
  span(5, FOC.x2, -14, -13, BULWARK, 'bulwark', DECK),
  span(-34, -5, -14, 14, DECK + 1, 'hull', -1, ROOF),
  span(STERN_HOUSE.x0, STERN_HOUSE.x1, -STERN_HOUSE.z, STERN_HOUSE.z, STERN_HOUSE.h, 'deckhouse', DECK),
  span(-34, POOP, -14, 14, 3, 'hull', DECK),
  span(POOP, -WAIST, 13, 14, BULWARK, 'bulwark', DECK),
  span(-WAIST, -5, 13, 14, WAIST_H, 'bulwark', DECK),
  span(POOP, -5, -14, -13, BULWARK, 'bulwark', DECK),
];

const keel: MapPrimitive[] = [
  // Hull: x -34..34, z -14..14, from the trench ceiling (-1) to 10 m, notched by the Saddle;
  // its top is the ship's deck (above).
  ...ship,
  // The Saddle: the bridge deck across the hull (top at UP), over the Midship chamber.
  span(-5, 5, -14, 14, UP + 1, 'deck', -1),
  // Cradle blocks beside the open trench ramps, as tall as the hull (they close the upper
  // lines from gallery to gallery past the hull's ends).
  span(-52, -34, 4, 14, HULL_TOP, 'hull'),
  span(-52, -34, -14, -6, HULL_TOP, 'hull'),
  span(34, 52, 10, 14, HULL_TOP, 'hull'),
  span(34, 52, -14, 0, HULL_TOP, 'hull'),
  // The Keel block in the Midship chamber: closes the line along the trench; ways round it
  // north and south (8 m each), the south one past the Hatch.
  span(-3, 3, -5, 5, -1 - PIT, 'hull', PIT),
  // Hatch coaming: a 1.2 m rim on the well's south edge (the yard side). The drop into the well
  // is from its east and west edges; the coaming also stops the battle camera hanging over the
  // yard behind a robot in the well with the rim between them.
  span(-13, 13, -30, -29, PARAPET, 'trim'),
  // Trench ramps (top at the outer end).
  ramp(TRENCH_A.x0 + PIT_RAMP / 2, -1, 10, PIT_RAMP, -PIT, '-x', 'ramp', PIT),
  ramp(TRENCH_B2.x1 - PIT_RAMP / 2, 5, 10, PIT_RAMP, -PIT, '+x', 'ramp', PIT),
];

// ---- upper level: north gallery, south gallery, the crane bridge -------------------------

/** Control room on the north gallery, x0..x1 (walls included), doors at alternate ends. */
function controlRoom(x0: number, x1: number, westDoorSouth: boolean, windows: Gap[]): MapPrimitive[] {
  const south: Gap = [55, 63];
  const north: Gap = [64, 72];
  return [
    ...wallX(54, x0, x1, 3, 'wallUp', UP, windows),
    ...wallZ(x0, 55, 72, 3, 'wallUp', UP, [westDoorSouth ? south : north]),
    ...wallZ(x1 - 1, 55, 72, 3, 'wallUp', UP, [westDoorSouth ? north : south]),
  ];
}

const upper: MapPrimitive[] = [
  // North gallery along the north wall, z 54..72 (its ends run into the corner cuts).
  span(-66, 70, 54, 72, UP, 'deck'),
  // Ramps up from the berth: red's at x -64..-56 (it also ends the Gallery road), blue's at
  // x 58..66 beside the blue end mass.
  ramp(-60, 43.5, 8, 21, UP, '+z'),
  ramp(62, 43.5, 8, 21, UP, '+z'),
  // Harbour office (red side) and Traffic control (blue side): the gallery runs through them.
  ...controlRoom(-40, -24, true, [slot(-38, -34), slot(-30, -26)]),
  ...controlRoom(24, 40, false, [slot(26, 30), slot(34, 38)]),
  // Cross screens on alternate sides of the gallery between the rooms.
  screen(-15, -14, 63, 72),
  screen(14, 15, 55, 64),
  // Gallery edge: battlements, open where the ramps and the bridge arrive.
  ...battlementX(-56, -40, 54, 55, -52),
  ...battlementX(-24, -5, 54, 55, -20),
  ...battlementX(5, 24, 54, 55, 10),
  ...battlementX(40, 58, 54, 55, 46),
  // South gallery: a strip against the south wall (x -40..30) and the bridge landing (x ±9).
  // Red's ramp rises east from x -30, blue's west from x 30; both arrive on the landing.
  span(-40, 30, -72, -62, UP, 'deck'),
  rail(-40, -39, -72, -62),
  span(-9, 9, -62, -54, UP, 'deck'),
  ramp(-19.5, -58, 8, 21, UP, '+x'),
  ramp(19.5, -58, 8, 21, UP, '-x'),
  screen(-24, -23, -72, -66),
  screen(22, 23, -72, -66),
  // Crane bridge x -5..5: north span (berth), the Saddle (on the hull), south span (yard).
  deckSlab(-5, 5, 14, 54),
  deckSlab(-5, 5, -54, -14),
  // Cross screens on alternate sides (4 m to pass): no straight run along the bridge.
  screen(-5, 1, 28, 29),
  screen(-1, 5, 40, 41),
  screen(-1, 5, -36, -35),
  screen(-5, 1, -48, -47),
  // Rails over the hatch well (a 13 m drop otherwise) and the coaming.
  rail(-5, -4, -31, -14),
  rail(4, 5, -31, -14),
];

// ---- red's home ground: the Customs house -------------------------------------------------

/**
 * Customs house x -83..-64, z 14..32 (its west wall is red's base wall). The lift stands against
 * the west wall in the north-west corner (x -82..-76, z 24..30; the 1 m slot behind it, under the
 * north wall, is too narrow for a robot), off every way through the house: south door -> east
 * door (red's fastest way to the berth) and north door -> south door. Inside the east door, where
 * it stood before, its shaft closed the door 9 s in 12 and red's opening rush waited for it
 * (issue 147); the east door sits on red's line from the south door. Further south along the
 * west wall the lift would be in the near shadow cascade at red's spawn (over the shadow budget).
 */
const CUSTOMS_LIFT_AT: [number, number] = [-79, 27];
/** The roof's lift hole: the platform plus 0.5 m each side, cut back to the west wall's inner face. */
const CUSTOMS_LIFT: [number, number, number, number] = [Math.max(-82, CUSTOMS_LIFT_AT[0] - 3.5), CUSTOMS_LIFT_AT[0] + 3.5, CUSTOMS_LIFT_AT[1] - 3.5, CUSTOMS_LIFT_AT[1] + 3.5];
/** The east door (z from, to): the house's way out to the berth. */
const CUSTOMS_EAST_DOOR: [number, number] = [20, 28];
const customs: MapPrimitive[] = [
  ...wallZ(-83, 27, 32, STOREY, 'wallRed'),
  ...wallZ(-65, 14, 32, STOREY, 'wallRed', 0, [CUSTOMS_EAST_DOOR]),
  ...wallX(14, -82, -65, STOREY, 'wallRed', 0, [[-79, -71], win(-69, -66)]),
  ...wallX(31, -82, -65, STOREY, 'wallRed', 0, [win(-80, -77), [-76, -68]]),
  ...slab(-83, -64, 14, 32, 1, 'deck', STOREY, CUSTOMS_LIFT),
  // Roof deck: rails on the edges, a corner hideout over the courtyard (shielded south and east).
  rail(-83, -82, 14, 32),
  rail(-72, -64, 31, 32),
  screen(-72, -64, 14, 15),
  screen(-65, -64, 15, 20),
  rail(-65, -64, 20, 31),
  rail(-81, -72, 14, 15),
];

// ---- blue's home ground: the Fuel depot ---------------------------------------------------

const depot: MapPrimitive[] = [
  // Pump room x 64..83, z -34..-16 (its east wall is blue's base wall): doors north (courtyard),
  // west (yard), south.
  ...wallX(-17, 64, 82, STOREY, 'wallBlue', 0, [[68, 76]]),
  ...wallX(-34, 64, 82, STOREY, 'wallBlue', 0, [win(66, 69), [72, 80]]),
  ...wallZ(64, -33, -17, STOREY, 'wallBlue', 0, [[-30, -22]]),
  span(82, 83, -34, -27, STOREY, 'wallBlue'),
  deckSlab(64, 83, -34, -16),
  // Roof deck: a screen toward the courtyard (north); the pad lands mid-roof.
  screen(64, 83, -17, -16),
  // West edge: two screens, open gaps between them (the ways down into the yard). South and
  // east edges railed (the pad lands heading south; east is the base wall top).
  screen(64, 65, -34, -30),
  screen(64, 65, -26, -22),
  rail(65, 83, -34, -33),
  rail(82, 83, -33, -17),
  // Inside: a pump block (no door-to-door line north -> south).
  span(70, 78, -27, -23, STOREY, 'machine'),
];

// ---- north berth ---------------------------------------------------------------------------

const berth: MapPrimitive[] = [
  // Masses that end the two long lanes: the Hull road (z 14..22) between the red end mass
  // (east of red's way out of the courtyard, x -64..-56) and the blue one; the Gallery road
  // (z 42..54) between red's gallery ramp and the blue end mass.
  tall(-56, -50, 14, 22),
  tall(52, 57, 14, 21),
  tall(48, 58, 40, 54),
  // Container towers (9 m) set at an angle to the lanes.
  block(-38, 31, 12, 12, TALL, 'cargo', 0, { rotY: 30 }),
  // (the east one 5 m east of where it stood: room past the apron's east ramp, issue #94)
  block(33, 35, 12, 12, TALL, 'cargo', 0, { rotY: -20 }),
  // Stacks (4 m). (The two beside the apron moved north for its side ramps, the middle one
  // made way for the apron: issue #94.)
  block(-22, 44, 9, 6, STACK, 'container', 0, { rotY: 45 }),
  block(17, 45, 9, 6, STACK, 'container', 0, { rotY: -35 }),
  block(46, 25, 8, 6, STACK, 'container', 0, { rotY: 60 }),
  // The loading apron's ways down, each in its notch: the wide slope from the Gallery road, the
  // side ramps (red's a little north of blue's).
  ramp(0, APRON_N.z0 + (HALF * 4) / 2, APRON_N.x1 - APRON_N.x0, HALF * 4, HALF, '+z', 'ramp', -HALF),
  ramp(APRON_W.x0 + (HALF * 3) / 2, (APRON_W.z0 + APRON_W.z1) / 2, APRON_W.z1 - APRON_W.z0, HALF * 3, HALF, '-x', 'ramp', -HALF),
  ramp(APRON_E.x1 - (HALF * 3) / 2, (APRON_E.z0 + APRON_E.z1) / 2, APRON_E.z1 - APRON_E.z0, HALF * 3, HALF, '+x', 'ramp', -HALF),
];

// ---- south yard: the container maze --------------------------------------------------------

const yard: MapPrimitive[] = [
  // Red half: a long row from the diagonal cut toward the courtyard, the Hull alley blocker off
  // the hull, a row by the bridge foot that bends onto the gallery ramp.
  bar([-79, -54], [-55, -30], 8, TALL, 'cargo'),
  bar([-41, -12], [-47, -32], 8, TALL, 'cargo'),
  bar([-30, -36], [-22, -44], 8, TALL, 'cargo'),
  // ... bending south onto the side of red's gallery ramp: no line along the ramps' front.
  tall(-25, -19, -54, -44),
  // Coolant spill on the short cut between the red rows.
  decal(-46, -36, -48, -38, 'coolant', 0, COOLANT),
  // Blue half: the Hull alley blocker, two rows on the other diagonal, a stack.
  bar([42, -12], [49, -30], 9, TALL, 'cargo'),
  bar([22, -36], [31, -45], 8, TALL, 'cargo'),
];

// ---- traversal, rooms -----------------------------------------------------------------------

const jumpPads: JumpPadDef[] = [
  { pos: [-8, PIT, -22], target: [-25, 0, -22], stopOnLanding: true }, // hatch, west pad
  { pos: [8, PIT, -22], target: [25, 0, -22], stopOnLanding: true }, // hatch, east pad
  { pos: [64, 0, -8], target: [70, UP, -27], stopOnLanding: true }, // blue courtyard -> pump room roof
  // The ship's deck, pads only: red's half onto the stern deck, blue's onto the bow deck, one from
  // the Hull road and one from the Hull alley each (landing in the side passages, the deckhouse /
  // the forecastle's side ahead; apex 5 clears the bulwark).
  { pos: [-40, 0, 21], target: [-24, DECK, 11], apex: 5, stopOnLanding: true },
  { pos: [-37, 0, -21], target: [-21, DECK, -10.5], apex: 5, stopOnLanding: true },
  { pos: [38, 0, 20], target: [26, DECK, 11], apex: 5, stopOnLanding: true },
  { pos: [37, 0, -21], target: [25, DECK, -11], apex: 5, stopOnLanding: true },
];

const elevators: ElevatorDef[] = [
  { pos: [CUSTOMS_LIFT_AT[0], 0, CUSTOMS_LIFT_AT[1]], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Customs house, north-west corner
];

const overhead = (name: string, x0: number, x1: number, z0: number, z1: number, base = 0, top = STOREY): InteriorDef => ({ name, floors: 0, base, min: [x0, z0], max: [x1, z1], top, front: '+x', roof: 'flat', openings: [] });
const interiors: InteriorDef[] = [
  {
    name: 'Customs house',
    floors: 2,
    min: [-83, 14],
    max: [-64, 32],
    top: STOREY,
    front: '-z',
    roof: 'flat',
    openings: [
      { face: '-z', from: -79, to: -71, kind: 'door' },
      { face: '+z', from: -76, to: -68, kind: 'door' },
      { face: '+x', from: CUSTOMS_EAST_DOOR[0], to: CUSTOMS_EAST_DOOR[1], kind: 'door' },
    ],
  },
  {
    name: 'Pump room',
    floors: 2,
    min: [64, -34],
    max: [83, -16],
    top: STOREY,
    front: '+z',
    roof: 'flat',
    openings: [
      { face: '+z', from: 68, to: 76, kind: 'door' },
      { face: '-z', from: 72, to: 80, kind: 'door' },
      { face: '-x', from: -30, to: -22, kind: 'door' },
    ],
  },
  { name: 'Keel tunnel', floors: 1, base: PIT, min: [-34, -14], max: [34, 14], top: -1, front: '-x', roof: 'flat', openings: [] },
  overhead('Bridge, north span', -5, 5, 14, 54),
  overhead('Bridge, south span', -5, 5, -54, -14),
];

const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const DRYDOCK2: MapDef = {
  id: 'drydock2',
  name: 'Drydock',
  theme: 'orbital',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [...sunkenGround(W, D, pits), ...arenaWalls(W, D, 12, 'wall', { half: 20, depth: 8, dockH: 1.4, dock: 'dock' }), ...outline, ...bases, ...keel, ...upper, ...customs, ...depot, ...berth, ...yard],
  spawns: {
    red: [P(-93, 0, 0), P(-93, 0, -5), P(-93, 0, 5), P(-96, 0, -9), P(-96, 0, 9)],
    blue: [P(93, 0, 0), P(93, 0, 5), P(93, 0, -5), P(96, 0, 9), P(96, 0, -9)],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: P(-93, 0, 0), blue: P(93, 0, 0) },
  batteries: { red: P(-90, 0, 0), blue: P(90, 0, 0) },
  bombSpawns: { red: P(-98, 0, -21), blue: P(98, 0, -21) },
  bombTargets: { red: P(-95, 0, 21), blue: P(98, 0, 21) },
  pickups: [
    P(0, UP, 0), // crane cab (Saddle)
    P(0, PIT, 8), // Midship chamber, north of the Keel block
    P(0, UP, 62), // north gallery, bridge end
    P(0, UP, -66), // south gallery
    P(0, -HALF, 31), // loading apron, under the bridge
    P(-44, 0, 18), // Hull road, red side
    P(40, 0, 48), // Gallery road, blue side
    P(-74, 0, 23), // Customs house floor
    P(73, 0, -30), // Pump room floor
    P(-24, PIT, -1), // trench, red half
    P(30, PIT, 5), // trench, blue half (dogleg)
    P(-41, 0, -43), // yard, coolant short cut
    P(40, 0, -40), // yard, blue side
    P(0, 0, -45), // bridge foot, under the bridge
    P(-64, 0, -8), // red courtyard
    P(62, 0, 10), // blue courtyard
  ],
  jumpPads,
  elevators,
  perches: [P(0, UP, 0), P(-68, UP, 18), P(76, UP, -24), P(-32, UP, 62), P(32, UP, 62), P(0, UP, -66), P(20, DECK, -11), P(-23, DECK, 11)],
  interiors,
  props: [],
  // King of the Yard: the loading apron under the crane bridge (issue #94; 97% floor; red 12.1 s,
  // blue 11.8 s, with the lift shafts shut).
  holdPoint: { pos: P(0, -HALF, 29), radius: 8 },
  fairness: {
    contested: [
      { name: 'crane cab', pos: P(0, UP, 0) },
      { name: 'north gallery', pos: P(0, UP, 62) },
      { name: 'south gallery', pos: P(0, UP, -66) },
      { name: 'loading apron', pos: P(0, -HALF, 29) },
      { name: 'berth north', pos: P(0, 0, 52) },
      { name: 'midship chamber', pos: P(0, PIT, -8) },
      { name: 'bridge foot', pos: P(0, 0, -36) },
      { name: 'hatch well', pos: P(0, PIT, -20) },
    ],
    entrances: {
      red: [
        { name: 'mid gate', pos: P(-82.5, 0, 0) },
        { name: 'north gate', pos: P(-94, 0, 26.5) },
        { name: 'south gate', pos: P(-92, 0, -26.5) },
      ],
      blue: [
        { name: 'mid gate', pos: P(82.5, 0, 0) },
        { name: 'north gate', pos: P(89, 0, 26.5) },
        { name: 'south gate', pos: P(90, 0, -26.5) },
      ],
    },
  },
  areas: DRYDOCK2_AREAS,
  palette: {
    sky: '#b8c4cf',
    fog: '#cdd5dc',
    fogNear: 140,
    fogFar: 420,
    ambient: '#8a929a',
    hemiGround: '#6e737a',
    sun: '#fff6e8',
    sunIntensity: 2.4,
    sunDir: [-0.45, 1, 0.35],
    materials: {
      floor: '#b4b9bf',
      pitFloor: '#9a8fc8',
      wall: '#5a626b',
      dock: '#4a5058',
      hull: '#7f74a8',
      deckhouse: '#d9dde2',
      hatch: '#3f5f5c',
      winch: '#e3b23c',
      bulwark: '#e8ecf2',
      cargo: '#8d939b',
      container: '#a39a86',
      tank: '#6a6f78',
      machine: '#6a6f78',
      wallRed: '#c47a70',
      wallBlue: '#6f8fc4',
      wallUp: '#d9a24e',
      deck: '#e3b25c',
      trim: '#ece8de',
      ramp: '#58b88e',
      lift: '#f2cc3a',
      coolant: '#5fd0e0',
      baseRed: '#d9534f',
      baseBlue: '#4f7fd9',
    },
  },
};
