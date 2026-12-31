// Town: Wrenfield (`wrenfield2`), a small English market town on a bright morning. The second
// large-map theme (the Foundry's `ironworks` is the worked example).
//
// Readability (the blockout's colour coding, carried by surfaces and shapes):
//  - level by floor: the street is warm grey cobbles (paving and flagstones in the yards, grass
//    on the green, timber floors in the houses); the Culvert (-7 m) is a dark stone-lined drain
//    with a wet trickle down the middle and its puddle as water; roofs are slate, the bandstand
//    and the school terrace timber decking, the footbridge iron plate;
//  - team by trim, not by whole buildings: red's end has red bunting, awnings, banners and door
//    casings, blue's end blue; the base yards keep their team walls (red brick / blue paint);
//  - cover by shape and finish: 3 m screens are green timber hoardings with posters, 2.2 m low
//    cover dark timber, 1.2 m kerbs and roof rails pale stone coping (iron railings on the
//    footbridge and the bandstand); garden walls brick with coping;
//  - drop edges: a stone kerb on the culvert rim and a yellow line before every drop the street
//    robots use; ramps paved with white chevrons; lifts in yellow frames, pads with rings.
// Buildings: each enterable house has its own walls (the spec's pieceSurface): the Terrace red
// brick with painted shopfronts, the Wren & Anchor white plaster and black timber with a pub
// sign, St Wren's school stone with tall windows, the Coachworks dark brick with big doors, the
// Garage green corrugated iron with a forecourt. Inside: plaster walls, timber floors, a dado
// colour and a flat detail per room. The street masses get roofs, windows and a name board.
// Landmark: the clock tower. Wren hill is a park hill (grass, a retaining wall, trees on top).
//
// Cost: every finish is a shared material; colours merge into vertex tints (one draw call per
// surface look); window and facade details cast no shadow; all name boards are one atlas
// texture in one draw call (with the cutaway, so boards on house walls open with the room);
// no point lights; nothing per frame except chimney smoke and pollen.

import * as THREE from 'three';
import type { InteriorDef, MapPrimitive } from '../../../../../../shared/maps/types';
import { insidePiece, type MapAnalysis } from '../../../analysis';
import { CUTAWAY, farMaterial, glowMaterial, paintMaterial, worldMaterial } from '../../../materials';
import { Batch, cable, chamferBox, chamferCylinder, cylinder, finish, place, wallQuad, type V3 } from '../../../shapes';
import { canvasTexture, rng } from '../../../textures';
import { yawToward } from '../../context';
import type { LargeCtx } from '../engine';
import { boxFaces, outOfBoundsFaces, type PieceClass } from '../plan';
import { look, type Finish, type LargeThemeSpec, type Surface } from '../spec';

// ------------------------------------------------------------------ palette

const LOOKS = {
  /** 0.35 m setts. */
  cobble: look('tile', 1.4, 0.9, 0.03, '#857e72'),
  /** 0.8 m paving flags. */
  flag: look('tile', 3.2, 0.9, 0.03, '#938d80'),
  brick: look('brick', 2.4, 0.92, 0.06, '#7a5a4a'),
  /** Ashlar: big dressed stone blocks. */
  ashlar: look('brick', 5.2, 0.92, 0.06, '#9a9286'),
  rubble: look('rock', 4, 0.95, 0.1, '#7d766a'),
  render: look('concrete', 5, 0.93, 0.04, '#b9b2a4'),
  slate: look('shingle', 2.2, 0.82, 0.03, '#3e434b'),
  wood: look('wood', 1.8, 0.85, 0.04, '#5a4a3c'),
  iron: look('plate', 3, 0.55, 0.04, '#5a5e62'),
  corrugated: look('container', 2.4, 0.6, 0.04, '#7a7f84'),
  grass: look('grass', 3.4, 0.95, 0.02, '#5f7a40'),
  leaves: look('leaves', 2.4, 0.95, 0.1, '#3a5a2a'),
};

const S = (l: Surface['look'], color: string, plates?: [number, number]): Surface => ({ look: l, color, ...(plates ? { plates } : {}) });

const COL = {
  street: '#a39b8d',
  sunk: '#727469',
  roof: '#4e5560',
  deckWood: '#8a6a4a',
  iron: '#3f4a48',
  stone: '#cdc3ad',
  stoneDark: '#8e877a',
  red: '#a8483a',
  blue: '#4f6f9f',
  hoarding: '#4d6b4a',
  timber: '#5b4330',
  grass: '#6f9a48',
  hedge: '#3f6e34',
  backs: '#8a5a48',
  perimeter: '#9a9282',
} as const;

const KIT = { metal: '#4a4f52', dark: '#2a2826', trim: '#f2ede2', accent: '#ffcf4a', pipe: '#3a3d40', pipe2: '#6a6e72', lamp: '#ffe2a8', wallCap: '#d6ccb4', ground: '#6f9a4a' };

const stone: Finish = { look: LOOKS.ashlar, color: COL.stone };
const stoneDark: Finish = { look: LOOKS.ashlar, color: COL.stoneDark };
const timber: Finish = { look: LOOKS.wood, color: COL.timber };
const deckSkin: Finish = { look: LOOKS.wood, color: COL.deckWood };
const ironF: Finish = { paint: COL.iron, rough: 0.6 };

// ------------------------------------------------------------------ places (from the map header)

type Rect = [number, number, number, number];
const inRect = (r: Rect, x: number, z: number, m = 0.1): boolean => x >= r[0] - m && x <= r[1] + m && z >= r[2] - m && z <= r[3] + m;

interface House {
  name: string;
  rect: Rect;
  wall: Surface;
  /** Inside: dado colours per room (west / east, or one), the floor. */
  dado: string[];
  floor: 'wood' | 'concrete';
  /** A divider x (rooms west / east of it). */
  split?: number;
  roofDeck: 'slate' | 'wood';
}

const HOUSES: House[] = [
  // (every walkable house roof is a timber roof terrace, like the bandstand and the school's: the
  // upper level reads as one floor kind; the slate goes on the mansard skirts round it)
  { name: 'terrace', rect: [-74, -48, -72, -38], wall: S(LOOKS.brick, '#a8503a'), dado: ['#3f6a4c', '#7a2e2a'], floor: 'wood', split: -61.5, roofDeck: 'wood' },
  { name: 'pub', rect: [-38, -14, -72, -38], wall: S(LOOKS.render, '#f1ebdd'), dado: ['#5a3a26', '#6e2434'], floor: 'wood', split: -26.5, roofDeck: 'wood' },
  { name: 'school', rect: [-6, 18, -72, -32], wall: S(LOOKS.ashlar, '#cdbf9f'), dado: ['#3f5f86'], floor: 'wood', roofDeck: 'wood' },
  { name: 'coach', rect: [40, 64, -72, -48], wall: S(LOOKS.brick, '#5e3a30'), dado: ['#e8e4da'], floor: 'concrete', roofDeck: 'wood' },
  { name: 'garage', rect: [54, 76, -36, -14], wall: S(LOOKS.corrugated, '#4f7d5c'), dado: ['#c9a227'], floor: 'concrete', roofDeck: 'wood' },
];
const houseAt = (x: number, z: number): House | undefined => HOUSES.find((h) => inRect(h.rect, x, z, 0.1));

/** The street buildings (masses), by their centre. */
interface Mass {
  name: string;
  at: [number, number];
  wall: Surface;
  roof: 'gable' | 'hip' | 'flat' | 'none';
  rise: number;
  windows: { rows: number[]; w: number; h: number; step: number } | null;
  sign?: { cell: number; y: number; w: number; h: number };
  timber?: boolean;
  quoins?: boolean;
}
const MASSES: Mass[] = [
  { name: 'memorial', at: [-52, -21], wall: S(LOOKS.ashlar, '#ddd3bb'), roof: 'hip', rise: 3.2, windows: { rows: [6.2], w: 1.6, h: 3.2, step: 4.6 }, sign: { cell: 8, y: 3.4, w: 4.4, h: 1.1 }, quoins: true },
  { name: 'kiosk', at: [-31, -31], wall: S(LOOKS.render, '#eadcc0'), roof: 'gable', rise: 3, windows: { rows: [5.6, 8.6], w: 1.3, h: 1.8, step: 3.4 }, sign: { cell: 9, y: 3.6, w: 4.2, h: 1.05 } },
  { name: 'lychgate', at: [-14, -19], wall: S(LOOKS.render, '#e9e1cf'), roof: 'gable', rise: 4.2, windows: { rows: [7.6], w: 1.2, h: 1.6, step: 3.6 }, sign: { cell: 21, y: 3.6, w: 4.2, h: 1.05 }, timber: true },
  { name: 'postoffice', at: [24, -24.5], wall: S(LOOKS.brick, '#b0583e'), roof: 'gable', rise: 3, windows: { rows: [2.4, 6.4, 9.2], w: 1.4, h: 2, step: 3.4 }, sign: { cell: 7, y: 4.4, w: 4.4, h: 1.1 }, quoins: true },
  { name: 'market', at: [66, 1], wall: S(LOOKS.ashlar, '#cbbb98'), roof: 'hip', rise: 3.4, windows: { rows: [7.8], w: 1.3, h: 2, step: 3 }, sign: { cell: 10, y: 5.6, w: 4.2, h: 1.05 } },
  { name: 'mill', at: [-86, 11], wall: S(LOOKS.rubble, '#968c7a'), roof: 'gable', rise: 3.4, windows: { rows: [2.4, 6.2], w: 1.2, h: 1.6, step: 3.2 }, sign: { cell: 11, y: 4.4, w: 4.2, h: 1.05 } },
  { name: 'baffle', at: [-68, -26], wall: S(LOOKS.brick, COL.red), roof: 'gable', rise: 2.4, windows: { rows: [6.6], w: 1.2, h: 1.6, step: 3.2 } },
  { name: 'sluicehouse', at: [-70.5, -7], wall: S(LOOKS.brick, COL.red), roof: 'gable', rise: 3, windows: { rows: [6.6], w: 1.2, h: 1.6, step: 3.4 } },
];
const massAt = (p: MapPrimitive): Mass | undefined => MASSES.find((m) => Math.abs(m.at[0] - p.pos[0]) < 0.6 && Math.abs(m.at[1] - p.pos[2]) < 0.6);

const FOOTBRIDGE: Rect = [2, 12, -32, -20];
const BANDSTAND: Rect = [-6, 22, -20, 16];
const REACH_BRIDGE: Rect = [22, 46, 2, 10];
const BREWERS_BRIDGE: Rect = [-48, -38, -72, -64];
const COACH_BRIDGE: Rect = [56, 64, -48, -36];

// ------------------------------------------------------------------ surfaces per piece

const SURF = {
  grass: S(LOOKS.grass, COL.grass),
  backs: S(LOOKS.brick, COL.backs),
  slate: S(LOOKS.slate, COL.roof),
  deckWood: S(LOOKS.wood, COL.deckWood),
  ironDeck: S(LOOKS.iron, '#55605c'),
  coping: S(LOOKS.ashlar, COL.stone),
  railing: S(LOOKS.iron, COL.iron),
  hoarding: S(LOOKS.wood, COL.hoarding),
  timber: S(LOOKS.wood, COL.timber),
  chimney: S(LOOKS.brick, '#8e4c3a'),
  brewhouse: S(LOOKS.brick, '#7a4636'),
  gardenWall: S(LOOKS.brick, '#9a5a44'),
  plinth: S(LOOKS.ashlar, '#b8ad98'),
  sluiceStone: S(LOOKS.ashlar, '#7f796d'),
  bellcote: S(LOOKS.ashlar, '#cdbf9f'),
  tank: S(LOOKS.iron, '#4a5a56'),
  clockTower: S(LOOKS.ashlar, '#c9bc9e'),
};

function pieceSurface(p: MapPrimitive, cls: PieceClass): Surface | undefined {
  const [x, , z] = p.pos;
  const m = p.material;
  if (m === 'hill') return SURF.grass;
  if (m === 'bank') return S(LOOKS.rubble, '#8e8574'); // the green's retaining wall (its top is grassed)
  if (m === 'tower' && p.kind === 'cylinder') return SURF.clockTower;
  if (cls.role === 'outOfBounds') return SURF.backs;
  if (cls.team && cls.role === 'block') return cls.team === 'red' ? S(LOOKS.brick, COL.red) : S(LOOKS.brick, COL.blue);
  const mass = cls.role === 'mass' ? massAt(p) : undefined;
  if (mass) return mass.wall;
  const h = houseAt(x, z);
  if (h) {
    if (m === 'deck') return h.roofDeck === 'wood' ? SURF.deckWood : SURF.slate;
    if (m === 'roof') return SURF.slate;
    if (m === 'tower') return SURF.bellcote;
    if (m === 'brick' || m === 'trim') return cls.role === 'parapet' && m === 'trim' ? SURF.coping : h.wall;
    if (m === 'wallUp') return cls.role === 'mass' ? SURF.chimney : SURF.hoarding;
    if (m === 'cover') return SURF.timber;
    if (m === 'tank') return SURF.tank;
  }
  if (m === 'wallUp') return cls.role === 'mass' ? SURF.chimney : SURF.hoarding;
  if (m === 'cover') return SURF.timber;
  if (m === 'tank') return SURF.tank;
  if (m === 'trim') return inRect(FOOTBRIDGE, x, z) || inRect(BANDSTAND, x, z) || inRect(REACH_BRIDGE, x, z) ? SURF.railing : SURF.coping;
  if (m === 'deck') {
    if (cls.role === 'roof') return SURF.plinth;
    if (inRect(FOOTBRIDGE, x, z) || inRect(COACH_BRIDGE, x, z)) return SURF.ironDeck;
    return SURF.deckWood;
  }
  if (m === 'brick') return inRect(BREWERS_BRIDGE, x, z) ? SURF.brewhouse : SURF.gardenWall;
  if (m === 'wallMid' && cls.role === 'block') return SURF.sluiceStone;
  return undefined;
}

// ------------------------------------------------------------------ the spec

export const TOWN: LargeThemeSpec = {
  id: 'town',
  // A bright morning: clear blue zenith, pale hazy horizon, soft clouds, a warm low sun from the
  // east-north-east (the house fronts face north, so they are lit), sky-blue fill, green bounce.
  look: {
    sky: { zenith: '#3f83d0', horizon: '#dcebf2', ground: '#5f7a44', cloud: '#ffffff', cloudShade: '#b9c6dc', cover: 0.42, sunGlow: '#fff0c8', stars: false, planet: null },
    fog: '#d6e4ea',
    fogNear: 1.5,
    fogFar: 5.2,
    sun: '#fff1d6',
    sunIntensity: 2.8,
    hemiSky: '#bcd6f2',
    hemiGround: '#74845a',
    hemiIntensity: 1.2,
    accent: '#ffcf4a',
    hazardLiquid: 'water',
    exposure: 0.95,
    saturation: 1.08,
    sunDir: [0.62, 0.72, 0.42],
  },
  kit: KIT,
  outOfBoundsTags: /^(wall|hill)$/,
  surfaces: {
    floor: { sunk: S(LOOKS.flag, COL.sunk), street: S(LOOKS.cobble, COL.street) },
    deck: { sunk: S(LOOKS.wood, COL.deckWood), street: S(LOOKS.cobble, COL.street), upper: SURF.slate },
    ramp: S(LOOKS.flag, '#b3aa98'),
    mass: { red: S(LOOKS.brick, COL.red), blue: S(LOOKS.brick, COL.blue), neutral: S(LOOKS.ashlar, '#d0c5ad') },
    outOfBounds: SURF.backs,
    perimeter: S(LOOKS.rubble, COL.perimeter),
    screen: SURF.hoarding,
    cover: SURF.timber,
    parapet: SURF.coping,
    cylinder: SURF.tank,
    plinth: SURF.plinth,
    block: S(LOOKS.brick, '#8a5240'),
    spawnDock: S(LOOKS.flag, '#b8ad98'),
  },
  pieceSurface,
  trims: {
    wall: { cap: { red: stone, blue: stone, neutral: stone } },
    roof: { neutral: { skin: deckSkin, band: stone, plinth: stoneDark } },
    deckBeams: timber,
    screenCap: timber,
    cylinder: { cap: ironF, foot: ironF },
  },
  edges: { band: stone, rimKerb: stone, line: { color: '#e9c441', opacity: 0.85 } },
  pitWalls: { facing: { look: LOOKS.ashlar, color: '#8e897e' }, joints: stoneDark },
  ramps: { stringers: stone, treads: { paint: '#6a6458', rough: 0.85 }, chevrons: { color: '#f2eee2', opacity: 0.55 } },
  bases: true,
  liquids: {},
  markings: { liftFrame: { color: '#e9c441', opacity: 0.85 }, padRing: { ring: '#ffe2a8', hatch: { color: '#e9c441', opacity: 0.85 } } },
  particles: { smoke: '#ece8e2', motes: { count: 320, top: 10, drift: { color: '#fffbe8', size: 0.07, fall: -0.05, sway: 0.7, opacity: 0.55 } } },
  claims: (p, cls) => cls.role === 'mass' || cls.role === 'outOfBounds' || (p.kind === 'cylinder' && p.material === 'tower'),
  backdrop: (x) => backdrop(x),
  landmark: (x) => town(x),
};

// ------------------------------------------------------------------ shared dressing state

interface Mats {
  frame: THREE.Material;
  glass: THREE.Material;
  dark: THREE.Material;
  stone: THREE.Material;
  white: THREE.Material;
  plaster: THREE.Material;
  wood: THREE.Material;
  slate: THREE.Material;
  lamp: THREE.Material;
  leaves: THREE.Material;
  bark: THREE.Material;
  grass: THREE.Material;
  sign: THREE.Material;
}

interface Kit {
  x: LargeCtx;
  M: Mats;
  /** Small details that cast no shadow: outside (near) and on room pieces (cut). */
  fine: Batch;
  fineCut: Batch;
  R: () => number;
}

/** A paint material; roughness snapped to three values (shiny, painted, matte) so colours merge into few draw calls. */
const paint = (color: string, rough = 0.6): THREE.Material => paintMaterial(color, rough < 0.35 ? 0.2 : rough < 0.72 ? 0.6 : 0.85);
const deg = (r: number): number => (r * 180) / Math.PI;

function town(x: LargeCtx): void {
  const M: Mats = {
    frame: paint('#f2eee4', 0.6),
    glass: paint('#2f4456', 0.18),
    dark: paint('#2a2724', 0.6),
    stone: worldMaterial(LOOKS.ashlar, COL.stone),
    white: paint('#f4f1ea', 0.6),
    // (rooms are lit from inside: a little emissive on the plaster, so a room is never a dark box)
    plaster: worldMaterial(LOOKS.render, '#efe6d4', { emissive: '#4a4336', emissiveIntensity: 1 }),
    wood: worldMaterial(LOOKS.wood, '#8a6440'),
    slate: worldMaterial(LOOKS.slate, COL.roof),
    lamp: glowMaterial('#ffdf9a', 1.6),
    leaves: worldMaterial(LOOKS.leaves, '#ffffff'),
    bark: paint('#5e4430', 0.85),
    grass: worldMaterial(LOOKS.grass, '#ffffff'),
    sign: signMaterial(),
  };
  // (small details share the near / cutaway batches: fewer draw calls, a few more shadow triangles)
  const k: Kit = { x, M, fine: x.c.near, fineCut: x.cut, R: rng(0x70a7) };
  ground(k);
  holdFloor(k);
  culvert(k);
  hill(k);
  backs(k);
  perimeterTop(k);
  for (const r of x.a.map.interiors ?? []) if ((r.floors ?? 0) >= 1 && houseAt((r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2)) house(k, r);
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || x.cls(p).role !== 'mass') continue;
    const m = massAt(p);
    if (m) streetBuilding(k, p, m);
    else roofPiece(k, p);
  }
  houseRoofs(k);
  clockTower(k);
  posters(k);
  kerbEnds(k);
  footbridge(k);
  bandstand(k);
  festive(k);
  signs(k);
  ceilingLamps(k);
}

// ------------------------------------------------------------------ geometry helpers

/** Triangles (world or local) wound outward from their centroid; flat shaded. */
function solid(tris: [V3, V3, V3][]): THREE.BufferGeometry {
  const all = tris.flat();
  const c = all.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]] as V3, [0, 0, 0] as V3).map((v) => v / all.length) as V3;
  const pos: number[] = [];
  for (const [a, b, d] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const m = [(a[0] + b[0] + d[0]) / 3 - c[0], (a[1] + b[1] + d[1]) / 3 - c[1], (a[2] + b[2] + d[2]) / 3 - c[2]];
    const ok = n[0]! * m[0]! + n[1]! * m[1]! + n[2]! * m[2]! >= 0;
    pos.push(...a, ...(ok ? b : d), ...(ok ? d : b));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return finish(g, { edgeBoost: 0.12 });
}

/** A gable roof, ridge along local z: w across, d along, rise up from y 0 (slopes and soffit). */
function gableRoof(w: number, d: number, rise: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const A: V3 = [-hw, 0, -hd], B: V3 = [hw, 0, -hd], C: V3 = [hw, 0, hd], D: V3 = [-hw, 0, hd];
  const P: V3 = [0, rise, -hd], Q: V3 = [0, rise, hd];
  return solid([[A, P, Q], [A, Q, D], [B, C, Q], [B, Q, P], [A, B, P], [D, Q, C], [A, D, C], [A, C, B]]);
}

/** A hipped roof, ridge along local z (a pyramid when square). */
function hipRoof(w: number, d: number, rise: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const r = Math.max(0, hd - hw);
  const A: V3 = [-hw, 0, -hd], B: V3 = [hw, 0, -hd], C: V3 = [hw, 0, hd], D: V3 = [-hw, 0, hd];
  const P: V3 = [0, rise, -r], Q: V3 = [0, rise, r];
  const tris: [V3, V3, V3][] = [[A, B, P], [C, D, Q], [B, C, Q], [D, A, P], [A, D, C], [A, C, B]];
  if (r > 0.01) tris.push([B, Q, P], [D, P, Q]);
  return solid(tris);
}

/** A gable end: the triangle under a gable roof, `t` thick, in local xy (z = 0 centre). */
function gableEnd(w: number, rise: number, t: number): THREE.BufferGeometry {
  const hw = w / 2;
  const a: V3 = [-hw, 0, -t / 2], b: V3 = [hw, 0, -t / 2], c: V3 = [0, rise, -t / 2];
  const a2: V3 = [-hw, 0, t / 2], b2: V3 = [hw, 0, t / 2], c2: V3 = [0, rise, t / 2];
  return solid([[a, b, c], [a2, c2, b2], [a, a2, b2], [a, b2, b], [b, b2, c2], [b, c2, c], [c, c2, a2], [c, a2, a]]);
}

/** A thin box (no bevel: 12 triangles). */
const slab = (w: number, h: number, d: number): THREE.BufferGeometry => chamferBox(w, h, d, 0);

/** A point on a face: `u` along it (tangent (-n.z, n.x)), `out` off it. */
const onFace = (c: [number, number], n: [number, number], u: number, out: number): [number, number] => [c[0] - n[1] * u + n[0] * out, c[1] + n[0] * u + n[1] * out];

/** Whether the floor in front of a face point is open (no solid standing there at robot height). */
function openInFront(a: MapAnalysis, px: number, pz: number, y = 1.5): boolean {
  const b = a.map.bounds;
  if (px < b.minX || px > b.maxX || pz < b.minZ || pz > b.maxZ) return false;
  return !a.solids.some((s) => s.top > y && s.bottom < y && insidePiece(s, px, pz));
}

/** A window on a face: frame, glass, sill, glazing bars; `bars` [vertical, horizontal]. */
function windowAt(b: Batch, M: Mats, c: [number, number], n: [number, number], u: number, yc: number, w: number, h: number, bars: [number, number] = [1, 1], frame: THREE.Material = M.frame): void {
  const yaw = yawToward(n);
  const at = (out: number): [number, number] => onFace(c, n, u, out);
  const [fx, fz] = at(0.05);
  b.add(frame, place(slab(w + 0.3, h + 0.3, 0.1), [fx, yc, fz], yaw));
  const [gx, gz] = at(0.07);
  b.add(M.glass, place(slab(w, h, 0.1), [gx, yc, gz], yaw));
  const [sx, sz] = at(0.14);
  b.add(M.stone, place(slab(w + 0.5, 0.14, 0.28), [sx, yc - h / 2 - 0.2, sz], yaw));
  const [bx, bz] = at(0.13);
  for (let i = 1; i <= bars[0]; i++) {
    const uu = u - w / 2 + (i / (bars[0] + 1)) * w;
    const [qx, qz] = onFace(c, n, uu, 0.13);
    b.add(frame, place(slab(0.07, h, 0.04), [qx, yc, qz], yaw));
  }
  for (let i = 1; i <= bars[1]; i++) b.add(frame, place(slab(w, 0.07, 0.04), [bx, yc - h / 2 + (i / (bars[1] + 1)) * h, bz], yaw));
}

/** Free stretches along [lo, hi] once the gaps (each widened by `pad`) are taken out. */
function stretches(lo: number, hi: number, gaps: [number, number][], pad: number): [number, number][] {
  let out: [number, number][] = [[lo, hi]];
  for (const [g0, g1] of gaps) {
    const a0 = Math.min(g0, g1) - pad;
    const a1 = Math.max(g0, g1) + pad;
    out = out.flatMap(([s0, s1]) => (a1 <= s0 || a0 >= s1 ? [[s0, s1] as [number, number]] : ([[s0, a0], [a1, s1]] as [number, number][]).filter(([p, q]) => q - p > 0.01)));
  }
  return out;
}

/** Team side of a point along the town (red's end west, blue's east of the bend). */
const sideOf = (x: number, z: number): 'red' | 'blue' | null => (x < -20 ? 'red' : x > 34 || (x > 20 && z > -10) ? 'blue' : null);
const TEAM = { red: '#c0392b', blue: '#2f62b0' } as const;
const SIDE_DOOR = { red: '#9e2b22', blue: '#24508f', none: '#2e5a44' } as const;

// ------------------------------------------------------------------ ground: paving, yards, green

function ground(k: Kit): void {
  const flags = worldMaterial(LOOKS.flag, '#ffffff');
  const floorWood = worldMaterial(LOOKS.wood, '#ffffff');
  const concrete = worldMaterial(LOOKS.render, '#ffffff');
  /**
   * A thin skin on the street (y 0): hidden under anything standing there. Collected and drawn at
   * the end, each with the smaller skins over it cut out: overlapping skins share a top face (or
   * nearly) and flicker.
   */
  const skins: { m: THREE.Material; r: Rect; y: number; tint: string; h: number }[] = [];
  const skin = (m: THREE.Material, r: Rect, y = 0, tint = '#ffffff', h = 0.03): void => {
    skins.push({ m, r, y, tint, h });
  };
  // pavements along the house fronts and the culvert kerb, with a stone kerb line
  const pave = '#c4bcac';
  for (const r of [[-74, -14, -38, -34.5], [-6, 18, -32, -29.5], [-66, -6, -17.5, -14], [41, 54, -36, -33.5], [55, 76, -14, -11.5]] as Rect[]) {
    skin(flags, r, 0, pave);
    const kz = r[2] === -17.5 ? r[2] : r[3];
    // (the kerb line stops at the hold ring: it stands 0.06 m proud, the ring lies at 0.05)
    const hp = k.x.a.map.holdPoint;
    const gaps: [number, number][] = [];
    if (hp && Math.abs(kz - hp.pos[2]) < hp.radius + 0.5) {
      const half = Math.sqrt((hp.radius + 0.5) ** 2 - (kz - hp.pos[2]) ** 2);
      gaps.push([hp.pos[0] - half, hp.pos[0] + half]);
    }
    for (const [s0, s1] of stretches(r[0], r[1], gaps, 0)) k.fine.add(M_kerb(k), place(slab(s1 - s0, 0.06, 0.3), [(s0 + s1) / 2, 0.03, kz]));
  }
  // the Square: big flags round the clock tower
  skin(flags, [14, 54, -48, -21], 0, '#bdb3a0');
  // yards: flagstones and packed earth
  for (const r of [[-48, -38, -64, -38], [-14, -6, -72, -38], [41, 54, -48, -37], [56, 64, -48, -36]] as Rect[]) skin(flags, r, 0, '#9c9484');
  for (const r of [[-100, -74, -72, -50], [78, 100, -30, 6]] as Rect[]) skin(flags, r, 0, '#8e7a5c');
  // the school yard: tarmac-dark flags with a painted court
  skin(flags, [18, 40, -72, -49], 0, '#7e7a74');
  const line = paint('#efeadc', 0.85);
  for (const [cx, cz, w, d] of [[29, -60.5, 14, 0.12], [29, -54.5, 14, 0.12], [29, -66.5, 14, 0.12], [22, -60.5, 0.12, 12], [36, -60.5, 0.12, 12]] as const) k.fine.add(line, place(slab(w, 0.02, d), [cx, 0.04, cz]));
  // the garage forecourt
  skin(flags, [54, 76, -11.5, -2], 0, '#a8a296');
  for (const fx of [58, 63, 68, 73]) k.fine.add(line, place(slab(0.14, 0.02, 6), [fx, 0.04, -7]));
  // the green: grass between the culvert and the hill, and the mill yard verge
  // (the green is a bank at +3.5 since issue #94; the grass inside the hill's footprint is hidden)
  skin(k.M.grass, [-46, -6, 0, 16], 3.5, COL.grass, 0.04);
  skin(k.M.grass, [-6, 22, 16, 21], 0, COL.grass, 0.04);
  skin(k.M.grass, [-101, -66, 22, 36], 0, COL.grass, 0.04);
  // floors inside the houses
  for (const h of HOUSES) {
    const [x0, x1, z0, z1] = h.rect;
    // (as high as the street skins, cut out of them: the hold ring's disc lies 1.2 cm over both)
    skin(h.floor === 'wood' ? floorWood : concrete, [x0 + 1, x1 - 1, z0 + 1, z1 - 1], 0, h.floor === 'wood' ? '#a07448' : '#a4a098');
  }
  const area = (r: Rect): number => (r[1] - r[0]) * (r[3] - r[2]);
  for (const sk of skins) {
    let parts: Rect[] = [sk.r];
    for (const o of skins) if (o !== sk && area(o.r) < area(sk.r)) parts = parts.flatMap((q) => rectMinus(q, o.r));
    for (const [x0, x1, z0, z1] of parts) k.fine.add(sk.m, tinted(place(slab(x1 - x0, sk.h, z1 - z0), [(x0 + x1) / 2, sk.y + sk.h / 2, (z0 + z1) / 2]), sk.tint));
  }
}

/** `r` without `o`: up to four rects covering what is left (none thinner than 1 cm). */
function rectMinus(r: Rect, o: Rect): Rect[] {
  const [x0, x1, z0, z1] = r;
  const [ox0, ox1, oz0, oz1] = [Math.max(x0, o[0]), Math.min(x1, o[1]), Math.max(z0, o[2]), Math.min(z1, o[3])];
  if (ox0 >= ox1 || oz0 >= oz1) return [r];
  const out: Rect[] = [
    [x0, x1, z0, oz0],
    [x0, x1, oz1, z1],
    [x0, ox0, oz0, oz1],
    [ox1, x1, oz0, oz1],
  ];
  return out.filter((q) => q[1] - q[0] > 0.01 && q[3] - q[2] > 0.01);
}

let kerbMat: THREE.Material | null = null;
const M_kerb = (_k: Kit): THREE.Material => (kerbMat ??= worldMaterial(LOOKS.ashlar, '#d8d0bc'));

/** Scale a geometry's vertex colours (a tint on a shared white material). */
function tinted(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const col = g.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!col) return g;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * c.r, col.getY(i) * c.g, col.getZ(i) * c.b);
  return g;
}

// ------------------------------------------------------------------ the culvert: a trickle, gutters

function culvert(k: Kit): void {
  const water = paint('#3b5862', 0.08);
  const gutter = worldMaterial(LOOKS.ashlar, '#5d5a54');
  // [x0, z0] -> [x1, z1] along the middle of each reach (hidden under the baffles), on its floor:
  // the culvert at -7, the weir at each head at -3.5 (issue #94; none down the weir ramps)
  const runs: [number, number, number, number, number][] = [
    [-50, -7, 26, -7, -7],
    [30, -20, 30, 24, -7],
    [30, 24, 50, 24, -7],
    [-66, -7, -50, -7, -3.5],
    [50, 24, 66, 24, -3.5],
  ];
  const glint = paint('#8fc4dc', 0.08);
  for (const [x0, z0, x1, z1, y] of runs) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    // a wider, brighter run of water with a pale glint down it, so the drain reads wet from the street
    k.fine.add(water, place(slab(alongX ? len : 1.8, 0.025, alongX ? 1.8 : len), [cx, y + 0.012, cz]));
    for (const o of [-0.35, 0.3]) k.fine.add(glint, place(slab(alongX ? len - 2 : 0.14, 0.01, alongX ? 0.14 : len - 2), [cx + (alongX ? 0 : o), y + 0.03, cz + (alongX ? o : 0)]));
    for (const s of [-1, 1]) k.fine.add(gutter, place(slab(alongX ? len : 0.35, 0.05, alongX ? 0.35 : len), [cx + (alongX ? 0 : s * 1.07), y + 0.025, cz + (alongX ? s * 1.07 : 0)]));
  }
  // the culvert walls: a dark wet band at the foot with moss along the floor line, a pale tide
  // mark, and drain mouths (dark discs in stone rings) with a stain under each; flat on the walls
  // (each with its floor: the culvert, or a weir and its notch at -3.5)
  const pits: [number, number, number, number, number][] = [
    [-50, -6, -14, 0, -7],
    [-66, -50, -14, 0, -3.5],
    [-66, -58, 0, 21, -3.5],
    [-6, 24, -20, 0, -7],
    [22, 38, -20, 32, -7],
    [38, 50, 16, 32, -7],
    [50, 66, 16, 32, -3.5],
    [56, 66, 32, 49.5, -3.5],
  ];
  const wet = paint('#3a3e3a', 0.85);
  const moss = worldMaterial(LOOKS.leaves, '#ffffff');
  const tide = paint('#b9b2a2', 0.85);
  const ringM = worldMaterial(LOOKS.ashlar, '#9a9384');
  const hole = paint('#141618', 0.85);
  const PIT_FACING = 0.1;
  let d = 0;
  for (const [x0, x1, z0, z1, floorY] of pits) {
    // drain mouths halfway up a weir's 3.5 m wall, 3.2 m up the culvert's 7 m one
    const drainY = floorY + Math.min(3.2, -floorY / 2);
    const sides: { p0: [number, number]; u: [number, number]; n: [number, number]; len: number }[] = [
      { p0: [x0, z0], u: [0, 1], n: [1, 0], len: z1 - z0 },
      { p0: [x1, z0], u: [0, 1], n: [-1, 0], len: z1 - z0 },
      { p0: [x0, z0], u: [1, 0], n: [0, 1], len: x1 - x0 },
      { p0: [x0, z1], u: [1, 0], n: [0, -1], len: x1 - x0 },
    ];
    for (const sd of sides) {
      const yaw = yawToward(sd.n);
      // stretches where a wall stands behind this side (the solid 0.4 m beyond it, at -6 m)
      const steps = Math.max(1, Math.round(sd.len));
      let st = -1;
      for (let i = 0; i <= steps; i++) {
        const s = ((i + 0.5) / steps) * sd.len;
        const bx = sd.p0[0] + sd.u[0] * s - sd.n[0] * 0.4;
        const bz = sd.p0[1] + sd.u[1] * s - sd.n[1] * 0.4;
        const wall = i < steps && k.x.a.solids.some((q) => q.top > floorY + 3 && q.bottom < floorY + 1 && insidePiece(q, bx, bz)) && openInFront(k.x.a, bx + sd.n[0] * 1.2, bz + sd.n[1] * 1.2, floorY + 1);
        if (wall && st < 0) st = i;
        if (!wall && st >= 0) {
          const a0 = (st / steps) * sd.len;
          const a1 = (i / steps) * sd.len;
          const L = a1 - a0;
          const sm = (a0 + a1) / 2;
          // (out from the face of the stone facing the large-map engine puts on pit walls, 0.1 m
          // proud of the wall: from the wall itself, the moss and the drain rings were flush with it)
          const at = (s2: number, out: number): [number, number] => [sd.p0[0] + sd.u[0] * s2 + sd.n[0] * (out + PIT_FACING), sd.p0[1] + sd.u[1] * s2 + sd.n[1] * (out + PIT_FACING)];
          if (L > 1.5) {
            const [wx, wz] = at(sm, 0.03);
            k.fine.add(wet, place(slab(L, 1.1, 0.04), [wx, floorY + 0.55, wz], yaw));
            const [mx, mz] = at(sm, 0.06);
            k.fine.add(moss, tinted(place(slab(L, 0.28, 0.06), [mx, floorY + 0.14, mz], yaw), '#3f5a2c'));
            k.fine.add(tide, place(slab(L, 0.08, 0.03), [wx, floorY + 1.75, wz], yaw));
            // under cover (the sluice chamber, under Church lane, the reach bridge): bulkhead lamps
            const nl = Math.floor(L / 6);
            for (let j = 0; j < nl; j++) {
              const s2 = a0 + ((j + 0.5) / nl) * L;
              const [px, pz] = at(s2, 1.2);
              if (!k.x.a.solids.some((q) => q.bottom > floorY + 3 && q.bottom < floorY + 14 && insidePiece(q, px, pz))) continue;
              const [lx, lz] = at(s2, 0.13);
              k.fine.add(k.M.dark, place(slab(0.7, 0.42, 0.26), [lx, floorY + 4.4, lz], yaw));
              const [gx, gz] = at(s2, 0.2);
              k.fine.add(k.M.lamp, place(slab(0.54, 0.26, 0.14), [gx, floorY + 4.4, gz], yaw));
            }
            const nd = Math.floor(L / 14);
            for (let j = 0; j < nd; j++, d++) {
              const s2 = a0 + ((j + 0.5) / nd) * L;
              const [rx, rz] = at(s2, 0.05);
              const rot = new THREE.Euler(Math.PI / 2, 0, 0);
              k.fine.add(ringM, place(chamferCylinder(0.95, 0.1, 0.02, 16), [rx, drainY, rz], yaw, rot));
              const [hx, hz] = at(s2, 0.1);
              k.fine.add(hole, place(chamferCylinder(0.7, 0.04, 0.01, 16), [hx, drainY, hz], yaw, rot));
              const [tx, tz] = at(s2, 0.04);
              k.fine.add(wet, place(slab(0.9, drainY - floorY - 0.9, 0.03), [tx, (floorY + 1.1 + drainY + 0.2) / 2, tz], yaw));
            }
          }
          st = -1;
        }
      }
    }
  }
  void d;
}

/** A polygon (x, z) clipped to a rect (Sutherland-Hodgman, four half-planes). */
function clipToRect(poly: [number, number][], r: Rect): [number, number][] {
  let out = poly;
  const planes: [0 | 1, number, 1 | -1][] = [[0, r[0], 1], [0, r[1], -1], [1, r[2], 1], [1, r[3], -1]];
  for (const [ax, v, sg] of planes) {
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const p = inp[i]!;
      const q = inp[(i + 1) % inp.length]!;
      const pin = (p[ax] - v) * sg >= 0;
      const qin = (q[ax] - v) * sg >= 0;
      if (pin) out.push(p);
      if (pin !== qin) {
        const t = (v - p[ax]) / (q[ax] - p[ax]);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    if (!out.length) break;
  }
  return out;
}

/** A flat polygon (x, z) at height y, facing up. */
function flatPoly(poly: [number, number][], y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(poly.map(([px, pz]) => new THREE.Vector2(px, -pz)));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return finish(g, { edgeBoost: 0, lift: false });
}

/**
 * King of the Yard (hold point at (14, -30), r 8, issue #157): the floor inside the ring is one neutral,
 * mid-dark disc of setts (dark boards inside the school's front room), so red, blue and the warm
 * white rim all read on it. It stays under the ring (the ring is drawn 0.05 m over the floor).
 */
function holdFloor(k: Kit): void {
  const hp = k.x.a.map.holdPoint;
  if (!hp) return;
  const [cx, , cz] = hp.pos;
  const R = hp.radius + 0.3;
  const N = 56;
  const circle: [number, number][] = [];
  for (let i = 0; i < N; i++) circle.push([cx + Math.cos((i / N) * Math.PI * 2) * R, cz + Math.sin((i / N) * Math.PI * 2) * R]);
  // inside the school (front room floor, x -5..17, z < -33): dark boards instead of the setts
  // (side by side at one height, not one over the other: 4 mm apart, they flickered)
  const school: Rect = [-5, 17, -80, -33];
  for (const r of [[-Infinity, Infinity, -33, Infinity], [17, Infinity, -Infinity, -33], [-Infinity, -5, -Infinity, -33]] as Rect[]) {
    const part = clipToRect(circle, r);
    if (part.length >= 3) k.fine.add(worldMaterial(LOOKS.cobble, '#ffffff'), tinted(flatPoly(part, 0.042), '#6a665f'));
  }
  const inSchool = clipToRect(circle, school);
  if (inSchool.length >= 3) k.fine.add(worldMaterial(LOOKS.wood, '#ffffff'), tinted(flatPoly(inSchool, 0.042), '#5a4632'));
}

// ------------------------------------------------------------------ Wren hill: a park hill

function hill(k: Kit): void {
  const { x, M } = k;
  const a = x.a;
  const prims = a.map.primitives;
  const wallM = worldMaterial(LOOKS.rubble, '#8e8574');
  const cope = worldMaterial(LOOKS.ashlar, '#cfc5ae');
  const rect = { minX: a.map.bounds.minX - 1, maxX: a.map.bounds.maxX + 1, minZ: a.map.bounds.minZ - 1, maxZ: a.map.bounds.maxZ + 1 };
  const trees: [number, number, number][] = [];
  for (const p of prims) {
    if (p.material !== 'hill') continue;
    const top = p.pos[1] + p.size[1] / 2;
    for (const f of outOfBoundsFaces(p, rect).faces) {
      for (const r of visibleRuns(a, f)) {
        const len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
        if (len < 1.5) continue;
        const mx = (r.a[0] + r.b[0]) / 2;
        const mz = (r.a[1] + r.b[1]) / 2;
        const yaw = yawToward(f.n);
        // a retaining wall (rubble, 4 m, stone coping) with buttresses, a planted bank above it
        const y0 = r.y;
        x.c.near.add(wallM, place(slab(len, 4, 0.3), [mx + f.n[0] * 0.15, y0 + 2, mz + f.n[1] * 0.15], yaw));
        if (top - y0 > 7.5) k.fine.add(M.leaves, tinted(place(chamferBox(len, top - y0 - 6.6, 0.3, 0.1), [mx + f.n[0] * 0.15, (top + y0 + 6.2) / 2, mz + f.n[1] * 0.15], yaw), '#4c7a3c'));
        x.c.near.add(cope, place(chamferBox(len + 0.2, 0.3, 0.55, 0.04), [mx + f.n[0] * 0.22, y0 + 4.1, mz + f.n[1] * 0.22], yaw));
        const nb = Math.floor(len / 7);
        for (let i = 1; i < nb; i++) {
          const t = i / nb;
          const bx = r.a[0] + (r.b[0] - r.a[0]) * t + f.n[0] * 0.38;
          const bz = r.a[1] + (r.b[1] - r.a[1]) * t + f.n[1] * 0.38;
          x.c.near.add(wallM, place(chamferBox(0.9, 3.6, 0.45, 0.05), [bx, r.y + 1.8, bz], yaw));
        }
        // the bank above the wall: clumps of shrubs at two heights (above robot height), and an
        // uneven crest of bushes along the top edge, so the face is a planted slope, not a slab
        const ns = Math.floor(len / 2.6);
        for (let i = 0; i < ns; i++) {
          const t = (i + 0.5 + (k.R() - 0.5) * 0.5) / ns;
          const bx = r.a[0] + (r.b[0] - r.a[0]) * t;
          const bz = r.a[1] + (r.b[1] - r.a[1]) * t;
          const g = finish(new THREE.IcosahedronGeometry(1.25 + k.R() * 0.5, 1), { edgeBoost: 0 });
          g.scale(1, 0.75, 0.55);
          k.fine.add(M.leaves, tinted(place(g, [bx + f.n[0] * 0.25, r.y + 5 + k.R() * 0.8, bz + f.n[1] * 0.25], yaw), ['#4f8a3c', '#3f6e34', '#5e9a44'][i % 3]!));
          if (top - y0 > 9 && i % 2 === 0) {
            const g2 = finish(new THREE.IcosahedronGeometry(1.5 + k.R() * 0.8, 1), { edgeBoost: 0 });
            g2.scale(1.2, 0.8, 0.6);
            k.fine.add(M.leaves, tinted(place(g2, [bx + f.n[0] * 0.35, r.y + 8 + k.R() * 1.5, bz + f.n[1] * 0.35], yaw), ['#3f6e34', '#5e9a44', '#4f8a3c'][i % 3]!));
          }
          if (i % 2 === 1) {
            // the crest: bushes standing on the top edge, of uneven size
            const g3 = finish(new THREE.IcosahedronGeometry(1.6 + k.R() * 1.4, 1), { edgeBoost: 0 });
            g3.scale(1, 0.8 + k.R() * 0.4, 1);
            k.fine.add(M.leaves, tinted(place(g3, [bx - f.n[0] * 0.8, top + 0.6, bz - f.n[1] * 0.8], yaw), ['#5e9a44', '#4f8a3c', '#6aa04a'][i % 3]!));
          }
        }
        // trees along the top at uneven spacing and depth back from the edge
        let s = 4 + k.R() * 6;
        while (s < len - 2) {
          const t = s / len;
          const back = 4 + k.R() * 9;
          trees.push([r.a[0] + (r.b[0] - r.a[0]) * t - f.n[0] * back, top, r.a[1] + (r.b[1] - r.a[1]) * t - f.n[1] * back]);
          s += 7 + k.R() * 14;
        }
      }
    }
  }
  // the hill's crown: soft grass mounds over the flat tops, so it reads as a hill
  // (stepped: a broad lower swell, a crown on it, a knoll on the crown; lower knolls to the west
  // and east, so the hill rises to the middle and its silhouette rolls)
  // (every mound's rim sits just under the slab top it stands on and inside the hill's footprint)
  const mounds: [number, number, number, number, number, number, string][] = [
    // cx, cz, rx, rz, h, base, tint
    [-10, 46, 34, 24, 9, 13.8, '#6f9a48'],
    [-10, 46, 20, 15, 6, 19, '#76a04c'],
    [-6, 50, 10, 8, 4, 23.5, '#80a854'],
    [-64, 54, 28, 14, 5, 13.8, '#6f9a48'],
    [-80, 60, 14, 8, 7, 13.8, '#76a04c'],
    [-38, 44, 10, 18, 5, 13.8, '#76a04c'],
    [36, 54, 18, 14, 5, 15.8, '#76a04c'],
    [10, 36, 8, 6, 2.6, 15.8, '#80a854'],
  ];
  for (const [cx, cz, rx, rz, h, base, tint] of mounds) {
    const g = finish(new THREE.SphereGeometry(1, 18, 6, 0, Math.PI * 2, 0, Math.PI / 2), { edgeBoost: 0, lift: false });
    g.scale(rx, h, rz);
    x.c.near.add(M.grass, tinted(place(g, [cx, base, cz]), tint));
  }
  /** The ground on the hill at (x, z): the highest mound there, else `y`. */
  const groundAt = (px: number, pz: number, y: number): number => {
    let best = y;
    for (const [cx, cz, rx, rz, h, base] of mounds) {
      const q = ((px - cx) / rx) ** 2 + ((pz - cz) / rz) ** 2;
      if (q < 1) best = Math.max(best, base + h * Math.sqrt(1 - q) - 0.3);
    }
    return best;
  };
  // trees on the crown and the knolls (so the tree line rises to the middle), a few dark pines
  // among them for an uneven skyline
  trees.push([-18, 14, 40], [-2, 16, 54], [-24, 14, 50], [-8, 18, 36], [-62, 14, 50], [-80, 14, 60], [38, 16, 52], [-40, 14, 40], [-30, 14, 60], [14, 16, 58]);
  for (const [tx, ty, tz] of trees) tree(k, tx, groundAt(tx, tz, ty), tz, 0.85 + k.R() * 0.8, x.c.near);
  const pineM = worldMaterial(LOOKS.leaves, '#ffffff');
  for (const [px, py, pz, s] of [[-14, 18, 48, 1.4], [2, 18, 44, 1.2], [-30, 14, 54, 1.1], [-70, 14, 54, 1.2], [30, 16, 56, 1.1], [-52, 14, 44, 1], [-86, 14, 50, 1.1]] as const) {
    const gy = groundAt(px, pz, py);
    k.fine.add(M.bark, place(cylinder(0.3 * s, 0.4 * s, 3 * s, 6), [px, gy + 1.4 * s, pz]));
    for (let j = 0; j < 3; j++) k.fine.add(pineM, tinted(place(cylinder(0.05, (2.8 - j * 0.7) * s, 3.6 * s, 7), [px, gy + (3.6 + j * 2.4) * s, pz]), j % 2 ? '#2f5a2c' : '#2a4f28'));
  }
}

/** Stretches of a face with open floor in front (sampled every metre, 1.2 m out), and that floor's level (0, 3.5 or 7). */
function visibleRuns(a: MapAnalysis, f: { a: [number, number]; b: [number, number]; n: [number, number] }): { a: [number, number]; b: [number, number]; y: number }[] {
  const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
  const n = Math.max(1, Math.round(len));
  const out: { a: [number, number]; b: [number, number]; y: number }[] = [];
  let start = -1;
  const pt = (t: number): [number, number] => [f.a[0] + (f.b[0] - f.a[0]) * t, f.a[1] + (f.b[1] - f.a[1]) * t];
  // the floor in front: the street (open at 2 m), the green's bank (open at 5.5 m, issue #94) or the
  // upper level (open at 9 m: the bandstand deck)
  let y0 = 0;
  for (let i = 0; i <= n; i++) {
    const t = (i + 0.5) / n;
    const [px, pz] = pt(Math.min(1, t));
    const [qx, qz] = [px + f.n[0] * 1.2, pz + f.n[1] * 1.2];
    const y = i >= n ? null : openInFront(a, qx, qz, 2) ? 0 : openInFront(a, qx, qz, 5.5) ? 3.5 : openInFront(a, qx, qz, 9) ? 7 : null;
    if (start >= 0 && y !== y0) {
      out.push({ a: pt(start / n), b: pt(i / n), y: y0 });
      start = -1;
    }
    if (y !== null && start < 0) {
      start = i;
      y0 = y;
    }
  }
  return out;
}

/** A park tree: trunk and a few round canopy lumps. */
function tree(k: Kit, tx: number, ty: number, tz: number, s: number, b: Batch): void {
  const { M } = k;
  b.add(M.bark, place(cylinder(0.32 * s, 0.45 * s, 4.5 * s, 7), [tx, ty + 2.2 * s, tz]));
  const greens = ['#4f8a3c', '#5e9a44', '#447c36'];
  for (let i = 0; i < 4; i++) {
    const r = (i === 0 ? 3.4 : 2.4) * s;
    const ang = i * 2.1 + k.R();
    const ox = i === 0 ? 0 : Math.cos(ang) * 2 * s;
    const oz = i === 0 ? 0 : Math.sin(ang) * 2 * s;
    const g = finish(new THREE.IcosahedronGeometry(r, 1), { edgeBoost: 0 });
    b.add(M.leaves, tinted(place(g, [tx + ox, ty + (i === 0 ? 6.4 : 5.2) * s, tz + oz]), greens[i % 3]!));
  }
}

// ------------------------------------------------------------------ the backs of the town

function backs(k: Kit): void {
  const { x, M } = k;
  const a = x.a;
  const prims = a.map.primitives;
  const rect = { minX: a.map.bounds.minX - 1, maxX: a.map.bounds.maxX + 1, minZ: a.map.bounds.minZ - 1, maxZ: a.map.bounds.maxZ + 1 };
  const wallM = worldMaterial(LOOKS.brick, COL.backs);
  for (const p of prims) {
    if (p.material !== 'wall' || x.cls(p).role !== 'outOfBounds' || p.kind !== 'box') continue;
    const top = p.pos[1] + p.size[1] / 2;
    const bottom = p.pos[1] - p.size[1] / 2;
    // roofs over the arena-side part: a pitched slate roof along the long side, chimneys
    const { poly, faces } = outOfBoundsFaces(p, rect);
    const xs = poly.map((q) => q[0]);
    const zs = poly.map((q) => q[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const turned = Math.abs(((p.rotY ?? 0) % 90)) > 1;
    if (!turned) {
      const w = x1 - x0;
      const d = z1 - z0;
      const alongZ = d >= w;
      const rw = alongZ ? w : d;
      const rd = alongZ ? d : w;
      // a wide block gets several ridges side by side (a row of steep roofs, not one flat one),
      // their heights stepped a little so the skyline is uneven
      const nr = Math.max(1, Math.round(rw / 10));
      const bw = rw / nr;
      for (let j = 0; j < nr; j++) {
        const off = -rw / 2 + (j + 0.5) * bw;
        const rise = Math.min(6.5, bw * 0.62) * (j % 2 ? 0.86 : 1);
        const ex = (x0 + x1) / 2 + (alongZ ? off : 0);
        const ez = (z0 + z1) / 2 + (alongZ ? 0 : off);
        x.c.near.add(M.slate, place(gableRoof(bw + 0.5, rd + 0.4, rise), [ex, top, ez], alongZ ? 0 : 90));
        for (const s of [-1, 1]) x.c.near.add(wallM, place(gableEnd(bw, rise, 0.4), [ex + (alongZ ? 0 : s * (rd / 2 - 0.2)), top, ez + (alongZ ? s * (rd / 2 - 0.2) : 0)], alongZ ? 0 : 90));
        const nc = Math.max(1, Math.floor(rd / 12));
        for (let i = 0; i < nc; i++) {
          const t = (i + 0.5) / nc - 0.5 + (j % 2 ? 0.06 : -0.06);
          const cx = ex + (alongZ ? 0 : t * rd);
          const cz = ez + (alongZ ? t * rd : 0);
          x.c.near.add(wallM, place(chamferBox(1.6, 3, 0.9, 0.05), [cx, top + rise - 0.2, cz]));
          for (const o of [-0.4, 0.4]) x.c.near.add(paint('#a0563c', 0.8), place(cylinder(0.16, 0.2, 0.6, 8), [cx + o, top + rise + 1.6, cz]));
        }
      }
    } else {
      // the slanted masses: a hipped slate roof
      const hw = Math.min(p.size[0], p.size[2]);
      x.c.near.add(M.slate, place(hipRoof(hw + 0.6, Math.max(p.size[0], p.size[2]) + 0.6, Math.min(8, hw * 0.45)), [p.pos[0], top, p.pos[2]], (p.rotY ?? 0) + (p.size[0] > p.size[2] ? 90 : 0)));
    }
    // the faces toward the arena: a high window or two, a drainpipe, a hedge at the foot
    for (const f of faces) {
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
      if (len < 4) continue;
      const c: [number, number] = [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2];
      if (!openInFront(a, c[0] + f.n[0] * 2, c[1] + f.n[1] * 2)) continue;
      const nw = Math.floor(len / 9);
      for (let i = 0; i < nw; i++) {
        const u = -len / 2 + ((i + 0.5) / nw) * len;
        const [px, pz] = onFace(c, f.n, u, 2);
        if (!openInFront(a, px, pz)) continue;
        windowAt(k.fine, M, c, f.n, u, top - 3.2, 1.2, 1.6, [1, 1]);
        const [dx, dz] = onFace(c, f.n, u + 2.2, 0.12);
        k.fine.add(M.dark, place(cylinder(0.08, 0.08, top - bottom - 0.4, 6), [dx, (top + bottom) / 2, dz]));
      }
      k.fine.add(M.leaves, tinted(place(chamferBox(len - 1, 2.2, 0.35, 0.12), [c[0] + f.n[0] * 0.18, bottom + 1.1, c[1] + f.n[1] * 0.18], yawToward(f.n)), COL.hedge));
    }
  }
}

// ------------------------------------------------------------------ the perimeter: the backs of gardens and houses

function perimeterTop(k: Kit): void {
  const { x, M } = k;
  const pier = worldMaterial(LOOKS.ashlar, COL.stoneDark);
  const brickW = worldMaterial(LOOKS.brick, '#ffffff');
  const cope = M_kerb(k);
  let seg = 0;
  // (analysis wallFaces also holds house walls along the edge: only the arena wall itself, tag 'wall')
  for (const e of x.a.wallFaces) {
    const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
    if (len < 6 || e.piece.prim.material !== 'wall') continue;
    const yaw = yawToward(e.n);
    const top = e.piece.top;
    // the face is cut into stretches that are the backs of things: a house back (brick, windows,
    // its roof over the wall), a garden wall with a tall hedge over it, or the old stone wall with
    // ivy. All of it flat on the face (within 0.25 m) up to 4 m over the floor in front.
    for (const r of visibleRuns(x.a, e)) {
      const rl = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
      if (rl < 4) continue;
      const ux = (r.b[0] - r.a[0]) / rl;
      const uz = (r.b[1] - r.a[1]) / rl;
      let s = 0;
      while (s < rl - 0.5) {
        const L = Math.min(rl - s, rl - s < 16 ? rl - s : 8 + ((seg * 7) % 6));
        const sm = s + L / 2;
        const c: [number, number] = [r.a[0] + ux * sm, r.a[1] + uz * sm];
        const y0 = r.y;
        const H = top - y0;
        const kind = seg % 3;
        if (kind === 0 && L >= 6) {
          // a house back: brick to the top, two rows of windows, a drainpipe, a slate roof behind the wall
          const col = ['#8a5a48', '#9a4a36', '#7e5444', '#a0603e'][seg % 4]!;
          k.fine.add(brickW, tinted(place(slab(L, H, 0.08), [c[0] + e.n[0] * 0.04, y0 + H / 2, c[1] + e.n[1] * 0.04], yaw), col));
          const nw = Math.max(1, Math.floor(L / 4));
          for (let i = 0; i < nw; i++) {
            const u = -L / 2 + ((i + 0.5) / nw) * L;
            for (const wy of H > 8 ? [y0 + 3.2, y0 + 7] : [y0 + H * 0.6]) windowAt(k.fine, M, onFace(c, e.n, 0, 0.04), e.n, u, wy, 1.1, 1.5, [1, 1]);
          }
          const [dx, dz] = onFace(c, e.n, L / 2 - 0.5, 0.18);
          k.fine.add(M.dark, place(cylinder(0.09, 0.09, H, 6), [dx, y0 + H / 2, dz]));
          // its roof: ridge along the wall, the arena-side eave flush with the face (never over the floor)
          const [rx, rz] = onFace(c, e.n, 0, -4);
          k.fine.add(M.slate, place(gableRoof(8, L + 0.1, 4 + (seg % 2) * 1.2), [rx, top, rz], yaw + 90));
          for (const sg of [-1, 1]) {
            const [gx, gz] = onFace(c, e.n, sg * (L / 2 - 0.2), -4);
            k.fine.add(brickW, tinted(place(gableEnd(8, 4 + (seg % 2) * 1.2, 0.4), [gx, top, gz], yaw), col));
          }
          const [ccx, ccz] = onFace(c, e.n, L * 0.25, -4);
          k.fine.add(brickW, tinted(place(chamferBox(1.4, 2.6, 0.9, 0.04), [ccx, top + 4.2, ccz], yaw), '#8e4c3a'));
        } else if (kind === 1) {
          // a garden wall (3.5 m, coping) with a tall clipped hedge standing behind it, its top uneven
          k.fine.add(brickW, tinted(place(slab(L, Math.min(3.5, H), 0.08), [c[0] + e.n[0] * 0.04, y0 + Math.min(3.5, H) / 2, c[1] + e.n[1] * 0.04], yaw), '#9a5a44'));
          const [cx2, cz2] = onFace(c, e.n, 0, 0.12);
          k.fine.add(cope, place(slab(L, 0.25, 0.3), [cx2, y0 + 3.6, cz2], yaw));
          if (H > 4) {
            // (its back 2.5 cm off the wall's face: a building against the wall has its face there)
            k.fine.add(M.leaves, tinted(place(chamferBox(L, top - y0 - 3.7 + 1.2, 0.3, 0.1), [c[0] + e.n[0] * 0.175, (y0 + 3.7 + top + 1.2) / 2, c[1] + e.n[1] * 0.175], yaw), seg % 2 ? COL.hedge : '#4a7a3a'));
            const nb = Math.max(1, Math.round(L / 3));
            for (let i = 0; i < nb; i++) {
              const u = -L / 2 + ((i + 0.5) / nb) * L;
              const g = finish(new THREE.IcosahedronGeometry(1.3 + ((seg + i) % 3) * 0.35, 1), { edgeBoost: 0 });
              g.scale(1, 0.7, 0.6);
              const [bx, bz] = onFace(c, e.n, u, -0.3);
              k.fine.add(M.leaves, tinted(place(g, [bx, top + 1.2 + ((i * 5 + seg) % 3) * 0.3, bz], yaw), i % 2 ? COL.hedge : '#4a7a3a'));
            }
          }
        } else {
          // the old stone wall: piers at the ends, ivy climbing it, a hedge along its top
          for (const u of [-L / 2 + 0.4, L / 2 - 0.4]) {
            const [px, pz] = onFace(c, e.n, u, 0.14);
            x.c.near.add(pier, place(chamferBox(0.8, H, 0.28, 0.06), [px, y0 + H / 2, pz], yaw));
          }
          for (let i = 0; i < 2; i++) {
            const u = -L / 4 + i * (L / 2) + (((seg + i) % 3) - 1) * 0.6;
            const ih = 3 + ((seg + i) % 3) * 1.6;
            const [ix, iz] = onFace(c, e.n, u, 0.06);
            k.fine.add(M.leaves, tinted(place(chamferBox(1.6 + ((seg * 3 + i) % 3) * 0.6, Math.min(ih, H), 0.1, 0.04), [ix, y0 + Math.min(ih, H) / 2, iz], yaw), '#3f6e34'));
            const [jx, jz] = onFace(c, e.n, u, 0.08);
            k.fine.add(M.leaves, tinted(place(chamferBox(2.6, 1.6, 0.12, 0.04), [jx, y0 + Math.min(ih, H) - 0.4, jz], yaw), '#4a7a3a'));
          }
          const [hx, hz] = onFace(c, e.n, 0, -0.5);
          x.c.near.add(M.leaves, tinted(place(chamferBox(L, 1.8, 1.1, 0.25), [hx, top + 0.9, hz], yaw), '#4a7a3a'));
        }
        s += L;
        seg++;
      }
    }
  }
}

// ------------------------------------------------------------------ the houses

const FACE_N: Record<string, [number, number]> = { '-x': [-1, 0], '+x': [1, 0], '-z': [0, -1], '+z': [0, 1] };

function house(k: Kit, r: InteriorDef): void {
  const { x, M } = k;
  const a = x.a;
  const h = houseAt((r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2)!;
  const cut = k.fineCut;
  const big = x.cut;
  const [x0, z0] = r.min;
  const [x1, z1] = r.max;
  const top = r.top;

  // ---- inside: plaster on every face that faces the room, a dado, a detail per room, a ceiling
  const plasterTint = h.name === 'coach' || h.name === 'garage' ? '#d9d4ca' : '#f0e6d2';
  const inner = (px: number, pz: number): boolean => px > x0 + 1 + 1e-3 && px < x1 - 1 - 1e-3 && pz > z0 + 1 + 1e-3 && pz < z1 - 1 - 1e-3;
  const roomFaces: { c: [number, number]; n: [number, number]; len: number; h: number; room: number }[] = [];
  for (const p of a.map.primitives) {
    if (p.kind !== 'box' || !x.interior(p) || !inRect(h.rect, p.pos[0], p.pos[2], 0.1)) continue;
    const role = x.cls(p).role;
    if (role !== 'wall' && role !== 'parapet' && role !== 'screen') continue;
    if (p.pos[1] - p.size[1] / 2 > 4) continue; // (roof pieces)
    const bottom = p.pos[1] - p.size[1] / 2;
    for (const f of boxFaces(p)) {
      if (!inner(f.c[0] + f.n[0] * 0.6, f.c[1] + f.n[1] * 0.6)) continue;
      const yaw = yawToward(f.n);
      const hh = p.size[1];
      cut.add(M.plaster, tinted(place(slab(f.len, hh, 0.05), [f.c[0] + f.n[0] * 0.025, bottom + hh / 2, f.c[1] + f.n[1] * 0.025], yaw), plasterTint));
      if (bottom < 0.1 && hh > 2) roomFaces.push({ c: f.c, n: f.n, len: f.len, h: hh, room: h.split !== undefined && f.c[0] + f.n[0] > h.split ? 1 : 0 });
    }
  }
  for (const f of roomFaces) {
    const yaw = yawToward(f.n);
    const col = h.dado[Math.min(f.room, h.dado.length - 1)]!;
    const panel = h.name === 'pub' && f.room === 0;
    // a dado (panelling in the bar), a picture rail
    cut.add(panel ? M.wood : paint(col, 0.7), tinted(place(slab(f.len, panel ? 1.25 : 1.0, 0.06), [f.c[0] + f.n[0] * 0.05, panel ? 0.62 : 0.5, f.c[1] + f.n[1] * 0.05], yaw), panel ? '#6a4630' : '#ffffff'));
    cut.add(M.frame, place(slab(f.len, 0.08, 0.08), [f.c[0] + f.n[0] * 0.06, panel ? 1.28 : 1.05, f.c[1] + f.n[1] * 0.06], yaw));
    cut.add(paint(col, 0.7), place(slab(f.len, 0.1, 0.06), [f.c[0] + f.n[0] * 0.08, 4.6, f.c[1] + f.n[1] * 0.08], yaw)); // (clear of the plaster and limewash faces)
  }
  // one or two flat details per room, on its longest inner face
  const rooms = h.split !== undefined ? [0, 1] : [0];
  for (const ri of rooms) {
    const best = roomFaces.filter((f) => f.room === ri).sort((p, q) => q.len - p.len)[0];
    if (!best) continue;
    roomDetail(k, h, ri, best);
  }
  // ceiling under the roof slab, round the lift hole
  const lifts = (a.map.elevators ?? []).filter((e) => inRect(h.rect, e.pos[0], e.pos[2]));
  let ceil: Rect[] = [[x0 + 1, x1 - 1, z0 + 1, z1 - 1]];
  for (const e of lifts) ceil = ceil.flatMap((c) => subtract(c, [e.pos[0] - 3.5, e.pos[0] + 3.5, e.pos[2] - 3.5, e.pos[2] + 3.5]));
  for (const c of ceil) cut.add(M.plaster, tinted(place(slab(c[1] - c[0], 0.03, c[3] - c[2]), [(c[0] + c[1]) / 2, top - 0.14, (c[2] + c[3]) / 2]), '#e8e0cc'));
  interiorCharacter(k, h, [x0, x1, z0, z1], top, roomFaces, lifts.map((e) => [e.pos[0] - 3.5, e.pos[0] + 3.5, e.pos[2] - 3.5, e.pos[2] + 3.5] as Rect));

  // ---- outside: windows between the openings, door casings, the building's own character
  const doorCol = (s: number, face: string): string => {
    const side = face.includes('x') ? sideOf(face === '-x' ? x0 : x1, s) : sideOf(s, face === '-z' ? z0 : z1);
    return SIDE_DOOR[side ?? 'none'];
  };
  for (const face of ['-x', '+x', '-z', '+z'] as const) {
    const n = FACE_N[face]!;
    const alongX = face.includes('z');
    const lo = alongX ? x0 : z0;
    const hi = alongX ? x1 : z1;
    const plane = face === '-x' ? x0 : face === '+x' ? x1 : face === '-z' ? z0 : z1;
    const pt = (s: number, out: number): [number, number] => (alongX ? [s, plane + n[1] * out] : [plane + n[0] * out, s]);
    const yaw = yawToward(n);
    const ops = r.openings.filter((o) => o.face === face);
    const doors = ops.filter((o) => o.kind === 'door');
    const wins = ops.filter((o) => o.kind === 'window');
    const big_ = h.name === 'coach' || h.name === 'garage';
    const gaps: [number, number][] = ops.map((o) => [o.from, o.to]);
    // door casings (and, on the coachworks and the garage, big plank doors folded back)
    for (const d of doors) {
      const c = doorCol((d.from + d.to) / 2, face);
      const casing = paint(c, 0.6);
      for (const s of [Math.min(d.from, d.to) - 0.3, Math.max(d.from, d.to) + 0.3]) {
        const [px, pz] = pt(s, 0.1);
        big.add(casing, place(slab(0.6, top - 0.03, 0.2), [px, (top - 0.03) / 2, pz], yaw));
      }
      // (the lintel 3 cm past the side casings at each end, their tops 3 cm under its: flush faces flicker)
      const [lx, lz] = pt((d.from + d.to) / 2, 0.13);
      big.add(casing, place(slab(Math.abs(d.to - d.from) + 1.26, 0.7, 0.26), [lx, top - 0.35, lz], yaw));
      if (big_) {
        for (const sgn of [-1, 1]) {
          const s = sgn < 0 ? Math.min(d.from, d.to) - 0.6 - 2 : Math.max(d.from, d.to) + 0.6 + 2;
          if (s - 2 < lo + 0.5 || s + 2 > hi - 0.5) continue;
          const [px, pz] = pt(s, 0.08);
          big.add(casing, place(slab(4, 5, 0.12), [px, 2.5, pz], yaw));
          for (const by of [1, 2.5, 4]) {
            const [qx, qz] = pt(s, 0.16);
            cut.add(M.dark, place(slab(3.8, 0.12, 0.05), [qx, by, qz], yaw));
          }
          const [qx, qz] = pt(s, 0.16);
          cut.add(M.dark, place(slab(0.12, 5.4, 0.05), [qx, 2.5, qz], yaw, new THREE.Euler(0, 0, Math.atan2(4, 3.4))));
          gaps.push([s - 2, s + 2]);
        }
      }
    }
    // real windows: a frame round the opening
    for (const w of wins) {
      const [px, pz] = pt((w.from + w.to) / 2, 0.06);
      const ww = Math.abs(w.to - w.from);
      cut.add(M.frame, place(slab(ww + 0.5, 0.3, 0.14), [px, 3.75, pz], yaw));
      cut.add(M.stone, place(slab(ww + 0.6, 0.18, 0.4), [px, 1.1, pz], yaw));
    }
    // painted windows (and shopfronts on the Terrace's street side) along the free stretches
    const shop = h.name === 'terrace' && face === '+z';
    for (const [s0, s1] of stretches(lo + 1.2, hi - 1.2, gaps, 0.9)) {
      const len = s1 - s0;
      const step = shop ? 7.5 : h.name === 'school' ? 3.6 : 4.2;
      const nw = Math.floor(len / step);
      for (let i = 0; i < nw; i++) {
        const s = s0 + ((i + 0.5) / nw) * len;
        const [ox, oz] = pt(s, 1.2);
        if (!openInFront(a, ox, oz, 2)) continue;
        const c = pt(s, 0);
        if (shop) shopfront(k, c, n, Math.min(6, len / nw - 1), i, s);
        else if (h.name === 'school') {
          windowAt(cut, M, c, n, 0, 2.9, 1.7, 3.4, [1, 3]);
          cut.add(M.stone, place(slab(2.1, 0.35, 0.14), [c[0] + n[0] * 0.07, 4.85, c[1] + n[1] * 0.07], yaw));
        } else if (h.name === 'pub') windowAt(cut, M, c, n, 0, 2.4, 2.2, 1.8, [3, 1], M.dark);
        else if (h.name === 'garage') windowAt(cut, M, c, n, 0, 3.4, 2.6, 1.4, [3, 0]);
        else if (h.name === 'coach') windowAt(cut, M, c, n, 0, 3.4, 1.8, 2.2, [2, 2]);
        else windowAt(cut, M, c, n, 0, 2.6, 1.5, 2.2, [1, 1]);
        // upper windows above (the houses read as two storeys from the street)
        if (h.name === 'terrace' || h.name === 'pub' || h.name === 'school') windowAt(cut, M, c, n, 0, 5.15, h.name === 'school' ? 1.4 : 1.2, 0.9, [1, 0], h.name === 'pub' ? M.dark : M.frame);
        // wall lamp beside every other window on the street side
        if (i % 2 === 0 && face === '+z') {
          const [lx, lz] = onFace(c, n, 1.6, 0.25);
          cut.add(M.dark, place(slab(0.32, 0.5, 0.32), [lx, 4.2, lz], yaw));
          cut.add(M.lamp, place(slab(0.24, 0.32, 0.24), [lx, 4.2, lz], yaw));
        }
      }
    }
    // black timber framing on the pub
    if (h.name === 'pub') {
      for (const [s0, s1] of stretches(lo, hi, gaps.filter(() => true), 0.3)) {
        const len = s1 - s0;
        if (len < 1) continue;
        const nb = Math.max(1, Math.round(len / 2.2));
        for (let i = 0; i <= nb; i++) {
          const s = s0 + (i / nb) * len;
          const [px, pz] = pt(s, 0.04);
          if (!openInFront(a, ...pt(s, 1.2), 2)) continue;
          big.add(M.dark, place(slab(0.22, top, 0.08), [px, top / 2, pz], yaw));
        }
        const [mx, mz] = pt((s0 + s1) / 2, 0.05);
        if (!openInFront(a, ...pt((s0 + s1) / 2, 1.2), 2)) continue;
        for (const y of [0.5, 3.9, 5.85]) big.add(M.dark, place(slab(len, 0.22, 0.09), [mx, y, mz], yaw));
      }
    }
    // corrugated iron: a plinth and a green fascia on the garage; quoins on stone and brick
    if (h.name === 'school' || h.name === 'terrace' || h.name === 'coach') {
      for (const s of [lo + 0.45, hi - 0.45]) {
        const [px, pz] = pt(s, 0.05);
        if (!openInFront(a, ...pt(s, 1.2), 2)) continue;
        for (let y = 0.4; y < top; y += 0.9) cut.add(M.stone, place(slab(y % 1.8 < 0.9 ? 0.9 : 0.6, 0.45, 0.1), [px, y, pz], yaw));
      }
    }
  }
}

/**
 * Stretches [s0, s1] (metres along a face from `a`, unit tangent `u`) where the point `out` m in
 * front of the face, at height `y`, is open (no solid there), sampled every metre.
 */
function openRuns(a: MapAnalysis, p0: [number, number], u: [number, number], n: [number, number], len: number, out: number, y: number): [number, number][] {
  const runs: [number, number][] = [];
  const steps = Math.max(1, Math.round(len));
  let start = -1;
  for (let i = 0; i <= steps; i++) {
    const s = ((i + 0.5) / steps) * len;
    const ok = i < steps && openInFront(a, p0[0] + u[0] * s + n[0] * out, p0[1] + u[1] * s + n[1] * out, y);
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      runs.push([(start / steps) * len, (i / steps) * len]);
      start = -1;
    }
  }
  return runs;
}

/**
 * The walkable house roofs (+7 m) read as roof terraces on slate-roofed houses: a slate mansard
 * skirt round the outside under the roof edge (all of it below the roof floor, outside the walls,
 * 6 m and more over the street), dormers in it on the street side, a pale stone border round the
 * terrace with a yellow line where it drops, and chimney stacks against the town wall behind.
 */
function houseRoofs(k: Kit): void {
  const { x, M } = k;
  const a = x.a;
  const UPF = 7;
  const fascia = paint('#efe9dc', 0.6);
  const lead = paint('#5f6b70', 0.6);
  const yellow = paint('#e9c441', 0.6);
  const chimneyM = worldMaterial(LOOKS.brick, '#8e4c3a');
  const pot = paint('#a0563c', 0.85);
  const holes: Rect[] = (a.map.elevators ?? []).map((e) => [e.pos[0] - 3.6, e.pos[0] + 3.6, e.pos[2] - 3.6, e.pos[2] + 3.6]);
  for (const h of HOUSES) {
    const [x0, x1, z0, z1] = h.rect;
    const faces: { p0: [number, number]; u: [number, number]; n: [number, number]; len: number; street: boolean }[] = [
      { p0: [x0, z0], u: [0, 1], n: [-1, 0], len: z1 - z0, street: false },
      { p0: [x1, z0], u: [0, 1], n: [1, 0], len: z1 - z0, street: false },
      { p0: [x0, z0], u: [1, 0], n: [0, -1], len: x1 - x0, street: false },
      { p0: [x0, z1], u: [1, 0], n: [0, 1], len: x1 - x0, street: h.name !== 'garage' },
    ];
    for (const f of faces) {
      const yaw = yawToward(f.n);
      const at = (s: number, out: number): [number, number] => [f.p0[0] + f.u[0] * s + f.n[0] * out, f.p0[1] + f.u[1] * s + f.n[1] * out];
      // the mansard skirt: from the roof edge (0 out, +7) down and out to (1 out, +6)
      for (const [s0r, s1r] of openRuns(a, f.p0, f.u, f.n, f.len, 1.4, 6.5)) {
        const s0 = s0r < 0.6 ? -1.05 : s0r;
        const s1 = s1r > f.len - 0.6 ? f.len + 1.05 : s1r;
        const L = s1 - s0;
        const sm = (s0 + s1) / 2;
        const [cx, cz] = at(sm, 0.5);
        k.fine.add(M.slate, place(slab(L, 0.1, Math.SQRT2), [cx, UPF - 0.5, cz], yaw, new THREE.Euler(Math.PI / 4, 0, 0)));
        const [fx, fz] = at(sm, 1.02);
        k.fine.add(fascia, place(slab(L, 0.24, 0.1), [fx, UPF - 1.05, fz], yaw));
        // dormers on the street side: a lead-capped box poking out of the slope, a window in it (all below the roof floor)
        if (f.street && L > 6) {
          const nd = Math.floor((L - 2) / 6.5);
          for (let i = 0; i < nd; i++) {
            const s = s0 + 1 + ((i + 0.5) / nd) * (L - 2);
            const [dx, dz] = at(s, 0.6);
            k.fine.add(M.white, place(slab(1.8, 1.05, 0.7), [dx, UPF - 0.6, dz], yaw));
            const [lx, lz] = at(s, 0.62);
            k.fine.add(lead, place(slab(2.0, 0.08, 0.86), [lx, UPF - 0.06, lz], yaw));
            windowAt(k.fine, M, at(s, 0.95), f.n, 0, UPF - 0.62, 1.1, 0.62, [1, 0]);
          }
        }
      }
    }
    // the terrace's border and its drop line (the school's terrace is its front, z -44..-32)
    const r: Rect = h.name === 'school' ? [x0, x1, -44, z1] : h.rect;
    const edges: { p0: [number, number]; u: [number, number]; n: [number, number]; len: number }[] = [
      { p0: [r[0], r[2]], u: [0, 1], n: [-1, 0], len: r[3] - r[2] },
      { p0: [r[1], r[2]], u: [0, 1], n: [1, 0], len: r[3] - r[2] },
      { p0: [r[0], r[2]], u: [1, 0], n: [0, -1], len: r[1] - r[0] },
      { p0: [r[0], r[3]], u: [1, 0], n: [0, 1], len: r[1] - r[0] },
    ];
    for (const e of edges) {
      if (h.name === 'school' && e.n[1] < 0) continue; // (the ridge roof's foot)
      const yaw = yawToward(e.n);
      const at = (s: number, out: number): [number, number] => [e.p0[0] + e.u[0] * s + e.n[0] * out, e.p0[1] + e.u[1] * s + e.n[1] * out];
      // border strips, broken round the lift holes
      let strips: Rect[] = [];
      {
        const [ax, az] = at(0, -0.85);
        const [bx, bz] = at(e.len, 0);
        strips = [[Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz)]];
      }
      for (const hole of holes) strips = strips.flatMap((q) => subtract(q, hole));
      for (const q of strips) k.fine.add(M_kerb(k), place(slab(q[1] - q[0], 0.04, q[3] - q[2]), [(q[0] + q[1]) / 2, UPF + 0.02, (q[2] + q[3]) / 2]));
      // the yellow line just inside the border where the edge drops (open below, no rail on it)
      const drops = openRuns(a, at(0, 0), e.u, e.n, e.len, 0.6, 6.5);
      for (const [t0, t1] of drops) {
        const n = Math.max(1, Math.round(t1 - t0));
        let run0 = -1;
        for (let i = 0; i <= n; i++) {
          const s = t0 + ((i + 0.5) / n) * (t1 - t0);
          const [px, pz] = at(Math.min(s, e.len), -0.5);
          const ok = i < n && openInFront(a, px, pz, UPF + 0.6) && !holes.some((hq) => inRect(hq, ...at(s, -1.05), 0.2));
          if (ok && run0 < 0) run0 = i;
          if (!ok && run0 >= 0) {
            const ra = t0 + (run0 / n) * (t1 - t0);
            const rb = t0 + (i / n) * (t1 - t0);
            const [lx, lz] = at((ra + rb) / 2, -1.05);
            if (rb - ra > 1) k.fine.add(yellow, place(slab(rb - ra - 0.3, 0.02, 0.16), [lx, UPF + 0.05, lz], yaw));
            run0 = -1;
          }
        }
      }
    }
    // chimney stacks against the town wall behind the house (on the wall, 0.25 m proud of it)
    if (Math.abs(z0 + 72) < 0.1) {
      for (const cxp of [x0 + 4.5, x1 - 4.5]) {
        const cz = z0 - 0.6 + 0.25;
        k.fine.add(chimneyM, place(chamferBox(2.6, 6.8, 1.2, 0.05), [cxp, UPF + 3.4, cz]));
        k.fine.add(M.stone, place(chamferBox(3.0, 0.3, 1.5, 0.04), [cxp, UPF + 6.8, cz]));
        for (const o of [-0.8, 0, 0.8]) k.fine.add(pot, place(cylinder(0.22, 0.28, 0.8, 8), [cxp + o, UPF + 7.3, cz]));
      }
    }
  }
}

/** Lamps under every covered floor (houses, the Church lane underpass): a row of round ceiling lights. */
function ceilingLamps(k: Kit): void {
  const { x, M } = k;
  for (const r of x.a.map.interiors ?? []) {
    if ((r.floors ?? 0) < 1) continue;
    const w = r.max[0] - r.min[0];
    const d = r.max[1] - r.min[1];
    const alongX = w >= d;
    const L = (alongX ? w : d) - 6;
    const n = Math.max(1, Math.round(L / 7));
    for (let i = 0; i < n; i++) {
      const v = -L / 2 + ((i + 0.5) / n) * L;
      const cx = (r.min[0] + r.max[0]) / 2 + (alongX ? v : 0);
      const cz = (r.min[1] + r.max[1]) / 2 + (alongX ? 0 : v);
      if (!x.a.solids.some((s) => Math.abs(s.bottom - r.top) < 0.3 && insidePiece(s, cx, cz, -0.5))) continue;
      // flush with the ceiling (above the roof cut's floor, so it opens with the ceiling)
      x.cut.add(M.dark, place(cylinder(0.5, 0.5, 0.12, 12), [cx, r.top - 0.12, cz])); // (bottom 2.5 cm under the plaster's)
      x.cut.add(M.lamp, place(cylinder(0.4, 0.4, 0.06, 12), [cx, r.top - 0.19, cz]));
    }
  }
}

/**
 * What tells the rooms apart from inside, by ceiling, upper walls and lights only (nothing on the
 * floor; everything hanging stays 4.2 m and more over it, everything on a wall within 0.1 m of it):
 *  - the Terrace: a green-papered parlour with a ceiling rose and a pendant; a cream shop with
 *    green-shaded shop lamps;
 *  - the Wren & Anchor: low black oak beams, oxblood paper in the bar and green in the back room,
 *    brass lanterns, a lit glass gantry over the bar, pumps on the counter;
 *  - St Wren's school: a white coffered ceiling, globe lamps, an honours board;
 *  - the Coachworks: whitewashed brick, iron joists, skylights between them, a hoist rail;
 *  - the Garage: strip lights in a grid, black-and-yellow hazard dado, oil stains, an enamel sign.
 */
function interiorCharacter(k: Kit, h: House, rect: Rect, top: number, faces: { c: [number, number]; n: [number, number]; len: number; h: number; room: number }[], holes: Rect[]): void {
  const { x, M } = k;
  const b = k.fineCut;
  const [x0, x1, z0, z1] = rect;
  const ix0 = x0 + 1, ix1 = x1 - 1, iz0 = z0 + 1, iz1 = z1 - 1;
  const ceilY = top - 0.16;
  const blocked = (px: number, pz: number): boolean => holes.some((q) => inRect(q, px, pz, 0.6)) || x.a.solids.some((s) => s.top > 3 && s.bottom < 3 && insidePiece(s, px, pz, 0.4));
  /** Grid of points at about `step` m over a rect, inset `m`. */
  const grid = (r: Rect, step: number, m: number): [number, number][] => {
    const nx = Math.max(1, Math.round((r[1] - r[0] - 2 * m) / step));
    const nz = Math.max(1, Math.round((r[3] - r[2] - 2 * m) / step));
    const out: [number, number][] = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) out.push([r[0] + m + ((i + 0.5) / nx) * (r[1] - r[0] - 2 * m), r[2] + m + ((j + 0.5) / nz) * (r[3] - r[2] - 2 * m)]);
    return out;
  };
  const roomRect = (ri: number): Rect => (h.split === undefined ? [ix0, ix1, iz0, iz1] : ri === 0 ? [ix0, h.split - 0.5, iz0, iz1] : [h.split + 0.5, ix1, iz0, iz1]);
  /** Paper on the upper walls (between the dado and the picture rail), with fine stripes. */
  const paper = (ri: number, col: string, stripe: string | null): void => {
    for (const f of faces) {
      if (f.room !== ri) continue;
      const yaw = yawToward(f.n);
      b.add(paint(col, 0.85), place(slab(f.len, 3.2, 0.03), [f.c[0] + f.n[0] * 0.06, 2.95, f.c[1] + f.n[1] * 0.06], yaw));
      if (!stripe) continue;
      const ns = Math.floor(f.len / 0.7);
      for (let i = 0; i < ns; i++) {
        const [px, pz] = onFace(f.c, f.n, -f.len / 2 + (i + 0.5) * (f.len / ns), 0.08);
        b.add(paint(stripe, 0.85), place(slab(0.12, 3.2, 0.02), [px, 2.95, pz], yaw));
      }
    }
  };
  /** A ceiling light close under the ceiling: a shallow shade, a glowing disc (the camera rides at 4.5-5.3 m in a room, so nothing hangs below 5.45 m). */
  const pendant = (px: number, pz: number, shade: string, glow: THREE.Material = M.lamp): void => {
    b.add(paint(shade, 0.6), place(cylinder(0.22, 0.6, 0.26, 10), [px, ceilY - 0.14, pz]));
    b.add(glow, place(cylinder(0.48, 0.48, 0.06, 10), [px, ceilY - 0.3, pz]));
  };
  const cool = glowMaterial('#e8f2ff', 1.5);
  if (h.name === 'terrace') {
    paper(0, '#3f6a4c', '#4d7a5a');
    paper(1, '#ede0bf', '#d8c8a2');
    const [p0, p1] = [roomRect(0), roomRect(1)];
    const [cx, cz] = [(p0[0] + p0[1]) / 2, (p0[2] + p0[3]) / 2];
    // the parlour: a plaster ceiling rose and a cornice
    b.add(M.white, place(chamferCylinder(1.1, 0.12, 0.04, 16), [cx, ceilY - 0.06, cz]));
    for (const pt of grid(p0, 9, 2)) if (!blocked(...pt)) pendant(pt[0], pt[1], '#c9a74a');
    for (const pt of grid(p1, 5, 1.5)) if (!blocked(...pt)) pendant(pt[0], pt[1], '#2e5a44');
  } else if (h.name === 'pub') {
    paper(0, '#6e2434', '#7e3040');
    paper(1, '#3f5a3a', null);
    // dark oak beams across the rooms (bottom at 5.5 m), brass lamps between them
    const oak = paint('#4a3424', 0.85);
    for (let z = iz0 + 1.5; z < iz1; z += 3) b.add(oak, place(slab(ix1 - ix0, 0.3, 0.36), [(ix0 + ix1) / 2, ceilY - 0.15, z]));
    for (const ri of [0, 1]) for (const pt of grid(roomRect(ri), 6, 1.5)) {
      if (blocked(...pt)) continue;
      const pz = Math.min(iz1 - 1, Math.round((pt[1] - iz0 - 1.5) / 3) * 3 + iz0 + 3); // between two beams
      pendant(pt[0], pz, '#b08a3a');
    }
    // the bar (cover x -36..-30, z -58..-48): a polished top, three pumps, a lit gantry over it
    const bar = x.a.solids.find((s) => s.top > 1.5 && s.top < 3 && insidePiece(s, -33, -53));
    if (bar) {
      const bt = bar.top;
      b.add(paint('#5a3418', 0.2), place(slab(6.3, 0.08, 10.3), [-33, bt + 0.04, -53]));
      for (const pz of [-55, -53, -51]) {
        b.add(M.dark, place(cylinder(0.07, 0.09, 0.26, 8), [-30.6, bt + 0.2, pz]));
        b.add(paint('#c9a74a', 0.2), place(cylinder(0.05, 0.05, 0.06, 8), [-30.6, bt + 0.3, pz]));
      }
      b.add(paint('#3a2a1c', 0.6), place(slab(5.6, 0.2, 9.6), [-33, 5.45, -53]));
      b.add(M.lamp, place(slab(5.0, 0.04, 9.0), [-33, 5.33, -53]));
      for (const [gx, gz] of [[-35.5, -57.5], [-30.5, -57.5], [-35.5, -48.5], [-30.5, -48.5]] as const) b.add(paint('#c9a74a', 0.2), place(cylinder(0.04, 0.04, ceilY - 5.5, 5), [gx, (ceilY + 5.5) / 2, gz]));
      for (let i = 0; i < 12; i++) b.add(paint('#cfe3e6', 0.2), place(cylinder(0.09, 0.07, 0.2, 6), [-35 + (i % 6) * 0.8, 5.2, -56 + Math.floor(i / 6) * 6]));
    }
  } else if (h.name === 'school') {
    // a white coffered ceiling (ribs every 4 m both ways), globe lamps in the coffers, an honours board
    const rib = M.white;
    for (let xx = ix0 + 4; xx < ix1; xx += 4) b.add(rib, place(slab(0.3, 0.3, iz1 - iz0), [xx, ceilY - 0.15, (iz0 + iz1) / 2]));
    for (let zz = iz0 + 4; zz < iz1; zz += 4) b.add(rib, place(slab(ix1 - ix0, 0.3, 0.3), [(ix0 + ix1) / 2, ceilY - 0.15, zz]));
    for (const pt of grid([ix0, ix1, iz0, iz1], 8, 2)) {
      if (blocked(...pt)) continue;
      const globe = new THREE.IcosahedronGeometry(0.42, 1);
      globe.scale(1, 0.5, 1);
      b.add(M.lamp, place(globe, [pt[0], ceilY - 0.2, pt[1]]));
    }
    const longest = faces.slice().sort((p, q) => q.len - p.len)[1];
    if (longest) {
      const yaw = yawToward(longest.n);
      const [px, pz] = onFace(longest.c, longest.n, 0, 0.07);
      b.add(M.wood, place(slab(3.2, 2.2, 0.06), [px, 3.2, pz], yaw));
      const [qx, qz] = onFace(longest.c, longest.n, 0, 0.1);
      b.add(paint('#2a3a2a', 0.8), place(slab(2.8, 1.8, 0.04), [qx, 3.15, qz], yaw));
      for (let i = 0; i < 6; i++) {
        const [lx, lz] = onFace(longest.c, longest.n, 0, 0.12);
        b.add(paint('#d4a84a', 0.4), place(slab(i === 0 ? 2.2 : 1.6, 0.08, 0.02), [lx, 3.85 - i * 0.24, lz], yaw));
      }
    }
  } else if (h.name === 'coach') {
    // whitewashed brick above the tiles, iron joists, skylights between them, a hoist rail and hook
    const lime = worldMaterial(LOOKS.brick, '#ffffff');
    // (3 cm proud of the plaster, 3 cm behind the picture rail's face and short of its ends: flush, they flickered)
    for (const f of faces) b.add(lime, tinted(place(slab(f.len - 0.05, 4.2, 0.03), [f.c[0] + f.n[0] * 0.065, 3.6, f.c[1] + f.n[1] * 0.065], yawToward(f.n)), '#e9e5dc'));
    const iron = paint('#2f3436', 0.6);
    for (let xx = ix0 + 2; xx < ix1; xx += 3) {
      b.add(iron, place(slab(0.3, 0.5, iz1 - iz0), [xx, ceilY - 0.25, (iz0 + iz1) / 2]));
      if (xx + 1.5 < ix1 - 0.5) for (let zz = iz0 + 3; zz < iz1 - 2; zz += 5) if (!blocked(xx + 1.5, zz)) b.add(cool, place(slab(1.6, 0.04, 2.6), [xx + 1.5, ceilY - 0.02, zz]));
    }
    b.add(paint('#c9a227', 0.6), place(slab(0.4, 0.36, iz1 - iz0 - 2), [53, ceilY - 0.58, (iz0 + iz1) / 2]));
    b.add(paint('#c9a227', 0.6), place(slab(0.9, 0.4, 0.9), [53, ceilY - 0.96, -63]));
  } else if (h.name === 'garage') {
    // strip lights in a grid, a hazard dado, oil stains on the floor, an enamel sign
    for (const pt of grid([ix0, ix1, iz0, iz1], 4.5, 1.2)) {
      if (blocked(...pt)) continue;
      b.add(M.dark, place(slab(2.6, 0.12, 0.34), [pt[0], ceilY - 0.06, pt[1]]));
      b.add(cool, place(slab(2.4, 0.06, 0.2), [pt[0], ceilY - 0.14, pt[1]]));
    }
    const black = paint('#1e1c1a', 0.6);
    for (const f of faces) {
      const yaw = yawToward(f.n);
      const ns = Math.floor(f.len / 0.9);
      for (let i = 0; i < ns; i++) {
        const [px, pz] = onFace(f.c, f.n, -f.len / 2 + (i + 0.5) * (f.len / ns), 0.09);
        b.add(black, place(slab(0.32, 0.9, 0.02), [px, 0.5, pz], yaw, new THREE.Euler(0, 0, 0.5)));
      }
    }
    const stain = paint('#2a2826', 0.6);
    for (const [sx, sz, r] of [[60, -18, 1.2], [66, -31, 0.9], [72, -20, 1.4], [57, -30, 0.8]] as const) b.add(stain, place(cylinder(r, r, 0.01, 12), [sx, 0.045, sz]));
    const f = faces.slice().sort((p, q) => q.len - p.len)[0];
    if (f) {
      const yaw = yawToward(f.n);
      const [px, pz] = onFace(f.c, f.n, -3.5, 0.08);
      b.add(paint('#24508f', 0.6), place(slab(3.2, 1.3, 0.04), [px, 3.6, pz], yaw));
      const [qx, qz] = onFace(f.c, f.n, -3.5, 0.1);
      b.add(paint('#f4efe2', 0.6), place(slab(2.6, 0.24, 0.02), [qx, 3.75, qz], yaw));
      b.add(paint('#e9c441', 0.6), place(slab(2.0, 0.16, 0.02), [qx, 3.35, qz], yaw));
    }
  }
}

/** Rect minus a hole: up to four rects. */
function subtract(r: Rect, hole: Rect): Rect[] {
  const [x0, x1, z0, z1] = r;
  const [h0, h1, k0, k1] = hole;
  if (h1 <= x0 || h0 >= x1 || k1 <= z0 || k0 >= z1) return [r];
  const out: Rect[] = [];
  if (h0 > x0) out.push([x0, h0, z0, z1]);
  if (h1 < x1) out.push([h1, x1, z0, z1]);
  const a0 = Math.max(x0, h0);
  const a1 = Math.min(x1, h1);
  if (k0 > z0) out.push([a0, a1, z0, k0]);
  if (k1 < z1) out.push([a0, a1, k1, z1]);
  return out.filter((q) => q[1] - q[0] > 0.2 && q[3] - q[2] > 0.2);
}

/** A flat detail per room so the rooms tell apart. */
function roomDetail(k: Kit, h: House, room: number, f: { c: [number, number]; n: [number, number]; len: number }): void {
  const { M } = k;
  const b = k.fineCut;
  const yaw = yawToward(f.n);
  const at = (u: number, out: number): [number, number] => onFace(f.c, f.n, u, out);
  const box = (m: THREE.Material, u: number, y: number, w: number, hh: number, out: number, d = 0.06): void => {
    const [px, pz] = at(u, out);
    b.add(m, place(slab(w, hh, d), [px, y, pz], yaw));
  };
  if (h.name === 'terrace' && room === 0) {
    // a fireplace with a mantel and a mirror
    box(paint('#2a2522', 0.8), 0, 0.8, 2.2, 1.6, 0.06, 0.1);
    box(M.stone, 0, 1.7, 3, 0.2, 0.12, 0.3);
    box(paint('#c9a74a', 0.4), 0, 2.8, 1.6, 1.4, 0.07);
    box(paint('#9fb7c4', 0.15), 0, 2.8, 1.3, 1.1, 0.09);
  } else if (h.name === 'terrace') {
    // a shop counter's back shelves
    for (const y of [1.6, 2.4, 3.2]) box(M.wood, 0, y, 5, 0.12, 0.18, 0.35);
    box(paint('#6a2a28', 0.7), 0, 2.4, 5.2, 2.2, 0.06);
  } else if (h.name === 'pub' && room === 0) {
    // the bar back: bottles on shelves and a mirror
    box(paint('#c9a74a', 0.4), 0, 3, 4, 1.6, 0.08);
    box(paint('#9fb7c4', 0.15), 0, 3, 3.6, 1.3, 0.1);
    for (let i = 0; i < 10; i++) box(paint(['#3a6a3a', '#7a4a1a', '#3a4a7a'][i % 3]!, 0.2), -2 + i * 0.45, 1.8, 0.16, 0.45, 0.2, 0.16);
    box(M.wood, 0, 1.55, 4.6, 0.1, 0.18, 0.35);
  } else if (h.name === 'pub') {
    // a dartboard and two pictures
    const [px, pz] = at(0, 0.1);
    b.add(paint('#1f1c1a', 0.7), place(chamferCylinder(0.45, 0.06, 0.01, 16), [px, 2.6, pz], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
    for (const u of [-3, 3]) {
      box(paint('#c9a74a', 0.4), u, 2.8, 1.4, 1.1, 0.07);
      box(paint('#6a8a5a', 0.7), u, 2.8, 1.1, 0.8, 0.09);
    }
  } else if (h.name === 'school') {
    // a blackboard with chalk lines and a clock
    box(M.wood, 0, 2.4, 6.4, 2.6, 0.06);
    box(paint('#24302a', 0.8), 0, 2.4, 6, 2.2, 0.08);
    for (const y of [2.9, 2.5, 2.1]) box(paint('#e8e8e0', 0.8), -0.6, y, 3.4, 0.05, 0.1);
    const [px, pz] = at(4.5, 0.08);
    b.add(M.white, place(chamferCylinder(0.45, 0.06, 0.01, 16), [px, 4, pz], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
  } else if (h.name === 'coach') {
    // white tiles to shoulder height, a tool board
    box(paint('#ece8dc', 0.4), 0, 1.4, f.len - 0.4, 0.04, 0.09);
    box(M.wood, 0, 2.6, 4, 1.8, 0.06);
    for (let i = 0; i < 7; i++) box(M.dark, -1.6 + i * 0.55, 2.6, 0.1, 0.9, 0.1);
  } else {
    // the garage: a tyre rack and an enamel sign
    for (let i = 0; i < 4; i++) {
      const [px, pz] = at(-2 + i * 1.3, 0.25);
      b.add(M.dark, place(cylinder(0.55, 0.55, 0.3, 14), [px, 0.7, pz], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
    }
    box(paint('#c9a227', 0.6), 3.5, 2.8, 2.2, 1.1, 0.06);
    box(paint('#24508f', 0.6), 3.5, 2.8, 1.9, 0.8, 0.08);
  }
}

/** A painted shopfront: stall riser, big window, fascia with a name board, an awning. */
function shopfront(k: Kit, c: [number, number], n: [number, number], w: number, i: number, s: number): void {
  const { M } = k;
  const b = k.fineCut;
  const yaw = yawToward(n);
  const at = (u: number, out: number): [number, number] => onFace(c, n, u, out);
  const cols = ['#2e5a44', '#5a2a3a', '#2a3f5f'];
  const col = cols[i % cols.length]!;
  const [fx, fz] = at(0, 0.08);
  b.add(paint(col, 0.55), place(slab(w + 0.6, 4.1, 0.14), [fx, 2.05, fz], yaw));
  b.add(M.glass, place(slab(w - 0.6, 2.4, 0.2), [fx, 2.1, fz], yaw)); // (3 cm proud of the frame, not 1 cm)
  for (const u of [-w / 6, w / 6]) {
    const [px, pz] = at(u, 0.17);
    b.add(paint(col, 0.55), place(slab(0.1, 2.4, 0.04), [px, 2.1, pz], yaw));
  }
  // fascia board (a sign in the atlas) and an awning in the team colour
  const [sx, sz] = at(0, 0.18);
  b.add(paint(col, 0.55), place(slab(w + 0.8, 0.9, 0.2), [sx, 3.95, sz], yaw));
  signQuad(b, k.M.sign, i % 2 === 0 ? 0 : 1, [sx + n[0] * 0.11, 3.95, sz + n[1] * 0.11], yaw, w - 0.2, 0.7);
  const side = sideOf(s, c[1]);
  awning(b, at(0, 0), n, w, 3.35, side === 'blue' ? TEAM.blue : TEAM.red);
}

/** A striped awning sloping out from a wall (above robot height). */
function awning(b: Batch, c: [number, number], n: [number, number], w: number, y: number, color: string): void {
  const yaw = yawToward(n);
  const out = 0.75; // (inside the cutaway's reach past the wall)
  const ang = Math.atan2(0.45, out);
  const stripes = Math.max(3, Math.round(w / 0.6));
  for (let i = 0; i < stripes; i++) {
    const u = -w / 2 + ((i + 0.5) / stripes) * w;
    const [px, pz] = onFace(c, n, u, out / 2);
    b.add(paint(i % 2 ? '#f4efe2' : color, 0.75), place(slab(w / stripes, 0.05, Math.hypot(out, 0.45)), [px, y + 0.22, pz], yaw, new THREE.Euler(ang, 0, 0)));
  }
  const [vx, vz] = onFace(c, n, 0, out);
  b.add(paint(color, 0.75), place(slab(w, 0.3, 0.04), [vx, y - 0.1, vz], yaw));
}

// ------------------------------------------------------------------ street buildings (masses)

function streetBuilding(k: Kit, p: MapPrimitive, m: Mass): void {
  const { x, M } = k;
  const a = x.a;
  const b = x.batch(p);
  const fine = x.interior(p) ? k.fineCut : k.fine;
  const [sx, hgt, sz] = p.size;
  const top = p.pos[1] + hgt / 2;
  const bottom = Math.max(0, p.pos[1] - hgt / 2);
  const rot = p.rotY ?? 0;
  const wallM = worldMaterial(m.wall.look, m.wall.color);
  // eaves cornice, a stone plinth
  b.add(M.stone, place(chamferBox(sx + 0.5, 0.4, sz + 0.5, 0.05), [p.pos[0], top - 0.15, p.pos[2]], rot));
  b.add(M.stone, place(chamferBox(sx + 0.16, 0.8, sz + 0.16, 0.04), [p.pos[0], bottom + 0.4, p.pos[2]], rot));
  // roof
  const alongZ = sz >= sx;
  const rw = alongZ ? sx : sz;
  const rd = alongZ ? sz : sx;
  const ryaw = rot + (alongZ ? 0 : 90);
  if (m.roof === 'gable') {
    b.add(M.slate, place(gableRoof(rw + 0.9, rd + 0.6, m.rise), [p.pos[0], top + 0.05, p.pos[2]], ryaw));
    for (const s of [-1, 1]) {
      const r = (ryaw * Math.PI) / 180;
      const off = s * (rd / 2 - 0.2);
      b.add(wallM, place(gableEnd(rw, m.rise, 0.4), [p.pos[0] + Math.sin(r) * off, top + 0.02, p.pos[2] + Math.cos(r) * off], ryaw)); // (base under the roof's)
    }
    // a chimney at one end
    const r = (ryaw * Math.PI) / 180;
    const off = rd / 2 - 1.2;
    b.add(worldMaterial(LOOKS.brick, '#8e4c3a'), place(chamferBox(1.4, m.rise + 1.6, 0.9, 0.04), [p.pos[0] + Math.sin(r) * off + Math.cos(r) * rw * 0.22, top + (m.rise + 1.6) / 2, p.pos[2] + Math.cos(r) * off - Math.sin(r) * rw * 0.22], ryaw));
  } else if (m.roof === 'hip') {
    b.add(M.slate, place(hipRoof(rw + 0.9, rd + 0.9, m.rise), [p.pos[0], top + 0.05, p.pos[2]], ryaw));
    if (m.name === 'market') {
      // a cupola with a little lead cap
      b.add(M.white, place(chamferBox(1.6, 1.6, 1.6, 0.05), [p.pos[0], top + m.rise + 0.4, p.pos[2]], rot));
      b.add(paint('#5a6a70', 0.5), place(hipRoof(2.2, 2.2, 1.4), [p.pos[0], top + m.rise + 1.2, p.pos[2]], rot));
      b.add(paint('#c9a74a', 0.35), place(chamferCylinder(0.15, 1.2, 0.02, 8), [p.pos[0], top + m.rise + 3, p.pos[2]]));
    }
  }
  // faces: windows on the faces that look onto open floor, the market hall's arches, quoins, timber
  for (const f of boxFaces(p)) {
    const n = f.n;
    const yaw = yawToward(n);
    const open = (u: number): boolean => openInFront(a, ...onFace(f.c, n, u, 1.5), 2);
    if (!open(0) && !open(-f.len / 3) && !open(f.len / 3)) continue;
    if (m.name === 'market') {
      // the open-sided ground floor: dark arches between stone piers
      const na = Math.max(1, Math.round(f.len / 4));
      for (let i = 0; i < na; i++) {
        const u = -f.len / 2 + ((i + 0.5) / na) * f.len;
        const aw = f.len / na - 1.1;
        // (2 cm proud of the plinth band, the arch head 2 cm behind the opening's face: flush faces flicker)
        const [px, pz] = onFace(f.c, n, u, 0.07);
        b.add(paint('#2b2723', 0.9), place(slab(aw, 3.4, 0.06), [px, 1.9, pz], yaw));
        b.add(paint('#2b2723', 0.9), place(chamferCylinder(aw / 2, 0.02, 0.005, 16), [px, 3.6, pz], yaw, new THREE.Euler(Math.PI / 2, 0, 0)));
        const [qx, qz] = onFace(f.c, n, u - f.len / na / 2, 0.12);
        if (i > 0) b.add(M.stone, place(slab(1, 5.4, 0.22), [qx, 2.7, qz], yaw));
      }
      const [cx, cz] = onFace(f.c, n, 0, 0.12);
      b.add(M.stone, place(slab(f.len, 0.45, 0.25), [cx, 5.6, cz], yaw));
    }
    if (m.windows) {
      const W = m.windows;
      const nw = Math.floor((f.len - 1.5) / W.step);
      for (const y of W.rows) {
        if (y + W.h / 2 > top - 0.5) continue;
        for (let i = 0; i < nw; i++) {
          const u = -((nw - 1) * W.step) / 2 + i * W.step;
          if (!open(u)) continue;
          // leave room for the name board over the middle of the ground floor
          if (m.sign && y < m.sign.y + 1.5 && Math.abs(u) < m.sign.w / 2 + 0.6 && y > m.sign.y - 2) continue;
          windowAt(fine, M, f.c, n, u, y, W.w, W.h, W.h > 2.5 ? [1, 2] : [1, 1], m.timber ? M.dark : M.frame);
        }
      }
    }
    if (m.quoins) {
      for (const u of [-f.len / 2 + 0.4, f.len / 2 - 0.4]) {
        const [px, pz] = onFace(f.c, n, u, 0.05);
        for (let y = bottom + 1; y < top - 0.6; y += 0.9) fine.add(M.stone, place(slab(y % 1.8 < 0.9 ? 0.8 : 0.55, 0.42, 0.1), [px, y, pz], yaw));
      }
    }
    if (m.timber) {
      const nb = Math.max(1, Math.round(f.len / 2));
      for (let i = 0; i <= nb; i++) {
        const [px, pz] = onFace(f.c, n, -f.len / 2 + (i / nb) * f.len, 0.04);
        fine.add(M.dark, place(slab(0.24, top - bottom - 1, 0.08), [px, (top + bottom) / 2 + 0.3, pz], yaw));
      }
      for (const y of [1, 5, top - 0.6]) {
        const [px, pz] = onFace(f.c, n, 0, 0.05);
        fine.add(M.dark, place(slab(f.len, 0.24, 0.09), [px, y, pz], yaw));
      }
      // a painted gate (the lych gate's doors) on the street side
      const [gx, gz] = onFace(f.c, n, 0, 0.07);
      fine.add(paint('#4a3426', 0.8), place(slab(3.4, 3.6, 0.06), [gx, 1.8, gz], yaw));
      fine.add(paint('#4a3426', 0.8), place(chamferCylinder(1.7, 0.02, 0.005, 16), [gx, 3.6, gz], yaw, new THREE.Euler(Math.PI / 2, 0, 0))); // (thinner than the leaf: not flush with it)
    }
  }
}

/** Masses that are parts of other things: the pub chimney, the school's roof ridge, the bell cote. */
function roofPiece(k: Kit, p: MapPrimitive): void {
  const { x, M } = k;
  const b = x.batch(p);
  const [sx, hgt, sz] = p.size;
  const top = p.pos[1] + hgt / 2;
  if (p.material === 'wallUp') {
    // the pub's chimney stack: a cap and pots, smoke
    b.add(M.stone, place(chamferBox(sx + 0.4, 0.35, sz + 0.4, 0.05), [p.pos[0], top + 0.1, p.pos[2]]));
    for (let i = 0; i < 4; i++) {
      const pz = p.pos[2] - sz / 2 + ((i + 0.5) / 4) * sz;
      b.add(paint('#a0563c', 0.8), place(cylinder(0.3, 0.38, 1.1, 10), [p.pos[0], top + 0.8, pz]));
    }
    x.fx.smoke.emitters.push({ pos: new THREE.Vector3(p.pos[0], top + 1.5, p.pos[2]), vel: new THREE.Vector3(0.5, 1.4, 0.2), spread: 0.5, rate: 0.9, life: 7, size: [1, 4] });
  } else if (p.material === 'roof') {
    // the school's ridge: a pitched slate roof over the block, stone gable ends. A reachable-roof
    // candidate (owner, 2026-11-13): two plain planes on round coordinates that collision can copy
    // exactly: eaves along z -72 and z -44 at the block top (+11), ridge along z -58 at +15.5
    // (1 : 3.1), gable ends at x -6 and 18; no overhang, nothing on the slopes but the bell cote
    // (a map piece). It sits on the block's flat top, so today it covers nothing a robot reaches.
    const RISE = 4.5;
    b.add(M.slate, place(gableRoof(sz, sx, RISE), [p.pos[0], top, p.pos[2]], 90));
    // (the gable ends 2.5 cm proud of the roof's ends and a little under its slopes: flush, they flickered)
    for (const s of [-1, 1]) b.add(worldMaterial(LOOKS.ashlar, '#cdbf9f'), place(gableEnd(sz - 0.1, RISE - 0.04, 0.4), [p.pos[0] + s * (sx / 2 - 0.175), top, p.pos[2]], 90));
  } else if (p.material === 'tower') {
    // the bell cote: an open arch (painted), a bell, a little spire
    for (const f of boxFaces(p)) {
      const [px, pz] = onFace(f.c, f.n, 0, 0.04);
      b.add(paint('#2b2723', 0.9), place(slab(2.6, 3.2, 0.06), [px, top - 4, pz], yawToward(f.n)));
      b.add(paint('#2b2723', 0.9), place(chamferCylinder(1.3, 0.06, 0.01, 16), [px, top - 2.4, pz], yawToward(f.n), new THREE.Euler(Math.PI / 2, 0, 0)));
    }
    b.add(paint('#b08a3a', 0.35), place(cylinder(0.5, 1.0, 1.4, 14), [p.pos[0], top - 4, p.pos[2]]));
    b.add(M.stone, place(chamferBox(sx + 0.5, 0.4, sz + 0.5, 0.05), [p.pos[0], top + 0.1, p.pos[2]]));
    b.add(M.slate, place(hipRoof(sx + 0.4, sz + 0.4, 6), [p.pos[0], top + 0.3, p.pos[2]]));
  } else {
    b.add(M.stone, place(chamferBox(sx + 0.4, 0.4, sz + 0.4, 0.05), [p.pos[0], top - 0.15, p.pos[2]], p.rotY ?? 0));
  }
}

// ------------------------------------------------------------------ cover: posters on the hoardings, marked kerb ends

/** Posters on the 3 m hoardings (screens), on the faces with open floor in front. */
function posters(k: Kit): void {
  const { x, M } = k;
  const cols = ['#c0392b', '#2f62b0', '#e9c441', '#3f8a4a', '#7a3f8a'];
  let i = 0;
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || x.cls(p).role !== 'screen' || p.material !== 'wallUp') continue;
    const bottom = p.pos[1] - p.size[1] / 2;
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      if (f.len < 3 || !openInFront(x.a, ...onFace(f.c, f.n, 0, 1.2), bottom + 1.5)) continue;
      const n = Math.max(1, Math.floor(f.len / 3.5));
      for (let j = 0; j < n; j++, i++) {
        const u = -f.len / 2 + ((j + 0.5) / n) * f.len;
        const [px, pz] = onFace(f.c, f.n, u, 0.03);
        const yaw = yawToward(f.n);
        b.add(M.white, place(slab(1.7, 2.2, 0.04), [px, bottom + 1.55, pz], yaw));
        const [qx, qz] = onFace(f.c, f.n, u, 0.05);
        b.add(paint(cols[i % cols.length]!, 0.85), place(slab(1.45, 1.4, 0.04), [qx, bottom + 1.8, qz], yaw));
        b.add(M.dark, place(slab(1.2, 0.18, 0.04), [qx, bottom + 0.85, qz], yaw));
      }
    }
  }
}

/** The culvert kerbs' ends (the drop points between them): yellow-painted caps, so the way down reads. */
function kerbEnds(k: Kit): void {
  const { x } = k;
  const yellow = paint('#e9c441', 0.6);
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || p.material !== 'trim' || p.pos[1] > 2) continue;
    const alongX = p.size[0] >= p.size[2];
    const L = alongX ? p.size[0] : p.size[2];
    for (const s of [-1, 1]) {
      const cx = p.pos[0] + (alongX ? s * (L / 2 - 0.4) : 0);
      const cz = p.pos[2] + (alongX ? 0 : s * (L / 2 - 0.4));
      x.c.near.add(yellow, place(slab(alongX ? 0.84 : p.size[0] + 0.06, p.size[1] + 0.04, alongX ? p.size[2] + 0.06 : 0.84), [cx, p.size[1] / 2 + 0.01, cz]));
    }
  }
}

// ------------------------------------------------------------------ the clock tower (landmark)

function clockTower(k: Kit): void {
  const { x, M } = k;
  const b = x.c.near;
  for (const cy of x.a.cylinders) {
    if (cy.prim.material !== 'tower') continue;
    const r = cy.hx;
    const [cx, cz] = [cy.cx, cy.cz];
    const H = cy.top;
    const ring = (rr: number, y: number, h: number, m: THREE.Material = M.stone): void => b.add(m, place(cylinder(rr, rr, h, 40), [cx, y, cz]));
    ring(r + 0.35, cy.bottom + 0.7, 1.4);
    ring(r + 0.15, 7, 0.4);
    ring(r + 0.15, 13, 0.4);
    ring(r + 0.4, H - 0.2, 0.6);
    // the clock stage: a square box on each face with a big clock face
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
      const yaw = yawToward([nx, nz]);
      const at = (out: number): [number, number] => [cx + nx * out, cz + nz * out];
      const [bx, bz] = at(r - 0.3);
      b.add(M.stone, place(chamferBox(4.6, 4.6, 1.2, 0.08), [bx, 16.4, bz], yaw));
      const [fx, fz] = at(r + 0.35);
      const rot = new THREE.Euler(Math.PI / 2, 0, 0);
      b.add(M.dark, place(chamferCylinder(2.0, 0.12, 0.02, 32), [fx, 16.4, fz], yaw, rot));
      const [wx, wz] = at(r + 0.42);
      b.add(M.white, place(chamferCylinder(1.8, 0.1, 0.02, 32), [wx, 16.4, wz], yaw, rot));
      // hour marks and hands (ten past ten)
      for (let i = 0; i < 12; i++) {
        const t = (i / 12) * Math.PI * 2;
        const [hx, hz] = onFace([wx, wz], [nx, nz], Math.sin(t) * 1.5, 0.07);
        b.add(M.dark, place(slab(i % 3 ? 0.08 : 0.16, 0.3, 0.04), [hx, 16.4 + Math.cos(t) * 1.5, hz], yaw, new THREE.Euler(0, 0, -t)));
      }
      for (const [ang, len, wd] of [[(-60 * Math.PI) / 180, 1.0, 0.16], [(60 * Math.PI) / 180, 1.45, 0.1]] as const) {
        const [hx, hz] = onFace([wx, wz], [nx, nz], Math.sin(ang) * len * 0.5, 0.1);
        b.add(M.dark, place(slab(wd, len, 0.04), [hx, 16.4 + Math.cos(ang) * len * 0.5, hz], yaw, new THREE.Euler(0, 0, -ang)));
      }
      // tall belfry louvres above, a lancet window below
      const [lx, lz] = at(r - 0.02);
      b.add(paint('#2b2723', 0.9), place(slab(1.2, 3.2, 0.5), [lx, 10, lz], yaw));
    }
    // the spire: an octagonal lead spire and a gilded vane
    b.add(M.stone, place(cylinder(r + 0.1, r + 0.1, 1.2, 8), [cx, H + 0.6, cz]));
    b.add(paint('#5f6e72', 0.45), place(cylinder(0.12, r + 0.2, 9, 8), [cx, H + 1.2 + 4.5, cz]));
    b.add(paint('#d4a84a', 0.3), place(chamferCylinder(0.3, 0.6, 0.1, 10), [cx, H + 10.4, cz]));
    b.add(paint('#d4a84a', 0.3), place(slab(1.6, 0.1, 0.4), [cx, H + 11, cz], 30));
  }
}

// ------------------------------------------------------------------ the footbridge and the bandstand

function footbridge(k: Kit): void {
  const { x } = k;
  const iron = paint('#33403e', 0.5);
  const [x0, x1, z0, z1] = FOOTBRIDGE;
  // lattice girders on the outer faces of the rails and under the deck
  for (const [px, s] of [[x0, -1], [x1, 1]] as const) {
    const len = z1 - z0;
    const n = Math.round(len / 2);
    for (let i = 0; i < n; i++) {
      const z = z0 + ((i + 0.5) / n) * len;
      x.cut.add(iron, place(slab(0.08, 2.6, 0.12), [px + s * 0.06, 6.9, z], 0, new THREE.Euler(i % 2 ? 0.7 : -0.7, 0, 0)));
    }
    x.cut.add(iron, place(slab(0.14, 0.3, len), [px + s * 0.08, 8.25, (z0 + z1) / 2]));
    x.cut.add(iron, place(slab(0.14, 0.4, len), [px + s * 0.08, 5.8, (z0 + z1) / 2]));
  }
  // lamp brackets at the ends
  for (const z of [z0 + 0.6, z1 - 0.6]) for (const px of [x0 + 0.5, x1 - 0.5]) {
    x.cut.add(iron, place(cylinder(0.08, 0.1, 3, 8), [px, 8.2 + 1.5, z]));
    x.cut.add(k.M.lamp, place(slab(0.4, 0.5, 0.4), [px, 11.2, z]));
  }
}

function bandstand(k: Kit): void {
  const { x, M } = k;
  // the plinth (x -6..22, z 0..16): stone arcading painted on its street faces
  for (const [cx, cz, n, len] of [[8, 0, [0, -1], 28], [22, 8, [1, 0], 16]] as [number, number, [number, number], number][]) {
    const na = Math.round(len / 4);
    for (let i = 0; i < na; i++) {
      const u = -len / 2 + ((i + 0.5) / na) * len;
      // (2 cm proud of the plinth band, the arch head 2 cm behind the opening's face: flush faces flicker)
      const [px, pz] = onFace([cx, cz], n, u, 0.05);
      if (!openInFront(x.a, ...onFace([cx, cz], n, u, 1.5), 2)) continue;
      x.c.near.add(paint('#4a4640', 0.9), place(slab(2.4, 3.4, 0.06), [px, 1.7, pz], yawToward(n)));
      x.c.near.add(paint('#4a4640', 0.9), place(chamferCylinder(1.2, 0.02, 0.005, 16), [px, 3.4, pz], yawToward(n), new THREE.Euler(Math.PI / 2, 0, 0)));
    }
  }
  // iron posts with finials along the bandstand rails
  const iron = paint('#33403e', 0.5);
  for (let px = 13; px <= 21; px += 2) {
    x.c.near.add(iron, place(cylinder(0.06, 0.06, 1.0, 6), [px, 8.7, 0.5]));
    x.c.near.add(paint('#d4a84a', 0.3), place(chamferCylinder(0.12, 0.2, 0.05, 8), [px, 9.3, 0.5]));
  }
  void M;
}

// ------------------------------------------------------------------ team sides: bunting, banners

function festive(k: Kit): void {
  const { x } = k;
  const line = paint('#3a3633', 0.7);
  /** A string of pennants from a to b, sagging. */
  const bunting = (a: V3, b: V3, cols: string[]): void => {
    // (in the cutaway batch: strings tied to a house front open with its wall)
    x.cut.add(line, cable(a, b, 0.9, 0.025));
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.floor(len / 0.7);
    const yaw = deg(Math.atan2(b[0] - a[0], b[2] - a[2])) + 90;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      const px = a[0] + (b[0] - a[0]) * t;
      const pz = a[2] + (b[2] - a[2]) * t;
      const py = a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * 0.9;
      const tri = solid([[[-0.22, 0, 0], [0.22, 0, 0], [0, -0.5, 0.0]], [[-0.22, 0, 0.01], [0, -0.5, 0.01], [0.22, 0, 0.01]]]);
      x.cut.add(paint(cols[i % cols.length]!, 0.8), place(tri, [px, py - 0.02, pz], yaw));
    }
  };
  const red = [TEAM.red, '#f4efe2'];
  const blue = [TEAM.blue, '#f4efe2'];
  const mid = ['#e9c441', '#3f8a4a', '#f4efe2'];
  // red's end: across High Street between the house fronts and the memorial / baffle / kiosk
  bunting([-68, 7.4, -30], [-68, 6.4, -38], red);
  bunting([-60, 7.2, -38], [-55, 8.6, -28], red);
  bunting([-50, 8.6, -28], [-44, 6.6, -38], red);
  bunting([-28, 8.4, -30], [-20, 6.6, -38], red);
  bunting([-34, 8.4, -32], [-40, 6.6, -38], red);
  // the middle: round the square
  bunting([24, 9, -28], [31.5, 12, -34], mid);
  bunting([36, 12, -29.5], [40, 3.6, -36.5], mid);
  // blue's end: the market hall, the garage and the yard wall
  bunting([70, 9.5, 4], [77, 6, -4], blue);
  bunting([62, 9.5, -2], [56, 6.4, -14], blue);
  bunting([66, 9.5, -3], [70, 6.4, -14], blue);
  bunting([54.5, 6.4, -20], [44, 3.6, -36.5], blue);
  // banners on brackets: red on the memorial, baffle and sluice house, blue on the market hall and the yard wall
  const banner = (px: number, pz: number, n: [number, number], y: number, team: 'red' | 'blue'): void => {
    const yaw = yawToward(n);
    const [bx, bz] = [px + n[0] * 0.9, pz + n[1] * 0.9];
    x.c.near.add(line, place(slab(0.08, 0.08, 1.8), [px + n[0] * 0.9, y + 0.1, pz + n[1] * 0.9], yaw));
    k.fine.add(paint(TEAM[team], 0.8), place(slab(1.2, 3, 0.04), [bx + n[0] * 0.8, y - 1.5, bz + n[1] * 0.8], yaw + 90));
    k.fine.add(paint('#f4efe2', 0.8), place(slab(1.22, 0.25, 0.05), [bx + n[0] * 0.8, y - 0.6, bz + n[1] * 0.8], yaw + 90));
    k.fine.add(paint('#f4efe2', 0.8), place(slab(1.22, 0.25, 0.05), [bx + n[0] * 0.8, y - 2.4, bz + n[1] * 0.8], yaw + 90));
  };
  banner(-48, -18, [1, 0], 8.5, 'red');
  banner(-56, -24, [-1, 0], 8.5, 'red');
  banner(-66, -26, [1, 0], 7.6, 'red');
  banner(-65, -4, [1, 0], 7.6, 'red');
  banner(-28, -28, [1, 0], 8.5, 'red');
  banner(77, -8, [-1, 0], 5.6, 'blue');
  banner(77, 2, [-1, 0], 5.6, 'blue');
  banner(76, -26, [-1, 0], 5.6, 'blue');
  banner(28, -24, [1, 0], 8.5, 'blue');
}

// ------------------------------------------------------------------ name boards (one atlas)

/** Atlas cells: 4 columns × 8 rows of 512 × 256. */
const CELLS: ({ kind: 'fascia'; text: string; sub?: string; bg: string; fg: string } | { kind: 'plate'; text: string } | { kind: 'plaque'; text: string; sub: string } | { kind: 'pub' } | { kind: 'ghost'; text: string; sub: string })[] = [
  { kind: 'fascia', text: 'W. COBB · BAKER', bg: '#2e5a44', fg: '#e9c66a' }, // 0
  { kind: 'fascia', text: 'HARTE & SON', sub: 'IRONMONGERS', bg: '#5a2a3a', fg: '#e9c66a' }, // 1
  { kind: 'fascia', text: 'THE WREN & ANCHOR', sub: 'FREE HOUSE', bg: '#1f2a24', fg: '#e9c66a' }, // 2
  { kind: 'pub' }, // 3
  { kind: 'plaque', text: "ST WREN'S SCHOOL", sub: 'FOUNDED 1874' }, // 4
  { kind: 'fascia', text: 'WRENFIELD COACHWORKS', sub: 'WHEELWRIGHTS · BODIES', bg: '#2a2622', fg: '#f2ede2' }, // 5
  { kind: 'fascia', text: 'WREN GARAGE', sub: 'REPAIRS · PETROL', bg: '#2f62b0', fg: '#f4efe2' }, // 6
  { kind: 'fascia', text: 'POST OFFICE', bg: '#b3261e', fg: '#f6e7b0' }, // 7
  { kind: 'plaque', text: 'MEMORIAL HALL', sub: 'MCMXXI' }, // 8
  { kind: 'fascia', text: 'NEWS & TEAS', sub: 'THE KIOSK', bg: '#2a3f5f', fg: '#f6e7b0' }, // 9
  { kind: 'plaque', text: 'MARKET HALL', sub: 'MARKET EVERY THURSDAY' }, // 10
  { kind: 'fascia', text: 'WREN MILL', sub: 'FLOUR & CORN', bg: '#4a3a2a', fg: '#f2e6c8' }, // 11
  { kind: 'plate', text: 'HIGH STREET' }, // 12
  { kind: 'plate', text: 'CHURCH LANE' }, // 13
  { kind: 'plate', text: 'COBB LANE' }, // 14
  { kind: 'plate', text: "BREWER'S YARD" }, // 15
  { kind: 'plate', text: 'THE SQUARE' }, // 16
  { kind: 'plate', text: 'BROOK REACH' }, // 17
  { kind: 'plate', text: 'MILL REACH' }, // 18
  { kind: 'plate', text: 'NORTH LANE' }, // 19
  { kind: 'ghost', text: 'WRENFIELD ALES', sub: 'BREWED IN THE TOWN SINCE 1820' }, // 20
  { kind: 'plaque', text: 'LYCH GATE', sub: "ST WREN'S CHURCH" }, // 21
  { kind: 'fascia', text: 'BANDSTAND', sub: 'BAND ON SUNDAYS', bg: '#2e5a44', fg: '#f2ede2' }, // 22
  { kind: 'plate', text: 'THE GREEN' }, // 23
];

let signMat: THREE.MeshStandardMaterial | null = null;
/** The name-board atlas material, with the cutaway (boards on house walls open with the room). */
function signMaterial(): THREE.MeshStandardMaterial {
  if (signMat) return signMat;
  const tex = canvasTexture(2048, 2048, (g) => {
    CELLS.forEach((s, i) => {
      const x0 = (i % 4) * 512;
      const y0 = Math.floor(i / 4) * 256;
      g.save();
      g.translate(x0, y0);
      drawSign(g, s, 512, 256);
      g.restore();
    });
  });
  tex.name = 'sign:town-atlas';
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uCutWallMin = CUTAWAY.wallMin;
    shader.uniforms.uCutWallMax = CUTAWAY.wallMax;
    shader.uniforms.uCutWall2Min = CUTAWAY.wall2Min;
    shader.uniforms.uCutWall2Max = CUTAWAY.wall2Max;
    shader.uniforms.uCutRoofMin = CUTAWAY.roofMin;
    shader.uniforms.uCutRoofMax = CUTAWAY.roofMax;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTownPos;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvTownPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTownPos;\nuniform vec3 uCutWallMin;\nuniform vec3 uCutWallMax;\nuniform vec3 uCutWall2Min;\nuniform vec3 uCutWall2Max;\nuniform vec3 uCutRoofMin;\nuniform vec3 uCutRoofMax;')
      .replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif ((all(greaterThan(vTownPos, uCutWallMin)) && all(lessThan(vTownPos, uCutWallMax))) || (all(greaterThan(vTownPos, uCutWall2Min)) && all(lessThan(vTownPos, uCutWall2Max))) || (all(greaterThan(vTownPos, uCutRoofMin)) && all(lessThan(vTownPos, uCutRoofMax)))) discard;',
      );
  };
  m.customProgramCacheKey = () => 'boltyard-town-signs';
  signMat = m;
  return m;
}

function drawSign(g: CanvasRenderingContext2D, s: (typeof CELLS)[number], w: number, h: number): void {
  const serif = '"Georgia", "Times New Roman", serif';
  const fit = (text: string, max: number, size: number, weight = '700', font = serif): void => {
    let sz = size;
    g.font = `${weight} ${sz}px ${font}`;
    while (g.measureText(text).width > max && sz > 10) {
      sz -= 2;
      g.font = `${weight} ${sz}px ${font}`;
    }
  };
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (s.kind === 'fascia') {
    g.fillStyle = s.bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = s.fg;
    g.lineWidth = 6;
    g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = s.fg;
    fit(s.text, w - 60, s.sub ? 70 : 92);
    g.fillText(s.text, w / 2, s.sub ? h * 0.42 : h / 2);
    if (s.sub) {
      fit(s.sub, w - 80, 34, '600');
      g.fillText(s.sub, w / 2, h * 0.74);
    }
  } else if (s.kind === 'plate') {
    // a street-name plate: white, black capitals, a thin red-free black border
    g.fillStyle = '#1e1e1e';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f7f5ef';
    g.fillRect(10, 10, w - 20, h - 20);
    g.strokeStyle = '#1e1e1e';
    g.lineWidth = 6;
    g.strokeRect(26, 26, w - 52, h - 52);
    g.fillStyle = '#1e1e1e';
    fit(s.text, w - 90, 96, '700', '"Arial", "Helvetica", sans-serif');
    g.fillText(s.text, w / 2, h / 2 + 4);
  } else if (s.kind === 'plaque') {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#c9a24a');
    grad.addColorStop(1, '#8a6a2a');
    g.fillStyle = '#3a2e1e';
    g.fillRect(0, 0, w, h);
    g.fillStyle = grad;
    g.fillRect(10, 10, w - 20, h - 20);
    g.fillStyle = '#2a2014';
    fit(s.text, w - 70, 64);
    g.fillText(s.text, w / 2, h * 0.42);
    fit(s.sub, w - 90, 34, '600');
    g.fillText(s.sub, w / 2, h * 0.73);
  } else if (s.kind === 'ghost') {
    g.fillStyle = 'rgba(0,0,0,0)';
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#7a4636';
    g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(240,230,205,0.78)';
    fit(s.text, w - 40, 80, '900', '"Arial Black", "Arial", sans-serif');
    g.fillText(s.text, w / 2, h * 0.42);
    fit(s.sub, w - 50, 30, '700', '"Arial", sans-serif');
    g.fillText(s.sub, w / 2, h * 0.75);
  } else {
    // the pub sign: a wren on an anchor, the name under it
    g.fillStyle = '#1f2a24';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#e9c66a';
    g.lineWidth = 8;
    g.strokeRect(12, 12, w - 24, h - 24);
    g.save();
    g.translate(120, 128);
    g.strokeStyle = '#d9d2c0';
    g.lineWidth = 12;
    g.beginPath();
    g.moveTo(0, -80);
    g.lineTo(0, 70);
    g.moveTo(-36, -50);
    g.lineTo(36, -50);
    g.stroke();
    g.beginPath();
    g.arc(0, 20, 55, 0.15 * Math.PI, 0.85 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(0, -92, 14, 0, Math.PI * 2);
    g.stroke();
    // the wren on top
    g.fillStyle = '#9a6a3a';
    g.beginPath();
    g.ellipse(18, -112, 26, 17, -0.3, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(38, -124);
    g.lineTo(60, -150);
    g.lineTo(46, -116);
    g.fill();
    g.restore();
    g.fillStyle = '#e9c66a';
    fit('THE WREN', 290, 60);
    g.fillText('THE WREN', 340, 95);
    fit('& ANCHOR', 290, 60);
    g.fillText('& ANCHOR', 340, 165);
  }
}

/** A board quad from the atlas, facing yaw. */
function signQuad(b: Batch, m: THREE.Material, cell: number, pos: V3, yaw: number, w: number, h: number): void {
  const col = cell % 4;
  const row = Math.floor(cell / 4);
  const uv: [number, number, number, number] = [col / 4 + 0.002, 1 - (row + 1) / 8 + 0.002, (col + 1) / 4 - 0.002, 1 - row / 8 - 0.002];
  b.add(m, place(wallQuad(w, h, uv), pos, yaw));
}

/** Name boards: shop and building names, the pub sign, the school plaque, street-name plates. */
function signs(k: Kit): void {
  const { x, M } = k;
  const a = x.a;
  const b = x.cut; // (the atlas material discards inside the cutaway boxes; elsewhere it draws as usual)
  /** A board on a face at (px, pz) facing n: a dark frame and the picture. */
  const board = (cell: number, px: number, pz: number, n: [number, number], y: number, w: number, h: number, frame = true): void => {
    const yaw = yawToward(n);
    // (the frame 2 cm proud of a window frame behind it, the picture 3 cm proud of the frame)
    if (frame) b.add(M.dark, place(slab(w + 0.2, h + 0.2, 0.08), [px + n[0] * 0.07, y, pz + n[1] * 0.07], yaw));
    signQuad(b, M.sign, cell, [px + n[0] * 0.14, y, pz + n[1] * 0.14], yaw, w, h);
  };
  // the street buildings' name boards, on their most open face
  for (const p of a.map.primitives) {
    const m = p.kind === 'box' && x.cls(p).role === 'mass' ? massAt(p) : undefined;
    if (!m?.sign) continue;
    const faces = boxFaces(p).map((f) => ({ f, open: [-0.3, 0, 0.3].filter((t) => openInFront(a, ...onFace(f.c, f.n, t * f.len, 3), 2)).length + (f.len > 8 ? 0.5 : 0) }));
    faces.sort((p1, q1) => q1.open - p1.open);
    const f = faces[0]!.f;
    board(m.sign.cell, f.c[0], f.c[1], f.n, Math.max(0, p.pos[1] - p.size[1] / 2) + m.sign.y, m.sign.w, m.sign.h);
  }
  // the houses
  board(2, -26, -38, [0, 1], 4.4, 6.4, 1.6); // pub fascia over the bar room
  board(4, 4.5, -32, [0, 1], 4.6, 3.2, 1.6); // school plaque by the front window
  board(5, 58, -48, [0, 1], 4.7, 7.6, 1.9); // coachworks over its street face
  board(6, 69, -14, [0, 1], 5.1, 6.4, 1.6); // garage over its forecourt door
  // the pub's hanging sign on an iron bracket at the corner by the door
  {
    const iron = paint('#262422', 0.5);
    b.add(iron, place(slab(0.1, 0.1, 1.6), [-14.6, 5.2, -37.2], 0));
    b.add(iron, place(slab(0.06, 0.6, 0.06), [-14.6, 4.9, -36.6]));
    b.add(M.dark, place(slab(0.12, 1.5, 2.6), [-14.6, 4.1, -36.6]));
    signQuad(b, M.sign, 3, [-14.52, 4.1, -36.6], 90, 2.4, 1.3);
    signQuad(b, M.sign, 3, [-14.68, 4.1, -36.6], -90, 2.4, 1.3);
  }
  // street-name plates and a ghost sign on a blank wall
  const plates: [number, number, number, [number, number], number][] = [
    [12, -73.4, -42, [-1, 0], 4.2], // High Street, on the Terrace's west end
    [12, 54, -24, [-1, 0], 4.2], // High Street, on the garage's west side
    [13, -36, -14.5, [0, 1], 2.6], // Church lane (on the kerb end? kept low)
    [14, -76.5, -56, [1, 0], 4], // Cobb lane
    [15, -48, -42, [1, 0], 4], // Brewer's yard
    [16, 20, -24, [-1, 0], 4.2], // The Square, on the post office
    [17, 46, 6, [-1, 0], 4.2], // Brook reach, on the blue landing
    [19, 66, 41, [1, 0], 4.2], // North lane
    [23, -46, 4, [0, -1], 2.4], // The Green, on the hill's retaining wall
    [18, -58, 3, [1, 0], 2.4], // Mill reach
  ];
  for (const [cell, px, pz, n, y] of plates) {
    const behind = a.solids.find((s) => s.top > y + 0.5 && insidePiece(s, px - n[0] * 0.6, pz - n[1] * 0.6));
    if (!behind) continue;
    board(cell, px + n[0] * 0.05, pz + n[1] * 0.05, n, y, 1.9, 0.48, false);
  }
  board(20, 71, 34, [0, -1], 8, 8, 4, false); // a painted advert on the blank wall over the outfall
  board(22, 22, 11, [1, 0], 3.2, 4, 1.2);
}

// ------------------------------------------------------------------ backdrop

function backdrop(x: LargeCtx): void {
  const { c, a } = x;
  const b = a.map.bounds;
  const far = c.far;
  const R = rng(0x5eed);
  // grass out to the fog (the arena footprint cut out)
  const shape = new THREE.Shape().absarc(0, 0, 520, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().moveTo(b.minX - 9, -(b.maxZ + 1)).lineTo(b.minX - 9, -(b.minZ - 1)).lineTo(b.maxX + 9, -(b.minZ - 1)).lineTo(b.maxX + 9, -(b.maxZ + 1)).closePath());
  const groundG = new THREE.ShapeGeometry(shape, 48);
  groundG.rotateX(-Math.PI / 2);
  const gm = new THREE.Mesh(finish(groundG, { lift: false }), farMaterial(worldMaterial(LOOKS.grass, '#6f9a4a', { scale: 7 })));
  gm.position.y = -0.04;
  gm.name = 'far-ground';
  c.add(gm);
  const brick = worldMaterial(LOOKS.brick, '#ffffff');
  const render = worldMaterial(LOOKS.render, '#ffffff');
  const slate = worldMaterial(LOOKS.slate, '#ffffff');
  const stoneM = worldMaterial(LOOKS.ashlar, '#cdbf9f');
  const leaves = worldMaterial(LOOKS.leaves, '#ffffff');
  const bark = paint('#5e4430', 0.6);
  const glass = paint('#3a4e60', 0.6);
  const frame = paint('#f2eee4', 0.6);
  const WALLS = ['#a8503a', '#9a4a36', '#efe8d8', '#e8dcc0', '#b4603e', '#d9cdb0', '#8e4632'];
  // a terrace of town houses: a row of narrow fronts with slate roofs and chimneys, facing the town
  const row = (x0: number, z0: number, x1: number, z1: number, depth: number): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / len;
    const uz = (z1 - z0) / len;
    // the facing direction is toward the map centre
    let nx = -uz;
    let nz = ux;
    if ((a.center[0] - x0) * nx + (a.center[1] - z0) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    let s = 0;
    let i = 0;
    while (s < len - 4) {
      const w = 6 + Math.floor(R() * 3) * 1.5;
      const h = 7 + (R() < 0.35 ? 3 : 0);
      const cx = x0 + ux * (s + w / 2) - nx * depth / 2;
      const cz = z0 + uz * (s + w / 2) - nz * depth / 2;
      const col = WALLS[(i * 5 + Math.floor(R() * 3)) % WALLS.length]!;
      const isBrick = i % 3 !== 2;
      const fy = yawToward([nx, nz]);
      far.add(isBrick ? brick : render, tinted(place(slab(w, h, depth), [cx, h / 2, cz], fy), col));
      const rise = 3 + R();
      far.add(slate, tinted(place(gableRoof(depth + 0.6, w + 0.05, rise), [cx, h, cz], fy + 90), ['#4a4f58', '#5a4a44', '#3f4650'][i % 3]!));
      far.add(brick, tinted(place(chamferBox(1, 2.2, 0.8, 0.03), [cx + ux * (w / 2 - 0.6), h + rise - 0.2, cz + uz * (w / 2 - 0.6)], fy), '#8e4c3a'));
      // windows (two rows) and a door on the front
      const fx = cx + nx * (depth / 2 + 0.04);
      const fz = cz + nz * (depth / 2 + 0.04);
      for (const wy of h > 8 ? [2, 5, 8] : [2, 5]) {
        for (const u of [-w / 4, w / 4]) {
          if (wy === 2 && u < 0) {
            far.add(paint('#ffffff', 0.6), tinted(place(slab(1.1, 2.2, 0.1), [fx + ux * u, 1.1, fz + uz * u], fy), ['#2e5a44', '#7a2e2a', '#2a3f5f', '#e9c441'][i % 4]!));
            continue;
          }
          far.add(frame, place(slab(1.3, 1.7, 0.08), [fx + ux * u, wy, fz + uz * u], fy));
          // (5 cm proud of the frame: 1 cm apart, they flickered at this distance)
          far.add(glass, place(slab(1.0, 1.4, 0.1), [fx + ux * u + nx * 0.04, wy, fz + uz * u + nz * 0.04], fy));
        }
      }
      s += w;
      i++;
    }
  };
  const o = 9;
  row(b.minX - 12, b.minZ - o, b.maxX + 12, b.minZ - o, 8);
  row(b.minX - 12, b.maxZ + o + 6, -40, b.maxZ + o + 6, 8);
  row(30, b.maxZ + o, b.maxX + 12, b.maxZ + o, 8);
  row(b.minX - o - 8, b.minZ, b.minX - o - 8, b.maxZ, 8);
  row(b.maxX + o + 8, b.minZ, b.maxX + o + 8, b.maxZ, 8);
  // the church of St Wren beyond the hill: nave, tower and a tall spire
  const [chx, chz] = [-30, b.maxZ + 40];
  far.add(stoneM, place(slab(14, 11, 30), [chx, 5.5, chz]));
  far.add(slate, tinted(place(gableRoof(15, 31, 6), [chx, 11, chz]), '#4a4f58'));
  far.add(stoneM, place(slab(8, 22, 8), [chx, 11, chz - 18]));
  far.add(paint('#5f6e72', 0.5), place(cylinder(0.2, 5.4, 22, 8), [chx, 33, chz - 18]));
  far.add(paint('#d4a84a', 0.3), place(chamferCylinder(0.3, 0.8, 0.1, 8), [chx, 44.5, chz - 18]));
  // trees in the gardens behind the rows
  const treeAt = (tx: number, tz: number, s: number): void => {
    far.add(bark, place(cylinder(0.3 * s, 0.45 * s, 5 * s, 6), [tx, 2.5 * s, tz]));
    for (let j = 0; j < 3; j++) {
      const g = finish(new THREE.IcosahedronGeometry((j === 0 ? 3.6 : 2.6) * s, 1), { edgeBoost: 0 });
      far.add(leaves, tinted(place(g, [tx + (j - 1) * 2.2 * s, (6.5 + (j === 0 ? 0.8 : 0)) * s, tz + (R() - 0.5) * 2 * s]), ['#4f8a3c', '#5e9a44', '#447c36'][j]!));
    }
  };
  for (let tx = b.minX - 10; tx < b.maxX + 10; tx += 13 + R() * 6) {
    treeAt(tx, b.minZ - 24 - R() * 8, 1 + R() * 0.4);
    if (tx > -20) treeAt(tx, b.maxZ + 26 + R() * 8, 1 + R() * 0.4);
  }
  for (let tz = b.minZ - 10; tz < b.maxZ + 10; tz += 13 + R() * 6) {
    treeAt(b.minX - 32 - R() * 8, tz, 1 + R() * 0.4);
    treeAt(b.maxX + 32 + R() * 8, tz, 1 + R() * 0.4);
  }
  for (let j = 0; j < 8; j++) treeAt(-80 + j * 8 + R() * 4, b.maxZ + 24 + R() * 10, 1.2 + R() * 0.4);
  // soft green hills far out, with a smoke plume or two from cottage chimneys
  for (let j = 0; j < 14; j++) {
    const ang = (j / 14) * Math.PI * 2;
    const r = 230 + R() * 40;
    const g = finish(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), { edgeBoost: 0, lift: false });
    g.scale(70 + R() * 30, 16 + R() * 14, 45 + R() * 20);
    far.add(leaves, tinted(place(g, [Math.cos(ang) * r, -2, Math.sin(ang) * r], deg(-ang)), ['#6a9a4a', '#5f8f44', '#78a656'][j % 3]!));
  }
  for (const [sx, sz] of [[-120, -40], [118, 30], [-60, -100], [50, 100]] as const) x.fx.smoke.emitters.push({ pos: new THREE.Vector3(sx, 11, sz), vel: new THREE.Vector3(0.6, 1.2, 0.2), spread: 0.6, rate: 0.6, life: 9, size: [1.5, 6] });
}

export default TOWN;
