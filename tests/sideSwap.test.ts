// Issue #88 acceptance: swap mode exchanges the rosters, not just the labels. The same seed with
// the same two rosters, swapped between red and blue on a point-symmetric map (each red spawn is
// a blue spawn turned 180 degrees about the centre), gives mirrored team stats: the robots
// decide the result, and the side they play from only relabels it.
// The test map is point-symmetric rather than mirrored left to right because bots strafe and
// circle to their own left or right: turning the map 180 degrees keeps left and right, a
// left-right mirror swaps them. A lopsided pair (an armed bot against a weaponless dummy) keeps
// the result from hanging on floating-point chaos.
import { describe, expect, it } from 'vitest';
import { playBotMatch } from '../scripts/bot-match';
import { swapSides } from '../scripts/side-pairs';
import { arenaShell, block } from '../src/shared/maps/kit';
import type { MapDef } from '../src/shared/maps/types';
import type { PlayerSpec } from '../src/shared/types';
import { DUMMY_LOADOUTS } from '../src/sim/ai/roster';
import { getBotPreset } from '../src/sim';
import { FIXTURE_SMALL } from './fixtures/smallMap';

const POINT_SYMMETRIC: MapDef = {
  ...FIXTURE_SMALL,
  id: 'side-swap-point-symmetric',
  bounds: { minX: -40, maxX: 40, minZ: -30, maxZ: 30 },
  primitives: [...arenaShell(80, 60, 8), block(-15, -12, 4, 4, 3, 'cover'), block(15, 12, 4, 4, 3, 'cover')],
  spawns: { red: [[-30, 0, 4]], blue: [[30, 0, -4]] },
  spawnYaw: { red: 90, blue: -90 },
  bases: { red: [-30, 0, 0], blue: [30, 0, 0] },
  batteries: { red: [-32, 0, 0], blue: [32, 0, 0] },
  bombSpawns: { red: [-32, 0, -8], blue: [32, 0, 8] },
  bombTargets: { red: [-32, 0, 8], blue: [32, 0, -8] },
  pickups: [],
  jumpPads: [],
  elevators: [],
  props: [],
  perches: [],
  holdPoint: undefined,
  fairness: { contested: [{ name: 'centre', pos: [0, 0, 0] }], entrances: { red: [], blue: [] } },
};

const roster = (): PlayerSpec[] => [
  { name: 'Armed', team: 'red', loadout: structuredClone(getBotPreset('peppermill').loadout), isBot: true, difficulty: 'hard' },
  { name: 'Dummy', team: 'blue', loadout: structuredClone(DUMMY_LOADOUTS[0]!), isBot: true, difficulty: 'easy' },
];

describe('side-swapped pair', () => {
  it('gives mirrored team stats on a point-symmetric map', async () => {
    const asBuilt = await playBotMatch({ map: POINT_SYMMETRIC, mode: 'tdm', players: roster(), seed: 5 });
    const swapped = await playBotMatch({ map: POINT_SYMMETRIC, mode: 'tdm', players: swapSides(roster()), seed: 5 });
    expect(asBuilt.ended && swapped.ended).toBe(true);
    expect(asBuilt.winner).toBe('red');
    expect(swapped.winner).toBe('blue');
    expect(swapped.score).toEqual({ red: asBuilt.score.blue, blue: asBuilt.score.red });
    expect(asBuilt.firstContact?.team).toBe('red');
    expect(swapped.firstContact?.team).toBe('blue');
    // Where the first hit landed, seen from the bases: the same spot, measured from the other end.
    expect(swapped.firstContact!.along).toBeCloseTo(1 - asBuilt.firstContact!.along, 1);
    expect(swapped.firstContact!.time).toBeCloseTo(asBuilt.firstContact!.time, 0);
    // And on the map itself: the first fight is where it was, turned 180 degrees about the centre.
    const [x, , z] = asBuilt.firstContactPos!;
    const [sx, , sz] = swapped.firstContactPos!;
    expect(Math.hypot(sx + x, sz + z)).toBeLessThan(1);
    expect(Math.hypot(x, z)).toBeGreaterThan(3);
  });
});
