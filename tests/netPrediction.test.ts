// Online prediction against the real server room, in one process: a GameServer with fake
// sockets (as tests/server.test.ts) and the client's NetDriver on a mirror World, with a fixed
// delay each way. The seam is NetDriver's public interface (advance + stats).
import { beforeAll, describe, expect, it } from 'vitest';
import type { InputFrame } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';
import { online } from './onlineHarness';

beforeAll(async () => {
  await initPhysics();
});

/** Largest correction of the local robot's predicted position over the first 9 s (m). */
async function worstCorrection(lagTicks: number, move: Partial<InputFrame>): Promise<number> {
  const o = await online(lagTicks, () => move);
  o.step(60 * 9);
  expect(o.server.mode.phase).toBe('active');
  expect(o.driver.stats.corrections).toBeGreaterThan(100);
  return o.driver.stats.maxCorrection;
}

describe('online prediction of the local robot', () => {
  it('driving off the spawn among team mates, 83 ms of lag each way: the server never pulls the robot back by more than 25 cm', async () => {
    // the bots of the team start beside the player and cross its path as everyone speeds up
    expect(await worstCorrection(5, { moveY: 1 })).toBeLessThan(0.25);
  });

  it('at 33 ms each way the same holds whichever way the robot leaves the spawn', async () => {
    // against robots left where the snapshot had them these read 0.16, 0.49, 0.21, 1.03, 0.49 m
    const ways: Partial<InputFrame>[] = [{ moveY: 1 }, { moveY: 1, moveX: -0.5 }, { moveY: 1, moveX: -1 }, { moveY: 0.5, moveX: -1 }, { moveY: -1, moveX: -0.5 }];
    for (const move of ways) expect(await worstCorrection(2, move), JSON.stringify(move)).toBeLessThan(0.25);
  });
});

describe('online connection figures the driver reports', () => {
  it('ping: with 5 ticks of delay each way the round trip reads 167 ms', async () => {
    const o = await online(5, () => ({ moveY: 1 }));
    o.step(60 * 5);
    // 5 ticks there + 5 back = 10 ticks of 16.67 ms
    expect(o.driver.stats.rttMs).toBeCloseTo(166.7, 0);
  });

  it('snapshot gap: on a steady connection the longest wait between two snapshots is one snapshot interval (50 ms at 20 a second)', async () => {
    const o = await online(5, () => ({ moveY: 1 }));
    // the harness hands over the first snapshot at once and the rest 5 ticks late: measure after that
    o.step(60);
    o.driver.resetStats();
    o.step(60 * 5);
    // the harness delivers on whole ticks, so a snapshot can come one tick (16.7 ms) late
    expect(o.driver.stats.snapGapMaxMs).toBeGreaterThanOrEqual(49.9);
    expect(o.driver.stats.snapGapMaxMs).toBeLessThanOrEqual(66.8);
  });

  it('stall: half a second without snapshots is listed as one stall of that length', async () => {
    const o = await online(5, () => ({ moveY: 1 }));
    o.step(60);
    o.driver.resetStats();
    o.step(60);
    expect(o.driver.stats.stalls).toEqual([]);
    o.step(30, true);
    o.step(60);
    // 30 ticks of 16.67 ms held back = 500 ms, on top of up to one snapshot interval (50 ms) and one tick
    expect(o.driver.stats.stalls).toHaveLength(1);
    const [, gapMs] = o.driver.stats.stalls[0]!;
    expect(gapMs).toBeGreaterThanOrEqual(500);
    expect(gapMs).toBeLessThanOrEqual(567);
  });
});

describe('an enemy hidden under Veil (issue #40)', () => {
  it('parked under the map while far and veiled; once its Veil has ended it is drawn where it is, never on its way up from the parking spot', async () => {
    const o = await online(5, () => ({}));
    const local = o.server.getRobot(o.localId)!;
    // A bot of the other team at its spawn, 180 m from the player's (the countdown holds everyone still).
    const foe = o.server.robots.find((r) => r.team !== local.team)!;
    const mirror = o.client.getRobot(foe.id)!;
    for (let k = 0; k < 90; k++) {
      foe.effects.veil = 8;
      o.step(1);
      // Once the poses buffered before it was hidden are behind the drawing clock (11 ticks of lag
      // and interpolation, plus a snapshot interval), it is parked, drawn pose and collider alike.
      if (k < 30) continue;
      expect(mirror.pos[1]).toBe(-1000);
      expect(o.driver.curPose(foe.id).pos[1]).toBe(-1000);
    }
    // Veil ends (as by firing): from the snapshot that says so, the drawn pose is a real one.
    foe.effects.veil = 0;
    let shown = 0;
    for (let k = 0; k < 40; k++) {
      o.step(1);
      if (mirror.effects.veil > 0) continue;
      shown++;
      const drawn = o.driver.curPose(foe.id).pos;
      expect(Math.hypot(drawn[0] - foe.pos[0], drawn[1] - foe.pos[1], drawn[2] - foe.pos[2])).toBeLessThan(1);
    }
    expect(shown).toBeGreaterThan(20);
    expect(o.server.mode.phase).toBe('countdown');
  });
});
