// A tiny hand-made King of the Yard map and helpers to script a hold match (robots teleported
// and pinned, the world stepped). Shared by tests/hold.test.ts and tests/meta.test.ts (issue #81).

import { expect } from 'vitest';
import { arenaWalls, sunkenGround } from '../src/shared/maps/kit';
import type { MapDef } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { HOLD_OPEN_DELAY } from '../src/sim/modes/hold';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { run, spec } from './helpers';

const W = 60;
const D = 40;
export const CENTRE: Vec3 = [0, 0, 0];
export const RADIUS = 8;

/** A flat 60 x 40 m yard with the hold point in the middle (radius 8). */
export const HOLD_YARD: MapDef = {
  ...TEST_ARENA,
  id: 'holdyard',
  name: 'Hold Yard',
  bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
  primitives: [...sunkenGround(W, D, []), ...arenaWalls(W, D, 6)],
  spawns: { red: [-8, -4, 0, 4, 8].map((z) => [-27, 0, z] as Vec3), blue: [-8, -4, 0, 4, 8].map((z) => [27, 0, z] as Vec3) },
  bases: { red: [-27, 0, 0], blue: [27, 0, 0] },
  batteries: { red: [-28, 0, 0], blue: [28, 0, 0] },
  bombSpawns: { red: [-26, 0, -15], blue: [26, 0, 15] },
  bombTargets: { red: [-26, 0, 15], blue: [26, 0, -15] },
  pickups: [[-24, 0, 16], [24, 0, -16]],
  jumpPads: [],
  elevators: [],
  props: [],
  holdPoint: { pos: CENTRE, radius: RADIUS },
};

/** Parking spots, well away from the point (the robots' own spawn columns). */
export const PARK: Record<number, Vec3> = { 1: [-24, 0, -12], 2: [-24, 0, -6], 3: [24, 0, -12], 4: [24, 0, -6], 5: [-24, 0, 12], 6: [24, 0, 12] };

// Robots: 1,2 red; 3,4 blue; 5 red and 6 blue stay parked (so a team is not wiped out).
export async function holdWorld(opts: { open?: boolean } = {}): Promise<World> {
  const w = await World.create({ map: HOLD_YARD, mode: 'hold', players: [spec('R1', 'red'), spec('R2', 'red'), spec('B1', 'blue'), spec('B2', 'blue'), spec('R3', 'red'), spec('B3', 'blue')], seed: 5 });
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  for (const id of [1, 2, 3, 4, 5, 6]) tp(w, id, PARK[id]!);
  run(w, 60 * 5 + 1); // countdown
  expect(w.mode.phase).toBe('active');
  if (opts.open !== false) {
    run(w, Math.ceil(HOLD_OPEN_DELAY * 60) + 1);
    expect(w.mode.state.objectives.find((o) => o.kind === 'hold')!.state).not.toBe('locked');
  }
  w.drainEvents();
  return w;
}

export function tp(w: World, id: number, p: Vec3): void {
  const r = w.getRobot(id)!;
  r.pos = [...p] as Vec3;
  r.vel = [0, 0, 0];
  w.syncRobotColliders(r);
}

/** Step n seconds, keeping the listed robots pinned in place (they would otherwise drift a little). */
export function holdPinned(w: World, seconds: number, pinned: Record<number, Vec3>): void {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    for (const [id, p] of Object.entries(pinned)) if (w.getRobot(Number(id))!.alive) tp(w, Number(id), p);
    run(w, 1);
  }
}
