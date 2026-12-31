// Orbital: the Drydock (`drydock2`), a cargo bay on an orbital shipyard, mid-shift. Sky, palette
// and backdrop draw on the old small Drydock (theme `drydock`); the rules and trims are the
// large-map engine's, this file says what each class looks like and dresses the map's own pieces.
//
// Readability (the blockout's colour coding, carried by surfaces):
//  - level by floor surface: the main deck pale steel plate (painted lanes, berth numbers), the
//    keel trench and the hatch well dark service grating, the galleries and the crane bridge
//    light galvanised catwalk grating; every drop edge an orange / black band and a painted line;
//  - team by building: red's Customs house and yard walls warm terracotta panels with lit windows
//    painted on, blue's Fuel depot cool blue cladding with white fuel tanks; team-coloured light
//    strips on each team's own walls only; neutral bulkheads blue-grey;
//  - cover by shape: 4 m container stacks pale and one tier high with straps, 9 m container
//    towers and rows deep-coloured, three tiers, a beacon on top; 3 m screens bulkhead plates;
//    parapets read as railings (mesh infill, posts, a yellow handrail);
//  - ramps grating with orange stringers and chevrons; lift frames, pad rings; the coolant spill
//    glows cyan inside a striped kerb with COOLANT / SLOW stencils.
// Landmark: the ship in its cradle, readable end to end from every berth — above robot height its
// sides flare out to a chine and a white-railed bulwark (flush with the collision box below 4 m),
// a raked bow with a forecastle points east (blue's end), a squared stern with a white deckhouse,
// lit bridge, mast, stacks, a deck crane and three engine bells points west (red's end); the
// Saddle notch shows the cut-through frames; the cradle blocks are braced steel trestles.
// The ship's deck is a roof robots drive on (2026-11-13): olive-green deck plate (no other roof
// looks like it), reached by jump pads (their rings on the lanes below), chevrons up the forecastle; the Saddle edges and
// the forecastle's sides marked as drop edges; its cover (hatch coaming, winch house, capstan,
// breakwater, deckhouse, poop) and the bulwarks are the collision pieces themselves, dressed here.
// Round the bay the out-of-bounds masses carry dock structure (a gantry crane, a hull section on a
// slip, a traffic tower with a docking arm, the Fuel farm's spheres, tanks and flare stack).
// Cost: the arena wall's furniture (perimeterKit) and the out-of-bounds pilasters and lamps
// (bulkheads) are this theme's own, in plain boxes, only where floor meets the wall — the shared
// kit's spheres and chamfered brackets were most of the map's dressing triangles.

import * as THREE from 'three';
import { decalQuad, chamferBox, chamferCylinder, cylinder, finish, pipe, place, tube, wallQuad, type V3 } from '../../../shapes';
import { decalMaterial, glowMaterial, paintDecalMaterial, worldMaterial } from '../../../materials';
import { canvasTexture, DECAL, decalUV } from '../../../textures';
import { signTexture, windowsTexture, type SignSpec } from '../../art';
import { farGround } from '../../arena';
import { yawToward } from '../../context';
import type { LargeCtx } from '../engine';
import { boxFaces, boxPoint, footRuns, outOfBoundsFaces, pitWalls, type BoxFace } from '../plan';
import { look, type Board, type Finish, type LargeThemeSpec, type Surface } from '../spec';
import type { MapPrimitive } from '../../../../../../shared/maps/types';

// ------------------------------------------------------------------ palette

/** Floor colours by level. */
const LEVEL = { sunk: '#485061', street: '#a3aab3', upper: '#cfd2d4' } as const;
const COL = {
  bulkhead: '#78828f',
  bulkheadDark: '#454c5b',
  red: '#a65a47',
  redCap: '#d8c2a8',
  blue: '#3f5f8e',
  blueCap: '#27364f',
  neutral: '#6c7583',
  screen: '#7c8695',
  cover: '#8a9098',
  railPanel: '#9aa3ad',
  ramp: '#7d8590',
  tank: '#d9dde2',
  dock: '#4a5060',
  hull: '#5e6878',
  cradle: '#3e4450',
  keelBlock: '#77736b',
  machine: '#4e6c66',
  galleryBody: '#4b5361',
  hazard: '#f2a33a',
  crane: '#e3b23c',
  primer: '#8b4a36',
  primerGreen: '#7a8676',
  boot: '#6a2c2a',
  frame: '#262a33',
  galv: '#b7bcc1',
  timber: '#9c7646',
  pipeCool: '#3aaFc0',
  pipeWhite: '#d6dbe2',
} as const;

const LOOKS = {
  plate: look('plate', 4, 0.62, 0.06, '#8e959e'),
  grate: look('grate', 2.2, 0.55, 0.05, '#8e959e'),
  panel: look('panel', 3, 0.58, 0.08, '#8e959e'),
  container: look('container', 2.6, 0.6, 0.05, '#8e959e'),
  concrete: look('concrete', 3, 0.9, 0.08, '#99928a'),
  stripe: look('stripe', 1.4, 0.6, 0.03),
};

const KIT = { metal: '#c9cfd8', dark: '#3a4052', trim: '#ff9a2e', accent: '#38e0f0', pipe: '#e8ecf2', pipe2: '#ff9a2e', lamp: '#a6d8f2', wallCap: '#8d97a8', ground: '#262b3a' };

const TEAM_GLOW = { red: '#ff5a46', blue: '#4a8dff' } as const;
const COOL_LAMP = '#a6d8f2';
/** One intensity for every cool lamp glow (one shared material; brighter blooms badly under the tunnel ceiling). */
const LAMP_I = 1.7;
const AMBER = '#ffb347';

/** Container colours: deep for the 9 m towers and rows, the same family lighter for the 4 m stacks. */
const DEEP = ['#b0603f', '#3d8a82', '#c29a3c', '#77874c', '#7a7590'];
const LIGHT = ['#e3ae8c', '#a8d3c9', '#eed597', '#cad6a4', '#d2cddd'];

const S = (lk: SurfaceLook, color: string, plates?: [number, number]): Surface => (plates ? { look: lk, color, plates } : { look: lk, color });
type SurfaceLook = (typeof LOOKS)[keyof typeof LOOKS];

/** Paint finish; roughness snapped to two values (paint materials merge per roughness: fewer draw calls). */
const paint = (color: string, rough = 0.6): Finish => ({ paint: color, rough: rough <= 0.55 ? 0.5 : 0.75 });
const dark = paint(COL.frame, 0.5);
const stripe: Finish = { look: LOOKS.stripe, color: COL.hazard };
const capDark: Finish = { look: LOOKS.panel, color: COL.bulkheadDark };
const hazard = (opacity: number): { color: string; opacity: number } => ({ color: COL.hazard, opacity });

// ------------------------------------------------------------------ which piece is which

const top = (p: MapPrimitive): number => p.pos[1] + p.size[1] / 2;
const bottom = (p: MapPrimitive): number => p.pos[1] - p.size[1] / 2;
/** The two hull halves (from the trench ceiling to 10 m). */
const isHull = (p: MapPrimitive): boolean => p.material === 'hull' && bottom(p) < -0.5 && bottom(p) > -2 && top(p) > 9;
/** The cradle blocks beside the trench ramps. */
const isCradle = (p: MapPrimitive): boolean => p.material === 'hull' && Math.abs(bottom(p)) < 0.1 && top(p) > 9;
/** The Keel block in the Midship chamber. */
const isKeelBlock = (p: MapPrimitive): boolean => p.material === 'hull' && bottom(p) < -5;
const isTower = (p: MapPrimitive): boolean => p.material === 'cargo';
const isStack = (p: MapPrimitive): boolean => p.material === 'container';
const hash = (p: MapPrimitive): number => Math.abs(Math.round(p.pos[0] * 7.3 + p.pos[2] * 13.1 + p.size[0] * 3.7));

// ------------------------------------------------------------------ stencils (one texture, one material)

/** Stencil words, one per atlas cell (2 columns × 10 rows of 4 : 1 cells). */
const STENCIL = ['BAY 07', 'BAY 08', 'BAY 09', 'BAY 10', 'BERTH 1', 'BERTH 2', 'BERTH 3', 'HULL ROAD', 'GALLERY RD', 'KEEL', 'HATCH', 'AIRLOCK', 'COOLANT', 'SLOW', 'BYC 4021', 'ORB 7735', 'MIDSHIP', 'CUSTOMS', 'PUMP ROOM', 'FRAME 40'] as const;
const ROWS = STENCIL.length / 2;
type Word = (typeof STENCIL)[number];

let stencilMat: THREE.MeshStandardMaterial | null = null;
/** Painted stencil lettering: lit, transparent, coloured per quad by vertex colour (one draw call for all). */
function stencilMaterial(): THREE.MeshStandardMaterial {
  if (stencilMat) return stencilMat;
  const tex = canvasTexture(1024, 128 * ROWS, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cw = w / 2;
    const ch = h / ROWS;
    STENCIL.forEach((word, i) => {
      const x = (i % 2) * cw;
      const y = Math.floor(i / 2) * ch;
      g.save();
      g.beginPath();
      g.rect(x, y, cw, ch);
      g.clip();
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      let size = 104;
      g.font = `900 ${size}px "Arial Black", Impact, "Helvetica Neue", sans-serif`;
      while (g.measureText(word).width > cw * 0.9 && size > 40) {
        size -= 4;
        g.font = `900 ${size}px "Arial Black", Impact, "Helvetica Neue", sans-serif`;
      }
      g.fillText(word, x + cw / 2, y + ch / 2 + 4);
      // stencil bridges and paint wear
      g.globalCompositeOperation = 'destination-out';
      g.fillRect(x, y + ch / 2 - 3, cw, 6);
      let s = i * 977 + 13;
      const R = (): number => ((s = (s * 16807) % 2147483647) / 2147483647);
      for (let k = 0; k < 90; k++) {
        g.globalAlpha = 0.25 + R() * 0.5;
        g.beginPath();
        g.arc(x + R() * cw, y + R() * ch, 1 + R() * 5, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    });
  });
  tex.anisotropy = 8;
  stencilMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexColors: true, roughness: 0.8 });
  return stencilMat;
}

function stencilUV(word: Word): [number, number, number, number] {
  const i = STENCIL.indexOf(word);
  const c = i % 2;
  const r = Math.floor(i / 2);
  return [c / 2 + 0.004, 1 - (r + 1) / ROWS + 0.004, (c + 1) / 2 - 0.004, 1 - r / ROWS - 0.004];
}

function tint(g: THREE.BufferGeometry, color: string, alpha = 1): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = (g.getAttribute('position') as THREE.BufferAttribute).count;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    out[i * 3] = c.r * alpha;
    out[i * 3 + 1] = c.g * alpha;
    out[i * 3 + 2] = c.b * alpha;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(out, 3));
  return g;
}

/** Floor lettering at (x, y, z), `w` long, its top toward direction `up` (x, z). */
function floorText(x: LargeCtx, word: Word, at: V3, w: number, up: [number, number], color = '#e9e4d6', alpha = 0.85): void {
  const yaw = (Math.atan2(-up[0], -up[1]) * 180) / Math.PI;
  x.c.decals.add(stencilMaterial(), place(decalQuad(w, w / 4, stencilUV(word), new THREE.Color(color), alpha), [at[0], at[1] + 0.03, at[2]], yaw));
}

/** Wall lettering on a face (normal n), centre (cx, y, cz), `w` long. */
function wallText(x: LargeCtx, word: Word, cx: number, y: number, cz: number, n: [number, number], w: number, color = '#e9e4d6', alpha = 0.85): void {
  x.c.decals.add(stencilMaterial(), place(tint(wallQuad(w, w / 4, stencilUV(word)), color, alpha), [cx + n[0] * 0.04, y, cz + n[1] * 0.04], yawToward(n)));
}

// ------------------------------------------------------------------ face helpers

const tangent = (n: [number, number]): [number, number] => [-n[1], n[0]];

/** A box on a box face: `u` along the face from its centre, centre height y, w along the face, h tall, d deep, its centre `out` in front of the face. */
function onFace(f: BoxFace, u: number, y: number, w: number, h: number, d: number, out: number, bevel = 0): THREE.BufferGeometry {
  const t = tangent(f.n);
  return place(chamferBox(w, h, d, bevel), [f.c[0] + t[0] * u + f.n[0] * out, y, f.c[1] + t[1] * u + f.n[1] * out], f.yaw);
}

/** A diagonal brace on a face from (u0, y0) to (u1, y1). */
function braceOnFace(f: BoxFace, u0: number, y0: number, u1: number, y1: number, w: number, d: number, out: number): THREE.BufferGeometry {
  const len = Math.hypot(u1 - u0, y1 - y0);
  const g = chamferBox(len, w, d, 0);
  // local +X after the face yaw runs along -tangent: mirror the slope to match
  g.rotateZ(Math.atan2(y1 - y0, -(u1 - u0)));
  const t = tangent(f.n);
  const um = (u0 + u1) / 2;
  return place(g, [f.c[0] + t[0] * um + f.n[0] * out, (y0 + y1) / 2, f.c[1] + t[1] * um + f.n[1] * out], f.yaw);
}

// ------------------------------------------------------------------ name boards

const SIGN = { bg: '#1d2433', fg: '#ff9a2e' };
const BOARDS: Board[] = [
  { sign: { text: 'CUSTOMS HOUSE', sub: 'RED DOCK', bg: '#8a3428', fg: '#ffe7cf', icon: 'arrow' }, at: [-71, 4], face: [1, 0], y: 6.4 },
  { sign: { text: 'FUEL DEPOT', sub: 'BLUE DOCK', bg: '#26426e', fg: '#e3eeff', icon: 'bolt' }, at: [71, -2], face: [-1, 0], y: 6.4 },
  { sign: { text: 'KEEL TUNNEL', sub: 'SERVICE TRENCH', ...SIGN, icon: 'arrow' }, at: [-52, 9], face: [-1, 0], y: 6 },
  { sign: { text: 'KEEL TUNNEL', sub: 'SERVICE TRENCH', ...SIGN, icon: 'arrow' }, at: [52, -7], face: [1, 0], y: 6 },
  { sign: { text: 'HARBOUR OFFICE', sub: 'GALLERY +7', ...SIGN, icon: 'arrow' }, at: [-32, 54], face: [0, -1], y: 4.4 },
  { sign: { text: 'TRAFFIC CONTROL', sub: 'GALLERY +7', ...SIGN, icon: 'arrow' }, at: [32, 54], face: [0, -1], y: 4.4 },
  { sign: { text: 'BRIDGE FOOT', sub: 'CRANE 2', bg: '#f2a33a', fg: '#1c2030', stripe: true, icon: 'gear' }, at: [-9, -54], face: [0, 1], y: 4.4 },
  { sign: { text: 'FUEL FARM', sub: 'NO NAKED FLAME', bg: '#26426e', fg: '#e3eeff', icon: 'flame' }, at: [50, -48], face: [0, 1], y: 4.6 },
];

// ------------------------------------------------------------------ the spec

export const ORBITAL: LargeThemeSpec = {
  id: 'orbital',
  // The old Drydock's space sky, the planet low over the open north side (a limb on the
  // horizon), a cool key from the bay's work lamps; fog a deep blue haze at 1.3–5 half-diagonals.
  look: {
    sky: { zenith: '#05081c', horizon: '#2f3480', ground: '#121430', cloud: '#6e54b8', cloudShade: '#25225c', cover: 0.22, sunGlow: '#bfe2ff', stars: true, planet: { color: '#e0875a', ring: '#ffd7a8', dir: [0.25, 0.1, 0.96], size: 0.42 } },
    fog: '#2b306a',
    fogNear: 1.4,
    fogFar: 5.0,
    sun: '#e4eeff',
    sunIntensity: 2.6,
    hemiSky: '#a3b0dc',
    hemiGround: '#4a4552',
    hemiIntensity: 1.2,
    accent: '#4ff2ff',
    hazardLiquid: 'coolant',
    exposure: 1.05,
    saturation: 1.04,
  },
  kit: KIT,
  objects: 'drydock',
  surfaces: {
    floor: { sunk: S(LOOKS.grate, LEVEL.sunk), street: S(LOOKS.plate, LEVEL.street, [4, 4]) },
    deck: { sunk: S(LOOKS.grate, LEVEL.sunk), street: S(LOOKS.plate, LEVEL.street), upper: S(LOOKS.grate, LEVEL.upper), dock: S(LOOKS.plate, COL.dock, [3, 3]) },
    ramp: S(LOOKS.grate, COL.ramp),
    mass: { red: S(LOOKS.panel, COL.red), blue: S(LOOKS.panel, COL.blue), neutral: S(LOOKS.panel, COL.neutral) },
    outOfBounds: S(LOOKS.panel, COL.bulkhead),
    perimeter: S(LOOKS.panel, COL.bulkhead),
    screen: S(LOOKS.panel, COL.screen),
    cover: S(LOOKS.plate, COL.cover),
    parapet: S(LOOKS.grate, COL.railPanel),
    cylinder: S(LOOKS.panel, COL.tank),
    plinth: S(LOOKS.panel, COL.bulkheadDark),
    block: S(LOOKS.container, LIGHT[0]!),
    spawnDock: S(LOOKS.plate, COL.dock, [3, 3]),
  },
  pieceSurface: (p, cls) => {
    if (isHull(p)) return S(LOOKS.plate, COL.hull, [6, 3]);
    // the ship's deck pieces standing on the hull: the forecastle in deck plate, the breakwater and poop in hull plate
    if (p.material === 'hull' && bottom(p) > H.top - 0.1) return p.roofFloor ? S(LOOKS.plate, DECK_COL, [3, 3]) : S(LOOKS.plate, COL.hull, [3, 3]);
    if (p.material === 'deckhouse') return S(LOOKS.panel, '#d9dde2');
    if (p.material === 'hatch') return S(LOOKS.plate, '#3f5f5c');
    if (p.material === 'winch') return S(LOOKS.panel, COL.crane);
    if (p.material === 'bulwark') return S(LOOKS.plate, '#cfd4db', [3, 3]);
    if (isCradle(p)) return S(LOOKS.panel, COL.cradle);
    if (isKeelBlock(p)) return S(LOOKS.concrete, COL.keelBlock);
    if (isTower(p)) return S(LOOKS.container, DEEP[hash(p) % DEEP.length]!);
    if (isStack(p)) return S(LOOKS.container, LIGHT[hash(p) % LIGHT.length]!);
    if (p.material === 'machine') return S(LOOKS.panel, COL.machine);
    // decks whose roof is the gallery: a dark structure under a catwalk skin (trims.roof)
    if (cls.role === 'roof' && !cls.team) return S(LOOKS.panel, COL.galleryBody);
    return undefined;
  },
  trims: {
    mass: {
      cornice: { red: { look: LOOKS.panel, color: COL.redCap }, blue: { look: LOOKS.panel, color: COL.blueCap }, neutral: capDark },
      plinth: { red: dark, blue: dark, neutral: dark },
    },
    wall: { cap: { red: { look: LOOKS.panel, color: COL.redCap }, blue: { look: LOOKS.panel, color: COL.blueCap }, neutral: capDark }, strap: dark },
    roof: { neutral: { skin: { look: LOOKS.grate, color: LEVEL.upper }, band: capDark } },
    deckBeams: { look: LOOKS.panel, color: COL.frame },
    screenCap: capDark,
    cylinder: { cap: paint('#9aa2ad', 0.5), foot: dark },
  },
  edges: { band: stripe, rimKerb: { look: LOOKS.panel, color: COL.frame }, line: hazard(0.85) },
  pitWalls: { facing: { look: LOOKS.panel, color: '#4a5262' }, joints: dark, pipes: [paint(COL.pipeCool, 0.4), paint(COL.pipeWhite, 0.4)] },
  ramps: { stringers: stripe, treads: dark, chevrons: hazard(0.85) },
  // wall furniture (lamps, pipes, signs, buttresses): perimeterKit, a third of the shared kit's triangles
  perimeter: {
    pilasters: { finish: capDark, step: 6 },
    line: hazard(0.85),
  },
  // pilasters and lamps on the out-of-bounds faces: bulkheads (plain boxes)
  outOfBounds: { line: hazard(0.85) },
  bases: true,
  liquids: { kerb: hazard(0.85) },
  markings: { liftFrame: hazard(0.85), padRing: { ring: '#4ff2ff', hatch: hazard(0.85) } },
  lamps: { strip: COOL_LAMP, intensity: LAMP_I, pool: { color: COOL_LAMP, opacity: 0.22 } },
  boards: { frame: dark, list: BOARDS },
  floor: { detail: 'industrial', wear: { grime: 0.22, sunk: { color: '#1f6f7a', opacity: 0.3 } } },
  // cool dust motes hanging in the lamp light, from the trench up past the galleries
  particles: { smoke: '#dfe6f0', motes: { count: 650, top: 14, drift: { color: '#bff2ff', size: 0.05, fall: -0.04, sway: 0.4, additive: true, opacity: 0.42 } } },
  claims: (p) => /^(hull|cargo|container|deckhouse|hatch|winch|bulwark)$/.test(p.material),
  backdrop: (x) => {
    farGround(x.c, 'plate');
    orbitalBackdrop(x);
  },
  landmark: (x) => {
    hull(x);
    cradles(x);
    containers(x);
    railings(x);
    craneBridge(x);
    fuelDepot(x);
    customsHouse(x);
    teamStrips(x);
    galleries(x);
    bulkheads(x);
    perimeterKit(x);
    dockStructures(x);
    rooms(x);
    holdFloor(x);
    stencils(x);
  },
};

// ------------------------------------------------------------------ the ship

/** A section of a loft: a convex polygon in (z, y) at station x. */
interface Station {
  x: number;
  pts: [number, number][];
}

/**
 * A solid lofted along x through convex sections of the same point count, flat-shaded (chunky
 * facets), its ends capped. Faces are wound away from each section's centre, so the order of
 * the points round a section does not matter, only that it is the same at every station.
 */
export function loft(st: readonly Station[], cap = true): THREE.BufferGeometry {
  const pos: number[] = [];
  const tri = (a: V3, b: V3, c: V3, want: V3): void => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    if (Math.hypot(n[0], n[1], n[2]) < 1e-7) return;
    const ok = n[0] * want[0] + n[1] * want[1] + n[2] * want[2] >= 0;
    pos.push(...a, ...(ok ? b : c), ...(ok ? c : b));
  };
  const cen = (s: Station): [number, number] => [s.pts.reduce((t, p) => t + p[0], 0) / s.pts.length, s.pts.reduce((t, p) => t + p[1], 0) / s.pts.length];
  const P = (s: Station, j: number): V3 => [s.x, s.pts[j]![1], s.pts[j]![0]];
  for (let i = 0; i + 1 < st.length; i++) {
    const s0 = st[i]!;
    const s1 = st[i + 1]!;
    const c0 = cen(s0);
    const c1 = cen(s1);
    const n = s0.pts.length;
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      const mz = (s0.pts[j]![0] + s0.pts[k]![0] + s1.pts[j]![0] + s1.pts[k]![0]) / 4 - (c0[0] + c1[0]) / 2;
      const my = (s0.pts[j]![1] + s0.pts[k]![1] + s1.pts[j]![1] + s1.pts[k]![1]) / 4 - (c0[1] + c1[1]) / 2;
      const want: V3 = [0, my, mz];
      tri(P(s0, j), P(s0, k), P(s1, k), want);
      tri(P(s0, j), P(s1, k), P(s1, j), want);
    }
  }
  if (cap && st.length > 1) {
    const dir = Math.sign(st[st.length - 1]!.x - st[0]!.x) || 1;
    for (const [s, w] of [[st[0]!, -dir], [st[st.length - 1]!, dir]] as const)
      for (let j = 1; j + 1 < s.pts.length; j++) tri(P(s, 0), P(s, j), P(s, j + 1), [w, 0, 0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return finish(g, { edgeBoost: 0.06 });
}

/** 0..1 smooth step. */
const smooth = (t: number): number => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/** The hull's collision: x ±5..34, z ±14, top 10 (the Saddle notch between the halves). */
const H = { z: 14, top: 10, end: 34, saddle: 5 } as const;
/**
 * The ship's deck robots drive on (drydock2.ts, 2026-11-13): both halves of the hull top, reached
 * by jump pads only, the forecastle on the bow (a 1 : 3 slope
 * x 22..31 to 13 m over z ±9, flat to x 33), the breakwater (x 33..34, top 16), the stern's
 * deckhouse and poop (x -34..-32, top 13), bulwarks inside the box (z ±13..14). The pieces are
 * read from the map; these numbers only shape what stands past the box (bow, stern).
 */
const DECK = { foreTop: 13, poop: -32 } as const;
/** Deck plate: olive-green steel, nothing like the blue-grey hull or the pale galvanised galleries. */
const DECK_COL = '#5f7a5c';
/** The drawn bow past the breakwater (x 34..49): the forecastle level carried on, then the stem rising. */
const bowDeck = (x: number): number => DECK.foreTop + Math.max(0, x - 40) * 0.42;
/** Hull flare (0 at the Saddle cut, 1 from 10 m out): the plating runs flush into the cut. */
const flare = (s: number): number => smooth((s - 5.25) / 4.75);
/** Full width of the flared side at the deck, amidships. */
const BEAM = 15.6;

const isDeckPiece = (p: MapPrimitive): boolean => !!p.roofFloor && p.material === 'hull';
/** The bulwark boxes (z ±13..14 on the deck). */
const bulwarksOf = (x: LargeCtx): MapPrimitive[] => x.a.map.primitives.filter((p) => p.kind === 'box' && p.material === 'bulwark');
/** Top of the bulwark at station x on one side (side ±1), or the deck where there is none. */
function bulwarkTop(bw: readonly MapPrimitive[], x: number, side: number): number {
  let best: MapPrimitive | null = null;
  let gap = Infinity;
  for (const p of bw) {
    if (Math.sign(p.pos[2]) !== side) continue;
    const d = Math.max(0, Math.abs(x - p.pos[0]) - p.size[0] / 2);
    if (d < gap - 1e-6) {
      gap = d;
      best = p;
    }
  }
  return best && gap < 1.5 ? top(best) : H.top;
}

/**
 * One side's skin amidships (z > 0; mirrored by `side`): from the box face at 4 m (flush,
 * within 0.3 m below robot height) flaring out to the chine at the deck, then up the outside of
 * the bulwark box to its top (`bt`), the cap reaching in over the box to its inner face (z 13).
 * The skin stands 3 cm proud of the box (top and inner face) so the two never share a face.
 */
function sideSkin(x: number, side: number, bt: number): Station {
  const f = flare(Math.abs(x));
  const pts: [number, number][] = [
    [14.05, 4],
    [14.25, 4],
    [14.25 + 0.85 * f, 7],
    [14.25 + 1.25 * f, H.top],
    [14.25 + 1.35 * f, bt + 0.03],
    [12.97, bt + 0.03],
    [12.97, H.top],
  ];
  return { x, pts: pts.map(([z, y]) => [z * side, y]) };
}

/** Half-widths and heights of a full section past the box (bow or stern). */
interface Full {
  yb: number;
  yt: number;
  wb: number;
  wt: number;
}
function fullSection(x: number, s: Full): Station {
  const wc = s.wt * 0.995;
  const wm = s.wb + (wc - s.wb) * 0.75;
  const ym = s.yb + (s.yt - s.yb) * 0.45;
  const yc = s.yb + (s.yt - s.yb) * 0.85;
  return {
    x,
    pts: [
      [-s.wb, s.yb],
      [s.wb, s.yb],
      [wm, ym],
      [wc, yc],
      [s.wt, s.yt],
      [-s.wt, s.yt],
      [-wc, yc],
      [-wm, ym],
    ],
  };
}

/** The bow past x 34 (behind the breakwater): an elliptic waterline, a V forefoot rising over the cradles. */
function bowAt(x: number): Full {
  const t = (x - H.end) / (49 - H.end);
  const k = Math.max(0.03, Math.sqrt(Math.max(0, 1 - t * t)));
  const u = Math.max(0, (x - H.end) / 15);
  return { yb: x <= H.end ? 4 : 9.9 + 3.0 * Math.pow(u, 1.4), yt: bowDeck(x), wb: 14.25 * (1 - 0.75 * u) * k, wt: BEAM * k };
}

/**
 * The stern past the poop's face (x -32): the poop deck (13 m, the collision box's top; drawn 2.5 cm
 * under it, not flush) over a squared transom at x -36.5.
 */
function sternAt(x: number): Full {
  const s = -x;
  const k = 1 - 0.1 * Math.max(0, (s - 32) / 4.5);
  return { yb: s <= 33.7 ? 4 : 9.9, yt: DECK.foreTop - 0.025, wb: 14.25 * k * (s <= 33.7 ? 1 : 0.9), wt: BEAM * k };
}

/** A thin strip along a ribbon of stations: per station, the (z, y) of its inner-bottom corner and its size. */
function strip(xs: readonly number[], at: (x: number) => { z: number; y: number }, w: number, h: number, side: number): THREE.BufferGeometry {
  return loft(xs.map((x) => {
    const { z, y } = at(x);
    return { x, pts: [[z * side, y], [(z + w) * side, y], [(z + w) * side, y + h], [z * side, y + h]] };
  }));
}

let solidUV: [number, number, number, number] | null = null;
/** A tiny patch of the decal atlas's solid disc: a flat painted line. */
function SOLID_UV(): [number, number, number, number] {
  if (solidUV) return solidUV;
  const [u0, v0, u1, v1] = decalUV(DECAL.circleSolid);
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  return (solidUV = [cu - 0.01, cv - 0.01, cu + 0.01, cv + 0.01]);
}

/** The hull halves: a ship's shape above robot height — flared plating, sheer, bow, stern, superstructure — and the deck robots use. */
function hull(x: LargeCtx): void {
  const plate = x.mat({ look: LOOKS.plate, color: COL.hull });
  const seam = x.mat(paint('#3a414d', 0.5));
  const primer = x.mat(paint(COL.primer, 0.75));
  const primerG = x.mat(paint(COL.primerGreen, 0.75));
  const boot = x.mat(paint(COL.boot, 0.6));
  const sheer = x.mat(paint('#ff9a2e', 0.5));
  const white = x.mat({ look: LOOKS.panel, color: '#d9dde2' });
  const rail = x.mat(paint('#e8ecf2', 0.5));
  const frameMat = x.mat(paint(COL.frame, 0.6));
  const ribMat = x.mat(paint('#7c4636', 0.7));
  const yellow = x.mat(paint(COL.crane, 0.5));
  const deckMat = x.mat({ look: LOOKS.plate, color: DECK_COL });
  const timber = x.mat(paint(COL.timber, 0.85));
  const stripeMat = x.mat(stripe);
  const edgeLine = paintDecalMaterial(COL.hazard, 0.85);
  const walkLine = paintDecalMaterial('#e9e4d6', 0.55);
  const run = glowMaterial(COOL_LAMP, LAMP_I);
  const amber = glowMaterial(AMBER, 3);
  const win = glowMaterial('#bff4ff', 1.6);
  const bell = x.mat(paint('#2b2f36', 0.5));
  const prims = x.a.map.primitives;
  const halves = prims.filter((p) => p.kind === 'box' && isHull(p));
  const bw = bulwarksOf(x);
  for (const east of [true, false]) {
    const sgn = east ? 1 : -1;
    const mine = halves.filter((p) => Math.sign(p.pos[0]) === sgn);
    if (!mine.length) continue;
    // the biggest piece of the half carries the dressing of the whole half
    const main = mine.reduce((a, p) => (p.size[0] * p.size[2] > a.size[0] * a.size[2] ? p : a));
    const b = x.batch(main);
    // ---- the lower band (0..4 m) on the outer faces and the cut face toward the Saddle
    for (const p of mine) {
      for (const f of boxFaces(p)) {
        const alongX = Math.abs(f.n[1]) > 0.5;
        const ax = Math.abs(f.c[0]);
        const az = Math.abs(f.c[1]);
        const cutFace = !alongX && Math.abs(ax - H.saddle) < 0.01 && f.n[0] === -sgn;
        if (cutFace) {
          // the Saddle: a cut through the hull — dark section, frame ribs, striped cut edges (y 7..10)
          b.add(frameMat, onFace(f, 0, 8.5, f.len - 0.2, 2.9, 0.06, 0.03));
          const k = Math.round(f.len / 2.4);
          for (let i = 0; i <= k; i++) b.add(ribMat, onFace(f, -f.len / 2 + 0.4 + (i / k) * (f.len - 0.8), 8.5, 0.28, 2.84, 0.16, 0.08));
          b.add(ribMat, onFace(f, 0, 8.6, f.len - 0.4, 0.22, 0.14, 0.08));
          b.add(stripeMat, onFace(f, 0, H.top - 0.17, f.len, 0.34, 0.08, 0.06));
          for (const s of [-1, 1]) b.add(stripeMat, onFace(f, s * (f.len / 2 - 0.3), 8.5, 0.6, 3, 0.1, 0.07));
          continue;
        }
        const outer = alongX ? Math.abs(az - H.z) < 0.01 : Math.abs(ax - H.end) < 0.01;
        if (!outer) continue; // faces between the half's own pieces
        b.add(boot, onFace(f, 0, 0.7, f.len, 1.4, 0.07, 0.04));
        b.add(frameMat, onFace(f, 0, 0.18, f.len, 0.36, 0.3, 0.15));
        b.add(seam, onFace(f, 0, 3.6, f.len, 0.1, 0.06, 0.03));
        const cols = Math.max(1, Math.round(f.len / 4.8));
        const cw = f.len / cols;
        for (let i = 1; i < cols; i++) b.add(seam, onFace(f, -f.len / 2 + i * cw, 2.7, 0.1, 2.6, 0.06, 0.03));
        if (alongX) {
          let s = Math.round(p.pos[0] * 3 + f.n[1] * 11) >>> 0;
          const R = (): number => ((s = (s * 1103515245 + 12345) >>> 0) % 1000) / 1000;
          for (let i = 0; i < cols; i++) {
            const r = R();
            if (r < 0.3) b.add(r < 0.2 ? primer : primerG, onFace(f, -f.len / 2 + (i + 0.5) * cw, 2.5, cw - 0.25, 2.0, 0.05, 0.035));
          }
        } else {
          // the end over the trench ramp: a striped keel-tunnel portal frame
          b.add(stripeMat, onFace(f, 0, 9.6, f.len, 0.5, 0.1, 0.06));
        }
      }
    }
    // ---- the skin: flared sides amidships up the outside of the bulwarks, then the bow (east) or the stern (west)
    // (the skin's ends 2.5 cm past the bulwark's at the Saddle and the half's at the bow, the rail's
    // 2.5 cm off the skin's, the stern's start 2.5 cm behind the poop's face: flush end faces flicker)
    const midAbs = east ? [5.225, 6.5, 8, 10, 14, 20, 26.99, 27.01, 30, H.end + 0.025] : [5.225, 6.5, 8, 10, 14, 20, 26.99, 27.01, -DECK.poop];
    const mid = midAbs.map((v) => v * sgn);
    const railMid = [5.2 * sgn, ...mid.slice(1, -1), (midAbs[midAbs.length - 1]! - 0.025) * sgn];
    const ends = east ? [H.end, 35, 37, 39, 40, 42, 44, 45.5, 47, 48.2, 49] : [DECK.poop - 0.025, -33, -33.6, -33.7, -35, -36.5];
    const full = (v: number): Station => fullSection(v, east ? bowAt(v) : sternAt(v));
    for (const side of [-1, 1]) {
      b.add(plate, loft(mid.map((v) => sideSkin(v, side, bulwarkTop(bw, v, side)))));
      // the bulwark's cap rail and an orange chine stripe along the flare
      b.add(rail, strip(railMid, (v) => ({ z: 12.95, y: bulwarkTop(bw, v, side) }), 1.2, 0.1, side));
      b.add(sheer, strip(mid.slice(2), (v) => { const f = flare(Math.abs(v)); return { z: 14.24 + 1.25 * f, y: H.top - 0.35 }; }, 0.08, 0.32, side));
      // running lights in dashes along the outside of the bulwark
      for (let v = 11; v < 30; v += 3) b.add(run, place(chamferBox(1.9, 0.09, 0.06, 0), [v * sgn, 10.85, side * (BEAM + 0.01)]));
      b.add(amber, place(chamferBox(0.35, 0.35, 0.25, 0), [10 * sgn, 10.85, side * (BEAM + 0.05)]));
      // the ends: bulwark on the full sections, cap rail, chine stripe
      b.add(plate, strip(ends, (v) => ({ z: (east ? bowAt(v) : sternAt(v)).wt - 0.6, y: (east ? bowAt(v) : sternAt(v)).yt - 0.05 }), 0.65, 1.25, side));
      b.add(rail, strip(ends, (v) => ({ z: (east ? bowAt(v) : sternAt(v)).wt - 0.62, y: (east ? bowAt(v) : sternAt(v)).yt + 1.2 }), 0.7, 0.12, side));
    }
    b.add(plate, loft(ends.map(full)));
    // ---- the deck: olive plate skin on the deck pieces' tops, a white walkway line, drop edges
    for (const p of mine) {
      if (!p.roofFloor) continue;
      const [sx, , sz] = p.size;
      b.add(deckMat, place(chamferBox(sx - 0.04, 0.04, sz - 0.04, 0), [p.pos[0], top(p) + 0.02, p.pos[2]]));
    }
    // the Saddle edge (a 3 m drop onto the bridge deck, the way down): the cut face's stripe is its band; a painted line on the deck
    x.c.decals.add(edgeLine, place(decalQuad(2 * 13 - 0.4, 0.16, SOLID_UV()), [(H.saddle + 0.45) * sgn, H.top + 0.02, 0], 90));
    // walkway: painted lines either side of the hatch coaming / along the deckhouse
    if (east) {
      for (const zs of [-1, 1]) x.c.decals.add(walkLine, place(decalQuad(7.6, 0.12, SOLID_UV()), [18.2, H.top + 0.025, zs * 6.4], 0));
    } else {
      for (const zs of [-1, 1]) x.c.decals.add(walkLine, place(decalQuad(11, 0.12, SOLID_UV()), [-23, H.top + 0.025, zs * 10.5], 0));
    }
    if (east) forecastle(x, b, { deckMat, stripeMat, edgeLine, frameMat, amber, sheer, yellow, timber, hatchMat: x.mat({ look: LOOKS.plate, color: '#2f4d4a' }) });
    else superstructure(x, b, { white, win, frameMat, yellow, amber, sheer, bell, run, stripeMat });
    // keel frames under the hull, over the tunnel (within 0.3 m of the ceiling)
    for (let xx = H.saddle + 1.5; xx < H.end - 1; xx += 3) b.add(frameMat, place(chamferBox(0.35, 0.22, 2 * H.z - 0.4, 0), [xx * sgn, -1.11, 0]));
  }
  // the Keel block: a keel-block stack with timber caps and an amber warning band
  for (const p of prims) {
    if (p.kind !== 'box' || !isKeelBlock(p)) continue;
    const b = x.batch(p);
    for (const y of [bottom(p) + 2, bottom(p) + 4]) b.add(timber, place(chamferBox(p.size[0] + 0.12, 0.35, p.size[2] + 0.12, 0.03), [p.pos[0], y, p.pos[2]]));
    b.add(stripeMat, place(chamferBox(p.size[0] + 0.1, 0.5, p.size[2] + 0.1, 0.02), [p.pos[0], bottom(p) + 0.25, p.pos[2]]));
    b.add(amber, place(chamferBox(p.size[0] + 0.14, 0.12, p.size[2] + 0.14, 0), [p.pos[0], bottom(p) + 3.0, p.pos[2]]));
  }
}

/**
 * The bow deck's own pieces: the forecastle (claimed: its sides marked as drop edges, chevrons up the slope; a bulkhead plate on
 * them), the breakwater (a V of steel), the hatch coaming with its lid, the winch house and its
 * drum, the capstan; the jackstaff and the hull code on the bow past the breakwater.
 */
function forecastle(x: LargeCtx, b: ReturnType<LargeCtx['batch']>, m: Record<'deckMat' | 'stripeMat' | 'edgeLine' | 'frameMat' | 'amber' | 'sheer' | 'yellow' | 'timber' | 'hatchMat', THREE.Material>): void {
  const prims = x.a.map.primitives;
  for (const p of prims) {
    if (!(isDeckPiece(p) && bottom(p) > H.top - 0.1)) continue;
    // the forecastle's sides (z ±9): drops of 0..3 m onto the side passages — a band and a line along the top edge
    const z = p.size[2] / 2;
    const x0 = p.pos[0] - p.size[0] / 2;
    const x1 = p.pos[0] + p.size[0] / 2;
    const y0 = bottom(p);
    const rise = p.kind === 'ramp' ? p.size[1] : 0;
    const len = Math.hypot(x1 - x0, rise);
    const pitch = Math.atan2(rise, x1 - x0);
    for (const s of [-1, 1]) {
      const yMid = p.kind === 'ramp' ? y0 + rise / 2 : top(p);
      const g = chamferBox(len, 0.32, 0.06, 0.01);
      g.rotateZ(pitch);
      b.add(m.stripeMat, place(g, [(x0 + x1) / 2, yMid - 0.16, s * (z + 0.03)]));
      const d = decalQuad(Math.max(0.2, len - 0.4), 0.16, SOLID_UV());
      d.rotateZ(pitch);
      x.c.decals.add(m.edgeLine, place(d, [(x0 + x1) / 2, yMid + 0.02, s * (z - 0.45)], 0));
    }
    // the slope is claimed (no ramp stringers or treads on a deck): two painted chevrons up its
    // middle say it is drivable, in the hazard paint every ramp's chevrons use
    if (p.kind === 'ramp') {
      // on the two lanes either side of the hatch coaming (z ±6.5), where robots drive up: the coaming hides the middle
      for (const zs of [-6.5, 6.5])
        for (const f of [0.25, 0.65]) {
          const cx = x0 + f * (x1 - x0);
          x.c.decals.add(m.edgeLine, place(decalQuad(2.6, 2.6, decalUV(DECAL.chevron)), [cx, y0 + f * rise + 0.035, p.pos[2] + zs], 270, new THREE.Euler(pitch, 0, 0)));
        }
    }
  }
  // the breakwater: a V of plate standing forward of the forecastle's flat, braced, a striped cap
  for (const p of prims) {
    if (p.kind !== 'box' || p.material !== 'hull' || p.roofFloor || bottom(p) < H.top - 0.1 || p.pos[0] < 0) continue;
    for (let zz = -12; zz <= 12; zz += 3) b.add(m.frameMat, place(chamferBox(0.22, top(p) - bottom(p) - 0.3, 0.22, 0), [p.pos[0] - p.size[0] / 2 - 0.11, (top(p) + bottom(p)) / 2, zz]));
    b.add(m.stripeMat, place(chamferBox(p.size[0] + 0.12, 0.3, p.size[2] + 0.12, 0.02), [p.pos[0], top(p) - 0.12, p.pos[2]]));
  }
  // the hatch coaming: dark teal sides (the surface), a raised lid in three panels with cleats
  for (const p of prims) {
    if (p.kind !== 'box' || p.material !== 'hatch') continue;
    const t = top(p);
    for (let i = -1; i <= 1; i++) b.add(m.hatchMat, place(chamferBox(p.size[0] - 0.3, 0.22, p.size[2] / 3 - 0.2, 0.06), [p.pos[0], t + 0.1, p.pos[2] + (i * p.size[2]) / 3]));
    b.add(m.sheer, place(chamferBox(p.size[0] + 0.08, 0.16, p.size[2] + 0.08, 0.02), [p.pos[0], t - 0.1, p.pos[2]]));
    for (const s of [-1, 1]) for (let k = -1; k <= 1; k++) b.add(m.frameMat, place(chamferBox(0.3, 0.3, 0.12, 0), [p.pos[0] + k * 1.6, t - 0.5, p.pos[2] + s * (p.size[2] / 2 + 0.06)]));
  }
  // the winch house (3 m box, yellow): a drum on top, a frame band; the capstan (cylinder): a cap and whelps
  for (const p of prims) {
    if (p.material !== 'winch') continue;
    const t = top(p);
    if (p.kind === 'box') {
      b.add(m.frameMat, place(chamferBox(p.size[0] + 0.1, 0.3, p.size[2] + 0.1, 0.02), [p.pos[0], t - 0.13, p.pos[2]]));
      const drum = cylinder(0.75, 0.75, p.size[2] - 0.6, 14);
      drum.rotateX(Math.PI / 2);
      b.add(m.frameMat, place(drum, [p.pos[0], t + 0.75, p.pos[2]]));
      for (const s of [-1, 1]) b.add(m.yellow, place(chamferBox(p.size[0] - 0.4, 1.7, 0.2, 0.04), [p.pos[0], t + 0.85, p.pos[2] + s * (p.size[2] / 2 - 0.2)]));
    } else {
      const r = p.size[0] / 2;
      b.add(m.frameMat, place(cylinder(r * 0.8, r * 0.8, 0.4, 14), [p.pos[0], t + 0.2, p.pos[2]]));
      b.add(m.sheer, place(cylinder(r + 0.03, r + 0.03, 0.18, 14), [p.pos[0], t - 0.4, p.pos[2]]));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        b.add(m.frameMat, place(chamferBox(0.16, p.size[1] - 0.5, 0.16, 0), [p.pos[0] + Math.cos(a) * (r + 0.05), bottom(p) + (p.size[1] - 0.5) / 2 + 0.1, p.pos[2] + Math.sin(a) * (r + 0.05)]));
      }
    }
  }
  // the stem: a jackstaff with an amber light, the hull code on both bows
  b.add(m.frameMat, place(chamferBox(0.2, 4, 0.2, 0), [48.6, bowDeck(48.6) + 2.2, 0]));
  b.add(m.amber, place(chamferBox(0.45, 0.45, 0.45, 0.05), [48.6, bowDeck(48.6) + 4.3, 0]));
  for (const side of [-1, 1]) {
    const v = 39;
    const w0 = bowAt(v - 0.5).wt;
    const w1 = bowAt(v + 0.5).wt;
    const n: [number, number] = [-(w1 - w0) * 1, side];
    const l = Math.hypot(n[0], n[1]);
    wallText(x, 'ORB 7735', v, bowDeck(v) - 0.9, side * (bowAt(v).wt + 0.06), [n[0] / l, n[1] / l], 3.6, '#ece6d6', 0.85);
  }
}

/**
 * The stern's deckhouse (the collision box, white panels), lit bridge on top, stacks, mast and a
 * deck crane on its roof (nothing stands on the deck round it), the poop's bulwark, engine bells.
 */
function superstructure(x: LargeCtx, b: ReturnType<LargeCtx['batch']>, m: Record<'white' | 'win' | 'frameMat' | 'yellow' | 'amber' | 'sheer' | 'bell' | 'run' | 'stripeMat', THREE.Material>): void {
  const house = x.a.map.primitives.find((p) => p.kind === 'box' && p.material === 'deckhouse');
  if (!house) return;
  const T = bottom(house);
  const R = top(house);
  const [hx, , hz] = house.pos;
  const [sx, , sz] = house.size;
  const fwd = hx + sx / 2; // the forward face (toward the Saddle)
  // tier 1 is the collision box: a frame band at its top, window bands on its faces
  b.add(m.frameMat, place(chamferBox(sx + 0.1, 0.3, sz + 0.1, 0), [hx, R - 0.1, hz]));
  for (const s of [-1, 1]) b.add(m.win, place(chamferBox(sx - 2, 0.55, 0.06, 0), [hx, T + 2.9, hz + s * (sz / 2 + 0.03)]));
  b.add(m.win, place(chamferBox(0.06, 0.55, sz - 2, 0), [fwd + 0.03, T + 2.9, hz]));
  // a door in each side, a striped kick band round the foot
  for (const s of [-1, 1]) b.add(m.frameMat, place(chamferBox(1.4, 2.4, 0.06, 0), [fwd - 2.5, T + 1.2, hz + s * (sz / 2 + 0.03)]));
  b.add(m.stripeMat, place(chamferBox(sx + 0.08, 0.3, sz + 0.08, 0.02), [hx, T + 0.15, hz]));
  // tier 2, the bridge: x -28..-20, wings to z ±10.5 (4.4 m over the deck), 3 m
  b.add(m.white, place(chamferBox(8, 3, 21, 0.1), [-24, R + 1.7, 0]));
  b.add(m.frameMat, place(chamferBox(8.2, 1.1, 21.2, 0), [-24, R + 1.9, 0]));
  b.add(m.win, place(chamferBox(0.06, 0.7, 20, 0), [-19.86, R + 1.9, 0]));
  for (const s of [-1, 1]) b.add(m.win, place(chamferBox(7, 0.7, 0.06, 0), [-24, R + 1.9, s * 10.66]));
  b.add(m.sheer, place(chamferBox(8.3, 0.25, 21.3, 0), [-24, R + 3.3, 0]));
  // mast with a yard and an amber beacon (the tallest point of the ship)
  b.add(m.frameMat, place(chamferBox(0.45, 8, 0.45, 0), [-25, R + 7.2, 0]));
  b.add(m.frameMat, place(chamferBox(0.3, 0.3, 6, 0), [-25, R + 9.3, 0]));
  b.add(m.amber, place(chamferBox(0.6, 0.6, 0.6, 0.06), [-25, R + 11.5, 0]));
  // twin exhaust stacks aft of the bridge, on the deckhouse roof
  for (const s of [-1, 1]) {
    b.add(m.white, place(cylinder(1.0, 1.15, 5, 12), [-27.6, R + 2.5, s * 4.5]));
    b.add(m.sheer, place(cylinder(1.03, 1.03, 0.7, 12), [-27.6, R + 4.4, s * 4.5]));
    b.add(m.bell, place(cylinder(1.04, 1.04, 0.3, 12), [-27.6, R + 5.1, s * 4.5]));
  }
  // deck crane on the roof's forward corner, its boom out over the stern
  const cx = fwd - 1.6;
  const cz = -5.6;
  b.add(m.yellow, place(cylinder(0.8, 0.95, 1.6, 12), [cx, R + 0.8, cz]));
  b.add(m.yellow, place(chamferBox(2.2, 1.6, 2.2, 0.08), [cx, R + 2.4, cz]));
  {
    const a = new THREE.Vector3(cx, R + 2.8, cz);
    const e = new THREE.Vector3(-29, R + 8, -12.2);
    const len = a.distanceTo(e);
    const g = chamferBox(0.7, 0.7, len, 0.04);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), e.clone().sub(a).normalize());
    g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(e).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
    b.add(m.yellow, g);
    b.add(m.frameMat, pipe([e.x, e.y, e.z], [e.x, R + 2.4, e.z], 0.05, 4));
    b.add(m.stripeMat, place(chamferBox(0.8, 0.9, 0.8, 0.05), [e.x, R + 2.0, e.z]));
  }
  // the poop: its face (x -32) a bulkhead with a striped top edge and two ladders painted on
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || p.material !== 'hull' || p.roofFloor || bottom(p) < H.top - 0.1 || p.pos[0] > 0) continue;
    const face = p.pos[0] + p.size[0] / 2;
    b.add(m.stripeMat, place(chamferBox(0.08, 0.34, p.size[2] - 2, 0.01), [face + 0.04, top(p) - 0.17, p.pos[2]]));
    for (const zz of [-6, 6]) for (let y = H.top + 0.5; y < top(p) - 0.3; y += 0.5) b.add(m.frameMat, place(chamferBox(0.06, 0.08, 0.9, 0), [face + 0.03, y, zz]));
  }
  // engine bells out of the transom (x -36.5), over the cradles (bottom 10.2)
  for (const z of [-5, 0, 5]) {
    const g = cylinder(0.9, 1.4, 3.2, 14, true);
    g.rotateZ(-Math.PI / 2);
    b.add(m.bell, place(g, [-38.1, 11.6, z]));
    const d = cylinder(0.8, 0.8, 0.1, 14);
    d.rotateZ(Math.PI / 2);
    b.add(m.run, place(d, [-36.75, 11.6, z]));
    b.add(m.sheer, place((() => { const r = cylinder(1.0, 1.0, 0.35, 14, true); r.rotateZ(Math.PI / 2); return r; })(), [-36.7, 11.6, z]));
  }
}

/** Cradle blocks: braced steel trestles with striped corners and a timber bearing on top. */
function cradles(x: LargeCtx): void {
  const yellow = x.mat(paint(COL.crane, 0.55));
  const frameMat = x.mat(paint(COL.frame, 0.6));
  const stripeMat = x.mat(stripe);
  const timber = x.mat(paint(COL.timber, 0.85));
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || !isCradle(p)) continue;
    const b = x.batch(p);
    const t = top(p);
    for (const f of boxFaces(p)) {
      // the face against the hull is hidden
      if (Math.abs(Math.abs(f.c[0]) - 34) < 0.2 && Math.abs(f.n[0]) > 0.5) continue;
      const bays = Math.max(1, Math.round(f.len / 4.5));
      const bw = f.len / bays;
      b.add(frameMat, onFace(f, 0, 0.3, f.len, 0.6, 0.16, 0.08));
      b.add(frameMat, onFace(f, 0, t / 2, f.len, 0.4, 0.16, 0.08));
      b.add(frameMat, onFace(f, 0, t - 0.25, f.len, 0.5, 0.16, 0.08));
      for (let i = 0; i <= bays; i++) b.add(frameMat, onFace(f, -f.len / 2 + i * bw, t / 2, 0.45, t, 0.2, 0.1));
      // the outer end faces carry the KEEL TUNNEL boards: frames only, no braces in front of them
      const endFace = Math.abs(f.n[0]) > 0.5;
      for (let i = 0; i < bays && !endFace; i++) {
        const u0 = -f.len / 2 + i * bw + 0.3;
        const u1 = u0 + bw - 0.6;
        for (const [y0, y1] of [[0.7, t / 2 - 0.3], [t / 2 + 0.3, t - 0.6]] as const) {
          b.add(yellow, braceOnFace(f, u0, y0, u1, y1, 0.32, 0.12, 0.12));
          b.add(yellow, braceOnFace(f, u0, y1, u1, y0, 0.32, 0.12, 0.14));
        }
      }
      // (3 cm proud of the posts and braces: flush with them, they flickered)
      for (const s of [-1, 1]) if (f.len > 3) b.add(stripeMat, onFace(f, s * (f.len / 2 - 0.25), t / 2, 0.5, t - 0.2, 0.1, 0.18));
    }
    // timber bearing blocks along the top, toward the hull
    const [sx, , sz] = p.size;
    const n = Math.max(1, Math.floor(sz / 3));
    const hx = p.pos[0] < 0 ? p.pos[0] + sx / 2 - 1.2 : p.pos[0] - sx / 2 + 1.2;
    for (let i = 0; i < n; i++) b.add(timber, place(chamferBox(1.8, 0.5, 1.6, 0.04), [hx, t + 0.25, p.pos[2] - sz / 2 + (i + 0.5) * (sz / n)]));
  }
}

// ------------------------------------------------------------------ cargo

/** Containers: 9 m towers and rows in three tiers with a beacon; 4 m stacks one tier with straps; stencilled codes. */
function containers(x: LargeCtx): void {
  const post = x.mat(paint('#2b2f36', 0.55));
  const gap = x.mat(paint('#1d2027', 0.7));
  const lash = x.mat(paint('#e07b2e', 0.6));
  const lid = x.mat(paint('#4a4f58', 0.7));
  const lidRib = x.mat(paint('#5d636d', 0.6));
  const beacon = glowMaterial(AMBER, 3);
  const codes: Word[] = ['BYC 4021', 'ORB 7735'];
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || !(isTower(p) || isStack(p))) continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const y0 = bottom(p);
    const yaw = p.rotY ?? 0;
    const tall = isTower(p);
    // corner castings / posts
    for (const [lx, lz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
      const [qx, qz] = boxPoint(p, lx * (sx / 2 - 0.15), lz * (sz / 2 - 0.15));
      // (4 cm proud of the roof: a post flush with it shares its top face and flickers)
      b.add(post, place(chamferBox(0.42, h + 0.04, 0.42, 0), [qx, y0 + h / 2 + 0.02, qz], yaw));
    }
    // tier gaps and the top rail
    const tiers = tall ? 3 : 2;
    for (let i = 1; i < tiers; i++) b.add(gap, place(chamferBox(sx + 0.08, 0.18, sz + 0.08, 0), [p.pos[0], y0 + (i * h) / tiers, p.pos[2]], yaw));
    b.add(post, place(chamferBox(sx + 0.06, 0.26, sz + 0.06, 0), [p.pos[0], y0 + h - 0.11, p.pos[2]], yaw));
    b.add(post, place(chamferBox(sx + 0.06, 0.22, sz + 0.06, 0), [p.pos[0], y0 + 0.11, p.pos[2]], yaw));
    // the roof: a corrugated lid (ribs across) instead of the side texture stretched over the top
    b.add(lid, place(chamferBox(sx - 0.3, 0.06, sz - 0.3, 0), [p.pos[0], y0 + h + 0.03, p.pos[2]], yaw));
    const ribs = Math.max(2, Math.round(Math.max(sx, sz) / 0.9));
    for (let i = 0; i < ribs; i++) {
      const u = -0.5 + (i + 0.5) / ribs;
      const [qx, qz] = sx >= sz ? boxPoint(p, u * (sx - 0.4), 0) : boxPoint(p, 0, u * (sz - 0.4));
      b.add(lidRib, place(chamferBox(sx >= sz ? 0.22 : sx - 0.4, 0.05, sx >= sz ? sz - 0.4 : 0.22, 0), [qx, y0 + h + 0.085, qz], yaw));
    }
    for (const f of boxFaces(p)) {
      if (f.len < 3) continue;
      const long = f.len >= 7.5;
      if (!tall) {
        // lashing straps over the stack
        for (const s of [-0.28, 0.28]) b.add(lash, onFace(f, s * f.len, y0 + h / 2, 0.16, h - 0.1, 0.06, 0.03));
      } else if (!long) {
        // door ends: locking bars per tier
        for (let i = 0; i < tiers; i++)
          for (const s of [-0.3, -0.1, 0.1, 0.3]) b.add(post, onFace(f, s * f.len, y0 + ((i + 0.5) * h) / tiers, 0.08, h / tiers - 0.6, 0.08, 0.05));
      }
      // stencilled code on one tier of each long face (paint on the pieces of no room)
      if (long && !x.interior(p)) {
        const tier = tall ? hash(p) % 3 : 0;
        const ty = y0 + ((tier + 0.72) * h) / tiers;
        const t = tangent(f.n);
        const u = (((hash(p) >> 2) % 3) - 1) * f.len * 0.22;
        wallText(x, codes[(hash(p) + Math.round(f.yaw)) % 2]!, f.c[0] + t[0] * u, ty, f.c[1] + t[1] * u, f.n, 3.4, '#ece6d6', 0.8);
      }
    }
    if (tall) {
      // a beacon on top: these block sight
      b.add(post, place(chamferBox(0.7, 0.35, 0.7, 0.04), [p.pos[0], y0 + h + 0.17, p.pos[2]]));
      b.add(beacon, place(chamferBox(0.42, 0.32, 0.42, 0.04), [p.pos[0], y0 + h + 0.5, p.pos[2]]));
    }
  }
}

// ------------------------------------------------------------------ railings and the crane bridge

/** Parapets (`trim`) read as railings: mesh infill (the surface), posts, a kick plate and a yellow handrail. */
function railings(x: LargeCtx): void {
  const postMat = x.mat(paint('#3a414d', 0.5));
  const rail = x.mat(paint(COL.crane, 0.45));
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || p.material !== 'trim' || x.cls(p).role !== 'parapet') continue;
    const b = x.batch(p);
    const [sx, h, sz] = p.size;
    const y0 = bottom(p);
    const alongX = sx >= sz;
    const L = alongX ? sx : sz;
    const W = alongX ? sz : sx;
    const yaw = (p.rotY ?? 0) + (alongX ? 0 : 90);
    const at = (u: number): [number, number] => boxPoint(p, alongX ? u : 0, alongX ? 0 : u);
    // handrail tube, kick plate
    const [cx, cz] = at(0);
    b.add(rail, place(chamferBox(L + 0.1, 0.12, W + 0.16, 0.04), [cx, y0 + h + 0.06, cz], yaw));
    b.add(postMat, place(chamferBox(L + 0.04, 0.22, W + 0.08, 0), [cx, y0 + 0.11, cz], yaw));
    const n = Math.max(1, Math.round(L / 1.6));
    for (let i = 0; i <= n; i++) {
      // (the end posts stop 2 cm short of the parapet's ends, not flush with them)
      const [qx, qz] = at(-L / 2 + 0.08 + (i / n) * (L - 0.16));
      b.add(postMat, place(chamferBox(0.12, h, W + 0.12, 0), [qx, y0 + h / 2, qz], yaw));
    }
  }
}

/** The crane bridge: yellow side girders on the spans, a hook block under the north span. */
function craneBridge(x: LargeCtx): void {
  const yellow = x.mat(paint(COL.crane, 0.5));
  const frameMat = x.mat(paint(COL.frame, 0.6));
  const galv = x.mat(paint('#9aa1aa', 0.4));
  const stripeMat = x.mat(stripe);
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || k.role !== 'deck' || k.level !== 'upper' || Math.abs(p.pos[0]) > 1 || p.size[2] < 30) continue;
    const b = x.batch(p);
    const y0 = bottom(p);
    for (const s of [-1, 1]) {
      const fx = p.pos[0] + s * (p.size[0] / 2 + 0.07);
      b.add(yellow, place(chamferBox(0.14, 0.64, p.size[2], 0.02), [fx, y0 + 0.33, p.pos[2]]));
      const n = Math.round(p.size[2] / 2);
      for (let i = 0; i <= n; i++) b.add(frameMat, place(chamferBox(0.2, 0.62, 0.12, 0), [fx + s * 0.06, y0 + 0.33, p.pos[2] - p.size[2] / 2 + 0.2 + (i / n) * (p.size[2] - 0.4)]));
    }
    // the hook block, hanging over the berth (bottom 4.6 m: robots pass under)
    if (p.pos[2] > 0) {
      const hz = p.pos[2] + 9;
      b.add(stripeMat, place(chamferBox(1.6, 1.1, 0.9, 0.08), [p.pos[0], 5.0, hz]));
      b.add(frameMat, place(chamferBox(2.4, 0.24, 1.2, 0.04), [p.pos[0], y0 - 0.12, hz]));
      for (const s of [-0.5, 0.5]) b.add(galv, place(cylinder(0.04, 0.04, y0 - 5.5, 6), [p.pos[0] + s, (y0 + 5.5) / 2, hz]));
      const hook = tube([[p.pos[0], 4.45, hz], [p.pos[0], 4.0, hz], [p.pos[0] + 0.35, 3.75, hz], [p.pos[0] + 0.55, 4.05, hz]], 0.09, 10, 6);
      b.add(frameMat, hook);
    }
  }
}

// ------------------------------------------------------------------ the two halves

/** Blue's Fuel depot: tanks with hoops, a blue band, dome, ladder; a pipe bridge to the Pump room; valves inside. */
function fuelDepot(x: LargeCtx): void {
  const hoop = x.mat(paint('#9aa2ad', 0.5));
  const band = x.mat(paint(COL.blue, 0.5));
  const ladder = x.mat(paint('#3a414d', 0.5));
  const pipeMat = x.mat(paint(COL.pipeWhite, 0.4));
  const pipeBlue = x.mat(paint('#3d6fb8', 0.4));
  const valve = x.mat(paint('#d94a2e', 0.5));
  const gauge = glowMaterial(COOL_LAMP, LAMP_I);
  const c = x.a.center;
  for (const cy of x.a.cylinders) {
    if (cy.prim.material !== 'tank') continue;
    const b = x.batch(cy.prim);
    const r = cy.hx;
    const H = cy.top - cy.bottom;
    for (let y = cy.bottom + 2.4; y < cy.top - 1.5; y += 2.4) b.add(hoop, place(cylinder(r + 0.06, r + 0.06, 0.22, 40), [cy.cx, y, cy.cz]));
    b.add(band, place(cylinder(r + 0.04, r + 0.04, 1.3, 40), [cy.cx, cy.top - 1.6, cy.cz]));
    b.add(hoop, place(chamferCylinder(r * 0.7, 0.9, 0.3, 32), [cy.cx, cy.top + 0.3, cy.cz]));
    // a ladder on the side toward the middle of the map
    const ang = Math.atan2(c[0] - cy.cx, c[1] - cy.cz);
    const [nx, nz] = [Math.sin(ang), Math.cos(ang)];
    const [tx, tz] = [nz, -nx];
    for (const s of [-0.3, 0.3]) b.add(ladder, place(chamferBox(0.08, H, 0.08, 0), [cy.cx + nx * (r + 0.25) + tx * s, cy.bottom + H / 2, cy.cz + nz * (r + 0.25) + tz * s]));
    for (let y = cy.bottom + 0.6; y < cy.top; y += 0.6) b.add(ladder, place(chamferBox(0.6, 0.05, 0.05, 0), [cy.cx + nx * (r + 0.25), y, cy.cz + nz * (r + 0.25)], (ang * 180) / Math.PI));
  }
  // pipe bridge from the big tank to the Pump room's south wall, overhead (6.3 m)
  const tank = x.a.cylinders.find((q) => q.prim.material === 'tank' && q.hx > 6.5);
  const pump = x.a.map.interiors?.find((r) => r.name === 'Pump room');
  if (tank && pump) {
    for (const [dx, m, rad] of [[3.2, pipeMat, 0.22], [4.1, pipeBlue, 0.17]] as const) {
      const px = tank.cx + dx;
      const pz0 = tank.cz + Math.sqrt(Math.max(0, tank.hx * tank.hx - dx * dx)) - 0.1;
      const pz1 = pump.min[1] - 0.25;
      x.c.near.add(m, pipe([px, 6.35, pz0], [px, 6.35, pz1], rad, 10));
      x.c.near.add(ladder, place(chamferBox(0.6, 0.12, 0.3, 0), [px, 6.35 - rad - 0.06, (pz0 + pz1) / 2]));
    }
  }
  // the pump block inside: valve wheels, flanges, a lit gauge (cutaway batch)
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || p.material !== 'machine') continue;
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      b.add(pipeBlue, onFace(f, 0, 2.6, f.len - 0.6, 0.5, 0.5, 0.25));
      b.add(ladder, onFace(f, 0, 0.3, f.len + 0.1, 0.6, 0.12, 0.05));
      if (f.len < 5) continue;
      for (const s of [-0.25, 0.25]) {
        const t = tangent(f.n);
        const u = s * f.len;
        const ring = new THREE.TorusGeometry(0.45, 0.06, 6, 18);
        b.add(valve, place(ring, [f.c[0] + t[0] * u + f.n[0] * 0.65, 1.5, f.c[1] + t[1] * u + f.n[1] * 0.65], f.yaw));
        b.add(ladder, onFace(f, u, 1.5, 0.18, 0.18, 0.6, 0.3));
      }
      b.add(gauge, onFace(f, 0, 4.1, 0.9, 0.5, 0.06, 0.04));
    }
  }
}

/** Red's Customs house: offices — lit windows painted on its outer walls, a warm fascia (cutaway batch). */
function customsHouse(x: LargeCtx): void {
  const room = x.a.map.interiors?.find((r) => r.name === 'Customs house');
  if (!room) return;
  const lit = glowMaterial('#ffcf8a', 1.8);
  const frameMat = x.mat(paint('#4a2a22', 0.6));
  const fascia = x.mat(paint('#d8c2a8', 0.6));
  const cx = (room.min[0] + room.max[0]) / 2;
  const cz = (room.min[1] + room.max[1]) / 2;
  for (const p of x.a.map.primitives) {
    if (p.kind !== 'box' || p.material !== 'wallRed' || p.size[1] < 5 || Math.abs(bottom(p)) > 0.1) continue;
    if (p.pos[0] < room.min[0] - 0.6 || p.pos[0] > room.max[0] + 0.6 || p.pos[2] < room.min[1] - 0.6 || p.pos[2] > room.max[1] + 0.6) continue;
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      // outer faces only: facing away from the house, on its outline
      const out = (f.c[0] - cx) * f.n[0] + (f.c[1] - cz) * f.n[1] > 0;
      const onEdge = f.n[0] ? Math.abs(f.c[0] - (f.n[0] > 0 ? room.max[0] : room.min[0])) < 0.7 : Math.abs(f.c[1] - (f.n[1] > 0 ? room.max[1] : room.min[1])) < 0.7;
      if (!out || !onEdge || f.len < 2.5) continue;
      // a team-side office: the west wall is red's base wall
      if (f.n[0] < 0) continue;
      const n = Math.max(1, Math.floor(f.len / 2.6));
      const w = f.len / n;
      for (let i = 0; i < n; i++) {
        const u = -f.len / 2 + (i + 0.5) * w;
        b.add(frameMat, onFace(f, u, 4.45, w - 0.5, 1.15, 0.06, 0.03));
        b.add(lit, onFace(f, u, 4.45, w - 0.8, 0.85, 0.05, 0.05));
      }
      b.add(fascia, onFace(f, 0, 5.55, f.len, 0.36, 0.12, 0.06));
    }
  }
}

/** Team colour at each end: light strips along each team's own walls (base yards, Customs house, Pump room). */
function teamStrips(x: LargeCtx): void {
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || !k.team || (k.role !== 'wall' && k.role !== 'mass') || p.size[1] < 5) continue;
    const glow = glowMaterial(TEAM_GLOW[k.team], 2.6);
    const b = x.batch(p);
    for (const f of boxFaces(p)) {
      if (f.len < 2.5) continue;
      b.add(glow, onFace(f, 0, top(p) - 0.42, f.len - 0.4, 0.12, 0.05, 0.04));
    }
  }
}

/** Gallery fronts (decks whose roof is the +7 floor): structural ribs and a lamp strip under the deck edge. */
function galleries(x: LargeCtx): void {
  const rib = x.mat(paint(COL.frame, 0.5));
  const lamp = glowMaterial(COOL_LAMP, LAMP_I);
  for (const p of x.a.map.primitives) {
    const k = x.cls(p);
    if (p.kind !== 'box' || k.role !== 'roof' || k.team || p.size[1] < 6 || Math.min(p.size[0], p.size[2]) < 8) continue;
    const b = x.batch(p);
    const t = top(p);
    for (const f of boxFaces(p)) {
      if (f.len < 6) continue;
      const n = Math.floor(f.len / 4);
      for (let i = 1; i < n; i++) b.add(rib, onFace(f, -f.len / 2 + (i / n) * f.len, (t - 0.9) / 2, 0.36, t - 0.9, 0.2, 0.1));
      b.add(rib, onFace(f, 0, t - 0.8, f.len, 0.3, 0.26, 0.13));
      b.add(lamp, onFace(f, 0, t - 1.05, f.len - 1, 0.1, 0.06, 0.2));
    }
  }
}

// ------------------------------------------------------------------ bulkheads

/** Out-of-bounds faces as station bulkheads: big bay numbers, a pressure door painted on the long faces, work lamps on top. */
function bulkheads(x: LargeCtx): void {
  const { a } = x;
  const b = a.map.bounds;
  const rect = { minX: b.minX - 1, maxX: b.maxX + 1, minZ: b.minZ - 1, maxZ: b.maxZ + 1 };
  const prims = a.map.primitives;
  const frameMat = x.mat(paint('#2b303a', 0.55));
  const leaf = x.mat({ look: LOOKS.panel, color: '#8d96a5' });
  const stripeMat = x.mat(stripe);
  const amber = glowMaterial(AMBER, 3);
  const lampHead = glowMaterial(COOL_LAMP, LAMP_I);
  const pil = x.mat(capDark);
  const levels = x.info.levels;
  let bay = 0;
  const bays: Word[] = ['BAY 07', 'BAY 08', 'BAY 09', 'BAY 10'];
  prims.forEach((p, idx) => {
    if (x.cls(p).role !== 'outOfBounds' || p.kind !== 'box') return;
    const t = top(p);
    for (const f of outOfBoundsFaces(p, rect).faces) {
      const len = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
      if (len < 2) continue;
      const runs = footRuns(prims, f, { levels, maxTop: 0.3, bounds: b, skip: (i) => i === idx || x.interior(prims[i]!) });
      // pilasters every 6 m where floor meets the face (plain boxes), a wall lamp every 20 m of run
      const nP = Math.floor(len / 6);
      for (let i = 1; i < nP; i++) {
        const s = (i / nP) * len;
        const r = runs.find((q) => s >= Math.hypot(q.a[0] - f.a[0], q.a[1] - f.a[1]) + 0.5 && s <= Math.hypot(q.b[0] - f.a[0], q.b[1] - f.a[1]) - 0.5);
        if (!r) continue;
        const h = t - r.y;
        x.c.near.add(pil, place(chamferBox(0.8, h, 0.28, 0), [f.a[0] + (f.b[0] - f.a[0]) * (i / nP) + f.n[0] * 0.14, r.y + h / 2, f.a[1] + (f.b[1] - f.a[1]) * (i / nP) + f.n[1] * 0.14], yawToward(f.n)));
      }
      for (const r of runs) {
        const rl = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
        if (rl < 8) continue;
        const nl = Math.max(1, Math.round(rl / 20));
        for (let i = 0; i < nl; i++) {
          const u = (i + 0.5) / nl;
          lamp(x, [r.a[0] + (r.b[0] - r.a[0]) * u, r.a[1] + (r.b[1] - r.a[1]) * u], f.n, r.y, r.y + 4.6);
        }
      }
      if (len < 12) continue;
      const run = runs.find((r) => Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]) >= 10);
      if (!run) continue;
      const y = run.y;
      const at = (s: number, out: number): [number, number] => [run.a[0] + (run.b[0] - run.a[0]) * s + f.n[0] * out, run.a[1] + (run.b[1] - run.a[1]) * s + f.n[1] * out];
      const rl = Math.hypot(run.b[0] - run.a[0], run.b[1] - run.a[1]);
      const yaw = yawToward(f.n);
      // pressure door on runs long enough for door and number
      const door = rl >= 22;
      if (door) {
        const [dx, dz] = at(0.3, 0);
        const g = (w: number, h: number, d: number, u: number, yy: number, out: number): THREE.BufferGeometry => {
          const tn = tangent(f.n);
          return place(chamferBox(w, h, d, 0.03), [dx + tn[0] * u + f.n[0] * out, yy, dz + tn[1] * u + f.n[1] * out], yaw);
        };
        x.c.near.add(leaf, g(6.2, 6.0, 0.14, 0, y + 3.0, 0.08));
        x.c.near.add(frameMat, g(0.12, 5.8, 0.08, 0, y + 3.0, 0.17));
        for (const s of [-1, 1]) x.c.near.add(frameMat, g(0.7, 6.8, 0.42, s * 3.45, y + 3.4, 0.2));
        x.c.near.add(frameMat, g(7.66, 0.74, 0.42, 0, y + 6.45, 0.2)); // (past the jambs' tops and sides, not flush)
        x.c.near.add(stripeMat, g(6.1, 0.55, 0.06, 0, y + 0.9, 0.17));
        x.c.near.add(stripeMat, g(6.1, 0.55, 0.06, 0, y + 5.1, 0.17));
        x.c.near.add(amber, g(1.0, 0.3, 0.25, 0, y + 7.05, 0.2));
      }
      const [nx, nz] = at(door ? 0.72 : 0.5, 0);
      if (t - y > 8) wallText(x, bays[bay++ % bays.length]!, nx, y + 7.4, nz, f.n, Math.min(11, rl * 0.4), '#e9e4d6', 0.75);
      // work lamps on the top edge, aimed into the bay
      const lamps = Math.max(1, Math.round(rl / 24));
      for (let i = 0; i < lamps; i++) {
        const [lx, lz] = at((i + 0.5) / lamps, 0.5);
        x.c.near.add(frameMat, place(chamferBox(0.3, 1.6, 0.3, 0), [lx, t + 0.8, lz]));
        x.c.near.add(frameMat, place(chamferBox(1.6, 0.5, 0.7, 0.05), [lx + f.n[0] * 0.25, t + 1.7, lz + f.n[1] * 0.25], yaw, new THREE.Euler(0.5, 0, 0)));
        x.c.near.add(lampHead, place(chamferBox(1.3, 0.08, 0.5, 0), [lx + f.n[0] * 0.35, t + 1.45, lz + f.n[1] * 0.35], yaw, new THREE.Euler(0.5, 0, 0)));
      }
    }
  });
}

// ------------------------------------------------------------------ the arena wall

const PERIM_SIGNS: SignSpec[] = [
  { text: 'CARGO 12', sub: 'HEAVY LIFT', bg: '#e8ecf2', fg: '#28324a', icon: 'gear' },
  { text: 'VACUUM', sub: 'BEYOND THIS WALL', bg: '#f2a33a', fg: '#1c2030', stripe: true, icon: 'bolt' },
  { text: 'DOCK B', sub: 'BERTH 4', bg: '#28324a', fg: '#ff9a2e', icon: 'arrow' },
  { text: 'AIRLOCK', bg: '#28324a', fg: '#7ff6ff', icon: 'bolt' },
];

/**
 * A wall lamp on a face (point on the foot `at`, normal n, floor y): a plain bracket and shade, a
 * glow bar under it, a pool of light on the floor and a (baked) light request. A third of the
 * old lamp's triangles: plain boxes, no sphere.
 */
function lamp(x: LargeCtx, at: [number, number], n: [number, number], y: number, ly: number): void {
  const dark = x.mat(paint(KIT.dark, 0.5));
  const yaw = yawToward(n);
  x.c.near.add(dark, place(chamferBox(0.16, 0.16, 0.6, 0), [at[0] + n[0] * 0.3, ly + 0.25, at[1] + n[1] * 0.3], yaw));
  x.c.near.add(dark, place(chamferBox(0.7, 0.22, 0.45, 0), [at[0] + n[0] * 0.65, ly + 0.12, at[1] + n[1] * 0.65], yaw));
  x.c.near.add(glowMaterial(KIT.lamp, 4), place(chamferBox(0.55, 0.06, 0.32, 0), [at[0] + n[0] * 0.65, ly - 0.01, at[1] + n[1] * 0.65], yaw));
  x.c.decals.add(decalMaterial('glow', KIT.lamp, 0.22), place(decalQuad(4.2, 4.2, decalUV(DECAL.softShadow)), [at[0] + n[0] * 1.6, y + 0.02, at[1] + n[1] * 1.6]));
  x.c.lights.request({ color: KIT.lamp, intensity: 5, distance: 9, pos: [at[0] + n[0] * 1.0, ly - 0.3, at[1] + n[1] * 1.0], priority: 1 });
}

/**
 * The arena wall's inner faces, where floor meets them (none behind out-of-bounds masses): lamps
 * every 14 m, one pipe run with plain brackets on long runs, a sign per run, and a heavy striped
 * buttress with an amber light at each end of a run — so the rhythm breaks where the wall
 * does (at the airlocks, the berth ends, the camera bays).
 */
function perimeterKit(x: LargeCtx): void {
  const prims = x.a.map.primitives;
  const bounds = x.a.map.bounds;
  const levels = x.info.levels;
  const dark = x.mat(paint(KIT.dark, 0.5));
  const pipeMat = x.mat(paint(KIT.pipe, 0.45));
  const buttress = x.mat({ look: LOOKS.panel, color: COL.bulkheadDark });
  const stripeMat = x.mat(stripe);
  const amber = glowMaterial(AMBER, 3);
  const signMats = PERIM_SIGNS.map((s) => new THREE.MeshStandardMaterial({ map: signTexture(s), roughness: 0.6 }));
  let si = 0;
  for (const e of x.a.wallFaces) {
    const top = e.piece.top;
    const yaw = yawToward(e.n);
    for (const r of footRuns(prims, { a: e.a, b: e.b, n: e.n }, { levels, maxTop: 0.3, bounds })) {
      const rl = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
      if (rl < 6) continue;
      const at = (t: number, out = 0): [number, number] => [r.a[0] + (r.b[0] - r.a[0]) * t + e.n[0] * out, r.a[1] + (r.b[1] - r.a[1]) * t + e.n[1] * out];
      const h = top - r.y;
      const nl = Math.max(1, Math.round(rl / 14));
      for (let i = 0; i < nl; i++) lamp(x, at((i + 0.5) / nl), e.n, r.y, r.y + Math.min(h - 0.6, 4.6));
      if (rl >= 14) {
        const py = r.y + 1.7;
        const [ax, az] = at(0.06, 0.24);
        const [bx, bz] = at(0.94, 0.24);
        x.c.near.add(pipeMat, pipe([ax, py, az], [bx, py, bz], 0.16, 8));
        for (const [px, pz] of [[ax, az], [bx, bz]] as const) {
          x.c.near.add(pipeMat, pipe([px, py, pz], [px, top + 0.3, pz], 0.16, 8));
          x.c.near.add(dark, place(chamferBox(0.42, 0.42, 0.42, 0), [px, py, pz], yaw));
        }
        const nb = Math.floor((rl * 0.88) / 4.8);
        for (let i = 0; i <= nb; i++) {
          const [qx, qz] = at(0.06 + (i / Math.max(1, nb)) * 0.88, 0.12);
          x.c.near.add(dark, place(chamferBox(0.12, 0.44, 0.26, 0), [qx, py, qz], yaw));
        }
      }
      if (rl >= 10 && h > 2.5) {
        const [sx, sz] = at(0.5, 0.06);
        const sy = r.y + Math.min(h - 1.1, 3.2);
        x.c.near.add(dark, place(chamferBox(2.7, 1.4, 0.1, 0), [sx, sy, sz], yaw));
        const [qx, qz] = at(0.5, 0.12);
        x.c.near.add(signMats[si++ % signMats.length]!, place(wallQuad(2.5, 1.25), [qx, sy, qz], yaw));
      }
      // buttresses at the run's ends
      for (const t of [0, 1]) {
        const [bx, bz] = at(t, 0.35);
        const tn = [(r.b[0] - r.a[0]) / rl, (r.b[1] - r.a[1]) / rl];
        const inset = t === 0 ? 0.9 : -0.9;
        const cx = bx + tn[0]! * inset;
        const cz = bz + tn[1]! * inset;
        x.c.near.add(buttress, place(chamferBox(1.6, h + 1.2, 0.7, 0.06), [cx, r.y + (h + 1.2) / 2, cz], yaw));
        x.c.near.add(stripeMat, place(chamferBox(1.66, 0.8, 0.76, 0), [cx, r.y + 0.5, cz], yaw));
        x.c.near.add(stripeMat, place(chamferBox(1.66, 0.5, 0.76, 0), [cx, top + 0.6, cz], yaw));
        x.c.near.add(amber, place(chamferBox(0.5, 0.3, 0.3, 0), [cx, top + 1.35, cz], yaw));
      }
    }
  }
}

// ------------------------------------------------------------------ dock structure on the out-of-bounds masses

/**
 * The out-of-bounds masses as dock structure (all on their tops, set back from the faces toward
 * the arena, above 10 m: nothing a robot can reach): a yard gantry crane in the north-west, a hull
 * section on a slip in the south-west, a traffic tower in the north-east with a docking arm out
 * over the berth, the Fuel farm's spheres, tanks, pipe rack and flare stack in the south-east,
 * plant on the Service bay. One skyline of unequal heights round the bay.
 */
function dockStructures(x: LargeCtx): void {
  const n = x.c.near;
  const yellow = x.mat(paint(COL.crane, 0.5));
  const dark = x.mat(paint(COL.frame, 0.6));
  const steel = x.mat({ look: LOOKS.panel, color: '#7e889a' });
  const primer = x.mat({ look: LOOKS.plate, color: '#8b4a36' });
  const primerG = x.mat(paint(COL.primerGreen, 0.75));
  const rib = x.mat(paint('#5c3326', 0.7));
  const tank = x.mat({ look: LOOKS.panel, color: COL.tank });
  const blueBand = x.mat(paint(COL.blue, 0.5));
  const pipeW = x.mat(paint(COL.pipeWhite, 0.4));
  const pipeC = x.mat(paint(COL.pipeCool, 0.4));
  const stripeMat = x.mat(stripe);
  const amber = glowMaterial(AMBER, 3);
  const red = glowMaterial(TEAM_GLOW.red, 2.6);
  const win = glowMaterial('#bff4ff', 1.6);
  const T = 10;
  const box = (m: THREE.Material, w: number, h: number, d: number, px: number, py: number, pz: number, yaw = 0, rot?: THREE.Euler): void => n.add(m, place(chamferBox(w, h, d, 0), [px, py, pz], yaw, rot));
  /** A beam between two points (square section s). */
  const beam = (m: THREE.Material, a: V3, b: V3, s: number): void => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const g = chamferBox(s, s, va.distanceTo(vb), 0);
    g.applyMatrix4(new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), vb.clone().sub(va).normalize()), new THREE.Vector3(1, 1, 1)));
    n.add(m, g);
  };

  // ---- north-west: a yard gantry crane (legs at x -97 and -77, z 57..67), its boom out over the void
  {
    const H0 = 36;
    for (const lx of [-97, -77]) {
      box(dark, 1.4, 1, 13, lx, T + 0.5, 62);
      for (const lz of [57, 67]) beam(yellow, [lx, T + 1, lz], [lx, T + H0, 62 + (lz - 62) * 0.25], 1.3);
      beam(yellow, [lx, T + 14, 58.2], [lx, T + 14, 65.8], 0.8);
      box(stripeMat, 1.6, 0.8, 13.2, lx, T + 1.2, 62);
    }
    box(yellow, 34, 2.6, 3.4, -90, T + H0 + 1.3, 62);
    box(dark, 34.2, 0.4, 3.6, -90, T + H0 + 2.8, 62);
    // the boom over the void to the north-west, a trolley and a hook block on cables
    box(yellow, 2.2, 2, 30, -100, T + H0 + 1.3, 85);
    box(dark, 3, 2.4, 3, -100, T + H0 - 0.6, 92);
    for (const s of [-0.6, 0.6]) n.add(dark, pipe([-100 + s, T + H0 - 2, 92], [-100 + s, T + 18, 92], 0.06, 4));
    box(stripeMat, 2.2, 1.6, 1.4, -100, T + 17.2, 92);
    box(dark, 4, 3, 4, -80, T + H0 + 4, 62);
    box(win, 0.06, 1, 3, -77.97, T + H0 + 4.3, 62);
    box(amber, 0.6, 0.6, 0.6, -80, T + H0 + 6, 62);
    box(red, 0.6, 0.6, 0.6, -100, T + H0 + 2.8, 99.5);
  }

  // ---- south-west: a hull section on a slip (x -100..-74, z -64), primer red, frames standing open
  {
    const z0 = -64;
    const sec = (v: number): Station => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= 6; i++) {
        const a = Math.PI + (i / 6) * Math.PI; // a half-round bottom
        pts.push([z0 + Math.cos(a) * 7, T + 8.5 + Math.sin(a) * 7.2]);
      }
      return { x: v, pts };
    };
    n.add(primer, loft([sec(-100), sec(-74)]));
    for (const v of [-99.9, -74.1]) box(dark, 0.1, 6.6, 13.4, v, T + 5.4, z0);
    // patches of green primer, frames above the open top, keel blocks under it
    for (let v = -98; v <= -76; v += 3.2) {
      for (const s of [-1, 1]) beam(rib, [v, T + 8.3, z0 + s * 6.8], [v, T + 13.5, z0 + s * 6.4], 0.4);
      beam(rib, [v, T + 13.5, z0 - 6.4], [v, T + 13.5, z0 + 6.4], 0.35);
    }
    for (const s of [-1, 1]) box(rib, 26, 0.4, 0.4, -87, T + 13.5, z0 + s * 6.4);
    box(primerG, 7, 2.2, 0.06, -92, T + 6.2, z0 + 6.25, 0, new THREE.Euler(-0.35, 0, 0));
    box(primerG, 6, 2.0, 0.06, -80, T + 6.4, z0 - 6.25, 0, new THREE.Euler(0.35, 0, 0));
    for (let v = -97; v <= -77; v += 5) box(x.mat(paint(COL.timber, 0.85)), 1.6, 1.4, 3, v, T + 0.7, z0);
    box(amber, 0.5, 0.5, 0.5, -87, T + 14, z0);
  }

  // ---- north-east: the traffic tower (x 90, z 63) and a docking arm out over the berth to the north
  {
    n.add(steel, place(cylinder(3, 3.4, 18, 8), [90, T + 9, 63]));
    n.add(dark, place(cylinder(5, 4, 1.2, 8), [90, T + 18.6, 63]));
    n.add(steel, place(cylinder(5, 5, 3.6, 8), [90, T + 21, 63]));
    n.add(win, place(cylinder(5.04, 5.04, 1.2, 8, true), [90, T + 21.2, 63]));
    n.add(dark, place(cylinder(5.4, 5.4, 0.4, 8), [90, T + 23, 63]));
    box(dark, 0.3, 6, 0.3, 90, T + 26, 63);
    box(amber, 0.6, 0.6, 0.6, 90, T + 29.2, 63);
    // the arm: a truss from the tower north past the arena wall, a collar at its end
    for (const [dy, dz] of [[0, -1.2], [0, 1.2], [2.4, 0]] as const) box(yellow, 0.5, 0.5, 40, 90 + dz, T + 15 + dy, 85);
    for (let v = 66; v <= 104; v += 4) beam(yellow, [88.8, T + 15, v], [91.2, T + 17.4, v + 2], 0.25);
    n.add(dark, place(chamferCylinder(3.2, 1.6, 0.1, 12).rotateX(Math.PI / 2), [90, T + 16, 105]));
    n.add(stripeMat, place(chamferCylinder(3.4, 0.6, 0.05, 12).rotateX(Math.PI / 2), [90, T + 16, 104]));
  }
  // ---- the Service bay (x 66..83, z 14..27): air plant and vent stacks, set back from the edges
  {
    box(steel, 7, 2.6, 6, 72, T + 1.3, 20);
    box(dark, 7.2, 0.3, 6.2, 72, T + 2.7, 20);
    for (const v of [70, 74]) n.add(dark, place(cylinder(0.9, 0.9, 0.6, 12), [v, T + 3.1, 20]));
    for (const v of [79, 80.5]) n.add(steel, place(cylinder(0.45, 0.45, 5, 8), [v, T + 2.5, 24]));
  }

  // ---- south-east, the Fuel farm: a gas sphere, tall tanks, a pipe rack, a flare stack
  {
    const sphere = new THREE.SphereGeometry(6.2, 14, 9);
    n.add(tank, place(finish(sphere, { edgeBoost: 0 }), [89, T + 9.5, -60]));
    n.add(blueBand, place(cylinder(6.26, 6.26, 0.8, 14, true), [89, T + 9.5, -60]));
    n.add(dark, place(cylinder(3.6, 4.2, 4, 12, true), [89, T + 2, -60]));
    for (const [tx, tz, r, h] of [[40, -67, 3.4, 17], [48, -67, 3.4, 12], [56, -67.5, 2.6, 21], [96, -36, 3, 15]] as const) {
      n.add(tank, place(cylinder(r, r, h, 16), [tx, T + h / 2, tz]));
      n.add(blueBand, place(cylinder(r + 0.04, r + 0.04, 1.0, 16, true), [tx, T + h - 1.4, tz]));
      n.add(x.mat(paint('#9aa2ad', 0.5)), place(chamferCylinder(r * 0.75, 0.7, 0.25, 12), [tx, T + h + 0.35, tz]));
    }
    // a pipe rack along the back of the farm (y 14), on posts
    for (let v = 36; v <= 96; v += 10) {
      box(dark, 0.5, 4, 0.5, v, T + 2, -70.5);
      box(dark, 0.5, 0.5, 3, v, T + 4, -70.5);
    }
    n.add(pipeW, pipe([35, T + 4.45, -70], [97, T + 4.45, -70], 0.35, 8));
    n.add(pipeC, pipe([35, T + 4.45, -71.1], [97, T + 4.45, -71.1], 0.28, 8));
    // the flare stack, the tallest thing on the south side
    n.add(dark, place(cylinder(0.8, 1.2, 30, 8), [100, T + 15, -68]));
    for (const y of [8, 18, 28]) n.add(stripeMat, place(cylinder(1.25, 1.25, 0.8, 8, true), [100, T + y, -68]));
    box(amber, 1.2, 0.8, 1.2, 100, T + 30.4, -68);
  }
}

// ------------------------------------------------------------------ rooms

/** A face's inward side test: does face f of piece p look toward the room's centre and lie inside its outline? */
function innerFaces(p: MapPrimitive, room: { min: [number, number]; max: [number, number] }): BoxFace[] {
  const cx = (room.min[0] + room.max[0]) / 2;
  const cz = (room.min[1] + room.max[1]) / 2;
  return boxFaces(p).filter((f) => f.len >= 2 && (cx - f.c[0]) * f.n[0] + (cz - f.c[1]) * f.n[1] > 0 && f.c[0] > room.min[0] - 0.1 && f.c[0] < room.max[0] + 0.1 && f.c[1] > room.min[1] - 0.1 && f.c[1] < room.max[1] + 0.1);
}

/**
 * Rooms and tunnels: what tells you where you are. Customs house: a warm dado and lamp strip,
 * lit inspection lamps over the doors, CUSTOMS on the floor. Pump room: a navy dado, cool strip,
 * the pump's pipes into the walls overhead, PUMP ROOM on the floor. Keel tunnel and Midship
 * chamber: a cool glow strip and a dark dado along the trench walls, frames under the Saddle, KEEL /
 * FRAME 40 / MIDSHIP stencils. All strips are unlit glow (no lights).
 */
function rooms(x: LargeCtx): void {
  const prims = x.a.map.primitives;
  const rs = x.a.map.interiors ?? [];
  for (const [name, mat, dado, strip, word, at] of [
    ['Customs house', 'wallRed', '#4a2a22', '#ffcf8a', 'CUSTOMS', [-75, 0, 18.5]],
    ['Pump room', 'wallBlue', '#1d2a44', COOL_LAMP, 'PUMP ROOM', [73, 0, -20]],
  ] as const) {
    const room = rs.find((r) => r.name === name);
    if (!room) continue;
    const dadoM = x.mat(paint(dado, 0.6));
    const glow = glowMaterial(strip, name === 'Pump room' ? LAMP_I : 1.8);
    for (const p of prims) {
      if (p.kind !== 'box' || p.material !== mat || p.size[1] < 5 || Math.abs(bottom(p)) > 0.1) continue;
      const b = x.batch(p);
      for (const f of innerFaces(p, room)) {
        b.add(dadoM, onFace(f, 0, 0.6, f.len, 1.2, 0.04, 0.02));
        b.add(glow, onFace(f, 0, 1.25, f.len - 0.2, 0.08, 0.04, 0.05));
        b.add(dadoM, onFace(f, 0, 4.9, f.len, 0.3, 0.06, 0.04));
        b.add(glow, onFace(f, 0, 4.7, f.len - 0.4, 0.1, 0.05, 0.06));
      }
    }
    floorText(x, word, at as unknown as V3, 6, [0, 1], '#e9e4d6', 0.7);
    // lamps over the doors (inside, at the lintel: 5.6 m, clear of robots)
    for (const o of room.openings ?? []) {
      const mid = (o.from + o.to) / 2;
      const [px, pz, nx, nz] = o.face === '-z' ? [mid, room.min[1], 0, 1] : o.face === '+z' ? [mid, room.max[1], 0, -1] : o.face === '-x' ? [room.min[0], mid, 1, 0] : [room.max[0], mid, -1, 0];
      x.cut.add(glow, place(chamferBox(o.to - o.from - 1, 0.16, 0.12, 0), [px + nx * 0.7, 5.75, pz + nz * 0.7], yawToward([nx, nz])));
    }
  }
  // the pump's pipes, overhead (5.1 m) from the pump block's ends into the side walls
  const pumpMat = x.mat(paint('#3d6fb8', 0.4));
  // (the west one turns south clear of the west door, into the south wall above its window)
  x.cut.add(pumpMat, pipe([70, 5.1, -26], [66.5, 5.1, -26], 0.28, 10));
  x.cut.add(pumpMat, pipe([66.5, 5.1, -26], [66.5, 5.1, -33.4], 0.28, 10));
  x.cut.add(x.mat(paint(COL.frame, 0.6)), place(chamferBox(0.75, 0.75, 0.75, 0), [66.5, 5.1, -26]));
  x.cut.add(pumpMat, pipe([78, 5.1, -25], [82.4, 5.1, -25], 0.28, 10));
  // the trench and the chamber: dark dado, a cool glow strip, a warm kick light at the chamber's walls
  const dadoT = x.mat(paint('#252a35', 0.6));
  const cool = glowMaterial(COOL_LAMP, LAMP_I);
  const warm = glowMaterial(AMBER, 1.6);
  for (const w of pitWalls(prims, { levels: x.info.levels, maxTop: -2 })) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const mx = (w.a[0] + w.b[0]) / 2;
    const mz = (w.a[1] + w.b[1]) / 2;
    const yaw = yawToward([-w.n[0], -w.n[1]]);
    if (len < 2) continue;
    const o = (d: number): [number, number] => [mx - w.n[0] * d, mz - w.n[1] * d];
    const [ax, az] = o(0.13);
    x.c.near.add(dadoT, place(chamferBox(len, 1.0, 0.06, 0), [ax, w.top + 0.5, az], yaw));
    const [gx, gz] = o(0.15);
    x.c.near.add(cool, place(chamferBox(len - 0.4, 0.12, 0.05, 0), [gx, w.top + 3.6, gz], yaw));
    if (Math.abs(mx) <= 7.5) x.c.near.add(warm, place(chamferBox(len - 0.4, 0.08, 0.05, 0), [gx, w.top + 1.05, gz], yaw));
  }
  // frames under the Saddle deck, over the chamber (within 0.3 m of the ceiling), and a light bar between each pair
  const saddle = prims.find((p) => p.kind === 'box' && p.material === 'deck' && Math.abs(p.pos[0]) < 0.1 && Math.abs(p.pos[2]) < 0.1 && p.size[2] >= 28);
  if (saddle) {
    const b = x.batch(saddle);
    const fm = x.mat(paint(COL.frame, 0.6));
    for (let z = -12; z <= 12; z += 3) b.add(fm, place(chamferBox(10, 0.28, 0.35, 0), [0, bottom(saddle) - 0.14, z]));
    for (let z = -10.5; z <= 10.5; z += 6) b.add(cool, place(chamferBox(6, 0.06, 0.3, 0), [0, bottom(saddle) - 0.05, z]));
    // pools of light from them on the chamber floor
    for (const z of [-9, 9]) x.c.decals.add(decalMaterial('glow', COOL_LAMP, 0.45), place(decalQuad(13, 9, decalUV(DECAL.softShadow)), [0, -6.97, z]));
  }
  floorText(x, 'MIDSHIP', [0, -7, -9.5], 6, [0, 1], '#f2c14a', 0.85);
  floorText(x, 'FRAME 40', [-17, -7, -1], 5, [1, 0], '#e9e4d6', 0.6);
  floorText(x, 'FRAME 40', [17, -7, -1], 5, [-1, 0], '#e9e4d6', 0.6);
}

/** The floor inside the hold ring: a neutral mid-dark plate (all three ring colours read on it). */
function holdFloor(x: LargeCtx): void {
  const hp = x.a.map.holdPoint;
  if (!hp) return;
  const r = hp.radius + 0.6;
  x.c.near.add(x.mat({ look: LOOKS.plate, color: '#5b616b' }), place(cylinder(r, r, 0.05, 40), [hp.pos[0], hp.pos[1] + 0.025, hp.pos[2]]));
  x.c.near.add(x.mat(paint('#2a2e36', 0.75)), place(cylinder(r + 0.25, r + 0.25, 0.025, 40), [hp.pos[0], hp.pos[1] + 0.0125, hp.pos[2]]));
}

// ------------------------------------------------------------------ floor stencils

/** Berth numbers, lane names, KEEL, HATCH, AIRLOCK, COOLANT / SLOW on the floors (none in rooms). */
function stencils(x: LargeCtx): void {
  const yel = '#f2c14a';
  floorText(x, 'BERTH 1', [-24, 0, 40], 8, [0, 1]);
  floorText(x, 'BERTH 2', [14, 0, 46], 8, [0, 1]);
  floorText(x, 'BERTH 3', [-10, 0, -60], 7, [0, -1]);
  floorText(x, 'HULL ROAD', [-36, 0, 18], 7, [1, 0], yel);
  floorText(x, 'HULL ROAD', [36, 0, 18], 7, [-1, 0], yel);
  floorText(x, 'GALLERY RD', [-40, 0, 48], 7, [1, 0], yel);
  floorText(x, 'GALLERY RD', [30, 0, 49], 7, [-1, 0], yel);
  floorText(x, 'KEEL', [-27, -7, -1], 5, [1, 0], yel);
  floorText(x, 'KEEL', [27, -7, 5], 5, [-1, 0], yel);
  floorText(x, 'HATCH', [0, 0, -33], 6, [0, 1], yel);
  floorText(x, 'AIRLOCK', [-90.5, 0, 33.5], 6, [0, 1]);
  floorText(x, 'AIRLOCK', [-90.5, 0, -33.5], 6, [0, -1]);
  floorText(x, 'AIRLOCK', [90.5, 0, 33.5], 6, [0, 1]);
  floorText(x, 'AIRLOCK', [90.5, 0, -36.5], 6, [0, -1]);
  const spill = x.a.liquids[0]?.piece;
  if (spill) {
    floorText(x, 'COOLANT', [spill.cx, 0, spill.cz + spill.hz + 1.6], 6, [0, 1], '#7ff6ff', 0.9);
    floorText(x, 'SLOW', [spill.cx, 0, spill.cz - spill.hz - 1.6], 5, [0, -1], '#7ff6ff', 0.9);
  }
}

// ------------------------------------------------------------------ backdrop

/** Beyond the walls: station bulkheads on three sides; open to space on the north (berth) side — far gantries, a skeleton hull, a freighter. All `far` (unlit, no shadows). */
function orbitalBackdrop(x: LargeCtx): void {
  const { c, a } = x;
  const b = a.map.bounds;
  const y0 = a.floorY;
  const R = c.R;
  const wall = worldMaterial(LOOKS.panel, '#7e889a');
  const wallDark = worldMaterial(LOOKS.panel, '#343b4c');
  const orange = x.mat(paint('#ff9a2e', 0.5));
  const cyan = glowMaterial(COOL_LAMP, LAMP_I);
  const red = glowMaterial(TEAM_GLOW.red, 2.6);
  const white = glowMaterial(COOL_LAMP, LAMP_I);
  const winTex = windowsTexture('#8ff4ff', 21, 10, 2);
  const win = new THREE.MeshBasicMaterial({ map: winTex, color: new THREE.Color(1.6, 1.6, 1.6) });
  const truss = x.mat(paint('#5b6577', 0.5));
  const hullFar = worldMaterial(LOOKS.panel, '#9aa3b2');
  // station walls: west, south, east, 16 m out (clear of the camera bays behind the spawns)
  const m = 16;
  const sides: { a: [number, number]; b: [number, number]; n: [number, number] }[] = [
    { a: [b.minX - m, b.maxZ + 4], b: [b.minX - m, b.minZ - m], n: [1, 0] },
    { a: [b.minX - m, b.minZ - m], b: [b.maxX + m, b.minZ - m], n: [0, 1] },
    { a: [b.maxX + m, b.minZ - m], b: [b.maxX + m, b.maxZ + 4], n: [-1, 0] },
  ];
  for (const s of sides) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
    const n = Math.round(len / 18);
    const yaw = yawToward(s.n);
    // the panel facing the middle of the side: behind each base a team's hangar gate, on the south the crane-rail tower
    const along = Math.abs(s.n[0]) > 0.5;
    let gi = 0;
    for (let i = 0, best = Infinity; i < n; i++) {
      const t = (i + 0.5) / n;
      const d = Math.abs(along ? s.a[1] + (s.b[1] - s.a[1]) * t : s.a[0] + (s.b[0] - s.a[0]) * t);
      if (d < best) [best, gi] = [d, i];
    }
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const px = s.a[0] + (s.b[0] - s.a[0]) * t;
      const pz = s.a[1] + (s.b[1] - s.a[1]) * t;
      const w = len / n + 0.4;
      const bx = px - s.n[0] * 2;
      const bz = pz - s.n[1] * 2;
      if (i === gi) {
        const team = along ? (s.n[0] > 0 ? 'red' : 'blue') : null;
        const H0 = team ? 40 : 48;
        // (its face 10 cm behind the panels' either side, which it overlaps)
        c.far.add(wallDark, place(chamferBox(w + 4, H0, 7, 0.4), [bx - s.n[0] * 1.6, y0 + H0 / 2, bz - s.n[1] * 1.6], yaw));
        if (team) {
          // a hangar gate: a lighter door leaf in a striped frame, the team's light band and beacon
          c.far.add(wall, place(chamferBox(w * 0.7, 28, 0.6, 0.1), [px + s.n[0] * 2.1, y0 + 14, pz + s.n[1] * 2.1], yaw));
          c.far.add(orange, place(chamferBox(w * 0.74, 1.2, 0.8, 0.1), [px + s.n[0] * 2.2, y0 + 28.6, pz + s.n[1] * 2.2], yaw));
          for (const sd of [-1, 1]) c.far.add(orange, place(chamferBox(1.2, 29, 0.8, 0.1), [px + s.n[0] * 2.2 + s.n[1] * sd * w * 0.37, y0 + 14.5, pz + s.n[1] * 2.2 - s.n[0] * sd * w * 0.37], yaw));
          const tg = glowMaterial(TEAM_GLOW[team], 2.6);
          c.far.add(tg, place(chamferBox(w + 3.6, 0.6, 0.2, 0), [px + s.n[0] * 2.1, y0 + 33, pz + s.n[1] * 2.1], yaw));
          c.far.add(tg, place(chamferBox(2.4, 1.4, 2.4, 0.1), [bx, y0 + H0 + 0.7, bz]));
          c.far.add(win, place(wallQuad(w * 0.6, 2.4, [0, 0, 3, 1]), [px + s.n[0] * 2.12, y0 + 36.5, pz + s.n[1] * 2.12], yaw));
        } else {
          // the crane rail's end tower behind the south gallery, on the bridge's line
          c.far.add(orange, place(chamferBox(w + 4.4, 3, 7.4, 0.2), [bx - s.n[0] * 1.5, y0 + H0 - 6, bz - s.n[1] * 1.5], yaw));
          c.far.add(truss, place(chamferBox(4, 4, 30, 0.2), [px + s.n[0] * 12, y0 + H0 - 6, pz + s.n[1] * 12], yaw));
          c.far.add(win, place(wallQuad(w * 0.8, 3, [0, 0, 4, 1]), [px + s.n[0] * 2.03, y0 + H0 - 14, pz + s.n[1] * 2.03], yaw));
          c.far.add(red, place(chamferBox(1.2, 0.8, 1.2, 0.05), [bx, y0 + H0 + 0.4, bz]));
        }
        continue;
      }
      // panels: heights stepped unevenly, a deep orange post only at every second joint
      const h = 20 + Math.round(R() * 4) * 4;
      c.far.add(wall, place(chamferBox(w, h, 4, 0.3), [bx, y0 + h / 2, bz], yaw));
      c.far.add(wallDark, place(chamferBox(w + 0.2, 1.6, 4.6, 0.2), [bx, y0 + h * 0.4, bz], yaw));
      // (12 cm off the panel: these are 150 m and more away, where 3 cm is inside the depth buffer's step)
      c.far.add(win, place(wallQuad(w * 0.85, 2.4, [0, 0, 4, 1]), [px + s.n[0] * 0.12, y0 + h * 0.68, pz + s.n[1] * 0.12], yaw));
      c.far.add(cyan, place(chamferBox(w * 0.9, 0.2, 0.1, 0.02), [px + s.n[0] * 0.06, y0 + h * 0.4 + 0.9, pz + s.n[1] * 0.06], yaw));
      if (i % 2 === 0 && i + 1 !== gi) c.far.add(orange, place(chamferBox(1.3, h + 1, 4.8, 0.2), [bx + s.n[1] * w * 0.5, y0 + (h + 1) / 2, bz - s.n[0] * w * 0.5], yaw));
      if (i % 3 === 0) c.far.add(red, place(chamferBox(0.8, 0.5, 0.8, 0.05), [bx, y0 + h + 0.4, bz]));
    }
  }
  // the berth ends: a tall pylon where each station wall stops at the open north side
  for (const ex of [b.minX - m, b.maxX + m]) {
    const ez = b.maxZ + 4;
    c.far.add(wall, place(cylinder(4.5, 5.5, 42, 8), [ex, y0 + 21, ez]));
    for (const y of [14, 26, 36]) c.far.add(cyan, place(cylinder(5.45 - y * 0.024, 5.45 - y * 0.024, 0.5, 8, true), [ex, y0 + y, ez]));
    c.far.add(orange, place(cylinder(5, 5, 2, 8), [ex, y0 + 42, ez]));
    c.far.add(red, place(chamferBox(1.4, 1.4, 1.4, 0.1), [ex, y0 + 44, ez]));
  }
  // the north (open) side: far gantry cranes over other berths
  const north = b.maxZ;
  for (let i = 0; i < 5; i++) {
    const gx = -170 + i * 85 + (R() - 0.5) * 20;
    const gz = north + 110 + R() * 70;
    const H = 46 + R() * 18;
    for (const s of [-12, 12]) {
      c.far.add(truss, place(chamferBox(2, H, 2, 0.1), [gx + s, y0 + H / 2, gz]));
      for (let y = 4; y < H - 4; y += 7) c.far.add(truss, pipe([gx + s, y0 + y, gz], [gx + s, y0 + y + 7, gz + 0.1], 0.2, 4));
    }
    c.far.add(truss, place(chamferBox(30, 3, 3, 0.2), [gx, y0 + H, gz]));
    const jib = 40 + R() * 20;
    c.far.add(truss, place(chamferBox(3, 2, jib, 0.2), [gx, y0 + H + 2.5, gz - jib * 0.35]));
    c.far.add(truss, pipe([gx, y0 + H + 10, gz], [gx, y0 + H + 2.5, gz - jib * 0.8], 0.2, 4));
    c.far.add(truss, place(chamferBox(2, 9, 2, 0.1), [gx, y0 + H + 5.5, gz]));
    c.far.add(red, place(chamferBox(1, 0.6, 1, 0.05), [gx, y0 + H + 10.4, gz]));
    c.far.add(white, place(chamferBox(4, 0.3, 1.6, 0), [gx, y0 + H - 1.7, gz]));
  }
  // a hull under construction in the next berth: the bottom plated, frames standing above it
  const sx0 = -40;
  const sz0 = north + 85;
  const bottomHull = new THREE.CylinderGeometry(12, 12, 84, 18, 1, true, Math.PI / 2, Math.PI);
  bottomHull.rotateZ(Math.PI / 2);
  c.far.add(hullFar, place(bottomHull, [sx0, y0 + 18, sz0]));
  c.far.add(orange, place(chamferBox(84, 0.8, 24.4, 0.2), [sx0, y0 + 18, sz0]));
  for (let i = 0; i < 16; i++) {
    const fx = sx0 - 40 + i * 5.33;
    for (const s of [-1, 1]) c.far.add(i % 4 ? wallDark : orange, place(chamferBox(0.9, 12, 0.9, 0.1), [fx, y0 + 24, sz0 + s * 11.6]));
    c.far.add(wallDark, place(chamferBox(0.7, 0.7, 23.6, 0.1), [fx, y0 + 29.6, sz0]));
  }
  for (const s of [-1, 1]) c.far.add(wallDark, place(chamferBox(84, 0.8, 0.8, 0.1), [sx0, y0 + 30, sz0 + s * 11.6]));
  c.far.add(red, place(chamferBox(1, 1, 1, 0.1), [sx0 - 42, y0 + 31, sz0]));
  // a freighter holding off the yard
  const fx = 110;
  const fz = north + 190;
  const fy = y0 + 34;
  c.far.add(hullFar, place(chamferBox(80, 10, 18, 1), [fx, fy, fz]));
  c.far.add(hullFar, place(new THREE.CylinderGeometry(0.5, 9, 16, 4, 1).rotateZ(-Math.PI / 2).rotateX(Math.PI / 4), [fx + 47, fy, fz]));
  c.far.add(wallDark, place(chamferBox(70, 2, 18.4, 0.3), [fx - 2, fy - 4.2, fz]));
  c.far.add(orange, place(chamferBox(76, 0.8, 18.4, 0.2), [fx, fy + 2.5, fz]));
  for (let i = 0; i < 9; i++)
    for (const s of [-4.5, 4.5]) {
      const lv = 1 + Math.floor(R() * 3);
      for (let l = 0; l < lv; l++) c.far.add(worldMaterial(LOOKS.container, DEEP[(i + l) % DEEP.length]!), place(chamferBox(6.4, 2.8, 8, 0.1), [fx - 26 + i * 6.8, fy + 6.4 + l * 2.8, fz + s]));
    }
  c.far.add(hullFar, place(chamferBox(8, 12, 14, 0.4), [fx - 34, fy + 11, fz]));
  c.far.add(win, place(wallQuad(12, 1.6, [0, 0, 4, 1]), [fx - 34, fy + 14, fz - 7.05], 180));
  for (const s of [-5, 0, 5]) c.far.add(cyan, place(chamferCylinder(2.2, 1, 0.2, 16).rotateZ(Math.PI / 2), [fx - 40.6, fy - 1, fz + s]));
}

export default ORBITAL;
