// Quarry: Frostworks (`frostworks2`), an ice quarry high in the mountains on a clear, cold
// afternoon. The second large-map theme; built on the engine like ironworks.ts.
//
// Readability (the blockout's colour coding, carried by surfaces):
//  - level by floor surface: the rim and the outer bands (0 m) trodden blue-grey snow over dark
//    rock, with darker cleared tracks; the Pit and the Icebore (-7 m) cut blue ice in blocks; the
//    upper floors (+7 m: the Hopper, the Ice shelf, the Conveyor, the Crusher roof) warm rust-brown
//    steel grating. Deck edges have a yellow / black band, pit rims a steel kerb and a line;
//  - slush (slow) is wet grey slush, darker and duller than the ice round it;
//  - team by building: red's walls and baffle red corrugated iron, blue's blue; neutral works
//    weathered corrugated iron (the ore sheds, the machine shed), the Crusher house yellow steel;
//  - the quarry's outline (out-of-bounds masses, corner slabs, the arena wall and the rock masses
//    round the rim) dark slate with snow on its tops and ledges: a mountainside, not buildings;
//  - cover by shape and finish: 3 m screens dark steel plate with a yellow cap, 1.2 m parapets
//    amber / black (an edge, not cover);
//  - ramps gravel haul roads with steel stringers and chevrons; lifts: hazard frames; pads: rings.
// Landmarks: the Conveyor (belt, rollers, side girders), the Crusher house, the Monolith, and the
// headgear over the bore (a red headframe on the south rock, seen from most of the map).
// Second look (2026-11-13): pitched snow roofs on the sheds, the winch house, the ore bin and the
// gate baffles (team colour kept); the machine shed and the west ore shed drawn as exact 1 : 3
// planes (reachable-roof candidates); outcrops, ice faces and snowbanks on the out-of-bounds rock;
// the pit walls cut in benches of ice blocks under dark overburden; Icebore ribs, dado, lamps and
// a boring head; Crusher house beams and crane; arcade beams, lamps, roller doors; a steel pad
// under the hold ring so red, blue and warm white all read.
// Reachable roofs (2026-11-13): the west ore shed (red) and the machine shed (blue) now carry roofs
// robots drive on (walkRoofs): swept rust sheet (the upper floors' colour, where the roofs nobody
// uses are dark sheet under snow), snow banked only at the verges, yellow strips on every drop
// edge (the 2 m edge onto the Hopper and the 7 m eaves are the ways down), tyre lines along the way
// robots drive; each is reached by a jump pad (engine rings); the ventilator, the stepped wall and
// the pipe bridge are dressed here.

import * as THREE from 'three';
import { hasFlatTop, sideFaces } from '../../../../../../shared/maps/solids';
import type { MapPrimitive } from '../../../../../../shared/maps/types';
import { insidePiece } from '../../../analysis';
import { decalMaterial, glowMaterial, paintDecalMaterial } from '../../../materials';
import { chamferBox, cylinder, decalQuad, finish, place, wrapPiece } from '../../../shapes';
import { DECAL, decalUV } from '../../../textures';
import { frostBackdrop } from '../../backdrops';
import { yawToward } from '../../context';
import type { LargeCtx } from '../engine';
import { boxFaces, boxPoint, inFootprint, outOfBoundsFaces, pitWalls, type PieceClass } from '../plan';
import { look, type Board, type Finish, type LargeThemeSpec, type Surface } from '../spec';

// ------------------------------------------------------------------ palette

/** Floor colours by level. */
const LEVEL = { sunk: '#7fb3d8', street: '#a7b5c4', upper: '#8c6a45' } as const;
const COL = {
  slate: '#4b535d',
  slateDark: '#3a4049',
  monolith: '#23262b',
  ice: '#9ccfe9',
  iceDeep: '#6aa3cb',
  saw: '#3d76a0',
  snow: '#eef3f8',
  rubble: '#7d8790',
  red: '#a33a2c',
  blue: '#2c5aa3',
  shed: '#a08a70',
  crusher: '#d39a2c',
  machine: '#7d8790',
  steel: '#3e454d',
  timber: '#7a5a3c',
  gravel: '#7a7066',
  screen: '#4c5763',
  parapet: '#d2a23a',
  hazard: '#f0b437',
  dock: '#5d6670',
} as const;

const LOOKS = {
  snow: look('snow', 6, 0.9, 0.06, '#c9d4de'),
  ice: look('ice', 6, 0.22, 0.1, '#cfe6f5'),
  rock: look('rock', 7, 0.95, 0.16, '#6a6f78'),
  rubble: look('rock', 3, 0.95, 0.2, '#8a8f96'),
  grate: look('grate', 2.5, 0.6, 0.06),
  wood: look('wood', 2.4, 0.86, 0.05, '#5a4a3c'),
  iron: look('container', 3, 0.6, 0.06),
  panel: look('panel', 3, 0.55, 0.08),
  plate: look('plate', 4, 0.7, 0.06, '#6c7886'),
  stripe: look('stripe', 1.6, 0.6, 0.04),
  gravel: look('dirt', 4, 0.95, 0.06, '#7a6a5a'),
};

const KIT = { metal: '#c4573a', dark: '#2e3238', trim: '#ffcc3a', accent: '#e8462e', pipe: '#d24b30', pipe2: '#8d969e', lamp: '#ffc77a', wallCap: '#eef6ff', ground: '#c4d3e2' };

const S = (lk: (typeof LOOKS)[keyof typeof LOOKS], color: string, plates?: [number, number]): Surface => ({ look: lk, color, ...(plates ? { plates } : {}) });
const snowF: Finish = { look: LOOKS.snow, color: COL.snow };
const iceF: Finish = { look: LOOKS.ice, color: COL.ice };
const steel: Finish = { look: LOOKS.panel, color: COL.steel };
const stripe: Finish = { look: LOOKS.stripe, color: COL.hazard };
const strap: Finish = { paint: KIT.dark, rough: 0.5 };
const yellowPaint: Finish = { paint: COL.crusher, rough: 0.5 };
const deckSkin: Finish = { look: LOOKS.grate, color: LEVEL.upper };
const hazard = (opacity: number): { color: string; opacity: number } => ({ color: COL.hazard, opacity });

const SURF = {
  street: S(LOOKS.snow, LEVEL.street),
  slate: S(LOOKS.rock, COL.slate),
  monolith: S(LOOKS.rock, COL.monolith),
  ice: S(LOOKS.ice, COL.ice),
  rubble: S(LOOKS.rubble, COL.rubble),
  shed: S(LOOKS.iron, COL.shed),
  crusher: S(LOOKS.panel, COL.crusher),
  machine: S(LOOKS.panel, COL.machine),
  winch: S(LOOKS.iron, '#5d6b5f'),
  hoist: S(LOOKS.panel, '#b5603a'),
  timber: S(LOOKS.wood, COL.timber),
  red: S(LOOKS.iron, COL.red),
  blue: S(LOOKS.iron, COL.blue),
  /** Roof sheets robots drive on: swept clear, in the upper floors' rust (roofs nobody uses are dark sheet under snow). */
  walk: S(LOOKS.panel, LEVEL.upper),
};

// ------------------------------------------------------------------ the map's named pieces

const at = (p: MapPrimitive, x: number, z: number, r = 1): boolean => Math.abs(p.pos[0] - x) < r && Math.abs(p.pos[2] - z) < r;
const isMonolith = (p: MapPrimitive): boolean => p.material === 'rock' && at(p, 13, -8);
const isWinch = (p: MapPrimitive): boolean => p.material === 'rock' && at(p, -28, 68);
const isSpoil = (p: MapPrimitive): boolean => p.material === 'rock' && at(p, -36, -52);
const isOreBin = (p: MapPrimitive): boolean => p.material === 'rock' && at(p, -65, 17);
const isHoist = (p: MapPrimitive): boolean => p.kind === 'cylinder' && at(p, -50, 0);
const isPump = (p: MapPrimitive): boolean => p.kind === 'cylinder' && at(p, 53, 52);
const isHopper = (p: MapPrimitive): boolean => p.material === 'deck' && at(p, -1, -39);
const isShelf = (p: MapPrimitive): boolean => p.material === 'deck' && at(p, 31.5, 39);
/** Rock masses of the quarry face (not the named machines and heaps). */
const isRockFace = (p: MapPrimitive): boolean => p.material === 'rock' && !isMonolith(p) && !isWinch(p) && !isSpoil(p) && !isOreBin(p) && !isHoist(p) && !isPump(p);

function pieceSurface(p: MapPrimitive, cls: PieceClass): Surface | undefined {
  if (cls.role === 'decal') return undefined;
  if (cls.team && (cls.role === 'block' || cls.role === 'wall' || cls.role === 'mass')) return cls.team === 'red' ? SURF.red : SURF.blue;
  if (isMonolith(p)) return SURF.monolith;
  if (isWinch(p)) return SURF.winch;
  if (isSpoil(p)) return SURF.rubble;
  if (isOreBin(p)) return SURF.timber;
  if (isHoist(p)) return SURF.hoist;
  if (isPump(p)) return SURF.machine;
  if (isHopper(p)) return SURF.timber;
  if (isShelf(p)) return SURF.ice;
  switch (p.material) {
    case 'rock':
      return SURF.slate;
    case 'ice':
      return SURF.ice;
    case 'shed':
    case 'roofWall':
      return SURF.shed;
    case 'roofWalk':
      return SURF.walk;
    case 'vent':
    case 'gantry':
      return SURF.machine;
    case 'wallMid':
      return SURF.crusher;
    case 'core':
      return SURF.crusher;
    case 'pier':
    case 'pillar':
      return SURF.machine;
    case 'dockSlab':
      return SURF.street;
    default:
      return undefined;
  }
}

// ------------------------------------------------------------------ the spec

export const QUARRY: LargeThemeSpec = {
  id: 'quarry',
  // A clear cold afternoon: deep blue zenith going to pale gold at the horizon, a low sun from
  // the south (long blue shadows; both bases lit alike), blue sky fill. Exposure held down so the
  // snow does not burn out and the robots keep their colour on it.
  look: {
    sky: { zenith: '#2560b4', horizon: '#f1dcb0', ground: '#7d90a8', cloud: '#f6f8ff', cloudShade: '#a9b9d6', cover: 0.18, sunGlow: '#ffd598', stars: false, planet: null },
    fog: '#c3d3e4',
    fogNear: 1.6,
    fogFar: 5.5,
    sun: '#ffe2b6',
    sunIntensity: 2.9,
    hemiSky: '#93b8e6',
    hemiGround: '#8595ab',
    hemiIntensity: 1.25,
    accent: '#ffb347',
    hazardLiquid: 'slush',
    exposure: 0.9,
    saturation: 1.12,
    sunDir: [0.35, 0.85, -0.9],
  },
  kit: KIT,
  objects: 'frostworks',
  surfaces: {
    floor: { sunk: S(LOOKS.ice, LEVEL.sunk, [6, 3]), street: SURF.street },
    deck: { sunk: S(LOOKS.ice, LEVEL.sunk), street: SURF.street, upper: S(LOOKS.grate, LEVEL.upper) },
    ramp: S(LOOKS.gravel, COL.gravel),
    mass: { red: SURF.red, blue: SURF.blue, neutral: SURF.shed },
    outOfBounds: SURF.slate,
    perimeter: SURF.slate,
    screen: S(LOOKS.panel, COL.screen),
    cover: S(LOOKS.panel, COL.screen),
    parapet: S(LOOKS.stripe, COL.parapet),
    cylinder: SURF.machine,
    plinth: SURF.slate,
    block: SURF.machine,
    spawnDock: S(LOOKS.plate, COL.dock, [3, 3]),
  },
  pieceSurface,
  trims: {
    mass: {
      // snow lying on every roof; a concrete foot; ribs on the corrugated iron
      cornice: { red: snowF, blue: snowF, neutral: snowF },
      plinth: { red: steel, blue: steel, neutral: steel },
      underBeams: steel,
      pilasters: { red: { finish: strap, step: 4, width: 0.25 }, blue: { finish: strap, step: 4, width: 0.25 }, neutral: { finish: steel, step: 4, width: 0.3 } },
    },
    wall: { cap: { red: snowF, blue: snowF, neutral: snowF }, strap },
    roof: { neutral: { skin: deckSkin, band: steel, plinth: steel } },
    deckBeams: steel,
    blockCourses: steel,
    screenCap: yellowPaint,
  },
  edges: { band: stripe, rimKerb: steel, line: hazard(0.8) },
  ramps: { stringers: steel, treads: strap, chevrons: hazard(0.75) },
  bases: true,
  farGround: { style: 'snow' },
  markings: { liftFrame: hazard(0.9), padRing: { ring: KIT.lamp, hatch: hazard(0.6) } },
  lamps: { strip: KIT.lamp, intensity: 1.0, pool: { color: KIT.lamp, opacity: 0.2 } },
  floor: { detail: 'frost', wear: { grime: 0.18 } },
  particles: { smoke: '#e8eef6', motes: { count: 700, top: 18, drift: { color: '#ffffff', size: 0.12, fall: 1.1, sway: 0.8, opacity: 0.8 } } },
  backdrop: (x) => frostBackdrop(x.c),
  claims: (p, cls) => isClaimed(p, cls),
  landmark: (x) => {
    rockFaces(x);
    outline(x);
    icePieces(x);
    quarryWalls(x);
    snowfields(x);
    tors(x);
    roofs(x);
    walkRoofs(x);
    iceboreRibs(x);
    crusherInside(x);
    arcadeDress(x);
    holdPad(x);
    headgear(x);
    stack(x, x.c.near, 24, 63, 10, 21, 0.8);
    slush(x);
    iceboreCeiling(x);
    conveyor(x);
    crusherHouse(x);
    machines(x);
    teamLamps(x);
    tracks(x);
  },
};

/** Pieces the landmark dresses itself (no engine trims). */
function isClaimed(p: MapPrimitive, cls: PieceClass): boolean {
  if (isRockFace(p) || isMonolith(p) || isSpoil(p) || isHoist(p) || isPump(p)) return true;
  if (p.material === 'ice' || p.material === 'pier' || p.material === 'core') return true;
  // the roofs robots drive on: their planes (no ramp stringers, treads or chevrons), the shed
  // boxes under them, the stepped wall, the ventilator and the pipe bridge are dressed by walkRoofs
  if (p.roofFloor || isWalkShed(p) || p.material === 'roofWall' || p.material === 'vent' || p.material === 'gantry') return true;
  return cls.role === 'cylinder' && p.material === 'rock';
}

/** The two sheds whose roofs robots drive on (the ore shed, the machine shed): the planes stand on their boxes. */
const isWalkShed = (p: MapPrimitive): boolean => p.material === 'shed' && p.kind === 'box' && !p.rotY && (at(p, 16, -48) || at(p, 50, -11));

// ------------------------------------------------------------------ helpers

const top = (p: MapPrimitive): number => p.pos[1] + p.size[1] / 2;
/** The solid centre of the decal atlas's filled circle (a flat fill). */
const SOLID = ((): [number, number, number, number] => {
  const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01];
})();
const bottom = (p: MapPrimitive): number => p.pos[1] - p.size[1] / 2;

/** An irregular boulder (a squashed icosahedron), its foot at y = 0. */
function boulder(w: number, h: number, d: number, detail = 0): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  g.scale(w, h, d);
  g.translate(0, h * 0.35, 0);
  return finish(g);
}

/**
 * Snow ledges on a rock face (segment a → b, `n` out of the rock): a rock lip with snow lying on
 * it, at one or two heights, over part of the face. `y0`..`y1`: the face's foot and top.
 */
function ledges(x: LargeCtx, out: { add(m: THREE.Material, g: THREE.BufferGeometry): void }, a: [number, number], b: [number, number], n: [number, number], y0: number, y1: number): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 5) return;
  const c = x.c;
  const rock = x.mat({ look: LOOKS.rock, color: COL.slateDark });
  const snow = x.mat(snowF);
  const yaw = yawToward(n);
  const k = Math.max(1, Math.min(3, Math.round(len / 14)));
  for (let i = 0; i < k; i++) {
    const L = Math.min(len - 1, c.range(0.35, 0.7) * (len / k) + 3);
    const t = (i + 0.5) / k + c.range(-0.1, 0.1) / k;
    const mx = a[0] + (b[0] - a[0]) * t;
    const mz = a[1] + (b[1] - a[1]) * t;
    const y = y0 + (y1 - y0) * c.range(0.42, 0.78);
    const dep = c.range(0.4, 0.65);
    out.add(rock, place(chamferBox(L, 0.42, dep, 0.12), [mx + n[0] * dep * 0.5, y - 0.21, mz + n[1] * dep * 0.5], yaw));
    out.add(snow, place(chamferBox(L - 0.2, 0.22, dep + 0.08, 0.1), [mx + n[0] * dep * 0.5, y + 0.1, mz + n[1] * dep * 0.5], yaw));
  }
}

/** Crags on a rock top (out of reach): a few boulders, snow on them. */
function crags(x: LargeCtx, out: { add(m: THREE.Material, g: THREE.BufferGeometry): void }, pts: [number, number][], y: number, size: number): void {
  const c = x.c;
  const rock = x.mat({ look: LOOKS.rock, color: COL.slate });
  const snow = x.mat(snowF);
  for (const [px, pz] of pts) {
    // long, low, tilted slabs of rock (not round lumps), half buried, a thin snow crust on top
    const w = size * c.range(0.9, 1.7);
    const h = size * c.range(0.35, 0.6);
    const d = size * c.range(0.5, 0.8);
    const yaw = c.range(0, 360);
    const tilt = new THREE.Euler(c.range(-0.25, 0.25), 0, c.range(-0.2, 0.2));
    out.add(rock, place(boulder(w, h, d), [px, y - h * 0.3, pz], yaw, tilt));
    out.add(snow, place(boulder(w * 0.8, h * 0.28, d * 0.75), [px, y + h * 0.28, pz], yaw, tilt));
  }
}

// ------------------------------------------------------------------ rock and the outline

/** The rock masses round the rim road: a snow lid, snow ledges on their faces, crags on top. */
function rockFaces(x: LargeCtx): void {
  const snow = x.mat(snowF);
  for (const p of x.a.map.primitives) {
    if (!(isRockFace(p) || isMonolith(p)) || !hasFlatTop(p)) continue;
    const b = x.batch(p);
    const yaw = p.rotY ?? 0;
    const faces = p.kind === 'box' ? boxFaces(p) : sideFaces(p);
    b.add(snow, place(wrapPiece(p, 0.3, 0.45, 0.18), [p.pos[0], top(p) + 0.05, p.pos[2]], yaw));
    for (const f of faces) {
      const tx = -f.n[1];
      const tz = f.n[0];
      const a: [number, number] = [f.c[0] - tx * f.len * 0.5, f.c[1] - tz * f.len * 0.5];
      const e: [number, number] = [f.c[0] + tx * f.len * 0.5, f.c[1] + tz * f.len * 0.5];
      ledges(x, b, a, e, f.n, Math.max(0, bottom(p)), top(p));
    }
    if (!isMonolith(p)) {
      // crags along the top edges (they break the straight roof line of a box) and one inside
      const pts: [number, number][] = [[p.pos[0], p.pos[2]]];
      for (const f of faces) {
        const k = Math.max(1, Math.round(f.len / 5));
        for (let i = 0; i < k; i++) {
          const u = -f.len / 2 + ((i + x.c.range(0.3, 0.7)) / k) * f.len;
          const inset = x.c.range(0.9, 1.6);
          pts.push([f.c[0] - f.n[1] * u - f.n[0] * inset, f.c[1] + f.n[0] * u - f.n[1] * inset]);
        }
      }
      crags(x, b, pts, top(p) + 0.2, 2.6);
    }
  }
  // the rock corners of the pit (cylinders): a snow lid
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'cylinder' || p.material !== 'rock' || isHoist(p) || isPump(p)) continue;
    x.batch(p).add(snow, place(cylinder(p.size[0] / 2 + 0.15, p.size[0] / 2 + 0.2, 0.45, 24), [p.pos[0], top(p) + 0.05, p.pos[2]]));
  }
}

/** The quarry's outline: snow ledges and crags on the out-of-bounds rock and the arena wall. */
function outline(x: LargeCtx): void {
  const bd = x.a.map.bounds;
  const rect = { minX: bd.minX - 1, maxX: bd.maxX + 1, minZ: bd.minZ - 1, maxZ: bd.maxZ + 1 };
  for (const p of x.a.map.primitives) {
    if (x.cls(p).role !== 'outOfBounds' || !hasFlatTop(p)) continue;
    const { faces } = outOfBoundsFaces(p, rect);
    for (const f of faces) ledges(x, x.c.near, f.a, f.b, f.n, bottom(p), top(p));
  }
  // the arena wall: ledges on its inner faces (it is the quarry's back face), crags along its top
  for (const e of x.a.wallFaces) {
    if (x.cls(e.piece.prim).role !== 'perimeter') continue;
    ledges(x, x.c.near, e.a, e.b, e.n, e.piece.bottom, e.piece.top);
    const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    const pts: [number, number][] = [];
    const k = Math.floor(len / 7);
    for (let i = 0; i < k; i++) {
      const t = (i + x.c.range(0.3, 0.7)) / k;
      pts.push([e.a[0] + (e.b[0] - e.a[0]) * t - e.n[0] * 0.8, e.a[1] + (e.b[1] - e.a[1]) * t - e.n[1] * 0.8]);
    }
    crags(x, x.c.near, pts, e.piece.top + 0.2, 2.4);
  }
}

function inPoly(poly: readonly [number, number][], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

// ------------------------------------------------------------------ ice

/** The ice ridge and pillars: saw-cut courses, frost lying on their tops; the spoil heap's broken ice. */
function icePieces(x: LargeCtx): void {
  const snow = x.mat(snowF);
  const saw = x.mat({ paint: COL.saw, rough: 0.3 });
  const pale = x.mat({ look: LOOKS.ice, color: '#bfe6f8' });
  for (const p of x.a.map.primitives) {
    if (p.material !== 'ice') continue;
    const b = x.batch(p);
    const y0 = bottom(p);
    const y1 = top(p);
    if (p.kind === 'cylinder') {
      const r = p.size[0] / 2;
      b.add(snow, place(cylinder(r + 0.08, r + 0.12, 0.3, 24), [p.pos[0], y1 + 0.05, p.pos[2]]));
      for (let y = y0 + 1.6; y < y1 - 0.5; y += 2.2) b.add(saw, place(cylinder(r + 0.03, r + 0.03, 0.08, 24), [p.pos[0], y, p.pos[2]]));
      // a pale frosted collar round the foot
      b.add(pale, place(cylinder(r + 0.1, r + 0.35, 0.6, 24), [p.pos[0], y0 + 0.3, p.pos[2]]));
      continue;
    }
    const yaw = p.rotY ?? 0;
    b.add(snow, place(wrapPiece(p, 0.15, 0.3, 0.12), [p.pos[0], y1 + 0.05, p.pos[2]], yaw));
    for (let y = y0 + 1.4; y < y1 - 0.5; y += 1.4) b.add(saw, place(wrapPiece(p, 0.06, 0.07, 0.02), [p.pos[0], y, p.pos[2]], yaw));
    b.add(pale, place(wrapPiece(p, 0.3, 0.6, 0.2), [p.pos[0], y0 + 0.3, p.pos[2]], yaw));
  }
  // the spoil heap: broken ice and rubble piled on and against it (out of reach on top)
  const ice = x.mat(iceF);
  const rubble = x.mat({ look: LOOKS.rubble, color: COL.rubble });
  for (const p of x.a.map.primitives) {
    if (!isSpoil(p)) continue;
    const b = x.batch(p);
    const [sx, , sz] = p.size;
    const yaw = p.rotY ?? 0;
    const r = (yaw * Math.PI) / 180;
    const w = (lx: number, lz: number): [number, number] => [p.pos[0] + lx * Math.cos(r) + lz * Math.sin(r), p.pos[2] - lx * Math.sin(r) + lz * Math.cos(r)];
    for (let i = 0; i < 9; i++) {
      const [qx, qz] = w(x.c.range(-sx / 2 + 1, sx / 2 - 1), x.c.range(-sz / 2 + 1, sz / 2 - 1));
      const s = x.c.range(1.6, 3.2);
      b.add(i % 3 ? rubble : ice, place(i % 3 ? boulder(s * 1.3, s * 0.8, s) : chamferBox(s, s * 0.7, s * 0.8, 0.15), [qx, top(p) - 0.2, qz], x.c.range(0, 360), i % 3 ? undefined : new THREE.Euler(x.c.range(-0.3, 0.3), 0, x.c.range(-0.3, 0.3))));
    }
    b.add(x.mat(snowF), place(wrapPiece(p, -1, 0.3, 0.12), [p.pos[0], top(p) + 0.05, p.pos[2]], yaw));
  }
}

/** Slush: wet grey slush (darker and duller than the ice), a dirty rim, mist low over it and the pit. */
function slush(x: LargeCtx): void {
  const grey = decalMaterial('multiply', '#5d6670', 0.55);
  const rim = paintDecalMaterial('#9aa4ad', 0.85);
  for (const { piece } of x.a.liquids) {
    const w = piece.hx * 2;
    const d = piece.hz * 2;
    const y = piece.top + 0.03;
    x.c.decals.add(grey, place(decalQuad(w, d, SOLID), [piece.cx, y, piece.cz], (piece.yaw * 180) / Math.PI));
    for (const f of boxFaces(piece.prim)) {
      const k = Math.max(1, Math.round(f.len / 3));
      for (let i = 0; i < k; i++) {
        const u = -f.len / 2 + ((i + 0.5) / k) * f.len;
        x.c.decals.add(rim, place(decalQuad(f.len / k + 1.2, 1.3, decalUV(DECAL.puddle)), [f.c[0] - f.n[1] * u, y + 0.01, f.c[1] + f.n[0] * u], yawToward(f.n) + x.c.range(-8, 8)));
      }
    }
    const n = Math.max(1, Math.round(Math.max(w, d) / 5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      const pos = new THREE.Vector3(piece.cx + (w >= d ? t * w : 0), piece.top + 0.2, piece.cz + (w >= d ? 0 : t * d));
      x.fx.steam.emitters.push({ pos, vel: new THREE.Vector3(0, 0.12, 0), spread: 1.6, rate: 0.3, life: 6, size: [1.5, 3.5] });
    }
  }
  // breath-like mist drifting low over the pit floor
  for (const [mx, mz] of [[-20, -16], [8, -14], [-6, 12], [22, 6], [-26, 6]] as const) {
    x.fx.steam.emitters.push({ pos: new THREE.Vector3(mx, -6.6, mz), vel: new THREE.Vector3(0.25, 0.05, 0), spread: 4, rate: 0.15, life: 8, size: [1.5, 3.5] });
  }
}

/** The Icebore's ceiling: a sheet of ice under the roof slabs, faintly lit as if daylight came through it (inside the cutaway band, 0.3 m). */
function iceboreCeiling(x: LargeCtx): void {
  const ice = glowMaterial('#9fcfe8', 0.35);
  for (const p of x.a.map.primitives) {
    if (p.material !== 'dockSlab') continue;
    const [sx, , sz] = p.size;
    const y = bottom(p);
    x.cut.add(ice, place(chamferBox(sx - 0.2, 0.12, sz - 0.2, 0.04), [p.pos[0], y - 0.06, p.pos[2]]));
  }
}

// ------------------------------------------------------------------ the Conveyor

/** The Conveyor bridge: a belt down the middle, rollers under it, side girders, piers as steel trestles. */
function conveyor(x: LargeCtx): void {
  const deck = x.a.map.primitives.find((p) => p.material === 'deck' && at(p, 0, -1) && p.size[2] > 40);
  if (!deck) return;
  const b = x.batch(deck);
  const rubber = x.mat({ paint: '#24272b', rough: 0.85 });
  const ironM = x.mat(steel);
  const yellow = x.mat(yellowPaint);
  const [sx, , sz] = deck.size;
  const y1 = top(deck);
  const y0 = bottom(deck);
  const z0 = deck.pos[2] - sz / 2;
  // the belt: a dark band with cleats, between two steel edge angles
  b.add(rubber, place(chamferBox(3.4, 0.05, sz - 0.4, 0.01), [deck.pos[0], y1 + 0.025, deck.pos[2]]));
  for (const s of [-1, 1]) b.add(ironM, place(chamferBox(0.18, 0.1, sz - 0.4, 0.02), [deck.pos[0] + s * 1.8, y1 + 0.05, deck.pos[2]]));
  for (let z = z0 + 1; z < z0 + sz - 0.5; z += 1.6) b.add(ironM, place(chamferBox(3.2, 0.03, 0.12, 0.01), [deck.pos[0], y1 + 0.055, z]));
  // rollers under the deck (inside the cutaway band)
  for (let z = z0 + 1.2; z < z0 + sz - 0.5; z += 2.4) {
    const g = cylinder(0.12, 0.12, sx - 0.6, 10);
    b.add(ironM, place(g, [deck.pos[0], y0 - 0.14, z], 0, new THREE.Euler(0, 0, Math.PI / 2)));
  }
  // side girders: a top chord along each side, a bottom chord 1 m lower, diagonals (Warren truss)
  for (const s of [-1, 1]) {
    const gx = deck.pos[0] + s * (sx / 2 + 0.18);
    b.add(yellow, place(chamferBox(0.3, 0.3, sz, 0.03), [gx, y1 - 0.2, deck.pos[2]]));
    b.add(yellow, place(chamferBox(0.3, 0.26, sz, 0.03), [gx, y0 - 0.95, deck.pos[2]]));
    const k = Math.round(sz / 2.5);
    for (let i = 0; i < k; i++) {
      const za = z0 + (i / k) * sz;
      const zb = z0 + ((i + 1) / k) * sz;
      const up = i % 2 === 0;
      const ya = up ? y0 - 0.95 : y1 - 0.2;
      const yb = up ? y1 - 0.2 : y0 - 0.95;
      const len = Math.hypot(zb - za, yb - ya);
      b.add(yellow, place(chamferBox(0.16, len, 0.16, 0.02), [gx, (ya + yb) / 2, (za + zb) / 2], 0, new THREE.Euler(Math.atan2(zb - za, yb - ya), 0, 0)));
    }
  }
  // the piers: steel trestles (corner posts, cross bracing on the long faces, a footing)
  for (const p of x.a.map.primitives) {
    if (p.material !== 'pier') continue;
    const pb = x.batch(p);
    const [px, , pz] = p.pos;
    const [wx, h, wz] = p.size;
    const yb = bottom(p);
    for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) pb.add(yellow, place(chamferBox(0.5, h, 0.5, 0.05), [px + ox * (wx / 2 + 0.1), yb + h / 2, pz + oz * (wz / 2 + 0.1)]));
    for (const s of [-1, 1]) {
      const fx = px + s * (wx / 2 + 0.12);
      for (let y = yb + 1; y < yb + h - 2; y += 3.5) {
        const len = Math.hypot(wz, 3.5);
        const ang = Math.atan2(wz, 3.5);
        pb.add(ironM, place(chamferBox(0.14, len, 0.2, 0.02), [fx, y + 1.75, pz], 0, new THREE.Euler(ang, 0, 0)));
        pb.add(ironM, place(chamferBox(0.14, len, 0.2, 0.02), [fx, y + 1.75, pz], 0, new THREE.Euler(-ang, 0, 0)));
      }
    }
    pb.add(x.mat({ look: LOOKS.rock, color: COL.slateDark }), place(chamferBox(wx + 1, 0.8, wz + 1, 0.1), [px, yb + 0.4, pz]));
  }
}

// ------------------------------------------------------------------ the Crusher house and the machines

/** The Crusher house: steel columns and girts on its yellow walls, the crusher's flywheel inside, a hopper and a feed belt on its north side. */
function crusherHouse(x: LargeCtx): void {
  const ironM = x.mat(steel);
  const dark = x.mat(strap);
  for (const p of x.a.map.primitives) {
    if (p.material !== 'wallMid' || p.kind !== 'box' || p.size[1] < 5) continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const alongX = sx >= sz;
    const L = alongX ? sx : sz;
    const yb = bottom(p);
    // girts on both faces
    for (const s of [-1, 1]) {
      const off = (alongX ? sz : sx) / 2 + 0.06;
      const [ox, oz] = alongX ? [0, s * off] : [s * off, 0];
      b.add(dark, place(chamferBox(alongX ? L : 0.12, 0.3, alongX ? 0.12 : L, 0.03), [p.pos[0] + ox, yb + 0.15, p.pos[2] + oz]));
      b.add(ironM, place(chamferBox(alongX ? L : 0.14, 0.22, alongX ? 0.14 : L, 0.03), [p.pos[0] + ox, yb + h - 0.4, p.pos[2] + oz]));
      const k = Math.floor(L / 5);
      for (let i = 1; i < k; i++) {
        const u = -L / 2 + (i / k) * L;
        b.add(ironM, place(chamferBox(alongX ? 0.4 : 0.2, h - 0.4, alongX ? 0.2 : 0.4, 0.04), [p.pos[0] + (alongX ? u : ox * 1.6), yb + (h - 0.4) / 2, p.pos[2] + (alongX ? oz * 1.6 : u)]));
      }
    }
  }
  // a swept concrete floor inside (the street there is snow): a flat decal, not on a wall
  const room = x.a.map.interiors?.find((r) => r.name === 'Crusher house');
  if (room) {
    const w = room.max[0] - room.min[0] - 1.2;
    const d = room.max[1] - room.min[1] - 1.2;
    x.c.decals.add(paintDecalMaterial('#6b7178', 0.9), place(decalQuad(w, d, SOLID), [(room.min[0] + room.max[0]) / 2, (room.base ?? 0) + 0.02, (room.min[1] + room.max[1]) / 2]));
  }
  // the crusher machine: a dark jaw top, a flywheel on its east face
  const core = x.a.map.primitives.find((p) => p.material === 'core');
  if (core) {
    const b = x.batch(core);
    const [cx, , cz] = core.pos;
    const [sx, h, sz] = core.size;
    b.add(dark, place(chamferBox(sx + 0.2, 0.6, sz + 0.2, 0.06), [cx, bottom(core) + h - 0.5, cz]));
    b.add(dark, place(chamferBox(sx + 0.3, 0.7, sz + 0.3, 0.06), [cx, bottom(core) + 0.35, cz]));
    for (const s of [-1, 1]) {
      const g = cylinder(2.1, 2.1, 0.35, 28);
      b.add(ironM, place(g, [cx + s * (sx / 2 + 0.25), bottom(core) + 3, cz], 0, new THREE.Euler(0, 0, Math.PI / 2)));
      b.add(x.mat(yellowPaint), place(cylinder(0.5, 0.5, 0.5, 14), [cx + s * (sx / 2 + 0.3), bottom(core) + 3, cz], 0, new THREE.Euler(0, 0, Math.PI / 2)));
    }
  }
  // the hopper and the feed belt, on the north side above the north band (out of reach: from 8 m up)
  const yellow = x.mat(yellowPaint);
  const hx = 6;
  const hz = 46.6;
  const funnel = finish(new THREE.CylinderGeometry(2.6, 1.0, 3.2, 4, 1));
  x.c.near.add(yellow, place(funnel, [hx, 10, hz], 45));
  x.c.near.add(dark, place(chamferBox(3.9, 0.3, 3.9, 0.04), [hx, 11.7, hz]));
  for (const s of [-1, 1]) x.c.near.add(ironM, place(chamferBox(0.3, 0.3, 2.7, 0.03), [hx + s * 1.5, 9.2, 45.2]));
  x.c.near.add(ironM, place(chamferBox(0.6, 3.2, 0.6, 0.05), [hx, 7.6, 44.6]));
  // the feed belt from the Headwall's top down into the hopper
  const a: [number, number, number] = [hx, 12.2, hz + 1.2];
  const e: [number, number, number] = [hx, 13.6, 61];
  const len = Math.hypot(e[2] - a[2], e[1] - a[1]);
  const ang = Math.atan2(e[1] - a[1], e[2] - a[2]);
  const mid: [number, number, number] = [hx, (a[1] + e[1]) / 2, (a[2] + e[2]) / 2];
  x.c.near.add(yellow, place(chamferBox(2.4, 0.6, len, 0.05), mid, 0, new THREE.Euler(-ang, 0, 0)));
  x.c.near.add(x.mat({ paint: '#24272b', rough: 0.85 }), place(chamferBox(1.6, 0.1, len, 0.02), [mid[0], mid[1] + 0.33, mid[2]], 0, new THREE.Euler(-ang, 0, 0)));
  x.c.near.add(ironM, place(chamferBox(0.4, 13.6 - 10, 0.4, 0.04), [hx, 10 + (13.6 - 10) / 2 - 0.3, 58]));
}

/** The hoist drum and the pump tower as machines. */
function machines(x: LargeCtx): void {
  const ironM = x.mat(steel);
  const dark = x.mat(strap);
  const snow = x.mat(snowF);
  for (const p of x.a.map.primitives) {
    if (!(isHoist(p) || isPump(p))) continue;
    const b = x.batch(p);
    const r = p.size[0] / 2;
    const y0 = bottom(p);
    const y1 = top(p);
    b.add(ironM, place(cylinder(r + 0.35, r + 0.35, 0.8, 36), [p.pos[0], y1 - 0.42, p.pos[2]])); // (top 2 cm under the drum's: flush, they flickered)
    b.add(ironM, place(cylinder(r + 0.3, r + 0.4, 0.9, 36), [p.pos[0], y0 + 0.45, p.pos[2]]));
    if (isHoist(p)) {
      // cable wound on the drum: dark bands
      for (let y = y0 + 2; y < y1 - 1.5; y += 0.9) b.add(dark, place(cylinder(r + 0.06, r + 0.06, 0.35, 36), [p.pos[0], y, p.pos[2]]));
      b.add(snow, place(cylinder(r + 0.2, r + 0.3, 0.4, 36), [p.pos[0], y1 + 0.2, p.pos[2]]));
      b.add(ironM, place(cylinder(1.2, 1.2, 1.6, 16), [p.pos[0], y1 + 0.8, p.pos[2]]));
    } else {
      // the pump tower: bands, a conical roof with snow, a pipe down its side
      for (let y = y0 + 2.5; y < y1 - 1; y += 2.2) b.add(ironM, place(cylinder(r + 0.08, r + 0.08, 0.2, 36), [p.pos[0], y, p.pos[2]]));
      b.add(ironM, place(finish(new THREE.ConeGeometry(r + 0.4, 2.4, 24)), [p.pos[0], y1 + 1.2, p.pos[2]]));
      b.add(snow, place(finish(new THREE.ConeGeometry(r * 0.75, 1.5, 24)), [p.pos[0], y1 + 1.9, p.pos[2]]));
      b.add(x.mat({ paint: KIT.pipe, rough: 0.45 }), place(cylinder(0.35, 0.35, y1 - y0, 12), [p.pos[0] - r - 0.4, (y0 + y1) / 2, p.pos[2]]));
    }
  }
}

/** Cleared tracks where machines drive the rim road and the bands: a worn grey band, two tyre lines (open floor only). */
function tracks(x: LargeCtx): void {
  const band = decalMaterial('multiply', '#5f6b78', 0.45);
  const tyre = decalMaterial('multiply', '#000000', 0.22);
  const runs: [number, number, number, number][] = [
    [-40, -30, -40, 28], // west rim
    [40, -22, 40, 26], // east rim
    [-52, 49, 52, 49], // north band, behind the Crusher house
    [-32, -57.5, 46, -57.5], // south band, over the Icebore
    [-74, -24, -36, -24], // out of red's main gate
    [74, 24, 36, 24], // out of blue's main gate
    [-62, 30, -40, 30], // Sorting yard
    [62, -30, 40, -30], // Settling ponds
  ];
  const step = 1.5;
  for (const [x0, z0, x1, z1] of runs) {
    const L = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / L;
    const uz = (z1 - z0) / L;
    const yaw = yawToward([ux, uz]);
    for (let t = 0; t <= L; t += step) {
      const w = Math.sin(t * 0.09) * 0.8;
      const px = x0 + ux * t - uz * w;
      const pz = z0 + uz * t + ux * w;
      // open street floor here: the highest solid is at 0 and nothing stands within 1.6 m
      let y = -Infinity;
      for (const s of x.a.solids) if (insidePiece(s, px, pz) && s.top > y) y = s.top;
      if (Math.abs(y) > 0.05) continue;
      if (x.a.solids.some((s) => s.top > 0.05 && s.bottom < 2 && insidePiece(s, px, pz, 1.6))) continue;
      if (x.a.keepClear.some((k) => Math.hypot(k.x - px, k.z - pz) < k.r)) continue;
      x.c.decals.add(band, place(decalQuad(3.4, step * 1.8, decalUV(DECAL.grime)), [px, 0.013, pz], yaw + x.c.range(-6, 6)));
      for (const s of [-1, 1]) x.c.decals.add(tyre, place(decalQuad(0.3, step * 1.05, decalUV(DECAL.dashes)), [px - uz * s * 0.95, 0.014, pz + ux * s * 0.95], yaw));
    }
  }
}

/** Team colour at each base lobe: a lamp strip along the top of each gate baffle. */
function teamLamps(x: LargeCtx): void {
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (k.role !== 'mass' || !k.team || p.kind !== 'box') continue;
    const lamp = glowMaterial(k.team === 'red' ? '#ff5a3c' : '#4c9bff', 2.2);
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      if (f.len < 10) continue;
      b.add(lamp, place(chamferBox(f.len - 1, 0.18, 0.08, 0.02), [f.c[0] + f.n[0] * 0.06, top(p) - 1.2, f.c[1] + f.n[1] * 0.06], f.yaw));
    }
  }
}

// ------------------------------------------------------------------ second look: shapes

type Out = { add(m: THREE.Material, g: THREE.BufferGeometry): void };

/** A prism of a cross-section (x across, y up) extruded `len` m along z, centred on z = 0. */
function crossPrism(pts: readonly [number, number][], len: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i]![0], pts[i]![1]);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, steps: 1, curveSegments: 1 });
  g.translate(0, 0, -len / 2);
  return finish(g);
}

interface Gable {
  /** The roof sheets and the snow-free strip along the eaves. */
  roof: Finish;
  /** The gable ends (the building's own walls). */
  gable: Finish;
  /** Roof pitch (degrees). */
  pitch: number;
  /** Eave overhang past the long walls, and past the gable walls. */
  eave: number;
  verge: number;
  /** Ridge along the piece's local x (default: along its longer side). */
  ridgeX?: boolean;
  /** How much of each slope (from the ridge) the snow covers. */
  snow?: number;
}

/**
 * A steep pitched roof on a box mass nobody stands on: the gable ends in the building's own
 * walls, two roof sheets with snow lying on their upper part and a snow ridge. Returns the
 * ridge height. Everything is above the mass's top.
 */
function gableRoof(x: LargeCtx, b: Out, p: MapPrimitive, o: Gable): number {
  const [sx, , sz] = p.size;
  const alongX = o.ridgeX ?? sx >= sz;
  const W = alongX ? sz : sx;
  const L = alongX ? sx : sz;
  const pitch = (o.pitch * Math.PI) / 180;
  const H = (W / 2) * Math.tan(pitch);
  const y0 = top(p) + 0.12;
  const yaw = (p.rotY ?? 0) + (alongX ? 90 : 0);
  const at = (g: THREE.BufferGeometry, lx: number, ly: number, rot?: THREE.Euler): THREE.BufferGeometry => place(place(g, [lx, ly, 0], 0, rot), [p.pos[0], y0, p.pos[2]], yaw);
  b.add(x.mat(o.gable), at(crossPrism([[-W / 2, 0], [W / 2, 0], [0, H]], L), 0, 0));
  const slope = Math.hypot(W / 2, H);
  const t = 0.24;
  const sheet = slope + o.eave / Math.cos(pitch);
  const nx = Math.sin(pitch);
  const ny = Math.cos(pitch);
  const snowK = o.snow ?? 0.8;
  for (const s of [-1, 1]) {
    const rot = new THREE.Euler(0, 0, -s * pitch);
    const sc = sheet / 2;
    const cx = s * sc * Math.cos(pitch) + s * nx * (t / 2);
    const cy = H - sc * Math.sin(pitch) + ny * (t / 2);
    b.add(x.mat(o.roof), at(chamferBox(sheet, t, L + 2 * o.verge, 0.05), cx, cy, rot));
    // snow lying on the upper part of the slope, its edge a little short of the verges
    const sl = sheet * snowK;
    const sc2 = sl / 2;
    const cx2 = s * sc2 * Math.cos(pitch) + s * nx * (t + 0.11);
    const cy2 = H - sc2 * Math.sin(pitch) + ny * (t + 0.11);
    b.add(x.mat(snowF), at(chamferBox(sl, 0.22, L + 2 * o.verge - 0.3, 0.1), cx2, cy2, rot));
  }
  b.add(x.mat(snowF), at(chamferBox(0.7, 0.4, L + 2 * o.verge - 0.2, 0.15), 0, H + t + 0.05));
  return y0 + H;
}

/**
 * The roofs robots drive on (the map marks their planes `roofFloor`; owner, 2026-11-13). The
 * planes are the collision ramps themselves, drawn in the swept rust sheet (SURF.walk) so they
 * read as floor, not as the snowed-up roofs nobody uses. On each plane: snow banked along the
 * verges, a yellow edge strip wherever the plane ends in a drop, and two tyre lines along the
 * way robots drive it. Under it, the shed's corrugated gable ends (just outside the plane's own
 * ends), ribs and a foot. Also the ore shed's stepped wall, the ventilator and the pipe bridge.
 * Everything on a plane lies within 0.15 m of it.
 */
function walkRoofs(x: LargeCtx): void {
  const prims = x.a.map.primitives;
  const gable = x.mat({ look: LOOKS.iron, color: COL.shed });
  const snow = x.mat(snowF);
  const edge = x.mat(stripe);
  const tyre = x.mat({ paint: '#3b2c22', rough: 0.9 });
  const ironM = x.mat(steel);
  const dark = x.mat(strap);
  /** Highest solid top at (px, pz), ignoring piece `self`. */
  const topAt = (px: number, pz: number, self: MapPrimitive): number => {
    let y = -Infinity;
    for (const s of x.a.solids) if (s.prim !== self && insidePiece(s, px, pz) && s.top > y) y = s.top;
    return y;
  };
  for (const p of prims) {
    if (!p.roofFloor || p.kind !== 'ramp') continue;
    const b = x.batch(p);
    const [w, h, l] = p.size;
    const R = ((p.rotY ?? 0) * Math.PI) / 180;
    // local frame: u along the rise (-l/2 .. l/2), v up from the plane's foot, s across (-w/2 .. w/2)
    const yaw = (p.rotY ?? 0) - 90;
    const y0 = p.pos[1] - h / 2;
    const ang = Math.atan2(h, l);
    const slope = Math.hypot(h, l);
    const ux = Math.sin(R);
    const uz = Math.cos(R);
    const world = (u: number, s: number): [number, number] => [p.pos[0] + ux * u - uz * s, p.pos[2] + uz * u + ux * s];
    const planeY = (u: number): number => y0 + ((u + l / 2) / l) * h;
    const put = (g: THREE.BufferGeometry, u: number, v: number, s: number, rot?: THREE.Euler): THREE.BufferGeometry =>
      place(place(g, [u, v, s], 0, rot), [p.pos[0], y0, p.pos[2]], yaw);
    const tilt = new THREE.Euler(0, 0, ang);
    /** A strip lying on the plane: `len` along the rise centred at u, `wid` across centred at s, `t` thick. */
    const onPlane = (len: number, wid: number, t: number, u: number, s: number): THREE.BufferGeometry =>
      put(chamferBox(len, t, wid, Math.min(0.03, t / 3)), u - Math.sin(ang) * (t / 2), planeY(u) - y0 + Math.cos(ang) * (t / 2), s, tilt);
    // the gable ends under the plane: corrugated triangles 0.03 m outside its two ends
    for (const side of [-1, 1]) b.add(gable, put(crossPrism([[-l / 2, -0.02], [l / 2, -0.02], [l / 2, h - 0.25]], 0.04), 0, 0, side * (w / 2 + 0.03)));
    // snow banked along both verges (not where a wall stands on that end: it is inside the wall)
    for (const side of [-1, 1]) {
      const [ex, ez] = world(0, side * (w / 2 + 0.5));
      const walled = topAt(ex, ez, p) > planeY(0) + 1;
      if (!walled) b.add(snow, onPlane(slope - 0.3, 0.9, 0.12, 0, side * (w / 2 - 0.75)));
    }
    // yellow edge strips where the plane ends in a drop, sampled every metre: along its two ends
    // (the verges, running up the slope) and across its foot and head (the eaves)
    const edges: { along: boolean; at: number; out: number }[] = [
      { along: true, at: -(w / 2 - 0.2), out: -(w / 2 + 0.6) },
      { along: true, at: w / 2 - 0.2, out: w / 2 + 0.6 },
      { along: false, at: -(l / 2 - 0.2), out: -(l / 2 + 0.6) },
      { along: false, at: l / 2 - 0.2, out: l / 2 + 0.6 },
    ];
    for (const e of edges) {
      const n = Math.max(1, Math.round(e.along ? l : w));
      let start = -1;
      const flush = (i: number): void => {
        if (start < 0) return;
        const a0 = start / n;
        const a1 = i / n;
        if (e.along) b.add(edge, onPlane((a1 - a0) * slope - 0.05, 0.28, 0.04, -l / 2 + ((a0 + a1) / 2) * l, e.at));
        else b.add(edge, onPlane(0.28, (a1 - a0) * w - 0.05, 0.04, e.at, -w / 2 + ((a0 + a1) / 2) * w));
        start = -1;
      };
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const u = e.along ? -l / 2 + t * l : e.out;
        const s = e.along ? e.out : -w / 2 + t * w;
        const [qx, qz] = world(u, s);
        const drop = topAt(qx, qz, p) < planeY(e.along ? u : e.at) - 1.2;
        if (drop && start < 0) start = i;
        if (!drop) flush(i);
      }
      flush(n);
    }
    // tyre lines: up the slope on a plane entered from its foot, along it on one entered from a side
    const [fx, fz] = world(-l / 2 - 0.6, 0);
    const fromFoot = Math.abs(topAt(fx, fz, p) - planeY(-l / 2)) < 0.5;
    for (const k of [-1, 1]) {
      if (fromFoot) b.add(tyre, onPlane(slope - 1.5, 0.32, 0.03, 0, k * 0.95));
      else b.add(tyre, onPlane(0.32, w - 3, 0.03, k * 0.95, 0));
    }
  }
  for (const p of prims) {
    if (p.kind !== 'box') continue;
    const [sx, sh, sz] = p.size;
    const t = top(p);
    if (isWalkShed(p)) {
      const b = x.batch(p);
      // ribs on the corrugated walls every 4 m, a concrete foot
      for (const f of boxFaces(p)) {
        const kk = Math.floor(f.len / 4);
        for (let i = 1; i < kk; i++) {
          const u = -f.len / 2 + (i / kk) * f.len;
          b.add(ironM, place(chamferBox(0.3, sh - 1.2, 0.16, 0.03), [f.c[0] - f.n[1] * u + f.n[0] * 0.08, bottom(p) + 0.9 + (sh - 1.2) / 2, f.c[1] + f.n[0] * u + f.n[1] * 0.08], yawToward(f.n)));
        }
      }
      b.add(ironM, place(chamferBox(sx + 0.14, 0.9, sz + 0.14, 0.05), [p.pos[0], bottom(p) + 0.45, p.pos[2]]));
      drifts(x, b, p, 0);
    } else if (p.material === 'roofWall') {
      // the gable wall carried up past the roof: a snow cap, a steel band under it
      const b = x.batch(p);
      b.add(snow, place(chamferBox(sx + 0.2, 0.22, sz + 0.24, 0.06), [p.pos[0], t + 0.1, p.pos[2]]));
      b.add(ironM, place(chamferBox(sx + 0.04, 0.3, sz + 0.12, 0.03), [p.pos[0], t - 0.45, p.pos[2]]));
    } else if (p.material === 'vent') {
      // a roof ventilator: louvres round it, a cap with snow
      const b = x.batch(p);
      for (let y = bottom(p) + 2.2; y < t - 0.5; y += 0.45) b.add(dark, place(chamferBox(sx + 0.1, 0.08, sz * 0.8, 0.02), [p.pos[0], y, p.pos[2]]));
      b.add(ironM, place(chamferBox(sx + 0.5, 0.25, sz + 0.5, 0.05), [p.pos[0], t + 0.12, p.pos[2]]));
      b.add(snow, place(chamferBox(sx + 0.3, 0.18, sz + 0.3, 0.07), [p.pos[0], t + 0.33, p.pos[2]]));
    } else if (p.material === 'gantry') {
      // the pipe bridge: two pipes along the top, hazard bands on its underside edges (6.5 m clear)
      const b = x.batch(p);
      const along = sz >= sx;
      const L = along ? sz : sx;
      for (const k of [-0.25, 0.25]) {
        const g = cylinder(0.32, 0.32, L, 12);
        g.rotateX(Math.PI / 2);
        if (!along) g.rotateY(Math.PI / 2);
        b.add(x.mat({ paint: KIT.pipe, rough: 0.45 }), place(g, [p.pos[0] + (along ? k * sx : 0), t + 0.32, p.pos[2] + (along ? 0 : k * sz)]));
      }
      for (const k of [-1, 1]) b.add(edge, place(chamferBox(along ? 0.06 : L, 0.3, along ? L : 0.06, 0.01), [p.pos[0] + (along ? k * (sx / 2 + 0.03) : 0), bottom(p) + 0.15, p.pos[2] + (along ? 0 : k * (sz / 2 + 0.03))]));
    }
  }
}

/** A steel stack with a cap band, steam from its top. */
function stack(x: LargeCtx, b: Out, px: number, pz: number, y0: number, y1: number, r: number): void {
  b.add(x.mat(steel), place(cylinder(r, r * 1.1, y1 - y0, 14), [px, (y0 + y1) / 2, pz]));
  b.add(x.mat(strap), place(cylinder(r + 0.12, r + 0.12, 0.5, 14), [px, y1 - 0.4, pz]));
  b.add(x.mat({ paint: KIT.pipe, rough: 0.5 }), place(cylinder(r + 0.06, r + 0.06, 0.6, 14), [px, y1 - 1.6, pz]));
  x.fx.steam.emitters.push({ pos: new THREE.Vector3(px, y1 + 0.3, pz), vel: new THREE.Vector3(0.5, 1.4, 0.2), spread: 0.4, rate: 2.2, life: 5, size: [1.2, 3.6] });
}

/** Snow drifted against the foot of a building's walls (a low wedge, 0.28 m deep: inside the robots' clearance). */
function drifts(x: LargeCtx, b: Out, p: MapPrimitive, floorY: number): void {
  const snow = x.mat(snowF);
  for (const f of boxFaces(p)) {
    const k = Math.max(1, Math.floor(f.len / 9));
    for (let i = 0; i < k; i++) {
      const L = Math.min(f.len - 1, x.c.range(3, 6));
      const u = -f.len / 2 + ((i + x.c.range(0.25, 0.75)) / k) * f.len;
      const uc = Math.max(-f.len / 2 + L / 2 + 0.3, Math.min(f.len / 2 - L / 2 - 0.3, u));
      const h = x.c.range(0.5, 0.9);
      const g = crossPrism([[0, 0], [0.28, 0], [0.06, h * 0.8], [0, h]], L);
      // local x out of the wall, z along it: face yaw turns local z to n, so turn 90 more
      b.add(snow, place(g, [f.c[0] - f.n[1] * uc, floorY, f.c[1] + f.n[0] * uc], f.yaw - 90));
    }
  }
}

/** The sheds, the winch house, the ore bin and the gate baffles: pitched roofs, stacks, drifts. */
function roofs(x: LargeCtx): void {
  const prims = x.a.map.primitives;
  const corr = (color: string): Finish => ({ look: LOOKS.iron, color });
  const sheet = (color: string): Finish => ({ look: LOOKS.panel, color });
  for (const p of prims) {
    if (p.kind !== 'box') continue;
    const b = x.batch(p);
    if (p.material === 'shed') {
      // the machine shed and the west ore shed are roofs robots drive on (walkRoofs); the second
      // ore shed keeps a steep snow roof
      if (isWalkShed(p)) continue;
      gableRoof(x, b, p, { roof: sheet('#5b3a30'), gable: corr(COL.shed), pitch: 40, eave: 0.5, verge: 0.4, snow: 0.72 });
      drifts(x, b, p, 0);
    } else if (isWinch(p)) {
      const ridge = gableRoof(x, b, p, { roof: sheet('#3e454d'), gable: corr('#5d6b5f'), pitch: 38, eave: 0.5, verge: 0.4, snow: 0.75 });
      const [qx, qz] = boxPoint(p, 5, 0);
      stack(x, b, qx, qz, top(p), ridge + 2.6, 0.5);
      drifts(x, b, p, 0);
    } else if (isOreBin(p)) {
      gableRoof(x, b, p, { roof: sheet('#3e454d'), gable: { look: LOOKS.wood, color: COL.timber }, pitch: 30, eave: 0.4, verge: 0.3, snow: 0.8 });
    } else if (p.material === 'wallRed' || p.material === 'wallBlue') {
      if (p.size[1] < TALL_MASS) continue;
      // the gate baffles: a pitched roof in the team's colour, little snow so the colour reads
      const team = p.material === 'wallRed' ? COL.red : COL.blue;
      gableRoof(x, b, p, { roof: sheet(team), gable: corr(team), pitch: 36, eave: 0.35, verge: 0.3, snow: 0.45 });
      drifts(x, b, p, 0);
    }
  }
}
/** Masses taller than this are the gate baffles (the base walls are 6 m). */
const TALL_MASS = 8;

/** The tall rock masses round the rim: a tor of big leaning slabs on top so the top is not a flat lid. */
function tors(x: LargeCtx): void {
  const rock = x.mat({ look: LOOKS.rock, color: COL.slate });
  const dark = x.mat({ look: LOOKS.rock, color: COL.slateDark });
  const snow = x.mat(snowF);
  for (const p of x.a.map.primitives) {
    if (!isRockFace(p) || !hasFlatTop(p)) continue;
    const b = x.batch(p);
    const [sx, , sz] = p.size;
    const k = Math.max(1, Math.round((sx * sz) / 90));
    for (let i = 0; i < k; i++) {
      // inside the footprint by at least 1.2 m: the Ice shelf (+7) runs past one of them
      const w = Math.min(sx, sz) * x.c.range(0.45, 0.7);
      const lx = x.c.range(-(sx / 2 - w / 2 - 1.2), sx / 2 - w / 2 - 1.2) || 0;
      const lz = x.c.range(-(sz / 2 - w / 2 - 1.2), sz / 2 - w / 2 - 1.2) || 0;
      const [qx, qz] = boxPoint(p, lx, lz);
      const h = x.c.range(3.5, 6);
      const tilt = new THREE.Euler(x.c.range(-0.2, 0.2), 0, x.c.range(-0.25, 0.25));
      const yaw = x.c.range(0, 360);
      // (a prism's cut corners: no slab hanging out over them)
      if (p.kind === 'prism' && !inFootprint(p, qx, qz, -w * 0.45)) continue;
      b.add(i % 2 ? dark : rock, place(boulder(w, h, w * 0.7), [qx, top(p) - 0.4, qz], yaw, tilt));
      b.add(snow, place(boulder(w * 0.7, h * 0.22, w * 0.5), [qx, top(p) + h * 0.55, qz], yaw, tilt));
    }
  }
}

/**
 * The out-of-bounds masses: no longer a flat white slab. Along each face toward the arena a row
 * of rock outcrops, quarried ice faces and snowbanks of uneven height; behind them a taller row
 * rising toward the mountains. On the faces: ice falls (within 0.25 m of the face).
 */
function snowfields(x: LargeCtx): void {
  const c = x.c;
  const bd = x.a.map.bounds;
  const rect = { minX: bd.minX - 1, maxX: bd.maxX + 1, minZ: bd.minZ - 1, maxZ: bd.maxZ + 1 };
  const rock = x.mat({ look: LOOKS.rock, color: COL.slate });
  const dark = x.mat({ look: LOOKS.rock, color: COL.slateDark });
  const snow = x.mat(snowF);
  const ice = x.mat(iceF);
  const pale = x.mat({ look: LOOKS.ice, color: '#c4e8f8' });
  const saw = x.mat({ paint: COL.saw, rough: 0.3 });
  const inside = (poly: readonly [number, number][], qx: number, qz: number, r: number): boolean =>
    inPoly(poly, qx, qz) && qx - r > rect.minX && qx + r < rect.maxX && qz - r > rect.minZ && qz + r < rect.maxZ;
  for (const p of x.a.map.primitives) {
    if (x.cls(p).role !== 'outOfBounds' || !hasFlatTop(p)) continue;
    const { poly, faces } = outOfBoundsFaces(p, rect);
    const y = top(p);
    const y0 = bottom(p);
    for (const f of faces) {
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
      const tx = (f.b[0] - f.a[0]) / len;
      const tz = (f.b[1] - f.a[1]) / len;
      const fyaw = yawToward(f.n);
      // ice falls on the face: a pale sheet with saw lines, foot to top
      const falls = Math.floor(len / 22);
      for (let i = 0; i < falls; i++) {
        const t = ((i + c.range(0.3, 0.7)) / falls) * len;
        const w = c.range(4, 7);
        if (t < w / 2 + 1 || t > len - w / 2 - 1) continue;
        const qx = f.a[0] + tx * t + f.n[0] * 0.12;
        const qz = f.a[1] + tz * t + f.n[1] * 0.12;
        c.near.add(pale, place(chamferBox(w, y - y0 + 0.2, 0.22, 0.08), [qx, (y + y0) / 2 + 0.1, qz], fyaw));
        for (let yy = y0 + 1.6; yy < y - 0.5; yy += 1.6) c.near.add(saw, place(chamferBox(w + 0.04, 0.07, 0.28, 0), [qx, yy, qz], fyaw)); // (3 cm proud of the sheet)
      }
      // the front row: outcrops, ice faces and snowbanks
      let t = c.range(1, 4);
      let n = 0;
      while (t < len - 2) {
        const kind = n % 5 === 2 ? 'ice' : n % 5 === 4 ? 'bank' : 'rock';
        n++;
        const w = kind === 'bank' ? c.range(7, 11) : c.range(4, 7.5);
        const d = kind === 'bank' ? c.range(4, 6) : c.range(3, 5);
        const inset = d / 2 + c.range(0.2, 1.2);
        const qx = f.a[0] + tx * (t + w / 2) - f.n[0] * inset;
        const qz = f.a[1] + tz * (t + w / 2) - f.n[1] * inset;
        t += w * c.range(0.75, 1.0);
        if (!inside(poly, qx, qz, Math.max(w, d) / 2)) continue;
        if (kind === 'rock') {
          const h = c.range(3, 7.5);
          const yaw = fyaw + c.range(-25, 25);
          const tilt = new THREE.Euler(c.range(-0.18, 0.18), 0, c.range(-0.22, 0.22));
          c.near.add(n % 2 ? rock : dark, place(boulder(w, h, d), [qx, y - 0.4, qz], yaw, tilt));
          c.near.add(snow, place(boulder(w * 0.75, h * 0.22, d * 0.7), [qx, y - 0.4 + h * 0.62, qz], yaw, tilt));
        } else if (kind === 'ice') {
          // a quarried ice face: two stepped blocks, saw lines, snow on the steps
          const h = c.range(3.5, 6);
          const yaw = fyaw + c.range(-10, 10);
          const tilt = new THREE.Euler(c.range(-0.06, 0.06), 0, c.range(-0.06, 0.06));
          c.near.add(ice, place(chamferBox(w, h, d, 0.12), [qx, y + h / 2 - 0.3, qz], yaw, tilt));
          c.near.add(pale, place(chamferBox(w * 0.6, h * 0.55, d * 0.8, 0.12), [qx - f.n[0] * d * 0.5, y + h * 0.27 - 0.3, qz - f.n[1] * d * 0.5], yaw + 8, tilt));
          for (let yy = y + 1.2; yy < y + h - 0.6; yy += 1.2) c.near.add(saw, place(chamferBox(w + 0.04, 0.07, d + 0.04, 0), [qx, yy, qz], yaw, tilt));
          c.near.add(snow, place(chamferBox(w + 0.1, 0.3, d + 0.1, 0.12), [qx, y + h - 0.2, qz], yaw, tilt));
        } else {
          const h = c.range(1.6, 2.8);
          c.near.add(snow, place(boulder(w, h, d), [qx, y - 0.5, qz], fyaw + c.range(-15, 15)));
        }
      }
      // the back row: tall rock rising away from the arena, toward the mountains
      let tb = c.range(0, 6);
      while (tb < len - 3) {
        const w = c.range(7, 11);
        const d = c.range(5, 8);
        const inset = c.range(8, 12);
        const qx = f.a[0] + tx * (tb + w / 2) - f.n[0] * inset;
        const qz = f.a[1] + tz * (tb + w / 2) - f.n[1] * inset;
        tb += w * c.range(0.9, 1.3);
        if (!inside(poly, qx, qz, Math.max(w, d) / 2)) continue;
        const h = c.range(6, 11);
        const yaw = fyaw + c.range(-30, 30);
        const tilt = new THREE.Euler(c.range(-0.15, 0.15), 0, c.range(-0.2, 0.2));
        c.near.add(dark, place(boulder(w, h, d), [qx, y - 0.6, qz], yaw, tilt));
        c.near.add(snow, place(boulder(w * 0.6, h * 0.25, d * 0.6), [qx, y - 0.6 + h * 0.64, qz], yaw, tilt));
      }
    }
  }
}

/**
 * The pit walls quarried: cut benches of ice blocks (the lower bench stands out further than the
 * upper one, a snow lip on the step), saw cuts between the courses, a band of dark overburden
 * rock at the top with icicles under it. The Icebore's walls: an ice facing, steel arch posts,
 * a hazard dado and wall lamps. Everything up to 4 m stays within 0.3 m of the wall.
 */
function quarryWalls(x: LargeCtx): void {
  const c = x.c;
  const ices = [x.mat(iceF), x.mat({ look: LOOKS.ice, color: '#b8def2' }), x.mat({ look: LOOKS.ice, color: '#86b6d6' })];
  const pale = x.mat({ look: LOOKS.ice, color: '#c4e8f8' });
  const saw = x.mat({ paint: COL.saw, rough: 0.3 });
  const snow = x.mat(snowF);
  const rock = x.mat({ look: LOOKS.rock, color: COL.slateDark });
  const facing = x.mat({ look: LOOKS.ice, color: '#8dbfe0' });
  const ironM = x.mat(steel);
  const band = x.mat(stripe);
  const lamp = glowMaterial(KIT.lamp, 1.0);
  const icicle = finish(new THREE.ConeGeometry(0.16, 0.8, 5));
  icicle.rotateX(Math.PI);
  const covered = (px: number, pz: number): boolean => x.a.solids.some((s) => s.prim.material === 'dockSlab' && insidePiece(s, px, pz));
  for (const w of pitWalls(x.a.map.primitives, { levels: x.info.levels, maxTop: -2 })) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len < 1) continue;
    const h = w.wallTop - w.top;
    const ux = (w.b[0] - w.a[0]) / len;
    const uz = (w.b[1] - w.a[1]) / len;
    const yaw = yawToward([-w.n[0], -w.n[1]]);
    /** A point on the wall at t along it, `off` m out into the pit. */
    const P = (t: number, off: number): [number, number] => [w.a[0] + ux * t - w.n[0] * off, w.a[1] + uz * t - w.n[1] * off];
    // split into covered (tunnel) and open runs, sampled every metre
    const runs: { t0: number; t1: number; cov: boolean }[] = [];
    for (let t = 0; t < len; t += 1) {
      const t1 = Math.min(len, t + 1);
      const [qx, qz] = P((t + t1) / 2, 1);
      const cov = covered(qx, qz);
      const last = runs[runs.length - 1];
      if (last && last.cov === cov) last.t1 = t1;
      else runs.push({ t0: t, t1, cov });
    }
    for (const r of runs) {
      const L = r.t1 - r.t0;
      if (L < 0.5) continue;
      const tm = (r.t0 + r.t1) / 2;
      if (r.cov) {
        // the Icebore: ice facing, a hazard dado, steel arch posts on a 6 m grid, lamps between
        const [fx, fz] = P(tm, 0.05);
        // (facing and posts stop 3 cm under the rim: flush with the street, their tops flickered)
        c.near.add(facing, place(chamferBox(L, h - 0.03, 0.1, 0.02), [fx, w.top + (h - 0.03) / 2, fz], yaw));
        const [dx, dz] = P(tm, 0.13);
        c.near.add(band, place(chamferBox(L, 0.4, 0.06, 0.01), [dx, w.top + 1.1, dz], yaw));
        const along = Math.abs(ux) > 0.5 ? w.a[0] : w.a[1];
        const dir = Math.abs(ux) > 0.5 ? ux : uz;
        for (let g = Math.ceil((Math.min(along + dir * r.t0, along + dir * r.t1) + 0.4) / 6) * 6; g <= Math.max(along + dir * r.t0, along + dir * r.t1) - 0.4; g += 6) {
          const t = (g - along) / dir;
          const [qx, qz] = P(t, 0.15);
          c.near.add(ironM, place(chamferBox(0.45, h - 0.03, 0.26, 0.04), [qx, w.top + (h - 0.03) / 2, qz], yaw));
          const tl = t + 3;
          if (tl < r.t1 - 1 && tl > r.t0 + 1) {
            const [lx, lz] = P(tl, 0.12);
            x.cut.add(lamp, place(chamferBox(1.8, 0.16, 0.1, 0.02), [lx, w.top + 4.4, lz], yaw));
          }
        }
        continue;
      }
      if (h < 4) continue;
      // the open pit: a dark backing so the gaps between blocks read as saw cuts
      const [bx, bz] = P(tm, 0.03);
      // (3 cm inside the blocks' tops and bottoms, the blocks 3 cm proud of it: flush faces flicker)
      c.near.add(saw, place(chamferBox(L, h - 0.14, 0.06, 0.01), [bx, w.top + h / 2, bz], yaw));
      const over = h >= 6 ? 1.4 : 0;
      const courses = Math.floor((h - over) / 1.4 + 1e-6);
      for (let k = 0; k < courses; k++) {
        const lower = k < 2;
        const ch = 1.4;
        let t = r.t0 - c.range(0, 2);
        while (t < r.t1 - 0.05) {
          const bl = c.range(2.8, 4.6);
          const a0 = Math.max(r.t0, t);
          const a1 = Math.min(r.t1, t + bl);
          t += bl;
          if (a1 - a0 < 0.4) continue;
          const prot = lower ? c.range(0.17, 0.28) : c.range(0.09, 0.14);
          const d = prot + 0.1;
          const [qx, qz] = P((a0 + a1) / 2, prot - d / 2);
          c.near.add(ices[Math.floor(c.R() * 3)]!, place(chamferBox(a1 - a0 - 0.08, ch - 0.08, d, 0), [qx, w.top + k * ch + ch / 2, qz], yaw));
        }
      }
      // the lower bench's step: a snow lip
      if (courses >= 3) {
        const [sx2, sz2] = P(tm, 0.15);
        c.near.add(snow, place(chamferBox(L, 0.14, 0.3, 0.05), [sx2, w.top + 2.8 + 0.06, sz2], yaw));
      }
      if (over > 0) {
        // overburden: dark rock at the top, a few stones standing out of it (above 4.8 m), icicles under it
        const [ox, oz] = P(tm, 0.08);
        c.near.add(rock, place(chamferBox(L, over, 0.26, 0.08), [ox, w.wallTop - over / 2, oz], yaw));
        for (let t = r.t0 + c.range(0.5, 3); t < r.t1 - 1; t += c.range(3, 6)) {
          const [qx, qz] = P(t, 0.15);
          c.near.add(rock, place(boulder(c.range(1, 1.8), c.range(0.7, 1.1), 0.7), [qx, w.wallTop - 1.1, qz], c.range(0, 360)));
        }
        for (let t = r.t0 + c.range(0.3, 1.5); t < r.t1 - 0.3; t += c.range(1.4, 3)) {
          const [qx, qz] = P(t, c.range(0.1, 0.2));
          const s = c.range(0.6, 1.2);
          const g = icicle.clone();
          g.scale(s, s, s);
          c.near.add(pale, place(g, [qx, w.wallTop - over - 0.4 * s, qz]));
        }
      }
    }
  }
}

/** The Icebore's ceiling beams (a 6 m grid, 5.4 m clear) and the boring head on the junction chamber's south wall. */
function iceboreRibs(x: LargeCtx): void {
  const ironM = x.mat(steel);
  for (const p of x.a.map.primitives) {
    if (p.material !== 'dockSlab' || p.kind !== 'box') continue;
    const b = x.batch(p);
    const [sx, , sz] = p.size;
    const alongX = sx >= sz;
    const L = alongX ? sx : sz;
    const W = alongX ? sz : sx;
    const c0 = (alongX ? p.pos[0] : p.pos[2]) - L / 2;
    for (let g = Math.ceil((c0 + 0.4) / 6) * 6; g <= c0 + L - 0.4; g += 6) {
      const [qx, qz] = alongX ? [g, p.pos[2]] : [p.pos[0], g];
      b.add(ironM, place(chamferBox(alongX ? 0.35 : W - 0.1, 0.45, alongX ? W - 0.1 : 0.35, 0.04), [qx, bottom(p) - 0.12 - 0.225, qz]));
    }
  }
  // the boring head: a cutter disc flush on the chamber's end wall (0.3 m deep), spokes and cutters
  const dark = x.mat(strap);
  const yellow = x.mat(yellowPaint);
  const cx = 16;
  const cz = -70;
  const cy = -4.1;
  const disc = (r: number, d: number): THREE.BufferGeometry => place(cylinder(r, r, d, 32), [0, 0, 0], 0, new THREE.Euler(Math.PI / 2, 0, 0));
  x.c.near.add(ironM, place(disc(2.6, 0.12), [cx, cy, cz + 0.06]));
  x.c.near.add(dark, place(disc(2.25, 0.2), [cx, cy, cz + 0.1]));
  x.c.near.add(yellow, place(disc(0.55, 0.28), [cx, cy, cz + 0.14]));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    x.c.near.add(yellow, place(chamferBox(0.32, 1.9, 0.08, 0.02), [cx + Math.sin(a) * 1.3, cy + Math.cos(a) * 1.3, cz + 0.24], 0, new THREE.Euler(0, 0, -a)));
    for (const rr of [0.95, 1.7]) {
      const b2 = a + Math.PI / 6;
      x.c.near.add(ironM, place(chamferBox(0.28, 0.28, 0.08, 0.04), [cx + Math.sin(b2) * rr, cy + Math.cos(b2) * rr, cz + 0.24], 0, new THREE.Euler(0, 0, -b2)));
    }
  }
}

/** The Crusher house inside: ceiling beams (clear of the lift shaft) and a travelling crane, its hook parked high in the north-east. */
function crusherInside(x: LargeCtx): void {
  const room = x.a.map.interiors?.find((r) => r.name === 'Crusher house');
  if (!room) return;
  const ironM = x.mat(steel);
  const yellow = x.mat(yellowPaint);
  const dark = x.mat(strap);
  const yTop = room.top;
  const [x0, z0] = room.min;
  const [x1, z1] = room.max;
  for (let bx = x0 + 4; bx <= x1 - 3; bx += 4) {
    // the lift hole (x -14.5..-7.5, z 25.5..32.5): those beams start north of it
    const za = bx > -15.5 && bx < -6.5 ? 33.4 : z0 + 0.6;
    const zb = z1 - 0.6;
    x.cut.add(ironM, place(chamferBox(0.35, 0.55, zb - za, 0.04), [bx, yTop - 0.3, (za + zb) / 2]));
  }
  const cxr = 12.6;
  x.cut.add(yellow, place(chamferBox(0.7, 0.75, z1 - z0 - 1.6, 0.06), [cxr, yTop - 0.95, (z0 + z1) / 2]));
  for (const zz of [z0 + 1.2, z1 - 1.2]) x.cut.add(dark, place(chamferBox(1.4, 0.5, 0.9, 0.05), [cxr, yTop - 0.95, zz]));
  // the trolley and the hook block (bottom 3.8 m over the floor), parked over the north-east corner
  const hz = z1 - 3.2;
  x.cut.add(dark, place(chamferBox(1.3, 0.7, 1.5, 0.06), [cxr, yTop - 1.6, hz]));
  x.cut.add(ironM, place(cylinder(0.05, 0.05, 1.0, 6), [cxr - 0.25, yTop - 2.3, hz]));
  x.cut.add(ironM, place(cylinder(0.05, 0.05, 1.0, 6), [cxr + 0.25, yTop - 2.3, hz]));
  x.cut.add(yellow, place(chamferBox(0.8, 0.55, 0.45, 0.06), [cxr, (room.base ?? 0) + 4.08, hz]));
}

/** The arcade: roof beams, lamp strips under the roof, hazard bands on its pillars, roller doors on the ore sheds under it. */
function arcadeDress(x: LargeCtx): void {
  const roof = x.a.map.primitives.find((p) => p.material === 'roof');
  if (!roof) return;
  const b = x.batch(roof);
  const ironM = x.mat(steel);
  const lamp = glowMaterial(KIT.lamp, 1.0);
  const [sx, , sz] = roof.size;
  const y = bottom(roof);
  for (let bx = roof.pos[0] - sx / 2 + 2.5; bx < roof.pos[0] + sx / 2 - 1; bx += 3.5) b.add(ironM, place(chamferBox(0.3, 0.45, sz - 0.2, 0.04), [bx, y - 0.24, roof.pos[2]]));
  for (let bx = roof.pos[0] - sx / 2 + 4.25; bx < roof.pos[0] + sx / 2 - 2; bx += 3.5) b.add(lamp, place(chamferBox(2.2, 0.12, 0.3, 0.02), [bx, y - 0.1, roof.pos[2] - 0.5]));
  const band = x.mat(stripe);
  for (const p of x.a.map.primitives) {
    if (p.material !== 'pillar' || p.kind !== 'cylinder') continue;
    const r = p.size[0] / 2;
    for (const yy of [0.5, 1.7]) x.batch(p).add(band, place(cylinder(r + 0.05, r + 0.05, 0.5, 18), [p.pos[0], bottom(p) + yy, p.pos[2]]));
  }
  // roller doors on the ore sheds' faces under the arcade (0.12 m proud)
  const door = x.mat({ look: LOOKS.panel, color: COL.machine });
  const dark = x.mat(strap);
  for (const p of x.a.map.primitives) {
    if (p.material !== 'shed' || p.kind !== 'box' || p.pos[2] > -40) continue;
    const f = boxFaces(p).reduce((m, q) => (q.n[1] > m.n[1] ? q : m));
    const w = Math.min(6, f.len - 3);
    const [qx, qz] = [f.c[0] + f.n[0] * 0.06, f.c[1] + f.n[1] * 0.06];
    x.batch(p).add(door, place(chamferBox(w, 4.6, 0.12, 0.03), [qx, 2.3, qz], f.yaw));
    for (let yy = 0.5; yy < 4.5; yy += 0.5) x.batch(p).add(dark, place(chamferBox(w - 0.1, 0.05, 0.18, 0), [qx, yy, qz], f.yaw)); // (3 cm proud of the door)
    x.batch(p).add(band, place(chamferBox(w + 0.6, 0.45, 0.2, 0.03), [f.c[0] + f.n[0] * 0.1, 4.85, f.c[1] + f.n[1] * 0.1], f.yaw));
  }
}

/**
 * The hold point's floor: a steel loading pad under the Conveyor, mid-dark and neutral, so the
 * ring's red, blue and warm white all read on it (the cut ice round it is pale blue). Flat on
 * the pit floor, its top 3.5 cm up (the ring is drawn 5 cm up).
 */
function holdPad(x: LargeCtx): void {
  const hp = x.a.map.holdPoint;
  if (!hp) return;
  const [px, py, pz] = hp.pos;
  const R = hp.radius + 2;
  x.c.near.add(x.mat({ look: LOOKS.plate, color: '#5a5d61' }), place(cylinder(R, R, 0.03, 48), [px, py + 0.018, pz]));
  // a dark bolted rim and four lifting eyes
  const rim = finish(new THREE.RingGeometry(R - 0.45, R, 48, 1));
  rim.rotateX(-Math.PI / 2);
  x.c.near.add(x.mat(strap), place(rim, [px, py + 0.036, pz]));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    x.c.near.add(x.mat({ paint: COL.hazard, rough: 0.5 }), place(chamferBox(0.9, 0.012, 0.3, 0.004), [px + Math.sin(a) * (R - 0.95), py + 0.039, pz + Math.cos(a) * (R - 0.95)], (a * 180) / Math.PI));
  }
}

/** The headgear over the bore: a steel headframe on the south rock above the junction chamber, sheave wheels on top; seen from most of the map. */
function headgear(x: LargeCtx): void {
  const red = x.mat({ paint: KIT.pipe, rough: 0.5 });
  const dark = x.mat(strap);
  const ironM = x.mat(steel);
  const snow = x.mat(snowF);
  const bx = 16;
  const bz = -71;
  const y0 = 10;
  const H = 17;
  const half = 1.8;
  const legs: [number, number][] = [[-half, -half], [half, -half], [half, half], [-half, half]];
  for (const [ox, oz] of legs) {
    // legs lean in a little toward the head
    const ax = bx + ox * 1.5;
    const az = bz + oz * 1.5;
    const ex = bx + ox;
    const ez = bz + oz;
    x.c.near.add(red, pipeBox(ax, y0, az, ex, y0 + H, ez, 0.45));
    x.c.near.add(ironM, place(chamferBox(1.2, 0.6, 1.2, 0.08), [ax, y0 + 0.3, az]));
  }
  // horizontal girts and X bracing on all four sides, every 4.25 m
  for (let k = 1; k <= 4; k++) {
    const ya = y0 + (k - 1) * (H / 4);
    const yb = y0 + k * (H / 4);
    const sA = 1.5 - 0.5 * ((k - 1) / 4);
    const sB = 1.5 - 0.5 * (k / 4);
    for (let i = 0; i < 4; i++) {
      const [ox, oz] = legs[i]!;
      const [qx, qz] = legs[(i + 1) % 4]!;
      x.c.near.add(red, pipeBox(bx + ox * sB, yb, bz + oz * sB, bx + qx * sB, yb, bz + qz * sB, 0.3));
      x.c.near.add(dark, pipeBox(bx + ox * sA, ya, bz + oz * sA, bx + qx * sB, yb, bz + qz * sB, 0.16));
      x.c.near.add(dark, pipeBox(bx + qx * sA, ya, bz + qz * sA, bx + ox * sB, yb, bz + oz * sB, 0.16));
    }
  }
  // the back stay: two inclined struts down to the south
  for (const s of [-1, 1]) x.c.near.add(red, pipeBox(bx + s * half, y0 + H - 1, bz + half, bx + s * 2.6, y0, bz - 1.5, 0.35));
  // the head: a deck, two sheave wheels turned toward the pit, snow on the deck
  const yh = y0 + H;
  x.c.near.add(dark, place(chamferBox(4.6, 0.5, 4.6, 0.06), [bx, yh + 0.25, bz]));
  x.c.near.add(snow, place(chamferBox(4.2, 0.2, 4.2, 0.08), [bx, yh + 0.6, bz]));
  for (const s of [-1, 1]) {
    const wx = bx + s * 1.0;
    const wheel = place(cylinder(2.0, 2.0, 0.25, 28), [0, 0, 0], 0, new THREE.Euler(0, 0, Math.PI / 2));
    x.c.near.add(red, place(wheel, [wx, yh + 2.4, bz]));
    x.c.near.add(dark, place(place(cylinder(0.4, 0.4, 0.5, 12), [0, 0, 0], 0, new THREE.Euler(0, 0, Math.PI / 2)), [wx, yh + 2.4, bz]));
    for (let i = 0; i < 4; i++) x.c.near.add(dark, place(chamferBox(0.12, 3.7, 0.18, 0.02), [wx, yh + 2.4, bz], 0, new THREE.Euler((i * Math.PI) / 4, 0, 0)));
    x.c.near.add(ironM, place(chamferBox(0.3, 2.4, 0.3, 0.04), [wx, yh + 1.2, bz]));
    // the rope down into the shaft
    x.c.near.add(dark, place(cylinder(0.06, 0.06, H + 2.4, 5), [wx, y0 + (H + 2.4) / 2, bz + 2.0]));
  }
  // the shaft collar on the rock
  x.c.near.add(ironM, place(chamferBox(4.4, 0.8, 4.4, 0.08), [bx, y0 + 0.4, bz]));
}

/** A square bar from (ax, ay, az) to (ex, ey, ez). */
function pipeBox(ax: number, ay: number, az: number, ex: number, ey: number, ez: number, w: number): THREE.BufferGeometry {
  const a = new THREE.Vector3(ax, ay, az);
  const e = new THREE.Vector3(ex, ey, ez);
  const len = a.distanceTo(e);
  const g = chamferBox(w, len, w, Math.min(0.05, w * 0.2));
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), e.clone().sub(a).normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(e).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

// ------------------------------------------------------------------ name boards

const SIGN = { bg: '#2e3238', fg: '#ffcc3a' };
const BOARDS: Board[] = [
  { sign: { text: 'CRUSHER HOUSE', sub: 'NO. 1 CRUSHER', ...SIGN, icon: 'gear' }, at: [0, 54], face: [0, -1], y: 8.6 },
  { sign: { text: 'ICEBORE', sub: 'TUNNEL', bg: '#ffcc3a', fg: '#2a2a30', stripe: true, icon: 'arrow' }, at: [7, -26], face: [0, 1], y: -3.6 },
  { sign: { text: 'HOPPER', sub: 'LOADING', ...SIGN, icon: 'arrow' }, at: [-12, -30], face: [-1, 0], y: 4.5 },
  { sign: { text: 'ICE SHELF', sub: 'CUT FACE 2', bg: '#2f4a63', fg: '#e8f4ff', icon: 'snow' }, at: [24, 35], face: [0, -1], y: 3.5 },
  { sign: { text: 'WINCH HOUSE', ...SIGN, icon: 'gear' }, at: [-29.37, 64.24], face: [-0.342, -0.94], y: 5 },
  { sign: { text: 'SETTLING PONDS', bg: '#2f4a63', fg: '#e8f4ff', icon: 'snow' }, at: [84, -14], face: [0, 1], y: 5 },
  { sign: { text: 'SORTING YARD', ...SIGN, icon: 'arrow' }, at: [-51.5, 16], face: [0, -1], y: 5 },
  { sign: { text: 'THIN ICE', sub: 'THE PIT', bg: '#ffcc3a', fg: '#2a2a30', stripe: true, icon: 'snow' }, at: [-45, -22], face: [1, 0], y: 5 },
];
QUARRY.boards = { frame: strap, list: BOARDS };

export default QUARRY;
