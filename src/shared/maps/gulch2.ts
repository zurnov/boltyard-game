// Map 8 — Gulch: the rework of The Gulch as a large, NON-mirrored map (first decoration pass: theme `canyon`).
//
// 204 x 140 m, 5v5, three levels: the riverbed at -7 m, the rail yards at 0 m, the trestle and
// the depot roofs at +7 m. Red base on -X, blue on +X. Fairness is measured (MapDef.fairness,
// sim/nav/measure.ts), not mirrored. Rules and numbers: research/map-building-guide.md.
//
// THE CROSSING MAP. A desert canyon rail depot cut in two by a dry river: the Gulch, a riverbed
// 28 m wide at -7 m, runs north-south across the whole map between the teams, and everyone has
// to get across it. Where the Foundry has three lanes base to base, this map has three
// CROSSINGS on three levels, and the riverbed itself as a fourth, hidden lane under all three.
//
//   The riverbed (the Gulch, -7). It bends: the North reach lies west (x -22..6), the Bridge
//     pool in the middle (x -14..14), the South reach east (x -6..22), so the two banks are not
//     mirror images. Red's depot sits a little south of the centre line and blue's a little
//     north, which pays back the bend: both teams reach every crossing together. The bed is a
//     lane you choose, not a trench you fall into: a 1.2 m kerb runs along both rims, open only
//     at the ramp tops (three per bank, 10-12 m wide) and at four striped drop points per bank.
//     Loose sand (slow) lies in the dead ends at both ends. Hoodoos (rock pillars), the piers
//     under the bridge cars and a low rock under the trestle break the line along the bed.
//   North — the FORD (-7), under the ROCK ARCH. Red goes down Mule cut, a ramp along its own
//     bank; blue drives straight in down the Wash ramp. The bed between them runs under the
//     arch (covered, hidden from both bridges). Slow, low, out of sight.
//   Centre — the RAIL BRIDGE (0). 18 m wide, the short exposed route: a boxcar (4 m, body
//     cover) at its west end and a double-stack (9 m) at its east end, on alternate sides. Under
//     it the Bridge pool, open in the middle.
//   South — the TRESTLE (+7). A timber trestle between two different depot buildings: red's
//     long FREIGHT SHED and blue's square WATER-TOWER HOUSE (the water tower beside it is the
//     map's tallest landmark). Each is reached by its own ramp behind the building (and a
//     lift inside); 3 m screens on the trestle. The contested high ground.
//
//   Each bank is a small town of five large named masses; the gaps between them are its
//   streets (a front street along the rim, the back road behind, cross streets to the
//   crossings). Each town has one more +7 position beside the rail approach, reached by a pad
//   from the rail street, with 3 m cover on the corner over the approach.
//   Red's town, Cinder flats: Cinder bluff (rock, NW corner); the Ore barn (long, north-south;
//     the back road bends round it); the Coal tipple (a raised coal deck at +7 north of the
//     rail approach); the Scale house (an L between the gate street and the south street); the
//     Gang house (south of the yard, the back road bends round it); and the Freight shed.
//   Blue's town, Steam row: Signal hill (rock, NE); the Yard office (an L on the rim between
//     the pool ramp and the Ford); the Engine house (the longest building, roof at +7 south of
//     the rail approach); the Pump shed on the back road; the Water-tower house and the tower.
//   Each back road links the three crossings behind cover and is shorter than the enemy's
//     rotation through the riverbed.
//   Each town has one sloped roof robots can drive onto (9 m ridge, `roofFloor` pieces): red's
//     Scale house bar over the gate street, blue's boiler hall over the rail street, each up its
//     own jump pad on the home side (see "the reachable roofs" below).
//   Bases: a yard with three ground gates (mid, north, south), a baffle outside the mid gate,
//     screens inside the side gates, a camera bay behind the spawns.
//
// Numbers (guide): doors and passages >= 8 m, crossings >= 12 m, ceilings >= 6 m clear,
// storey 7 m, ramps 1 : 3, lifts 6 x 6 m. Masses of 9 m break sight lines; boxcars (4 m) hide a
// body only; 3 m screens on the upper floor.

import type { Vec3 } from '../types';
import { arenaWalls, block, decal, pillar, ramp, slab, span, sunkenGround, wallX, wallZ, type Pit } from './kit';
import { GULCH2_AREAS } from './gulch2.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 204;
const D = 140;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/** The riverbed floor. */
const BED = -7;
/** Ramp from the bed to the yards, 1 : 3. */
const BED_RAMP = -BED * 3;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
const PARAPET = 1.2;
/** Boxcars: body cover, the camera sees over them. */
const CAR = 4;
const SAND = { slow: 0.25, solid: false };

/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on the upper floor. */
const rail = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', UP);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'wallMid'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/** Cover on the upper floor: a 3 m wall, the least that hides a robot. */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);
/** Hoodoo: a rock pillar standing in the riverbed, 14 m from the bed floor (8 m over the banks). */
const hoodoo = (x: number, z: number, d: number): MapPrimitive => pillar(x, z, d, 8 - BED, 'rock', BED);
/** Boxcar on the ground. */
const car = (x0: number, x1: number, z0: number, z1: number, base = 0): MapPrimitive => span(x0, x1, z0, z1, CAR, 'railcar', base);

// ---- ground: the yards with the riverbed and the ramp notches cut into the banks --------

/** The three reaches of the riverbed (north reach west, south reach east). */
const NORTH = { x0: -22, x1: 6, z0: 22, z1: 71 };
const POOL = { x0: -14, x1: 14, z0: -24, z1: 22 };
const SOUTH = { x0: -6, x1: 22, z0: -71, z1: -24 };
const pits: Pit[] = [
  { ...NORTH, floor: BED },
  { ...POOL, floor: BED },
  { ...SOUTH, floor: BED },
  // Ramp notches in the banks (the ramps fill them).
  { x0: -34, x1: -22, z0: 26, z1: 48, floor: BED }, // Mule cut (red, to the Ford)
  { x0: 6, x1: 6 + BED_RAMP, z0: 48, z1: 60, floor: BED }, // Wash ramp (blue, to the Ford)
  { x0: -14 - BED_RAMP, x1: -14, z0: -20, z1: -10, floor: BED }, // red, Bridge pool
  { x0: 14, x1: 14 + BED_RAMP, z0: 10, z1: 20, floor: BED }, // blue, Bridge pool
  { x0: -6 - BED_RAMP, x1: -6, z0: -40, z1: -30, floor: BED }, // red, South reach
  { x0: 22, x1: 22 + BED_RAMP, z0: -36, z1: -26, floor: BED }, // blue, South reach
];

const bedRamps: MapPrimitive[] = [
  // Mule cut: along red's bank, top at z 26, down northward to the Ford.
  ramp(-28, 26 + BED_RAMP / 2, 12, BED_RAMP, -BED, '-z', 'ramp', BED),
  // Wash ramp: blue drives straight down westward under the arch.
  ramp(6 + BED_RAMP / 2, 54, 12, BED_RAMP, -BED, '+x', 'ramp', BED),
  ramp(-14 - BED_RAMP / 2, -15, 10, BED_RAMP, -BED, '-x', 'ramp', BED),
  ramp(14 + BED_RAMP / 2, 15, 10, BED_RAMP, -BED, '+x', 'ramp', BED),
  ramp(-6 - BED_RAMP / 2, -35, 10, BED_RAMP, -BED, '-x', 'ramp', BED),
  ramp(22 + BED_RAMP / 2, -31, 10, BED_RAMP, -BED, '+x', 'ramp', BED),
];

// ---- bases ------------------------------------------------------------------------------

/** Red depot yard x -102..-77, z -38..14 (centred at z -12); blue x 77..102, z -14..38. */
const RZ = -12;
const BZ = 12;
const bases: MapPrimitive[] = [
  ...wallZ(-77, -38, 14, STOREY, 'wallRed', 0, [[RZ - 5, RZ + 5]]),
  ...wallX(14, -102, -77, STOREY, 'wallRed', 0, [[-86, -78]]),
  ...wallX(-39, -102, -77, STOREY, 'wallRed', 0, [[-86, -78]]),
  decal(-98, -80, RZ - 12, RZ + 12, 'baseRed'),
  span(-92, -77, 7, 9, STOREY, 'wallRed'),
  span(-77, -76, 14, 15, STOREY, 'wallRed'), // corner post
  span(-92, -77, -33, -31, STOREY, 'wallRed'),
  // baffle outside the mid gate (on south to z -29: it also keeps the Scale-house roof's south-west
  // corner from seeing into the yard)
  tall(-66, -62, -29, RZ + 12, 'wallRed'),
  ...wallZ(76, -14, 38, STOREY, 'wallBlue', 0, [[BZ - 5, BZ + 5]]),
  ...wallX(38, 77, 102, STOREY, 'wallBlue', 0, [[78, 86]]),
  ...wallX(-15, 77, 102, STOREY, 'wallBlue', 0, [[78, 86]]),
  decal(80, 98, BZ - 12, BZ + 12, 'baseBlue'),
  span(77, 90, 31, 33, STOREY, 'wallBlue'),
  span(77, 90, -9, -7, STOREY, 'wallBlue'),
  tall(62, 66, BZ - 12, BZ + 12, 'wallBlue'),
];

// ---- the Ford and the Rock arch (north) --------------------------------------------------

const ford: MapPrimitive[] = [
  // The arch over the bed (5 m clear under it) and its west abutment on red's bank.
  span(NORTH.x0, NORTH.x1, 48, 60, 10, 'rock', -1),
  span(-40, NORTH.x0, 48, 60, TALL, 'rock'),
  // A hoodoo (rock pillar) in the north reach.
  hoodoo(-9, 34, 10),
];

// ---- the Rail bridge (centre) -------------------------------------------------------------

const BRIDGE = { x0: POOL.x0, x1: POOL.x1, z0: -9, z1: 9 };
const bridge: MapPrimitive[] = [
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z1, 1, 'deck', -1),
  // Girders along both edges.
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z1 - 1, BRIDGE.z1, PARAPET, 'trim'),
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z0 + 1, PARAPET, 'trim'),
  // Rolling stock on the deck, one at each end on alternate sides: a boxcar (4 m) at the west
  // end, a double-stack (9 m) at the east end; they overlap across the centre line, so the deck
  // is never a clear tube. Each stands on a pier against the bank, so
  // the Bridge pool under the middle stays open (and nothing can be driven "through" a car).
  car(-14, -8, -1, 3),
  span(-14, -8, -1, 3, -1 - BED, 'sandstone', BED),
  span(8, 14, -3, 1, TALL, 'railcar'),
  span(8, 14, -3, 1, -1 - BED, 'sandstone', BED),
];

// ---- the Trestle and its two buildings (south) --------------------------------------------

const TRESTLE = { x0: SOUTH.x0, x1: SOUTH.x1, z0: -66, z1: -56 };

/** Freight shed (red): x -40..-6, z -70..-48. Lift in the north-west corner. */
const SHED_LIFT: [number, number, number, number] = [-38.5, -31.5, -55.5, -48.5];
const shed: MapPrimitive[] = [
  ...wallZ(-40, -70, -49, STOREY, 'wallRed', 0, [[-61, -53]]),
  ...wallZ(-7, -70, -49, STOREY, 'wallRed'),
  ...wallX(-49, -40, -6, STOREY, 'wallRed', 0, [[-30, -22]]),
  ...slab(-40, -6, -70, -48, 1, 'deck', STOREY, SHED_LIFT),
  // Ramp from the Wagon road, along the south wall, onto the roof's west edge.
  ramp(-50.5, -66, 8, 21, UP, '+x'),
  // Roof: rail on the bed side (gap for the trestle), shaft screen toward the trestle landing.
  rail(-7, -6, -56, -55),
  rail(-7, -6, -70, -66),
  span(-31.5, -30.5, -55.5, -48.5, 3, 'wallUp', UP),
  span(-31.5, -30.5, -55.5, -49, STOREY, 'wallRed'), // ground-floor wall under it
  rail(-40, -39, -62, -48),
  // Inside: a block before the west door (no line through the shed).
  span(-30, -27, -62, -54, STOREY, 'wallRed'),
  // Corner hideout over the bed and the south ramp (shielded north and east).
  screen(-14, -6, -49, -48),
  screen(-7, -6, -55, -49),
  // A screen mid-roof, over the inner block (shielded east and west).
  screen(-30, -27, -62, -54), // over the inner block
];

/** Water-tower house (blue): x 22..56, z -70..-36 (its north wall is the south edge of blue's south ramp). Lift in the middle, closed east and west. */
const HOUSE_LIFT: [number, number, number, number] = [37.5, 44.5, -55.5, -48.5];
const house: MapPrimitive[] = [
  ...wallZ(22, -70, -36, STOREY, 'wallBlue'),
  ...wallZ(55, -70, -36, STOREY, 'wallBlue', 0, [[-66, -58]]),
  ...wallX(-37, 22, 56, STOREY, 'wallBlue', 0, [[42, 50]]),
  ...slab(22, 56, -70, -36, 1, 'deck', STOREY, HOUSE_LIFT),
  // Ramp from the Pipeline road onto the roof's east edge.
  ramp(66.5, -44, 8, 21, UP, '-x'),
  // Inside: a block south of the north door.
  span(47, 55, -48, -45, STOREY, 'wallBlue'),
  rail(22, 23, -56, -44),
  rail(30, 40, -37, -36), // over blue's south ramp
  rail(22, 23, -70, -66),
  span(36.5, 37.5, -55.5, -48.5, 3, 'wallUp', UP),
  span(36.5, 37.5, -55.5, -48.5, STOREY, 'wallBlue'), // ground-floor wall under it
  rail(44.5, 45.5, -55.5, -48.5),
  // Hideout on the north-west corner (shielded north and west), screen toward the trestle.
  screen(22, 30, -37, -36),
  screen(22, 23, -44, -37),
  screen(30, 31, -66, -60),
  span(30, 31, -66, -60, STOREY, 'wallBlue'), // ground-floor wall under it
  // The water tower: the tallest landmark on the map.
  pillar(66, -60, 9, 20, 'tank'),
];

const trestle: MapPrimitive[] = [
  deckSlab(TRESTLE.x0, TRESTLE.x1, TRESTLE.z0, TRESTLE.z1),
  rail(TRESTLE.x0, TRESTLE.x1, TRESTLE.z0, TRESTLE.z0 + 1),
  rail(TRESTLE.x0, TRESTLE.x1, TRESTLE.z1 - 1, TRESTLE.z1),
  // Cross screens on alternate sides: 5 m to pass.
  screen(2, 3, TRESTLE.z0 + 1, TRESTLE.z0 + 5),
  screen(13, 14, TRESTLE.z1 - 5, TRESTLE.z1 - 1),
  // Bents: posts down to the bed.
  span(2, 4, -66, -64, STOREY - BED, 'timber', BED),
  span(2, 4, -58, -56, STOREY - BED, 'timber', BED),
  span(12, 14, -66, -64, STOREY - BED, 'timber', BED),
  span(12, 14, -58, -56, STOREY - BED, 'timber', BED),
];

// ---- the banks ----------------------------------------------------------------------------

// Each bank is a small town of a few large named masses; the gaps between them are its
// streets: a front street along the rim, the back road behind, and cross streets to the crossings.

/** Red's town, "Cinder flats": rock, coal and the scale yard. */
const west: MapPrimitive[] = [
  block(-50, 65, 24, 10, 10, 'rock', 0, { rotY: 15 }), // Cinder bluff: an outcrop set at an angle off the north rim
  tall(-78, -56, 24, 48, 'timber'), // Ore barn: long, north-south, the back road bends round it
  // Coal tipple: a raised coal deck at +7 beside the rail approach (pad from the rail street).
  span(-44, -24, 4, 18, UP, 'deck'),
  // Scale house: an L (the bar along the south street, the leg toward the gate street). The bar
  // is red's reachable roof (see roofs below): 7 m walls under a gable.
  span(-54, -40, -34, -22, UP, 'wallMid'),
  tall(-54, -48, -22, -16),
  tall(-68, -56, -50, -42, 'wallRed'), // Gang house: south of the yard, the back road bends round it
];
/** Tipple deck: 3 m cover on the corner over the bridge approach (south and east), rail where the pad lands. */
const tipple: MapPrimitive[] = [
  screen(-32, -24, 4, 5),
  screen(-25, -24, 5, 11),
  rail(-44, -24, 17, 18),
];

/** Blue's town, "Steam row": the engine house, the yard office, the pump shed. */
const east: MapPrimitive[] = [
  block(46, 64, 22, 12, 10, 'rock', 0, { rotY: -20 }), // Signal hill: an outcrop set at an angle off the north rim
  // Yard office: an L (the bar on the rim by the pool ramp, the leg north toward the Ford).
  tall(22, 38, 20, 32),
  tall(30, 38, 32, 48),
  // Engine house: the longest building, roof at +7 over the bridge approach (pad from the rail street).
  span(26, 44, -26, -4, UP, 'deck'),
  span(44, 60, -26, -4, UP, 'timber'), // its boiler hall: blue's reachable roof (see roofs below), 7 m walls under a gable
  tall(68, 77, -26, -10), // Pump shed against the yard wall: the back road bends round it
];
/** Engine-house roof: 3 m cover on the corner over the bridge approach (north and west). */
const engineRoof: MapPrimitive[] = [
  screen(26, 32, -5, -4),
  screen(26, 27, -12, -5),
  rail(36, 44, -26, -25),
  rail(26, 27, -26, -12), // west edge over the rim kerb
  rail(43, 44, -25, -4), // east edge: the boiler-hall roof beside it is a different place (below)
];

// ---- the reachable roofs: one per team ------------------------------------------------------
//
// DECISION (2026-11-13, measured: tests/roofs.gulch2.test.ts). One sloped roof per team, of the
// same worth: red's Scale house bar and blue's boiler hall, each cut down to 7 m walls under a
// gable whose eaves sit at 7 m and ridge at 9 m (red 14 m wide at 1 : 3.5, blue 16 m at 1 : 4),
// each with a 3 m stack through its ridge. The way up is a jump pad (owner: "dont use ramps use
// jump pads") in the alley on the home side of the building, landing on the home-side slope: the
// far side of the ridge from the lane the roof overlooks. Red: the back-road alley between the
// mid-gate baffle and the Scale house; the roof overlooks the gate street, red's South-reach ramp
// and the Trestle approach. Blue: the alley between the boiler hall and the Pump shed; the roof
// overlooks the rail street east of the bridge and the Engine-house roof. The way down is driving
// off an eave (7 m: red's east eave onto the gate street, either gable at its eaves). Ridge from
// spawn through the pads: red 6.7 s, blue 7.9 s; the enemy uses the same pads, 13+ s later. Both
// roofs ~45 m from the hold point. A 2 m ridge hides a body, not a turret: the stacks are the 3 m
// cover. Why these: the look builder's two candidates differed (9-11 m against 11-13 m from a pad
// deck); cut to the same 7/9 m, each with its own pad from home ground, they pair up. Screens
// stand where the sight checks need them: nothing on either roof sees into a spawn or a base gate
// (the mid-gate baffle runs on to z -29 past red's south-west corner; blue's east eave carries a
// 3 m fire wall, open only where the pad flies over a rail, and a screen round its south-east
// corner; a second flue stands at the ridge's north end).
const RF = { roofFloor: true };
const roofs: MapPrimitive[] = [
  // red: the Scale house bar, ridge along z at x -47
  ramp(-50.5, -28, 12, 7, 2, '+x', 'roofRed', UP, RF),
  ramp(-43.5, -28, 12, 7, 2, '-x', 'roofRed', UP, RF),
  span(-48, -46, -31, -29, 5, 'stackRed', UP), // brick chimney through the ridge
  // blue: the boiler hall, ridge along z at x 52
  ramp(48, -15, 22, 8, 2, '+x', 'roofBlue', UP, RF),
  ramp(56, -15, 22, 8, 2, '-x', 'roofBlue', UP, RF),
  span(51, 53, -18, -16, 5, 'stackBlue', UP), // flue stacks through the ridge
  span(51, 54, -6, -4, 5, 'stackBlue', UP),
  screen(59, 60, -22, -4), // fire wall on the east eave (the roof does not see into blue's yard), open where the pad lands
  screen(57, 60, -26, -25.4), // and round the south-east corner
  span(59.4, 60, -25.4, -22, PARAPET, 'trim', UP), // a rail across the gap: the pad flies over it
];

/** Kerb on the rim (1.2 m: robots cannot drive over it). Gaps: ramp tops and the marked drops. */
const kerb = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim');
/** A marked drop point: a gap in the kerb, striped. */
const drop = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => decal(x0, x1, z0, z1, 'hazardStripe');
const rims: MapPrimitive[] = [
  // West rim. Drops: the north corner by the tipple, the south corner, beside the shed.
  kerb(-23, -22, 22, 26),
  kerb(-35, -34, 26, 48), // Mule cut, west side
  kerb(-15, -14, 9, 16),
  drop(-22, -14, 16, 22), // the north corner: into the pool or the north reach
  kerb(-32, -14, -10, -9), // red pool ramp, north side
  kerb(-32, -14, -21, -20), // red pool ramp, south side
  kerb(-15, -14, -24, -21),
  drop(-14, -6, -27, -24),
  kerb(-7, -6, -30, -24),
  kerb(-24, -7, -30, -29), // red south ramp, north side
  kerb(-24, -6, -41, -40), // red south ramp, south side
  drop(-9, -6, -48, -41),
  // East rim. Drops: by the yard office, beside the pool south of the bridge, the south corner.
  kerb(6, 7, 22, 30),
  kerb(6, 7, 38, 48),
  drop(6, 9, 30, 38),
  kerb(6, 24, 47, 48), // Wash ramp, south side
  kerb(6, 14, 22, 23),
  kerb(14, 22, 20, 22),
  kerb(14, 32, 9, 10), // blue pool ramp, south side
  kerb(14, 15, -24, -20),
  drop(14, 17, -20, -9),
  kerb(22, 26, -26, -24),
  drop(14, 22, -24, -21),
];

const bed: MapPrimitive[] = [
  // Loose sand in the dead ends at both ends of the bed (off the ramp lines and the drops).
  // Rock under the trestle's west end (top at +5, under the deck): ends the line along the bed.
  span(-6, 2, -70, -60, 5 - BED, 'rock', BED),
  decal(12, 22, -71, -66, 'sand', BED, SAND),
  hoodoo(8, -34, 12),
];

// ---- the canyon outline ----------------------------------------------------------------
// The bounds are a rectangle (the nav grid needs one) but the floor is a canyon: out-of-bounds
// rock (wall, 12 m) fills what is left. The north rim runs behind the arch (the arch's north
// face is the canyon wall: the Ford is the waist); the two depots sit in lobes at the ends,
// their side gates opening into short lanes between the yard and the rock; the south corners
// are cut on the diagonal; the water tower stands on the south-east rock.
const outline: MapPrimitive[] = [
  span(-64, 64, 60, 71, 12 - BED, 'wall', BED), // north rim (also over the end of the riverbed)
  span(-86, -60, 58, 71, 12, 'wall'), // north-west, behind the barn street
  span(42, 102, 50, 71, 12, 'wall'), // north-east: the back road ends against it
  span(-102, -86, 15, 71, 12, 'wall'), // red lobe, north side
  span(-102, -86, -71, -39, 12, 'wall'), // red lobe, south side
  block(-86, -70, 22, 22, 12, 'wall', 0, { rotY: 45 }), // south-west chamfer
  span(86, 102, 39, 71, 12, 'wall'), // blue lobe, north side
  span(86, 102, -71, -15, 12, 'wall'), // blue lobe, south side
  span(66, 86, -71, -57, 12, 'wall'), // south-east, under the water tower
];

// ---- traversal, rooms -------------------------------------------------------------------

const jumpPads: JumpPadDef[] = [
  { pos: [-37, 0, -4], target: [-37, UP, 6], stopOnLanding: true }, // rail street -> Coal tipple deck
  { pos: [37, 0, 4], target: [37, UP, -7], stopOnLanding: true }, // rail street -> Engine-house roof
  // the reachable roofs: from the home-side alley beside each building onto its home-side slope
  { pos: [-57.5, 0, -26], target: [-51, 7 + 3 / 3.5, -26], stopOnLanding: true }, // back road -> Scale-house roof (red)
  { pos: [62, 0, -24], target: [56.5, 7.875, -24], stopOnLanding: true }, // Pump-shed alley -> boiler-hall roof (blue)
];

const elevators: ElevatorDef[] = [
  { pos: [-35, 0, -52], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Freight shed
  { pos: [41, 0, -52], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Water-tower house
];

const overhead = (name: string, x0: number, x1: number, z0: number, z1: number, base = 0, top = STOREY): InteriorDef => ({ name, floors: 0, base, min: [x0, z0], max: [x1, z1], top, front: '+x', roof: 'flat', openings: [] });
const interiors: InteriorDef[] = [
  {
    name: 'Freight shed',
    floors: 2,
    min: [-40, -70],
    max: [-6, -48],
    top: STOREY,
    front: '+z',
    roof: 'flat',
    openings: [
      { face: '-x', from: -61, to: -53, kind: 'door' },
      { face: '+z', from: -30, to: -22, kind: 'door' },
    ],
  },
  {
    name: 'Water-tower house',
    floors: 2,
    min: [22, -70],
    max: [56, -36],
    top: STOREY,
    front: '+z',
    roof: 'flat',
    openings: [
      { face: '+x', from: -66, to: -58, kind: 'door' },
      { face: '+z', from: 42, to: 50, kind: 'door' },
    ],
  },
  overhead('Rock arch', NORTH.x0, NORTH.x1, 48, 60, BED, -1),
  overhead('Rail bridge', BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z1, BED, -1),
  overhead('Trestle', TRESTLE.x0, TRESTLE.x1, TRESTLE.z0, TRESTLE.z1, BED, STOREY),
];

const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const GULCH2: MapDef = {
  id: 'gulch2',
  name: 'Gulch',
  theme: 'canyon',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [
    ...sunkenGround(W, D, pits, 'floor', 'gravel'),
    ...arenaWalls(W, D, 10, 'wall', { half: 32, depth: 8, dockH: 1.4, dock: 'dock' }),
    ...bedRamps,
    ...bases,
    ...ford,
    ...bridge,
    ...shed,
    ...house,
    ...trestle,
    ...west,
    ...tipple,
    ...east,
    ...engineRoof,
    ...roofs,
    ...rims,
    ...bed,
    ...outline,
  ],
  spawns: {
    red: [P(-90, 0, RZ), P(-90, 0, RZ - 5), P(-90, 0, RZ + 5), P(-93, 0, RZ - 9), P(-93, 0, RZ + 9)],
    blue: [P(90, 0, BZ), P(90, 0, BZ + 5), P(90, 0, BZ - 5), P(93, 0, BZ + 9), P(93, 0, BZ - 9)],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: P(-90, 0, RZ), blue: P(90, 0, BZ) },
  batteries: { red: P(-96, 0, RZ), blue: P(96, 0, BZ) },
  bombSpawns: { red: P(-99, 0, 11), blue: P(99, 0, -12) },
  bombTargets: { red: P(-99, 0, -35), blue: P(96, 0, 35) },
  pickups: [
    P(-8, BED, 54), // the Ford, under the arch
    P(-28, 0, 22), // top of Mule cut
    P(30, 0, 54), // top of the Wash ramp
    P(-8, 0, -5), // rail bridge
    P(8, BED, 12), // Bridge pool
    P(8, UP, -61), // trestle
    P(8, BED, -48), // South reach, under the trestle
    P(-24, 0, -54), // Freight shed floor
    P(30, 0, -48), // Water-tower house floor
    P(-50, 0, 12), // west yard
    P(54, 0, 2), // east rail street
    P(-70, 0, 50), // Wagon road, north
    P(64, 0, -20), // Pipeline road, south
  ],
  jumpPads,
  elevators,
  // (the two roof perches sit halfway up the front slopes, on the floor at 8.1 / 8 m; over 50 m from
  // the hold point, so the hold mode's overlook spots are unchanged)
  perches: [P(-10, UP, -52), P(28, UP, -46), P(8, UP, -61), P(-28, UP, 8), P(30, UP, -8), P(-44, 8.14, -28), P(48, 8, -18)],
  interiors,
  props: [],
  // King of the Yard: the middle of the Rail bridge, between the boxcar and the double-stack (both
  // outside the circle; the deck is all floor; both teams 10.9 s).
  holdPoint: { pos: P(0, 0, 0), radius: 8 },
  fairness: {
    contested: [
      { name: 'ford', pos: P(-8, BED, 54) },
      { name: 'rail bridge', pos: P(0, 0, -5) },
      { name: 'bridge pool', pos: P(0, BED, 2) },
      { name: 'trestle', pos: P(8, UP, -61) },
      { name: 'south reach', pos: P(8, BED, -48) },
      { name: 'north bend', pos: P(-6, BED, 24) },
      { name: 'south bend', pos: P(4, BED, -24) },
    ],
    entrances: {
      red: [
        { name: 'mid gate', pos: P(-76.5, 0, RZ) },
        { name: 'north gate', pos: P(-82, 0, 14.5) },
        { name: 'south gate', pos: P(-82, 0, -38.5) },
      ],
      blue: [
        { name: 'mid gate', pos: P(76.5, 0, BZ) },
        { name: 'north gate', pos: P(82, 0, 38.5) },
        { name: 'south gate', pos: P(82, 0, -14.5) },
      ],
    },
  },
  areas: GULCH2_AREAS,
  palette: {
    sky: '#c3cfd9',
    fog: '#ddd3c2',
    fogNear: 130,
    fogFar: 400,
    ambient: '#8c8478',
    hemiGround: '#7a6a58',
    sun: '#fff1dc',
    sunIntensity: 2.4,
    sunDir: [-0.4, 1, 0.45],
    materials: {
      floor: '#bdb2a2',
      gravel: '#9a8fc8',
      sand: '#e2c68e',
      rock: '#b5714e',
      sandstone: '#a8724f',
      wall: '#6a625a',
      dock: '#4f4943',
      wallRed: '#c47a70',
      wallBlue: '#6f8fc4',
      wallMid: '#8d939b',
      wallUp: '#d9a24e',
      roofRed: '#8a5a3c',
      roofBlue: '#6d675e',
      stackRed: '#8a4a36',
      stackBlue: '#4a4f55',
      deck: '#e3b25c',
      trim: '#ece8de',
      timber: '#8f7454',
      railcar: '#7d8a76',
      tank: '#7a8288',
      ramp: '#58b88e',
      lift: '#f2cc3a',
      baseRed: '#d9534f',
      baseBlue: '#4f7fd9',
      hazardStripe: '#e8c22e',
    },
  },
};
