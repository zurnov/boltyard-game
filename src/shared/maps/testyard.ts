// Test Yard — single-player range under the garage. 70 x 50 m (not mirrored).
// The player (red) starts at the west end facing down range (+X). Target dummies are blue
// robots without weapons standing on the blue spawn points (see sim/modes/range.ts and
// ai/roster.ts buildTestYardRoster). A water ditch crosses the range to show the terrain
// penalty, a 3 m platform at the far end has a ramp, an elevator and a jump pad, and
// pick-ups sit in the four corners. Ammo is free here (the client does not charge).

import { arenaShell, barrel, block, crate, decal, ramp, span } from './kit';
import type { MapDef } from './types';

const W = 70;
const D = 50;

export const TESTYARD: MapDef = {
  id: 'testyard',
  name: 'Test Yard',
  theme: 'testyard',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [
    // Camera bay behind the firing line (kit.ts endWallWithBay; §5 Stage 7 — match-start view).
    ...arenaShell(W, D, 7, 'floor', 'wall', { half: 18, depth: 6.5, dockH: 1.2, dock: 'platform' }, 'west'),
    // Firing line and lanes
    decal(-31, -24, -10, 10, 'baseRed'),
    span(-23.5, -23, -10, 10, 0.12, 'hazardStripe', 0, { solid: false }),
    decal(-22, 30, -0.3, 0.3, 'floorAlt'),
    decal(-22, 30, 5.7, 6.3, 'floorAlt'),
    decal(-22, 30, -6.3, -5.7, 'floorAlt'),
    // Water ditch across the range
    decal(-15, -10, -25, 25, 'water', 0, { slow: 0.4 }),
    // Platform at the far end + ramp
    span(18, 30, -22, -12, 3, 'platform'),
    ramp(14, -17, 5, 8, 3, '+x'),
    decal(22.5, 25.5, -12, -8.5, 'hazardStripe'),
    // Target boards along the north wall and low cover blocks
    block(0, 23.5, 3, 0.4, 3, 'target'),
    block(12, 23.5, 3, 0.4, 3, 'target'),
    block(24, 23.5, 3, 0.4, 3, 'target'),
    block(-2, 12, 4, 1, 1.6, 'cover'),
    block(10, -6, 1, 4, 1.6, 'cover'),
  ],
  spawns: {
    red: [
      [-28, 0, 0],
      [-28, 0, -4],
      [-28, 0, 4],
      [-28, 0, -8],
      [-28, 0, 8],
    ],
    blue: [
      [-5, 0, 0],
      [5, 0, 6],
      [15, 0, -2],
      [27, 0, 8],
      [24, 3, -17],
    ],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-28, 0, 0], blue: [28, 0, 0] },
  batteries: { red: [-31, 0, 0], blue: [31, 0, 0] },
  bombSpawns: { red: [-30, 0, -14], blue: [30, 0, 14] },
  bombTargets: { red: [-30, 0, 14], blue: [30, 0, -4] },
  pickups: [
    [-32, 0, -22],
    [-32, 0, 22],
    [32, 0, 22],
    [32, 0, -8],
    [27, 3, -20],
    [-6, 0, -18],
  ],
  jumpPads: [{ pos: [2, 0, -17], target: [21, 3, -17] }],
  elevators: [{ pos: [24, 0, -10.25], size: [3, 0.3, 3.5], rise: 3, material: 'platform' }],
  props: [crate(-18, 14), crate(-18, 16), barrel(4, -10), crate(20, 14), barrel(-4, 18)],
  palette: {
    sky: '#8f9aa6',
    fog: '#7f8892',
    fogNear: 50,
    fogFar: 130,
    ambient: '#707a86',
    hemiGround: '#3c3a36',
    sun: '#fff0d8',
    sunIntensity: 2.0,
    sunDir: [-0.4, 1, 0.3],
    materials: {
      floor: '#666b72',
      floorAlt: '#d8d2c0',
      wall: '#7c746a',
      trim: '#e2b23c',
      platform: '#4f7282',
      ramp: '#5a7d8c',
      cover: '#7a6e62',
      water: '#3f8fc4',
      target: '#e8e2d0',
      hazardStripe: '#e8c22e',
      baseRed: '#8a3a32',
      baseBlue: '#33558a',
    },
  },
};
