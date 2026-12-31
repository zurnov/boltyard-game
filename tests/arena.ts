// A fixed test arena for combat / movement / traversal tests (agent S), so those tests do
// not depend on the real maps' layouts (which agent M iterates on). 100 x 70 m flat floor.
//  - static crate box (2x2x2) centred at (-20, 1, -7): the "wall" for blocking / penetration
//  - molten channel strip x -16.5..-13.5, z -15..15 (30% slow, 15 dps)
//  - raised platform x 5..15, z -8..2, 3 m high; a jump pad at (10, 0, -20) lands on it at
//    (10, 3, -3); an elevator (3 x 3, rise 3) flush against its east edge at x 16.5
//  - a ramp up onto a 2 m block (x -6..2, z 20..28) for ledge / ramp-top tests, a 0.3 m kerb
//    strip at x = -8 (z -30..-22) and a 0.4 m step at x = -4 (z -30..-22)
//  - props: crate (-5, 0, 10) 60 hp; explosive barrel (5, 0, 12) 40 hp, 45 splash @ 3.5 m;
//    a crate (25, 0, 10)
//  - 8 pick-up spots on open floor

import type { MapDef } from '../src/shared/maps/types';

export const TEST_ARENA: MapDef = {
  id: 'testarena',
  name: 'Test Arena',
  theme: 'test',
  bounds: { minX: -50, maxX: 50, minZ: -35, maxZ: 35 },
  primitives: [
    { kind: 'box', pos: [0, -0.5, 0], size: [102, 1, 72], material: 'floor' },
    { kind: 'box', pos: [0, 3, 35.5], size: [102, 6, 1], material: 'wall' },
    { kind: 'box', pos: [0, 3, -35.5], size: [102, 6, 1], material: 'wall' },
    { kind: 'box', pos: [50.5, 3, 0], size: [1, 6, 72], material: 'wall' },
    { kind: 'box', pos: [-50.5, 3, 0], size: [1, 6, 72], material: 'wall' },
    { kind: 'box', pos: [-20, 1, -7], size: [2, 2, 2], material: 'crate' },
    { kind: 'box', pos: [-15, 0.05, 0], size: [3, 0.1, 30], material: 'molten', hazard: true, hazardDps: 15, slow: 0.3 },
    { kind: 'box', pos: [10, 1.5, -3], size: [10, 3, 10], material: 'platform' },
    { kind: 'box', pos: [-2, 1, 24], size: [8, 2, 8], material: 'platform' },
    { kind: 'ramp', pos: [-2, 1, 16], size: [6, 2, 8], material: 'ramp' },
    { kind: 'box', pos: [-8, 0.15, -26], size: [0.4, 0.3, 8], material: 'trim' },
    { kind: 'box', pos: [-4, 0.2, -26], size: [3, 0.4, 8], material: 'trim' },
  ],
  spawns: {
    red: [
      [-40, 0, 0],
      [-40, 0, -4],
      [-40, 0, 4],
      [-40, 0, -8],
      [-40, 0, 8],
    ],
    blue: [
      [40, 0, 0],
      [40, 0, 4],
      [40, 0, -4],
      [40, 0, 8],
      [40, 0, -8],
    ],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-40, 0, 0], blue: [40, 0, 0] },
  batteries: { red: [-42, 0, 0], blue: [42, 0, 0] },
  bombSpawns: { red: [-38, 0, -14], blue: [38, 0, 14] },
  bombTargets: { red: [-37, 0, 17], blue: [37, 0, -17] },
  pickups: [
    [0, 0, -30],
    [30, 0, -30],
    [-25, 0, 20],
    [25, 0, 25],
    [-25, 0, -25],
    [35, 0, -20],
    [-10, 0, 30],
    [10, 0, 30],
  ],
  jumpPads: [{ pos: [10, 0, -20], target: [10, 3, -3] }],
  elevators: [{ pos: [16.5, 0, -3], size: [3, 0.3, 3], rise: 3, travelTime: 2, dwell: 2 }],
  props: [
    { kind: 'crate', pos: [-5, 0, 10], size: [1.6, 1.6, 1.6], hp: 60 },
    { kind: 'barrel', pos: [5, 0, 12], size: [1.1, 1.4, 1.1], hp: 40, explode: { damage: 45, radius: 3.5 } },
    { kind: 'crate', pos: [25, 0, 10], size: [1.6, 1.6, 1.6] },
  ],
  palette: {
    sky: '#9fb2c4',
    fog: '#a9b4bd',
    fogNear: 60,
    fogFar: 160,
    ambient: '#6a7280',
    hemiGround: '#4a3b30',
    sun: '#ffe6c4',
    sunIntensity: 2,
    sunDir: [-0.45, 1, 0.35],
    materials: { floor: '#5f646b', wall: '#8a7b6c', crate: '#c98f3f', molten: '#ff6a1a', platform: '#4f7282', ramp: '#5a7d8c', trim: '#e2b23c' },
  },
};
