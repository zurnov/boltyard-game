// Map 7 — Foundry: the rework of The Foundry as a large, NON-mirrored map (first decoration pass).
//
// 200 x 144 m, 5v5, five floor heights: sunk floors at -7 m, the street at 0 m, upper floors at
// +7 m, and the Pour yard's own two (issue #94): the casting floor at -3.5 m and the pour stage
// at +3.5 m. Red base on -X, blue on +X. The two halves are different buildings; fairness is measured
// (MapDef.fairness, sim/nav/measure.ts), not mirrored. Design notes: research/level-design.md.
//
// Three lanes, each with its own character, joined by connectors through two separator rows:
//
//   North lane (z 30..72) — the HIGH lane (0 / +7).
//     Red side: the Casting Hall (two storeys: a ground floor with an atrium and a lift, a roof
//       deck at +7 reached by a ramp from red's back lot) and the street south of it.
//     Middle: the crane bay, crossed by the gantry at +7. Red reaches the gantry along the crane
//       rail from the hall deck, blue along a bridge from the Pattern shop deck, anyone by the
//       twin ramps in the bay (the ground between them, under the gantry, is the lane's choke).
//     Blue side: an alley between the north-east outline and the Pattern shop (two storeys,
//       lift, roof deck reached by a ramp from blue's back lot).
//   Mid lane (z -22..22) — the SHORT lane (-3.5 / 0 / +3.5, roofs at +7).
//     Base gate -> courtyard (a baffle hides the gate) -> a passage through the gatehouse (the
//     Ladle house for red, the Furnace for blue; their roofs are firing decks, reached by a pad
//     and from the home deck) -> the Pour yard, whose middle steps down and up: the casting
//     floor (-3.5, the hold point) north of the crucible, walled on its outer rims, entered by
//     slopes running north from the crucible's flanks; the pour stage (+3.5) south of it, up
//     by ramps onto its wings along the south row. No ground line crosses the yard.
//   South lane (z -72..-30) — the LOW lane (-6 / 0).
//     Red side: an open cut at -6 beside the rim street. Middle: the slag pit at -6 with an
//     island at street level and a slag pool (hazard) on the short way south of it; its two
//     ramps out lie in notches cut into the rim (west: up to the rim street; east: up to the
//     dock), so the pit's walls stay flat. The pit, island, bridge and notches sit 7 m further
//     east than before the notches: the west notch gives red a ramp straight in, and the move
//     keeps both teams level at the island and on the pit floor. Blue side: a covered underpass
//     at -6 under the loading dock.
//
// Outline (shape pass): the bounds are a rectangle, the floor is not. Out-of-bounds masses
// (material `wall`) make each base a lobe — red's back lots are narrowed along the end wall on
// both sides, blue's south lot too — cut the two south corners on the diagonal, and fill the
// north-east behind the old solid shop, which now reads as the outline the alley runs along. The
// warehouse and the strip behind it push in from the south wall. A few pieces are set at an angle:
// the corners, the tower in the crane bay, and (issue #94) the pour stage's corners and wings.
//
// Numbers follow Highmark's (robot Ø 1.8 m, top 3.2 m): doors and passages >= 8 m, ceilings
// >= 6 m clear, storey 7 m, ramps 1 : 3 (the casting floor's lane slopes 1 : 6), lifts 6 x 6 m.
// Sight lines are broken only by masses of 7 m or more (the camera sees over anything lower);
// low cover (2.2 m) is rare on purpose.

import type { Vec3 } from '../types';
import { arenaWalls, block, decal, pillar, prism, ramp, slab, span, sunkenGround, wallX, wallZ, type Gap, type Pit } from './kit';
import { FOUNDRY2_AREAS } from './foundry2.areas';
import type { ElevatorDef, InteriorDef, JumpPadDef, MapDef, MapPrimitive } from './types';

const W = 200;
const D = 144;
/** Upper floor (deck top). */
const UP = 7;
/** Ground-storey wall height = underside of the 1 m deck slab. */
const STOREY = UP - 1;
/**
 * Sunk floors: the cut, the slag pit, the underpass. -7 since the camera change of 2026-11-13: the
 * covered parts (underpass, under the island bridge and the pump house) get 6 m clear under the
 * 1 m street slab, like the halls, so the closer camera keeps its full boom there.
 */
const PIT = -7;
/** Ramp from a sunk floor to the street, 1 : 3. */
const PIT_RAMP = -PIT * 3;
/**
 * The Pour yard's own heights (issue #94): the casting floor sunk half a storey north of the
 * crucible, the pour stage raised half a storey south of it. 3.5 m hides a robot.
 */
const HALF = 3.5;
/** Lane slope onto and off the yard's half-storey floors, 1 : 6 (21 m for 3.5 m). */
const LANE_RAMP = HALF * 6;
/** Masses that only block (top above NAV_MAX_FLOOR, never floor). */
const TALL = 9;
const PARAPET = 1.2;
const HOT = { hazard: true, hazardDps: 15, slow: 0.3 };

const win = (a: number, b: number): Gap => ({ from: a, to: b, sill: 1.2, lintel: 3.6 });
/** 1 m deck slab with its top at UP. */
const deckSlab = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 1, 'deck', STOREY);
/** Parapet standing on the upper floor. */
const rail = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, PARAPET, 'trim', UP);
const tall = (x0: number, x1: number, z0: number, z1: number, mat = 'wallMid'): MapPrimitive => span(x0, x1, z0, z1, TALL, mat);
/**
 * Cover on the upper floor: a 3 m wall, the least that hides a robot (3.2 m with its head; the
 * 1.2 m parapets only stop it driving off). Upper cover shields from one or two sides, never
 * all round, and every sheltered spot keeps two ways out.
 */
const screen = (x0: number, x1: number, z0: number, z1: number): MapPrimitive => span(x0, x1, z0, z1, 3, 'wallUp', UP);
/**
 * Battlement along z on a roof edge (the 1 m strip x0..x1): 4 m screens every 8 m from `start`,
 * parapet in the gaps. Shoot through a gap, step behind a screen.
 */
function battlement(x0: number, x1: number, z0: number, z1: number, start: number): MapPrimitive[] {
  const out: MapPrimitive[] = [];
  let z = z0;
  for (let m = start; m < z1; m += 8) {
    const a = Math.max(z0, m);
    const b = Math.min(z1, m + 4);
    if (b <= a) continue;
    if (a > z) out.push(rail(x0, x1, z, a));
    out.push(screen(x0, x1, a, b));
    z = b;
  }
  if (z < z1) out.push(rail(x0, x1, z, z1));
  return out;
}

// ---- ground: the street with the three sunk areas of the south lane ---------------------

const CUT = { x0: -72, x1: -14, z0: -72, z1: -52 };
const SLAG = { x0: -14, x1: 22, z0: -72, z1: -40 };
/**
 * The slag pit's ramps out, each in its own notch cut into the rim (guide rule 9): a ramp
 * standing inside the pit hid a robot on the pit floor beside it from its own camera. West: up
 * to the rim street (top at x = -35). East: up to the dock (top at x = 43), south of the
 * underpass with 2 m of rock between them.
 */
const NOTCH_W = { x0: -14 - PIT_RAMP, x1: -14, z0: -48, z1: -40 };
const NOTCH_E = { x0: 22, x1: 22 + PIT_RAMP, z0: -72, z1: -64 };
const UNDER = { x0: 22, x1: 62, z0: -62, z1: -52 }; // covered part; its ramp runs on to x = 80
/**
 * The casting floor (-3.5) north of the crucible, the hold point's floor, from the crucible to
 * the north row. Three ways down: a 1 : 3 ramp from the north connector, in its own notch in the
 * connector gap, and a 1 : 6 lane slope down each side (CAST_W, CAST_E), running north from the
 * crucible's flanks: across the line between the passages, not along it.
 */
const CAST = { x0: -12, x1: 12, z0: 3, z1: 22 };
const CAST_N = { x0: -5, x1: 5, z0: CAST.z1, z1: CAST.z1 + HALF * 3 };
const CAST_W = { x0: -22, x1: CAST.x0, z0: CAST.z1 - 3 - LANE_RAMP, z1: CAST.z1 };
const CAST_E = { x0: CAST.x1, x1: 22, z0: CAST.z1 - 3 - LANE_RAMP, z1: CAST.z1 };
/**
 * The pour stage (+3.5) south of the crucible, row to crucible, its north corners cut: up by a
 * 1 : 3 ramp from the south connector and a 1 : 3 ramp from each half of the yard onto a wing
 * along the row.
 */
const STAGE = { x0: -12, x1: 12, z0: -22, z1: -4 };
/** Depth of the stage's wings along the south row (a raised passage: 8 m). */
const WING = 8;
const pits: Pit[] = [
  { ...CAST, floor: -HALF },
  { ...CAST_N, floor: -HALF },
  { ...CAST_W, floor: -HALF },
  { ...CAST_E, floor: -HALF },
  { ...CUT, floor: PIT },
  { ...SLAG, floor: PIT },
  { ...NOTCH_W, floor: PIT },
  { ...NOTCH_E, floor: PIT },
  { x0: UNDER.x0, x1: 80, z0: UNDER.z0, z1: UNDER.z1, floor: PIT },
];

// ---- bases ------------------------------------------------------------------------------

const bases: MapPrimitive[] = [
  // Red yard x -100..-76, z ±26: mid gate east, a gate north and south.
  ...wallZ(-77, -27, 27, STOREY, 'wallRed', 0, [[-5, 5]]),
  ...wallX(26, -100, -77, STOREY, 'wallRed', 0, [[-94, -86]]),
  ...wallX(-27, -100, -77, STOREY, 'wallRed', 0, [[-94, -86]]),
  decal(-98, -80, -12, 12, 'baseRed'),
  // Screens inside the side gates: no line through the yard from back lot to back lot.
  span(-96, -84, 15, 17, STOREY, 'wallRed'),
  span(-96, -84, -17, -15, STOREY, 'wallRed'),
  // Blue yard x 76..100.
  ...wallZ(76, -27, 27, STOREY, 'wallBlue', 0, [[-5, 5]]),
  ...wallX(26, 77, 100, STOREY, 'wallBlue', 0, [[80, 88]]),
  ...wallX(-27, 77, 100, STOREY, 'wallBlue', 0, [[86, 94]]),
  decal(80, 98, -12, 12, 'baseBlue'),
  span(78, 90, 15, 17, STOREY, 'wallBlue'),
  span(84, 96, -17, -15, STOREY, 'wallBlue'),
];

// ---- separator rows between the lanes (z 22..30 and z -30..-22), with the connectors ------

const rows: MapPrimitive[] = [
  // North row. Gaps: red home connector x -66..-58, mid connector x -5..5, blue home
  // connector x 56..64 (it leads into the Pattern shop).
  tall(-76, -66, 22, 30),
  tall(-58, -50, 22, 30),
  tall(-40, -5, 22, 30),
  tall(5, 40, 22, 30),
  tall(50, 56, 22, 30),
  tall(64, 76, 22, 30),
  // South row. Gaps: red home connector x -66..-58, mid connector x -5..5, blue x 56..64.
  tall(-76, -66, -30, -22),
  tall(-58, -50, -30, -22),
  tall(-40, -5, -30, -22),
  tall(5, 40, -30, -22),
  tall(50, 56, -30, -22),
  tall(64, 76, -30, -22),
];

// ---- mid lane ---------------------------------------------------------------------------

const mid: MapPrimitive[] = [
  // Ladle house (red gatehouse): x -50..-40, roof at +7 from row to row (a battlement on the
  // yard side, open at the back), passage z -2..6.
  span(-50, -40, -30, -2, UP, 'wallRed'),
  span(-50, -40, 6, 30, UP, 'wallRed'),
  deckSlab(-50, -40, -2, 6),
  ...battlement(-41, -40, -30, 30, -28),
  // Red courtyard baffle: no line from the gate (z ±5) to the passage.
  tall(-64, -60, -6, 10, 'wallRed'),
  // Furnace (blue gatehouse): x 40..50, passage z -6..2.
  span(40, 50, -30, -6, UP, 'wallBlue'),
  span(40, 50, 2, 30, UP, 'wallBlue'),
  deckSlab(40, 50, -6, 2),
  ...battlement(40, 41, -30, 22, -26),
  tall(60, 64, -10, 6, 'wallBlue'),
  // Pour yard. No hazard here: a channel with two 8 m crossings made them mine traps (owner,
  // after playing). Crucible at the centre: it stands on the passage-to-passage line and on the
  // connector-to-connector line, its foot in the casting floor.
  pillar(0, 0, 10, 12 + HALF, 'core', -HALF),
  // The yard's own heights (issue #94): the middle of the yard is no longer street. North of the
  // crucible the casting floor, sunk half a storey (the pits above), walled along its outer rims
  // by the ladle bunkers (4 m, they hide a robot); south of it the pour stage, raised half a
  // storey, a solid block from the crucible to the south row. Together with the crucible they
  // close every ground line between the two halves of the yard, so the teams first see each
  // other on the slopes, on the stage or in the bowl, not from the passage mouths.
  // The stage: its top is open (no cover, the price of the view over the bowl) and seen from both
  // gatehouse roofs. Up by a 1 : 3 ramp from the south connector, and from each half of the yard by
  // a 1 : 3 ramp turned across the line onto a wing along the south row (its far end cut on a
  // slant): from the passage a robot turns south, climbs, and turns back east onto the stage.
  // Down by any edge (3.5 m).
  prism([[STAGE.x0, STAGE.z0], [STAGE.x1, STAGE.z0], [STAGE.x1, STAGE.z1 - 3], [STAGE.x1 - 3, STAGE.z1], [STAGE.x0 + 3, STAGE.z1], [STAGE.x0, STAGE.z1 - 3]], HALF, 'stage'),
  prism([[-36, STAGE.z0], [STAGE.x0, STAGE.z0], [STAGE.x0, STAGE.z0 + WING], [-32, STAGE.z0 + WING]], HALF, 'stage'),
  prism([[STAGE.x1, STAGE.z0], [35, STAGE.z0], [31, STAGE.z0 + WING], [STAGE.x1, STAGE.z0 + WING]], HALF, 'stage'),
  // Two 3 m screens on the stage across the band of the wings, framing the south ramp's landing:
  // no line along the wings and the stage from one half of the yard to the other; a robot
  // crossing the stage swings round its own side's screen.
  span(-6, -5, STAGE.z0, STAGE.z0 + WING + 1, 3, 'wallUp', HALF),
  span(5, 6, STAGE.z0, STAGE.z0 + WING + 1, 3, 'wallUp', HALF),
  ramp(0, STAGE.z0 - (HALF * 3) / 2, 10, HALF * 3, HALF, '+z'),
  ramp(-28, STAGE.z0 + WING + (HALF * 3) / 2, 8, HALF * 3, HALF, '-z'),
  ramp(27, STAGE.z0 + WING + (HALF * 3) / 2, 8, HALF * 3, HALF, '-z'),
  // The casting floor: the 1 : 3 ramp in the connector gap, and the two lane slopes, each down
  // from the crucible's flank to the north end of the bowl (both in the bowl's own notches).
  ramp(0, (CAST_N.z0 + CAST_N.z1) / 2, CAST_N.x1 - CAST_N.x0, HALF * 3, HALF, '+z', 'ramp', -HALF),
  ramp((CAST_W.x0 + CAST_W.x1) / 2, CAST_W.z0 + LANE_RAMP / 2, CAST_W.x1 - CAST_W.x0, LANE_RAMP, HALF, '-z', 'ramp', -HALF),
  ramp((CAST_E.x0 + CAST_E.x1) / 2, CAST_E.z0 + LANE_RAMP / 2, CAST_E.x1 - CAST_E.x0, LANE_RAMP, HALF, '-z', 'ramp', -HALF),
  // Ladle bunkers along the bowl's outer rims, from the slope tops to the north row.
  span(CAST_W.x0 - 1, CAST_W.x0, CAST_W.z0, CAST.z1, 4, 'wallMid'),
  span(CAST_E.x1, CAST_E.x1 + 1, CAST_E.z0, CAST.z1, 4, 'wallMid'),
];

// ---- north lane -------------------------------------------------------------------------

/** Casting Hall, x -72..-40, z 46..72. Atrium x -60..-48, z 50..60 with the lift in its corner. */
const HALL_ATRIUM: [number, number, number, number] = [-60, -48, 50, 60];
const hall: MapPrimitive[] = [
  ...wallZ(-72, 46, 72, STOREY, 'wallRed', 0, [[50, 58]]),
  ...wallZ(-41, 46, 72, STOREY, 'wallRed', 0, [win(48, 54), [60, 68]]),
  ...wallX(46, -71, -41, STOREY, 'wallRed', 0, [win(-69, -64), [-60, -52], win(-47, -43)]),
  ...wallX(71, -71, -41, STOREY, 'wallRed'),
  // Inside: a screen north of the west door and a block before the east door (no door-to-door line).
  ...wallX(59, -71, -63, STOREY, 'wallRed'),
  span(-47, -44, 58, 66, STOREY, 'wallRed'),
  ...slab(-72, -40, 46, 72, 1, 'deck', STOREY, HALL_ATRIUM),
  // Deck parapets: west (the ramp lands at z 65..72), south (bridge gap x -50..-42), east (rail z 64..72).
  rail(-72, -71, 46, 65),
  rail(-71, -50, 46, 47),
  // South-east corner: a hideout over the street and the bay (shielded south and east).
  screen(-42, -40, 46, 47),
  screen(-41, -40, 47, 53),
  rail(-41, -40, 53, 64),
  // Atrium rails on the sides people arrive from (the bridge lands south of it, the crane
  // rail east); it stays open north and west, where the lift comes up and the drop is a choice.
  rail(-60, -48, 49, 50),
  rail(-48, -47, 49, 60),
  // Deck cover: an L by the ramp side (shielded south and west).
  screen(-68, -62, 54, 56),
  screen(-68, -67, 56, 61),
  // Ramp from red's back lot, along the north wall.
  ramp(-82.5, 68.5, 7, 21, UP, '+x'),
  // Bridge hall deck -> Ladle roof, over the street.
  deckSlab(-50, -42, 30, 46),
  rail(-50, -49, 30, 46),
  rail(-43, -42, 30, 46),
];

/**
 * Pattern shop, x 40..72, z 30..44. Lift x 59..65, z 36.5..42.5: out of the line of the ramp
 * (which lands at the east edge) and of the bridge (west edge). Traffic on the deck runs east-
 * west, so the shaft is closed east and west and opens to the south only.
 */
const SHOP_LIFT: [number, number, number, number] = [58.5, 65.5, 36, 43];
const shop: MapPrimitive[] = [
  ...wallZ(40, 30, 44, STOREY, 'wallBlue', 0, [[33, 41]]),
  ...wallZ(71, 30, 44, STOREY, 'wallBlue', 0, [[31, 36]]),
  ...wallX(30, 50, 71, STOREY, 'wallBlue', 0, [[56, 64]]),
  ...wallX(43, 41, 71, STOREY, 'wallBlue', 0, [win(44, 48), [50, 58]]),
  ...wallZ(54, 31, 38, STOREY, 'wallBlue'),
  ...slab(40, 72, 30, 44, 1, 'deck', STOREY, SHOP_LIFT),
  // Deck parapets: north, west (bridge gap z 30..40), east (the ramp lands at z 37..44).
  // North-west corner: a hideout over the bay and the alley (shielded west and north).
  screen(40, 41, 40, 44),
  screen(41, 47, 43, 44),
  rail(47, 72, 43, 44),
  rail(71, 72, 30, 37),
  // Lift shaft: a 3 m screen toward the ramp, a rail toward the bridge; open to the south.
  span(65.5, 66.5, 36, 43, 3, 'wallUp', UP),
  rail(57.5, 58.5, 36, 43),
  // Ramp from blue's back lot.
  ramp(82.5, 40.5, 7, 21, UP, '-x'),
];

const north: MapPrimitive[] = [
  ...hall,
  ...shop,
  // Crane rail (hall deck -> gantry) along the north wall.
  // 8 m wide (z 64..72) with two cross screens on alternate sides: no straight run along it.
  deckSlab(-40, -4, 66, 72),
  deckSlab(-40, -12, 64, 66),
  rail(-40, -12, 64, 65),
  screen(-30.5, -29.5, 69, 72),
  screen(-18.5, -17.5, 65, 68),
  // Gantry across the crane bay.
  deckSlab(-4, 4, 30, 72),
  // Crane cab mid-span: 3 m sides for z 44..52 (shielded from both teams' decks, open along
  // the gantry).
  rail(-4, -3, 30, 44),
  screen(-4, -3, 44, 52),
  rail(-4, -3, 52, 59),
  rail(3, 4, 40, 44),
  screen(3, 4, 44, 52),
  rail(3, 4, 52, 59),
  rail(3, 4, 66, 72),
  // Twin bay ramps up to the gantry, one on each side, and their landings. The ground between
  // them (under the gantry) is the lane's choke; the mid connector opens into it.
  ramp(-8, 48.5, 8, 21, UP, '+z'),
  span(-12, -4, 59, 66, UP, 'deck'),
  ramp(8, 48.5, 8, 21, UP, '+z'),
  span(4, 12, 59, 66, UP, 'deck'),
  // Bridge gantry -> Pattern shop deck.
  // 10 m wide against the north row (the row is its south wall), two cross screens on
  // alternate sides.
  deckSlab(4, 40, 30, 40),
  rail(12, 40, 39, 40),
  screen(14, 15, 30, 34.5),
  screen(27, 28, 34.5, 39),
  // A pier under the bridge, against the row (issue #94): once the yard's middle closed, the bots'
  // first fights moved to the 79 m ground line along the bay under the bridge; the pier breaks it.
  span(18, 22, 30, 38, STOREY, 'wallMid'),
  // Masses: the store and the signal box (staggered across the street mouth); on blue's side a
  // tower set on the diagonal at the alley mouth (the north side of the alley is the outline).
  tall(-34, -26, 30, 40),
  tall(-20, -14, 40, 52),
  block(27, 50, 6, 6, TALL, 'wallMid', 0, { rotY: 45 }),
];

// ---- south lane -------------------------------------------------------------------------

const south: MapPrimitive[] = [
  // Ramps, each filling the width of its trench or notch (none stands inside a pit): back lot ->
  // cut, slag pit -> rim street (west notch) and -> dock (east notch), underpass -> blue's back lot.
  ramp(CUT.x0 + PIT_RAMP / 2, -62, 20, PIT_RAMP, -PIT, '-x', 'ramp', PIT),
  ramp((NOTCH_W.x0 + NOTCH_W.x1) / 2, (NOTCH_W.z0 + NOTCH_W.z1) / 2, 8, PIT_RAMP, -PIT, '-x', 'ramp', PIT),
  ramp((NOTCH_E.x0 + NOTCH_E.x1) / 2, (NOTCH_E.z0 + NOTCH_E.z1) / 2, 8, PIT_RAMP, -PIT, '+x', 'ramp', PIT),
  ramp(80 - PIT_RAMP / 2, (UNDER.z0 + UNDER.z1) / 2, UNDER.z1 - UNDER.z0, PIT_RAMP, -PIT, '+x', 'ramp', PIT),
  // Island in the slag pit (top at street level) and its bridge from the north rim.
  span(-5, 5, -64, -54, -PIT, 'island', PIT),
  span(-3, 3, -54, -40, 1, 'deck', -1),
  // Slag pool south of the island: the short way through the pit costs a little chassis
  // (about 1 s in it); the way north of the island, under the bridge, is longer and dry.
  span(-3, 3, -72, -64, 0.1, 'molten', PIT, HOT),
  // Loading dock: the slab over the underpass.
  span(UNDER.x0, UNDER.x1, UNDER.z0, UNDER.z1, 1, 'dockSlab', -1),
  // Pump house: a mass bridging the cut (6 m clear under it); it closes the ground-level line
  // along the cut. Its wing fills the rim between the cut and the west notch. The warehouse on
  // the dock does the same on blue's side.
  span(-44, -36, -72, -52, 10, 'wallMid', -1),
  tall(-36, NOTCH_W.x1, CUT.z1, NOTCH_W.z0),
  tall(48, 56, -72, -37),
  // Rim street masses, staggered and overlapping in z (south side in front of red's home
  // connector, then north side, 9 m apart): no straight line along the lane; the west notch's
  // ramp arrives between the second one and the wing. On the dock: a wall on the pit's
  // north-east corner closes the line over the west notch and the pit; a mass against the row
  // closes the line along the north side of the street (8 m between them, 8 m to the warehouse).
  tall(-66, -58, -52, -38),
  tall(-49, -41, -41, -30),
  tall(SLAG.x1, SLAG.x1 + 2, NOTCH_W.z0, SLAG.z1),
  tall(32, 40, -40, -30),
];

// ---- outline ------------------------------------------------------------------------------
// The bounds stay a rectangle (the nav grid needs one); out-of-bounds masses give the floor its
// own outline. Red's lobe: both back lots narrowed along the end wall (the gates' outer jambs
// carry on as the outline; the hall ramp's foot stays open). Blue's lobe: the south lot narrowed.
// The south corners are cut at 45 degrees (the cut ramp's and the underpass ramp's tops keep
// 8 m of floor or wall ahead). The north-east (the old solid shop and the empty yard behind it),
// the crane bay's dead north end (the east bay ramp's landing now ends at a wall, not a drop)
// and the strip behind the warehouse push in from the perimeter.
const outline: MapPrimitive[] = [
  span(38, 100, 56, 72, 12, 'wall'), // north-east: the alley runs along its foot
  span(4, 38, 66, 72, 12, 'wall'), // crane bay, north end east of the gantry
  span(-100, -94, 27, 58, 12, 'wall'), // red lobe, north side
  span(-100, -94, -52, -27, 12, 'wall'), // red lobe, south side
  block(-91.24, -63.24, 36.8, 12, 12, 'wall', 0, { rotY: 45 }), // south-west corner: face (-100, -46) -> (-74, -72)
  span(56, 100, -72, -62, 12, 'wall'), // south-east, behind the warehouse and along the underpass ramp
  block(96.54, -58.54, 19.8, 10, 12, 'wall', 0, { rotY: -45 }), // south-east corner: face (86, -62) -> (100, -48)
  span(94, 100, -54, -27, 12, 'wall'), // blue lobe, south side (its corner on the chamfer's face)
];

// ---- traversal, rooms -------------------------------------------------------------------

const jumpPads: JumpPadDef[] = [
  { pos: [-60, 0, -12], target: [-45, UP, -12], stopOnLanding: true }, // red courtyard -> Ladle roof
  { pos: [60, 0, 12], target: [45, UP, 12], stopOnLanding: true }, // blue courtyard -> Furnace roof
  { pos: [13, PIT, -56], target: [5, 0, -35], stopOnLanding: true }, // slag pit -> north rim (off the east ramp's line)
];

const elevators: ElevatorDef[] = [
  { pos: [-57, 0, 57], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Casting Hall atrium
  { pos: [62, 0, 39.5], size: [6, 0.3, 6], rise: UP, material: 'lift' }, // Pattern shop
];

const overhead = (name: string, x0: number, x1: number, z0: number, z1: number, base = 0, top = STOREY): InteriorDef => ({ name, floors: 0, base, min: [x0, z0], max: [x1, z1], top, front: '+x', roof: 'flat', openings: [] });
const interiors: InteriorDef[] = [
  {
    name: 'Casting hall',
    floors: 2,
    min: [-72, 46],
    max: [-40, 72],
    top: STOREY,
    front: '-z',
    roof: 'flat',
    openings: [
      { face: '-x', from: 50, to: 58, kind: 'door' },
      { face: '+x', from: 60, to: 68, kind: 'door' },
      { face: '-z', from: -60, to: -52, kind: 'door' },
    ],
  },
  {
    name: 'Pattern shop',
    floors: 2,
    min: [40, 30],
    max: [72, 44],
    top: STOREY,
    front: '+z',
    roof: 'flat',
    openings: [
      { face: '-x', from: 33, to: 41, kind: 'door' },
      { face: '+x', from: 31, to: 36, kind: 'door' },
      { face: '-z', from: 56, to: 64, kind: 'door' },
      { face: '+z', from: 50, to: 58, kind: 'door' },
    ],
  },
  { name: 'Underpass', floors: 1, base: PIT, min: [UNDER.x0, UNDER.z0], max: [UNDER.x1, UNDER.z1], top: -1, front: '-x', roof: 'flat', openings: [] },
  overhead('Ladle passage', -50, -40, -2, 6),
  overhead('Furnace passage', 40, 50, -6, 2),
  overhead('Hall bridge', -50, -42, 30, 46),
  overhead('Crane rail', -40, -4, 64, 72),
  overhead('Gantry', -4, 4, 30, 72),
  overhead('Shop bridge', 4, 40, 30, 40),
  overhead('Island bridge', -3, 3, -54, -40, PIT, -1),
  overhead('Pump house', -44, -36, -72, -52, PIT, -1),
];

const P = (x: number, y: number, z: number): Vec3 => [x, y, z];

export const FOUNDRY2: MapDef = {
  id: 'foundry2',
  name: 'Foundry',
  theme: 'ironworks',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [...sunkenGround(W, D, pits), ...arenaWalls(W, D, 10, 'wall', { half: 20, depth: 8, dockH: 1.4, dock: 'dock' }), ...bases, ...rows, ...mid, ...north, ...south, ...outline],
  spawns: {
    red: [P(-90, 0, 0), P(-90, 0, -5), P(-90, 0, 5), P(-93, 0, -9), P(-93, 0, 9)],
    blue: [P(90, 0, 0), P(90, 0, 5), P(90, 0, -5), P(93, 0, 9), P(93, 0, -9)],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: P(-90, 0, 0), blue: P(90, 0, 0) },
  batteries: { red: P(-96, 0, 0), blue: P(96, 0, 0) },
  bombSpawns: { red: P(-94, 0, -21), blue: P(94, 0, -21) },
  bombTargets: { red: P(-94, 0, 21), blue: P(94, 0, 21) },
  pickups: [
    P(0, UP, 50), // gantry
    P(-30, 0, 60), // crane bay, red side
    P(26, 0, 62), // crane bay, blue side
    P(-54, 0, 64), // Casting Hall floor
    P(47, 0, 37), // Pattern shop floor
    P(0, -HALF, 11), // casting floor
    P(0, HALF, -11), // pour stage
    P(-70, 0, -16), // red courtyard
    P(70, 0, 16), // blue courtyard
    P(0, 0, -59), // slag-pit island
    P(-28, PIT, -62), // cut
    P(40, PIT, -59), // underpass
    P(-24, 0, -36), // rim street
    P(52, 0, -36), // dock street
  ],
  jumpPads,
  elevators,
  perches: [P(-45, UP, 0), P(45, UP, 0), P(-44, UP, 50), P(44, UP, 41), P(0, UP, 44)],
  interiors,
  props: [],
  // King of the Yard: the casting floor on the north face of the crucible, sunk half a storey
  // (issue #94): seen only from its brow and the stage; 91% of the circle is floor, red 11.4 s,
  // blue 11.3 s.
  holdPoint: { pos: P(0, -HALF, 10), radius: 8 },
  fairness: {
    contested: [
      { name: 'gantry', pos: P(0, UP, 50) },
      { name: 'crane bay', pos: P(0, 0, 50) },
      { name: 'north connector', pos: P(0, 0, 34) }, // (the casting floor's ramp fills the gap)
      { name: 'casting floor', pos: P(0, -HALF, 11) },
      { name: 'pour stage', pos: P(0, HALF, -11) },
      { name: 'south connector', pos: P(0, 0, -34) }, // (the stage ramp fills the gap)
      { name: 'island', pos: P(0, 0, -59) },
      { name: 'slag pit', pos: P(0, PIT, -49) },
    ],
    entrances: {
      red: [
        { name: 'mid gate', pos: P(-76.5, 0, 0) },
        { name: 'north gate', pos: P(-90, 0, 26.5) },
        { name: 'south gate', pos: P(-90, 0, -26.5) },
      ],
      blue: [
        { name: 'mid gate', pos: P(76.5, 0, 0) },
        { name: 'north gate', pos: P(84, 0, 26.5) },
        { name: 'south gate', pos: P(90, 0, -26.5) },
      ],
    },
  },
  areas: FOUNDRY2_AREAS,
  palette: {
    sky: '#b8c4cf',
    fog: '#cdd5dc',
    fogNear: 130,
    fogFar: 400,
    ambient: '#8a929a',
    hemiGround: '#6e737a',
    sun: '#fff6e8',
    sunIntensity: 2.4,
    sunDir: [-0.45, 1, 0.35],
    materials: {
      floor: '#b4b9bf',
      pitFloor: '#9a8fc8',
      island: '#b4b9bf',
      stage: '#a9aeb5',
      wall: '#5a626b',
      dock: '#4a5058',
      core: '#6a6f78',
      wallRed: '#c47a70',
      wallBlue: '#6f8fc4',
      wallMid: '#8d939b',
      wallUp: '#d9a24e',
      deck: '#e3b25c',
      dockSlab: '#c9c2b4',
      trim: '#ece8de',
      cover: '#9aa0a8',
      ramp: '#58b88e',
      lift: '#f2cc3a',
      molten: '#ff6a1a',
      baseRed: '#d9534f',
      baseBlue: '#4f7fd9',
    },
  },
};
