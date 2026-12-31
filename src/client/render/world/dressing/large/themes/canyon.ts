// Canyon: the Gulch (`gulch2`), a desert canyon rail town at the end of a long day.
//
// Readability (the blockout's colour coding, carried by surfaces):
//  - level by floor surface: the dry riverbed (-7) pale sand and gravel with water-worn stone
//    facing its banks; the street packed red-brown earth with ballasted track where the rails
//    run; upper floors weathered timber decking (steel grating on the Engine-house roof). Deep
//    rims get a pale stone coping and a painted line; deck edges a painted band;
//  - the canyon: every out-of-bounds mass, the arena wall, both bluffs, the hoodoos, the rock
//    under the trestle and the Rock arch are one banded sandstone (proud hard beds, rim
//    boulders, scree) — rock, never a building;
//  - team by building: red's Cinder flats brick-red painted timber with timber posts and dark
//    fascias (chimney smoke, coal spilt on the ground); blue's Steam row blue-grey corrugated iron
//    with riveted steel ribs (steam from the boiler hall). The map tags only some of them, so
//    `refine` gives every untagged building the team of the bank it stands on;
//  - cover by height and finish: 3 m screens rusty corrugated iron with a dark cap, 1.2 m kerbs
//    and rails pale cut stone with a yellow painted top; marked drop points get chevrons
//    pointing at the way down; ramps are earth cuts with stone-faced sides, sleeper treads and
//    chevrons; lifts hazard frames, pads landing rings; the slow sand rippled dunes and a board.
// Second pass: pitched roofs on every town building (red's false fronts, the Ore barn's
// ventilator, the Pump shed's lean-to), the hoodoos dressed as rock (they were drawn as tanks), the rim and
// the backdrop as terraced, dipping, leaning sandstone (strips and stacks, not slabs), timber
// rooms with lit plank ceilings, the Coal tipple's hoppers, a mine headframe on Cinder bluff, and
// every name board in ONE sign atlas (one draw call instead of eleven).
// Reachable roofs (2026-11-13): red's Scale house bar and blue's boiler hall carry gables robots
// drive onto (the map's roofFloor ramps). Their slopes are decking, not tin (red's the upper
// floors' boards, blue's the bridge's steel plate), their gable ends in the wall finish, a painted
// line inside every eave and gable run that drops, a brick chimney and iron flues through the
// ridges; the way up is a jump pad from the home-side alley. See reachableRoofs().
// Landmarks: the water tower (stave tank, iron hoops, conical roof, spout), the rail bridge
// (plate girders, track, a boxcar and a double-stack), the trestle (timber bents with iron
// straps and braces), the Rock arch. Name boards in a painted rail-town style.
// No point lights; every finish is shared and merged (colour variants of a style merge into
// one draw call on large maps).

import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import type { MapPrimitive } from '../../../../../../shared/maps/types';
import { insidePiece } from '../../../analysis';
import { decalMaterial, glowMaterial, paintDecalMaterial, worldMaterial } from '../../../materials';
import { chamferBox, chamferCylinder, cylinder, decalQuad, finish, pipe, place, wallQuad, type Batch } from '../../../shapes';
import { canvasTexture, DECAL, decalUV } from '../../../textures';
import { signTexture, type SignSpec } from '../../art';
import { yawToward } from '../../context';
import { boulder, STRATA_COLORS, STRATA_HARD, strataBands } from '../../gulch';
import type { LargeCtx } from '../engine';
import { boxFaces, outOfBoundsFaces, type Face, type PieceClass } from '../plan';
import { look, type Board, type Finish, type LargeThemeSpec, type Surface } from '../spec';

// ------------------------------------------------------------------ palette

/** Floor colours by level. */
const LEVEL = { sunk: '#e2c08e', street: '#a65f3d', upper: '#94744f' } as const;
const COL = {
  rock: '#a65a3c',
  red: '#a3412c',
  blue: '#7a8ea0',
  neutral: '#8c7b66',
  screen: '#8a5236',
  stone: '#d9c6a0',
  bank: '#c4a27e',
  ramp: '#b4774d',
  steelDeck: '#55524d',
  tank: '#5f8088',
  masonry: '#b39674',
  timberDark: '#4a3628',
  timber: '#6b4f3a',
  bent: '#5a4434',
  iron: '#3a3634',
  steel: '#465560',
  girder: '#5e463c',
  paint: '#eab04a',
  cream: '#f1dfae',
  coal: '#231e1b',
} as const;

const LOOKS = {
  dirt: look('dirt', 5, 0.95, 0.06, '#8a6a54'),
  gravel: look('dirt', 3.2, 0.97, 0.04, '#9a8a74'),
  // one timber look and one corrugated look for everything (boards, planks, posts; walls,
  // screens, roofs): the colours ride in the vertex tint, so each is ONE draw call per batch
  wood: look('wood', 2.4, 0.88, 0.05, '#4a3a30'),
  plank: look('wood', 2.4, 0.88, 0.05, '#4a3a30'),
  post: look('wood', 2.4, 0.88, 0.05, '#4a3a30'),
  tin: look('container', 3, 0.6, 0.06, '#8a9099'),
  sheet: look('container', 3, 0.6, 0.06, '#8a9099'),
  plate: look('plate', 3, 0.7, 0.06),
  panel: look('panel', 3, 0.6, 0.08),
  grate: look('grate', 2.5, 0.6, 0.06),
  strata: look('strata', 7, 0.95, 0.14, '#8a7a6a'),
  rock: look('concrete', 5, 0.95, 0.14, '#6a4a3a'),
  ledge: look('concrete', 3, 0.95, 0.1, '#6a4a3a'),
  block: look('brick', 2.6, 0.9, 0.08, '#8a7a6a'),
  sand: look('sand', 4, 1, 0.02, '#cfb07a'),
};

/** Glow of the lamp strips under covered floors (and the rooms' windows and lamps, same material). */
const LAMP = 3;

const KIT = { metal: '#7d4a34', dark: '#3a2c24', trim: '#e9bb3e', accent: '#3fbfb4', pipe: '#8a5a3a', pipe2: '#6f7b80', lamp: '#ffc477', wallCap: '#a8754e', ground: '#c09466' };

const timberDark: Finish = { look: LOOKS.post, color: COL.timberDark };
const timber: Finish = { look: LOOKS.post, color: COL.timber };
const iron: Finish = { look: LOOKS.panel, color: COL.iron };
const steel: Finish = { look: LOOKS.panel, color: COL.steel };
const stone: Finish = { look: LOOKS.block, color: COL.masonry };
const concrete: Finish = { look: LOOKS.ledge, color: '#9a948a' };
const strap: Finish = { paint: KIT.dark, rough: 0.55 };
const paint = (opacity: number, color: string = COL.paint): { color: string; opacity: number } => ({ color, opacity });

// ------------------------------------------------------------------ name boards

const RED_SIGN = { bg: '#8a2f1f', fg: '#f6e4bf' };
const BLUE_SIGN = { bg: '#2f4a66', fg: '#eef2f4' };
const TOWN_SIGN = { bg: '#efe0bd', fg: '#4a2a1c' };

/** The Gulch's name boards (named places on solid, non-room faces; rooms and bridges carry none). */
const BOARDS: Board[] = [
  { sign: { text: 'CINDER FLATS', sub: 'POP. 212', ...TOWN_SIGN, icon: 'flame' }, at: [-62, -12], face: [1, 0], y: 5 },
  { sign: { text: 'STEAM ROW', sub: 'RAILWAY YARD', ...TOWN_SIGN, icon: 'gear' }, at: [62, 12], face: [-1, 0], y: 5 },
  { sign: { text: 'ORE BARN', sub: 'CINDER FLATS', ...RED_SIGN, icon: 'arrow' }, at: [-56, 36], face: [1, 0], y: 5 },
  { sign: { text: 'COAL TIPPLE', ...RED_SIGN, icon: 'flame' }, at: [-30, 4], face: [0, -1], y: 4.6 },
  { sign: { text: 'SCALE HOUSE', sub: 'WEIGH ALL ORE', ...RED_SIGN, icon: 'gear' }, at: [-40, -28], face: [1, 0], y: 5 },
  { sign: { text: 'GANG HOUSE', ...RED_SIGN, icon: 'arrow' }, at: [-62, -42], face: [0, 1], y: 5 },
  { sign: { text: 'YARD OFFICE', sub: 'STEAM ROW', ...BLUE_SIGN, icon: 'bolt' }, at: [30, 20], face: [0, -1], y: 5 },
  { sign: { text: 'ENGINE HOUSE', ...BLUE_SIGN, icon: 'gear' }, at: [35, -4], face: [0, 1], y: 5.7 },
  { sign: { text: 'PUMP SHED', ...BLUE_SIGN, icon: 'bolt' }, at: [68, -18], face: [-1, 0], y: 5 },
  { sign: { text: 'THE FORD', sub: 'ROCK ARCH', ...TOWN_SIGN, icon: 'arrow' }, at: [-31, 48], face: [0, -1], y: 4 },
  { sign: { text: 'SOFT SAND', sub: 'GO SLOW', bg: '#f2e2c0', fg: '#6a3a22', icon: 'arrow' }, at: [17, -70], face: [0, 1], y: -4.6 },
];

// ------------------------------------------------------------------ classes

/** Boxcars and double-stacks (dressed by the landmark). */
const isCar = (p: MapPrimitive): boolean => p.material === 'railcar';
/** The rail bridge's edge girders: long 1.2 m pieces along the deck's edges. */
const isGirder = (p: MapPrimitive): boolean => p.kind === 'box' && p.material === 'trim' && p.size[0] >= 20 && p.pos[1] + p.size[1] / 2 < 1.5 && Math.abs(p.pos[0]) < 1 && Math.abs(p.pos[2]) > 7;
const isTank = (p: MapPrimitive): boolean => p.kind === 'cylinder' && p.material === 'tank';
const at = (p: MapPrimitive, x: number, z: number): boolean => p.kind === 'box' && Math.abs(p.pos[0] - x) < 0.6 && Math.abs(p.pos[2] - z) < 0.6;
/** Blue's Pump shed against the yard wall (x 68..77, z -26..-10). */
const isPumpShed = (p: MapPrimitive): boolean => at(p, 72.5, -18);
/** Red's Scale house, its bar along the south street (x -54..-40, z -34..-22, 7 m): red's reachable roof. */
const isScaleBar = (p: MapPrimitive): boolean => at(p, -47, -28);
/** Blue's boiler hall at the Engine house's east end (x 44..60, z -26..-4, 7 m): blue's reachable roof. */
const isBoilerHall = (p: MapPrimitive): boolean => at(p, 52, -15);
/** The two buildings robots can drive onto (their gables are `roofFloor` ramps on the 7 m box). */
const isRoofHouse = (p: MapPrimitive): boolean => isScaleBar(p) || isBoilerHall(p);
/** The stacks through the reachable roofs' ridges (3 m cover): red's brick chimney, blue's flues. */
const isRoofStack = (p: MapPrimitive): boolean => p.kind === 'box' && /^stack(Red|Blue)$/.test(p.material);
/** A reachable roof's walkable surface: drawn as decking, not as the tin of roofs nobody uses. */
const ROOF_DECK: Record<'red' | 'blue', Surface> = {
  red: { look: LOOKS.plank, color: LEVEL.upper },
  blue: { look: LOOKS.plate, color: COL.steelDeck, plates: [3, 1.5] },
};

/** The rules' classes, corrected for this map (see the file header). */
function refine(p: MapPrimitive, k: PieceClass): PieceClass {
  // the hoodoos (rock pillars in the bed) are rock: the theme dresses them (hoodoo()), not as tanks
  if (p.kind === 'cylinder' && p.material === 'rock') return { ...k, role: 'outOfBounds' };
  // the piers under the bridge cars: cut-stone masonry
  if (p.material === 'sandstone') return { ...k, role: 'plinth' };
  // strips of the shed roof round its lift hole (1.5 m wide): roof, not a parapet
  if (k.role === 'parapet' && p.material === 'deck') return { ...k, role: 'deck' };
  // 2 m wide kerb pieces on the rim: kerbs like the rest
  if (k.role === 'cover' && p.material === 'trim') return { ...k, role: 'parapet' };
  // the 3 m block on the shed roof is a screen like the others
  if (k.role === 'mass' && p.material === 'wallUp') return { ...k, role: 'screen' };
  // team walls built as short blocks (yard baffles, the blocks inside the rooms): walls
  if (k.role === 'block' && k.team) return { ...k, role: 'wall' };
  // untagged buildings take the team of their bank
  if ((k.role === 'mass' || k.role === 'roof' || k.role === 'wall') && !k.team && !isCar(p)) return { ...k, team: p.pos[0] < 0 ? 'red' : 'blue' };
  return k;
}

// ------------------------------------------------------------------ the spec

export const CANYON: LargeThemeSpec = {
  id: 'canyon',
  // The old Gulch's late afternoon over sandstone: deep blue zenith, warm dusty horizon, a low
  // sun from the south-west (long shadows across the towns), cool blue fill so shade reads
  // against the ochre. Fog in multiples of the 122 m half-diagonal (from ~150 m, gone by ~560 m)
  // keeps the long riverbed line clear and hazes the mesas.
  look: {
    sky: { zenith: '#2f6fbf', horizon: '#f6c48a', ground: '#b98552', cloud: '#fff0d8', cloudShade: '#e09a72', cover: 0.25, sunGlow: '#ffb45e', stars: false, planet: null },
    fog: '#efc391',
    fogNear: 1.2,
    fogFar: 4.6,
    sun: '#ffcf96',
    sunIntensity: 2.9,
    hemiSky: '#bcb8c8',
    hemiGround: '#b07040',
    hemiIntensity: 1.35,
    accent: '#3fd6c8',
    hazardLiquid: 'water',
    exposure: 0.92,
    saturation: 1.1,
    sunDir: [-0.5, 0.55, -0.85],
  },
  kit: KIT,
  objects: 'gulch',
  outOfBoundsTags: /^(wall|rock)$/,
  refine,
  surfaces: {
    floor: { sunk: { look: LOOKS.gravel, color: LEVEL.sunk }, street: { look: LOOKS.dirt, color: LEVEL.street } },
    deck: { sunk: { look: LOOKS.plank, color: LEVEL.upper }, street: { look: LOOKS.plate, color: COL.steelDeck, plates: [3, 1.5] }, upper: { look: LOOKS.plank, color: LEVEL.upper } },
    ramp: { look: LOOKS.dirt, color: COL.ramp },
    mass: { red: { look: LOOKS.wood, color: COL.red }, blue: { look: LOOKS.tin, color: COL.blue }, neutral: { look: LOOKS.wood, color: COL.neutral } },
    outOfBounds: { look: LOOKS.rock, color: COL.rock },
    perimeter: { look: LOOKS.rock, color: COL.rock },
    screen: { look: LOOKS.sheet, color: COL.screen },
    cover: { look: LOOKS.block, color: COL.stone },
    parapet: { look: LOOKS.block, color: COL.stone },
    cylinder: { look: LOOKS.wood, color: COL.tank },
    plinth: { look: LOOKS.block, color: COL.masonry },
    block: { look: LOOKS.post, color: COL.bent },
    spawnDock: { look: LOOKS.plank, color: '#7a5a40' },
  },
  trims: {
    mass: {
      cornice: { red: timberDark, blue: steel, neutral: timberDark },
      plinth: { red: stone, blue: concrete, neutral: stone },
      underBeams: timberDark,
      // timber posts on red's painted boards, close riveted ribs on blue's corrugated iron
      pilasters: { red: { finish: timberDark, step: 4.5, width: 0.4 }, blue: { finish: steel, step: 3, width: 0.26 }, neutral: { finish: timberDark, step: 4.5, width: 0.4 } },
      // (no flat-roof clutter: every town building gets a pitched roof, see roofs())
    },
    wall: { cap: { red: timberDark, blue: steel, neutral: timberDark }, strap },
    roof: { red: { skin: { look: LOOKS.plank, color: LEVEL.upper }, band: timberDark, plinth: stone }, blue: { skin: { look: LOOKS.grate, color: '#6d675e' }, band: steel, plinth: concrete } },
    // mid timber joists (the rooms' ceilings read lit, not as a black lid)
    deckBeams: timber,
    screenCap: iron,
  },
  edges: { band: { paint: COL.paint, rough: 0.55 }, rimKerb: { look: LOOKS.block, color: '#e6d6b4' }, line: paint(0.6, COL.cream) },
  pitWalls: { facing: { look: LOOKS.gravel, color: COL.bank } },
  ramps: { stringers: timberDark, treads: { look: LOOKS.post, color: COL.timberDark }, chevrons: paint(0.6, COL.cream) },
  bases: true,
  farGround: { style: 'sand' },
  markings: { liftFrame: paint(0.85), padRing: { ring: KIT.lamp, hatch: paint(0.85) } },
  lamps: { strip: KIT.lamp, intensity: LAMP, pool: { color: KIT.lamp, opacity: 0.26 } },
  // (no `boards`: the theme draws the name boards itself from ONE sign atlas, see boards())
  floor: { detail: 'dry', wear: { grime: 0.16 } },
  // dust: warm grey smoke (chimneys and blowing dust share it), sand motes in the low sun
  particles: { smoke: '#dcc6a4', motes: { count: 560, top: 11, drift: { color: '#f2dcb4', size: 0.07, fall: -0.04, sway: 0.9, opacity: 0.5 } } },
  // (the reachable roofs' houses, slopes and stacks are dressed by reachableRoofs(): no roof skin
  // or cornice from the engine on the 7 m box under a slope)
  claims: (p, k) => k.role === 'outOfBounds' || k.role === 'perimeter' || isCar(p) || isGirder(p) || isTank(p) || isRoofHouse(p) || isRoofStack(p) || !!p.roofFloor,
  // a reachable roof's slopes read as decking (the upper floors' boards on red's, the bridge's
  // steel plate on blue's), its stacks as brick and iron; all of them looks the map already uses
  pieceSurface: (p, k) => {
    if (p.roofFloor && k.team) return ROOF_DECK[k.team];
    if (isRoofStack(p)) return k.team === 'red' ? { look: LOOKS.block, color: '#8a4a36' } : { look: LOOKS.tin, color: '#3e4246' };
    return undefined;
  },
  backdrop: (x) => canyonBackdrop(x),
  landmark: (x) => {
    canyonRock(x);
    banks(x);
    track(x);
    railBridge(x);
    cars(x);
    trestle(x);
    waterTower(x);
    towns(x);
    edgesAndDrops(x);
    riverbed(x);
    // (after everything that draws random numbers above, so their look does not move)
    roofs(x);
    reachableRoofs(x);
    tipple(x);
    headframe(x);
    rooms(x);
    boards(x);
    crowns(x);
  },
};

// ------------------------------------------------------------------ helpers

/** A solid patch of the decal atlas (plain painted fills). */
const SOLID: [number, number, number, number] = (() => {
  const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01];
})();

type V2 = [number, number];
const dist = (p: V2, q: V2): number => Math.hypot(q[0] - p[0], q[1] - p[1]);
const lerp2 = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** Inside the map's outer rectangle (the arena wall's outer face). */
const rectOf = (x: LargeCtx): { minX: number; maxX: number; minZ: number; maxZ: number } => {
  const b = x.a.map.bounds;
  return { minX: b.minX - 1, maxX: b.maxX + 1, minZ: b.minZ - 1, maxZ: b.maxZ + 1 };
};
/** A solid other than `skip` occupying (x, z) between heights y0 and y1. */
const blocked = (x: LargeCtx, px: number, pz: number, y0: number, y1: number, skip?: MapPrimitive): boolean => x.a.solids.some((s) => s.prim !== skip && s.top > y0 && s.bottom < y1 && insidePiece(s, px, pz));

// ------------------------------------------------------------------ the canyon rock

/**
 * The open stretches of a rock face (1 m samples, 1.2 m out: inside the bounds and not against
 * another solid) as runs of one base height: the floor in front, or the rock's own bottom where
 * that is higher (the arch over the bed).
 */
function faceRuns(x: LargeCtx, f: Face, bottom: number, top: number, self?: MapPrimitive): { a: V2; b: V2; y: number }[] {
  const bd = x.a.map.bounds;
  const len = dist(f.a, f.b);
  const n = Math.max(1, Math.round(len));
  const out: { a: V2; b: V2; y: number }[] = [];
  let start = -1;
  let cur = 0;
  const flush = (k: number): void => {
    if (start >= 0) out.push({ a: lerp2(f.a, f.b, start / n), b: lerp2(f.a, f.b, k / n), y: cur });
    start = -1;
  };
  for (let k = 0; k < n; k++) {
    const [sx, sz] = lerp2(f.a, f.b, (k + 0.5) / n);
    const qx = sx + f.n[0] * 1.2;
    const qz = sz + f.n[1] * 1.2;
    let y: number | null = null;
    if (qx > bd.minX && qx < bd.maxX && qz > bd.minZ && qz < bd.maxZ) {
      let floor = -Infinity;
      let shut = false;
      for (const s of x.a.solids) {
        if (s.prim === self || !insidePiece(s, qx, qz)) continue;
        if (s.top > top - 1.5 && s.bottom < top - 1.5) shut = true;
        else if (s.top <= top - 1.5) floor = Math.max(floor, s.top);
      }
      const y0 = Math.max(bottom, floor);
      if (!shut && y0 < top - 1) y = y0;
    }
    if (y === null || (start >= 0 && Math.abs(y - cur) > 1e-6)) flush(k);
    if (y !== null && start < 0) {
      start = k;
      cur = y;
    }
  }
  flush(n);
  return out;
}

/** One material for every sandstone bed; the bed colour rides in the vertex tint (one draw call). */
/** The old Gulch's bed colours, a little muted so the cliff reads as stone, not paint. */
const BED_TINTS = STRATA_COLORS.map((c) => new THREE.Color(c).lerp(new THREE.Color('#b07a58'), 0.3));

/** Sandstone members: the thin strata bands merged into beds 0.9-2.4 m thick (colour of the hardest band), partings between them. */
const BEDS: [number, number, number][] = (() => {
  const out: [number, number, number][] = [];
  let seed = 0x9a1c;
  const R = (): number => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let cur: [number, number, number] | null = null;
  let want = 0;
  for (const [b0, b1, col] of strataBands()) {
    if (!cur) {
      cur = [b0, b1, col];
      want = 0.9 + R() * 1.5;
    } else {
      cur[1] = b1;
      if (STRATA_HARD[col]! > STRATA_HARD[cur[2]]!) cur[2] = col;
    }
    if (cur[1] - cur[0] >= want) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
})();

/** The beds' dip: a slow swell in world space (metres up or down), so the strata lean and fold along a face. */
const dipAt = (px: number, pz: number): number => 1.3 * Math.sin(px * 0.071 + pz * 0.043 + 1.3) + 0.6 * Math.sin(px * 0.029 - pz * 0.081 + 0.4);
const DIP_MAX = 1.9;

/** The beds merged to at least `min` m each (colour of the hardest): fewer, bolder layers for big masses. */
function mergedBeds(min: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  let cur: [number, number, number] | null = null;
  for (const [b0, b1, col] of BEDS) {
    if (!cur) cur = [b0, b1, col];
    else {
      cur[1] = b1;
      if (STRATA_HARD[col]! > STRATA_HARD[cur[2]]!) cur[2] = col;
    }
    if (cur[1] - cur[0] >= min) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  // the strata stop at 60 m: one more bed up to 120 m for the tallest mesas
  const lastTop = out[out.length - 1]![1];
  out.push([lastTop, 120, 4]);
  return out;
}
/** The backdrop's canyon walls, buttes and the rim masses. */
const THICK = mergedBeds(2.2);
/** The horizon mesas (5 m tiers). */
const MESA_LAYERS = mergedBeds(5);
/** Hoodoos: beds of at least 1.3 m, their colours pulled toward the canyon red (rock, not painted drums). */
const HOODOO_BEDS = mergedBeds(1.3);
const HOODOO_TINTS = BED_TINTS.map((t) => t.clone().lerp(new THREE.Color('#a65a3c'), 0.35));

// ------------------------------------------------------------------ rock shapes

/** Where the sun comes from (look.sunDir): baked into the unlit backdrop's vertex colours. */
const SUN = new THREE.Vector3(-0.5, 0.55, -0.85).normalize();

/**
 * A faceted prism between two rings of the same vertex count (any order round the centre): the
 * sides and a cap fanned from the top ring's centre (no bottom). Heights per vertex, so beds can
 * dip and tops lean. Flat facets; `shade` bakes the sun into the colours (unlit backdrop).
 */
function prism(lo: V2[], hi: V2[], ylo: number[], yhi: number[], tint: THREE.Color, shade: boolean, cap = true): THREE.BufferGeometry {
  const n = lo.length;
  const cx = hi.reduce((s, p) => s + p[0], 0) / n;
  const cz = hi.reduce((s, p) => s + p[1], 0) / n;
  const cy = yhi.reduce((s, y) => s + y, 0) / n;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const C = new THREE.Vector3();
  const N = new THREE.Vector3();
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ox: number, oz: number, up: boolean): void => {
    N.subVectors(b, a).cross(C.copy(c).sub(a));
    if (N.lengthSq() < 1e-10) return;
    N.normalize();
    // outward: away from the axis for the sides, up for the cap
    const flip = up ? N.y < 0 : N.x * ox + N.z * oz < 0;
    const [p, q] = flip ? [c, b] : [b, c];
    if (flip) N.negate();
    pos.push(a.x, a.y, a.z, p.x, p.y, p.z, q.x, q.y, q.z);
    // every facet a shade of its own (a hash of where it is): weathered stone, not a painted band
    const h = Math.sin(a.x * 12.9898 + a.y * 78.233 + a.z * 37.719) * 43758.5453;
    const vary = 0.9 + 0.12 * (h - Math.floor(h));
    const k = (shade ? 0.6 + 0.52 * Math.max(0, N.dot(SUN)) + 0.12 * Math.max(0, N.y) : 1) * vary;
    for (let i = 0; i < 3; i++) {
      nor.push(N.x, N.y, N.z);
      col.push(tint.r * k, tint.g * k, tint.b * k);
    }
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = new THREE.Vector3(lo[i]![0], ylo[i]!, lo[i]![1]);
    const b = new THREE.Vector3(lo[j]![0], ylo[j]!, lo[j]![1]);
    const c = new THREE.Vector3(hi[j]![0], yhi[j]!, hi[j]![1]);
    const d = new THREE.Vector3(hi[i]![0], yhi[i]!, hi[i]![1]);
    const ox = (lo[i]![0] + lo[j]![0]) / 2 - cx;
    const oz = (lo[i]![1] + lo[j]![1]) / 2 - cz;
    tri(a, b, c, ox, oz, false);
    tri(a, c, d, ox, oz, false);
    if (cap) tri(new THREE.Vector3(cx, cy, cz), d, c, 0, 0, true);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return finish(g);
}

/** An irregular footprint: `k` points round an ellipse (rx, rz turned by `yaw` rad), radii knocked in by up to `jit`. */
function blob(R: () => number, cx: number, cz: number, rx: number, rz: number, yaw: number, k: number, jit = 0.25): V2[] {
  const out: V2[] = [];
  const co = Math.cos(yaw);
  const si = Math.sin(yaw);
  const a0 = R() * Math.PI * 2;
  for (let i = 0; i < k; i++) {
    const t = a0 + ((i + (R() - 0.5) * 0.55) / k) * Math.PI * 2;
    const r = 1 - R() * jit;
    const lx = Math.cos(t) * rx * r;
    const lz = Math.sin(t) * rz * r;
    out.push([cx + lx * co - lz * si, cz + lx * si + lz * co]);
  }
  return out;
}

const centroid = (pts: V2[]): V2 => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

interface StackOpts {
  /** Bake the sun into the colours (unlit backdrop). */
  shade: boolean;
  /** Dip of the beds (metres per metre, x and z). */
  dip: V2;
  /** Extra tilt of the very top (a leaning, chamfered top). */
  lean: V2;
  /** How far a bed steps back after a soft one (fraction of the footprint). */
  step: number;
  /** A hard caprock this thick on top, overhanging a little (0: none). */
  cap: number;
  layers: [number, number, number][];
  /** Each bed leans in by this fraction of the footprint (a battered, sloping face). */
  batter?: number;
  /** Where the steps go: the footprint's centre moves this far (x, z) at every step back. */
  drift?: V2;
  /** Bed colours (default BED_TINTS). */
  tints?: THREE.Color[];
}

/**
 * A sandstone mass: one faceted prism per bed on an irregular footprint, the beds dipping
 * together, the face battering in on every bed and stepping back after soft ones (the steps
 * drifting one way, so the mass terraces up and away), a leaning top and a caprock.
 */
function rockStack(b: Batch, m: THREE.Material, R: () => number, foot: V2[], bottom: number, top: number, o: StackOpts): void {
  const c0 = centroid(foot);
  const tints = o.tints ?? BED_TINTS;
  let cc: V2 = [c0[0], c0[1]];
  const ring = (s: number, cx: V2): V2[] => foot.map(([px, pz]) => [cx[0] + (px - c0[0]) * s, cx[1] + (pz - c0[1]) * s]);
  const off = (p: V2): number => (p[0] - c0[0]) * o.dip[0] + (p[1] - c0[1]) * o.dip[1];
  const lean = (p: V2): number => (p[0] - c0[0]) * o.lean[0] + (p[1] - c0[1]) * o.lean[1];
  const ls = o.layers.filter(([b0, b1]) => b1 > bottom + 0.3 && b0 < top - 0.5);
  const batter = o.batter ?? 0.03;
  let s = 1;
  let last: V2[] = foot;
  for (let i = 0; i < ls.length; i++) {
    const [b0, b1, col] = ls[i]!;
    const end = i === ls.length - 1;
    const r0 = ring(s, cc);
    const s1 = s * (1 - batter);
    const r1 = ring(s1, cc);
    const ylo = r0.map((p) => (i === 0 ? bottom - 0.6 : b0 + off(p)));
    const yhi = r1.map((p, k) => Math.max(ylo[k]! + 0.4, end ? top + off(p) + lean(p) : b1 + off(p)));
    b.add(m, prism(r0, r1, ylo, yhi, tints[col]!, o.shade));
    last = r1;
    s = s1;
    if (STRATA_HARD[col]! < 0.45 && R() < 0.75) {
      const k = 0.4 + R() * 0.9;
      s *= 1 - o.step * k;
      if (o.drift) cc = [cc[0] + o.drift[0] * k, cc[1] + o.drift[1] * k];
    }
  }
  if (o.cap > 0 && ls.length) {
    const ct = centroid(last);
    const r0 = last.map(([px, pz]) => [ct[0] + (px - ct[0]) * 1.06, ct[1] + (pz - ct[1]) * 1.06] as V2);
    const y0 = r0.map((p) => top + off(p) + lean(p) - 0.25);
    b.add(m, prism(r0, last, y0, y0.map((y) => y + o.cap), o.shade ? FAR_CAP : CAP_TINT, o.shade));
  }
}

/** The dark hard caprock on mesas and hoodoos. */
const CAP_TINT = new THREE.Color('#8a5038').lerp(new THREE.Color('#b07a58'), 0.2);
/** The backdrop's beds: the same strata, pulled toward the canyon's red so the far rock and the lit rock in the arena read as one stone. */
const FAR_TINTS = BED_TINTS.map((t) => t.clone().lerp(new THREE.Color('#b0603f'), 0.4));
const FAR_CAP = CAP_TINT.clone().multiplyScalar(0.92);

/**
 * A long footprint behind a line a-b (n: the side toward the arena): its front `set` m behind the
 * line, ragged (recesses and buttresses), its back `depth` further, ragged too. For walls of rock.
 */
function strip(R: () => number, a: V2, b: V2, n: V2, set: number, depth: number, rag = 2.2): V2[] {
  const L = dist(a, b);
  const k = Math.max(2, Math.round(L / 4.5));
  const front: V2[] = [];
  const back: V2[] = [];
  for (let i = 0; i <= k; i++) {
    const t = i / k;
    const [px, pz] = lerp2(a, b, Math.min(1, Math.max(0, t + (i > 0 && i < k ? (R() - 0.5) * 0.3 / k : 0))));
    const f = set + R() * rag;
    const d = set + depth * (0.8 + R() * 0.35);
    front.push([px - n[0] * f, pz - n[1] * f]);
    back.push([px - n[0] * d, pz - n[1] * d]);
  }
  return [...front, ...back.reverse()];
}

/**
 * An irregular sandstone ledge on a face: a convex slab `w` along the face, `h` tall, at most
 * `d` proud (local +z out of the face, back flush with it), corners knocked about so no two match.
 */
function ledge(R: () => number, w: number, h: number, d: number, tint: THREE.Color): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const j = (k: number): number => (R() - 0.5) * k;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1]) {
      const x = (sx * w) / 2 - sx * R() * Math.min(0.6, w * 0.15);
      const y = (sy * h) / 2 + j(Math.min(0.3, h * 0.2));
      pts.push(new THREE.Vector3(x, y, -0.02), new THREE.Vector3(x - sx * R() * 0.3, y - sy * R() * 0.2, d * (0.35 + R() * 0.65)));
    }
  for (let i = 0; i < 4; i++) pts.push(new THREE.Vector3(j(w * 0.8), j(h * 0.7), d * (0.7 + R() * 0.3)));
  // a ragged top and foot along the face
  for (let i = 0; i < 5; i++) for (const sy of [-1, 1]) pts.push(new THREE.Vector3(j(w * 0.9), (sy * h) / 2 + j(Math.min(0.35, h * 0.25)), d * R()));
  return finish(new ConvexGeometry(pts), { edgeBoost: 0.1, tint });
}

/**
 * Banded sandstone: proud beds (hard beds out to 0.26 m, soft ones barely), in chunks so the
 * joints never line up, on every face of the canyon rock that faces floor; rim boulders along
 * the top and scree at the foot.
 */
function canyonRock(x: LargeCtx): void {
  const { c, a } = x;
  const prims = a.map.primitives;
  const rect = rectOf(x);
  const bedMat = worldMaterial(LOOKS.ledge, '#ffffff');
  const rimMat = worldMaterial(LOOKS.ledge, '#b8865e');
  const courses = (b: Batch, f: Face, top: number, bottom: number, skip?: MapPrimitive): void => {
    const len = dist(f.a, f.b);
    if (len < 2) return;
    const yaw = yawToward(f.n);
    const runs = faceRuns(x, f, bottom, top, skip);
    for (const r of runs) {
      const s0 = dist(f.a, r.a);
      const L = dist(r.a, r.b);
      if (L < 1) continue;
      // the beds dip and fold (dipAt: a slow world-space swell, so faces and corners agree):
      // each chunk sits at the dip of its middle and is rolled to the local slope
      const yr = (yaw * Math.PI) / 180;
      const tx = Math.cos(yr);
      const tz = -Math.sin(yr);
      for (const [b0, b1, col] of BEDS) {
        if (b1 + DIP_MAX <= r.y || b0 - DIP_MAX >= top - 0.1) continue;
        const hard = STRATA_HARD[col]!;
        let s = c.range(-3, 0);
        while (s < L) {
          const cl = c.range(4, 13);
          const u0 = Math.max(0, s);
          const u1 = Math.min(L, s + cl);
          s += cl + (c.R() < 0.3 ? c.range(0.6, 2.5) : 0.05);
          if (u1 - u0 < 1) continue;
          const [px, pz] = lerp2(f.a, f.b, (s0 + (u0 + u1) / 2) / len);
          const dy = dipAt(px, pz);
          const roll = Math.atan((dipAt(px + tx, pz + tz) - dipAt(px - tx, pz - tz)) / 2);
          const reach = ((u1 - u0) / 2) * Math.abs(Math.sin(roll));
          // (a rolled chunk's ends dip under the floor in front, which hides them; at the top
          // it stays under the rim)
          const y0 = Math.max(b0 + dy, r.y - 0.05, bottom);
          const y1 = Math.min(b1 + dy, top - 0.04 - reach);
          if (y1 - y0 < 0.3) continue;
          // the battle camera keeps ~0.45 m off a collider: ledges stay inside 0.3 m
          const depth = Math.min(0.3, 0.06 + hard * 0.22 + c.range(-0.03, 0.03));
          b.add(bedMat, place(ledge(c.R, u1 - u0, y1 - y0 - 0.1, depth, BED_TINTS[col]!), [px, (y0 + y1) / 2, pz], yaw, new THREE.Euler(0, 0, roll)));
        }
      }
      // scree at the foot, hugging the face
      for (let k = 0; k < L / 4.5; k++) {
        if (!c.chance(0.6)) continue;
        const [px, pz] = lerp2(f.a, f.b, (s0 + c.range(0.5, L - 0.5)) / len);
        const out = c.range(0.2, 0.45);
        const w = c.range(0.35, 0.8);
        if (a.keepClear.some((q) => Math.hypot(q.x - px, q.z - pz) < q.r + 0.8)) continue;
        b.add(rimMat, place(boulder(c.R, w, c.range(0.18, 0.4), w * c.range(0.7, 1), 10), [px + f.n[0] * out, r.y - 0.02, pz + f.n[1] * out], c.range(0, 360)));
      }
    }
    // broken rim boulders along the top, behind the face line
    if (top < 6 || skip?.kind === 'cylinder') return;
    let r = c.range(0, 2);
    while (r < len) {
      const w = c.range(1.2, 3.6);
      const t = Math.min(1, (r + w / 2) / len);
      r += w * c.range(0.9, 1.6);
      if (!c.chance(0.75)) continue;
      const [px, pz] = lerp2(f.a, f.b, t);
      c.near.add(rimMat, place(boulder(c.R, w, c.range(0.4, 1.2), w * c.range(0.6, 1.0), 10), [px - f.n[0] * (0.4 + w * 0.6), top - 0.1, pz - f.n[1] * (0.4 + w * 0.6)], c.range(0, 360)));
    }
  };
  // the arena wall's inner faces
  for (const e of a.wallFaces) courses(c.near, e, e.piece.top, e.piece.bottom);
  // out-of-bounds masses, bluffs, the arch, the rock under the trestle
  for (const p of prims) {
    if (x.cls(p).role !== 'outOfBounds') continue;
    const top = p.pos[1] + p.size[1] / 2;
    const bottom = p.pos[1] - p.size[1] / 2;
    const b = x.batch(p);
    if (p.kind === 'cylinder') {
      hoodoo(x, p, bedMat, b);
      continue;
    }
    for (const f of outOfBoundsFaces(p, rect).faces) courses(b, f, top, bottom, p);
    // the arch: water-worn lip boulders along the underside of its open ends
    if (bottom > -2 && bottom < 0 && top > 6) archLip(x, p, b);
  }
}

/** A hoodoo: faceted sandstone drums (hard beds proud, soft ones flush), each turned and nudged, and a boulder caprock. */
function hoodoo(x: LargeCtx, p: MapPrimitive, bedMat: THREE.Material, b: Batch): void {
  const { c } = x;
  const r = p.size[0] / 2;
  const bottom = p.pos[1] - p.size[1] / 2;
  const top = p.pos[1] + p.size[1] / 2;
  const [cx, , cz] = p.pos;
  // eroded rock, not a stack of drums: every bed an irregular 11-sided ring (no two alike, the
  // flats always outside the pillar), the beds dipping one way, soft beds nearly flush and hard
  // ones lumpy; up to 4 m over the banks within 0.3 m of the pillar, lumpier above
  const K = 11;
  const flat = 1 / Math.cos(Math.PI / K);
  const da = c.range(0, Math.PI * 2);
  const dip: V2 = [Math.cos(da) * 0.06, Math.sin(da) * 0.06];
  const off = (q: V2): number => (q[0] - cx) * dip[0] + (q[1] - cz) * dip[1];
  const ringAt = (y: number, hard: number): V2[] => {
    const a0 = c.range(0, Math.PI * 2);
    const free = y > 4.2;
    return Array.from({ length: K }, (_, i) => {
      const t = a0 + ((i + c.range(-0.25, 0.25)) / K) * Math.PI * 2;
      const d = hard > 0.5 ? c.range(0.1, free ? 0.75 : 0.3) : c.range(0.03, free ? 0.25 : 0.12);
      const rr = (r + 0.02) * flat + d;
      return [cx + Math.cos(t) * rr, cz + Math.sin(t) * rr] as V2;
    });
  };
  for (const [b0, b1, col] of HOODOO_BEDS) {
    if (b1 <= bottom || b0 >= top - 1.2) continue;
    const y0 = Math.max(b0, bottom);
    const y1 = Math.min(b1, top - 1.2);
    if (y1 - y0 < 0.25) continue;
    const hard = STRATA_HARD[col]!;
    const lo = ringAt(y0, hard);
    const hi = hard > 0.5 ? lo.map(([qx, qz]) => [cx + (qx - cx) * 0.985, cz + (qz - cz) * 0.985] as V2) : lo;
    const ylo = lo.map((q) => (y0 === bottom ? bottom - 0.2 : y0 + off(q)));
    const yhi = hi.map((q, i) => Math.max(ylo[i]! + 0.2, y1 + off(q)));
    b.add(bedMat, prism(lo, hi, ylo, yhi, HOODOO_TINTS[col]!, false, false));
  }
  // erosion ribs: vertical fins of rock down the column (0.3 m proud at most), each its own
  // height, so the beds never run round it like hoops on a barrel
  for (let i = 0; i < 7; i++) {
    const t = (i / 7) * Math.PI * 2 + c.range(-0.3, 0.3);
    const [nx, nz] = [Math.cos(t), Math.sin(t)];
    const [ux, uz] = [-nz, nx];
    const w = c.range(0.9, 1.8);
    const rr = r + 0.02;
    const y0 = bottom + c.range(0, 3);
    const y1 = top - 1.2 - c.range(0, 4);
    if (y1 - y0 < 3) continue;
    const d = c.range(0.16, 0.27);
    const base: V2 = [cx + nx * (rr - 0.3), cz + nz * (rr - 0.3)];
    const lo: V2[] = [
      [base[0] + ux * w * 0.5, base[1] + uz * w * 0.5],
      [base[0] + ux * w * 0.35 + nx * (0.3 + d), base[1] + uz * w * 0.35 + nz * (0.3 + d)],
      [base[0] - ux * w * 0.3 + nx * (0.3 + d * 0.8), base[1] - uz * w * 0.3 + nz * (0.3 + d * 0.8)],
      [base[0] - ux * w * 0.5, base[1] - uz * w * 0.5],
    ];
    b.add(bedMat, prism(lo, lo, lo.map(() => y0), lo.map((q) => y1 - c.range(0, 0.8) + off(q)), HOODOO_TINTS[c.R() < 0.5 ? 2 : 5]!, false));
  }
  // the caprock: a dark hard slab wider than the pillar (all above 4 m over the banks), leaning,
  // and a smaller block on it
  const capFoot = blob(c.R, cx, cz, r + 1.3, r + 0.9, c.range(0, Math.PI), 10, 0.2);
  const lean: V2 = [c.range(-0.08, 0.08), c.range(-0.08, 0.08)];
  const capLo = capFoot.map((q) => top - 1.3 + off(q));
  const capHi = capFoot.map((q) => top + 0.8 + (q[0] - cx) * lean[0] + (q[1] - cz) * lean[1]);
  const capInner = capFoot.map(([qx, qz]) => [cx + (qx - cx) * 0.93, cz + (qz - cz) * 0.93] as V2);
  b.add(bedMat, prism(capFoot, capInner, capLo, capHi, CAP_TINT, false));
  const top2 = blob(c.R, cx + c.range(-0.6, 0.6), cz + c.range(-0.6, 0.6), r * 0.7, r * 0.55, c.range(0, Math.PI), 8, 0.25);
  const t2 = centroid(top2);
  b.add(bedMat, prism(top2, top2.map(([qx, qz]) => [t2[0] + (qx - t2[0]) * 0.7, t2[1] + (qz - t2[1]) * 0.7] as V2), top2.map(() => top + 0.5), top2.map(() => top + 0.5 + c.range(0.9, 1.5)), CAP_TINT, false));
}

/** Rounded boulders hanging along the open long faces' lower edge of the arch, so it reads as a rock span. */
function archLip(x: LargeCtx, p: MapPrimitive, b: Batch): void {
  const { c } = x;
  const m = worldMaterial(LOOKS.ledge, '#b0724c');
  const bottom = p.pos[1] - p.size[1] / 2;
  for (const f of boxFaces(p)) {
    // only the faces toward open air (east end over the Wash ramp, south face over the bed)
    const [ox, oz] = [f.c[0] + f.n[0] * 1.5, f.c[1] + f.n[1] * 1.5];
    if (blocked(x, ox, oz, bottom, bottom + 4, p)) continue;
    const L = f.len;
    for (let u = -L / 2 + 1; u < L / 2 - 1; u += c.range(1.4, 2.6)) {
      const px = f.c[0] - f.n[1] * u - f.n[0] * 0.5;
      const pz = f.c[1] + f.n[0] * u - f.n[1] * 0.5;
      const w = c.range(1.2, 2.2);
      const g = boulder(c.R, w, c.range(0.5, 0.9), w * 0.8, 10);
      g.rotateX(Math.PI);
      b.add(m, place(g, [px, bottom + 0.15, pz], c.range(0, 360)));
    }
  }
}

// ------------------------------------------------------------------ banks and ramps

/** Ramps into the bed are cut into the bank: stone facing up both sides of each notch, a timber cap on the rim. */
function banks(x: LargeCtx): void {
  const { c, a } = x;
  const facing = worldMaterial(LOOKS.gravel, COL.bank);
  const cap = x.mat(timberDark);
  for (const r of a.ramps) {
    if (r.bottom > -2) continue;
    const [w, h, l] = r.prim.size;
    const yawDeg = (r.yaw * 180) / Math.PI;
    for (const side of [-1, 1]) {
      // the ramp's local x is across it (facing and cap 5.5 cm proud of the notch wall, in front of
      // the ramp's edge stringer: flush with either, they flickered)
      const lx = side * (w / 2 + 0.005);
      const cs = Math.cos(r.yaw);
      const sn = Math.sin(r.yaw);
      const px = r.cx + lx * cs;
      const pz = r.cz - lx * sn;
      // only where the bank is there (a notch wall), not an open side
      const ox = r.cx + side * (w / 2 + 1.2) * cs;
      const oz = r.cz - side * (w / 2 + 1.2) * sn;
      if (!blocked(x, ox, oz, r.bottom + 2, r.top - 0.5)) continue;
      c.near.add(facing, place(chamferBox(0.12, h, l, 0.02), [px, r.bottom + h / 2, pz], yawDeg));
      c.near.add(cap, place(chamferBox(0.5, 0.18, l, 0.03), [px + side * 0.19 * cs, r.top + 0.02, pz - side * 0.19 * sn], yawDeg));
    }
  }
}

// ------------------------------------------------------------------ track

/** The rail line along the rail street, over the bridge between the two towns. */
const TRACK = { z: 0, x0: -58, x1: 58, gauge: 2.0 };

function track(x: LargeCtx): void {
  const { c, a } = x;
  const sleeper = worldMaterial(LOOKS.post, '#4d3a2c');
  const rail = c.mat('#5c5650', 0.55);
  const ballast = worldMaterial(LOOKS.gravel, '#7a6e64');
  const deck = a.map.primitives.find((p) => x.cls(p).role === 'deck' && x.cls(p).level === 'street' && Math.abs(p.pos[2] - TRACK.z) < 2);
  const onDeck = (px: number): boolean => !!deck && Math.abs(px - deck.pos[0]) <= deck.size[0] / 2;
  const batchAt = (px: number): Batch => (onDeck(px) && deck ? x.batch(deck) : c.near);
  const z = TRACK.z;
  // ballast beds on the banks (a low stone bed; none on the steel bridge deck)
  const dx0 = deck ? deck.pos[0] - deck.size[0] / 2 : 0;
  const dx1 = deck ? deck.pos[0] + deck.size[0] / 2 : 0;
  for (const [x0, x1] of [[TRACK.x0 - 1, dx0], [dx1, TRACK.x1 + 1]] as const) c.near.add(ballast, place(chamferBox(x1 - x0, 0.1, 3.6, 0.04), [(x0 + x1) / 2, 0.05, z]));
  for (let px = TRACK.x0 + 0.4; px < TRACK.x1; px += 0.9) {
    const y = onDeck(px) ? 0 : 0.1;
    batchAt(px).add(sleeper, place(chamferBox(0.28, 0.12, 2.9, 0), [px, y + 0.06, z]));
  }
  for (const [x0, x1] of [[TRACK.x0, dx0], [dx0, dx1], [dx1, TRACK.x1]] as const) {
    const y = onDeck((x0 + x1) / 2) ? 0.12 : 0.22;
    for (const s of [-1, 1]) batchAt((x0 + x1) / 2).add(rail, place(chamferBox(x1 - x0, 0.14, 0.12, 0), [(x0 + x1) / 2, y + 0.07, z + (s * TRACK.gauge) / 2]));
  }
  // buffer stops at both ends: a timber frame with a red-painted beam
  const red = c.mat('#b0402c', 0.55);
  const wood = x.mat(timberDark);
  for (const [px, dir] of [[TRACK.x0, -1], [TRACK.x1, 1]] as const) {
    c.near.add(wood, place(chamferBox(0.5, 1.1, 3, 0.05), [px + dir * 0.2, 0.75, z]));
    c.near.add(red, place(chamferBox(0.3, 0.35, 3.2, 0.04), [px - dir * 0.12, 1.0, z]));
    for (const s of [-1, 1]) c.near.add(wood, place(chamferBox(1.6, 0.25, 0.3, 0.03), [px + dir * 0.7, 0.55, z + s * 1.1], 0, new THREE.Euler(0, 0, dir * 0.55)));
  }
}

// ------------------------------------------------------------------ the rail bridge

function railBridge(x: LargeCtx): void {
  const { c, a } = x;
  // (the panel look: one steel look for girders, trims and the tower, one draw call)
  const girder = worldMaterial(LOOKS.panel, COL.girder);
  const dark = x.mat(iron);
  for (const p of a.map.primitives) {
    if (!isGirder(p)) continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const [px, , pz] = p.pos;
    const bottom = p.pos[1] - h / 2;
    const out = pz > 0 ? 1 : -1;
    // plate girder: web, a top flange overhanging OUTBOARD only and stiffeners on the outer face
    // (nothing proud of the inner face: the hold ring meets the girder there and must show whole)
    b.add(girder, place(chamferBox(sx + 0.06, h + 0.04, sz + 0.02, 0.03), [px, bottom + h / 2, pz + out * 0.02]));
    b.add(dark, place(chamferBox(sx + 0.2, 0.14, sz + 0.25, 0.03), [px, bottom + h + 0.07, pz + out * 0.125]));
    for (let u = -sx / 2 + 0.7; u <= sx / 2 - 0.6; u += 1.4) b.add(dark, place(chamferBox(0.14, h, 0.08, 0.02), [px + u, bottom + h / 2, pz + out * (sz / 2 + 0.06)]));
    // the deck fascia below: a deeper girder skirt down the deck's outer face, stiffened
    const deck = a.map.primitives.find((q) => x.cls(q).role === 'deck' && Math.abs(q.pos[0] - px) < 1 && Math.abs(q.pos[2]) < Math.abs(pz));
    if (!deck) continue;
    const db = x.batch(deck);
    const dz = deck.pos[2] + (out * deck.size[2]) / 2 + out * 0.1;
    const dBottom = deck.pos[1] - deck.size[1] / 2;
    db.add(girder, place(chamferBox(sx, 1.7, 0.2, 0.03), [px, dBottom + 0.15, dz]));
    db.add(dark, place(chamferBox(sx + 0.1, 0.12, 0.6, 0.02), [px, dBottom - 0.7, dz - out * 0.1]));
    for (let u = -sx / 2 + 0.7; u <= sx / 2 - 0.6; u += 1.4) db.add(dark, place(chamferBox(0.12, 1.5, 0.08, 0.02), [px + u, dBottom + 0.15, dz + out * 0.12]));
  }
  // cross girders under the deck every 3.5 m
  for (const p of a.map.primitives) {
    const k = x.cls(p);
    if (k.role !== 'deck' || k.level !== 'street') continue;
    const b = x.batch(p);
    const bottom = p.pos[1] - p.size[1] / 2;
    for (let u = -p.size[0] / 2 + 1.5; u <= p.size[0] / 2 - 1.5; u += 3.5) b.add(girder, place(chamferBox(0.4, 0.45, p.size[2] - 0.4, 0.03), [p.pos[0] + u, bottom - 0.22, p.pos[2]]));
  }
  void c;
}

// ------------------------------------------------------------------ rolling stock

const CAR_TINTS = { box: '#9a4630', low: '#4f918a', high: '#b8893e' };

/** Boxcars and double-stacks over their colliders: dark underframe and wheels, corrugated bodies, doors, roof walk. */
function cars(x: LargeCtx): void {
  const { c, a } = x;
  const dark = x.mat(iron);
  const wheel = c.mat('#2a2624', 0.55);
  for (const p of a.map.primitives) {
    if (!isCar(p) || p.kind !== 'box') continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const [px, , pz] = p.pos;
    const bottom = p.pos[1] - h / 2;
    const alongX = sx >= sz;
    const L = alongX ? sx : sz;
    const W = alongX ? sz : sx;
    const yaw = alongX ? 90 : 0;
    // local (u along the car, v across) to world
    const at = (u: number, v: number): V2 => (alongX ? [px + u, pz + v] : [px + v, pz + u]);
    const box = (m: THREE.Material, w: number, hh: number, l: number, u: number, y: number, v: number, bevel = 0.04): void => {
      const [wx, wz] = at(u, v);
      b.add(m, place(chamferBox(w, hh, l, bevel), [wx, y, wz], yaw));
    };
    // underframe and bogies
    box(dark, W + 0.08, 1.0, L + 0.08, 0, bottom + 0.5, 0);
    for (const su of [-1, 1])
      for (const k of [-0.6, 0.6])
        for (const sv of [-1, 1]) {
          const [wx, wz] = at(su * (L / 2 - 1.1) + k, sv * (W / 2 + 0.07));
          b.add(wheel, place(cylinder(0.42, 0.42, 0.14, 14), [wx, bottom + 0.42, wz], alongX ? 0 : 90, new THREE.Euler(Math.PI / 2, 0, 0)));
        }
    const stack = h > 6;
    const bodies: [number, number, string][] = stack ? [[1.0, (h - 1) / 2 + 1, CAR_TINTS.low], [(h - 1) / 2 + 1, h, CAR_TINTS.high]] : [[1.0, h, CAR_TINTS.box]];
    for (const [y0, y1, col] of bodies) {
      const body = worldMaterial(LOOKS.tin, col);
      const ribs = worldMaterial(LOOKS.tin, new THREE.Color(col).multiplyScalar(0.72).getStyle());
      box(body, W + 0.06, y1 - y0 - 0.06, L + 0.06, 0, bottom + (y0 + y1) / 2, 0, 0.06);
      // a door (boxcar: sliding door with rails) or a container's end doors
      if (!stack) {
        for (const sv of [-1, 1]) {
          box(ribs, 0.08, y1 - y0 - 0.5, 2.0, 0, bottom + (y0 + y1) / 2, sv * (W / 2 + 0.07), 0.02);
          box(dark, 0.06, 0.1, 3.0, 0, bottom + y1 - 0.18, sv * (W / 2 + 0.09), 0.01);
          box(dark, 0.06, 0.1, 3.0, 0, bottom + y0 + 0.2, sv * (W / 2 + 0.09), 0.01);
        }
        // roof: a cap and a roof walk
        box(dark, W + 0.24, 0.16, L + 0.24, 0, bottom + h + 0.08, 0, 0.04);
        box(x.mat(timber), 0.6, 0.06, L - 0.4, 0, bottom + h + 0.19, 0, 0.01);
      } else {
        for (const su of [-1, 1]) for (const k of [-0.5, 0.5]) box(dark, 0.08, y1 - y0 - 0.4, 0.06, su * (L / 2 + 0.06), bottom + (y0 + y1) / 2, k * W * 0.5, 0.01);
        // corner castings
        for (const su of [-1, 1]) for (const sv of [-1, 1]) for (const y of [y0 + 0.15, y1 - 0.15]) box(dark, 0.3, 0.3, 0.3, su * (L / 2 - 0.1), bottom + y, sv * (W / 2 - 0.1), 0.02);
      }
      // ladders at the ends
      for (const su of [-1, 1]) {
        const [lx, lz] = at(su * (L / 2 + 0.1), W / 2 - 0.5);
        for (let y = y0 + 0.4; y < y1 - 0.2; y += 0.45) b.add(dark, place(chamferBox(0.5, 0.05, 0.05, 0), [lx, bottom + y, lz], yaw + 90));
      }
    }
  }
}

// ------------------------------------------------------------------ the trestle

/** Timber bents with iron straps, a cap beam, knee braces and X braces kept high (the bed under them reads open). */
function trestle(x: LargeCtx): void {
  const { a } = x;
  const beam = x.mat(timberDark);
  const ironM = x.mat(iron);
  const bents = a.map.primitives.filter((p) => x.cls(p).role === 'block' && p.material === 'timber');
  const byX = new Map<number, MapPrimitive[]>();
  for (const p of bents) byX.set(p.pos[0], [...(byX.get(p.pos[0]) ?? []), p]);
  for (const p of bents) {
    const b = x.batch(p);
    const bottom = p.pos[1] - p.size[1] / 2;
    const top = p.pos[1] + p.size[1] / 2;
    for (let y = bottom + 1.2; y < top - 0.5; y += 2.6) b.add(ironM, place(chamferBox(p.size[0] + 0.1, 0.22, p.size[2] + 0.1, 0.02), [p.pos[0], y, p.pos[2]]));
    // a stone footing in the bed
    b.add(x.mat(stone), place(chamferBox(p.size[0] + 0.6, 0.8, p.size[2] + 0.6, 0.06), [p.pos[0], bottom + 0.4, p.pos[2]]));
  }
  for (const [bx, posts] of byX) {
    if (posts.length < 2) continue;
    posts.sort((p, q) => p.pos[2] - q.pos[2]);
    const p0 = posts[0]!;
    const p1 = posts[posts.length - 1]!;
    const b = x.batch(p0);
    const top = p0.pos[1] + p0.size[1] / 2;
    const z0 = p0.pos[2] + p0.size[2] / 2;
    const z1 = p1.pos[2] - p1.size[2] / 2;
    const zm = (z0 + z1) / 2;
    const span = z1 - z0;
    // cap beam under the deck, a lower tie beam 6 m over the bed, an X between them
    b.add(beam, place(chamferBox(0.9, 0.7, p1.pos[2] - p0.pos[2] + 2.4, 0.05), [bx, top - 0.35, zm]));
    const yTie = top - 6.2;
    b.add(beam, place(chamferBox(0.5, 0.45, span + 0.2, 0.04), [bx, yTie, zm]));
    const yTop = top - 0.7;
    const d = Math.hypot(span, yTop - yTie);
    const ang = Math.atan2(yTop - yTie, span);
    for (const s of [-1, 1]) b.add(beam, place(chamferBox(0.32, 0.32, d, 0.03), [bx + s * 0.35, (yTop + yTie) / 2, zm], 0, new THREE.Euler(s * ang, 0, 0)));
    // iron tie rods along the X
    for (const s of [-1, 1]) b.add(ironM, place(chamferBox(0.08, 0.08, d, 0), [bx - s * 0.5, (yTop + yTie) / 2, zm], 0, new THREE.Euler(-s * ang, 0, 0)));
  }
}

// ------------------------------------------------------------------ the water tower

function waterTower(x: LargeCtx): void {
  const { c, a } = x;
  for (const p of a.map.primitives) {
    if (!isTank(p)) continue;
    const b = x.batch(p);
    const r = p.size[0] / 2;
    const bottom = p.pos[1] - p.size[1] / 2;
    const top = p.pos[1] + p.size[1] / 2;
    const [cx, , cz] = p.pos;
    const sleeveH = 8.5;
    const steelM = worldMaterial(LOOKS.panel, '#56656e');
    const ironM = x.mat(iron);
    // riveted steel standpipe below, the stave tank above it with iron hoops
    b.add(steelM, place(cylinder(r + 0.06, r + 0.06, sleeveH, 40), [cx, bottom + sleeveH / 2, cz]));
    b.add(ironM, place(cylinder(r + 0.3, r + 0.3, 0.4, 40), [cx, bottom + sleeveH, cz]));
    for (let y = bottom + sleeveH + 1; y < top - 0.4; y += 1.5) b.add(ironM, place(cylinder(r + 0.05, r + 0.05, 0.12, 40), [cx, y, cz]));
    // a walkway ring, a conical roof and a finial
    b.add(ironM, place(cylinder(r + 0.7, r + 0.7, 0.18, 40), [cx, top + 0.05, cz]));
    for (let i = 0; i < 24; i++) {
      const t = (i / 24) * Math.PI * 2;
      b.add(ironM, place(chamferBox(0.06, 1, 0.06, 0), [cx + Math.sin(t) * (r + 0.65), top + 0.6, cz + Math.cos(t) * (r + 0.65)]));
    }
    b.add(ironM, place(cylinder(r + 0.66, r + 0.66, 0.06, 40, true), [cx, top + 1.1, cz]));
    b.add(c.mat('#4c5a62', 0.55), place(finish(new THREE.ConeGeometry(r + 0.4, 3.6, 32, 1)), [cx, top + 1.85, cz]));
    b.add(ironM, place(chamferCylinder(0.25, 1.2, 0.05, 10), [cx, top + 4.1, cz]));
    // the spout toward the house, hanging over the road
    const sy = top - 7;
    b.add(ironM, pipe([cx - r, sy, cz], [cx - r - 2.6, sy, cz], 0.32, 12));
    b.add(ironM, pipe([cx - r - 2.6, sy + 0.3, cz], [cx - r - 2.6, sy - 2.4, cz], 0.26, 12));
    // a ladder up the west side
    const lx = cx - r - 0.32;
    for (const s of [-1, 1]) b.add(ironM, place(chamferBox(0.06, top - bottom - 0.5, 0.06, 0), [lx, bottom + (top - bottom) / 2, cz + s * 0.3 + 2.2]));
    for (let y = bottom + 0.6; y < top; y += 0.45) b.add(ironM, place(chamferBox(0.05, 0.05, 0.62, 0), [lx, y, cz + 2.2]));
    // a balcony round the foot of the tank on knee braces (all above 5 m: the street under it
    // stays open), its railing, and the tank's roof given a wide eave
    const yb = bottom + sleeveH;
    b.add(ironM, place(cylinder(r + 1.3, r + 1.3, 0.16, 32), [cx, yb + 0.1, cz]));
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      const [sx, sz] = [Math.sin(t), Math.cos(t)];
      b.add(ironM, place(chamferBox(0.07, 1.05, 0.07, 0), [cx + sx * (r + 1.22), yb + 0.7, cz + sz * (r + 1.22)]));
      if (i % 2 === 0) b.add(ironM, pipe([cx + sx * (r + 0.08), yb - 2.6, cz + sz * (r + 0.08)], [cx + sx * (r + 1.15), yb + 0.02, cz + sz * (r + 1.15)], 0.1, 6));
    }
    b.add(ironM, place(cylinder(r + 1.24, r + 1.24, 0.07, 32, true), [cx, yb + 1.2, cz]));
    b.add(c.mat('#4c5a62', 0.55), place(finish(new THREE.CylinderGeometry(r + 0.5, r + 1.3, 0.5, 32, 1)), [cx, top + 0.3, cz]));
    // (its lettering board is one of the name boards: boards())
  }
}

/** The water tower's lettering board: on the tank, facing the trestle and the house. */
const TOWER_SIGN: SignSpec = { text: 'STEAM ROW', sub: 'WATER', ...BLUE_SIGN, icon: 'bolt' };
const TOWER_FACE: V2 = [-0.85, 0.53];

// ------------------------------------------------------------------ the two towns

/**
 * The town buildings (every team mass and roof block): windows and a door on the faces toward
 * open street (red: framed sash windows and a braced timber door; blue: steel-framed clerestory
 * strips and a rolling door), and each town's chimneys, spilt coal or steam.
 */
function towns(x: LargeCtx): void {
  const { c, a } = x;
  const glassRed = c.mat('#2b2522', 0.55);
  const glassBlue = c.mat('#2f3d47', 0.55);
  const trimRed = c.mat('#e8d6b0', 0.55);
  const doorRed = worldMaterial(LOOKS.post, '#5a3424');
  const doorBlue = worldMaterial(LOOKS.tin, '#4a5662');
  const steelM = x.mat(steel);
  const darkM = x.mat(timberDark);
  for (const p of a.map.primitives) {
    const k = x.cls(p);
    // (not on the yard baffles: thin blast walls, not buildings)
    if (p.kind !== 'box' || (k.role !== 'mass' && k.role !== 'roof') || !k.team || isCar(p) || Math.min(p.size[0], p.size[2]) < 6) continue;
    const b = x.batch(p);
    const bottom = p.pos[1] - p.size[1] / 2;
    const top = p.pos[1] + p.size[1] / 2;
    const red = k.team === 'red';
    const open = (f: ReturnType<typeof boxFaces>[number], u: number): boolean => {
      const qx = f.c[0] - f.n[1] * u + f.n[0] * 1.4;
      const qz = f.c[1] + f.n[0] * u + f.n[1] * 1.4;
      return !blocked(x, qx, qz, bottom + 0.5, bottom + 4.5, p) && x.a.solids.some((s) => Math.abs(s.top - bottom) < 0.3 && insidePiece(s, qx, qz));
    };
    const faces = boxFaces(p).filter((f) => f.len >= 5);
    // the door on the longest open face
    const doorFace = faces.filter((f) => open(f, 0)).sort((f, g) => g.len - f.len)[0];
    for (const f of faces) {
      const yaw = yawToward(f.n);
      const put = (m: THREE.Material, w: number, h: number, d: number, u: number, y: number, out: number): void => {
        b.add(m, place(chamferBox(w, h, d, Math.min(0.03, d * 0.3)), [f.c[0] - f.n[1] * u + f.n[0] * out, y, f.c[1] + f.n[0] * u + f.n[1] * out], yaw));
      };
      const doorW = red ? 3 : 4.2;
      if (f === doorFace) {
        if (red) {
          put(trimRed, doorW + 0.4, 3.8, 0.1, 0, bottom + 1.9, 0.05);
          put(doorRed, doorW, 3.5, 0.12, 0, bottom + 1.75, 0.1);
          put(darkM, 0.18, 3.8, 0.06, 0, bottom + 1.9, 0.18);
        } else {
          put(steelM, doorW + 0.5, 4.8, 0.12, 0, bottom + 2.4, 0.06);
          put(doorBlue, doorW, 4.4, 0.1, 0, bottom + 2.2, 0.12);
        }
      }
      const n = Math.floor(f.len / (red ? 4.5 : 6));
      for (let i = 0; i < n; i++) {
        const u = -f.len / 2 + ((i + 0.5) / n) * f.len;
        if (f === doorFace && Math.abs(u) < doorW / 2 + 1.2) continue;
        if (!open(f, u)) continue;
        if (red) {
          // framed sash window with a sill
          put(trimRed, 1.5, 2.0, 0.1, u, bottom + 3.4, 0.05);
          put(glassRed, 1.1, 1.6, 0.08, u, bottom + 3.4, 0.08);
          put(trimRed, 1.1, 0.08, 0.06, u, bottom + 3.4, 0.13);
          put(darkM, 1.8, 0.14, 0.2, u, bottom + 2.35, 0.1);
        } else {
          // steel-framed strip window high on the wall
          put(steelM, 3.2, 1.3, 0.1, u, top - (top - bottom > 8 ? 3.2 : 2.4), 0.06);
          put(glassBlue, 2.9, 1.0, 0.08, u, top - (top - bottom > 8 ? 3.2 : 2.4), 0.09);
        }
      }
    }
    // the coal tipple: X bracing on its open faces (a timber tipple), coal spilt at its foot
    if (k.role === 'roof' && red && !isRoofHouse(p)) {
      for (const f of faces) {
        const yaw = yawToward(f.n);
        const panels = Math.floor(f.len / 5);
        for (let i = 0; i < panels; i++) {
          const u = -f.len / 2 + ((i + 0.5) / panels) * f.len;
          if (!open(f, u)) continue;
          const w = f.len / panels;
          const [ux, uz] = [f.c[0] - f.n[1] * u, f.c[1] + f.n[0] * u];
          // leave the panel with the name board clear
          if (BOARDS.some((q) => q.face[0] === Math.round(f.n[0]) && q.face[1] === Math.round(f.n[1]) && Math.hypot(q.at[0] - ux, q.at[1] - uz) < w / 2 + 2.4)) continue;
          const h = top - bottom - 1.2;
          const d = Math.hypot(w, h);
          const ang = Math.atan2(h, w);
          for (const s of [-1, 1]) b.add(darkM, place(chamferBox(d - 0.3, 0.28, 0.12, 0.02), [f.c[0] - f.n[1] * u + f.n[0] * 0.14, bottom + 0.3 + h / 2, f.c[1] + f.n[0] * u + f.n[1] * 0.14], yaw, new THREE.Euler(0, 0, s * ang)));
        }
      }
    }
  }
  // chimneys: the Gang house's brick stack and the boiler hall's iron stacks (smoke and steam)
  const brick = worldMaterial(LOOKS.block, '#8a4a36');
  const ironM = x.mat(iron);
  for (const p of a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || k.role !== 'mass' || !k.team) continue;
    const top = p.pos[1] + p.size[1] / 2;
    const b = x.batch(p);
    // the Gang house: a tall brick stack through its roof (a smelter-town landmark from the yard)
    if (k.team === 'red' && /Red$/.test(p.material) && p.size[0] > 6 && p.size[2] > 6) {
      const [sx, sz] = [p.pos[0] + p.size[0] * 0.3, p.pos[2] + p.size[2] * 0.2];
      const H = 9;
      b.add(brick, place(chamferBox(1.6, H, 1.6, 0.05), [sx, top - 0.5 + H / 2, sz]));
      b.add(brick, place(chamferBox(1.95, 0.5, 1.95, 0.05), [sx, top + H - 1.4, sz]));
      b.add(ironM, place(chamferBox(1.9, 0.3, 1.9, 0.04), [sx, top + H - 0.4, sz]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(sx, top + H - 0.1, sz), vel: new THREE.Vector3(0.8, 1.6, 0.2), spread: 0.4, rate: 0.9 * c.density + 0.3, life: 7, size: [1.2, 5] });
    }
    // the boiler stacks on the Pump shed, steaming (the boiler hall's own flues, the collision
    // stacks through its ridge, are dressed by reachableRoofs())
    if (k.team === 'blue' && isPumpShed(p)) {
      for (const t of [-0.28, 0.22]) {
        const [sx, sz] = [p.pos[0] + p.size[0] * 0.2, p.pos[2] + p.size[2] * t];
        b.add(ironM, place(chamferCylinder(0.7, 9, 0.06, 16), [sx, top + 4, sz]));
        b.add(ironM, place(cylinder(0.95, 0.95, 0.35, 16), [sx, top + 8.4, sz]));
        x.fx.steam.emitters.push({ pos: new THREE.Vector3(sx, top + 8.8, sz), vel: new THREE.Vector3(0.5, 2.2, 0.1), spread: 0.4, rate: 1.1, life: 3.5, size: [1, 4] });
      }
    }
  }
  // coal spilt on the street at the foot of red's buildings
  const coal = paintDecalMaterial(COL.coal, 0.55);
  for (const p of a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || (k.role !== 'mass' && k.role !== 'roof') || k.team !== 'red' || isCar(p) || isRoofStack(p)) continue;
    const bottom = p.pos[1] - p.size[1] / 2;
    for (const f of boxFaces(p)) {
      const n = Math.floor(f.len / 7);
      for (let i = 0; i < n; i++) {
        if (!c.chance(0.55)) continue;
        const u = -f.len / 2 + ((i + 0.5) / n) * f.len;
        const out = c.range(0.8, 2.2);
        const qx = f.c[0] - f.n[1] * u + f.n[0] * out;
        const qz = f.c[1] + f.n[0] * u + f.n[1] * out;
        if (blocked(x, qx, qz, bottom + 0.1, bottom + 3, p) || !x.a.solids.some((s) => Math.abs(s.top - bottom) < 0.3 && insidePiece(s, qx, qz))) continue;
        if (a.keepClear.some((q) => Math.hypot(q.x - qx, q.z - qz) < q.r + 1)) continue;
        const s = c.range(1.6, 3.2);
        c.decals.add(coal, place(decalQuad(s * 1.4, s, decalUV(DECAL.puddle)), [qx, bottom + 0.018, qz], yawToward(f.n) + c.range(-25, 25)));
      }
    }
  }
}

// ------------------------------------------------------------------ edges and drop points

/** A painted top on every kerb and rail (an edge, not cover); chevrons pointing at each marked drop point. */
function edgesAndDrops(x: LargeCtx): void {
  const { c, a } = x;
  const capM = c.mat(COL.paint, 0.55);
  for (const p of a.map.primitives) {
    if (p.kind !== 'box' || x.cls(p).role !== 'parapet' || isGirder(p)) continue;
    const top = p.pos[1] + p.size[1] / 2;
    x.batch(p).add(capM, place(chamferBox(p.size[0] + 0.04, 0.1, p.size[2] + 0.04, 0.02), [p.pos[0], top + 0.03, p.pos[2]], p.rotY ?? 0));
  }
  const chev = paintDecalMaterial(COL.paint, 0.85);
  const stripes = chev;
  const dropBase = paintDecalMaterial(COL.coal, 0.55);
  for (const p of a.map.primitives) {
    if (p.material !== 'hazardStripe') continue;
    const y = p.pos[1] + p.size[1] / 2;
    // the way down: the side where the bed lies
    const dirs: V2[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const dir = dirs.find(([dx, dz]) => a.solids.some((s) => s.top < y - 4 && insidePiece(s, p.pos[0] + dx * (Math.abs(dx) * p.size[0] / 2 + 1.2) , p.pos[2] + dz * (Math.abs(dz) * p.size[2] / 2 + 1.2))));
    if (!dir) continue;
    const across = Math.abs(dir[0]) > 0 ? p.size[2] : p.size[0];
    const depth = Math.abs(dir[0]) > 0 ? p.size[0] : p.size[2];
    const yaw = yawToward(dir) + 180;
    const s = Math.min(across * 0.7, 3.2);
    // fresh hazard stripes over the drop point itself (the plain stripe went green in the blue shade)
    {
      const [sx, , sz] = p.size;
      const k = Math.max(1, Math.round(Math.max(sx, sz) / 1.2));
      const alongX = sx >= sz;
      c.decals.add(dropBase, place(decalQuad(sx, sz, SOLID), [p.pos[0], y + 0.01, p.pos[2]]));
      for (let i = 0; i < k; i++) {
        const t = -0.5 + (i + 0.5) / k;
        const L = (alongX ? sx : sz) / k;
        c.decals.add(stripes, place(decalQuad(alongX ? L : sx, alongX ? sz : L, decalUV(DECAL.stripes)), [p.pos[0] + (alongX ? t * sx : 0), y + 0.015, p.pos[2] + (alongX ? 0 : t * sz)]));
      }
    }
    for (const back of [depth / 2 + 1.6, depth / 2 + 4.2]) {
      const qx = p.pos[0] - dir[0] * back;
      const qz = p.pos[2] - dir[1] * back;
      if (blocked(x, qx, qz, y + 0.1, y + 2)) continue;
      c.decals.add(chev, place(decalQuad(s, s, decalUV(DECAL.chevron)), [qx, y + 0.02, qz], yaw));
    }
  }
}

// ------------------------------------------------------------------ the riverbed

/** Water-worn stones at the foot of the banks, gravel bars, driftwood; the soft sand as rippled dunes. */
function riverbed(x: LargeCtx): void {
  const { c, a } = x;
  const stoneM = worldMaterial(LOOKS.ledge, '#a8957c');
  const pale = worldMaterial(LOOKS.ledge, '#cbb898');
  const drift = worldMaterial(LOOKS.post, '#8a7b6a');
  const bed = a.map.primitives.filter((p) => x.cls(p).role === 'floor' && x.cls(p).level === 'sunk');
  const bedTop = Math.min(...bed.map((p) => p.pos[1] + p.size[1] / 2));
  const freeAt = (px: number, pz: number, r = 0.6): boolean => !blocked(x, px, pz, bedTop + 0.05, bedTop + 3) && !a.keepClear.some((q) => Math.hypot(q.x - px, q.z - pz) < q.r + r) && !a.ramps.some((q) => insidePiece(q, px, pz, 0.5));
  // stones along the bank feet (the rims of the bed pieces where a bank rises)
  for (const p of bed) {
    const [sx, , sz] = p.size;
    const edges: [V2, V2, V2][] = [
      [[p.pos[0] - sx / 2, p.pos[2] - sz / 2], [p.pos[0] + sx / 2, p.pos[2] - sz / 2], [0, -1]],
      [[p.pos[0] + sx / 2, p.pos[2] - sz / 2], [p.pos[0] + sx / 2, p.pos[2] + sz / 2], [1, 0]],
      [[p.pos[0] + sx / 2, p.pos[2] + sz / 2], [p.pos[0] - sx / 2, p.pos[2] + sz / 2], [0, 1]],
      [[p.pos[0] - sx / 2, p.pos[2] + sz / 2], [p.pos[0] - sx / 2, p.pos[2] - sz / 2], [-1, 0]],
    ];
    for (const [e0, e1, n] of edges) {
      const L = dist(e0, e1);
      for (let s = c.range(0, 2); s < L; s += c.range(1.2, 3)) {
        const [ex, ez] = lerp2(e0, e1, s / L);
        // a bank right behind this edge?
        if (!blocked(x, ex + n[0] * 0.6, ez + n[1] * 0.6, bedTop + 1, bedTop + 4)) continue;
        const out = c.range(0.25, 0.7);
        const px = ex - n[0] * out;
        const pz = ez - n[1] * out;
        if (!freeAt(px, pz, 0.3)) continue;
        const w = c.range(0.4, 1.1);
        c.near.add(c.R() < 0.5 ? stoneM : pale, place(boulder(c.R, w, c.range(0.2, 0.5), w * c.range(0.7, 1), 10), [px, bedTop - 0.03, pz], c.range(0, 360)));
      }
    }
  }
  // gravel bars, pebbles and driftwood out on the bed
  const area = bed.reduce((s, p) => s + p.size[0] * p.size[2], 0);
  const n = Math.round((area / 90) * c.density);
  for (let i = 0; i < n; i++) {
    const p = bed[Math.floor(c.R() * bed.length)]!;
    const px = p.pos[0] + c.range(-p.size[0] / 2 + 1, p.size[0] / 2 - 1);
    const pz = p.pos[2] + c.range(-p.size[2] / 2 + 1, p.size[2] / 2 - 1);
    if (!freeAt(px, pz, 1.5)) continue;
    const r = c.R();
    if (r < 0.85) for (let k = 0; k < 3; k++) c.near.add(pale, place(boulder(c.R, c.range(0.2, 0.45), c.range(0.08, 0.18), c.range(0.2, 0.4), 8), [px + c.range(-0.8, 0.8), bedTop - 0.02, pz + c.range(-0.8, 0.8)], c.range(0, 360)));
    else c.near.add(drift, place(cylinder(0.09, 0.13, c.range(1.4, 2.8), 6), [px, bedTop + 0.1, pz], c.range(0, 360), new THREE.Euler(0, 0, Math.PI / 2)));
  }
  // the soft sand: a rippled sand skin over the patch, low dunes, a darker rim
  const sand = worldMaterial(LOOKS.sand, '#ecd29a');
  const dune = worldMaterial(LOOKS.sand, '#f0d9a6');
  const rim = decalMaterial('multiply', '#000000', 0.16);
  for (const p of a.map.primitives) {
    if (p.solid !== false || !p.slow) continue;
    const [sx, , sz] = p.size;
    const y = p.pos[1] + p.size[1] / 2;
    c.near.add(sand, place(chamferBox(sx, 0.05, sz, 0.02), [p.pos[0], y + 0.0, p.pos[2]]));
    c.decals.add(rim, place(decalQuad(sx + 1.6, sz + 1.6, decalUV(DECAL.softShadow)), [p.pos[0], y - 0.03, p.pos[2]]));
    const k = Math.max(2, Math.round((sx * sz) / 14));
    for (let i = 0; i < k; i++) {
      const w = c.range(1.6, 3.4);
      const g = finish(new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2));
      g.scale(w, c.range(0.18, 0.35), w * c.range(0.5, 0.8));
      c.near.add(dune, place(g, [p.pos[0] + c.range(-sx / 2 + w * 0.6, sx / 2 - w * 0.6), y, p.pos[2] + c.range(-sz / 2 + 1, sz / 2 - 1)], c.range(0, 180)));
    }
  }
  // dust blowing down the bed and over the yards
  for (let i = 0; i < 6; i++) {
    const p = bed[Math.floor(c.R() * bed.length)]!;
    x.fx.smoke.emitters.push({ pos: new THREE.Vector3(p.pos[0], bedTop + 0.5, p.pos[2] + c.range(-p.size[2] / 3, p.size[2] / 3)), vel: new THREE.Vector3(1.6, 0.25, 0.4), spread: 4, rate: 0.25 * c.density + 0.08, life: 7, size: [1.2, 3.6] });
  }
  void glowMaterial;
}

// ------------------------------------------------------------------ backdrop

/**
 * Beyond the walls: layered sandstone canyon walls right behind the rim (rising over the
 * out-of-bounds rock), buttes with talus skirts in the middle distance, long tiered mesas on the
 * horizon hazed by the fog, saguaros and scrub (the old Gulch's backdrop, sized for a large map).
 * Everything in the far batch (unlit, no shadows), one material, bed colours in the vertex tint.
 */
function canyonBackdrop(x: LargeCtx): void {
  const { c, a } = x;
  const b = a.map.bounds;
  const y0 = 0;
  const strata = worldMaterial(LOOKS.strata, '#ffffff', { scale: 9 });
  const farMat = strata;
  const green = c.mat('#5f7d4c', 0.85);
  const scrub = c.mat('#8f8f5a', 0.95);
  /** Slots round the bounds rectangle `margin` m out, every `step` m, with their outward normal. */
  const ring = (margin: number, step: number, jitter: number): { x: number; z: number; n: V2 }[] => {
    const out: { x: number; z: number; n: V2 }[] = [];
    const x0 = b.minX - margin;
    const x1 = b.maxX + margin;
    const z0 = b.minZ - margin;
    const z1 = b.maxZ + margin;
    const side = (ax: number, az: number, bx: number, bz: number, n: V2): void => {
      const L = Math.hypot(bx - ax, bz - az);
      const k = Math.max(1, Math.round(L / step));
      for (let i = 0; i < k; i++) {
        const t = (i + 0.5 + c.range(-jitter, jitter) * 0.5) / k;
        out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, n });
      }
    };
    side(x0, z0, x1, z0, [0, 1]);
    side(x1, z0, x1, z1, [-1, 0]);
    side(x1, z1, x0, z1, [0, -1]);
    side(x0, z1, x0, z0, [1, 0]);
    return out;
  };
  const R = c.R;
  const dipOf = (k: number): V2 => {
    const t = c.range(0, Math.PI * 2);
    return [Math.cos(t) * k, Math.sin(t) * k];
  };
  const opts = (step: number, cap: number, layers = THICK, batter = 0.035, drift?: V2, dipK = 0.06, leanK = 0.08): StackOpts => ({ shade: true, dip: dipOf(dipK * c.range(0.4, 1)), lean: dipOf(leanK * c.range(0.3, 1)), step, cap, layers, batter, drift, tints: FAR_TINTS });
  /** A talus skirt round a mass: a low faceted frustum. */
  const skirt = (foot: V2[], h: number, out: number): void => {
    const cc = centroid(foot);
    const lo = foot.map(([px, pz]) => [cc[0] + (px - cc[0]) * out, cc[1] + (pz - cc[1]) * out] as V2);
    const hi = foot.map(([px, pz]) => [cc[0] + (px - cc[0]) * 0.96, cc[1] + (pz - cc[1]) * 0.96] as V2);
    c.far.add(farMat, prism(lo, hi, lo.map(() => y0 - 0.5), hi.map(() => y0 + h * c.range(1.0, 1.15)), FAR_TINTS[4]!, true, false));
  };
  // ---- the canyon walls behind the arena wall: long ragged strips of rock (buttresses and
  // recesses along the front, never in front of the arena wall), each terracing up and away
  // from the arena over soft beds, with its own height, dip and leaning top; the strips overlap,
  // so the rim is one uneven wall, and a few towers stand up from it
  const tops: [number, number, number][] = [];
  const sides: { a: V2; b: V2; out: V2 }[] = [
    { a: [b.minX - 8, b.minZ], b: [b.maxX + 8, b.minZ], out: [0, -1] },
    { a: [b.maxX, b.minZ - 8], b: [b.maxX, b.maxZ + 8], out: [1, 0] },
    { a: [b.maxX + 8, b.maxZ], b: [b.minX - 8, b.maxZ], out: [0, 1] },
    { a: [b.minX, b.maxZ + 8], b: [b.minX, b.minZ - 8], out: [-1, 0] },
  ];
  for (const sd of sides) {
    const L = dist(sd.a, sd.b);
    const tdir: V2 = [(sd.b[0] - sd.a[0]) / L, (sd.b[1] - sd.a[1]) / L];
    const nIn: V2 = [-sd.out[0], -sd.out[1]];
    let ends = 0;
    for (let u = 0; u < L; ) {
      const len = c.range(22, 38);
      const u1 = Math.min(L + 4, u + len);
      const pa = lerp2(sd.a, sd.b, Math.max(0, u - 4) / L);
      // (each further strip reaching the side's end stops 15 cm shorter than the last: ending
      // together, they shared an end face and flickered)
      const pb = lerp2(sd.a, sd.b, (u1 >= L + 4 ? u1 - 0.15 * ends++ : u1) / L);
      // the spawn bays stick out 8 m at both ends of the long axis
      const bay = Math.abs(sd.out[0]) > 0 && Math.min(Math.abs(pa[1]), Math.abs(pb[1])) < 38;
      const set = bay ? 10 : 1.5;
      const depth = c.range(14, 22);
      const foot = strip(R, pa, pb, nIn, set, depth, 2.6);
      const top = y0 + c.range(14, 21);
      const drift: V2 = [sd.out[0] * c.range(1.2, 2.4), sd.out[1] * c.range(1.2, 2.4)];
      rockStack(c.far, farMat, R, foot, y0, top, opts(0.05, c.R() < 0.35 ? 1.0 : 0, THICK, 0.012, drift, 0.04, 0.05));
      const mid = lerp2(pa, pb, 0.5);
      tops.push([mid[0] + sd.out[0] * (set + depth * 0.7), top, mid[1] + sd.out[1] * (set + depth * 0.7)]);
      // a tower standing up from the wall now and then
      if (c.R() < 0.3) {
        const t = c.range(0.25, 0.75);
        const [qx, qz] = lerp2(pa, pb, t);
        const back = set + depth * c.range(0.55, 0.8);
        const tf = blob(R, qx + sd.out[0] * back, qz + sd.out[1] * back, c.range(5, 8), c.range(4, 6.5), Math.atan2(tdir[1], tdir[0]), 8, 0.25);
        rockStack(c.far, farMat, R, tf, top - 2, top + c.range(6, 13), opts(0.12, c.R() < 0.6 ? 1.1 : 0, THICK, 0.04));
      }
      u = u1 - c.range(3, 6);
    }
  }
  for (const [px, py, pz] of tops) {
    if (c.R() < 0.4) cactus(c, green, px + c.range(-3, 3), py - 0.3, pz + c.range(-3, 3), c.range(2.5, 4.5));
    if (c.R() < 0.7) c.far.add(scrub, place(finish(new THREE.IcosahedronGeometry(c.range(0.5, 1), 0)), [px + c.range(-4, 4), py - 0.3, pz + c.range(-4, 4)], c.range(0, 360)));
  }
  // ---- buttes in the middle distance: a talus skirt, then terraces stepping in to a caprock
  for (const s of ring(70, 38, 0.9)) {
    if (c.R() < 0.4) continue;
    const w = c.range(13, 22);
    const px = s.x - s.n[0] * c.range(0, 30);
    const pz = s.z - s.n[1] * c.range(0, 30);
    const foot = blob(R, px, pz, w, w * c.range(0.6, 0.95), c.range(0, Math.PI), 9, 0.3);
    const h = c.range(14, 26);
    rockStack(c.far, farMat, R, foot, y0 - 0.5, y0 + h, opts(0.2, 1.4, THICK, 0.05, dipOf(c.range(1, 2.5))));
    skirt(foot, h * 0.25, 1.45);
  }
  // ---- three formations with character, seen from inside the canyon (they tell north, the
  // south-west and the east apart): twin spires behind the Ford, a broad high mesa to the
  // south-west, a leaning pinnacle to the east
  for (const [px, pz, rx, h] of [[-14, b.maxZ + 72, 9, 52], [16, b.maxZ + 82, 8, 44]] as const) {
    const foot = blob(R, px, pz, rx, rx * 0.8, c.range(0, 3), 9, 0.2);
    rockStack(c.far, farMat, R, foot, y0 - 0.5, y0 + h, opts(0.1, 1.8, THICK, 0.02, undefined, 0.04, 0.05));
    skirt(foot, h * 0.25, 1.9);
  }
  {
    const foot = blob(R, b.minX - 75, b.minZ - 62, 44, 26, 0.5, 12, 0.22);
    rockStack(c.far, farMat, R, foot, y0 + 8, y0 + 46, opts(0.08, 2.4, MESA_LAYERS, 0.02, [2, -1]));
    skirt(foot, 14, 1.35);
  }
  {
    const foot = blob(R, b.maxX + 64, 18, 9, 7, 0.3, 9, 0.2);
    rockStack(c.far, farMat, R, foot, y0 - 0.5, y0 + 40, { shade: true, dip: [0.03, 0.02], lean: [-0.3, 0.1], step: 0.08, cap: 1.6, layers: THICK, batter: 0.015, drift: [-0.8, 0.3], tints: FAR_TINTS });
    skirt(foot, 11, 2.0);
  }
  // ---- long mesas on the horizon: a broad talus slope, then the cliff band in tiers stepping
  // back, a dark caprock; hazed by the fog
  for (const s of ring(200, 80, 0.7)) {
    const L = c.range(70, 140);
    const D = c.range(30, 60);
    const h = c.range(30, 62);
    const px = s.x - s.n[0] * c.range(0, 90);
    const pz = s.z - s.n[1] * c.range(0, 90);
    const yaw = Math.atan2(s.n[0], s.n[1]) + Math.PI / 2 + c.range(-0.4, 0.4);
    const foot = blob(R, px, pz, L / 2, D / 2, yaw, 12, 0.22);
    const talus = h * c.range(0.3, 0.45);
    rockStack(c.far, farMat, R, foot, y0 + talus - 1, y0 + h, opts(0.1, 2.4, MESA_LAYERS, 0.02, dipOf(c.range(2, 6)), 0.015, 0.015));
    skirt(foot, talus, 1.45);
    // a second, lower shoulder off one end: the skyline steps, it is never one drum
    const e = c.R() < 0.5 ? -1 : 1;
    const [sx, sz] = [px + Math.cos(yaw) * e * L * 0.45, pz + Math.sin(yaw) * e * L * 0.45];
    const f2 = blob(R, sx, sz, L * 0.3, D * 0.35, yaw + c.range(-0.5, 0.5), 10, 0.3);
    rockStack(c.far, farMat, R, f2, y0 + talus - 1, y0 + h * c.range(0.55, 0.8), opts(0.12, 1.8, MESA_LAYERS, 0.03, dipOf(c.range(1, 3)), 0.02, 0.03));
    skirt(f2, talus, 1.4);
  }
  // saguaros and scrub on the plain between the canyon and the buttes
  for (const s of ring(36, 7, 1)) {
    if (c.R() < 0.6) continue;
    const px = s.x - s.n[0] * c.range(0, 40);
    const pz = s.z - s.n[1] * c.range(0, 40);
    if (c.R() < 0.45) cactus(c, green, px, y0, pz, c.range(3, 6.5));
    else c.far.add(scrub, place(finish(new THREE.IcosahedronGeometry(c.range(0.6, 1.4), 0)), [px, y0 - 0.2, pz], c.range(0, 360)));
  }
}

function cactus(c: LargeCtx['c'], mat: THREE.Material, px: number, y: number, pz: number, h: number): void {
  const r = h * 0.07;
  c.far.add(mat, place(cylinder(r * 0.85, r, h, 8), [px, y + h / 2, pz]));
  const arms = 1 + Math.floor(c.R() * 3);
  for (let i = 0; i < arms; i++) {
    const ang = c.range(0, Math.PI * 2);
    const ay = y + h * c.range(0.35, 0.6);
    const out = h * c.range(0.16, 0.24);
    const up = h * c.range(0.2, 0.32);
    const ex = px + Math.cos(ang) * out;
    const ez = pz + Math.sin(ang) * out;
    c.far.add(mat, pipe([px, ay, pz], [ex, ay + r, ez], r * 0.65, 7));
    c.far.add(mat, place(cylinder(r * 0.6, r * 0.65, up, 7), [ex, ay + up / 2 + r, ez]));
  }
}

// ------------------------------------------------------------------ roofs

/** Whether the street is open in front of a face at `u` along it (as the windows and doors in towns()). */
function faceOpen(x: LargeCtx, p: MapPrimitive, f: ReturnType<typeof boxFaces>[number], u: number): boolean {
  const bottom = p.pos[1] - p.size[1] / 2;
  const qx = f.c[0] - f.n[1] * u + f.n[0] * 1.4;
  const qz = f.c[1] + f.n[0] * u + f.n[1] * 1.4;
  return !blocked(x, qx, qz, bottom + 0.5, bottom + 4.5, p) && x.a.solids.some((s) => Math.abs(s.top - bottom) < 0.3 && insidePiece(s, qx, qz));
}

/** The face that carries the building's door: the longest one open to the street (towns()). */
const doorFaceOf = (x: LargeCtx, p: MapPrimitive): ReturnType<typeof boxFaces>[number] | undefined =>
  boxFaces(p)
    .filter((f) => f.len >= 5 && faceOpen(x, p, f, 0))
    .sort((f, g) => g.len - f.len)[0];

/** A triangle (or any polygon in the x-y plane) extruded `depth` along local z, centred on z = 0. */
function plate(pts: V2[], depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([px, py]) => new THREE.Vector2(px, py)));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  g.computeVertexNormals();
  return finish(g, { edgeBoost: 0.05 });
}

/**
 * The towns' roofs: every building nobody stands on gets a pitched roof in its team colour
 * (rust-red corrugated iron over red's painted boards, slate-blue iron over blue's), gable ends in
 * the wall finish, a ridge cap. Red's smaller buildings turn a false front to the street (the
 * ridge runs toward it, the front rises over the gable with a stepped top and a cornice); the Ore
 * barn gets a ventilator; the Pump shed a lean-to. All of it above the 9 m tops: nothing comes
 * near a robot. No eave or gable overhang reaches over a floor a robot can stand on within 3.6 m
 * below it (the Scale house leg over red's reachable roof, the baffle and the Pump shed over the
 * roof): that side ends at the wall. The two reachable roofs are drawn by reachableRoofs().
 */
function roofs(x: LargeCtx): void {
  const { c, a } = x;
  const roofRed = worldMaterial(LOOKS.tin, '#5f2a20');
  const roofBlue = worldMaterial(LOOKS.tin, '#4f6276');
  const wallRed = worldMaterial(LOOKS.wood, COL.red);
  const wallBlue = worldMaterial(LOOKS.tin, COL.blue);
  const frontM = worldMaterial(LOOKS.wood, '#b8573d');
  const trim = c.mat('#e8d6b0', 0.55);
  const dark = x.mat(timberDark);
  const steelM = x.mat(steel);
  for (const p of a.map.primitives) {
    const k = x.cls(p);
    // (the yard baffles too: 4 m wide, they read as long sheds)
    if (p.kind !== 'box' || k.role !== 'mass' || !k.team || isCar(p) || p.rotY || Math.min(p.size[0], p.size[2]) < 4) continue;
    const red = k.team === 'red';
    const [sx, h, sz] = p.size;
    const [px, , pz] = p.pos;
    const top = p.pos[1] + h / 2;
    const b = x.batch(p);
    let alongX = sx >= sz;
    let pitch = red ? 0.6 : 0.42;
    let mono = false;
    if (isPumpShed(p)) {
      alongX = false;
      mono = true;
      pitch = 0.3;
    }
    // red's smaller buildings: a false front on the door face, the ridge running toward it
    let frontEnd = 0;
    if (red && sx * sz < 300 && Math.min(sx, sz) >= 6) {
      const f = doorFaceOf(x, p);
      if (f) {
        alongX = Math.abs(f.n[0]) > 0.5;
        frontEnd = alongX ? Math.sign(f.n[0]) : Math.sign(f.n[1]);
      }
    }
    const span = alongX ? sz : sx;
    const L = alongX ? sx : sz;
    const hs = span / 2;
    const rise = mono ? span * pitch : Math.min(4, hs * pitch);
    const slope = mono ? rise / span : rise / hs;
    // local frame: lx across the ridge, lz along it
    const yawDeg = alongX ? 90 : 0;
    const W = (lx: number, lz: number): V2 => (alongX ? [px + lz, pz - lx] : [px + lx, pz + lz]);
    const roofM = red ? roofRed : roofBlue;
    const wallM = red ? wallRed : wallBlue;
    /** A roof slab whose TOP face runs from (xa, ya) to (xb, yb) in the local lx-y plane. */
    const slab = (xa: number, ya: number, xb: number, yb: number, lz0: number, Lz: number, t = 0.22): void => {
      const len = Math.hypot(xb - xa, yb - ya);
      const ang = Math.atan2(yb - ya, xb - xa);
      let nx = -Math.sin(ang);
      let ny = Math.cos(ang);
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      const [wx, wz] = W((xa + xb) / 2 - (nx * t) / 2, lz0);
      b.add(roofM, place(chamferBox(len, t, Lz, 0.04), [wx, (ya + yb) / 2 - (ny * t) / 2, wz], yawDeg, new THREE.Euler(0, 0, ang)));
    };
    /** Whether a floor a robot can stand on lies under the strip just outside the wall at local (lx, lz) samples. */
    const floorUnder = (pts: [number, number][]): boolean =>
      pts.some(([lx, lz]) => {
        const [qx, qz] = W(lx, lz);
        return a.solids.some((q) => q.prim !== p && q.prim.solid !== false && q.top > top - 3.6 && q.top < top + 0.5 && insidePiece(q, qx, qz));
      });
    const samples = (n: number, f: (t: number) => [number, number]): [number, number][] => Array.from({ length: n + 1 }, (_, i) => f(-0.5 + i / n));
    /** Eave overhang on each side (lx < 0, lx > 0) and gable overhang at each end (lz < 0, lz > 0). */
    const ovSide = (s: number): number => (floorUnder(samples(Math.ceil(L), (t) => [s * (hs + 0.25), t * L])) ? 0 : 0.5);
    const ovEnd = (e: number): number => (floorUnder(samples(Math.ceil(span), (t) => [t * span, e * (L / 2 + 0.2)])) ? 0 : 0.4);
    const ovL = ovSide(-1);
    const ovR = ovSide(1);
    const ends = frontEnd !== 0 ? [-frontEnd] : [-1, 1];
    // the roof runs to the false front (not past it) on that end
    const zA = frontEnd === -1 ? -L / 2 : -L / 2 - ovEnd(-1);
    const zB = frontEnd === 1 ? L / 2 : L / 2 + ovEnd(1);
    const lz0 = (zA + zB) / 2;
    const Lz = zB - zA;
    if (mono) {
      slab(-hs - ovL, top - ovL * slope, hs + 0.15, top + rise + 0.15 * slope, lz0, Lz);
      for (const e of ends) {
        const [gx, gz] = W(0, e * (L / 2 - 0.15));
        b.add(wallM, place(plate([[-hs, 0], [hs, 0], [hs, rise]], 0.3), [gx, top - 0.05, gz], yawDeg));
      }
      const [hx, hz] = W(hs - 0.15, 0);
      b.add(wallM, place(chamferBox(0.3, rise, L, 0.03), [hx, top + rise / 2 - 0.05, hz], yawDeg));
    } else {
      for (const s of [-1, 1]) {
        const ov = s < 0 ? ovL : ovR;
        slab(0, top + rise, s * (hs + ov), top - ov * slope, lz0, Lz);
      }
      for (const e of ends) {
        const [gx, gz] = W(0, e * (L / 2 - 0.15));
        b.add(wallM, place(plate([[-hs, 0], [hs, 0], [0, rise]], 0.3), [gx, top - 0.05, gz], yawDeg));
      }
      // a ridge cap
      const [rx, rz] = W(0, lz0);
      b.add(red ? dark : steelM, place(chamferBox(0.55, 0.26, Lz + 0.1, 0.04), [rx, top + rise + 0.03, rz], yawDeg));
    }
    // the false front: boards up past the gable, a stepped middle, a cream band and a cornice
    if (frontEnd !== 0) {
      const lzF = frontEnd * (L / 2 + 0.06);
      const y0 = top - 0.9;
      const y1 = top + rise + 1.3;
      const at3 = (lx: number, lz: number, y: number): [number, number, number] => {
        const [wx, wz] = W(lx, lz);
        return [wx, y, wz];
      };
      b.add(frontM, place(chamferBox(span + 0.5, y1 - y0, 0.32, 0.04), at3(0, lzF, (y0 + y1) / 2), yawDeg));
      b.add(frontM, place(chamferBox(span * 0.42, 1.1, 0.32, 0.04), at3(0, lzF, y1 + 0.55), yawDeg));
      b.add(trim, place(chamferBox(span + 0.6, 0.26, 0.4, 0.03), at3(0, lzF + frontEnd * 0.02, y1 - 0.55), yawDeg));
      b.add(dark, place(chamferBox(span + 0.9, 0.3, 0.62, 0.04), at3(0, lzF + frontEnd * 0.1, y1 + 0.1), yawDeg));
      b.add(dark, place(chamferBox(span * 0.42 + 0.4, 0.3, 0.62, 0.04), at3(0, lzF + frontEnd * 0.1, y1 + 1.2), yawDeg));
    }
    // the Ore barn: a ventilator on the ridge
    if (red && frontEnd === 0 && sx * sz >= 300) {
      const [vx, vz] = W(0, 0);
      b.add(wallM, place(chamferBox(2.4, 1.8, 2.4, 0.05), [vx, top + rise + 0.7, vz], yawDeg));
      const cone = finish(new THREE.ConeGeometry(2.2, 1.3, 4, 1));
      cone.rotateY(Math.PI / 4);
      b.add(roofM, place(cone, [vx, top + rise + 2.25, vz], yawDeg));
    }
  }
}

/**
 * The two reachable roofs (red's Scale house bar, blue's boiler hall). The collision is the roof:
 * two `roofFloor` ramps on the 7 m box, eaves at 7 m, ridge at 9 m, the ridge along z; MapView
 * draws those ramps with the decking surface from `pieceSurface`, so nothing is laid over the
 * slopes and nothing overhangs them. Here: the gable ends in the wall finish on the ramps' end
 * faces, a fascia under each eave and the plinth (the engine's roof trims are claimed off: they
 * would sit on the box top inside the slopes), a painted line along every eave and gable run that
 * drops (as the decks' drop edges), and the stacks through the ridges: red's brick chimney with
 * its cap and smoke, blue's iron flue casings with a stack each and steam.
 */
function reachableRoofs(x: LargeCtx): void {
  const { c, a } = x;
  const wallRed = worldMaterial(LOOKS.wood, COL.red);
  const wallBlue = worldMaterial(LOOKS.tin, COL.blue);
  const brick = worldMaterial(LOOKS.block, '#8a4a36');
  const dark = x.mat(timberDark);
  const steelM = x.mat(steel);
  const ironM = x.mat(iron);
  // the spec's edges.line paint (the same cached material: no new draw call)
  const line = paintDecalMaterial(COL.cream, 0.6);
  const W = 0.16;
  /** Height of the highest solid at (qx, qz) other than the house and its slopes, or -Infinity. */
  const outside = (house: MapPrimitive, qx: number, qz: number): number => {
    let y = -Infinity;
    for (const s of a.solids) if (s.prim !== house && !s.prim.roofFloor && s.prim.solid !== false && insidePiece(s, qx, qz)) y = Math.max(y, s.top);
    return y;
  };
  for (const p of a.map.primitives) {
    if (!isRoofHouse(p)) continue;
    const red = x.cls(p).team === 'red';
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const [px, , pz] = p.pos;
    const eave = p.pos[1] + h / 2;
    const bottom = eave - h;
    const hs = sx / 2;
    const ridge = Math.max(...a.map.primitives.filter((q) => q.roofFloor && Math.abs(q.pos[2] - pz) < 0.6 && Math.abs(q.pos[0] - px) < hs).map((q) => q.pos[1] + q.size[1] / 2));
    const rise = ridge - eave;
    const slope = rise / hs;
    const surf = (lx: number): number => ridge - Math.abs(lx) * slope;
    // gable ends: the wall finish laid on the slopes' end faces (0.03 m proud), a barge board on the rake
    for (const e of [-1, 1]) {
      const zEnd = pz + e * (sz / 2 + 0.03);
      b.add(red ? wallRed : wallBlue, place(plate([[-hs, 0], [hs, 0], [0, rise]], 0.06), [px, eave, zEnd]));
      for (const s of [-1, 1]) {
        const len = Math.hypot(hs, rise);
        b.add(red ? dark : steelM, place(chamferBox(len, 0.22, 0.08, 0.02), [px + (s * hs) / 2, eave + rise / 2 - 0.13, pz + e * (sz / 2 + 0.1)], 0, new THREE.Euler(0, 0, -s * Math.atan(slope))));
      }
    }
    // a fascia under each eave (its top at the eave line, nothing above it) and the plinth
    for (const s of [-1, 1]) b.add(red ? dark : steelM, place(chamferBox(0.1, 0.42, sz, 0.02), [px + s * (hs + 0.05), eave - 0.21, pz]));
    b.add(x.mat(red ? stone : concrete), place(chamferBox(sx + 0.12, 0.9, sz + 0.12, 0.05), [px, bottom + 0.45, pz]));
    // drop lines 0.45 m inside every eave and gable run with a drop of 1 m or more outside it
    const IN = 0.45;
    for (const s of [-1, 1]) {
      const lx = s * (hs - IN);
      const n = Math.round(sz);
      for (let i = 0; i < n; i++) {
        const z0 = pz - sz / 2 + (i * sz) / n;
        const zc = z0 + sz / n / 2;
        if (outside(p, px + s * (hs + 0.3), zc) > eave - 1) continue;
        c.decals.add(line, place(decalQuad(W, sz / n + 0.01, SOLID), [px + lx, surf(lx) + 0.03, zc], 0, new THREE.Euler(0, 0, -s * Math.atan(slope))));
      }
    }
    for (const e of [-1, 1]) {
      const zl = pz + e * (sz / 2 - IN);
      const n = Math.round(sx);
      for (let i = 0; i < n; i++) {
        const l0 = -hs + (i * sx) / n;
        const l1 = l0 + sx / n;
        const lc = (l0 + l1) / 2;
        if (outside(p, px + lc, pz + e * (sz / 2 + 0.3)) > surf(lc) - 1) continue;
        const dy = surf(l1) - surf(l0);
        c.decals.add(line, place(decalQuad(Math.hypot(l1 - l0, dy) + 0.01, W, SOLID), [px + lc, (surf(l0) + surf(l1)) / 2 + 0.03, zl], 0, new THREE.Euler(0, 0, Math.atan2(dy, l1 - l0))));
      }
    }
  }
  // the stacks through the ridges (3 m cover): caps above 12 m, nothing near the slope
  for (const p of a.map.primitives) {
    if (!isRoofStack(p)) continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const [px, , pz] = p.pos;
    const top = p.pos[1] + h / 2;
    if (p.material === 'stackRed') {
      b.add(brick, place(chamferBox(sx + 0.35, 0.5, sz + 0.35, 0.05), [px, top - 0.6, pz]));
      b.add(ironM, place(chamferBox(sx + 0.3, 0.3, sz + 0.3, 0.04), [px, top + 0.15, pz]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(px, top + 0.4, pz), vel: new THREE.Vector3(0.8, 1.6, 0.2), spread: 0.4, rate: 0.6 * c.density + 0.2, life: 6, size: [1, 4] });
    } else {
      // a riveted casing: bands, then an iron stack on top
      // (the top band's top 2 cm under the roof's: flush with it, the two flickered)
      for (const y of [top - 2.2, top - 0.17]) b.add(steelM, place(chamferBox(sx + 0.16, 0.3, sz + 0.16, 0.03), [px, y, pz]));
      const r = Math.min(sx, sz) * 0.3;
      b.add(ironM, place(chamferCylinder(r, 3, 0.05, 14), [px, top + 1.5, pz]));
      b.add(ironM, place(cylinder(r * 1.3, r * 1.3, 0.3, 14), [px, top + 3, pz]));
      x.fx.steam.emitters.push({ pos: new THREE.Vector3(px, top + 3.3, pz), vel: new THREE.Vector3(0.5, 2.2, 0.1), spread: 0.4, rate: 0.8, life: 3.5, size: [1, 4] });
    }
  }
}

// ------------------------------------------------------------------ the coal tipple and the headframe

/** The Coal tipple: two coal hoppers hung under the deck edge over the rail street, chutes down toward the track (all above 3.9 m; the pad's arc at x -37 stays clear). */
function tipple(x: LargeCtx): void {
  const p = x.a.map.primitives.find((q) => at(q, -34, 11) && x.cls(q).role === 'roof');
  if (!p) return;
  const b = x.batch(p);
  const dark = x.mat(timberDark);
  const hopper = worldMaterial(LOOKS.tin, '#5e3d2e');
  const z0 = p.pos[2] - p.size[2] / 2;
  for (const hx of [-26.5, -42.2]) {
    b.add(hopper, place(chamferBox(2.6, 1.5, 1.5, 0.05), [hx, 5.85, z0 - 0.76]));
    b.add(hopper, place(chamferBox(1.6, 0.5, 1.0, 0.04), [hx, 4.85, z0 - 0.7]));
    for (const s of [-1, 1]) b.add(dark, place(chamferBox(0.22, 0.22, 1.7, 0.02), [hx + s * 1.1, 5.0, z0 - 0.85]));
    const ang = Math.atan2(0.9, 2.2);
    b.add(hopper, place(chamferBox(1.0, 0.3, 2.5, 0.03), [hx, 4.45, z0 - 2.25], 0, new THREE.Euler(-ang, 0, 0)));
    for (const s of [-1, 1]) b.add(dark, place(chamferBox(0.1, 0.32, 2.5, 0.01), [hx + s * 0.52, 4.58, z0 - 2.25], 0, new THREE.Euler(-ang, 0, 0)));
  }
}

/** A mine headframe on Cinder bluff over the west town: a timber tower, its back legs, a sheave wheel and the cable down to a hoist house. */
function headframe(x: LargeCtx): void {
  const p = x.a.map.primitives.find((q) => q.material === 'rock' && at(q, -50, 65));
  if (!p) return;
  const b = x.c.near;
  const dark = x.mat(timberDark);
  const ironM = x.mat(iron);
  const y0 = p.pos[1] + p.size[1] / 2;
  const [cx, cz] = [-52, 63];
  const H = 14;
  const leg = (bx: number, bz: number, tx: number, tz: number, y1: number, r = 0.24): void => b.add(dark, pipe([bx, y0 - 0.3, bz], [tx, y1, tz], r, 4));
  const B0 = 2.0;
  const T0 = 0.9;
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) leg(cx + sx * B0, cz + sz * B0, cx + sx * T0, cz + sz * T0, y0 + H);
  // girts and X braces up the tower
  for (let i = 1; i <= 4; i++) {
    const t = i / 4.5;
    const y = y0 + H * t;
    const w = B0 + (T0 - B0) * t;
    for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) b.add(dark, pipe([cx + ax * w, y, cz + az * w], [cx + bx * w, y, cz + bz * w], 0.12, 4));
  }
  for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, 1, -1, 1]] as const) {
    b.add(ironM, pipe([cx + ax * B0, y0, cz + az * B0], [cx + bx * T0, y0 + H, cz + bz * T0], 0.06, 4));
    b.add(ironM, pipe([cx + bx * B0, y0, cz + bz * B0], [cx + ax * T0, y0 + H, cz + az * T0], 0.06, 4));
  }
  // the back legs, leaning north toward the hoist house
  for (const s of [-1, 1]) leg(cx + s * 1.4, cz + 9, cx + s * T0, cz + 0.6, y0 + H - 0.6, 0.22);
  // the head: a platform, the sheave wheel, a little roof
  b.add(dark, place(chamferBox(2.8, 0.25, 2.8, 0.03), [cx, y0 + H + 0.1, cz]));
  const wheel = cylinder(1.6, 1.6, 0.22, 18);
  b.add(ironM, place(wheel, [cx, y0 + H + 1.6, cz], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
  b.add(dark, place(cylinder(1.25, 1.25, 0.26, 18), [cx, y0 + H + 1.6, cz], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
  b.add(ironM, place(chamferBox(0.5, 0.5, 0.6, 0.03), [cx, y0 + H + 1.6, cz]));
  // the cable over the wheel, down to the hoist house
  b.add(ironM, pipe([cx, y0 + H + 3.15, cz + 0.2], [cx, y0 + 2.6, cz + 11], 0.05, 4));
  b.add(worldMaterial(LOOKS.tin, '#7c3427'), place(chamferBox(5, 0.25, 4.6, 0.04), [cx, y0 + 3.6, cz + 12.5], 0, new THREE.Euler(-0.25, 0, 0)));
  b.add(worldMaterial(LOOKS.wood, COL.red), place(chamferBox(4.4, 3.4, 4, 0.04), [cx, y0 + 1.6, cz + 12.5]));
}

// ------------------------------------------------------------------ the rooms

/**
 * Inside the Freight shed and the Water-tower house: every wall round the room (the canyon rock
 * on the south side too) lined with painted boards (red's barn red, blue's slate) over a dark
 * dado, studs, a rail and a top plate; dados round the walls inside; a pale plank ceiling under
 * the slab (the lift holes stay open); high windows glowing with the lamps' light; and one thing
 * each room is known by: the shed's travelling crane, the house's water main and its valve.
 * All within 0.3 m of the walls; the crane's hook hangs no lower than 3.75 m.
 */
function rooms(x: LargeCtx): void {
  const { a } = x;
  const cut = x.cut;
  const dark = x.mat(timberDark);
  const ironM = x.mat(iron);
  const steelM = x.mat(steel);
  const glow = glowMaterial(KIT.lamp, LAMP);
  const ceil = worldMaterial(LOOKS.wood, '#d6b88c');
  const insideAt = (px: number, pz: number, y: number): MapPrimitive | null => a.solids.find((s) => s.bottom < y && s.top > y && insidePiece(s, px, pz))?.prim ?? null;
  for (const r of a.map.interiors ?? []) {
    if ((r.floors ?? 0) < 1) continue;
    const base = r.base ?? 0;
    const top = r.top;
    const red = (r.min[0] + r.max[0]) / 2 < 0;
    const boardM = worldMaterial(LOOKS.wood, red ? '#a65440' : '#7f909e');
    const dadoM = worldMaterial(LOOKS.wood, red ? '#5c3b2b' : '#3f4d59');
    const H = top - base;
    // ---- wall linings
    const sides: { n: V2; edge: number; from: number; to: number; x: boolean }[] = [
      { n: [1, 0], edge: r.min[0], from: r.min[1], to: r.max[1], x: true },
      { n: [-1, 0], edge: r.max[0], from: r.min[1], to: r.max[1], x: true },
      { n: [0, 1], edge: r.min[1], from: r.min[0], to: r.max[0], x: false },
      { n: [0, -1], edge: r.max[1], from: r.min[0], to: r.max[0], x: false },
    ];
    for (const sd of sides) {
      const P = (d: number, v: number): V2 => (sd.x ? [sd.edge + sd.n[0] * d, v] : [v, sd.edge + sd.n[1] * d]);
      const samples: { v: number; d: number; rock: boolean }[] = [];
      for (let v = sd.from + 0.75; v <= sd.to - 0.75; v += 0.5) {
        let d = -0.6;
        let hit: MapPrimitive | null = null;
        for (; d < 1.6; d += 0.05) {
          const [qx, qz] = P(d, v);
          hit = insideAt(qx, qz, base + 1.5);
          if (hit) break;
        }
        if (!hit) continue;
        let e = d;
        for (; e < 3; e += 0.05) {
          const [qx, qz] = P(e, v);
          if (!insideAt(qx, qz, base + 1.5)) break;
        }
        const [wx, wz] = P(e - 0.08, v);
        if (!insideAt(wx, wz, top - 0.5)) continue;
        const role = x.cls(hit).role;
        samples.push({ v, d: e, rock: role === 'perimeter' || role === 'outOfBounds' });
      }
      // runs of one face line
      for (let i = 0; i < samples.length; ) {
        let j = i + 1;
        while (j < samples.length && Math.abs(samples[j]!.d - samples[i]!.d) < 0.06 && samples[j]!.v - samples[j - 1]!.v < 0.6) j++;
        const v0 = samples[i]!.v - 0.25;
        const v1 = samples[j - 1]!.v + 0.25;
        const d = samples[i]!.d;
        const rock = samples[i]!.rock;
        i = j;
        const len = v1 - v0;
        if (len < 0.9) continue;
        const vm = (v0 + v1) / 2;
        const yaw = yawToward(sd.n);
        const put = (m: THREE.Material, w: number, hh: number, t: number, v: number, y: number, out: number): void => {
          const [qx, qz] = P(d + out, v);
          cut.add(m, place(chamferBox(w, hh, t, Math.min(0.02, t * 0.3)), [qx, y, qz], yaw));
        };
        // (each layer a little shorter and its back off the others': flush ends and backs flicker)
        put(boardM, len, H - 0.08, 0.05, vm, base + H / 2, 0.03);
        put(dadoM, len - 0.05, 1.2, 0.07, vm, base + 0.6, 0.06);
        put(dark, len - 0.1, 0.1, 0.14, vm, base + 1.25, 0.09);
        put(dark, len - 0.15, 0.26, 0.16, vm, top - 0.4, 0.1);
        for (let v = v0 + 1.5; v < v1 - 0.4; v += 3) put(dark, 0.24, H - 0.3, 0.1, v, base + (H - 0.3) / 2, 0.09);
        // high windows (not on the rock): lamp-lit panes in dark frames
        if (!rock && len >= 3.5) {
          const nw = Math.floor(len / 4.5);
          for (let k = 0; k < nw; k++) {
            const v = v0 + ((k + 0.5) / nw) * len;
            put(dark, 1.9, 1.25, 0.06, v, top - 1.7, 0.1);
            put(glow, 1.55, 0.95, 0.04, v, top - 1.7, 0.14);
            put(dark, 0.08, 0.95, 0.06, v, top - 1.7, 0.17);
          }
        }
      }
    }
    // ---- dados round the walls standing inside the room
    for (const p of a.map.primitives) {
      if (p.kind !== 'box' || p.rotY) continue;
      const bottom = p.pos[1] - p.size[1] / 2;
      const ptop = p.pos[1] + p.size[1] / 2;
      if (Math.abs(bottom - base) > 0.1 || ptop < base + 2.5 || ptop > top + 0.2) continue;
      if (p.pos[0] < r.min[0] + 1.2 || p.pos[0] > r.max[0] - 1.2 || p.pos[2] < r.min[1] + 1.2 || p.pos[2] > r.max[1] - 1.2) continue;
      const pb = x.batch(p);
      pb.add(boardM, place(chamferBox(p.size[0] + 0.06, ptop - bottom - 0.06, p.size[2] + 0.06, 0.02), [p.pos[0], (bottom + ptop) / 2, p.pos[2]]));
      // posts at the corners and every 2.5 m, a top beam: a timber partition, not a concrete block
      pb.add(dark, place(chamferBox(p.size[0] + 0.2, 0.3, p.size[2] + 0.2, 0.03), [p.pos[0], ptop - 0.4, p.pos[2]]));
      for (const f of boxFaces(p)) {
        const yawF = yawToward(f.n);
        const k = Math.max(1, Math.round(f.len / 2.5));
        for (let i = 0; i <= k; i++) {
          const u = -f.len / 2 + (i / k) * f.len;
          const [qx, qz] = [f.c[0] - f.n[1] * u + f.n[0] * 0.07, f.c[1] + f.n[0] * u + f.n[1] * 0.07];
          pb.add(dark, place(chamferBox(0.22, ptop - bottom - 0.3, 0.1, 0.02), [qx, bottom + (ptop - bottom - 0.3) / 2, qz], yawF));
        }
      }
      // (8 cm proud: the wall strap round the foot stands 6 cm out)
      pb.add(dadoM, place(chamferBox(p.size[0] + 0.16, 1.2, p.size[2] + 0.16, 0.02), [p.pos[0], base + 0.6, p.pos[2]]));
      pb.add(dark, place(chamferBox(p.size[0] + 0.18, 0.1, p.size[2] + 0.18, 0.02), [p.pos[0], base + 1.25, p.pos[2]]));
    }
    // ---- the ceiling: pale planks under the slab, in rows, where the slab is overhead
    for (let z = r.min[1] + 0.5; z < r.max[1]; z += 1) {
      let x0: number | null = null;
      const flush = (x1: number): void => {
        if (x0 !== null && x1 - x0 > 0.5) cut.add(ceil, place(chamferBox(x1 - x0, 0.05, 1.0, 0), [(x0 + x1) / 2, top - 0.03, z]));
        x0 = null;
      };
      for (let px = r.min[0] + 0.5; px < r.max[0]; px += 1) {
        const over = a.solids.some((s) => Math.abs(s.bottom - top) < 0.3 && insidePiece(s, px, z, -0.5)) && !insideAt(px, z, top - 0.5);
        if (over && x0 === null) x0 = px - 0.5;
        if (!over) flush(px - 0.5);
      }
      flush(r.max[0] - 0.5 + 0.5);
    }
    // ---- what the room is known by
    if (red) {
      // a travelling crane along the shed: the runway beam, the crab, the chain and the hook block
      const z = r.min[1] + 5;
      cut.add(dark, place(chamferBox(r.max[0] - r.min[0] - 4, 0.5, 0.36, 0.03), [(r.min[0] + r.max[0]) / 2, top - 0.75, z]));
      for (const s of [-1, 1]) cut.add(ironM, place(chamferBox(r.max[0] - r.min[0] - 4, 0.08, 0.6, 0.01), [(r.min[0] + r.max[0]) / 2, top - 0.75 + s * 0.26, z]));
      const hx = r.max[0] - 11;
      cut.add(ironM, place(chamferBox(1.3, 0.5, 1.1, 0.04), [hx, top - 1.25, z]));
      cut.add(ironM, place(cylinder(0.05, 0.05, 0.8, 5), [hx, top - 1.9, z]));
      cut.add(c3(x, '#b0402c'), place(chamferBox(0.6, 0.5, 0.42, 0.05), [hx, base + 4.0, z]));
    } else {
      // the water main under the ceiling along the house, its drop down the rock wall and the valve
      const z = r.min[1] + 2.5;
      const y = top - 0.7;
      cut.add(steelM, pipe([r.min[0] + 1.5, y, z], [r.max[0] - 1.5, y, z], 0.32, 12));
      for (let px = r.min[0] + 4; px < r.max[0] - 2; px += 6) cut.add(dark, place(chamferBox(0.2, 0.7, 0.9, 0.02), [px, top - 0.35, z]));
      const vx = r.min[0] + 12;
      const zw = r.min[1] + 0.05;
      cut.add(steelM, pipe([vx, y, z], [vx, y, zw + 0.12], 0.14, 8));
      cut.add(steelM, pipe([vx, y + 0.1, zw + 0.12], [vx, base + 2.6, zw + 0.12], 0.12, 8));
      cut.add(c3(x, '#b0402c'), place(cylinder(0.75, 0.75, 0.09, 16, true), [vx, base + 2.2, zw + 0.2], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
      for (const t of [0, Math.PI / 2]) cut.add(c3(x, '#b0402c'), place(chamferBox(1.45, 0.08, 0.06, 0), [vx, base + 2.2, zw + 0.2], 0, new THREE.Euler(0, 0, t)));
    }
  }
}

/** A paint finish in the theme's one gloss (merges with the rest of the paint). */
const c3 = (x: LargeCtx, color: string): THREE.Material => x.c.mat(color, 0.55);

// ------------------------------------------------------------------ name boards

/**
 * The name boards (BOARDS) and the water tower's lettering, every sign drawn into ONE atlas
 * texture: one material, one draw call for all of them (they were one each). As the engine's
 * boards: on the solid behind, never on a room's walls.
 */
function boards(x: LargeCtx): void {
  const { a } = x;
  const frame = x.mat(timberDark);
  const list: { sign: SignSpec; b: Batch; pos: [number, number, number]; yaw: number; out: V2; w: number; h: number }[] = [];
  for (const s of BOARDS) {
    const [bx, bz] = s.at;
    const behind = a.solids.find((q) => q.prim.kind === 'box' && insidePiece(q, bx - s.face[0] * 0.5, bz - s.face[1] * 0.5) && q.top >= s.y + 1);
    if (!behind || x.interior(behind.prim)) continue;
    list.push({ sign: s.sign, b: x.batch(behind.prim), pos: [bx, s.y, bz], yaw: yawToward(s.face), out: s.face, w: 4, h: 2 });
  }
  const tank = a.map.primitives.find(isTank);
  if (tank) {
    const r = tank.size[0] / 2;
    const top = tank.pos[1] + tank.size[1] / 2;
    list.push({ sign: TOWER_SIGN, b: x.batch(tank), pos: [tank.pos[0] + TOWER_FACE[0] * (r + 0.07), top - 4, tank.pos[2] + TOWER_FACE[1] * (r + 0.07)], yaw: yawToward(TOWER_FACE), out: TOWER_FACE, w: 6, h: 3 });
  }
  if (!list.length) return;
  const cols = 2;
  const rows = Math.ceil(list.length / cols);
  const tex = canvasTexture(1024, 256 * rows, (g) => {
    list.forEach((q, i) => g.drawImage(signTexture(q.sign).image as CanvasImageSource, (i % cols) * 512, Math.floor(i / cols) * 256, 512, 256));
  });
  tex.name = 'sign:atlas';
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  const e = 0.004;
  list.forEach((q, i) => {
    const u0 = (i % cols) / cols;
    const row = Math.floor(i / cols);
    const uv: [number, number, number, number] = [u0 + e, 1 - (row + 1) / rows + e, u0 + 1 / cols - e, 1 - row / rows - e];
    const [bx, by, bz] = q.pos;
    // (the frame's face 2 cm proud of a door frame under it, the board 3 cm proud of the frame)
    q.b.add(frame, place(chamferBox(q.w + 0.3, q.h + 0.2, 0.12, 0.03), [bx + q.out[0] * 0.08, by, bz + q.out[1] * 0.08], q.yaw));
    q.b.add(m, place(wallQuad(q.w, q.h, uv), [bx + q.out[0] * 0.17, by, bz + q.out[1] * 0.17], q.yaw));
  });
}

// ------------------------------------------------------------------ the rim

/**
 * The canyon's rim: on top of the 12 m out-of-bounds masses, ragged strips of sandstone running
 * behind every face that looks onto the arena (set back 1-2.5 m from it, never over it: every
 * point is pushed behind every open face nearby), in lengths of their own height (3-10 m), the
 * beds dipping and the tops leaning, terracing back from the arena, some with a caprock; so the
 * rim is uneven and the out-of-bounds rock stops reading as a flat-topped box. In the backdrop's
 * batch (one draw call, no shadows), the sun baked in.
 */
function crowns(x: LargeCtx): void {
  const { c, a } = x;
  const rect = rectOf(x);
  const farMat = worldMaterial(LOOKS.strata, '#ffffff', { scale: 9 });
  const tower = a.map.primitives.find(isTank);
  const dip = (k: number): V2 => {
    const t = c.range(0, Math.PI * 2);
    return [Math.cos(t) * k, Math.sin(t) * k];
  };
  const pieces = a.map.primitives.filter((p) => p.kind === 'box' && p.material === 'wall' && x.cls(p).role === 'outOfBounds' && p.pos[1] + p.size[1] / 2 >= 11);
  // every face of them onto open floor (not against more rock)
  const open: (Face & { top: number })[] = [];
  for (const p of pieces) {
    const top = p.pos[1] + p.size[1] / 2;
    for (const f of outOfBoundsFaces(p, rect).faces) {
      const [mx, mz] = lerp2(f.a, f.b, 0.5);
      if (dist(f.a, f.b) > 2 && !blocked(x, mx + f.n[0] * 1.5, mz + f.n[1] * 1.5, top - 2, top - 0.5)) open.push({ ...f, top });
    }
  }
  const behind = (v: V2, setback: number): V2 => {
    let [vx, vz] = v;
    for (let pass = 0; pass < 2; pass++)
      for (const f of open) {
        const L = dist(f.a, f.b);
        const t = ((vx - f.a[0]) * (f.b[0] - f.a[0]) + (vz - f.a[1]) * (f.b[1] - f.a[1])) / (L * L);
        if (t < -2 / L || t > 1 + 2 / L) continue;
        const d = (vx - f.a[0]) * f.n[0] + (vz - f.a[1]) * f.n[1];
        if (d > -setback && d < 10) {
          vx -= f.n[0] * (d + setback);
          vz -= f.n[1] * (d + setback);
        }
      }
    return [vx, vz];
  };
  for (const f of open) {
    const L = dist(f.a, f.b);
    for (let u = -2; u < L; ) {
      const len = Math.min(c.range(12, 24), L + 2 - u);
      if (len < 5) break;
      const pa: V2 = [f.a[0] + ((f.b[0] - f.a[0]) / L) * u, f.a[1] + ((f.b[1] - f.a[1]) / L) * u];
      const pb: V2 = [pa[0] + ((f.b[0] - f.a[0]) / L) * len, pa[1] + ((f.b[1] - f.a[1]) / L) * len];
      u += len - c.range(1.5, 3);
      const mid = lerp2(pa, pb, 0.5);
      if (tower && Math.hypot(mid[0] - tower.pos[0], mid[1] - tower.pos[2]) < 12) continue;
      const setback = c.range(1, 2.5);
      const foot = strip(c.R, pa, pb, f.n, setback, c.range(6, 11), 2).map((v) => behind(v, setback));
      let area = 0;
      for (let i = 0; i < foot.length; i++) {
        const [ax, az] = foot[i]!;
        const [bx, bz] = foot[(i + 1) % foot.length]!;
        area += ax * bz - bx * az;
      }
      if (Math.abs(area) / 2 < 25) continue;
      const drift: V2 = [-f.n[0] * c.range(0.8, 1.6), -f.n[1] * c.range(0.8, 1.6)];
      rockStack(c.far, farMat, c.R, foot, f.top - 0.4, f.top + c.range(3, 10), { shade: true, dip: dip(c.range(0.02, 0.06)), lean: dip(c.range(0.03, 0.08)), step: 0.08, cap: c.R() < 0.3 ? 0.9 : 0, layers: THICK, batter: 0.02, drift, tints: FAR_TINTS });
    }
  }
}


export default CANYON;
