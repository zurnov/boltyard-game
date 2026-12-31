// Issue #83: `npm run telemetry -- --balance` — win rate and damage per part from the match end records.

import { describe, expect, it } from 'vitest';
import { balanceLines, balanceTable, wilson } from '../scripts/telemetryBalance';

describe('wilson: the 95% score interval of a win rate', () => {
  it('matches the published values', () => {
    const a = wilson(5, 10);
    expect(a.lo).toBeCloseTo(0.2366, 3);
    expect(a.hi).toBeCloseTo(0.7634, 3);
    const b = wilson(8, 10);
    expect(b.lo).toBeCloseTo(0.4902, 3);
    expect(b.hi).toBeCloseTo(0.9433, 3);
    // nothing decided yet: anything is possible
    expect(wilson(0, 0)).toEqual({ lo: 0, hi: 1 });
  });
});

type Robot = Record<string, unknown>;
const parts = (o: { frame?: string; barrels?: string[]; device?: string } = {}) => ({
  frame: o.frame ?? 'scoot', engine: 'stocker', shell: 'tin', batteries: ['cell', 'cell'], head: 'bucket',
  weapons: (o.barrels ?? ['rivet']).map((b) => ['grip', b]), devices: [o.device ?? null, null],
});
const robot = (o: Partial<Robot> & { p?: Parameters<typeof parts>[0] }): Robot => ({ seat: 1, team: 'red', human: true, result: 'win', rank: 2, parts: parts(o.p), dmg: 100, taken: 50, dmgBy: {}, kills: 0, deaths: 0, assists: 0, shots: 0, hits: 0, obj: 0, devices: {}, pickups: 0, ...o });
const end = (robots: Robot[]): Record<string, unknown> => ({ t: '2026-11-15T10:00:00.000Z', kind: 'match', event: 'end', mode: 'tdm', map: 'foundry2', secs: 300, winner: 'red', robots });

describe('balanceTable: one row per part, humans and bots apart', () => {
  it('counts a part once per robot, its win rate over decided matches, and the damage robots with it dealt', () => {
    const ends = [
      end([robot({ result: 'win', dmg: 300, dmgBy: { rivet: 200, rocket: 100 }, p: { barrels: ['rivet', 'rivet', 'rocket'] } }), robot({ human: false, result: 'loss', dmg: 999 })]),
      end([robot({ result: 'loss', dmg: 100, dmgBy: { rivet: 100 } })]),
      end([robot({ result: 'draw', dmg: 200, dmgBy: { rivet: 50 }, p: { frame: 'stomp' } })]),
    ];
    const { rows, robots, matches } = balanceTable(ends, { human: true, min: 1 });
    expect(robots).toBe(3);
    expect(matches).toBe(3);
    const rivet = rows.find((r) => r.kind === 'barrel' && r.id === 'rivet')!;
    // three robots carry it (one carries two): 1 win, 1 loss, 1 draw → 50% of the decided ones
    expect(rivet).toMatchObject({ n: 3, wins: 1, losses: 1, draws: 1, winRate: 0.5, dmg: 200, partDmg: 350 / 3 });
    expect(rows.find((r) => r.kind === 'barrel' && r.id === 'rocket')).toMatchObject({ n: 1, wins: 1, winRate: 1, partDmg: 100 });
    expect(rows.find((r) => r.kind === 'frame' && r.id === 'scoot')).toMatchObject({ n: 2, wins: 1, losses: 1, partDmg: null });
    // the bot's 999 is in the bots' table only
    expect(balanceTable(ends, { human: false, min: 1 }).rows.find((r) => r.kind === 'frame')).toMatchObject({ n: 1, losses: 1, dmg: 999 });
  });

  it('leaves out parts with fewer robots than the minimum, and says how many', () => {
    const ends = [end([robot({}), robot({ p: { frame: 'stomp' } })]), end([robot({})])];
    const t = balanceTable(ends, { human: true, min: 2 });
    expect(t.rows.find((r) => r.id === 'stomp')).toBeUndefined();
    expect(t.rows.find((r) => r.id === 'scoot')).toMatchObject({ n: 2 });
    expect(t.hidden).toBe(1);
  });

  it('a robot that changed hands (a player left, or took over from a bot) is in neither table, only counted', () => {
    const ends = [end([robot({}), robot({ left: true }), robot({ late: true }), robot({ human: false })])];
    const humans = balanceTable(ends, { human: true, min: 1 });
    expect(humans.robots).toBe(1);
    expect(humans.mixed).toBe(2);
    expect(balanceTable(ends, { human: false, min: 1 }).robots).toBe(1);
  });

  it('gives the average upgrade level of each part among the robots that carried it', () => {
    const ends = [end([robot({ p: {}, parts: { ...parts(), upgrades: { rivet: 4, scoot: 2 } } }), robot({})])];
    const rows = balanceTable(ends, { human: true, min: 1 }).rows;
    expect(rows.find((r) => r.id === 'rivet')!.upgrade).toBe(2);
    expect(rows.find((r) => r.id === 'scoot')!.upgrade).toBe(1);
    expect(rows.find((r) => r.id === 'tin')!.upgrade).toBe(0);
  });

  it('skips damaged lines and records without robots', () => {
    const t = balanceTable([end([robot({}), { seat: 2 }, 'x' as unknown as Robot]), { kind: 'match', event: 'end', winner: 'red' }], { human: true, min: 1 });
    expect(t.robots).toBe(1);
  });
});

describe('balanceLines: the printed report', () => {
  it('has a humans and a bots section and never an account id', () => {
    const lines = balanceLines([end([robot({ account: 'acc-SECRET-1' }), robot({ human: false, result: 'loss' })])], { min: 1 }).join('\n');
    expect(lines).toMatch(/humans/i);
    expect(lines).toMatch(/bots/i);
    expect(lines).toContain('rivet');
    expect(lines).not.toContain('acc-SECRET-1');
  });
});
