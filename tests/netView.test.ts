// Issue #40: what each team's clients are sent of the world (src/sim/netView.ts). The server
// keeps the whole state; a client gets its team's view: never the server's RNG, and no
// position for an enemy hidden under Veil far from all of its team.

import { describe, expect, it } from 'vitest';
import type { RobotSnapshot } from '../src/sim/Robot';
import type { WorldSnapshot } from '../src/sim/World';
import type { RobotId, Team, Vec3 } from '../src/shared/types';
import type { SimEvent } from '../src/sim/events';
import { MAX_DISTANCE } from '../src/client/audio/mix';
import { concealedFrom, EARSHOT, eventsFor, hiddenFrom, netView } from '../src/sim/netView';

/** A robot entry with only what the rule reads filled in (the rest is passed through untouched). */
function bot(id: number, pos: Vec3, o: { veil?: number; ping?: number; alive?: boolean } = {}): RobotSnapshot {
  return {
    id,
    pos,
    vel: [1, 0, 2],
    chassisYaw: 0.5,
    upperYaw: 0.6,
    aimYaw: 0.7,
    aimPitch: -0.1,
    grounded: false,
    alive: o.alive ?? true,
    weapons: [{ ammo: 40, spin: 0, beamOn: false }],
    effects: { speedBoost: 0, slowTime: 0, slowMult: 1, veil: o.veil ?? 0, ping: o.ping ?? 0 },
    energy: 80,
    sprinting: true,
    terrainSlow: 0.5,
    kills: 2,
    launch: { pad: 1, t: 0.2, dur: 1, target: [5, 0, 5] },
    padCooldown: 1.5,
  } as unknown as RobotSnapshot;
}

function world(robots: RobotSnapshot[], carriers: (RobotId | null)[] = []): WorldSnapshot {
  return {
    tick: 300,
    time: 5,
    rng: 123456789,
    nextEntityId: 40,
    robots,
    projectiles: [],
    devices: [],
    pickups: [],
    mode: { objectives: carriers.map((c, i) => ({ id: `o${i}`, carrierId: c })) },
  } as unknown as WorldSnapshot;
}

/** Robots 1–2 red, 3–4 blue. */
const TEAMS: ReadonlyMap<RobotId, Team> = new Map<RobotId, Team>([
  [1, 'red'],
  [2, 'red'],
  [3, 'blue'],
  [4, 'blue'],
]);

describe('netView: what a team is sent', () => {
  it('never carries the server RNG, for either team or a client with no team', () => {
    const s = world([bot(1, [0, 0, 0]), bot(3, [10, 0, 0])]);
    for (const viewer of ['red', 'blue', null] as const) expect('rng' in netView(s, viewer, TEAMS)).toBe(false);
    expect(s.rng).toBe(123456789); // the server's own state is left alone
  });

  it('hides a veiled enemy farther than 45 m (on the ground plane) from every robot of the team; one within 45 m of any of them stays', () => {
    // Red 1 at the origin, red 2 at x = 100. Blue 3 veiled at x = 50 (50 m from both): hidden.
    // Blue 4 veiled at x = 145, 30 m up: 45 m from red 2 on the ground plane, so it stays.
    const s = world([bot(1, [0, 0, 0]), bot(2, [100, 0, 0]), bot(3, [50, 0, 0], { veil: 5 }), bot(4, [145, 30, 0], { veil: 5 })]);
    expect(hiddenFrom(s, 'red', TEAMS)).toEqual([3]);
    // Nothing of red is hidden from red, and blue sees its own veiled robots.
    expect(hiddenFrom(s, 'blue', TEAMS)).toEqual([]);
  });

  it('hides nothing while a robot of the team has Ping running (its radar shows every robot)', () => {
    const far = (ping: number): WorldSnapshot => world([bot(1, [0, 0, 0]), bot(2, [0, 0, 10], { ping }), bot(3, [90, 0, 0], { veil: 5 })]);
    expect(hiddenFrom(far(0), 'red', TEAMS)).toEqual([3]);
    expect(hiddenFrom(far(2.5), 'red', TEAMS)).toEqual([]);
  });

  it('never hides an objective carrier: the HUD marks a carried battery or bomb over its carrier', () => {
    const robots = [bot(1, [0, 0, 0]), bot(3, [90, 0, 0], { veil: 5 }), bot(4, [-90, 0, 0], { veil: 5 })];
    expect(hiddenFrom(world(robots, [null, 4]), 'red', TEAMS)).toEqual([3]);
  });

  it('never hides a robot whose weapon still spins or beams: those loops are heard up to 80 m away', () => {
    const spinning = { ...bot(3, [90, 0, 0], { veil: 5 }), weapons: [{ spin: 0.3, beamOn: false }] } as unknown as RobotSnapshot;
    const beaming = { ...bot(4, [-90, 0, 0], { veil: 5 }), weapons: [null, { spin: 0, beamOn: true }] } as unknown as RobotSnapshot;
    const still = { ...bot(4, [-90, 0, 0], { veil: 5 }), weapons: [null, { spin: 0, beamOn: false }] } as unknown as RobotSnapshot;
    expect(hiddenFrom(world([bot(1, [0, 0, 0]), spinning, beaming]), 'red', TEAMS)).toEqual([]);
    expect(hiddenFrom(world([bot(1, [0, 0, 0]), spinning, still]), 'red', TEAMS)).toEqual([4]);
  });

  it('hides nothing from a team with no robot alive (its pilots spectate any robot, enemies too); a client with no team gets no veiled robot', () => {
    const s = world([bot(1, [0, 0, 0], { alive: false }), bot(2, [5, 0, 0], { alive: false }), bot(3, [90, 0, 0], { veil: 5 }), bot(4, [-90, 0, 0])]);
    expect(hiddenFrom(s, 'red', TEAMS)).toEqual([]);
    expect(hiddenFrom(s, null, TEAMS)).toEqual([3]);
    // One red wreck 50 m away and one red robot alive near it: the wreck still counts as a place
    // the team listens from (its pilot's camera orbits it), so blue 3 at 40 m from it stays.
    const t = world([bot(1, [50, 0, 0], { alive: false }), bot(2, [-60, 0, 0]), bot(3, [90, 0, 0], { veil: 5 })]);
    expect(hiddenFrom(t, 'red', TEAMS)).toEqual([]);
  });

  it('a hidden robot keeps its entry (scoreboard, health, ammo, effects) but nothing of where it is, how it moves or aims: parked under the map and marked hidden', () => {
    const s = world([bot(1, [0, 0, 0]), bot(3, [90, 2, 7], { veil: 5 }), bot(4, [20, 0, 0])]);
    const v = netView(s, 'red', TEAMS);
    expect(v.robots[2]).toEqual(s.robots[2]);
    expect(v.robots[0]).toEqual(s.robots[0]);
    expect(v.robots[1]).toEqual({
      id: 3,
      hidden: true,
      pos: [0, -1000, 0],
      vel: [0, 0, 0],
      chassisYaw: 0,
      upperYaw: 0,
      aimYaw: 0,
      aimPitch: 0,
      grounded: true,
      alive: true,
      weapons: [{ ammo: 40, spin: 0, beamOn: false }],
      effects: { speedBoost: 0, slowTime: 0, slowMult: 1, veil: 5, ping: 0 },
      energy: 80,
      sprinting: false,
      terrainSlow: 0,
      kills: 2,
      launch: null,
      padCooldown: 0,
    });
    // Blue's own view of it is the real one; the server's snapshot is not changed.
    expect(netView(s, 'blue', TEAMS).robots[1]).toEqual(s.robots[1]);
    expect(s.robots[1]!.pos).toEqual([90, 2, 7]);
  });
});

/** A mine entity as the sim keeps it (mine.ts): buried once armed. */
function mine(id: number, team: Team, pos: Vec3, buried: boolean): WorldSnapshot['devices'][number] {
  return { id, deviceId: 'mine', ownerId: team === 'red' ? 1 : 3, team, pos, yaw: 0.4, hp: 30, maxHp: 30, age: buried ? 6 : 0.5, ttl: null, data: { armed: buried, buried } };
}

describe('netView: buried mines (issue #131)', () => {
  it("parks an enemy mine once it is buried (the client hides it): kept in place in the list, no position; the team's own and unburied mines are sent as they are", () => {
    const s = { ...world([bot(1, [0, 0, 0]), bot(3, [10, 0, 0])]), devices: [mine(41, 'blue', [12, 0.02, 30], true), mine(42, 'blue', [-8, 0.02, 4], false), mine(43, 'red', [5, 0.02, 5], true)] };
    const red = netView(s, 'red', TEAMS);
    expect(red.devices.map((d) => d.id)).toEqual([41, 42, 43]);
    expect(red.devices[0]).toEqual({ ...s.devices[0], pos: [0, -1000, 0], yaw: 0 });
    expect(red.devices[1]).toEqual(s.devices[1]);
    expect(red.devices[2]).toEqual(s.devices[2]);
    const blue = netView(s, 'blue', TEAMS);
    expect(blue.devices[0]).toEqual(s.devices[0]);
    expect(blue.devices[2]).toEqual({ ...s.devices[2], pos: [0, -1000, 0], yaw: 0 });
    // A client with no team gets no buried mine's position; the server's state is not changed.
    expect(netView(s, null, TEAMS).devices.map((d) => d.pos[1])).toEqual([-1000, 0.02, -1000]);
    expect(s.devices[0]!.pos).toEqual([12, 0.02, 30]);
  });
});

describe('netView: events per team (issue #131)', () => {
  // Red 1 at the origin. Blue 3 veiled at x = 60 (hidden from red), blue 4 veiled at x = 130
  // (hidden from red, and beyond earshot of it: 100 m), red 2 a wreck at x = -40.
  const s = world([bot(1, [0, 0, 0]), bot(2, [-40, 0, 0], { alive: false }), bot(3, [60, 1, 9], { veil: 5 }), bot(4, [130, 0, 0], { veil: 5 })]);
  const view = (ev: SimEvent[], viewer: Team | null = 'red', snap = s): SimEvent[] => eventsFor([[300, ev]], snap, viewer, TEAMS, concealedFrom(snap, viewer, TEAMS)).flatMap(([, list]) => list as SimEvent[]);

  it('earshot reaches the farthest sound the client plays (mix MAX_DISTANCE) from a camera up to 13.5 m off a robot of the team', () => {
    expect(EARSHOT).toBeGreaterThanOrEqual(MAX_DISTANCE + 13.5);
  });

  it('sends the very same list when nothing in it is about something the team is not told of', () => {
    const ticks: [number, unknown[]][] = [[299, [{ type: 'shot', robotId: 1, weapon: 0, weaponId: 'rivet', from: [0, 2, 0], to: [5, 2, 0], hit: false }]], [300, [{ type: 'matchStart' }]]];
    expect(eventsFor(ticks, s, 'red', TEAMS, concealedFrom(s, 'red', TEAMS))).toBe(ticks);
    expect(eventsFor(ticks, s, 'blue', TEAMS, concealedFrom(s, 'blue', TEAMS))).toBe(ticks);
  });

  it("a hidden enemy's Ping use is sent with its position rounded to a 4 m grid on the ground plane (height kept); blue is told of its own robots exactly", () => {
    const near: SimEvent = { type: 'deviceUsed', robotId: 3, deviceId: 'ping', entityId: null, pos: [60, 1, 9] };
    expect(view([near])).toEqual([{ ...near, pos: [60, 1, 8] }]);
    expect(view([near], 'blue')).toEqual([near]);
  });

  it("a hidden enemy deploying a device the team is shown (a turret, an unburied mine) is sent exactly: the device's own entry already says where", () => {
    const turret = { ...mine(50, 'blue', [130, 0, 2], false), deviceId: 'turret', data: {} };
    const snap = { ...s, devices: [turret] };
    const deployed: SimEvent = { type: 'deviceUsed', robotId: 4, deviceId: 'turret', entityId: 50, pos: [130, 0, 2] };
    expect(view([deployed], 'red', snap)).toEqual([deployed]);
  });

  it('issue #81: the King of the Yard events never name a hidden enemy on the point; the team is told of its own exactly', () => {
    const second: SimEvent = { type: 'holdSecond', holder: 'blue', red: [1], blue: [3, 4] };
    const point: SimEvent = { type: 'holdPoint', team: 'blue', robots: [3, 4], points: 1 };
    expect(view([second, point])).toEqual([{ ...second, blue: [] }, { ...point, robots: [] }]);
    expect(view([second, point], 'blue')).toEqual([second, point]);
  });

  it('a status on a hidden enemy is not sent: the client draws it on the robot, which it does not have', () => {
    const veil: SimEvent = { type: 'statusApplied', robotId: 3, kind: 'veil', duration: 8, sourceId: 3, pos: [60, 1, 9] };
    const tar: SimEvent = { type: 'statusApplied', robotId: 3, kind: 'tar', duration: 5, sourceId: 1, pos: [60, 1, 9] };
    const mine1: SimEvent = { type: 'statusApplied', robotId: 1, kind: 'drain', duration: 0, sourceId: 3, pos: [0, 1, 0] };
    expect(view([veil, tar, mine1])).toEqual([mine1]);
  });

  it("hits, broken modules, Veil's end and repairs on a hidden enemy: rounded within earshot, not sent beyond; a hit the team itself landed stays exact", () => {
    const hurt: SimEvent = { type: 'damage', targetId: 3, slot: 'body', amount: 6, sourceId: 4, weaponId: 'molten', pos: [61, 2, 9.5], splash: true };
    const ours: SimEvent = { ...hurt, sourceId: 1, splash: false, weaponId: 'rivet' };
    const farHurt: SimEvent = { ...hurt, targetId: 4, pos: [131, 2, 0] };
    const broke: SimEvent = { type: 'moduleDestroyed', robotId: 3, slot: 'head', pos: [59, 3, 11] };
    const ended: SimEvent = { type: 'veilEnded', robotId: 4, reason: 'expired', pos: [130, 0, 0] };
    const fixed: SimEvent = { type: 'robotRepaired', robotId: 3, fixed: [], pos: [62.1, 1.5, 9] };
    expect(view([hurt, farHurt, broke, ended, fixed])).toEqual([{ ...hurt, pos: [60, 2, 8] }, { ...broke, pos: [60, 3, 12] }, { ...fixed, pos: [64, 1.5, 8] }]);
    expect(view([ours])).toEqual([ours]);
  });

  it('a hidden enemy on a jump pad: the launch is sent within earshot of the pad (the pad and its landing are on the map), not beyond; a pick-up it takes is sent at any range (the pick-up list shows it gone anyway)', () => {
    const pad: SimEvent = { type: 'jumpPadLaunch', robotId: 3, pad: 2, from: [58, 0, 10], target: [40, 6, 30], flightTime: 1.4 };
    const farPad: SimEvent = { ...pad, robotId: 4, pad: 3, from: [128, 0, 0], target: [150, 0, 0] };
    const took: SimEvent = { type: 'pickupTaken', spot: 4, kind: 'ammo', robotId: 4, pos: [131, 0, 1] };
    expect(view([pad, farPad, took])).toEqual([{ ...pad, robotId: 0 }, { ...took, robotId: 0 }]);
  });

  it("a hidden enemy's Veil use is sent exactly (it was in view a moment before: Veil hides it from then on); its Ping wave, seen far and wide, is rounded but sent at any range", () => {
    const veiled: SimEvent = { type: 'deviceUsed', robotId: 4, deviceId: 'veil', entityId: null, pos: [130, 0, 0] };
    const pinged: SimEvent = { type: 'deviceUsed', robotId: 4, deviceId: 'ping', entityId: null, pos: [131, 0, 1] };
    expect(view([veiled, pinged])).toEqual([veiled, { ...pinged, pos: [132, 0, 0] }]);
  });

  it("a module the team itself broke on a hidden enemy (the hit in the same batch was the team's) stays exact at any range", () => {
    const hit: SimEvent = { type: 'damage', targetId: 4, slot: 'head', amount: 30, sourceId: 1, weaponId: 'rivet', pos: [131, 3, 1], splash: false };
    const broke: SimEvent = { type: 'moduleDestroyed', robotId: 4, slot: 'head', pos: [131, 3, 1] };
    expect(view([hit, broke])).toEqual([hit, broke]);
  });

  it('a pick-up or jump pad used by a hidden enemy does not say which robot it was: the robot id is 0 (no robot)', () => {
    const took: SimEvent = { type: 'pickupTaken', spot: 4, kind: 'ammo', robotId: 3, pos: [61, 0, 9] };
    const pad: SimEvent = { type: 'jumpPadLaunch', robotId: 3, pad: 2, from: [58, 0, 10], target: [40, 6, 30], flightTime: 1.4 };
    expect(view([took, pad])).toEqual([{ ...took, robotId: 0 }, { ...pad, robotId: 0 }]);
    expect(view([took, pad], 'blue')).toEqual([took, pad]);
  });

  it('a client with no team is told of no hidden robot: what would be rounded for a team is not sent to it', () => {
    const used: SimEvent = { type: 'deviceUsed', robotId: 3, deviceId: 'ping', entityId: null, pos: [60, 1, 9] };
    const hurt: SimEvent = { type: 'damage', targetId: 3, slot: 'body', amount: 6, sourceId: 4, weaponId: 'molten', pos: [61, 2, 9.5], splash: true };
    expect(view([hurt], null)).toEqual([]);
    expect(view([used], null)).toEqual([{ ...used, pos: [60, 1, 8] }]);
  });

  it('a buried enemy mine taking damage is not sent unless the team did it (its shot already stopped there); its blast and its end are (it is gone)', () => {
    const snap = { ...s, devices: [mine(41, 'blue', [12, 0.02, 30], true)] };
    const splash: SimEvent = { type: 'deviceDamaged', entityId: 41, deviceId: 'mine', amount: 5, hp: 25, pos: [12, 0.2, 30], sourceId: 3 };
    const ours: SimEvent = { ...splash, sourceId: 1 };
    const gone: SimEvent = { type: 'deviceExpired', entityId: 41, deviceId: 'mine', pos: [12, 0.02, 30], destroyed: true };
    expect(view([splash, ours, gone], 'red', snap)).toEqual([ours, gone]);
    expect(view([splash, ours, gone], 'blue', snap)).toEqual([splash, ours, gone]);
  });
});
