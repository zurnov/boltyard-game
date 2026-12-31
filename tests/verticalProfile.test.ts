// Each large map's own vertical profile (issue #94). The guide's contract was "three levels at
// -7 / 0 / +7"; it is now "at least three floor heights, at least two of them the map's own", and
// "at least two ramp pitches: the 1 : 3 connector and a gentler slope (1 : 4 to 1 : 8) used as a
// lane". The profile is read from the nav grid (level floor a robot can stand on, by height) and
// from the map's ramp pieces (run per metre of rise).

import { describe, expect, it } from 'vitest';
import { BATTLE_MAP_IDS, getMap } from '../src/shared/maps';
import { arenaShell, ramp, span } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import type { NavGrid } from '../src/sim/nav/grid';
import { floorLevels, laneSlopes, MIN_LEVEL_AREA, mapSpecificLevels, rampPitches, SHARED_LEVELS } from '../src/sim/nav/profile';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { spec } from './helpers';

let serial = 0;
/** 60 x 50 m arena with its own id (nav grids are cached by map id). */
function mapOf(extra: MapPrimitive[]): MapDef {
  const side = (x: number): Vec3[] => [-8, -4, 0, 4, 8].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `vprofile${++serial}`,
    name: 'Vertical profile',
    bounds: { minX: -30, maxX: 30, minZ: -25, maxZ: 25 },
    primitives: [...arenaShell(60, 50, 6), ...extra],
    spawns: { red: side(-27), blue: side(27) },
    bases: { red: [-27, 0, 0], blue: [27, 0, 0] },
    batteries: { red: [-28, 0, 0], blue: [28, 0, 0] },
    bombSpawns: { red: [-27, 0, -10], blue: [27, 0, 10] },
    bombTargets: { red: [-27, 0, 10], blue: [27, 0, -10] },
    pickups: [],
    jumpPads: [],
    elevators: [],
    props: [],
  };
}

async function navOf(map: MapDef | string): Promise<{ g: NavGrid; dispose: () => void }> {
  const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  return { g: w.nav, dispose: () => w.dispose() };
}

describe('vertical profile (issue #94)', () => {
  // A 12 x 10 m platform at +3.5 reached by a 1 : 6 ramp (21 m), and a 12 x 8 m deck at +7 reached
  // by a 1 : 3 ramp (21 m).
  const pieces: MapPrimitive[] = [
    span(-14, -2, -10, 0, 3.5, 'platform'),
    ramp(-8, 10.5, 8, 21, 3.5, '-z'),
    span(6, 18, -20, -12, 7, 'platform'),
    ramp(12, -1.5, 8, 21, 7, '-z'),
  ];

  it('measures level floor by height: the platform, the deck and the ground; ramps are not level floor', async () => {
    const { g, dispose } = await navOf(mapOf(pieces));
    const levels = floorLevels(g);
    const at = (h: number): number => levels.find((l) => Math.abs(l.height - h) < 0.01)?.area ?? 0;
    expect(at(3.5)).toBeGreaterThanOrEqual(110);
    expect(at(3.5)).toBeLessThanOrEqual(125);
    expect(at(7)).toBeGreaterThanOrEqual(86);
    expect(at(7)).toBeLessThanOrEqual(100);
    expect(at(0)).toBeGreaterThan(2000);
    // Nothing on the slopes counts: every level is one of the three heights.
    for (const l of levels) expect([0, 3.5, 7], `level ${l.height}`).toContain(l.height);
    // The map's own levels leave out the shared -7 / 0 / +7 and anything smaller than a fighting floor.
    expect(mapSpecificLevels(g, 100).map((l) => l.height)).toEqual([3.5]);
    expect(mapSpecificLevels(g, 200)).toEqual([]);
    dispose();
  });

  it('reads the ramp pitches (run per metre of rise) from the ramp pieces', () => {
    expect(rampPitches(mapOf(pieces))).toEqual([3, 6]);
  });

  it('counts a ramp as a lane slope only when it is 1 : 4 to 1 : 8 and at least 10 m wide', () => {
    // the fixture's 1 : 6 ramp is 8 m wide: a gentle connector, not a lane
    expect(laneSlopes(mapOf(pieces))).toEqual([]);
    const wide = ramp(-20, 10.5, 10, 21, 3.5, '-z');
    expect(laneSlopes(mapOf([...pieces, wide]))).toEqual([wide]);
  });

  // The maps already given their own profile; issue #94 works through them one at a time.
  // Still to do: gulch2. Add each here when it lands.
  const PROFILED = new Set<string>(['foundry2', 'frostworks2', 'drydock2', 'wrenfield2']);
  for (const id of BATTLE_MAP_IDS) {
    it.skipIf(!PROFILED.has(id))(`${id}: at least two level floors of its own beyond ${SHARED_LEVELS.join(' / ')}, and a gentle ramp beside the 1 : 3`, async () => {
      const { g, dispose } = await navOf(id);
      const own = mapSpecificLevels(g, MIN_LEVEL_AREA);
      expect(own.length, `own levels: ${own.map((l) => `${l.height} m (${l.area} m²)`).join(', ')}`).toBeGreaterThanOrEqual(2);
      const pitches = rampPitches(getMap(id));
      expect(pitches.length, `pitches 1 : ${pitches.join(', ')}`).toBeGreaterThanOrEqual(2);
      // Robots climb 1 : 3 or gentler; a lane slope is 1 : 4 to 1 : 8 and at least 10 m wide.
      for (const p of pitches) expect(p, 'no ramp steeper than 1 : 3').toBeGreaterThanOrEqual(3 - 1e-6);
      expect(laneSlopes(getMap(id)).length, `a lane slope (1 : 4..1 : 8, >= 10 m wide) among 1 : ${pitches.join(', ')}`).toBeGreaterThan(0);
      dispose();
    });
  }
});
