// Issue #61 acceptance: with interact on Latch, a bomb is planted with one tap and defused with one
// tap; leaving the zone or dying lets go. The real Bomb Squad rules in a real World, fed each tick
// by the same pieces the browser's Input uses: ActionModes (inputModes.ts) for the interact bit and
// atInteractSpot (sim/modes/interactSpot.ts) for where it may stay latched.

import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../src/shared/types';
import { ActionModes } from '../src/client/inputModes';
import { defaultAccessPrefs } from '../src/client/profile/accessPrefs';
import { applyDamage } from '../src/sim/damage';
import type { BombsMode } from '../src/sim/modes/bombs';
import { DEFUSE_TIME, PLANT_TIME } from '../src/sim/modes/bombs';
import { atInteractSpot } from '../src/sim/modes/interactSpot';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { input, run, spec } from './helpers';

// Robots: 1 red (planter), 3 blue (defuser); 2, 4, 5, 6 stay parked so no team is wiped out.
async function bombsWorld(): Promise<World> {
  const w = await World.create({ map: FIXTURE_SMALL, mode: 'bombs', players: [spec('R1', 'red'), spec('R2', 'red'), spec('B1', 'blue'), spec('B2', 'blue'), spec('R3', 'red'), spec('B3', 'blue')], seed: 5 });
  run(w, 60 * 5 + 2);
  expect(w.mode.phase).toBe('active');
  w.pickups.forEach((p) => {
    p.kind = null;
    p.respawn = 1e9;
  });
  const park: [number, Vec3][] = [[1, [-20, 0, -25]], [2, [-22, 0, -25]], [3, [20, 0, -25]], [4, [22, 0, -25]], [5, [-30, 0, -20]], [6, [30, 0, -20]]];
  for (const [id, p] of park) tp(w, id, p);
  return w;
}
function tp(w: World, id: number, p: Vec3): void {
  const r = w.getRobot(id)!;
  r.pos = [...p] as Vec3;
  r.vel = [0, 0, 0];
  w.syncRobotColliders(r);
}
const bombs = (w: World) => w.mode as unknown as BombsMode;

/** A pilot on Latch: `tap` presses and releases F before the next tick. */
function pilot(w: World, id: number) {
  const m = new ActionModes({ ...defaultAccessPrefs(), interact: 'latch' });
  return {
    tap: () => {
      m.key('interact', true);
      m.key('interact', false);
    },
    /** One tick with nobody holding F: the interact bit comes from the latch alone. */
    step: (): boolean => {
      const r = w.getRobot(id)!;
      const bit = m.interact(false, atInteractSpot(w.mode.state.objectives, r));
      w.step(new Map([[id, input({ aimYaw: r.aimYaw, aimPitch: r.aimPitch, interact: bit })]]));
      return bit;
    },
  };
}

async function carrying(): Promise<World> {
  const w = await bombsWorld();
  tp(w, 1, w.map.bombSpawns.red);
  run(w, 2);
  expect(bombs(w).bomb('red').carrierId).toBe(1);
  tp(w, 1, w.map.bombTargets.blue);
  run(w, 1);
  return w;
}

describe('interact Latch in Bomb Squad (#61)', () => {
  it('one tap plants the bomb, and the latch lets go once it is planted', async () => {
    const w = await carrying();
    const red = pilot(w, 1);
    red.tap();
    for (let i = 0; i < 60 * PLANT_TIME + 3; i++) red.step();
    expect(bombs(w).bomb('red').state).toBe('planted');
    expect(red.step()).toBe(false);
  });

  it('one tap defuses an enemy bomb, and the latch lets go once it is defused', async () => {
    const w = await carrying();
    run(w, 60 * PLANT_TIME + 3, { 1: { interact: true } });
    tp(w, 1, [-20, 0, -25]);
    expect(bombs(w).bomb('red').state).toBe('planted');
    tp(w, 3, w.map.bombTargets.blue);
    const blue = pilot(w, 3);
    blue.tap();
    for (let i = 0; i < 60 * DEFUSE_TIME + 3; i++) blue.step();
    expect(bombs(w).bomb('red').state).toBe('home');
    expect(blue.step()).toBe(false);
  });

  it('leaving the zone lets go: coming back does not resume until the next tap', async () => {
    const w = await carrying();
    const red = pilot(w, 1);
    red.tap();
    for (let i = 0; i < 60; i++) expect(red.step()).toBe(true);
    const t = w.map.bombTargets.blue;
    tp(w, 1, [t[0] - 8, t[1], t[2]]);
    expect(red.step()).toBe(false);
    tp(w, 1, t);
    for (let i = 0; i < 60 * PLANT_TIME + 3; i++) expect(red.step()).toBe(false);
    expect(bombs(w).bomb('red').state).toBe('carried');
  });

  it('being destroyed lets go', async () => {
    const w = await carrying();
    const red = pilot(w, 1);
    red.tap();
    expect(red.step()).toBe(true);
    applyDamage(w, w.getRobot(1)!, 'body', 1e7, { robotId: null, weaponId: 'test' });
    expect(red.step()).toBe(false);
  });
});
