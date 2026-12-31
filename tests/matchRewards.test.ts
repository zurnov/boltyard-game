// Issue #39: the server turns what its own simulation saw of a pilot into the battle result the
// shared economy pays (the same BattleResult the browser builds offline). Pure: literal numbers.

import { describe, expect, it } from 'vitest';
import { pilotBattleResult, rewardSlot, type PilotFacts } from '../server/matchResult';
import { ensureDay } from '../src/client/profile/meta';
import { applyBattleResult, defaultProfile } from '../src/client/profile/model';
import { clampBattle, parseOp } from '../src/client/profile/ops';
import { BATTLE_LIMITS } from '../src/shared/profile/caps';
import { HOLD_GOAL } from '../src/sim/modes/hold';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';

const red: PilotFacts = { team: 'red', damage: 1000, kills: 2, alive: true, objectiveActions: 1, shotsFired: 40, shotsHit: 22, rank: 3, modulesDestroyed: 4, pickups: 2, deviceUses: 3 };

describe('server-side result of an online battle (issue #39)', () => {
  it('a winner: the outcome, its numbers and the match id; no missions day (the account keeps its own)', () => {
    const r = pilotBattleResult(red, { match: 'm1', mode: 'tdm', winner: 'red', durationSec: 181.5 }, { seed: 77, crate: true });
    expect(r).toEqual({
      outcome: 'win',
      damage: 1000,
      kills: 2,
      died: false,
      objectiveActions: 1,
      shotsFired: 40,
      shotsHit: 22,
      durationSec: 181.5,
      rank: 3,
      seed: 77,
      mode: 'tdm',
      modulesDestroyed: 4,
      pickups: 2,
      deviceUses: 3,
      crate: true,
      match: 'm1',
    });
  });

  it('a loser, a draw and a match with no winner; a destroyed robot died', () => {
    const blue = { ...red, team: 'blue' as const, alive: false };
    expect(pilotBattleResult(blue, { match: 'm', mode: 'tdm', winner: 'red', durationSec: 60 }, { seed: 1, crate: false })).toMatchObject({ outcome: 'loss', died: true });
    expect(pilotBattleResult(red, { match: 'm', mode: 'tdm', winner: 'draw', durationSec: 60 }, { seed: 1, crate: false }).outcome).toBe('draw');
    expect(pilotBattleResult(red, { match: 'm', mode: 'tdm', winner: null, durationSec: 60 }, { seed: 1, crate: false }).outcome).toBe('draw');
    expect(pilotBattleResult(red, { match: 'm', mode: 'tdm', winner: 'red', durationSec: 60 }, { seed: 1, crate: false }).crate).toBeUndefined();
  });

  it('the shared economy pays it: 1,000 damage, 2 kills, 1 objective and a win at rank 3 = 340 credits and 612 XP; the same as a loss = 244 and 492', () => {
    const p = defaultProfile();
    const win = applyBattleResult(p, 0, pilotBattleResult(red, { match: 'm', mode: 'tdm', winner: 'red', durationSec: 60 }, { seed: 5, crate: false }));
    expect([win.credits, win.xp]).toEqual([340, 612]);
    const loss = applyBattleResult(p, 0, pilotBattleResult(red, { match: 'm', mode: 'tdm', winner: 'blue', durationSec: 60 }, { seed: 5, crate: false }));
    expect([loss.credits, loss.xp]).toEqual([244, 492]);
    expect(p.credits).toBe(1500 + 340 + 244);
  });

  it('issue #81: King of the Yard facts from the server sim reach the result and pay hold missions and achievement counters', () => {
    const holder: PilotFacts = { ...red, pointSeconds: 42, pointScore: 31, pointCaptures: 2 };
    const r = pilotBattleResult(holder, { match: 'm2', mode: 'hold', winner: 'red', durationSec: 200 }, { seed: 9, crate: false });
    expect(r).toMatchObject({ mode: 'hold', pointSeconds: 42, pointScore: 31, pointCaptures: 2 });
    const p = defaultProfile();
    ensureDay(p, '2026-11-11');
    p.meta.missions = ['winhold', 'onpoint30', 'holdpts20'].map((id) => ({ id, progress: 0, claimed: false }));
    const sum = applyBattleResult(p, 0, r);
    expect(sum.missions.map((l) => l.after)).toEqual([1, 30, 20]);
    expect(p.meta.counters).toMatchObject({ pointSeconds: 42, pointScore: 31, pointCaptures: 2 });
    // Outside King of the Yard the tally holds nothing, and the result carries no point fields.
    expect(pilotBattleResult(red, { match: 'm3', mode: 'tdm', winner: 'red', durationSec: 60 }, { seed: 1, crate: false })).not.toHaveProperty('pointScore');
  });

  it('issue #81: a reported battle\'s point fields are clamped to what one battle can hold', () => {
    const res = clampBattle({ outcome: 'win', damage: 0, kills: 0, died: false, objectiveActions: 0, shotsFired: 0, shotsHit: 0, durationSec: 100, rank: 1, seed: 1, mode: 'hold', pointSeconds: 1e9, pointScore: -5, pointCaptures: 2.7 });
    expect([res.pointSeconds, res.pointScore, res.pointCaptures]).toEqual([BATTLE_LIMITS.pointSeconds, 0, 2]);
    expect(BATTLE_LIMITS.pointScore).toBe(HOLD_GOAL);
    const op = parseOp({ op: 'battle', slot: 0, result: { outcome: 'win', mode: 'hold', pointScore: 999, pointSeconds: 'x' } });
    expect(op && op.op === 'battle' && [op.result.pointScore, op.result.pointSeconds]).toEqual([60, 0]);
  });

  it('the robot slot a reward counts for: the platform with the flown robot\'s parts (the selected one first), else none (-1)', () => {
    const p = defaultProfile();
    const flown = cloneLoadout(STARTER_LOADOUT);
    flown.name = 'Renamed';
    expect(rewardSlot(p, flown)).toBe(0);
    const other = cloneLoadout(STARTER_LOADOUT);
    other.head = 'nope';
    expect(rewardSlot(p, other)).toBe(-1);
  });
});
