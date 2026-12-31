// Ironworks: the Foundry (`foundry2`), a large steelworks. The first large-map theme; the
// engine's rules were cut from it, so this spec is also the worked example for new themes.
//
// Readability (the blockout's colour coding, carried by surfaces):
//  - level by floor surface: sunk floors rust-brown cast concrete, the street grey steel plates,
//    upper floors ochre steel grating; every drop edge of a floor robots use has a yellow / black
//    band (or a steel kerb on a deep pit rim) and a painted line;
//  - team by building: red's buildings are red brick, blue's are blue steel cladding; neutral
//    masses brown brick;
//  - cover by shape and finish: 3 m screens gunmetal plate, low cover concrete, 1.2 m parapets
//    striped yellow / black (an edge, not cover);
//  - ramps: grating with yellow stringers and chevrons; lifts: hazard frames; pads: landing rings;
//    the slag pool: molten, a glow, embers and a striped kerb.
// Landmark: the crucible (the big cylinder) and the furnace mouths on blue's roof building.

import * as THREE from 'three';
import { glowMaterial, worldMaterial, decalMaterial } from '../../../materials';
import { Batch, chamferBox, chamferCylinder, cylinder, decalQuad, finish, pipe, place, wallQuad } from '../../../shapes';
import { DECAL, decalUV } from '../../../textures';
import { surfaceFor } from '../../../themes';
import { insidePiece, type Piece } from '../../../analysis';
import { windowsTexture } from '../../art';
import { yawToward } from '../../context';
import type { LargeCtx } from '../engine';
import { boxFaces, boxPoint } from '../plan';
import { look, type Board, type Finish, type LargeThemeSpec } from '../spec';
import type { MapPrimitive } from '../../../../../../shared/maps/types';

// ------------------------------------------------------------------ palette

/** Floor colours by level. */
const LEVEL = { sunk: '#5f4a3b', street: '#6e6b65', upper: '#a8783c' } as const;
const COL = {
  perimeter: '#7a5e4e',
  mass: '#8c7262',
  red: '#a3473a',
  blue: '#3e5f97',
  screen: '#59616a',
  cover: '#9b9285',
  parapet: '#e2ab2c',
  stack: '#5d5651',
  ramp: '#857d70',
  crucible: '#565b61',
  plinth: '#8b8277',
  dock: '#79746b',
  pitWall: '#7d7266',
  cap: '#4e4038',
  stone: '#c9b9a0',
  iron: '#3d3632',
  hazard: '#f0b437',
} as const;

const LOOKS = {
  plate: look('plate', 4, 0.8, 0.06),
  concrete: look('concrete', 4, 0.92, 0.1, '#99928a'),
  grate: look('grate', 2.5, 0.6, 0.06),
  brick: look('brick', 3, 0.92, 0.1),
  panel: look('panel', 3, 0.6, 0.08),
  stripe: look('stripe', 1.6, 0.6, 0.04),
};

const KIT = { metal: '#7d6f66', dark: '#3a302c', trim: '#f0b437', accent: '#d9562b', pipe: '#b0603a', pipe2: '#6f7b80', lamp: '#ffc46b', wallCap: '#5d4b42', ground: '#6e5544' };

const cap = { look: LOOKS.panel, color: COL.cap };
const stone = { look: LOOKS.concrete, color: COL.stone };
const iron = { look: LOOKS.panel, color: COL.iron };
const stripe = { look: LOOKS.stripe, color: COL.hazard };
const strap = { paint: KIT.dark, rough: 0.5 };
const deckSkin = { look: LOOKS.grate, color: LEVEL.upper };
const hazard = (opacity: number): { color: string; opacity: number } => ({ color: COL.hazard, opacity });

// ------------------------------------------------------------------ name boards

/** The Foundry's name boards (the only hand-placed dressing). A board whose wall has moved away is left out. */
const BOARDS: Board[] = [
  { sign: { text: 'CASTING HALL', sub: 'RED WORKS', bg: '#8c2f22', fg: '#fde6c4', icon: 'flame' }, at: [-71, 30], face: [0, 1], y: 5 },
  { sign: { text: 'PATTERN SHOP', sub: 'BLUE WORKS', bg: '#28427a', fg: '#e8f0ff', icon: 'gear' }, at: [70, 30], face: [0, 1], y: 5 },
  { sign: { text: 'LADLE HOUSE', sub: 'POUR YARD', bg: '#8c2f22', fg: '#fde6c4', icon: 'arrow' }, at: [-40, -14], face: [1, 0], y: 4.2 },
  { sign: { text: 'FURNACE', sub: 'POUR YARD', bg: '#28427a', fg: '#e8f0ff', icon: 'flame' }, at: [40, 14], face: [-1, 0], y: 4.2 },
  { sign: { text: 'CRANE BAY', sub: 'GANTRY 2', bg: '#2d3a45', fg: '#ffcf5a', icon: 'gear' }, at: [-22, 30], face: [0, 1], y: 5 },
  { sign: { text: 'SLAG PIT', sub: 'HOT METAL', bg: '#f0b437', fg: '#2a1d14', stripe: true, icon: 'flame' }, at: [-22, -30], face: [0, -1], y: 5 },
  { sign: { text: 'PUMP HOUSE', bg: '#2d3a45', fg: '#ffcf5a', icon: 'bolt' }, at: [-40, -52], face: [0, 1], y: 4 },
  { sign: { text: 'LOADING DOCK', sub: 'BAY 4', bg: '#2a1d14', fg: '#f0b437', icon: 'arrow' }, at: [48, -44], face: [-1, 0], y: 4.5 },
];

// ------------------------------------------------------------------ the spec

export const IRONWORKS: LargeThemeSpec = {
  id: 'ironworks',
  // Same warm late-day sky as The Foundry; fog multiples of a 122 m half-diagonal (from ~160 m,
  // gone by ~550 m) so the 100 m upper lanes stay clear; a touch less saturated so the level
  // colours (sunk rust, street steel, upper ochre) and the team colours carry the picture.
  look: {
    sky: { zenith: '#4f86c6', horizon: '#ffd2a1', ground: '#6b4a3a', cloud: '#fff1dc', cloudShade: '#d98d7c', cover: 0.45, sunGlow: '#ffcf8a', stars: false, planet: null },
    fog: '#efc7a0',
    fogNear: 1.3,
    fogFar: 4.5,
    sun: '#ffdcae',
    sunIntensity: 2.7,
    hemiSky: '#b9d3f2',
    hemiGround: '#7a5641',
    hemiIntensity: 1.15,
    accent: '#ffab4a',
    hazardLiquid: 'molten',
    exposure: 1.0,
    saturation: 1.06,
  },
  kit: KIT,
  surfaces: {
    floor: { sunk: { look: LOOKS.concrete, color: LEVEL.sunk }, street: { look: LOOKS.plate, color: LEVEL.street, plates: [4, 2] } },
    deck: { sunk: { look: LOOKS.grate, color: LEVEL.sunk }, street: { look: LOOKS.grate, color: LEVEL.street }, upper: { look: LOOKS.grate, color: LEVEL.upper }, dock: { look: LOOKS.plate, color: COL.dock, plates: [3, 3] } },
    ramp: { look: LOOKS.grate, color: COL.ramp },
    mass: { red: { look: LOOKS.brick, color: COL.red }, blue: { look: LOOKS.panel, color: COL.blue }, neutral: { look: LOOKS.brick, color: COL.mass } },
    outOfBounds: { look: LOOKS.brick, color: COL.perimeter },
    perimeter: { look: LOOKS.brick, color: COL.perimeter },
    screen: { look: LOOKS.panel, color: COL.screen },
    cover: { look: LOOKS.concrete, color: COL.cover },
    parapet: { look: LOOKS.stripe, color: COL.parapet },
    cylinder: { look: LOOKS.panel, color: COL.crucible },
    plinth: { look: LOOKS.concrete, color: COL.plinth },
    block: { look: LOOKS.plate, color: COL.stack, plates: [2, 1] },
    spawnDock: { look: LOOKS.plate, color: COL.dock, plates: [3, 3] },
  },
  trims: {
    mass: {
      cornice: { red: stone, blue: iron, neutral: cap },
      plinth: { red: stone, blue: iron, neutral: stone },
      underBeams: iron,
      // pilasters on brick, close ribs on blue's cladding
      pilasters: { red: { finish: cap, step: 6, width: 0.7 }, blue: { finish: iron, step: 2.4, width: 0.22 }, neutral: { finish: cap, step: 6, width: 0.7 } },
      // (no generic roof clutter: the theme draws factory roofs on every building, see roofs())
    },
    wall: { cap: { red: stone, blue: cap, neutral: cap }, strap },
    roof: { red: { skin: deckSkin, band: stone, plinth: stone }, blue: { skin: deckSkin, band: iron, plinth: iron } },
    deckBeams: iron,
    // ingot stacks: courses of ingots
    blockCourses: iron,
    screenCap: cap,
  },
  edges: { band: stripe, rimKerb: iron, line: hazard(0.85) },
  pitWalls: { facing: { look: LOOKS.concrete, color: COL.pitWall }, joints: cap, pipes: [{ paint: KIT.pipe, rough: 0.45 }, { paint: KIT.pipe2, rough: 0.45 }], brackets: strap, allLevels: true },
  ramps: { stringers: stripe, treads: strap, chevrons: hazard(0.75) },
  perimeter: {
    furniture: {
      signs: [
        { text: 'SMELTER 3', sub: 'POUR DECK', bg: '#2d3a45', fg: '#ffcf5a', icon: 'flame' },
        { text: 'HOT METAL', bg: '#f0b437', fg: '#2a1d14', stripe: true, icon: 'flame' },
        { text: 'BAY 7', sub: 'CASTINGS', bg: '#8c2f22', fg: '#fde6c4', icon: 'gear' },
        { text: 'LADLE LANE', bg: '#2a1d14', fg: '#f0b437', icon: 'arrow' },
      ],
    },
    pilasters: { finish: cap, step: 8 },
    line: hazard(0.85),
  },
  outOfBounds: { pilasters: { finish: cap, step: 8 }, line: hazard(0.85), lamps: true },
  bases: true,
  farGround: { style: 'rubble' },
  liquids: { kerb: hazard(0.9) },
  markings: { liftFrame: hazard(0.9), padRing: { ring: KIT.lamp, hatch: hazard(0.6) } },
  lamps: { strip: KIT.lamp, intensity: 2.4, pool: { color: KIT.lamp, opacity: 0.22 } },
  boards: { frame: strap, list: BOARDS },
  floor: { detail: 'industrial', wear: { grime: 0.3, sunk: { color: '#7a3f22', opacity: 0.35 } } },
  // warm motes over the whole works, from the sunk floors up past the decks
  particles: { smoke: '#d8cfc6', motes: { count: 700, top: 12, drift: { color: '#ffe8c0', size: 0.06, fall: 0.08, sway: 0.35, additive: true, opacity: 0.45 } } },
  claims: (p) => p.kind === 'cylinder' && p.size[0] >= 6,
  backdrop: (x) => ironworksBackdrop(x, 1.6),
  landmark: (x) => {
    furnaceMouths(x);
    crucible(x);
    roofs(x);
    facades(x);
    openings(x);
    rooms(x);
    plant(x);
  },
};

// ------------------------------------------------------------------ landmark

/** The Furnace: glowing furnace mouths on blue's roof building, on the face toward the middle of the map. */
function furnaceMouths(x: LargeCtx): void {
  const ironMat = x.mat(iron);
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || k.role !== 'roof' || k.team !== 'blue') continue;
    const bottom = p.pos[1] - p.size[1] / 2;
    const toMid = p.pos[0] > x.a.center[0] ? -1 : 1;
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      if (f.n[0] !== toMid || f.len < 8) continue;
      const k8 = Math.floor(f.len / 8);
      for (let i = 0; i < k8; i++) {
        const u = -f.len / 2 + ((i + 0.5) / k8) * f.len;
        b.add(ironMat, place(chamferBox(2.4, 2, 0.3, 0.05), [f.c[0] + f.n[0] * 0.15, bottom + 1.9, f.c[1] + u], yawToward(f.n)));
        b.add(glowMaterial('#ff7a1a', 2.6), place(chamferBox(1.7, 1.2, 0.08, 0.02), [f.c[0] + f.n[0] * 0.32, bottom + 1.8, f.c[1] + u], yawToward(f.n)));
      }
    }
  }
}

/** The crucible (big cylinders): a riveted iron vessel with a glowing lip and a stack above it. */
function crucible(x: LargeCtx): void {
  const { c, a } = x;
  const ironMat = x.mat(iron);
  for (const cy of a.cylinders) {
    if (!(cy.prim.size[0] >= 6)) continue;
    const r = cy.hx;
    const H = cy.top - cy.bottom;
    // a heavy foot ring, a top flange, vertical straps
    c.near.add(ironMat, place(cylinder(r + 0.25, r + 0.3, 1.0, 40), [cy.cx, cy.bottom + 0.5, cy.cz]));
    c.near.add(ironMat, place(cylinder(r + 0.2, r + 0.2, 0.35, 40), [cy.cx, cy.top - 0.6, cy.cz]));
    for (let i = 0; i < 8; i++) {
      const t = ((i + 0.5) / 8) * Math.PI * 2;
      c.near.add(ironMat, place(chamferBox(0.8, H - 1.6, 0.2, 0.04), [cy.cx + Math.sin(t) * (r + 0.07), cy.bottom + 1 + (H - 1.6) / 2, cy.cz + Math.cos(t) * (r + 0.07)], (t * 180) / Math.PI));
    }
    // a hot seam round the shell
    c.near.add(glowMaterial('#ff7a1a', 2.2), place(cylinder(r + 0.04, r + 0.04, 0.12, 40), [cy.cx, cy.bottom + H * 0.62, cy.cz]));
    // tap holes glowing at its foot, toward each gatehouse passage (+x / -x)
    for (const sx of [-1, 1]) c.near.add(glowMaterial('#ff7a1a', 3), place(chamferBox(0.2, 1.1, 1.4, 0.05), [cy.cx + sx * (r + 0.12), cy.bottom + 1.8, cy.cz]));
    c.near.add(glowMaterial('#ff8a2a', 3.2), place(finish(new THREE.TorusGeometry(r - 0.25, 0.22, 8, 48), { lift: false }), [cy.cx, cy.top + 0.05, cy.cz], 0, new THREE.Euler(Math.PI / 2, 0, 0)));
    // the hood: a low drum on the lip, and a collar ring under the flues
    c.near.add(ironMat, place(chamferCylinder(r * 0.55, 1.6, 0.1, 32), [cy.cx, cy.top + 0.8, cy.cz]));
    // Twin flues, east and west of the centre (one stack on the axis hid the hold point's beam
    // from the whole south of the yard: the beam stands 6 m north of the crucible's centre). A
    // flue on each side leaves the north-south line through the centre open, and with its
    // braces it reads as one hero piece from both bases.
    const stackH = 17;
    const brick = worldMaterial(LOOKS.brick, '#7e4a3a');
    const fr = r * 0.22;
    for (const sx of [-1, 1]) {
      const fx = cy.cx + sx * r * 0.52;
      const h = stackH + (sx > 0 ? 2.5 : 0);
      c.near.add(brick, place(chamferCylinder(fr, h, 0.1, 18), [fx, cy.top + 1.6 + h / 2, cy.cz]));
      for (const t of [0.3, 0.65, 0.98]) c.near.add(ironMat, place(cylinder(fr + 0.12, fr + 0.12, 0.45, 18), [fx, cy.top + 1.6 + h * t, cy.cz]));
      // a hot band near the top: the flues glow where the smoke leaves
      c.near.add(glowMaterial('#ff7a1a', 2.2), place(cylinder(fr + 0.03, fr + 0.03, 0.18, 18), [fx, cy.top + 1.6 + h * 0.9, cy.cz]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(fx, cy.top + 1.8 + h, cy.cz), vel: new THREE.Vector3(0.6, 2.4, 0.2), spread: 0.8, rate: 1.4 * c.density + 0.4, life: 10, size: [2.5, 9] });
    }
    x.fx.embers.emitters.push({ pos: new THREE.Vector3(cy.cx, cy.top + 0.3, cy.cz), vel: new THREE.Vector3(0, 2, 0), spread: r * 0.7, rate: 4, life: 2, size: [0.4, 0.1] });
    // Hot glow on the yard floor round its foot: kept tight (1.5 m past the shell) so the hold
    // ring north of it lies on plain floor, not on an orange wash that fights the red ring.
    c.decals.add(decalMaterial('glow', '#ff8a2a', 0.3), place(decalQuad(r * 2 + 3, r * 2 + 3, decalUV(DECAL.softShadow)), [cy.cx, cy.bottom + 0.03, cy.cz]));
  }
  // The hold point's floor: a darker, neutral disc under the ring (the steel plates are pale in
  // the evening sun), so the warm-white, red and blue rims all stand out against it.
  const hp = a.map.holdPoint;
  if (hp) {
    const d = hp.radius * 2 + 1.2;
    c.decals.add(decalMaterial('multiply', '#000000', 0.3), place(decalQuad(d, d, decalUV(DECAL.circleSolid)), [hp.pos[0], hp.pos[1] + 0.012, hp.pos[2]]));
  }
}


// ------------------------------------------------------------------ shared helpers (second look pass)

type V3 = [number, number, number];
type XZ = [number, number];

/** The theme's own seeded random (mulberry32), so the engine's random look does not move. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A prism: a convex profile in local (x, y) extruded along local z over `len` (centred), flat
 * shaded. Roof teeth, gables and ridge caps.
 */
function profilePrism(poly: readonly XZ[], len: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const tri = (a: V3, b: V3, c: V3, want: V3): void => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const ok = n[0]! * want[0] + n[1]! * want[1] + n[2]! * want[2] >= 0;
    pos.push(...a, ...(ok ? b : c), ...(ok ? c : b));
  };
  const z0 = -len / 2;
  const z1 = len / 2;
  for (let i = 1; i + 1 < poly.length; i++) {
    const [p0, p1, p2] = [poly[0]!, poly[i]!, poly[i + 1]!];
    tri([p0[0], p0[1], z1], [p1[0], p1[1], z1], [p2[0], p2[1], z1], [0, 0, 1]);
    tri([p0[0], p0[1], z0], [p1[0], p1[1], z0], [p2[0], p2[1], z0], [0, 0, -1]);
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const out: V3 = [(a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy, 0];
    tri([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], out);
    tri([a[0], a[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], out);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return finish(g, { lift: false });
}

/** A world point from a box piece's own frame (lx along size[0], lz along size[2]) at height y. */
function at(p: MapPrimitive, lx: number, y: number, lz: number): V3 {
  const [wx, wz] = boxPoint(p, lx, lz);
  return [wx, y, wz];
}

/**
 * A box piece's long-axis frame: u along its long side, v across, and the yaw that turns a
 * shape's local x onto u (local z onto v). `P(u, v, y)` is the world point.
 */
function longFrame(p: MapPrimitive): { L: number; S: number; yaw: number; P: (u: number, v: number, y: number) => V3 } {
  const [sx, , sz] = p.size;
  const along = sx >= sz;
  return {
    L: Math.max(sx, sz),
    S: Math.min(sx, sz),
    yaw: (p.rotY ?? 0) + (along ? 0 : 90),
    P: (u, v, y) => (along ? at(p, u, y, v) : at(p, v, y, -u)),
  };
}

/** Nothing solid but `self` at (x, z) at height y. */
function clearAt(x: LargeCtx, self: MapPrimitive | null, q: XZ, y: number): boolean {
  return !x.a.solids.some((s) => s.prim !== self && s.bottom < y && s.top > y && insidePiece(s, q[0], q[1]));
}

/** A floor robots drive on at (x, z): a solid whose top is level y (± 0.3). */
function floorAt(x: LargeCtx, q: XZ, y: number): boolean {
  return x.a.solids.some((s) => Math.abs(s.top - y) < 0.3 && insidePiece(s, q[0], q[1]));
}

function inBounds(x: LargeCtx, q: XZ, margin = 0): boolean {
  const b = x.a.map.bounds;
  return q[0] > b.minX + margin && q[0] < b.maxX - margin && q[1] > b.minZ + margin && q[1] < b.maxZ - margin;
}

/** Buildings nobody stands on: masses from a floor up past the decks (rows, sheds, the pump house, the warehouse, the baffles). */
function buildings(x: LargeCtx): MapPrimitive[] {
  return x.a.map.primitives.filter((p) => p.kind === 'box' && x.cls(p).role === 'mass' && p.pos[1] - p.size[1] / 2 <= 0.5 && Math.min(p.size[0], p.size[2]) >= 3.5);
}

const ROOF: Record<'red' | 'blue' | 'neutral', Finish> = {
  neutral: { look: LOOKS.panel, color: '#4a535c' },
  red: { look: LOOKS.panel, color: '#7a3128' },
  blue: { look: LOOKS.panel, color: '#2d4878' },
};
const GLASS: Finish = { paint: '#26323c', rough: 0.45 };
const BRASS: Finish = { paint: '#c8973a', rough: 0.5 };
const PUMP: Finish = { paint: '#4f7564', rough: 0.45 };
const VALVE: Finish = { paint: '#b5352a', rough: 0.45 };
const SHUTTER: Finish = { look: LOOKS.panel, color: '#6b7177' };
const RUST: Finish = { look: LOOKS.plate, color: '#8a4a32' };
const TANK: Finish = { look: LOOKS.plate, color: '#5f5751' };
const HOT = '#ff7a1a';

/**
 * Reachable roof candidates (owner, 2026-11-13: "it's okay if there is a way to get on the roof,
 * even if that roof is not flat"). These roofs are drawn as plain planes the map can copy as
 * collision later: a gable whose two planes run from eaves at the building's top (9 m) to a
 * ridge 1 m higher on the long axis (pitch 1 : 4 on 8 m deep rows), nothing standing on them.
 * Keyed by the building's footprint: x0, x1, z0, z1.
 */
export const REACHABLE_ROOFS: readonly { x0: number; x1: number; z0: number; z1: number; ridge: number }[] = [
  // the north row's yard-side blocks, between the gatehouse roofs and the north connector
  { x0: -40, x1: -5, z0: 22, z1: 30, ridge: 1 },
  { x0: 5, x1: 40, z0: 22, z1: 30, ridge: 1 },
];
const reachable = (p: MapPrimitive): (typeof REACHABLE_ROOFS)[number] | undefined =>
  !p.rotY ? REACHABLE_ROOFS.find((r) => Math.abs(p.pos[0] - (r.x0 + r.x1) / 2) < 0.05 && Math.abs(p.pos[2] - (r.z0 + r.z1) / 2) < 0.05 && Math.abs(p.size[0] - (r.x1 - r.x0)) < 0.05 && Math.abs(p.size[2] - (r.z1 - r.z0)) < 0.05) : undefined;

// ------------------------------------------------------------------ roofs

/**
 * Factory roofs on every building nobody stands on (all tops at 9 m, 2 m over the decks, so
 * out of reach): sawtooth north-light roofs on the long sheds, a monitor (raised clerestory on
 * a low gable) on the mid-sized ones, a hip on the square tower, a plain gable on the thin
 * ones. Everything stays inside the footprint (the cornice is the only overhang). A team's
 * building keeps its colour in the roof. Brick stacks on the pump house and the warehouse.
 */
function roofs(x: LargeCtx): void {
  const glass = x.mat(GLASS);
  const capM = x.mat(cap);
  const ironM = x.mat(iron);
  const glow = glowMaterial(HOT, 2.2);
  const brick = worldMaterial(LOOKS.brick, '#7e4a3a');
  for (const p of buildings(x)) {
    const k = x.cls(p);
    const roofM = x.mat(ROOF[k.team ?? 'neutral']);
    const b = x.batch(p);
    const top = p.pos[1] + p.size[1] / 2;
    const y0 = top + 0.12;
    const { L, S, yaw, P } = longFrame(p);
    const reach = reachable(p);
    if (reach) {
      // a reachable roof: one gable, eaves exactly on the footprint at the top, ridge on the axis
      const h = reach.ridge;
      b.add(roofM, place(profilePrism([[-S / 2, 0], [S / 2, 0], [0, h]], L), P(0, 0, top), yaw + 90));
      continue;
    }
    if (L >= 18 && S >= 6) {
      // sawtooth: teeth along the long side, each with an upright glazed face
      const n = Math.max(2, Math.round((L - 0.8) / 3.8));
      const pitch = (L - 0.8) / n;
      const th = 1.7;
      const ext = S - 0.7;
      for (let i = 0; i < n; i++) {
        const u = -L / 2 + 0.4 + (i + 0.5) * pitch;
        b.add(roofM, place(profilePrism([[-pitch / 2, 0], [pitch / 2, 0], [-pitch / 2, th]], ext), P(u, 0, y0), yaw));
        b.add(glass, place(chamferBox(0.06, th - 0.6, ext - 0.9, 0), P(u - pitch / 2 - 0.03, 0, y0 + 0.25 + (th - 0.6) / 2), yaw));
        // (the lamp stands clear of the glass on every side: flush faces flicker)
        b.add(glow, place(chamferBox(0.07, 0.12, ext - 0.96, 0), P(u - pitch / 2 - 0.05, 0, y0 + 0.34), yaw));
        b.add(ironM, place(chamferBox(0.3, 0.14, ext + 0.1, 0), P(u - pitch / 2 + 0.1, 0, y0 + th), yaw));
      }
    } else if (S >= 6 && L >= 8) {
      // monitor: a low gable, a glazed clerestory on its ridge with its own small gable cap
      const gh = 0.8;
      b.add(roofM, place(profilePrism([[-(S / 2 - 0.3), 0], [S / 2 - 0.3, 0], [0, gh]], L - 0.6), P(0, 0, y0), yaw + 90));
      const mw = Math.max(2, S * 0.36);
      const ml = L - 2.6;
      const mh = 1.2;
      b.add(capM, place(chamferBox(ml, mh, mw, 0), P(0, 0, y0 + gh - 0.2 + mh / 2), yaw));
      for (const s of [-1, 1]) b.add(glass, place(chamferBox(ml - 0.6, 0.6, 0.05, 0), P(0, s * (mw / 2 + 0.02), y0 + gh - 0.2 + mh * 0.55), yaw));
      b.add(roofM, place(profilePrism([[-(mw / 2 + 0.3), 0], [mw / 2 + 0.3, 0], [0, 0.6]], ml + 0.4), P(0, 0, y0 + gh - 0.2 + mh), yaw + 90));
    } else if (S >= 5 && L / S < 1.6) {
      // hip: a pyramid on the square tower, a ventilator on its top
      const R = ((S - 0.6) / 2) * Math.SQRT2;
      b.add(roofM, place(finish(new THREE.ConeGeometry(R, 2, 4, 1), { lift: false }), [p.pos[0], y0 + 1, p.pos[2]], (p.rotY ?? 0) + 45));
      b.add(capM, place(cylinder(0.5, 0.5, 0.8, 12), [p.pos[0], y0 + 2.2, p.pos[2]]));
      b.add(ironM, place(cylinder(0.75, 0.75, 0.14, 12), [p.pos[0], y0 + 2.65, p.pos[2]]));
    } else {
      // gable (thin buildings), vents along the ridge
      const gh = Math.min(1.8, S * 0.38);
      b.add(roofM, place(profilePrism([[-(S / 2 - 0.3), 0], [S / 2 - 0.3, 0], [0, gh]], L - 0.6), P(0, 0, y0), yaw + 90));
      const nv = Math.max(1, Math.floor((L - 2) / 5));
      for (let i = 0; i < nv; i++) b.add(capM, place(chamferBox(1.1, 0.7, 0.9, 0), P(-L / 2 + 1 + ((i + 0.5) / nv) * (L - 2), 0, y0 + gh + 0.1), yaw));
    }
    // stacks: the pump house (over the cut) and the warehouse on the dock
    const stacks = p.pos[1] - p.size[1] / 2 < -0.5 ? [L / 2 - 3] : L >= 30 && p.pos[0] > 40 ? [-L / 2 + 5, L / 2 - 8] : [];
    for (const u of stacks) {
      const r = 0.9;
      const h = 12;
      const q = P(u, 0, y0);
      b.add(brick, place(cylinder(r, r, h, 14), [q[0], y0 + h / 2, q[2]]));
      for (const t of [0.5, 0.97]) b.add(ironM, place(cylinder(r + 0.12, r + 0.12, 0.35, 14), [q[0], y0 + h * t, q[2]]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(q[0], y0 + h + 0.3, q[2]), vel: new THREE.Vector3(0.5, 2, 0.2), spread: 0.6, rate: 0.9 * x.c.density + 0.3, life: 9, size: [1.8, 7] });
    }
  }
}

// ------------------------------------------------------------------ facades

/**
 * The side of a building, not a slab: a band of tall steel windows (dark glass, mullions, stone
 * sill and lintel) in every pilaster bay above 5 m, out of reach; on each long face that has
 * street in front, one roller-shutter door (ribbed shutter, steel jambs, a striped lintel, a
 * lamp above at 4.7 m). Everything within 0.25 m of the wall. Team buildings (the baffles)
 * keep their plain team cladding.
 */
function facades(x: LargeCtx): void {
  const frame = x.mat(cap);
  const glass = x.mat(GLASS);
  const stoneM = x.mat(stone);
  const ironM = x.mat(iron);
  const stripeM = x.mat(stripe);
  const shutter = x.mat(SHUTTER);
  const bracket = x.mat(strap);
  const glow = glowMaterial(HOT, 2.2);
  const bulb = glowMaterial(KIT.lamp, 4);
  for (const p of buildings(x)) {
    if (x.cls(p).team) continue;
    const b = x.batch(p);
    const bottom = p.pos[1] - p.size[1] / 2;
    const top = p.pos[1] + p.size[1] / 2;
    for (const f of boxFaces(p)) {
      const t: XZ = [-f.n[1], f.n[0]];
      const pt = (u: number, out: number): XZ => [f.c[0] + t[0] * u + f.n[0] * out, f.c[1] + t[1] * u + f.n[1] * out];
      const W = (u: number, out: number, y: number): V3 => {
        const q = pt(u, out);
        return [q[0], y, q[1]];
      };
      const yaw = yawToward(f.n);
      const k = Math.max(1, Math.floor(f.len / 6));
      const bay = f.len / k;
      const doorBay = f.len >= 12 ? Math.floor(k / 2) : -1;
      let lit = 0;
      for (let j = 0; j < k; j++) {
        const u = -f.len / 2 + (j + 0.5) * bay;
        const ww = Math.min(2.6, bay - 1.8);
        if (ww < 1.2) continue;
        // windows 5.1 .. 7.5 m
        const wy = 6.3;
        const wh = 2.4;
        const free = [-ww / 2 - 0.3, 0, ww / 2 + 0.3].every((du) => inBounds(x, pt(u + du, 0.6)) && [5, 6.5, 7.8].every((y) => clearAt(x, p, pt(u + du, 0.6), y)));
        if (free && top >= 8.5) {
          b.add(frame, place(chamferBox(ww + 0.3, wh + 0.3, 0.14, 0), W(u, 0.07, wy), yaw));
          b.add(glass, place(chamferBox(ww, wh, 0.05, 0), W(u, 0.15, wy), yaw));
          b.add(frame, place(chamferBox(0.1, wh, 0.06, 0), W(u, 0.18, wy), yaw));
          if (lit++ % 3 === 1) b.add(glow, place(chamferBox(ww - 0.2, 0.14, 0.04, 0), W(u, 0.18, wy - wh / 2 + 0.2), yaw));
          b.add(stoneM, place(chamferBox(ww + 0.5, 0.16, 0.3, 0), W(u, 0.15, wy - wh / 2 - 0.23), yaw));
          b.add(stoneM, place(chamferBox(ww + 0.5, 0.3, 0.12, 0), W(u, 0.06, wy + wh / 2 + 0.3), yaw));
        }
        if (j !== doorBay || bottom > 0.3) continue;
        const sw = Math.min(4.2, bay - 1.4);
        const street = [-sw / 2, 0, sw / 2].every((du) => inBounds(x, pt(u + du, 1.2)) && floorAt(x, pt(u + du, 1.4), 0) && [1, 3.5].every((y) => clearAt(x, p, pt(u + du, 0.6), y)));
        if (!street || sw < 3) continue;
        b.add(shutter, place(chamferBox(sw, 4, 0.08, 0), W(u, 0.05, 2), yaw));
        for (let r = 0; r < 3; r++) b.add(ironM, place(chamferBox(sw, 0.06, 0.04, 0), W(u, 0.1, 0.9 + r * 1.1), yaw));
        for (const s of [-1, 1]) b.add(ironM, place(chamferBox(0.35, 4.4, 0.24, 0), W(u + s * (sw / 2 + 0.17), 0.12, 2.2), yaw));
        // (the lintel stripe stands proud of the posts it spans, not flush with them)
        b.add(stripeM, place(chamferBox(sw + 0.76, 0.44, 0.28, 0), W(u, 0.14, 4.2), yaw));
        b.add(bracket, place(chamferBox(0.14, 0.14, 0.55, 0), W(u, 0.3, 4.9), yaw));
        b.add(bracket, place(cylinder(0.12, 0.28, 0.22, 10, true), W(u, 0.55, 4.8), yaw));
        b.add(bulb, place(new THREE.SphereGeometry(0.12, 6, 4), W(u, 0.55, 4.7)));
      }
    }
  }
}

// ------------------------------------------------------------------ openings

/**
 * Door and window frames in the team buildings' walls (the Casting Hall, the Pattern shop, the
 * base yards), found from the gaps between wall pieces on one line: steel jambs with striped
 * corner guards beside a door, a header on the slab face over it where the slab ends flush;
 * gate piers with a stone cap and a lamp where nothing is above (the yards); a stone sill,
 * jambs and a lintel band round a window. Nothing enters a gap; nothing stands out more than
 * 0.25 m from the wall below 4 m.
 */
function openings(x: LargeCtx): void {
  const jambM = x.mat(iron);
  const guard = x.mat(stripe);
  const stoneM = x.mat(stone);
  const capM = x.mat(cap);
  const bulb = glowMaterial(KIT.lamp, 4);
  type Seg = { p: MapPrimitive; a: number; b: number; bottom: number; top: number };
  const lines = new Map<string, { alongX: boolean; c: number; th: number; segs: Seg[] }>();
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || p.rotY || !k.team || !['wall', 'parapet', 'screen'].includes(k.role)) continue;
    const [sx, h, sz] = p.size;
    if (Math.min(sx, sz) > 1.5) continue;
    const alongX = sx > sz;
    const c = alongX ? p.pos[2] : p.pos[0];
    const key = `${alongX ? 'x' : 'z'}${c.toFixed(2)}`;
    const m = alongX ? p.pos[0] : p.pos[2];
    const len = alongX ? sx : sz;
    const line = lines.get(key) ?? { alongX, c, th: alongX ? sz : sx, segs: [] };
    line.segs.push({ p, a: m - len / 2, b: m + len / 2, bottom: p.pos[1] - h / 2, top: p.pos[1] + h / 2 });
    lines.set(key, line);
  }
  for (const { alongX, c, th, segs } of lines.values()) {
    const full = segs.filter((s) => s.bottom <= 0.2 && s.top >= 4).sort((s, q) => s.a - q.a);
    const yaw = alongX ? 0 : 90;
    const W = (m: number, y: number, off = 0): V3 => (alongX ? [m, y, c + off] : [c + off, y, m]);
    for (let i = 0; i + 1 < full.length; i++) {
      const A = full[i]!;
      const Bq = full[i + 1]!;
      const g0 = A.b;
      const g1 = Bq.a;
      const gap = g1 - g0;
      if (gap < 2 || gap > 14) continue;
      const b = x.batch(A.p);
      const H = Math.min(A.top, Bq.top);
      const sill = segs.find((s) => s.bottom <= 0.2 && s.top <= 1.6 && s.a <= g0 + 0.01 && s.b >= g1 - 0.01);
      const lintel = segs.find((s) => s.bottom >= 3 && s.a <= g0 + 0.01 && s.b >= g1 - 0.01);
      const gm = (g0 + g1) / 2;
      if (sill && lintel) {
        // window: sill ledge, jambs, lintel band
        b.add(stoneM, place(chamferBox(gap + 0.4, 0.14, th + 0.3, 0), W(gm, sill.top + 0.07), yaw));
        const jh = lintel.bottom - sill.top;
        // (jambs 2.5 cm into the gap and up off the sill, the lintel band 2.5 cm below the lintel:
        // a face flush with the wall's flickers)
        for (const [m, s] of [[g0, -1], [g1, 1]] as const) b.add(capM, place(chamferBox(0.3, jh - 0.03, th + 0.24, 0), W(m + s * 0.125, sill.top + 0.03 + (jh - 0.03) / 2), yaw));
        b.add(stoneM, place(chamferBox(gap + 0.6, 0.3, th + 0.2, 0), W(gm, lintel.bottom + 0.125), yaw));
        continue;
      }
      if (sill || lintel) continue;
      // a door: is there a slab over it?
      const mid = W(gm, H + 0.5);
      const over = x.a.solids.find((s) => s.bottom <= H + 0.1 && s.top >= H + 0.5 && insidePiece(s, mid[0], mid[2]));
      if (!over && H <= 7) {
        // gate piers on the yard walls
        for (const [m, s] of [[g0, -1], [g1, 1]] as const) {
          const pm = m + s * 0.425; // (2.5 cm into the gap: not flush with the wall's end)
          b.add(jambM, place(chamferBox(0.9, H + 0.9, th + 0.5, 0), W(pm, (H + 0.9) / 2), yaw));
          b.add(guard, place(chamferBox(0.94, 1.1, th + 0.54, 0), W(pm, 0.55), yaw));
          b.add(stoneM, place(chamferBox(1.2, 0.3, th + 0.8, 0), W(pm, H + 1.05), yaw));
          b.add(bulb, place(new THREE.SphereGeometry(0.2, 6, 4), W(pm, H + 1.42)));
        }
        continue;
      }
      for (const [m, s] of [[g0, -1], [g1, 1]] as const) {
        const pm = m + s * 0.275; // (2.5 cm into the gap and up past the wall top: not flush with the wall)
        b.add(jambM, place(chamferBox(0.6, H + 0.03, th + 0.44, 0), W(pm, (H + 0.03) / 2), yaw));
        b.add(guard, place(chamferBox(0.64, 1.1, th + 0.5, 0), W(pm, 0.55), yaw));
      }
      if (!over) continue;
      for (const s of [-1, 1]) {
        const beyond = W(gm, H + 0.5, s * (th / 2 + 0.3));
        if (insidePiece(over, beyond[0], beyond[2])) continue; // the slab runs on past this face
        b.add(capM, place(chamferBox(gap + 1.2, 0.6, 0.16, 0), W(gm, H + 0.36, s * (th / 2 + 0.08)), yaw));
      }
    }
  }
}

// ------------------------------------------------------------------ rooms and tunnels

/**
 * What tells you where you are under a ceiling. Every covered place but the Casting Hall (which
 * already has it) gets glow strips along both sides of its ceiling. Rooms with walls get a steel
 * dado band; the sunk tunnels a striped band under the ceiling, caged lamps on their walls and
 * striped portal plates where the ceiling ends. Then one feature each: the Pattern shop a big
 * brass gear on its inner wall; the pump house a pump volute and valve wheel on the cut's walls;
 * the Furnace passage furnace doors glowing in both walls; both gatehouse passages striped
 * portal jambs at their mouths.
 */
function rooms(x: LargeCtx): void {
  const strip = glowMaterial(KIT.lamp, 2.4);
  const bulb = glowMaterial(KIT.lamp, 4);
  const ironM = x.mat(iron);
  const stripeM = x.mat(stripe);
  const brass = x.mat(BRASS);
  const pumpM = x.mat(PUMP);
  const valveM = x.mat(VALVE);
  const hot = glowMaterial(HOT, 2.6);
  const solids = x.a.solids;
  const ceilingAt = (q: XZ, y: number): Piece | undefined => solids.find((s) => Math.abs(s.bottom - y) < 0.3 && insidePiece(s, q[0], q[1], -0.3));
  for (const r of x.a.map.interiors ?? []) {
    if (r.name === 'Casting hall') continue;
    const base = r.base ?? 0;
    const ceil = r.top;
    const [x0, z0] = r.min;
    const [x1, z1] = r.max;
    const w = x1 - x0;
    const d = z1 - z0;
    const alongX = w >= d;
    const L = alongX ? w : d;
    const sunk = base < -2;
    // glow strips along both long sides of the ceiling, in 3 m pieces where a ceiling is overhead
    const segs = Math.max(1, Math.round((L - 2) / 3));
    for (const side of [-1, 1]) {
      const off = ((alongX ? d : w) / 2 - 1.3) * side;
      for (let k = 0; k < segs; k++) {
        const v = -(L - 2) / 2 + ((k + 0.5) / segs) * (L - 2);
        const q: XZ = alongX ? [(x0 + x1) / 2 + v, (z0 + z1) / 2 + off] : [(x0 + x1) / 2 + off, (z0 + z1) / 2 + v];
        const over = ceilingAt(q, ceil);
        if (!over) continue;
        const sl = (L - 2) / segs - 0.5;
        x.batch(over.prim).add(strip, place(chamferBox(alongX ? sl : 0.3, 0.1, alongX ? 0.3 : sl, 0), [q[0], ceil - 0.3, q[1]]));
      }
    }
    // the room's walls: faces of solids that face into the rect, from its floor up past head height
    for (const s of solids) {
      if (s.prim.kind !== 'box' || s.prim.rotY || s.bottom > base + 0.5 || s.top < base + 3.5) continue;
      for (const f of boxFaces(s.prim)) {
        const t: XZ = [-f.n[1], f.n[0]];
        // the part of the face inside the rect
        let lo = Infinity;
        let hi = -Infinity;
        for (let u = -f.len / 2 + 0.25; u <= f.len / 2 - 0.25; u += 0.5) {
          const q: XZ = [f.c[0] + t[0] * u + f.n[0] * 0.6, f.c[1] + t[1] * u + f.n[1] * 0.6];
          if (q[0] < x0 || q[0] > x1 || q[1] < z0 || q[1] > z1 || !ceilingAt(q, ceil) || !clearAt(x, s.prim, q, base + 1.5)) continue;
          lo = Math.min(lo, u - 0.25);
          hi = Math.max(hi, u + 0.25);
        }
        const len = hi - lo;
        if (len < 2) continue;
        const um = (lo + hi) / 2;
        const W = (u: number, out: number, y: number): V3 => [f.c[0] + t[0] * u + f.n[0] * out, y, f.c[1] + t[1] * u + f.n[1] * out];
        const yaw = yawToward(f.n);
        const b = x.batch(s.prim);
        if (sunk) {
          // striped band under the ceiling, caged lamps along the wall (above 4 m)
          b.add(stripeM, place(chamferBox(len, 0.4, 0.1, 0), W(um, 0.42, ceil - 0.55), yaw));
          const nl = Math.max(1, Math.round(len / 7));
          for (let i = 0; i < nl; i++) {
            const u = lo + ((i + 0.5) / nl) * len;
            b.add(ironM, place(chamferBox(0.8, 0.45, 0.28, 0), W(u, 0.5, base + 4.4), yaw));
            b.add(bulb, place(chamferBox(0.6, 0.22, 0.1, 0), W(u, 0.66, base + 4.4), yaw));
          }
        } else {
          b.add(ironM, place(chamferBox(len, 0.35, 0.08, 0), W(um, 0.04, base + 1.15), yaw));
        }
        // features
        if (r.name === 'Pattern shop' && s.prim.size[0] <= 1.5 && s.prim.size[2] >= 6 && s.prim.size[2] <= 8) gear(b, brass, ironM, W(um, 0, base + 3.2), f.n);
        if (r.name === 'Furnace passage' && len >= 6) {
          for (const du of [-2.2, 2.2]) {
            b.add(ironM, place(chamferBox(2, 1.6, 0.2, 0), W(um + du, 0.1, base + 1.6), yaw));
            b.add(hot, place(chamferBox(1.5, 1, 0.06, 0), W(um + du, 0.22, base + 1.5), yaw));
          }
        }
        if (r.name === 'Pump house' && len >= 6) {
          // a pump volute high on the wall (its foot above 4 m), its pipe into the ceiling; a valve wheel low and flat
          const pv = W(um - 1.5, 0.55, base + 5);
          b.add(pumpM, place(cylinder(1, 1, 0.9, 18), pv, yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
          b.add(pumpM, place(cylinder(0.35, 0.35, ceil - base - 5, 10), W(um - 1.5, 0.55, (base + 5 + ceil) / 2), yaw));
          b.add(valveM, place(finish(new THREE.TorusGeometry(0.55, 0.07, 6, 18), { lift: false }), W(um + 2, 0.12, base + 1.8), yaw));
          b.add(valveM, place(chamferBox(1.1, 0.08, 0.06, 0), W(um + 2, 0.12, base + 1.8), yaw));
          b.add(valveM, place(chamferBox(0.08, 1.1, 0.06, 0), W(um + 2, 0.12, base + 1.8), yaw));
          b.add(ironM, place(cylinder(0.18, 0.18, 0.24, 10), W(um + 2, 0.08, base + 1.8), yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
        }
      }
    }
    // portal plates: striped bands on the ceiling's faces where it ends over a sunk floor
    if (sunk) {
      for (const s of solids) {
        if (s.prim.kind !== 'box' || Math.abs(s.bottom - ceil) > 0.3) continue;
        if (s.cx + s.hx < x0 || s.cx - s.hx > x1 || s.cz + s.hz < z0 || s.cz - s.hz > z1) continue;
        for (const f of boxFaces(s.prim)) {
          const q: XZ = [f.c[0] + f.n[0] * 1.2, f.c[1] + f.n[1] * 1.2];
          if (!clearAt(x, null, q, base + 1.5) || ceilingAt(q, ceil) || !inBounds(x, q)) continue;
          const yaw = yawToward(f.n);
          const len = Math.min(f.len, alongX ? d : w) - 0.2;
          x.batch(s.prim).add(stripeM, place(chamferBox(len, 0.6, 0.06, 0), [f.c[0] + f.n[0] * 0.03, ceil + 0.32, f.c[1] + f.n[1] * 0.03], yaw));
        }
      }
    }
    // gatehouse passages: striped jambs on the building faces at both mouths
    if (/passage/i.test(r.name ?? '') && !sunk) {
      for (const end of [-1, 1]) {
        const ex = alongX ? (end < 0 ? x0 : x1) : 0;
        const ez = alongX ? 0 : end < 0 ? z0 : z1;
        for (const side of [-1, 1]) {
          const q: XZ = alongX ? [ex - end * 0.5, side < 0 ? z0 - 0.35 : z1 + 0.35] : [side < 0 ? x0 - 0.35 : x1 + 0.35, ez - end * 0.5];
          const host = solids.find((s) => s.bottom <= base + 0.2 && s.top >= ceil && insidePiece(s, q[0], q[1]));
          if (!host) continue;
          const n: XZ = alongX ? [end, 0] : [0, end];
          const p: V3 = alongX ? [ex + end * 0.1, base + ceil / 2, q[1]] : [q[0], base + ceil / 2, ez + end * 0.1];
          x.batch(host.prim).add(stripeM, place(chamferBox(0.7, ceil - base, 0.2, 0), p, yawToward(n)));
        }
      }
    }
  }
}

/** The Pattern shop's sign: a big brass gear on a wall (hub, rim, ten teeth), 0.26 m deep. */
function gear(b: Batch, brass: THREE.Material, ironM: THREE.Material, c: V3, n: XZ): void {
  const yaw = yawToward(n);
  const up = new THREE.Euler(Math.PI / 2, 0, 0);
  const W = (lx: number, ly: number, out: number): V3 => [c[0] + n[1] * lx + n[0] * out, c[1] + ly, c[2] - n[0] * lx + n[1] * out];
  b.add(brass, place(cylinder(1.5, 1.5, 0.16, 28), W(0, 0, 0.08), yaw, up));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.add(brass, place(chamferBox(0.5, 0.42, 0.16, 0), W(Math.sin(a) * 1.62, Math.cos(a) * 1.62, 0.08), yaw, new THREE.Euler(0, 0, -a)));
  }
  b.add(ironM, place(cylinder(0.5, 0.5, 0.26, 12), W(0, 0, 0.13), yaw, up));
}

// ------------------------------------------------------------------ plant on the out-of-bounds masses

/**
 * The out-of-bounds masses (12 m) carry plant on top, so the outline reads as the works going
 * on past the arena: furnace houses with gable roofs and a glowing door toward the arena, tank
 * pairs with cone tops, hoppers on legs, a pipe rack along the back, brick stacks. Irregular
 * heights (16 to 36 m) break the skyline; the faces toward the arena stay the plain wall with
 * the engine's pilasters, lamps and foot line. Nothing sticks out past the arena wall.
 */
function plant(x: LargeCtx): void {
  const R = rng(0x51a6);
  const b = x.c.near;
  const B = x.a.map.bounds;
  const brickA = x.mat({ look: LOOKS.brick, color: '#7a4a3a' });
  const brickB = x.mat({ look: LOOKS.brick, color: '#6a4236' });
  const stackM = worldMaterial(LOOKS.brick, '#7e4a3a');
  const roofM = x.mat(ROOF.neutral);
  const rust = x.mat(RUST);
  const tank = x.mat(TANK);
  const ironM = x.mat(iron);
  const capM = x.mat(cap);
  const glass = x.mat(GLASS);
  const pipeA = x.mat({ paint: KIT.pipe, rough: 0.45 });
  const pipeB = x.mat({ paint: KIT.pipe2, rough: 0.45 });
  const hot = glowMaterial(HOT, 2.6);
  const inside = (q: V3, r: number): boolean => q[0] - r > B.minX - 0.5 && q[0] + r < B.maxX + 0.5 && q[2] - r > B.minZ - 0.5 && q[2] + r < B.maxZ + 0.5;
  const centre: XZ = [(B.minX + B.maxX) / 2, (B.minZ + B.maxZ) / 2];
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || x.cls(p).role !== 'outOfBounds') continue;
    const top = p.pos[1] + p.size[1] / 2;
    const { L, S, yaw, P } = longFrame(p);
    // the side across (v) that faces the arena's middle
    const o = P(0, 0, 0);
    const o1 = P(0, 1, 0);
    const front = (centre[0] - o[0]) * (o1[0] - o[0]) + (centre[1] - o[2]) * (o1[2] - o[2]) >= 0 ? 1 : -1;
    const back = -front;
    const wide = S >= 9;
    const vf = wide ? front * 1 : front * 0.6;
    // pipe rack along the back
    const vr = back * (S / 2 - 0.9);
    let u0 = Infinity;
    let u1 = -Infinity;
    for (let u = -L / 2 + 1; u <= L / 2 - 1; u += 1) if (inside(P(u, vr, top), 0.6)) {
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
    }
    if (u1 - u0 >= 6) {
      const np = Math.max(1, Math.round((u1 - u0) / 6));
      for (let i = 0; i <= np; i++) {
        const u = u0 + (i / np) * (u1 - u0);
        b.add(ironM, place(chamferBox(0.3, 3.6, 0.3, 0), P(u, vr, top + 1.8), yaw));
        b.add(ironM, place(chamferBox(0.25, 0.25, 1.4, 0), P(u, vr, top + 3.0), yaw));
      }
      for (const [dv, y, r, m] of [[-0.4, 3.35, 0.32, pipeA], [0.4, 3.35, 0.24, pipeB], [0, 3.9, 0.2, pipeB]] as const) b.add(m, pipe(P(u0, vr + dv, top + y), P(u1, vr + dv, top + y), r, 10));
    }
    // features along the long side
    let u = -L / 2 + 1.2;
    while (u < L / 2 - 2) {
      const kind = R();
      if (kind < 0.12) {
        u += 2 + R() * 3;
        continue;
      }
      if (kind < 0.45 && wide) {
        // furnace house
        const w = 8 + R() * 5;
        const dd = Math.min(S - 3, 8);
        const hh = 4.5 + R() * 3.5;
        const c = P(u + w / 2, vf - front * 0.6, top);
        if (inside(c, Math.max(w, dd) / 2) && u + w < L / 2 - 1) {
          b.add(R() < 0.5 ? brickA : brickB, place(chamferBox(w, hh, dd, 0), [c[0], top + hh / 2, c[2]], yaw));
          b.add(roofM, place(profilePrism([[-dd / 2 - 0.3, 0], [dd / 2 + 0.3, 0], [0, 1.8]], w + 0.4), [c[0], top + hh, c[2]], yaw + 90));
          const fq = P(u + w / 2, vf - front * 0.6 + front * (dd / 2 + 0.05), top);
          b.add(ironM, place(chamferBox(2.6, 2.4, 0.2, 0), [fq[0], top + 1.3, fq[2]], yaw + (front > 0 ? 0 : 180)));
          b.add(hot, place(chamferBox(1.9, 1.6, 0.08, 0), [fq[0] + (fq[0] - c[0]) * 0.02, top + 1.2, fq[2] + (fq[2] - c[2]) * 0.02], yaw + (front > 0 ? 0 : 180)));
          b.add(glass, place(chamferBox(w * 0.8, 0.7, 0.06, 0), [fq[0], top + hh - 1, fq[2]], yaw + (front > 0 ? 0 : 180)));
          u += w + 1.5;
          continue;
        }
      }
      if (kind < 0.75) {
        // a pair of tanks (one on narrow masses)
        const rr = Math.min(2.6, S / 2 - 1.3) * (0.75 + 0.25 * R());
        const n = wide ? 2 : 1;
        let placed = false;
        for (let i = 0; i < n; i++) {
          const h = 5 + R() * 5;
          const c = P(u + rr + i * (rr * 2 + 0.8), wide ? vf - front * 0.8 + (i ? front * 1.2 : 0) : vf * 0.4, top);
          if (!inside(c, rr) || u + rr * 2 * (i + 1) > L / 2 - 1) continue;
          placed = true;
          const m = R() < 0.5 ? rust : tank;
          b.add(m, place(cylinder(rr, rr, h, 12, true), [c[0], top + h / 2, c[2]]));
          b.add(capM, place(cylinder(0.3, rr + 0.05, 1.1, 12), [c[0], top + h + 0.55, c[2]]));
          for (const t of [0.5]) b.add(ironM, place(cylinder(rr + 0.06, rr + 0.06, 0.2, 12, true), [c[0], top + h * t, c[2]]));
        }
        u += placed ? n * (rr * 2 + 0.8) + 1 : 2;
        continue;
      }
      // hopper on legs
      const c = P(u + 2.2, wide ? vf : vf * 0.4, top);
      if (inside(c, 2.2) && u + 4.4 < L / 2 - 1) {
        for (const [lx, lz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]] as const) b.add(ironM, place(chamferBox(0.35, 3.8, 0.35, 0), [c[0] + lx, top + 1.9, c[2] + lz], (p.rotY ?? 0)));
        b.add(tank, place(chamferBox(3.6, 2.8, 3.6, 0), [c[0], top + 5.2, c[2]], p.rotY ?? 0));
        const cone = new THREE.ConeGeometry(2.4, 1.6, 4, 1);
        cone.rotateX(Math.PI);
        b.add(tank, place(finish(cone, { lift: false }), [c[0], top + 3.0, c[2]], (p.rotY ?? 0) + 45));
        b.add(pipeB, pipe([c[0], top + 2.3, c[2]], [c[0], top + 0.4, c[2]], 0.3, 8));
        b.add(capM, place(chamferBox(3.8, 0.25, 3.8, 0), [c[0], top + 6.7, c[2]], p.rotY ?? 0));
      }
      u += 5.4;
    }
    // stacks: two on the long masses, one on the mid ones
    const ns = L >= 40 ? 2 : L >= 18 ? 1 : 0;
    for (let i = 0; i < ns; i++) {
      const su = -L / 2 + ((i + 0.5 + (R() - 0.5) * 0.4) / ns) * L;
      const c = P(su, wide ? back * (S / 2 - 2.6) : 0, top);
      const r = 1.1 + R() * 0.4;
      if (!inside(c, r + 0.2)) continue;
      const h = 16 + R() * 8;
      b.add(stackM, place(cylinder(r, r, h, 12, true), [c[0], top + h / 2, c[2]]));
      for (const t of [0.15, 0.55, 0.97]) b.add(ironM, place(cylinder(r + 0.14, r + 0.14, 0.45, 12, true), [c[0], top + h * t, c[2]]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(c[0], top + h + 0.4, c[2]), vel: new THREE.Vector3(0.6, 2.2, 0.3), spread: 0.8, rate: 1.4 * x.c.density + 0.4, life: 9, size: [2.5, 9] });
    }
  }
}

// ------------------------------------------------------------------ backdrop

/**
 * Beyond the walls (unlit, no shadows): the Foundry's factory halls with sawtooth roofs and lit
 * window bands and the cooling towers on the horizon (as backdrops.ts foundryBackdrop), and in
 * the near ring, instead of plain silos, plant: tank groups joined by a pipe, furnace blocks
 * with a monitor roof and a stack, hoppers on legs with a conveyor up to them.
 */
function ironworksBackdrop(x: LargeCtx, sc: number): void {
  const c = x.c;
  const R = rng(0xf0a2);
  const T = (style: string, color: string): THREE.MeshStandardMaterial => worldMaterial(surfaceFor(style, x.a.theme), color);
  const brick = T('brick', '#9c5a40');
  const brick2 = T('brick', '#7e4a3a');
  const roof = T('panel', '#4f5a63');
  const iron2 = T('metal', '#5c524c');
  const rust = T('metal', '#a4553a');
  const tex = windowsTexture('#ffc477', 11, 8, 3);
  const warmWin = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 1.6, roughness: 0.8 });
  const y0 = x.a.floorY;
  const range = (lo: number, hi: number): number => lo + (hi - lo) * R();
  const bnd = x.a.map.bounds;
  const bays = x.a.solids.filter((p) => p.cx < bnd.minX - 1.5 || p.cx > bnd.maxX + 1.5 || p.cz < bnd.minZ - 1.5 || p.cz > bnd.maxZ + 1.5);
  const ring = (margin: number, step: number, jitter: number): { x: number; z: number; n: XZ }[] => {
    const out: { x: number; z: number; n: XZ }[] = [];
    const [ax, bx, az, bz] = [bnd.minX - margin, bnd.maxX + margin, bnd.minZ - margin, bnd.maxZ + margin];
    const sides: { a: XZ; b: XZ; n: XZ }[] = [
      { a: [ax, az], b: [bx, az], n: [0, 1] },
      { a: [bx, az], b: [bx, bz], n: [-1, 0] },
      { a: [bx, bz], b: [ax, bz], n: [0, -1] },
      { a: [ax, bz], b: [ax, az], n: [1, 0] },
    ];
    for (const s of sides) {
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      const n = Math.max(1, Math.round(len / step));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5 + (R() - 0.5) * jitter) / n;
        out.push({ x: s.a[0] + (s.b[0] - s.a[0]) * t, z: s.a[1] + (s.b[1] - s.a[1]) * t, n: s.n });
      }
    }
    return out.filter((s) => !bays.some((p) => Math.abs(s.x - p.cx) < p.hx + 6 && Math.abs(s.z - p.cz) < p.hz + 6));
  };
  // mid ring: factory halls with sawtooth roofs and window bands
  for (const s of ring(16 * sc, 22 * sc, 0.5)) {
    const w = range(14, 22) * sc;
    const h = range(9, 15) * sc;
    const d = range(9, 13) * sc;
    const yaw = yawToward(s.n);
    const bx = s.x - s.n[0] * (d / 2 + range(0, 8) * sc);
    const bz = s.z - s.n[1] * (d / 2 + range(0, 8) * sc);
    c.far.add(R() < 0.5 ? brick : brick2, place(chamferBox(w, h, d, 0), [bx, y0 + h / 2, bz], yaw));
    const teeth = Math.max(2, Math.round(w / 5));
    const tw = w / teeth;
    for (let i = 0; i < teeth; i++) {
      const lx = -w / 2 + (i + 0.5) * tw;
      const ox = Math.cos((yaw * Math.PI) / 180) * lx;
      const oz = -Math.sin((yaw * Math.PI) / 180) * lx;
      c.far.add(roof, place(profilePrism([[-tw / 2, 0], [tw / 2, 0], [-tw / 2, 2.2 * sc]], d), [bx + ox, y0 + h, bz + oz], yaw));
    }
    const [wx, wz] = [bx + s.n[0] * (d / 2 + 0.05), bz + s.n[1] * (d / 2 + 0.05)];
    c.far.add(warmWin, place(wallQuad(w * 0.8, h * 0.35, [0, 0, w / 6, 1]), [wx, y0 + h * 0.62, wz], yaw));
    if (R() < 0.55) {
      const ch = range(10, 18) * sc;
      const r = range(0.9, 1.4) * sc;
      const cx = bx + range(-w / 3, w / 3) * Math.cos((yaw * Math.PI) / 180);
      const cz = bz - range(-w / 3, w / 3) * Math.sin((yaw * Math.PI) / 180);
      c.far.add(brick2, place(cylinder(r, r, ch, 14), [cx, y0 + h + ch / 2, cz]));
      for (const t of [0.35, 0.7, 0.98]) c.far.add(iron2, place(cylinder(r + 0.12, r + 0.12, 0.4, 14), [cx, y0 + h + ch * t, cz]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(cx, y0 + h + ch + 0.4, cz), vel: new THREE.Vector3(0.6, 2.2, 0.3), spread: 0.8, rate: 2.2 * c.density + 0.6, life: 9, size: [2.5, 9] });
    }
  }
  // near ring: plant just behind the walls, peeking over them
  for (const s of ring(5 * sc, 14 * sc, 0.8)) {
    const k = R();
    if (k < 0.25) continue;
    const yaw = yawToward(s.n);
    const t: XZ = [s.n[1], -s.n[0]];
    const out = range(0, 2);
    const at2 = (lx: number, back: number): XZ => [s.x - s.n[0] * (back + out) + t[0] * lx, s.z - s.n[1] * (back + out) + t[1] * lx];
    if (k < 0.55) {
      // tank group: two or three tanks of different sizes, joined by a pipe
      const n = 2 + (R() < 0.4 ? 1 : 0);
      let lx = -((n - 1) * 5.5 * sc) / 2;
      let prev: V3 | null = null;
      for (let i = 0; i < n; i++) {
        const r = range(1.6, 2.6) * sc;
        const h = range(7, 13) * sc;
        const [qx, qz] = at2(lx, r + 0.5);
        const m = R() < 0.5 ? rust : iron2;
        c.far.add(m, place(cylinder(r, r, h, 12), [qx, y0 + h / 2, qz]));
        c.far.add(iron2, place(cylinder(0.25, r + 0.05, 1.4, 12), [qx, y0 + h + 0.7, qz]));
        for (let j = 1; j < 3; j++) c.far.add(iron2, place(cylinder(r + 0.06, r + 0.06, 0.2, 12), [qx, y0 + (h * j) / 3, qz]));
        const pq: V3 = [qx, y0 + h * 0.62, qz];
        if (prev) c.far.add(iron2, pipe(prev, [pq[0], prev[1], pq[2]], 0.3 * sc, 8));
        prev = pq;
        lx += 5.5 * sc;
      }
    } else if (k < 0.8) {
      // furnace block: brick, a monitor roof, a stack
      const w = range(9, 13) * sc;
      const d = range(5, 7) * sc;
      const h = range(8, 13) * sc;
      const [qx, qz] = at2(0, d / 2 + 0.5);
      c.far.add(R() < 0.5 ? brick : brick2, place(chamferBox(w, h, d, 0), [qx, y0 + h / 2, qz], yaw));
      c.far.add(roof, place(profilePrism([[-d / 2 - 0.3, 0], [d / 2 + 0.3, 0], [0, 1.4 * sc]], w + 0.4), [qx, y0 + h, qz], yaw + 90));
      c.far.add(roof, place(chamferBox(w * 0.7, 1.4 * sc, d * 0.35, 0), [qx, y0 + h + 1.4 * sc, qz], yaw));
      const [wx, wz] = [qx + s.n[0] * (d / 2 + 0.05), qz + s.n[1] * (d / 2 + 0.05)];
      c.far.add(warmWin, place(wallQuad(w * 0.7, h * 0.22, [0, 0, w / 6, 1]), [wx, y0 + h * 0.7, wz], yaw));
      const ch = range(12, 20) * sc;
      const r = range(0.9, 1.3) * sc;
      const [cx, cz] = at2(w * 0.3, d * 0.5 + 0.5);
      c.far.add(brick2, place(cylinder(r, r, ch, 14), [cx, y0 + h + ch / 2, cz]));
      for (const tt of [0.4, 0.98]) c.far.add(iron2, place(cylinder(r + 0.12, r + 0.12, 0.4, 14), [cx, y0 + h + ch * tt, cz]));
      x.fx.smoke.emitters.push({ pos: new THREE.Vector3(cx, y0 + h + ch + 0.4, cz), vel: new THREE.Vector3(0.6, 2.2, 0.3), spread: 0.8, rate: 1.4 * c.density + 0.4, life: 9, size: [2.5, 9] });
    } else {
      // hopper on legs with a conveyor rising to it along the wall
      const hs = 3.2 * sc;
      const lift = range(6, 9) * sc;
      const [qx, qz] = at2(0, hs / 2 + 1);
      for (const [a, bq] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) c.far.add(iron2, place(chamferBox(0.4, lift, 0.4, 0), [qx + a * (hs / 2 - 0.3), y0 + lift / 2, qz + bq * (hs / 2 - 0.3)]));
      c.far.add(rust, place(chamferBox(hs, hs * 0.9, hs, 0), [qx, y0 + lift + hs * 0.45, qz], yaw));
      const cone = new THREE.ConeGeometry(hs * 0.7, hs * 0.5, 4, 1);
      cone.rotateX(Math.PI);
      c.far.add(rust, place(finish(cone), [qx, y0 + lift - hs * 0.25, qz], yaw + 45));
      const [fx, fz] = at2(-12 * sc, hs / 2 + 1);
      const len = Math.hypot(fx - qx, fz - qz);
      const ang = Math.atan2(lift + hs * 0.8, len);
      const belt = chamferBox(Math.hypot(len, lift + hs * 0.8), 0.9, 1.4, 0.05);
      belt.rotateZ(ang);
      c.far.add(iron2, place(belt, [(fx + qx) / 2, y0 + (lift + hs * 0.8) / 2, (fz + qz) / 2], yaw));
    }
  }
  // cooling towers on the horizon
  for (const s of ring(70 * sc, 90 * sc, 0.4)) {
    if (R() < 0.35) continue;
    const pts: THREE.Vector2[] = [];
    const H = range(30, 45) * sc;
    const R0 = H * 0.42;
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push(new THREE.Vector2(R0 * (0.62 + 0.38 * Math.pow(Math.abs(t - 0.7) / 0.7, 1.6)), t * H));
    }
    c.far.add(T('concrete', '#b4a08c'), place(finish(new THREE.LatheGeometry(pts, 24)), [s.x - s.n[0] * 10, y0, s.z - s.n[1] * 10]));
    x.fx.smoke.emitters.push({ pos: new THREE.Vector3(s.x - s.n[0] * 10, y0 + H, s.z - s.n[1] * 10), vel: new THREE.Vector3(0.8, 2.5, 0), spread: 3, rate: 1.2 * c.density + 0.3, life: 12, size: [10, 26] });
  }
}

export default IRONWORKS;
