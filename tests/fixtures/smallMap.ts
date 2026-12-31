// A small test map (80 x 60 m, mirror-symmetric across x = 0): the data of the old small
// Foundry map, kept as a fixture when the old maps left the game. Tests that need "some small
// map with a plinth, ramps, a hazard, jump pads and lifts" use it; it is never registered in
// the game's map registry (World.create takes the MapDef itself).
//
// Layout (top view, +Z up):
//   north: a 4 m casting gallery along the wall (ramps at both ends, an elevator and a jump
//          pad from the floor on each half; pillars on it break the long view)
//   centre: a 3 m plinth with a chimney (breaks the base-to-base sight line), ramps from
//          both bases (fast, exposed route) and from the south, jump pads onto it
//   mid: molten channels (rough ground + 15 dps to the chassis) with a crossing at z = 0 and
//        walkways round both ends
//   south: a low covered lane with furnace blocks, a cover wall and crates
//   bases: low walls with a front gate and two side entrances

import {
  arenaShell,
  barrel,
  bigCrate,
  block,
  crate,
  decal,
  mirrored,
  mirroredElevators,
  mirroredPads,
  mirroredPoints,
  mirroredProps,
  pillar,
  ramp,
  span,
} from '../../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../../src/shared/maps/types';

const W = 80;
const D = 60;
const MOLTEN = { hazard: true, hazardDps: 15, slow: 0.3 };

const shared: MapPrimitive[] = [
  // Camera bays behind both spawn yards (kit.ts endWallWithBay; §5 Stage 7 — match-start view).
  ...arenaShell(W, D, 8, 'floor', 'wall', { half: 19, depth: 7.5, dockH: 1.2, dock: 'platform' }),
  // Central plinth + chimney, south ramp
  span(-6, 6, -7, 7, 3, 'platform'),
  pillar(0, 0, 2.6, 5, 'pillar', 3),
  ramp(0, -11, 4, 8, 3, '+z'),
  // North casting gallery
  span(-20, 20, 24, 30, 4, 'platform'),
  span(-20, 20, 23.9, 24.1, 0.3, 'trim', 4, { solid: false }),
  // South lane cover wall
  span(-5, 5, -21.5, -19.5, 2.5, 'cover'),
  decal(-3, 3, -28, -23, 'floorAlt'),
];

const half: MapPrimitive[] = [
  // Base
  decal(-40, -29, -13, 13, 'baseRed'),
  span(-29, -28, -13, -4, 2.2, 'cover'),
  span(-29, -28, 4, 13, 2.2, 'cover'),
  // Plinth ramp from the base side
  ramp(-10, 0, 5, 8, 3, '+x'),
  // Gallery ramp + pillar on the gallery
  ramp(-25, 27, 6, 10, 4, '+x'),
  pillar(-7.5, 25.5, 1.6, 5, 'pillar', 4),
  // Elevator surround
  decal(-15, -11, 20.5, 24, 'hazardStripe'),
  // Molten channels with a crossing at z = 0
  span(-18.5, -15.5, 2.5, 18, 0.1, 'molten', 0, MOLTEN),
  span(-18.5, -15.5, -18, -2.5, 0.1, 'molten', 0, MOLTEN),
  decal(-19, -18.5, -18, 18, 'hazardStripe'),
  decal(-15.5, -15, -18, 18, 'hazardStripe'),
  // Furnace block (south base corner) with chimney
  span(-36, -30, -30, -24, 4, 'machine'),
  pillar(-33, -27, 1.8, 4, 'pillar', 4),
  // Casting machine north of the channel
  span(-26, -22, 12, 18, 3, 'machine'),
  // South lane sight breakers
  span(-24, -23, -22, -14, 2.5, 'cover'),
  pillar(-10, -15, 2, 5),
  block(-27.5, -19.5, 1.6, 1.6, 6, 'pipe'),
];

export const FIXTURE_SMALL: MapDef = {
  id: 'fixture-small',
  name: 'Small fixture',
  theme: 'fixture',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [...shared, ...mirrored(half)],
  spawns: {
    red: [
      [-33, 0, 0],
      [-33, 0, -4.5],
      [-33, 0, 4.5],
      [-34, 0, -9],
      [-34, 0, 9],
    ],
    blue: [
      [33, 0, 0],
      [33, 0, 4.5],
      [33, 0, -4.5],
      [34, 0, 9],
      [34, 0, -9],
    ],
  },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-35, 0, 0], blue: [35, 0, 0] },
  batteries: { red: [-37, 0, 0], blue: [37, 0, 0] },
  bombSpawns: { red: [-36, 0, -9], blue: [36, 0, -9] },
  bombTargets: { red: [-36, 0, 9], blue: [36, 0, 9] },
  pickups: [[0, 3, 4.5], [0, 3, -4.5], [0, 4, 27], [0, 0, -25.5], ...mirroredPoints([[-20, 0, -25], [-21, 0, 6], [-34, 0, 20]])],
  jumpPads: mirroredPads([
    { pos: [-22, 0, -7], target: [-4, 3, -4] },
    { pos: [-10, 0, 15], target: [-4, 4, 27] },
  ]),
  elevators: mirroredElevators([{ pos: [-13, 0, 22.5], size: [3, 0.3, 3], rise: 4, material: 'platform' }]),
  props: mirroredProps([
    crate(-20, -12),
    crate(-21.6, -10.6),
    bigCrate(-12, -21),
    barrel(-14, -25),
    crate(-25, 4.6),
    crate(-25, -4.6),
    barrel(-20, 21),
    crate(-8, 19),
    bigCrate(-31, 18),
    crate(-15, 27, 4),
  ]),
  palette: {
    sky: '#9fb2c4',
    fog: '#a9b4bd',
    fogNear: 60,
    fogFar: 160,
    ambient: '#6a7280',
    hemiGround: '#4a3b30',
    sun: '#ffe6c4',
    sunIntensity: 2.2,
    sunDir: [-0.45, 1, 0.35],
    materials: {
      floor: '#5f646b',
      floorAlt: '#545960',
      wall: '#8a7b6c',
      trim: '#e2b23c',
      platform: '#4f7282',
      ramp: '#5a7d8c',
      cover: '#7a6e62',
      pillar: '#6d6259',
      machine: '#7f8894',
      pipe: '#9a8f7c',
      molten: '#ff6a1a',
      hazardStripe: '#e8c22e',
      baseRed: '#8a3a32',
      baseBlue: '#33558a',
    },
  },
};
