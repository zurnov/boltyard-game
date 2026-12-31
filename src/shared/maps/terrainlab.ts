// Terrain Lab (issue #89): a test map for heightfield terrain, never in the rotation, the
// pickers or lobbies. Tests, tools (`bench:server --maps=terrainlab`, `map-plan.ts terrainlab`)
// and the browser check (`/?quick=1&autoplay=1&map=terrainlab`, registered on demand by
// shared/maps/devMaps.ts) use it. Since issue #92 its ground is made with the feature kit
// (terrainKit.ts), in this order:
//   base         a gentle rise toward both end walls (about 1.5 m at the west wall, 1 m at the
//                east), and seeded noise of ±0.35 m everywhere: nowhere flat
//   south hill   a 6 m plateau (x −10..10, z −36..−20) whose sides fall at 20° (grade 0.364):
//                robots climb it, nav routes over it
//   north shelf  9 m along the north wall (x ≤ 20, z ≥ 26): its south face is a 32° bank
//                (grade 0.625): the controller can climb it, nav keeps off it (30° limit)
//                and reaches the shelf by its 27° east end instead (0.51 m per 1 m cell: more
//                than the old 0.45 m step rule allowed). Above 7 m: terrain is floor
//                at any height, and the deck on it (1 m up a ramp) counts from the ground
//   mesa         a 5 m block in the middle (x, z −5..5) with 40° cliffs (grade 0.85): robots
//                cannot climb it and slide off; not floor
//   east ridge   a 3 m smooth ridge north-east of centre (sides at most 22°)
//   south wash   a dry channel along the south-west, its bed 1 → 2 m down, sides at 22°
//   hollow       a bowl 3 m deep west of centre (centre (−36, −2), sides at 16°), mud at
//                the bottom (a slow decal draped over the ground)
//   east pad     ground levelled at 1 m under the east deck, its lift and its ramp, meeting the
//                land round it at 1:3.3 (a bench)
// A jump pad onto the shelf, a lift onto the deck, pick-ups, a hold point and both teams' spawns
// all stand on the terrain: their heights are snapped onto it (snapToTerrain), so they are
// written here at y = 0.

import { block, decal, ramp, span } from './kit';
import { snapToTerrain } from './terrain';
import { bank, bench, defineTerrain, hollow, intersect, noise, plateau, ridge, wash } from './terrainKit';
import type { MapDef } from './types';

const W = 120;
const D = 80;

/** The slopes as exact grades (rise per metre): tan 20° (hill), 32° (bank), 27° (rise), 40.4° (cliff), 16° (hollow). */
export const GRADE_HILL = 0.364;
export const GRADE_BANK = 0.625;
/** (27°: steeper than the old 0.45 m step per 1 m cell allowed, within the 30° nav limit.) */
export const GRADE_RISE = 0.51;
export const GRADE_CLIFF = 0.85;
const GRADE_HOLLOW = 0.286;

const TERRAIN = defineTerrain({
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  features: [
    bank({ line: [[-65.5, -50], [-65.5, 50]], top: 1.5, grade: 0.06, toward: [0, 0], edge: 'smooth' }),
    bank({ line: [[60, -50], [60, 50]], top: 1, grade: 0.05, toward: [0, 0], edge: 'smooth' }),
    noise({ seed: 92, amplitude: 0.35, scale: 14, octaves: 2 }),
    // cuts before the raises: a cut runs on at its grade until it meets the ground
    wash({ path: [[-58, -24], [-44, -31], [-28, -37]], bed: [-1, -2], width: 4, grade: 0.4 }),
    hollow({ at: [-36, -2], bed: -3, grade: GRADE_HOLLOW }),
    plateau({ shape: { min: [-10, -36], max: [10, -20] }, height: 6, grade: GRADE_HILL }),
    intersect(
      bank({ line: [[-62, 26], [20, 26]], top: 9, grade: GRADE_BANK, toward: [0, 0] }),
      bank({ line: [[20, 26], [20, 42]], top: 9, grade: GRADE_RISE, toward: [40, 30] }),
    ),
    plateau({ shape: { min: [-5, -5], max: [5, 5] }, height: 5, grade: GRADE_CLIFF }),
    ridge({ path: [[34, 18], [48, 32]], height: 3, grade: 0.4 }),
    bench({ shape: { min: [36, -32], max: [52, -10] }, y: 1, grade: 0.3 }),
  ],
  hash: 'cdc6cc02',
});

/** Walls stand from below the lowest ground to well over the highest. */
const WALL_BASE = -6;
const WALL_H = 22;

export const TERRAINLAB: MapDef = snapToTerrain({
  id: 'terrainlab',
  name: 'Terrain Lab (test)',
  theme: 'blockout',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  terrain: TERRAIN,
  primitives: [
    span(-W / 2 - 1, W / 2 + 1, D / 2, D / 2 + 1, WALL_H, 'wall', WALL_BASE),
    span(-W / 2 - 1, W / 2 + 1, -D / 2 - 1, -D / 2, WALL_H, 'wall', WALL_BASE),
    span(W / 2, W / 2 + 1, -D / 2, D / 2, WALL_H, 'wall', WALL_BASE),
    span(-W / 2 - 1, -W / 2, -D / 2, D / 2, WALL_H, 'wall', WALL_BASE),
    // east deck on levelled ground (top 4 m over it), reached by the lift beside it or by its ramp
    span(44, 52, -32, -24, 4, 'platform', 1),
    { kind: 'ramp', pos: [48, 3, -18], size: [6, 4, 12], rotY: 180, material: 'ramp' },
    // a deck on the shelf: top at 10 m, 1 m over the ground, up a 1:3 ramp from the south
    span(-40, -30, 30, 38, 1.5, 'platform', 8.5),
    ramp(-35, 28.5, 4, 3, 1, '+z', 'ramp', 9),
    // mud in the bottom of the hollow: one flat decal draped over the bowl (slow, §2.4)
    decal(-40, -32, -6, 2, 'mud', 0, { slow: 0.3, drape: true }),
    // low cover sunk into the ground (tops about 2 m over it)
    block(30, -6, 1, 5, 3.2, 'cover', -1),
    block(28, 6, 1, 5, 3.2, 'cover', -1),
  ],
  spawns: {
    red: [
      [-50, 0, 0],
      [-50, 0, -5],
      [-50, 0, 5],
      [-53, 0, -10],
      [-53, 0, 10],
    ],
    blue: [
      [50, 0, 0],
      [50, 0, -5],
      [50, 0, 5],
      [53, 0, -10],
      [53, 0, 10],
    ],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-52, 0, 0], blue: [52, 0, 0] },
  batteries: { red: [-55, 0, 0], blue: [55, 0, 0] },
  bombSpawns: { red: [-54, 0, -16], blue: [54, 0, 16] },
  bombTargets: { red: [-54, 0, 16], blue: [54, 0, 12] },
  pickups: [
    [0, 0, -28],
    [-20, 0, 33],
    [-36, 0, -2],
    [30, 0, -14],
    [14, 0, -10],
    [48, 5, -28],
  ],
  jumpPads: [{ pos: [-12, 0, 6], target: [-12, 0, 32], apex: 4 }],
  elevators: [{ pos: [40, 0, -28], size: [6, 0.3, 6], rise: 4, material: 'platform' }],
  holdPoint: { pos: [16, 0, 4], radius: 8 },
  palette: {
    sky: '#9fb0bf',
    fog: '#8d9aa6',
    fogNear: 70,
    fogFar: 200,
    ambient: '#717c86',
    hemiGround: '#4a4636',
    sun: '#fff0d8',
    sunIntensity: 2.0,
    sunDir: [-0.4, 1, 0.3],
    materials: {
      terrain: '#7d8a5a',
      wall: '#7c746a',
      platform: '#4f7282',
      ramp: '#5a7d8c',
      cover: '#7a6e62',
      mud: '#5a4a36',
    },
  },
});
