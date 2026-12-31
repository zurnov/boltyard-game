// Issue #83: per-robot combat stats for the `match` end telemetry record (server/combatStats.ts).

import { describe, expect, it } from 'vitest';
import { CombatLedger, matchRobotStats, type RobotAtEnd } from '../server/combatStats';
import type { SimEvent } from '../src/sim';
import type { Loadout } from '../src/shared/types';

const at: [number, number, number] = [0, 0, 0];
const hit = (sourceId: number | null, targetId: number, amount: number, weaponId = 'rivet'): SimEvent => ({ type: 'damage', targetId, slot: 'body', amount, sourceId, weaponId, pos: at, splash: false });

const LOADOUT: Loadout = {
  name: 'My secret robot name',
  chassis: { frame: 'scoot', engine: 'stocker' },
  body: { shell: 'tin', batteries: ['cell', 'cell'] },
  head: 'bucket',
  weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, null],
  devices: ['mine', null],
  paint: { all: '#ff0000' },
  upgrades: { rivet: 3 },
};

const robot = (id: number, team: 'red' | 'blue', o: Partial<RobotAtEnd> = {}): RobotAtEnd => ({ id, team, loadout: LOADOUT, kills: 0, deaths: 0, assists: 0, shots: 0, hits: 0, objectives: 0, ...o });

describe('CombatLedger: what each robot did, from the sim events', () => {
  it('credits damage dealt to its source, per part, and damage taken to its target', () => {
    const ledger = new CombatLedger();
    ledger.feed([hit(1, 6, 10), hit(1, 7, 5.5, 'rocket'), hit(6, 1, 4)]);
    ledger.feed([hit(1, 6, 2), hit(null, 1, 3, 'fall')]);
    expect(ledger.of(1)).toEqual({ dealt: 17.5, taken: 7, dealtBy: { rivet: 12, rocket: 5.5 }, devices: {}, pickups: 0 });
    expect(ledger.of(6)).toEqual({ dealt: 4, taken: 12, dealtBy: { rivet: 4 }, devices: {}, pickups: 0 });
    // a robot that did nothing reads as zeros
    expect(ledger.of(9)).toEqual({ dealt: 0, taken: 0, dealtBy: {}, devices: {}, pickups: 0 });
  });

  it('counts the devices each robot used and the pick-ups it took', () => {
    const ledger = new CombatLedger();
    ledger.feed([
      { type: 'deviceUsed', robotId: 2, deviceId: 'mine', entityId: 1, pos: at },
      { type: 'deviceUsed', robotId: 2, deviceId: 'mine', entityId: 2, pos: at },
      { type: 'deviceUsed', robotId: 2, deviceId: 'ping', entityId: null, pos: at },
      { type: 'pickupTaken', spot: 0, kind: 'repair', robotId: 2, pos: at },
      { type: 'matchStart' },
    ]);
    expect(ledger.of(2)).toMatchObject({ devices: { mine: 2, ping: 1 }, pickups: 1 });
  });
});

describe('matchRobotStats: one entry per robot for the match end record', () => {
  it('gives each robot its seat, team, result, parts with their upgrade levels (no robot name or paint) and what it did', () => {
    const ledger = new CombatLedger();
    ledger.feed([hit(1, 6, 10.4), hit(6, 1, 3.6)]);
    const out = matchRobotStats({
      robots: [robot(1, 'red', { kills: 1, shots: 9, hits: 4, objectives: 2 }), robot(6, 'blue', { deaths: 1, assists: 1 })],
      winner: 'red',
      humans: new Map([[1, { accounts: [], left: false, late: false }]]),
      ledger,
    });
    expect(out).toEqual([
      {
        seat: 1, team: 'red', human: true, result: 'win', rank: expect.any(Number),
        parts: { frame: 'scoot', engine: 'stocker', shell: 'tin', batteries: ['cell', 'cell'], head: 'bucket', weapons: [['grip', 'rivet'], null], devices: ['mine', null], upgrades: { rivet: 3 } },
        dmg: 10, taken: 4, dmgBy: { rivet: 10 }, kills: 1, deaths: 0, assists: 0, shots: 9, hits: 4, objectives: 2, devices: {}, pickups: 0,
      },
      {
        seat: 6, team: 'blue', human: false, result: 'loss', rank: expect.any(Number),
        parts: { frame: 'scoot', engine: 'stocker', shell: 'tin', batteries: ['cell', 'cell'], head: 'bucket', weapons: [['grip', 'rivet'], null], devices: ['mine', null], upgrades: { rivet: 3 } },
        dmg: 4, taken: 10, dmgBy: { rivet: 4 }, kills: 0, deaths: 1, assists: 1, shots: 0, hits: 0, objectives: 0, devices: {}, pickups: 0,
      },
    ]);
    expect(JSON.stringify(out)).not.toContain('secret');
  });

  it('a draw is a draw for everyone; a human who left or came in late is marked, and signed-in pilots are there by account id only', () => {
    const out = matchRobotStats({
      robots: [robot(1, 'red'), robot(2, 'red'), robot(3, 'red'), robot(6, 'blue')],
      winner: 'draw',
      humans: new Map([
        // flown by one signed-in pilot, then (their claim lapsed) by another who took it over
        [1, { accounts: ['acc-1', 'acc-2'], left: true, late: false }],
        [2, { accounts: [], left: false, late: false }],
        // a bot's robot a guest took over mid-match
        [3, { accounts: [], left: false, late: true }],
      ]),
      ledger: new CombatLedger(),
    });
    expect(out.map((r) => r.result)).toEqual(['draw', 'draw', 'draw', 'draw']);
    expect(out[0]).toMatchObject({ human: true, left: true, accounts: ['acc-1', 'acc-2'] });
    expect(out[0]).not.toHaveProperty('late');
    expect(out[1]).not.toHaveProperty('left');
    expect(out[1]).not.toHaveProperty('accounts');
    expect(out[2]).toMatchObject({ human: true, late: true });
    expect(out[3]).toMatchObject({ human: false });
    expect(out[3]).not.toHaveProperty('accounts');
  });

  it('records only the upgrade levels of parts the robot carries, and none when it has none', () => {
    const plain = matchRobotStats({ robots: [robot(1, 'red', { loadout: { ...LOADOUT, upgrades: { rivet: 2, cell: 0, longshot: 9 } } })], winner: 'red', humans: new Map(), ledger: new CombatLedger() });
    expect(plain[0]!.parts.upgrades).toEqual({ rivet: 2 });
    const none = matchRobotStats({ robots: [robot(1, 'red', { loadout: { ...LOADOUT, upgrades: undefined } })], winner: 'red', humans: new Map(), ledger: new CombatLedger() });
    expect(none[0]!.parts).not.toHaveProperty('upgrades');
  });
});
