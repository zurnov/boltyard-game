// Match flow (§2.8): one round, one life, 5 s countdown, elimination win, draw on timeout.
// Plus a full headless 5v5 TDM between bots on the small fixture map and the snapshot round-trip.

import { describe, expect, it } from 'vitest';
import { COUNTDOWN_TIME, MATCH_TIME } from '../src/shared/constants';
import { BotController } from '../src/sim/ai/BotBrain';
import { buildRoster } from '../src/sim/ai/roster';
import { applyDamage } from '../src/sim/damage';
import type { SimEvent } from '../src/sim/events';
import { World } from '../src/sim/World';
import { FIXTURE_SMALL } from './fixtures/smallMap';
import { run, spec } from './helpers';

async function fresh() {
  return World.create({ map: FIXTURE_SMALL, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'red'), spec('C', 'blue'), spec('D', 'blue')], seed: 3 });
}
const kill = (w: World, id: number, by: number) => applyDamage(w, w.getRobot(id)!, 'body', 99999, { robotId: by, weaponId: 'test' });

describe('TDM match flow', () => {
  it('5 s countdown (no moving or firing), then a single round won by elimination', async () => {
    const w = await fresh();
    expect(w.mode.phase).toBe('countdown');
    expect(w.mode.timer).toBe(COUNTDOWN_TIME);
    const p0 = [...w.getRobot(1)!.pos];
    run(w, 60 * 4, { 1: { moveY: 1, fireL: true } });
    expect(w.getRobot(1)!.pos[0]).toBeCloseTo(p0[0]!, 1);
    expect(w.drainEvents().some((e) => e.type === 'shot')).toBe(false);
    run(w, 62);
    expect(w.mode.phase).toBe('active');
    expect(w.mode.timer).toBeLessThanOrEqual(MATCH_TIME);
    expect(w.mode.timer).toBeGreaterThan(MATCH_TIME - 1);
    expect(w.drainEvents().some((e) => e.type === 'matchStart')).toBe(true);

    kill(w, 3, 1);
    run(w, 1);
    expect(w.mode.phase).toBe('active');
    expect(w.getRobot(3)!.alive).toBe(false); // no respawn
    run(w, 600);
    expect(w.getRobot(3)!.alive).toBe(false);
    kill(w, 4, 2);
    run(w, 1);
    expect(w.mode.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('red');
    expect(w.mode.state.endReason).toBe('elimination');
    expect(w.mode.score).toEqual({ red: 2, blue: 0 });
    const end = w.drainEvents().find((e) => e.type === 'matchEnd');
    expect(end && end.type === 'matchEnd' && end.winner).toBe('red');
    // Nothing restarts after the end.
    run(w, 600);
    expect(w.mode.phase).toBe('ended');
  });

  it('timeout is a draw, even when one team is ahead', async () => {
    const w = await fresh();
    run(w, 60 * COUNTDOWN_TIME + 2);
    kill(w, 3, 1);
    applyDamage(w, w.getRobot(4)!, 'body', 100, { robotId: 1, weaponId: 'test' });
    w.mode.state.timer = 0.01;
    run(w, 2);
    expect(w.mode.phase).toBe('ended');
    expect(w.mode.state.winner).toBe('draw');
    expect(w.mode.state.endReason).toBe('time');
  });

  it('mutual destruction on the same tick is a draw', async () => {
    const w = await fresh();
    run(w, 60 * COUNTDOWN_TIME + 2);
    for (const id of [1, 2, 3, 4]) kill(w, id, id <= 2 ? 3 : 1);
    run(w, 1);
    expect(w.mode.state.winner).toBe('draw');
  });

  it('snapshots round-trip as plain JSON', async () => {
    const a = await fresh();
    run(a, 400, { 1: { moveY: 1 }, 3: { fireL: true } });
    const snap = a.snapshot();
    const json = JSON.parse(JSON.stringify(snap));
    const b = await fresh();
    b.applySnapshot(json);
    expect(b.snapshot()).toEqual(snap);
  });
});

describe('headless bot match', () => {
  it('plays a full 5v5 TDM on the small fixture map to a result, with 2- and 4-weapon bots', async () => {
    let limbLost = false; // over both matches: a short match can end on body kills alone
    for (const seed of [2024, 7]) {
      const players = buildRoster({ teamSize: 5, difficulty: 'normal', seed });
      expect(players).toHaveLength(10);
      const world = await World.create({ map: FIXTURE_SMALL, mode: 'tdm', players, seed });
      const bots = BotController.forWorld(world);
      const events: SimEvent[] = [];
      let ticks = 0;
      while (world.mode.phase !== 'ended' && ticks < 60 * (MATCH_TIME + 10)) {
        world.step(bots.computeInputs(world));
        ticks++;
        for (const e of world.drainEvents()) if (e.type !== 'shot' && e.type !== 'damage') events.push(e);
      }
      expect(world.mode.phase).toBe('ended');
      expect(world.mode.state.winner).not.toBeNull();
      expect(events.some((e) => e.type === 'robotDestroyed')).toBe(true);
      limbLost ||= events.some((e) => e.type === 'moduleDestroyed' && e.slot !== 'body');
      expect(events.some((e) => e.type === 'deviceUsed')).toBe(true);
      world.dispose();
    }
    expect(limbLost).toBe(true);
    const arms = new Set(buildRoster({ teamSize: 5, difficulty: 'normal', seed: 2 }).map((p) => p.loadout.weapons.length));
    expect(arms).toEqual(new Set([2, 4]));
  }, 120000);
});
