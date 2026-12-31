// Callouts (middle-click team pings): what the crosshair marks, the rules for placing them,
// and where they show on the radar. Seams agreed for the feature: resolveCallout (sim),
// CalloutBoard (shared rules), the server relay (server.test.ts style), radarPlace (HUD math).

import { beforeAll, describe, expect, it } from 'vitest';
import { GameServer } from '../server/GameServer';
import type { Conn } from '../server/Client';
import type { Room } from '../server/Room';
import { CALLOUT_MAX_HEIGHT, CalloutBoard, type Callout, type CalloutRequest } from '../src/shared/callouts';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { deg2rad } from '../src/shared/math';
import { radarPlace } from '../src/client/ui/hud/radar';
import { initPhysics } from '../src/sim/physics';
import { resolveCallout } from '../src/sim/callouts';
import { useDevice } from '../src/sim/devices';
import type { Vec3 } from '../src/shared/types';
import { aimOrigin } from '../src/sim/weapons/common';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { loadout, makeArena, place, reportLoaded, spec } from './helpers';

beforeAll(async () => {
  await initPhysics();
});

describe('resolveCallout: what the aim line marks', () => {
  it('aimed at open floor: a plain "here" callout on the floor where the line meets it', async () => {
    const w = await makeArena();
    place(w, 1, [-29, 0, -20], 90); // facing +x along z = -20 (clear of the molten strip)
    const c = resolveCallout(w, w.getRobot(1)!, { yaw: deg2rad(90), pitch: deg2rad(-20) });
    expect(c).not.toBeNull();
    expect(c!.kind).toBe('here');
    expect(c!.targetId).toBeNull();
    expect(c!.pos[1]).toBeCloseTo(0, 2); // on the floor
    expect(c!.pos[2]).toBeCloseTo(-20, 2);
    expect(c!.pos[0]).toBeGreaterThan(-29);
  });

  it('aimed at the sky: nothing', async () => {
    const w = await makeArena();
    place(w, 1, [-29, 0, -20], 90);
    expect(resolveCallout(w, w.getRobot(1)!, { yaw: deg2rad(90), pitch: deg2rad(35) })).toBeNull();
  });

  it('aimed at an enemy robot: an "enemy" callout where the line meets it, naming that robot', async () => {
    const w = await makeArena();
    place(w, 1, [-29, 0, -20], 90);
    place(w, 2, [-19, 0, -20], -90);
    const c = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, w.moduleBox(w.getRobot(2)!, 'body').center));
    expect(c).toMatchObject({ kind: 'enemy', targetId: 2 });
    expect(Math.hypot(c!.pos[0] + 19, c!.pos[2] + 20)).toBeLessThan(1.5);
  });

  it('aimed at a teammate: a plain "here" callout (nothing to warn about)', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue'), spec('C', 'red')]);
    place(w, 1, [-29, 0, -20], 90);
    place(w, 3, [-19, 0, -20], -90);
    place(w, 2, [30, 0, 20], -90);
    const c = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, w.moduleBox(w.getRobot(3)!, 'body').center));
    expect(c).toMatchObject({ kind: 'here', targetId: null });
    expect(Math.hypot(c!.pos[0] + 19, c!.pos[2] + 20)).toBeLessThan(1.5);
  });

  it('aimed at or close beside a pick-up: a callout of that pick-up kind on its spot; a little further off it is just "here"', async () => {
    const w = await makeArena();
    place(w, 1, [-35, 0, -25], 90);
    w.pickups[4]!.kind = 'ammo'; // spot 4 sits at (-25, 0, -25)
    const near = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-25, 0, -24.2]));
    expect(near).toEqual({ kind: 'ammo', pos: [-25, 0, -25], targetId: 4 });
    const off = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-25, 0, -21]));
    expect(off).toMatchObject({ kind: 'here', targetId: null });
    w.pickups[4]!.kind = null; // taken, waiting to respawn: nothing there to call out
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-25, 0, -25]))).toMatchObject({ kind: 'here' });
  });

  it('a pick-up just behind the wall the line stops on is not called out: aiming at the wall is just "here"', async () => {
    // a thin wall (0.3 m) across z = -20 at x = -20, an ammo pick-up 0.45 m behind it
    const map = { ...TEST_ARENA, primitives: [...TEST_ARENA.primitives, { kind: 'box' as const, pos: [-20, 1.5, -20] as Vec3, size: [0.3, 3, 6] as Vec3, material: 'wall' }] };
    const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 7 });
    w.mode.state.phase = 'active';
    w.pickups.forEach((p) => (p.kind = null));
    w.pickups[4]!.kind = 'ammo';
    w.pickups[4]!.pos = [-19.4, 0, -20];
    place(w, 1, [-30, 0, -20], 90);
    place(w, 2, [30, 0, 20], -90);
    const c = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-20.2, 0.8, -20]));
    expect(c).toMatchObject({ kind: 'here', targetId: null });
    expect(c!.pos[0]).toBeCloseTo(-20.15, 2); // on the wall's face
  });

  it('aimed at an enemy device (a turret): a "danger" callout on the device; the same turret of one\'s own team is just "here"', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue', loadout({ devices: ['pal', null] }))]);
    place(w, 2, [-19, 0, -20], -90);
    expect(useDevice(w, w.getRobot(2)!, 0)).toBe(true);
    const turret = w.devices.find((d) => d.deviceId === 'pal')!;
    place(w, 2, [30, 0, 20], -90);
    place(w, 1, [-35, 0, -20], 90);
    const mid: Vec3 = [turret.pos[0], turret.pos[1] + 0.6, turret.pos[2]];
    const c = resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, mid));
    expect(c).toMatchObject({ kind: 'danger', targetId: turret.id });
    expect(Math.hypot(c!.pos[0] - turret.pos[0], c!.pos[2] - turret.pos[2])).toBeLessThan(1.5);
    turret.team = 'red';
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, mid))).toMatchObject({ kind: 'here', targetId: null });
  });

  it('never gives away what the team cannot see: a buried enemy mine and a veiled enemy robot are passed through', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue', loadout({ devices: ['mine', 'veil'] }))]);
    place(w, 2, [-19, 0, -20], -90);
    expect(useDevice(w, w.getRobot(2)!, 0)).toBe(true);
    const mine = w.devices.find((d) => d.deviceId === 'mine')!;
    place(w, 2, [30, 0, 20], -90);
    place(w, 1, [-35, 0, -20], 90);
    const mid: Vec3 = [mine.pos[0], mine.pos[1] + 0.15, mine.pos[2]];
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, mid))).toMatchObject({ kind: 'danger', targetId: mine.id }); // still visible
    mine.data['armed'] = true;
    mine.data['buried'] = true;
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, mid))).toMatchObject({ kind: 'here', targetId: null });

    place(w, 2, [-15, 0, -20], -90); // 20 m away: beyond the veil's reveal distance
    const body = w.moduleBox(w.getRobot(2)!, 'body').center;
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, body))).toMatchObject({ kind: 'enemy', targetId: 2 });
    w.getRobot(2)!.effects.veil = 5;
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, body))).toMatchObject({ kind: 'here', targetId: null });

    // players never see a veiled enemy, however close (the renderer hides it), so neither does a callout
    place(w, 2, [-30, 0, -20], -90); // 5 m away: inside the bots' 8 m reveal distance
    w.getRobot(2)!.effects.veil = 5;
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, w.moduleBox(w.getRobot(2)!, 'body').center))).toMatchObject({ kind: 'here', targetId: null });
  });

  it('aimed at a mode objective (a bomb, a bomb site): an "objective" callout on it', async () => {
    const w = await World.create({ map: TEST_ARENA, mode: 'bombs', players: [spec('A', 'red'), spec('B', 'blue')], seed: 7 });
    w.mode.state.phase = 'active';
    place(w, 1, [-28, 0, -14], -90);
    place(w, 2, [30, 0, 20], -90);
    // the red bomb waits at (-38, 0, -14), the red bomb site at (-37, 0, 17) (tests/arena.ts)
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-37.2, 0, -13.4]))).toEqual({ kind: 'objective', pos: [-38, 0, -14], targetId: null });
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-36, 0, 16]))).toEqual({ kind: 'objective', pos: [-37, 0, 17], targetId: null });
    expect(resolveCallout(w, w.getRobot(1)!, aimAt(w, 1, [-38, 0, -4]))).toMatchObject({ kind: 'here' });
  });
});

describe('CalloutBoard: the rules shared by the server and the offline game', () => {
  const req = (by: number, over: Partial<CalloutRequest> = {}): CalloutRequest => ({ by, team: 'red', alive: true, kind: 'here', pos: [1, 0, 2], targetId: null, ...over });

  it('a placed callout lives about 6 s', () => {
    const b = new CalloutBoard();
    const c = b.place(req(1), 10);
    expect(c).toMatchObject({ by: 1, team: 'red', kind: 'here', pos: [1, 0, 2], at: 10 });
    b.step(15.9);
    expect(b.callouts.map((x) => x.id)).toEqual([c!.id]);
    b.step(16.1);
    expect(b.callouts).toEqual([]);
  });

  it('a player has at most 2 callouts up: a third replaces that player\'s oldest, other players\' stay', () => {
    const b = new CalloutBoard();
    const a1 = b.place(req(1), 0)!;
    const other = b.place(req(2), 0.5)!;
    const a2 = b.place(req(1), 1)!;
    const a3 = b.place(req(1), 2)!;
    expect(b.callouts.map((x) => x.id).sort()).toEqual([other.id, a2.id, a3.id].sort());
    expect(b.callouts.some((x) => x.id === a1.id)).toBe(false);
  });

  it('a player may place at most 3 callouts in any 5 s (refused ones do not count); others are not held up', () => {
    const b = new CalloutBoard();
    expect(b.place(req(1), 0)).not.toBeNull();
    expect(b.place(req(1), 1)).not.toBeNull();
    expect(b.place(req(1), 2)).not.toBeNull();
    expect(b.place(req(1), 3)).toBeNull();
    expect(b.place(req(1), 4.9)).toBeNull();
    expect(b.place(req(2), 4.9)).not.toBeNull();
    expect(b.place(req(1), 5.05)).not.toBeNull(); // the one at 0 s has left the window
    expect(b.place(req(1), 5.5)).toBeNull(); // 1, 2 and 5.05 are inside it
    expect(b.place(req(1), 6.05)).not.toBeNull();
  });

  it('only living players place callouts (a refusal does not use up the allowance)', () => {
    const b = new CalloutBoard();
    expect(b.place(req(1, { alive: false }), 0)).toBeNull();
    expect(b.callouts).toEqual([]);
    for (let i = 0; i < 3; i++) expect(b.place(req(1), 0.1 * i)).not.toBeNull();
  });

  it('showing callouts the server accepted: kept on the local clock with the server\'s id; the cap of 2 applies, the rate limit does not', () => {
    const b = new CalloutBoard();
    const from = (id: number) => ({ id, by: 4, team: 'blue' as const, kind: 'enemy' as const, pos: [3, 0, 3] as Vec3, targetId: 7, at: 999 });
    for (const id of [11, 12, 13, 14]) b.receive(from(id), 20);
    expect(b.callouts.map((c) => c.id)).toEqual([13, 14]);
    expect(b.callouts[0]).toMatchObject({ at: 20, kind: 'enemy', targetId: 7 });
    b.step(26.1);
    expect(b.callouts).toEqual([]);
  });
});

/** Aim angles from robot `id`'s aim origin toward point p (a test's own geometry). */
function aimAt(w: World, id: number, p: Vec3): { yaw: number; pitch: number } {
  const r = w.getRobot(id)!;
  const o = aimOrigin(w, r);
  const d: Vec3 = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  return { yaw: Math.atan2(d[0], d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) };
}

describe('radarPlace: where a world position sits on the radar (312 px canvas, 42 m range)', () => {
  // The HUD's radar: centre 156 px, range 42 m drawn to 146 px from the centre (21 m = 73 px), rim at 144 px.
  it('ahead is up, the robot\'s left (+x when facing +z) is left; turning the viewer turns the radar', () => {
    expect(radarPlace([0, 0, 0], 0, [0, 0, 21], 42, 312)).toEqual({ x: 156, y: 83, atRim: false });
    expect(radarPlace([0, 0, 0], 0, [21, 0, 0], 42, 312)).toMatchObject({ x: 83, y: 156, atRim: false });
    const turned = radarPlace([10, 0, 5], Math.PI / 2, [31, 3, 5], 42, 312); // facing +x, 21 m ahead (height ignored)
    expect(turned.x).toBeCloseTo(156, 6);
    expect(turned.y).toBeCloseTo(83, 6);
  });

  it('beyond the radar\'s range a mark is held on the rim in its direction', () => {
    expect(radarPlace([0, 0, 0], 0, [0, 0, 100], 42, 312)).toEqual({ x: 156, y: 12, atRim: true });
    const diag = radarPlace([0, 0, 0], 0, [-300, 0, -300], 42, 312); // behind and to the right
    expect(diag.atRim).toBe(true);
    expect(diag.x).toBeCloseTo(156 + 144 / Math.SQRT2, 6);
    expect(diag.y).toBeCloseTo(156 + 144 / Math.SQRT2, 6);
  });
});

// ---------------------------------------------------------------- online (server.test.ts style)

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  callouts(): Callout[] {
    return this.messages().flatMap((m) => (m.t === 'callout' ? [m.c] : []));
  }
  last(t: string): ServerMessage | undefined {
    return this.messages().filter((m) => m.t === t).pop();
  }
}

describe('callouts online: the room relays them to the sender\'s team only', () => {
  let now = 1000;
  type Lobby = Extract<ServerMessage, { t: 'lobby' }>['lobby'];
  const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
  const connect = (s: GameServer, name: string): FakeConn => {
    const c = new FakeConn();
    s.connect(c, now);
    send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 });
    return c;
  };
  const lobbyOf = (c: FakeConn): Lobby => (c.last('lobby') as Extract<ServerMessage, { t: 'lobby' }>).lobby;
  const robotOf = (c: FakeConn): number => (c.last('start') as Extract<ServerMessage, { t: 'start' }>).robotId;

  /** One server update 16 ms on (the room runs its sim ticks), keeping the players' sockets alive. */
  async function tick(s: GameServer, keep: FakeConn[]): Promise<void> {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    if (now % 1000 < 16) for (const c of keep) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }

  /** A custom 2 v 1 match of humans, no bots: Alpha and Bravo on one team, Charlie on the other; past the countdown. */
  async function match(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; c: FakeConn; room: Room }> {
    now = 1000;
    const s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    const c = connect(s, 'Charlie');
    send(s, a, { t: 'create', settings: { teamSize: 2, fill: 'off' } });
    const id = lobbyOf(a).room;
    send(s, b, { t: 'join', room: id });
    send(s, c, { t: 'join', room: id });
    const mine = lobbyOf(a).teams.red.some((x) => x.kind === 'human' && x.id === lobbyOf(a).you) ? 'red' : 'blue';
    send(s, a, { t: 'move', player: lobbyOf(c).you, team: mine === 'red' ? 'blue' : 'red' });
    send(s, a, { t: 'move', player: lobbyOf(b).you, team: mine });
    expect(a.last('denied')).toBeUndefined();
    send(s, b, { t: 'ready', ready: true });
    send(s, c, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    for (let i = 0; i < 20 && !c.last('start'); i++) {
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      await Promise.resolve();
    }
    const room = s.rooms.get(id)!;
    expect(room.world).toBeTruthy();
    room.world!.mode.state.phase = 'active';
    room.world!.mode.state.timer = 300; // the match clock, not what is left of the countdown
    return { s, a, b, c, room };
  }

  it('a teammate (and the sender) receive the callout; the other team does not', async () => {
    const { s, a, b, c, room } = await match();
    send(s, a, { t: 'callout', kind: 'enemy', pos: [1, 0, 2], target: robotOf(c) });
    const team = room.world!.getRobot(robotOf(a))!.team;
    const want = { by: robotOf(a), team, kind: 'enemy', pos: [1, 0, 2], targetId: robotOf(c) };
    expect(b.callouts()).toEqual([expect.objectContaining(want)]);
    expect(a.callouts()).toEqual([expect.objectContaining(want)]);
    expect(c.callouts()).toEqual([]);
  });

  it('a spammer is limited to 3 callouts in 5 s, and a destroyed robot\'s pilot places none', async () => {
    const { s, a, b, room } = await match();
    for (let i = 0; i < 6; i++) send(s, a, { t: 'callout', kind: 'here', pos: [i, 0, 0], target: null });
    expect(b.callouts().map((x) => x.pos[0])).toEqual([0, 1, 2]);
    room.world!.getRobot(robotOf(b))!.alive = false;
    send(s, b, { t: 'callout', kind: 'here', pos: [5, 0, 5], target: null });
    expect(a.callouts().filter((x) => x.by === robotOf(b))).toEqual([]);
  });

  it('a malformed callout is dropped, never relayed, and costs the sender nothing (a ping is not worth a match); a position off the map is clamped onto it', async () => {
    const { s, a, b, c, room } = await match();
    for (const bad of [
      { t: 'callout', kind: 'nuke', pos: [1, 0, 1], target: null },
      { t: 'callout', kind: 'here', pos: [1, 0], target: null },
      { t: 'callout', kind: 'here', pos: [1, 'x', 1], target: null },
      { t: 'callout', kind: 'here', pos: null },
      { t: 'callout', kind: 'here' },
    ]) send(s, c, bad);
    s.message(c, '{"t":"callout","kind":"here","pos":[1e999,0,0]}', false, now); // Infinity after JSON.parse
    expect(a.callouts()).toEqual([]);
    expect(b.callouts()).toEqual([]);
    expect(c.closed).toBeNull();
    expect(c.last('error')).toBeUndefined();
    send(s, a, { t: 'callout', kind: 'ammo', pos: [1e6, 9999, -1e6], target: 'spot' });
    const { minZ, maxX } = room.world!.map.bounds;
    const got = b.callouts()[0]!;
    expect(got.kind).toBe('ammo');
    expect(got.targetId).toBeNull();
    expect([got.pos[0], got.pos[2]]).toEqual([maxX, minZ]);
    expect(got.pos[1]).toBe(CALLOUT_MAX_HEIGHT);
  });

  it('callouts count only while the battle is on: not during the countdown, not after the end', async () => {
    const { s, a, b, room } = await match();
    room.world!.mode.state.phase = 'countdown';
    send(s, a, { t: 'callout', kind: 'here', pos: [1, 0, 1], target: null });
    room.world!.mode.state.phase = 'ended';
    send(s, a, { t: 'callout', kind: 'here', pos: [2, 0, 2], target: null });
    expect(b.callouts()).toEqual([]);
    room.world!.mode.state.phase = 'active';
    send(s, a, { t: 'callout', kind: 'here', pos: [3, 0, 3], target: null });
    expect(b.callouts().map((x) => x.pos[0])).toEqual([3]); // and the refused ones used up nothing
  });

  it('the 3-in-5 s window reopens as the room\'s match clock runs on', async () => {
    const { s, a, b, c, room } = await match();
    for (let i = 0; i < 4; i++) send(s, a, { t: 'callout', kind: 'here', pos: [i, 0, 0], target: null });
    expect(b.callouts().map((x) => x.pos[0])).toEqual([0, 1, 2]);
    const t0 = room.world!.time;
    while (room.world!.time - t0 < 3) await tick(s, [a, b, c]);
    send(s, a, { t: 'callout', kind: 'here', pos: [10, 0, 0], target: null });
    expect(b.callouts().length).toBe(3); // 3 s on: still inside the window
    while (room.world!.time - t0 < 5.1) await tick(s, [a, b, c]);
    send(s, a, { t: 'callout', kind: 'here', pos: [11, 0, 0], target: null });
    expect(b.callouts().map((x) => x.pos[0])).toEqual([0, 1, 2, 11]);
  });

  it('only the robot\'s own pilot places callouts: not a player who left (a bot flies the robot now), not a client outside the match', async () => {
    const { s, a, b, c } = await match();
    send(s, b, { t: 'leave' }); // Bravo leaves the battle; a bot takes the robot over
    send(s, b, { t: 'callout', kind: 'here', pos: [1, 0, 1], target: null });
    const outsider = connect(s, 'Delta'); // browsing the room list, never in this match
    send(s, outsider, { t: 'callout', kind: 'here', pos: [2, 0, 2], target: null });
    expect(a.callouts()).toEqual([]);
    expect(c.callouts()).toEqual([]);
    expect(outsider.callouts()).toEqual([]);
    expect(outsider.closed).toBeNull();
    send(s, a, { t: 'callout', kind: 'here', pos: [3, 0, 3], target: null }); // the pilots who stayed still can
    expect(a.callouts().map((x) => x.pos[0])).toEqual([3]);
  });
});
