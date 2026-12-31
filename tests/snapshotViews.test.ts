// Issue #40, through the server: every pilot's snapshot stream rebuilds its own team's view of
// the world (sim/netView.ts) — no RNG, no position for a veiled enemy far from the team — with
// the delta chain kept per team, and a rejoining pilot starts from its team's full view.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import type { Room } from '../server/Room';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { applyPatch, quantize, type Patch } from '../src/shared/net/delta';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import type { RobotId, Team } from '../src/shared/types';
import { netView } from '../src/sim/netView';
import { initPhysics } from '../src/sim/physics';
import type { Robot } from '../src/sim/Robot';
import type { WorldSnapshot } from '../src/sim/World';
import { reportLoaded } from './helpers';

type Snap = Extract<ServerMessage, { t: 'snap' }>;

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    if (this.closed) throw new Error('send after close');
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  snaps(): Snap[] {
    return this.messages().filter((m): m is Snap => m.t === 'snap');
  }
  /** The world state this connection's snapshots rebuild (what NetDriver applies). */
  state(): WorldSnapshot {
    let st: unknown = undefined;
    for (const m of this.snaps()) st = applyPatch(st, m.d as Patch);
    return st as WorldSnapshot;
  }
}

let now = 1000;
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
async function run(s: GameServer, ms: number, alive: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of alive) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

/** Two pilots in one quick-play 5v5 (one per team, bots fill), in its countdown: every robot still at its team's spawn, 180 m apart. */
async function match(): Promise<{ s: GameServer; room: Room; red: FakeConn; blue: FakeConn; redId: RobotId; teams: Map<RobotId, Team>; veiled: Robot }> {
  now = 1000;
  const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  await run(s, 1300, [a, b]);
  const startOf = (c: FakeConn): Extract<ServerMessage, { t: 'start' }> => c.messages().find((m): m is Extract<ServerMessage, { t: 'start' }> => m.t === 'start')!;
  const room = s.rooms.get(startOf(a).config.room)!;
  const w = room.world!;
  const aRed = w.getRobot(startOf(a).robotId)!.team === 'red';
  const [red, blue] = aRed ? [a, b] : [b, a];
  const redId = startOf(red).robotId;
  const blueId = startOf(blue).robotId;
  const teams = new Map<RobotId, Team>(w.robots.map((r) => [r.id, r.team]));
  // A blue bot (nobody's robot) under Veil.
  const veiled = w.robots.find((r) => r.team === 'blue' && r.id !== blueId)!;
  return { s, room, red, blue, redId, teams, veiled };
}

/** Run the room tick by tick, keeping `veiled` under Veil, until its next snapshot has gone out. */
function toNextSnapshot(room: Room, veiled: Robot, conns: FakeConn[]): WorldSnapshot {
  const counts = conns.map((c) => c.snaps().length);
  for (let i = 0; i < 10; i++) {
    veiled.effects.veil = 8;
    room.tick();
    if (conns.every((c, k) => c.snaps().length > counts[k]!)) return quantize(room.world!.snapshot()) as WorldSnapshot;
  }
  throw new Error('no snapshot within 10 ticks');
}

beforeAll(async () => {
  await initPhysics();
});

describe('per-team snapshots (issue #40)', () => {
  it("each pilot's stream rebuilds exactly its team's view: no RNG for anyone, and a veiled enemy 180 m away is parked under the map for red only", async () => {
    const { room, red, blue, teams, veiled } = await match();
    const truth = toNextSnapshot(room, veiled, [red, blue]);
    const r = red.state();
    const b = blue.state();
    expect(r.tick).toBe(truth.tick);
    expect('rng' in r).toBe(false);
    expect('rng' in b).toBe(false);
    expect(r).toEqual(netView(truth, 'red', teams));
    expect(b).toEqual(netView(truth, 'blue', teams));
    const seenByRed = r.robots.find((x) => x.id === veiled.id)!;
    expect(seenByRed.hidden).toBe(true);
    expect(seenByRed.pos).toEqual([0, -1000, 0]);
    const seenByBlue = b.robots.find((x) => x.id === veiled.id)!;
    expect(seenByBlue.hidden).toBeUndefined();
    expect(seenByBlue.pos).toEqual(truth.robots.find((x) => x.id === veiled.id)!.pos);
  }, 60_000);

  it('the veiled robot comes within 45 m of a red robot: the next snapshot gives red its real position, and the chain stays exact', async () => {
    const { room, red, blue, teams, veiled, redId } = await match();
    toNextSnapshot(room, veiled, [red, blue]);
    const me = room.world!.getRobot(redId)!;
    room.world!.spawnRobotAt(veiled, [me.pos[0] + 30, me.pos[1], me.pos[2]], 0);
    const truth = toNextSnapshot(room, veiled, [red, blue]);
    const seen = red.state().robots.find((x) => x.id === veiled.id)!;
    expect(seen.hidden).toBeUndefined();
    expect(seen.pos).toEqual(truth.robots.find((x) => x.id === veiled.id)!.pos);
    expect(red.state()).toEqual(netView(truth, 'red', teams));
    expect(blue.state()).toEqual(netView(truth, 'blue', teams));
  }, 60_000);

  it("issue #131: events are per team: red is not sent a hit on the far veiled enemy (beyond earshot) nor a buried blue mine's position; blue gets both", async () => {
    const { room, red, blue, teams, veiled } = await match();
    toNextSnapshot(room, veiled, [red, blue]);
    const w = room.world!;
    const hurt = { type: 'damage' as const, targetId: veiled.id, slot: 'body' as const, amount: 5, sourceId: null, weaponId: 'molten', pos: [...veiled.pos] as [number, number, number], splash: true };
    w.emit(hurt);
    const buried = { id: 900, deviceId: 'mine', ownerId: veiled.id, team: 'blue' as const, pos: [veiled.pos[0], veiled.pos[1] + 0.02, veiled.pos[2]] as [number, number, number], yaw: 0, hp: 30, maxHp: 30, age: 5, ttl: null, data: { armed: true, buried: true } };
    w.devices.push(buried);
    const before = [red.snaps().length, blue.snaps().length];
    const truth = toNextSnapshot(room, veiled, [red, blue]);
    const sentTo = (c: FakeConn, from: number): unknown[] => c.snaps().slice(from).flatMap((m) => m.ev.flatMap(([, list]) => list));
    expect(sentTo(red, before[0]!).some((e) => (e as { targetId?: number }).targetId === veiled.id)).toBe(false);
    expect(sentTo(blue, before[1]!)).toContainEqual(quantize(hurt));
    expect(red.state().devices.find((d) => d.id === 900)!.pos).toEqual([0, -1000, 0]);
    expect(blue.state().devices.find((d) => d.id === 900)!.pos).toEqual((quantize({ pos: buried.pos }) as { pos: number[] }).pos); // (pos is quantized at its own key scale)
    expect(red.state()).toEqual(netView(truth, 'red', teams));
    expect(blue.state()).toEqual(netView(truth, 'blue', teams));
  }, 60_000);

  it("issue #136 with #131: a red socket backed up behind the deflate queue skips snapshots, and its catch-up carries red's cut of the events it missed: its own hit, not the far veiled enemy's", async () => {
    const { room, red, blue, teams, veiled, redId } = await match();
    toNextSnapshot(room, veiled, [red, blue]);
    const w = room.world!;
    const me = w.getRobot(redId)!;
    red.bufferedAmount = 2 * 1024 * 1024; // waiting for deflate; nothing stuck in the TCP socket
    const redBefore = red.snaps().length;
    const blueBefore = blue.snaps().length;
    const far = { type: 'damage' as const, targetId: veiled.id, slot: 'body' as const, amount: 5, sourceId: null, weaponId: 'molten', pos: [...veiled.pos] as [number, number, number], splash: true };
    const mine = { type: 'damage' as const, targetId: redId, slot: 'body' as const, amount: 3, sourceId: null, weaponId: 'molten', pos: [...me.pos] as [number, number, number], splash: true };
    w.emit(far);
    w.emit(mine);
    for (let k = 0; k < 3; k++) toNextSnapshot(room, veiled, [blue]);
    expect(red.snaps().length).toBe(redBefore);
    red.bufferedAmount = 0;
    const truth = toNextSnapshot(room, veiled, [red, blue]);
    const caughtUp = red.snaps()[red.snaps().length - 1]!;
    expect(caughtUp.d).not.toHaveProperty('s');
    const carried = caughtUp.ev.flatMap(([, list]) => list);
    expect(carried).toContainEqual(quantize(mine));
    expect(carried.some((e) => (e as { targetId?: number }).targetId === veiled.id)).toBe(false);
    const blueGot = blue.snaps().slice(blueBefore).flatMap((m) => m.ev.flatMap(([, list]) => list));
    expect(blueGot).toContainEqual(quantize(far));
    expect(red.state()).toEqual(netView(truth, 'red', teams));
    expect(blue.state()).toEqual(netView(truth, 'blue', teams));
  }, 60_000);

  it("a red pilot who drops and rejoins (issue #25) starts from red's full view, veiled enemy parked, then follows red's deltas", async () => {
    const { s, room, red, blue, teams, veiled } = await match();
    const resume = red.messages().find((m): m is Extract<ServerMessage, { t: 'start' }> => m.t === 'start')!.resume;
    toNextSnapshot(room, veiled, [red, blue]);
    s.disconnect(red, now);
    const back = connect(s, 'Alpha');
    send(s, back, { t: 'join', room: room.id, resume });
    const first = back.snaps()[0]!;
    expect(first.d).toHaveProperty('s');
    const full = (first.d as { s: WorldSnapshot }).s;
    expect('rng' in full).toBe(false);
    expect(full.robots.find((x) => x.id === veiled.id)!.pos).toEqual([0, -1000, 0]);
    const truth = toNextSnapshot(room, veiled, [back, blue]);
    expect(back.state()).toEqual(netView(truth, 'red', teams));
  }, 60_000);
});
