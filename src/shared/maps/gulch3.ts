// Gulch on sculpted terrain (issue #91): a blockout of the Gulch whose riverbed, banks and bluffs
// are natural ground (MapDef.terrain, the kit in terrainKit.ts) instead of box slabs, notched
// ramps and vertical pit walls. A dev map like Terrain Lab: never in the rotation, the pickers or
// lobbies; played with `?map=gulch3`, measured by the tools by id (shared/maps/devMaps.ts). The
// owner plays it before the theme is dressed and decides when it replaces the live Gulch
// (gulch2.ts, which this file is derived from and does not change).
//
// 204 x 140 m, 5v5, three levels: the riverbed at -7 m (dipping to -8.5 m in the pool), the rail
// yards at 0 m, the trestle and the depot roofs at +7 m. Red base on -X, blue on +X. Not mirrored:
// fairness is measured (MapDef.fairness, sim/nav/measure.ts). Rules: research/map-building-guide.md.
//
// THE CROSSING MAP, as before: a dry river cuts the depot in two, and everyone has to get across
// it. Three crossings on three levels, and the bed itself as a fourth, hidden lane under all three.
// The towns, the bases, the bridge, the trestle, the arch and the roofs are the Gulch's own
// TypeScript pieces; what changed is the ground between them.
//
//   The riverbed. One wash (a carve) along a bent line: the North reach (centre x -8) bends at
//     z 34..20 into the Bridge pool (centre x 0) and again at z -18..-27 toward the South gorge
//     (centre x 8), so the two banks are not mirror images. The bed is 16 m of flat gravel between
//     BANKS OF 32 DEGREES: the character controller climbs them (a slow scramble, 72% speed), bots
//     and the measured routes keep off them (nav stops at 30 degrees). In the pool the bed dips
//     1.5 m (a bowl under the bridge). Scree fans (2 m mounds at the feet of the banks) are soft
//     cover in the bed.
//   The South gorge, under the trestle: a narrower wash (14 m) between 45-degree cliffs that
//     robots slide down and cannot climb, between the Freight shed and the Water-tower house.
//   The ways in: six DRIVABLE WASHES, cut diagonally through the banks at 1 : 3 or gentler (they
//     replace the six notched ramps): three per bank, one to each reach, as the six ramps were: each
//     reach keeps a way down from both banks, which its contested point is measured on. Red: Mule cut
//     (to the Ford), the pool cut, the gorge cut; blue: the Wash (to the Ford), the pool cut, the
//     gorge cut.
//   North: the FORD (-7) under the ROCK ARCH, as before. Centre: the RAIL BRIDGE (0), 30 m long, on
//     ROCK ABUTMENTS: within 12 m of the bridge the pool's banks stand at 45 degrees from crests
//     1 m in under each end of the deck (a bridge spans the narrows), blending back into the 32
//     degree banks beyond; the hold point is the deck's middle. South: the TRESTLE (+7) between
//     red's Freight shed and blue's Water-tower house, rim to rim over the gorge.
//   The two bluffs (Cinder bluff, Signal hill) are terrain too: 10 m rock tops with cliffs of
//     about 72 degrees, on the same outlines as the live Gulch's boxes.
//   Kerbs (1.2 m) along the rim beside each bridge end, on the side away from that bank's pool cut:
//     the bridge approach does not run straight off the bank.
//
// What terrain replaced: the ground slabs and the nine pit boxes of sunkenGround, the six notched
// bed ramps, the vertical bed walls, the two bluff boxes, the piers under the bridge's cars, and
// the rim kerbs with their striped drop points: the 32-degree banks are the drop points now (going
// down one is a choice; a player climbs back slowly, bots never), so a kerb along every rim would
// only wall off the scramble. Pieces standing on the ground are sunk below the ground under their
// footprint (grounded(), at the bottom of the file), so nothing floats on a slope or shows a gap.
//
// The towns (Cinder flats, Steam row), the bases, the reachable roofs and the trestle buildings
// are as in gulch2.ts, with the Water-tower house 2 m shorter on its north side (room for blue's
// gorge cut beside the Engine house) and a pipe rack on the Pipeline road (it closes the line
// along that cut).

import type { Vec3 } from '../types';
import { block, decal, pillar, ramp, slab, span, wallX, wallZ, endWallWithBay } from './kit';
import { containsXZ, footprintOf } from './solids';
import { bakeTerrain, terrainHeightAt, type BakedTerrain } from './terrain';
import { bank, bench, defineTerrain, hill, intersect, noise, plateau, wash, type Feature, type XZ } from './terrainKit';
import { GULCH3_AREAS } from './gulch3.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 204;
const D = 140;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/** The riverbed floor (the pool dips below it). */
const BED = -7;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
const PARAPET = 1.2;
/** Boxcars: body cover, the camera sees over them. */
const CAR = 4;
const SAND = { slow: 0.25, solid: false, drape: true };
/** Pieces up to this tall are cover (sunk 1 m by grounded()); taller ones are walls (2 m). */
const COVER_H = 2.6;

/** Grades (rise per metre): banks that stop bots (32°), cliffs robots slide down (45°), a scree fan's steepest (27°), building pads' skirts. */
const GRADE_BANK = 0.625;
const GRADE_CLIFF = 1;
const GRADE_SCREE = 0.5;
const GRADE_PAD = 0.5;
/** Flat bed widths: the reaches and the pool, the South gorge. */
const BED_WIDTH = 16;
const GORGE_WIDTH = 14;
/** Width of a drivable wash (a way into the bed). */
const CUT_WIDTH = 10;

// ---- the ground -------------------------------------------------------------------------------

/** The river's centre line: North reach (x -8), the Bridge pool (x 0), toward the gorge. */
const RIVER: readonly XZ[] = [
  [-8, 76],
  [-8, 34],
  [0, 20],
  [0, -18],
  [5, -27],
];
/** The South gorge's centre line (x 8), from the pool's south end to the south wall. */
const GORGE: readonly XZ[] = [
  [6, -24],
  [8, -32],
  [8, -76],
];

/** A drivable wash from its top `top` (street, 0) down to its foot `foot` on the bed. */
interface Cut {
  name: string;
  top: XZ;
  foot: XZ;
  width?: number;
  /** Side grade (default GRADE_BANK). */
  sides?: number;
}
const CUTS: readonly Cut[] = [
  { name: 'Mule cut', top: [-34, 28], foot: [-14, 38] },
  { name: 'the Wash', top: [21, 53], foot: [-1, 53] },
  { name: 'red pool cut', top: [-29, -20], foot: [-8, -11] },
  { name: 'blue pool cut', top: [30, 11], foot: [8, 16] },
  { name: 'red gorge cut', top: [-20, -38], foot: [1, -36] },
  { name: 'blue gorge cut', top: [36, -32], foot: [15, -32], width: 8, sides: GRADE_CLIFF },
];

/** Scree fans at the feet of the banks: 2 m mounds of loose rock (soft cover in the bed). */
const SCREE: readonly XZ[] = [
  [1, 38],
  [-9, 9],
  [1.5, -50],
];

/**
 * The two bluffs, outcrops set at an angle off the north rim (the live Gulch's rock boxes, used here
 * only for their outlines): Cinder bluff in red's north-west, Signal hill in blue's north-east.
 */
const BLUFFS: readonly MapPrimitive[] = [block(-50, 65, 24, 10, 10, 'rock', 0, { rotY: 15 }), block(46, 64, 22, 12, 10, 'rock', 0, { rotY: -20 })];
/** A bluff's rock top over the yards and its cliff (about 72°: nobody climbs it, robots slide off). */
const BLUFF_HEIGHT = 10;
const GRADE_BLUFF = 3;

/** A level pad under a building, a lift, a pad launch or a bridge end (the last features: they win). */
const pad = (x0: number, x1: number, z0: number, z1: number, grade = GRADE_PAD) => bench({ shape: { min: [x0, z0], max: [x1, z1] }, y: 0, grade });

/** The abutments' crests stand this far off the pool's centre line (x 0): 1 m in under each end of the 30 m deck, so the ground meets the deck's end level. */
const ABUTMENT = 14;
/**
 * A rock abutment on side `s` (-1 west, +1 east) of the pool: level 0 behind a crest at x = s × 14,
 * falling at 45° to the bed (7 m below at the bed's edge), where it stands within 12 m of the
 * bridge's centre line; beyond that it falls away at the banks' grade (a plateau's side), so the
 * 45° faces blend back into the 32° banks along the river.
 */
function abutment(s: -1 | 1): Feature {
  const x = s * ABUTMENT;
  return intersect(
    bank({ line: [[x, -40], [x, 40]], top: 0, grade: GRADE_CLIFF, toward: [0, 0] }),
    plateau({ shape: { min: [s < 0 ? -40 : 8, -12], max: [s < 0 ? -8 : 40, 12] }, height: 0, grade: GRADE_BANK }),
  );
}

/**
 * A dip in the bed only: a bowl `depth` m below the bed at `at`, flat out to `radius`, its side
 * rising at `grade` until it meets the bed. Unlike the kit's hollow (whose side runs on at its
 * grade into everything round it), it touches nothing above the bed, so the banks and the yards
 * round the pool keep their shape. (+ − × ÷ and √ only: the determinism rule in terrainKit.ts.)
 */
function bedDip(o: { at: XZ; depth: number; radius: number; grade: number }): Feature {
  const height = (x: number, z: number): number => {
    const dx = x - o.at[0];
    const dz = z - o.at[1];
    return BED - o.depth + o.grade * Math.max(0, Math.sqrt(dx * dx + dz * dz) - o.radius);
  };
  return { mode: 'carve', height, apply: (g, x, z) => (g > BED ? g : Math.min(g, height(x, z))) };
}

const TERRAIN = defineTerrain({
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  features: [
    // the yards: dirt, nowhere quite flat (±0.25 m, at most ~4°)
    noise({ seed: 91, amplitude: 0.25, scale: 18, octaves: 2 }),
    // the river: the reaches and the pool, then the gorge (their carves meet at z -24..-30)
    wash({ path: RIVER, bed: BED, width: BED_WIDTH, grade: GRADE_BANK }),
    wash({ path: GORGE, bed: BED, width: GORGE_WIDTH, grade: GRADE_CLIFF }),
    // the pool's bowl under the bridge: 1.5 m below the bed at the middle, sides at 14°
    bedDip({ at: [0, 3], depth: 1.5, radius: 2, grade: 0.25 }),
    // rock abutments at the bridge: within 12 m of it the pool's banks stand at 45° from 14 m off the
    // centre line (1 m in under each end of the deck), blending back into the 32° banks beyond
    ...([-1, 1] as const).map((s) => abutment(s)),
    // the drivable washes
    ...CUTS.map((c) => wash({ path: [c.top, c.foot], bed: [0, BED], width: c.width ?? CUT_WIDTH, grade: c.sides ?? GRADE_BANK })),
    // the bluffs: rock tops on the outlines of the live Gulch's boxes
    ...BLUFFS.map((b) => plateau({ shape: footprintOf(b), height: BLUFF_HEIGHT, grade: GRADE_BLUFF })),
    // scree fans, standing in the bed against the banks
    ...SCREE.map((at) => hill({ at, height: BED + 2, grade: GRADE_SCREE, base: BED })),
    // pads: the bases (to the camera bays), the trestle buildings with their ramps, the bridge ends, the jump pads
    pad(-104, -76, -40, 16),
    pad(76, 104, -16, 40),
    pad(-64, -8, -71, -47),
    pad(23, 57, -71, -38.5, 2),
    pad(55, 79, -49, -39),
    pad(-26, -14, -9, 9, 2),
    pad(14, 26, -9, 9, 2),
    pad(-39, -35, -6, -2),
    pad(35, 39, 2, 6),
    pad(-59.5, -55.5, -28, -24),
    pad(60, 64, -26, -22),
  ],
  hash: '0c675675',
});

const GROUND: BakedTerrain = bakeTerrain(TERRAIN);
/** Ground height at world xz. */
export const groundAt = (x: number, z: number): number => terrainHeightAt(GROUND, x, z);

// ---- piece helpers ------------------------------------------------------------------------------

/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on the upper floor. */
const rail = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', UP);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'wallMid'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/** Cover on the upper floor: a 3 m wall, the least that hides a robot. */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);
/** Hoodoo: a rock pillar standing in the riverbed, 15 m from the bed floor. */
const hoodoo = (x: number, z: number, d: number): MapPrimitive => pillar(x, z, d, 8 - BED, 'rock', BED);
/** Boxcar on the ground. */
const car = (x0: number, x1: number, z0: number, z1: number, base = 0): MapPrimitive => span(x0, x1, z0, z1, CAR, 'railcar', base);
/** Kerb on the rim (1.2 m: robots cannot drive over it). */
const kerb = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim');

// ---- the arena -----------------------------------------------------------------------------------

/** Perimeter walls (10 m) and the camera bays behind the spawns (sunk below the ground by grounded()). */
const BAY = { half: 32, depth: 8, dockH: 1.4, dock: 'dock' };
const arena: MapPrimitive[] = [
  span(-W / 2 - 1, W / 2 + 1, D / 2, D / 2 + 1, 10, 'wall'),
  span(-W / 2 - 1, W / 2 + 1, -D / 2 - 1, -D / 2, 10, 'wall'),
  ...endWallWithBay(-1, W, D / 2 + 1, 10, 'wall', BAY),
  ...endWallWithBay(1, W, D / 2 + 1, 10, 'wall', BAY),
];

// ---- bases ------------------------------------------------------------------------------

/** Red depot yard x -102..-77, z -38..14 (centred at z -12); blue x 77..102, z -14..38. */
const RZ = -12;
const BZ = 12;
const bases: MapPrimitive[] = [
  ...wallZ(-77, -38, 14, STOREY, 'wallRed', 0, [[RZ - 5, RZ + 5]]),
  ...wallX(14, -102, -77, STOREY, 'wallRed', 0, [[-86, -78]]),
  ...wallX(-39, -102, -77, STOREY, 'wallRed', 0, [[-86, -78]]),
  decal(-98, -80, RZ - 12, RZ + 12, 'baseRed', 0, { drape: true }),
  span(-92, -77, 7, 9, STOREY, 'wallRed'),
  span(-77, -76, 14, 15, STOREY, 'wallRed'), // corner post
  span(-92, -77, -33, -31, STOREY, 'wallRed'),
  // baffle outside the mid gate (on south to z -29: it also keeps the Scale-house roof's south-west
  // corner from seeing into the yard)
  tall(-66, -62, -29, RZ + 12, 'wallRed'),
  ...wallZ(76, -14, 38, STOREY, 'wallBlue', 0, [[BZ - 5, BZ + 5]]),
  ...wallX(38, 77, 102, STOREY, 'wallBlue', 0, [[78, 86]]),
  ...wallX(-15, 77, 102, STOREY, 'wallBlue', 0, [[78, 86]]),
  decal(80, 98, BZ - 12, BZ + 12, 'baseBlue', 0, { drape: true }),
  span(77, 90, 31, 33, STOREY, 'wallBlue'),
  span(77, 90, -9, -7, STOREY, 'wallBlue'),
  tall(62, 66, BZ - 12, BZ + 12, 'wallBlue'),
];

// ---- the Ford and the Rock arch (north) --------------------------------------------------

/** The arch spans the bed and red's bank (5-6 m clear over the bed); blue's Wash comes in beside its east end. */
const ARCH = { x0: -28, x1: -1, z0: 48, z1: 60 };
const ford: MapPrimitive[] = [
  span(ARCH.x0, ARCH.x1, ARCH.z0, ARCH.z1, 10, 'rock', -1),
  span(-40, ARCH.x0, ARCH.z0, ARCH.z1, TALL, 'rock'), // its west abutment on red's bank
  hoodoo(-12, 30, 6), // a hoodoo at the west foot of the north bend
];

// ---- the Rail bridge (centre) -------------------------------------------------------------

/** 30 m from abutment to abutment (their crests are 14 m off the pool's centre line, 1 m in under each end). */
const BRIDGE = { x0: -15, x1: 15, z0: -9, z1: 9 };
/** The deck and the kerbs at the bridge ends (they stand on the ground). */
const bridge: MapPrimitive[] = [
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z1, 1, 'deck', -1),
  // Kerbs where the abutment's rim turns away beside each bridge end, on the side away from that
  // bank's pool cut (1.2 m, along the top of the slope):
  // the approach does not run off the bank.
  kerb(-22, -15, 12, 13),
  kerb(15, 22, -13, -12),
];
/** Standing on the deck (y 0): left out of grounded(). */
const bridgeTop: MapPrimitive[] = [
  // Girders along both edges.
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z1 - 1, BRIDGE.z1, PARAPET, 'trim'),
  span(BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z0 + 1, PARAPET, 'trim'),
  // Rolling stock, one near each end on alternate sides, over the abutments: a boxcar (4 m) at the
  // west end, a double-stack (9 m) at the east end; they overlap across the centre line, so the
  // deck is never a clear tube. (No piers under them: the abutments' 45° rock lies there, and a
  // pier's face would stand 5 m tall beside the slope.)
  car(-14, -8, -1, 3),
  span(8, 14, -3, 1, TALL, 'railcar'),
];

// ---- the Trestle and its two buildings (south) --------------------------------------------

/** The trestle spans the gorge from rim to rim (x -6..22) at +7. */
const TRESTLE = { x0: -6, x1: 22, z0: -66, z1: -56 };

/** Freight shed (red): x -40..-6, z -70..-48, on the gorge's west rim. Lift in the north-west corner. */
const SHED_LIFT: [number, number, number, number] = [-38.5, -31.5, -55.5, -48.5];
const shed: MapPrimitive[] = [
  ...wallZ(-40, -70, -49, STOREY, 'wallRed', 0, [[-61, -53]]),
  ...wallZ(-7, -70, -49, STOREY, 'wallRed'),
  ...wallX(-49, -40, -6, STOREY, 'wallRed', 0, [[-30, -22]]),
  ...slab(-40, -6, -70, -48, 1, 'deck', STOREY, SHED_LIFT),
  // Ramp from the Wagon road, along the south wall, onto the roof's west edge.
  ramp(-50.5, -66, 8, 21, UP, '+x'),
  // Roof: rail on the gorge side (gap for the trestle), shaft screen toward the trestle landing.
  rail(-7, -6, -56, -55),
  rail(-7, -6, -70, -66),
  span(-31.5, -30.5, -55.5, -48.5, 3, 'wallUp', UP),
  span(-31.5, -30.5, -55.5, -49, STOREY, 'wallRed'), // ground-floor wall under it
  rail(-40, -39, -62, -48),
  // Inside: a block before the west door (no line through the shed).
  span(-30, -27, -62, -54, STOREY, 'wallRed'),
  // Corner hideout over the gorge and red's gorge cut (shielded north and east).
  screen(-14, -6, -49, -48),
  screen(-7, -6, -55, -49),
  // A screen mid-roof, over the inner block (shielded east and west).
  screen(-30, -27, -62, -54),
];

/** Water-tower house (blue): x 22..56, z -70..-38, on the gorge's east rim. Lift in the middle, closed east and west. */
const HOUSE_LIFT: [number, number, number, number] = [37.5, 44.5, -55.5, -48.5];
const HOUSE_N = -38;
const house: MapPrimitive[] = [
  ...wallZ(22, -70, HOUSE_N, STOREY, 'wallBlue'),
  ...wallZ(55, -70, HOUSE_N, STOREY, 'wallBlue', 0, [[-66, -58]]),
  ...wallX(HOUSE_N - 1, 22, 56, STOREY, 'wallBlue', 0, [[42, 50]]),
  ...slab(22, 56, -70, HOUSE_N, 1, 'deck', STOREY, HOUSE_LIFT),
  // Ramp from the Pipeline road onto the roof's east edge.
  ramp(66.5, -44, 8, 21, UP, '-x'),
  // Inside: a block south of the north door.
  span(47, 55, -48, -45, STOREY, 'wallBlue'),
  rail(22, 23, -56, HOUSE_N - 8),
  rail(30, 40, HOUSE_N - 1, HOUSE_N), // over blue's gorge cut
  rail(22, 23, -70, -66),
  span(36.5, 37.5, -55.5, -48.5, 3, 'wallUp', UP),
  span(36.5, 37.5, -55.5, -48.5, STOREY, 'wallBlue'), // ground-floor wall under it
  rail(44.5, 45.5, -55.5, -48.5),
  // Hideout on the north-west corner (shielded north and west), screen toward the trestle.
  screen(22, 30, HOUSE_N - 1, HOUSE_N),
  screen(22, 23, HOUSE_N - 8, HOUSE_N - 1),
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
  // Bents: posts down to the gorge's bed.
  span(2, 4, -66, -64, STOREY - BED, 'timber', BED),
  span(2, 4, -58, -56, STOREY - BED, 'timber', BED),
  span(12, 14, -66, -64, STOREY - BED, 'timber', BED),
  span(12, 14, -58, -56, STOREY - BED, 'timber', BED),
];

// ---- the banks ----------------------------------------------------------------------------

/** Red's town, "Cinder flats": rock, coal and the scale yard. */
const west: MapPrimitive[] = [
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
const tipple: MapPrimitive[] = [screen(-32, -24, 4, 5), screen(-25, -24, 5, 11), rail(-44, -24, 17, 18)];

/** Blue's town, "Steam row": the engine house, the yard office, the pump shed. */
const east: MapPrimitive[] = [
  // Yard office: an L (the bar by the pool cut, the leg north toward the Ford).
  tall(22, 38, 20, 32),
  tall(30, 38, 32, 48),
  // Engine house: the longest building, roof at +7 over the bridge approach (pad from the rail street).
  span(26, 44, -26, -4, UP, 'deck'),
  span(44, 60, -26, -4, UP, 'timber'), // its boiler hall: blue's reachable roof (see roofs below), 7 m walls under a gable
  tall(68, 77, -26, -10), // Pump shed against the yard wall: the back road bends round it
  tall(66, 74, -39, -33, 'timber'), // Pipe rack on the Pipeline road: closes the line along blue's gorge cut
];
/** Engine-house roof: 3 m cover on the corner over the bridge approach (north and west). */
const engineRoof: MapPrimitive[] = [
  screen(26, 32, -5, -4),
  screen(26, 27, -12, -5),
  rail(36, 44, -26, -25),
  rail(26, 27, -26, -12), // west edge over the pool bank
  rail(43, 44, -25, -4), // east edge: the boiler-hall roof beside it is a different place (below)
];

// ---- the reachable roofs: one per team (as gulch2.ts; measured in tests/roofs.gulch3.test.ts) -----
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

const bed: MapPrimitive[] = [
  // Rock under the trestle's west end against the gorge's west cliff (top at +5, under the deck):
  // ends the line along the bed.
  span(-6, 2, -70, -60, 5 - BED, 'rock', BED),
  // Loose sand in the dead end at the gorge's south end (draped over the ground).
  decal(9, 15, -70, -66, 'sand', 0, SAND),
  hoodoo(14, -41, 5), // against the gorge's east cliff
];

// ---- the canyon outline ----------------------------------------------------------------
// Out-of-bounds rock (wall, 12 m over the yards) fills what is left of the rectangle: the north
// rim behind the arch (over the end of the North reach), the two base lobes, the south corners.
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

// ---- standing pieces on the ground ----------------------------------------------------------

/**
 * Pieces written standing on the street (bottom at 0) or on the bed (bottom at BED) go down to
 * below the lowest ground under their footprint (research/map-building-guide.md, "Points on
 * terrain": walls 2 m, cover up to COVER_H 1 m), so none floats over a dip or shows a gap on
 * a slope; their tops stay where they are. Ramps, decals and pieces standing on other pieces are
 * left alone.
 */
function grounded(prims: readonly MapPrimitive[]): MapPrimitive[] {
  return prims.map((p) => {
    if (p.kind === 'ramp' || p.solid === false) return p;
    const bottom = p.pos[1] - p.size[1] / 2;
    if (Math.abs(bottom) > 1e-6 && Math.abs(bottom - BED) > 1e-6) return p;
    const ring = footprintOf(p);
    const xs = ring.map((q) => q[0]);
    const zs = ring.map((q) => q[1]);
    let low = Infinity;
    for (let x = Math.min(...xs); x <= Math.max(...xs) + 1e-9; x += 0.5) {
      for (let z = Math.min(...zs); z <= Math.max(...zs) + 1e-9; z += 0.5) {
        if (containsXZ(p, x, z, 0.5)) low = Math.min(low, groundAt(x, z));
      }
    }
    const top = p.pos[1] + p.size[1] / 2;
    const to = Math.min(bottom, low) - (top - bottom > COVER_H ? 2 : 1);
    return { ...p, pos: [p.pos[0], (to + top) / 2, p.pos[2]], size: [p.size[0], top - to, p.size[2]] };
  });
}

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
    max: [56, HOUSE_N],
    top: STOREY,
    front: '+z',
    roof: 'flat',
    openings: [
      { face: '+x', from: -66, to: -58, kind: 'door' },
      { face: '+z', from: 42, to: 50, kind: 'door' },
    ],
  },
  overhead('Rock arch', ARCH.x0, ARCH.x1, ARCH.z0, ARCH.z1, BED, -1),
  overhead('Rail bridge', BRIDGE.x0, BRIDGE.x1, BRIDGE.z0, BRIDGE.z1, BED, -1),
  overhead('Trestle', TRESTLE.x0, TRESTLE.x1, TRESTLE.z0, TRESTLE.z1, BED, STOREY),
];

/**
 * A point on the ground or on a built top. Ground points are written at y 0 (registration snaps
 * them onto the terrain), or at BED in the riverbed: the same snap, and under the bridge and the
 * arch it keeps a point off the deck or rock above it (snapToTerrain keeps a point that is within
 * 0.5 m of a built top).
 */
const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const GULCH3: MapDef = {
  id: 'gulch3',
  name: 'Gulch (terrain blockout)',
  theme: 'blockout',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  terrain: TERRAIN,
  primitives: grounded([
    ...arena,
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
    ...bed,
    ...outline,
  ]).concat(bridgeTop),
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
    P(-36, 0, 27), // top of Mule cut
    P(25, 0, 54), // top of the Wash
    P(-8, 0, -5), // rail bridge
    P(5, BED, 12), // Bridge pool
    P(8, UP, -61), // trestle
    P(8, BED, -48), // South gorge, under the trestle
    P(-24, 0, -54), // Freight shed floor
    P(30, 0, -48), // Water-tower house floor
    P(-50, 0, 12), // west yard
    P(54, 0, 2), // east rail street
    P(-70, 0, 50), // Wagon road, north
    P(64, 0, -20), // Pipeline road, south
  ],
  jumpPads,
  elevators,
  perches: [P(-10, UP, -52), P(28, UP, -46), P(8, UP, -61), P(-28, UP, 8), P(30, UP, -8), P(-44, 8.14, -28), P(48, 8, -18)],
  interiors,
  props: [],
  // King of the Yard: the middle of the Rail bridge, between the boxcar and the double-stack.
  holdPoint: { pos: P(0, 0, 0), radius: 8 },
  fairness: {
    contested: [
      { name: 'ford', pos: P(-8, BED, 54) },
      { name: 'rail bridge', pos: P(0, 0, -5) },
      { name: 'bridge pool', pos: P(0, BED, 3) },
      { name: 'trestle', pos: P(8, UP, -61) },
      { name: 'south gorge', pos: P(8, BED, -48) },
      { name: 'north bend', pos: P(-4, BED, 26) },
      { name: 'south bend', pos: P(5, BED, -27) }, // the river's turn from the pool into the gorge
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
  areas: GULCH3_AREAS,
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
      terrain: '#b9a58a',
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
    },
  },
};
