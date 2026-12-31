// Issue #35: the pilot profile page's public view (server/pilotPage.ts pilotView), a pure function
// of what the server knows about a pilot account and who is looking. The API wiring
// (GET /api/pilot/:name) is in tests/pilotApi.test.ts.

import { describe, expect, it } from 'vitest';
import { DelayedStats, pilotView, PUBLIC_HISTORY_DELAY_MS, type PilotSource } from '../server/pilotPage';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;

const stats = { battles: 12, wins: 7, losses: 4, draws: 1, kills: 30, deaths: 5, damage: 41_000, shotsFired: 900, shotsHit: 400, objectives: 3, creditsEarned: 9000, componentsEarned: 40, timePlayed: 7200, bestDamage: 6000, bestKills: 6 };

function source(over: Partial<PilotSource> = {}): PilotSource {
  const showcase = cloneLoadout(STARTER_LOADOUT);
  showcase.name = 'My secret robot name';
  showcase.paint = { all: '#ff8800' };
  showcase.upgrades = { [showcase.head]: 3 };
  return {
    name: 'Wrench',
    level: 9,
    created: Date.UTC(2026, 9, 3, 15, 30),
    stats,
    delayedStats: stats,
    matches: [
      { match: { id: 'm-2', room: 'QK12', mode: 'tdm', map: 'foundry2', started: NOW - 20 * 60_000, ended: NOW - 10 * 60_000, winner: 'red', reason: 'All enemies destroyed' }, you: { seat: 1, accountId: 'a1', name: 'Wrench', team: 'red', kills: 3, deaths: 0, damage: 2100, objectives: 0, outcome: 'win', left: false, credits: 300, xp: 500 } },
      { match: { id: 'm-1', room: 'AB34', mode: 'hold', map: 'gulch2', started: NOW - 5 * HOUR, ended: NOW - 4 * HOUR, winner: 'blue', reason: 'Time' }, you: { seat: 2, accountId: 'a1', name: 'Wrench', team: 'red', kills: 1, deaths: 1, damage: 900, objectives: 2, outcome: 'loss', left: true, credits: 100, xp: 200 } },
    ],
    showcase,
    settings: { visibility: 'everyone', showcase: null },
    showOnline: 'friends',
    ...over,
  };
}

describe('pilot page public view (issue #35)', () => {
  it('a signed-in stranger sees name, level, joined day, lifetime stats, matches and the showcase robot (loadout and paint only)', () => {
    const v = pilotView(source(), 'stranger', NOW)!;
    expect(v.name).toBe('Wrench');
    expect(v.level).toBe(9);
    expect(v.full).toBe(true);
    expect(v.relation).toBe('other');
    expect(v.joined).toBe('2026-10-03');
    expect(v.stats).toEqual({ battles: 12, wins: 7, losses: 4, draws: 1, kills: 30, deaths: 5, damage: 41_000, shotsFired: 900, shotsHit: 400, objectives: 3, timePlayed: 7200, bestDamage: 6000, bestKills: 6 });
    // The robot as a loadout with its paint: no robot name, no upgrade levels.
    expect(v.showcase?.paint).toEqual({ all: '#ff8800' });
    expect(v.showcase?.name).toBe('');
    expect(v.showcase?.upgrades).toBeUndefined();
    expect(v.showcase?.chassis).toEqual(STARTER_LOADOUT.chassis);
  });

  it('public matches carry map, mode, outcome, K/D and damage only: no room code, match id, time, pay or other pilots', () => {
    const v = pilotView(source(), 'stranger', NOW)!;
    expect(v.matches).toEqual([{ mode: 'hold', map: 'gulch2', outcome: 'loss', kills: 1, deaths: 1, damage: 900 }]);
    expect(JSON.stringify(v)).not.toMatch(/AB34|QK12|m-1|credits|xp|accountId/);
  });

  it(`a match from the last ${PUBLIC_HISTORY_DELAY_MS / HOUR} h stays hidden from anyone who may not see the pilot online`, () => {
    // A stranger, or a friend while the pilot appears offline: a match just played would give them away.
    expect(pilotView(source(), 'stranger', NOW)!.matches).toHaveLength(1);
    expect(pilotView(source({ showOnline: 'nobody' }), 'friend', NOW)!.matches).toHaveLength(1);
    // A friend who sees them online anyway, and the pilot themselves, see it at once.
    expect(pilotView(source(), 'friend', NOW)!.matches).toHaveLength(2);
    expect(pilotView(source(), 'self', NOW)!.matches).toHaveLength(2);
    // Later on, everyone does.
    expect(pilotView(source(), 'stranger', NOW + HOUR)!.matches).toHaveLength(2);
  });

  it('a blocked pilot sees nothing at all', () => {
    expect(pilotView(source(), 'blocked', NOW)).toBeNull();
  });

  it('a private profile shows only name and level (to friends too when it is "nobody")', () => {
    const v = pilotView(source({ settings: { visibility: 'nobody', showcase: null } }), 'friend', NOW)!;
    expect(v).toEqual({ name: 'Wrench', level: 9, relation: 'friend', full: false, hidden: 'private' });
  });

  it('a friends-only profile is full for friends and name and level for anyone else', () => {
    const s = source({ settings: { visibility: 'friends', showcase: null } });
    expect(pilotView(s, 'friend', NOW)!.full).toBe(true);
    expect(pilotView(s, 'stranger', NOW)).toEqual({ name: 'Wrench', level: 9, relation: 'other', full: false, hidden: 'private' });
  });

  it('a viewer who is not signed in gets name and level only (a block can only hold for pilots the server knows)', () => {
    expect(pilotView(source(), 'anonymous', NOW)).toEqual({ name: 'Wrench', level: 9, relation: 'other', full: false, hidden: 'sign-in' });
  });

  it('the pilot always sees their whole page and their own settings, even when private', () => {
    const v = pilotView(source({ settings: { visibility: 'nobody', showcase: 2 } }), 'self', NOW)!;
    expect(v.full).toBe(true);
    expect(v.relation).toBe('self');
    expect(v.settings).toEqual({ visibility: 'nobody', showcase: 2 });
    expect(pilotView(source(), 'stranger', NOW)!.settings).toBeUndefined();
  });

  it('stats shown to anyone who may not see the pilot online are the delayed copy; friends who see them online and the pilot get the live ones', () => {
    const delayed = { ...stats, battles: 11 };
    expect(pilotView(source({ delayedStats: delayed }), 'stranger', NOW)!.stats!.battles).toBe(11);
    expect(pilotView(source({ delayedStats: delayed, showOnline: 'nobody' }), 'friend', NOW)!.stats!.battles).toBe(11);
    expect(pilotView(source({ delayedStats: delayed }), 'friend', NOW)!.stats!.battles).toBe(12);
    expect(pilotView(source({ delayedStats: delayed }), 'self', NOW)!.stats!.battles).toBe(12);
    // No delayed copy yet: no stats for them, rather than live ones.
    expect(pilotView(source({ delayedStats: null }), 'stranger', NOW)!.stats).toBeUndefined();
  });

  it(`the delayed copy of the stats never shows a change younger than ${PUBLIC_HISTORY_DELAY_MS / HOUR} h`, () => {
    const d = new DelayedStats();
    const old = { ...stats, battles: 5 };
    const fresh = { ...stats, battles: 6 };
    // Progress unchanged for an hour: live is safe to show (and is kept).
    expect(d.read('a1', old, NOW - HOUR, NOW)?.battles).toBe(5);
    // A battle just now: the kept copy, until an hour after the change.
    expect(d.read('a1', fresh, NOW + 10_000, NOW + 20_000)?.battles).toBe(5);
    expect(d.read('a1', fresh, NOW + 10_000, NOW + 10_000 + HOUR - 1)?.battles).toBe(5);
    expect(d.read('a1', fresh, NOW + 10_000, NOW + 10_000 + HOUR)?.battles).toBe(6);
    // A pilot changed lately with nothing kept (the server started since): none.
    expect(d.read('b2', fresh, NOW - 60_000, NOW)).toBeNull();
  });

  it('a pilot with no complete robot to show has a null showcase', () => {
    expect(pilotView(source({ showcase: null }), 'stranger', NOW)!.showcase).toBeNull();
  });
});
