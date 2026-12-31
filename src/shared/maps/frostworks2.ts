// Map 8 — Frostworks: the rework of Frostworks as a large, NON-mirrored map (look: theme 'quarry').
//
// 196 x 148 m, 5v5, five floor heights and the roofs: the Pit and the Icebore at -7 m, the quarry
// benches at -3.5 m, the rim road at 0 m, the spoil terrace at +3.5 m, terraces and the bridge at
// +7 m (the map's own heights, issue #94: the benches and the terrace). An ice quarry built as a
// BOWL: the middle is low and overlooked from everything around it. Fairness is measured
// (MapDef.fairness, sim/nav/measure.ts), not mirrored. Design rules: research/map-building-guide.md.
//
// The outline is a quarry, not a rectangle: about 30% of the bounding rectangle is rock. The
// four corners are cut off by diagonal rock (45 degrees, all four of different size), the north
// face is pushed in behind the Crusher house and pulled back toward blue's back gate (turned
// 15 degrees), the south face runs at 10 degrees, and red's apron south of its gate is rock.
// Each base sits in a lobe at its end, with the straight end wall and camera bay behind it.
// Bases on a diagonal: red in the south-west (yard x -98..-76, z -51..-2), blue in the
// north-east (yard x 76..98, z 2..51). The two halves of the bowl are different places.
//
//   The Pit (-7 m, x -34..34, z -26..24) — the FAST, EXPOSED route. A frozen quarry floor with
//     rounded rock in its north corners; the Monolith (12 m, turned 25 degrees), the ice ridge
//     (a 9 m wall at 27 degrees across the west half), four ice pillars and the two piers of
//     the Conveyor break its long lines; slush in two corners, off the main line. Four ways in,
//     one per side: the Red cut (from red's opening a 1 : 4 slope down to the west bench at
//     -3.5, then a 1 : 3 ramp north to the pit floor), the Crusher steps (1 : 3, out to the north
//     rim), the Blue chute (from blue's opening a 1 : 3 ramp down to the east bench, then a
//     1 : 3 ramp south) and the Arcade ramp (1 : 3, out to the south rim). The benches are
//     railed along the pit, so the last step down runs across the line between the bases, not
//     along it. Two pads lift out of it (north-west, east).
//   The rim road (0 m) rings the pit — the MEDIUM route: a street between named masses, not
//     open ground with boxes in it. West: the south-west face, the Hoist drum (a 13 m
//     cylinder) between the two openings, the north-west corner block turned 45 degrees (the
//     road bends round it) and the ore bin, a wing at 30 degrees on the Sorting-yard opening.
//     North: the Crusher house stands ON the pit edge (two storeys, enterable, the crusher
//     machine inside, a window over the pit, a lift in the south-west corner, a roof deck the
//     Conveyor lands on); the road runs through it, north door to east door, or behind it past
//     the winch house (turned 20 degrees against the north wall) and the pump tower. East: the
//     north-east face, the machine shed between blue's two openings, the south-east face.
//     South: the Hopper, a compact +7 block on the pit edge; the road goes round it (behind it
//     past the spoil heap, turned 30 degrees, or through the pit), then along the ore sheds
//     (the second one turned 20 degrees) under the covered arcade.
//   The Icebore (-7 m, covered) — the SLOW, BLIND route: a tunnel under the south band. A stem
//     opens into the pit's south wall beside the Hopper and runs under the arcade to the
//     junction chamber; the west gallery runs to the Spoil portal (south of red's apron), the
//     east gallery (offset 4 m, so no line runs through) to the Pond portal (blue's south side).
//     Measured: junction and mouth within 0.1 s for both teams; each team reaches its own
//     portal 12.9 s (red) / 12.5 s (blue) before the other team can.
//   Upper level (+7 m): two terraces of different shape and ONE bridge.
//     The Ice shelf (blue's high ground): long and thin (31 x 8 m) along a 3 m back wall, east
//       of the Crusher roof; two 3 m screens toward the pit; a ramp up from blue's apron.
//     The Hopper (red's high ground): compact (22 x 26 m), 3 m screens, a ramp up from the west.
//     The Conveyor: 10 m wide, x -5..5, from the Hopper straight across the pit to the Crusher
//       roof, two cross screens; the contested high ground over the low middle.
//   Roofs (7-11 m, sloped, one per team; see "roofs robots can drive on" below): the west ore
//     shed's roof straight off the Hopper (red), the machine shed's gable up the loading ramp on
//     the east rim (blue).
//   Flanks: the Sorting yard (north-west, outside red's yard gate) and the Settling ponds
//     (south-east, outside blue's yard gate); the north band behind the Crusher house and the
//     south band over the Icebore join them to the back corners.
//
// Numbers follow the guide: doors and passages >= 8 m, ceilings >= 6 m clear, storey 7 m,
// ramps 1 : 3, lifts 6 x 6 m. Sight lines are broken only by masses of 7 m or more.

import type { Vec3 } from '../types';
import { arenaWalls, block, chamfered, cutPrism, decal, pillar, prism, ramp, slab, span, sunkenGround, wallX, wallZ, type Gap, type Pit } from './kit';
import { footprintOf } from './solids';
import { FROSTWORKS2_AREAS } from './frostworks2.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 196;
const D = 148;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/**
 * Sunk floors: the Pit and the Icebore. -7 since the camera change of 2026-11-13: the Icebore gets
 * 6 m clear under its 1 m roof slab, like the halls, so the closer camera keeps its full boom.
 */
const PIT = -7;
/** Ramp from a sunk floor to the rim, 1 : 3. */
const PIT_RAMP = -PIT * 3;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
const PARAPET = 1.2;
const SLUSH = { slow: 0.35 };

const win = (a: number, b: number): Gap => ({ from: a, to: b, sill: 1.2, lintel: 3.6 });
/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on the upper floor. */
const rail = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', UP);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'rock'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/** A big mass turned by rotY degrees (out-of-bounds rock by default: material wall, 10 m). */
const rock = (x: number, z: number, sx: number, sz: number, rotY: number, mat = 'wall', h = 10, base = 0): MapPrimitive => block(x, z, sx, sz, h, mat, base, { rotY });
/** The arena wall's outer face: out-of-bounds prisms end here (nothing of them stands out past the wall). */
const OUTER = { minX: -W / 2 - 1, maxX: W / 2 + 1, minZ: -D / 2 - 1, maxZ: D / 2 + 1 };
/**
 * A corner of the quarry cut off on the diagonal (issue #93): a triangle of out-of-bounds rock
 * whose face is the face of `cut` toward the arena (a turned slab laid along the cut, as the map
 * was first built), filled out to the arena wall's outer face. The floor stays exactly as it was.
 */
function corner(cut: MapPrimitive): MapPrimitive {
  const f = footprintOf(cut);
  // the slab's long side (its two long sides are 42-87 m, its ends 12-16 m) nearest the middle of the map
  const long = Math.max(cut.size[0], cut.size[2]) * 0.9;
  let a = f[0]!;
  let b = f[1]!;
  let best = Infinity;
  for (let i = 0; i < f.length; i++) {
    const p = f[i]!;
    const q = f[(i + 1) % f.length]!;
    const mid = Math.hypot(p[0] + q[0], p[1] + q[1]);
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) >= long && mid < best) [a, b, best] = [p, q, mid];
  }
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  // that face carried out to the outer face (x = ±(W/2 + 1) and z = ±(D/2 + 1)) on the slab's corner
  const xo = Math.sign(cut.pos[0]) * OUTER.maxX;
  const zo = Math.sign(cut.pos[2]) * OUTER.maxZ;
  return prism([[xo, a[1] + ((xo - a[0]) * dz) / dx], [a[0] + ((zo - a[1]) * dx) / dz, zo], [xo, zo]], cut.size[1], cut.material, cut.pos[1] - cut.size[1] / 2);
}
/** Cover on the upper floor: a 3 m wall, the least that hides a robot. */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);

// ---- ground: the rim at 0 m with the Pit and the Icebore at -7 m ------------------------

const PITR = { x0: -34, x1: 34, z0: -26, z1: 24 };
/**
 * The quarry benches (issue #94): each team's way into the pit from its own opening is no longer
 * one 1 : 3 ramp straight down but two steps. From the opening down to a bench cut into the rim
 * half a storey down (-3.5), railed along the pit: red by a 1 : 4 lane slope, blue by a 1 : 3 ramp
 * (blue's gate baffle stands just past its top, so no gentler slope fits). From the bench a 1 : 3
 * ramp turned across the line (red's north, blue's south) goes on
 * down to the pit floor. The bench overlooks the pit floor from 3.5 m up; the rim, the opposite
 * bench and the Conveyor overlook the bench.
 */
const BENCH = -3.5;
const BENCH_W = { x0: -45, x1: -34, z0: -22, z1: -11 }; // red's bench
const BENCH_E = { x0: 34, x1: 46, z0: 5.5, z1: 19 }; // blue's bench
const SLOPE_W = { x0: BENCH_W.x0 - 14, x1: BENCH_W.x0, z0: -18, z1: -8 }; // 1 : 4 from red's opening
// 1 : 3 from blue's opening (its gate baffle stands 5.5 m past the top: no gentler slope fits)
const SLOPE_E = { x0: BENCH_E.x1, x1: BENCH_E.x1 + 10.5, z0: 6.5, z1: 16 };
/** Bench to pit floor, 1 : 3, each with a 2.5 m landing at the foot. */
const STEP = -(PIT - BENCH) * 3;
const STEP_W = { x0: -43, x1: -34, z0: BENCH_W.z1, z1: BENCH_W.z1 + STEP + 2.5 }; // down north
const STEP_E = { x0: 34, x1: 43, z0: BENCH_E.z0 - STEP - 2.5, z1: BENCH_E.z0 }; // down south
/** The spoil terrace's level top (+3.5) in the south band; its slopes run 10.5 m out west and east. */
const TERRACE = { x0: 26, x1: 42, z0: -68, z1: -58 };
const TERRACE_TOP = 3.5;
/** Ramp notches: each a pit rectangle of the ramp's size beside the pit, the ramp filling it. */
const NOTCH = {
  north: { x0: -26, x1: -16, z0: 24, z1: 24 + PIT_RAMP }, // the Crusher steps, along the Crusher house's west wall
  // The Arcade ramp, under the arcade into the shed alley. Its top cannot move south (2 m of rock
  // over the east gallery), so since the pit went to -7 its last 3 m (under 1 m high) lie on the
  // pit floor.
  south: { x0: 22, x1: 32, z0: -44, z1: -26 },
};
/** Icebore: the stem from the pit's south wall to the junction chamber (x 12..22, z -70..-46), the two galleries. */
const STEM = { x0: 11, x1: 21, z0: -46, z1: -26 };
/** The galleries open into the chamber 4 m apart in z: no straight line along the tunnel. */
const WEST = { x0: -22, x1: 21, z0: -70, z1: -60 }; // the Spoil portal ramp continues to x = -43
const EGAL = { x0: 11, x1: 70, z0: -56, z1: -46 }; // the Pond portal ramp leaves it north at x 60..70, to z = -25
const pits: Pit[] = [
  { ...PITR, floor: PIT },
  // The pit ramps lie in notches cut into the rim (the pit walls stay flat), the benches and their
  // slopes too.
  { ...NOTCH.north, floor: PIT },
  { ...NOTCH.south, floor: PIT },
  { ...BENCH_W, floor: BENCH },
  { ...SLOPE_W, floor: BENCH },
  { ...STEP_W, floor: PIT },
  { ...BENCH_E, floor: BENCH },
  { ...SLOPE_E, floor: BENCH },
  { ...STEP_E, floor: PIT },
  { ...STEM, floor: PIT },
  { x0: WEST.x0 - PIT_RAMP, x1: WEST.x1, z0: WEST.z0, z1: WEST.z1, floor: PIT },
  { ...EGAL, floor: PIT },
  { x0: 60, x1: 70, z0: EGAL.z1, z1: EGAL.z1 + PIT_RAMP, floor: PIT },
  { x0: STEM.x0, x1: STEM.x1, z0: WEST.z0, z1: STEM.z0, floor: PIT },
];

// ---- bases ------------------------------------------------------------------------------

const bases: MapPrimitive[] = [
  // Red yard x -98..-76, z -51..-2: main gate east (z -28..-20), yard gate north, back gate south.
  ...wallZ(-77, -51, -2, STOREY, 'wallRed', 0, [[-28, -20]]),
  ...wallX(-3, -98, -77, STOREY, 'wallRed', 0, [[-94, -86]]),
  ...wallX(-51, -98, -77, STOREY, 'wallRed', 0, [[-87, -79]]),
  decal(-97, -80, -36, -12, 'baseRed'),
  // Screens inside the side gates.
  span(-96, -84, -9, -7, STOREY, 'wallRed'),
  span(-92, -80, -45, -43, STOREY, 'wallRed'),
  // Blue yard x 76..98, z 2..51: main gate west (z 20..28), yard gate south, back gate north.
  ...wallZ(76, 2, 51, STOREY, 'wallBlue', 0, [[20, 28]]),
  ...wallX(2, 77, 98, STOREY, 'wallBlue', 0, [[86, 94]]),
  ...wallX(50, 77, 98, STOREY, 'wallBlue', 0, [[84, 92]]),
  decal(80, 97, 12, 36, 'baseBlue'),
  span(84, 96, 7, 9, STOREY, 'wallBlue'),
  span(84, 96, 43, 45, STOREY, 'wallBlue'),
  // Aprons: a baffle in front of each main gate (red's north of its gate, blue's south of its gate).
  tall(-70, -66, -20, -4, 'wallRed'),
  tall(62, 70, -6, 25, 'wallBlue'),
];

// ---- roofs robots can drive on (owner, 2026-11-13) -----------------------------------------
//
// Decision (measured, tests/roofs.frostworks2.test.ts): one roof per team, each reached by a jump
// pad on ground that team already owns (owner: "dont use ramps use jump pads"), so the enemy is
// always 8 s or more behind; the two times from spawn match within 1 s. The roofs themselves
// are sloped `roofFloor` planes; the way down is driving off an edge of 7.5 m or less.
//   Red: the west ore shed (x 10..22, z -55..-42, box 9 m), one plane rising east 1 : 3 from 9 m
//     to 13 m. The Ore pad on the Hopper's back corner (-4, 7, -49.5) throws a robot east onto
//     it. Way down: its west edge drops 2 m onto the Hopper. The shed's gable wall carried up in
//     three steps along its north edge is its cover and keeps robots off the arcade roof.
//     Overlooks the shed alley, the south band and the spoil heaps. Blue gets there only over the
//     Conveyor and the Hopper.
//   Blue: the machine shed (x 45..55, z -24..2), cut to +7 with a gable roof (ridge x = 50 at
//     8.5 m, 1 : 3.33). The Shed pad in the Settling-ponds opening, against the block south of
//     it (52.5, 0, -32.8), throws a robot north onto the east plane's north half. Way down: both
//     eaves are 7 m over the street. A ventilator on the ridge and a 4 m screen on the south half
//     of the east eave are its cover. Overlooks the east rim, the pit's east half and the Blue
//     chute. Red gets there only round the Settling ponds to the same pad.
//   Rejected: ramps up either shed (the owner wants pads; a ramp on the machine shed's east side
//     also closed red's passage to blue's yard gate); a pad in the passage east of the machine
//     shed (blue up in 8 s against red's 12 s); the ore shed's roof alone (one-sided).
const ROOF_UP = UP;
const ORE_UP = TALL;
const ORE_ROOF = { x0: 10, x1: 22, z0: -55, z1: -42 };
const ORE_RISE = (ORE_ROOF.x1 - ORE_ROOF.x0) / 3;
const SHED_ROOF = { x0: 45, x1: 55, z0: -24, z1: 2 };
const SHED_RISE = 1.5;

// ---- the Quarry face: masses round the rim road, with openings ---------------------------

const face: MapPrimitive[] = [
  // West: the Spoil bank (red's apron south of the gate, out of bounds), the south-west face,
  // the Hoist drum between the two openings (z -20..-6 to red's apron, z 4..16 to the Sorting
  // yard), and the north-west corner block, turned 45 degrees so the rim road bends round it.
  span(-76, -45, -56, -36, 10, 'wall'),
  tall(-55, -45, -26, -18),
  pillar(-50, 0, 13, TALL, 'rock'),
  chamfered(rock(-55, 41, 26, 26, 45, 'rock', TALL), 4), // (its four points blunted: an eight-sided crag)
  tall(-58, -45, 16, 27),
  // East (x 45..55): openings z 2..16 (blue's apron) and z -34..-24 (Settling ponds, by the
  // Pond portal); the machine shed between them.
  tall(45, 55, 26, 35),
  tall(45, 60, -42, -34),
];

/** A plane robots drive on (roofFloor): a ramp piece standing on a roof's box top. */
const roofPlane = (x0: number, x1: number, z0: number, z1: number, rise: number, dir: '+x' | '-x', base: number): MapPrimitive =>
  ramp((x0 + x1) / 2, (z0 + z1) / 2, z1 - z0, x1 - x0, rise, dir, 'roofWalk', base, { roofFloor: true });

const roofs: MapPrimitive[] = [
  // Red: the west ore shed (9 m), one plane rising east 9 -> 13 m.
  span(ORE_ROOF.x0, ORE_ROOF.x1, ORE_ROOF.z0, ORE_ROOF.z1 + 1, ORE_UP, 'shed'),
  roofPlane(ORE_ROOF.x0, ORE_ROOF.x1, ORE_ROOF.z0, ORE_ROOF.z1, ORE_RISE, '+x', ORE_UP),
  // its north edge: the shed's gable wall carried up in three steps, 3 to 4.3 m over the plane
  // all along: the roof's cover, and it keeps robots off the arcade roof (7 m) beyond it
  ...[0, 1, 2].map((i) => {
    const x1 = ORE_ROOF.x0 + (i + 1) * 4;
    return span(x1 - 4, x1, ORE_ROOF.z1, ORE_ROOF.z1 + 1, (x1 - ORE_ROOF.x0) / 3 + 3, 'roofWall', ORE_UP);
  }),
  // Blue: the machine shed, cut to +7, a gable (ridge x = 50 at 8.5 m) and a ventilator on the ridge.
  span(SHED_ROOF.x0, SHED_ROOF.x1, SHED_ROOF.z0, SHED_ROOF.z1, ROOF_UP, 'shed'),
  roofPlane(SHED_ROOF.x0, 50, SHED_ROOF.z0, SHED_ROOF.z1, SHED_RISE, '+x', ROOF_UP),
  roofPlane(50, SHED_ROOF.x1, SHED_ROOF.z0, SHED_ROOF.z1, SHED_RISE, '-x', ROOF_UP),
  span(49, 51, -19, -16, SHED_RISE + 3, 'vent', ROOF_UP),
  // a 4 m screen along the south half of the east eave: cover, and it closes the roof's line to
  // blue's yard gate (through the corridor south of the gate baffle)
  span(54, 55, -24, -12, 4, 'wallUp', UP),
  // the pipe bridge over the Settling-ponds opening (6.5 m clear under it), from the shed to the
  // block south of the opening: it closes the ore shed roof's line to blue's yard gate
  span(49, 51, -34, -24, 4, 'gantry', 6.5),
];

// ---- the Pit ----------------------------------------------------------------------------

const pit: MapPrimitive[] = [
  // Ramps (7 m rise, 21 m long) north and south, each filling its notch in the rim.
  ramp(-21, (NOTCH.north.z0 + NOTCH.north.z1) / 2, 10, PIT_RAMP, -PIT, '+z', 'ramp', PIT), // Crusher steps: top behind the north rim
  ramp(27, NOTCH.south.z0 + PIT_RAMP / 2, 10, PIT_RAMP, -PIT, '-z', 'ramp', PIT), // Arcade ramp: top in the shed alley
  // The benches, west (the Red cut) and east (the Blue chute): the slope from the opening, the
  // bench railed along the pit (its edge is arrived at), the ramp on down to the pit floor.
  ramp((SLOPE_W.x0 + SLOPE_W.x1) / 2, (SLOPE_W.z0 + SLOPE_W.z1) / 2, SLOPE_W.z1 - SLOPE_W.z0, SLOPE_W.x1 - SLOPE_W.x0, -BENCH, '-x', 'ramp', BENCH),
  span(BENCH_W.x1 - 1, BENCH_W.x1, BENCH_W.z0, BENCH_W.z1, PARAPET, 'trim', BENCH),
  // kerbs on the rim round the bench, so it is entered down its slope (not dropped into from the rim)
  span(BENCH_W.x0, BENCH_W.x1, BENCH_W.z0 - 1, BENCH_W.z0, PARAPET, 'trim'),
  span(BENCH_W.x0, STEP_W.x0, BENCH_W.z1, BENCH_W.z1 + 1, PARAPET, 'trim'),
  ramp((STEP_W.x0 + STEP_W.x1) / 2, STEP_W.z0 + STEP / 2, STEP_W.x1 - STEP_W.x0, STEP, BENCH - PIT, '-z', 'ramp', PIT),
  ramp((SLOPE_E.x0 + SLOPE_E.x1) / 2, (SLOPE_E.z0 + SLOPE_E.z1) / 2, SLOPE_E.z1 - SLOPE_E.z0, SLOPE_E.x1 - SLOPE_E.x0, -BENCH, '+x', 'ramp', BENCH),
  span(BENCH_E.x0, BENCH_E.x0 + 1, BENCH_E.z0, BENCH_E.z1, PARAPET, 'trim', BENCH),
  span(BENCH_E.x1, BENCH_E.x1 + 1, SLOPE_E.z1, BENCH_E.z1 + 1, PARAPET, 'trim'),
  span(BENCH_E.x0, BENCH_E.x1, BENCH_E.z1, BENCH_E.z1 + 1, PARAPET, 'trim'),
  span(BENCH_E.x1, BENCH_E.x1 + 1, BENCH_E.z0 - 1, SLOPE_E.z0, PARAPET, 'trim'),
  span(STEP_E.x1, BENCH_E.x1, BENCH_E.z0 - 1, BENCH_E.z0, PARAPET, 'trim'),
  // and kerbs along the rim beside each slope (no dropping onto it from the side)
  span(SLOPE_W.x0, SLOPE_W.x1, SLOPE_W.z1, SLOPE_W.z1 + 1, PARAPET, 'trim'),
  // (blue's: its lower part only; the upper part is entered from the sides, its gate baffle
  // standing just past its top)
  span(SLOPE_E.x0, SLOPE_E.x0 + 6, SLOPE_E.z0 - 1, SLOPE_E.z0, PARAPET, 'trim'),
  span(SLOPE_E.x0, SLOPE_E.x0 + 6, SLOPE_E.z1, SLOPE_E.z1 + 1, PARAPET, 'trim'),
  ramp((STEP_E.x0 + STEP_E.x1) / 2, STEP_E.z1 - STEP / 2, STEP_E.x1 - STEP_E.x0, STEP, BENCH - PIT, '+z', 'ramp', PIT),
  // The Monolith (top at +6). Everything standing on the pit floor keeps the top it had when the
  // floor was at -6.
  chamfered(block(13, -8, 6, 20, 6 - PIT, 'rock', PIT, { rotY: 25 }), 1.5), // (faceted: its upright edges cut)
  // Rounded north corners (rock from the pit floor to 9 m).
  pillar(-34, 24, 6, 9 - PIT, 'rock', PIT),
  pillar(34, 24, 10, 9 - PIT, 'rock', PIT),
  // Piers of the Conveyor (up to the deck's underside).
  span(-3, 3, -22, -14, STOREY - PIT, 'pier', PIT), // (4 m off the south wall: a way along it, issue #94)
  span(-3, 3, -2, 6, STOREY - PIT, 'pier', PIT),
  // The ice ridge: a wall across the west half of the pit (top 3 m over the rim), at an angle.
  chamfered(block(-24, 0, 18, 3, 3 - PIT, 'ice', PIT, { rotY: 26.6 }), 1.2), // (its ends sawn to a point)
  // Ice pillars (top 3 m over the rim).
  pillar(-14, 16, 6, 3 - PIT, 'ice', PIT),
  pillar(-12, -11, 4, 3 - PIT, 'ice', PIT),
  pillar(14, 16, 4, 3 - PIT, 'ice', PIT),
  pillar(27, -12, 4, 3 - PIT, 'ice', PIT),
  // Slush in two corners, off the main line.
  decal(-34, -26, 4, 24, 'slush', PIT, SLUSH),
  decal(18, 34, 16, 24, 'slush', PIT, SLUSH),
];

// ---- north rim: the Crusher house and the Ice shelf --------------------------------------

/** Crusher house x -16..16, z 24..44 on the pit edge. Lift in the south-west corner, beside (not in) the bridge landing and out of the shelf line; doors north and east (the Crusher steps run along the west wall). */
const CRUSHER_LIFT: [number, number, number, number] = [-14.5, -7.5, 25.5, 32.5];
const crusher: MapPrimitive[] = [
  ...wallX(24, -16, 16, STOREY, 'wallMid', 0, [win(7, 13)]),
  ...wallX(43, -15, 15, STOREY, 'wallMid', 0, [[-14, -6]]),
  ...wallZ(-16, 24, 44, STOREY, 'wallMid'),
  ...wallZ(15, 25, 43, STOREY, 'wallMid', 0, [[27, 35]]),
  // The crusher machine: closes the door-to-door lines inside.
  span(-4, 4, 27, 39, STOREY, 'core'),
  ...slab(-16, 16, 24, 44, 1, 'deck', STOREY, CRUSHER_LIFT),
  // Roof: a 3 m screen toward the pit either side of the Conveyor landing; rails west and north.
  screen(-16, -11, 24, 25),
  rail(-11, -5, 24, 25),
  rail(5, 9, 24, 25),
  screen(9, 16, 24, 25),
  rail(-16, -15, 25, 44),
  rail(-15, 16, 43, 44),
  // Lift hole rails on the sides people arrive from (south, east); open north and west.
  rail(-14.5, -6.5, 32.5, 33.5),
  rail(-7.5, -6.5, 25.5, 32.5),
  // Roof cover: an L east of the Conveyor line (shielded north and east).
  screen(7, 12, 36, 37),
  screen(11, 12, 37, 42),
];

const shelf: MapPrimitive[] = [
  // The Ice shelf: a solid terrace x 16..44, z 35..43, top at +7, along a 3 m back wall.
  span(16, 47, 35, 43, UP, 'deck'),
  rail(16, 36, 35, 36),
  screen(20, 24, 35, 36),
  screen(30, 34, 35, 36),
  screen(16, 47, 42, 43),
  // Ramp from blue's apron (lands heading west, 8 m of shelf ahead).
  ramp(57.5, 39, 8, 21, UP, '-x'),
];

// ---- south rim: the Hopper, the ore sheds and the arcade ---------------------------------

const south: MapPrimitive[] = [
  // The Hopper: a compact solid block x -12..10, z -52..-26 on the pit edge, top at +7.
  span(-12, 10, -52, -26, UP, 'deck'),
  ramp(-22.5, -42, 8, 21, UP, '+x'),
  // Cover: the north corners (toward the pit and the Crusher), the east edge over the arcade
  // (it also keeps robots off the arcade roof), a screen in the middle.
  screen(4, 10, -27, -26),
  screen(9, 10, -42, -27),
  screen(-12, -6, -27, -26),
  screen(-4, 2, -45, -44),
  // The spoil terrace (issue #94): a heap with a level top half a storey up (+3.5) across the
  // south band at the spoil heaps, up its west and east ends by 1 : 3 ramps the width of the
  // band. The band's traffic goes over it; it closes the 146 m ground line along the band.
  span(TERRACE.x0, TERRACE.x1, TERRACE.z0, TERRACE.z1, TERRACE_TOP, 'spoil'),
  ramp(TERRACE.x0 - (TERRACE_TOP * 3) / 2, (TERRACE.z0 + TERRACE.z1) / 2, TERRACE.z1 - TERRACE.z0, TERRACE_TOP * 3, TERRACE_TOP, '+x'),
  ramp(TERRACE.x1 + (TERRACE_TOP * 3) / 2, (TERRACE.z0 + TERRACE.z1) / 2, TERRACE.z1 - TERRACE.z0, TERRACE_TOP * 3, TERRACE_TOP, '-x'),
  // Ore sheds with an alley between them (the west one is a roof robots drive on: see roofs).
  block(38, -48, 12, 12, TALL, 'shed', 0, { rotY: 20 }),
  // Covered arcade in front of the sheds: roof at 6..7 on pillars, 6 m clear (out of reach:
  // the Hopper's east screen stands between them).
  span(10, 45, -41, -33, 1, 'roof', STOREY),
  pillar(18, -33.6, 1.4, STOREY, 'pillar'),
  pillar(38, -33.6, 1.4, STOREY, 'pillar'),
];

// ---- the Conveyor (bridge) ---------------------------------------------------------------

const bridge: MapPrimitive[] = [
  deckSlab(-5, 5, -26, 24),
  rail(-5, -4, -26, 24),
  rail(4, 5, -26, 24),
  screen(-4, 0, -6, -5),
  screen(0, 4, 4, 5),
];

// ---- the Icebore -------------------------------------------------------------------------

const icebore: MapPrimitive[] = [
  // Ceilings (top at 0). The junction chamber has two slabs, each centred inside one gallery's
  // room and the stem's, so the camera boom passes them from there.
  span(STEM.x0, STEM.x1, STEM.z0, STEM.z1, 1, 'dockSlab', -1),
  span(STEM.x0, STEM.x1, WEST.z0, EGAL.z0, 1, 'dockSlab', -1),
  span(STEM.x0, STEM.x1, EGAL.z0, EGAL.z1, 1, 'dockSlab', -1),
  span(WEST.x0, STEM.x0, WEST.z0, WEST.z1, 1, 'dockSlab', -1),
  span(STEM.x1, EGAL.x1, EGAL.z0, EGAL.z1, 1, 'dockSlab', -1),
  // Portals: the Spoil portal (west, rises toward red's back gate), the Pond portal (east, rises north).
  ramp(WEST.x0 - PIT_RAMP / 2, -65, 10, PIT_RAMP, -PIT, '-x', 'ramp', PIT),
  ramp(65, EGAL.z1 + PIT_RAMP / 2, 10, PIT_RAMP, -PIT, '+z', 'ramp', PIT),
];

// ---- flanks: masses that close the long lines -------------------------------------------

const flanks: MapPrimitive[] = [
  // The quarry's outline: corners cut off by big diagonal rock (out of bounds), the north and
  // south faces pushed in.
  // Each corner is one triangle of rock (a prism, issue #93) whose face is the cut; before, a
  // turned slab along the cut with the closed-off triangle behind it (the same face).
  corner(rock(-81.7, 57.7, 78.2, 16, -45)), // north-west corner: face from (-98, 30) to (-54, 74)
  corner(rock(91.6, 67.6, 42, 12, 45)), // north-east corner: face from (77, 74) to (98, 53)
  corner(rock(78.7, -54.7, 86.7, 16, -45)), // south-east corner: face from (98, -24) to (48, -74)
  corner(rock(-91.2, -67.2, 43, 12, 45)), // south-west corner: face from (-98, -52) to (-76, -74)
  span(-20, 36, 54, 74, 10, 'wall'), // the Headwall (north face, pushed in behind the Crusher house)
  // The turned faces, cut at the arena wall's outer face (prisms: the same face, nothing past the wall).
  cutPrism(rock(56, 74, 44, 12, -15), OUTER), // north-east face, pulled back toward blue's back gate
  cutPrism(rock(10, -70, 40, 8, 10), OUTER), // south face
  span(71, 98, -38, -14, 10, 'wall'), // the Settling-pond bank
  // One named mass per flank region.
  rock(-65, 17, 14, 8, -30, 'rock', TALL), // Sorting yard: the ore bin, a wing on the opening's north jamb
  rock(-28, 68, 18, 8, 20, 'rock', TALL), // north band: the winch house, against the north wall
  pillar(53, 52, 12, TALL, 'rock'), // behind the shelf ramp: the pump tower
  // and its pump house, a chamfered block east of it (issue #94: the benches made every way up
  // from the pit to red's apron longer, so red's back gate drew 2 s more lead than blue's; this
  // lengthens the way along the north band to blue's back gate)
  chamfered(block(64, 58, 6, 10, TALL, 'rock'), 1.5),
  chamfered(rock(-36, -52, 18, 8, 30, 'rock', TALL), 2.5), // south band: the spoil heap (its corners slumped)
];

// ---- traversal, rooms -------------------------------------------------------------------

const jumpPads: JumpPadDef[] = [
  { pos: [-30, PIT, 12], target: [-40, 0, 12], stopOnLanding: true }, // pit NW -> west rim
  { pos: [19, PIT, -17], target: [40, 0, -17], stopOnLanding: true }, // pit E (west of the arcade ramp's lane) -> east rim, south of blue's bench ramp
  // The roof pads (see roofs). Ore pad: the Hopper's back corner, out of the ramp's arrival lane,
  // east onto the ore shed roof's low half (9.5 m of roof ahead).
  { pos: [-4, UP, -49.5], target: [12.5, ORE_UP + 2.5 / 3, -48.5], stopOnLanding: true },
  // Shed pad: against the block on the south side of the Settling-ponds opening (traffic through
  // the opening passes north of it), north onto the machine shed roof's east plane (9 m of roof
  // ahead), clear of the pipe bridge and the ventilator.
  { pos: [52.5, 0, -32.8], target: [52.5, ROOF_UP + 2.5 * (SHED_RISE / 5), -7], stopOnLanding: true },
];

const elevators: ElevatorDef[] = [{ pos: [-11, 0, 29], size: [6, 0.3, 6], rise: UP, material: 'lift' }];

const overhead = (name: string, x0: number, x1: number, z0: number, z1: number, base = 0, top = STOREY): InteriorDef => ({ name, floors: 0, base, min: [x0, z0], max: [x1, z1], top, front: '+x', roof: 'flat', openings: [] });
const tunnel = (name: string, r: { x0: number; x1: number; z0: number; z1: number }): InteriorDef => ({ name, floors: 1, base: PIT, min: [r.x0, r.z0], max: [r.x1, r.z1], top: -1, front: '-x', roof: 'flat', openings: [] });
const interiors: InteriorDef[] = [
  {
    name: 'Crusher house',
    floors: 2,
    min: [-16, 24],
    max: [16, 44],
    top: STOREY,
    front: '-z',
    roof: 'flat',
    openings: [
      { face: '-z', from: 7, to: 13, kind: 'window' },
      { face: '+z', from: -14, to: -6, kind: 'door' },
      { face: '+x', from: 27, to: 35, kind: 'door' },
    ],
  },
  // The stem's room reaches over the junction chamber (z -70..-52), so the camera keeps one room there.
  tunnel('Icebore stem', { ...STEM, z0: WEST.z0 }),
  tunnel('Icebore west gallery', WEST),
  tunnel('Icebore east gallery', EGAL),
  overhead('Conveyor', -5, 5, -26, 24, PIT),
  overhead('Arcade', 10, 45, -41, -33),
];

const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

/**
 * The two roofs robots can drive on (see "Roofs" above), for tests and tools: the measured top
 * point (the fairness point), the highest floor on it, the footprint of its planes and the plane
 * height at (x, z). FairnessDef has no place for one roof per team yet, so they live here.
 */
export const FROSTWORKS2_ROOFS: Record<'red' | 'blue', { name: string; top: Vec3; peak: number; box: { x0: number; x1: number; z0: number; z1: number; floorAt: (x: number, z: number) => number } }> = {
  red: { name: 'ore shed roof', top: P(16, ORE_UP + 2, -48.5), peak: ORE_UP + ORE_RISE, box: { ...ORE_ROOF, floorAt: (x) => ORE_UP + (x - ORE_ROOF.x0) / 3 } },
  blue: { name: 'machine shed roof', top: P(50, ROOF_UP + SHED_RISE, -11), peak: ROOF_UP + SHED_RISE, box: { ...SHED_ROOF, floorAt: (x) => ROOF_UP + Math.max(0, SHED_RISE - Math.abs(x - 50) * (SHED_RISE / 5)) } },
};

export const FROSTWORKS2: MapDef = {
  id: 'frostworks2',
  name: 'Frostworks',
  theme: 'quarry',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [
    ...sunkenGround(W, D, pits, 'floor', 'pitFloor'),
    ...arenaWalls(W, D, 10, 'wall', { half: 44, depth: 8, dockH: 1.4, dock: 'dock' }),
    ...bases,
    ...face,
    ...roofs,
    ...pit,
    ...crusher,
    ...shelf,
    ...south,
    ...bridge,
    ...icebore,
    ...flanks,
  ],
  spawns: {
    red: [P(-88, 0, -24), P(-88, 0, -28.5), P(-88, 0, -19.5), P(-92, 0, -32), P(-92, 0, -16)],
    blue: [P(88, 0, 24), P(88, 0, 19.5), P(88, 0, 28.5), P(92, 0, 16), P(92, 0, 32)],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: P(-88, 0, -24), blue: P(88, 0, 24) },
  batteries: { red: P(-95, 0, -24), blue: P(95, 0, 24) },
  bombSpawns: { red: P(-94, 0, -40), blue: P(94, 0, 40) },
  bombTargets: { red: P(-94, 0, -10), blue: P(94, 0, 12) },
  pickups: [
    P(0, UP, 0), // Conveyor, mid-span
    P(-1, UP, -36), // Hopper
    P(-1, UP, 32), // Crusher roof
    P(28, UP, 39), // Ice shelf
    P(10, 0, 30), // Crusher house floor
    P(-14, PIT, 4), // pit, by the Crusher steps
    P(4, PIT, -20), // pit, under the Conveyor's south end
    P(16, PIT, -64), // Icebore junction chamber
    P(-12, PIT, -65), // Icebore west gallery
    P(65, PIT, -51), // Icebore east leg
    P(40, 0, -37), // arcade
    P(-70, 0, 32), // Sorting yard
    P(70, 0, -30), // Settling ponds
    P(42, 0, 49), // north band
    P(-2, 0, -57), // south band
  ],
  jumpPads,
  elevators,
  // (the last on the machine shed roof's west eave; the bots' perch rule takes red's from x <= 6
  // only, so the ore shed roof has none)
  perches: [P(-1, UP, -32), P(-10, UP, 28), P(26, UP, 37), P(0, UP, 16), P(46, ROOF_UP, -11)],
  interiors,
  props: [],
  // King of the Yard: the Pit floor under the Conveyor, a conveyor pier in the circle (79% floor;
  // red 10.8 s, blue 10.9 s).
  holdPoint: { pos: P(4, PIT, -2), radius: 8 },
  fairness: {
    contested: [
      { name: 'conveyor', pos: P(0, UP, 0) },
      { name: 'pit floor', pos: P(4, PIT, -5) },
      { name: 'crusher house', pos: P(-12, 0, 38) },
      { name: 'winch yard', pos: P(-12, 0, 48) },
      { name: 'spoil terrace', pos: P(34, TERRACE_TOP, -63) },
      { name: 'icebore junction', pos: P(16, PIT, -58) },
      { name: 'icebore mouth', pos: P(12, PIT, -36) },
    ],
    entrances: {
      red: [
        { name: 'main gate', pos: P(-76.5, 0, -24) },
        { name: 'yard gate', pos: P(-90, 0, -2.5) },
        { name: 'back gate', pos: P(-83, 0, -50.5) },
      ],
      blue: [
        { name: 'main gate', pos: P(76.5, 0, 24) },
        { name: 'yard gate', pos: P(90, 0, 2.5) },
        { name: 'back gate', pos: P(88, 0, 50.5) },
      ],
    },
  },
  areas: FROSTWORKS2_AREAS,
  palette: {
    sky: '#c3d3e0',
    fog: '#d6e1ea',
    fogNear: 130,
    fogFar: 400,
    ambient: '#8c96a2',
    hemiGround: '#6f7880',
    sun: '#f4f8ff',
    sunIntensity: 2.3,
    sunDir: [-0.4, 1, 0.3],
    materials: {
      floor: '#c4cad1',
      pitFloor: '#9fc2d8',
      wall: '#5a626b',
      dock: '#4a5058',
      rock: '#7d858e',
      ice: '#bfe3f2',
      core: '#6a6f78',
      pier: '#6f7780',
      shed: '#9a8f80',
      roof: '#b9b0a2',
      pillar: '#8d939b',
      wallRed: '#c47a70',
      wallBlue: '#6f8fc4',
      wallMid: '#8d939b',
      wallUp: '#d9a24e',
      deck: '#e3b25c',
      dockSlab: '#c9c2b4',
      trim: '#ece8de',
      ramp: '#58b88e',
      lift: '#f2cc3a',
      slush: '#e8eef2',
      roofWalk: '#7a5444',
      vent: '#6f7780',
      gantry: '#8d939b',
      roofWall: '#9a8f80',
      spoil: '#8e8a84',
      baseRed: '#d9534f',
      baseBlue: '#4f7fd9',
    },
  },
};
