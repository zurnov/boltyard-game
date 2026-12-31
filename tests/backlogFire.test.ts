// Issue #153 with fake time: a server that falls behind trims a pilot's lasting input backlog
// (Client.nextInput). The trimmed frames are never simulated, but their time still counts on the
// weapons' cooldowns, so every trigger pull the client showed is fired by the server too. A client
// that sends frames faster than real time to an on-time server gains no rounds by it.

import { beforeAll, describe, expect, it } from 'vitest';
import { GameServer } from '../server/GameServer';
import type { Conn } from '../server/Client';
import type { Room } from '../server/Room';
import type { TelemetryRecord } from '../server/telemetry';
import { packInput, PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { emptyInput, type Loadout } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';
import type { Robot } from '../src/sim/Robot';
import { reportLoaded } from './helpers';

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
}

const FRAME_MS = 1000 / 60;

/** A light robot with one `barrel` on the left (the online fire check's loadout). */
function loadoutWith(barrel: string): Loadout {
  return {
    name: 'Probe',
    chassis: { frame: 'roller', engine: 'hauler' },
    body: { shell: 'citadel', batteries: ['tank', 'tank'] },
    head: 'bucket',
    weapons: [{ mechanism: 'grip', barrels: [barrel] }, null],
    devices: [null, null],
  };
}

/**
 * A server whose room ticks each measure `cost.ms` on its tick clock, and one pilot flying
 * `barrel`, past the countdown (on time until then). `frame(fireL)` sends the pilot's next frame
 * (one per 1000/60 ms of the client's clock, as the game does); `pass(ms)` advances fake time.
 */
async function pilotIn(barrel: string) {
  let now = 1000;
  const cost = { ms: 1 };
  let t = 0;
  let start = true;
  const tickClock = (): number => {
    start = !start;
    return start ? (t += cost.ms) : t;
  };
  const records: TelemetryRecord[] = [];
  const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, tickClock, telemetry: (r) => records.push(r) });
  const conn = new FakeConn();
  s.connect(conn, now);
  s.message(conn, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Probe', loadout: loadoutWith(barrel), level: 30 }), false, now);
  s.message(conn, JSON.stringify({ t: 'quick' }), false, now);
  // No bots (nothing shoots the pilot) and no bot takes over between trigger pulls; a second
  // pilot, who only stays connected, keeps the other team from losing at once.
  const settings = [...s.rooms.values()][0]!.lobby.settings;
  settings.fill = 'off';
  settings.afk = false;
  const other = new FakeConn();
  s.connect(other, now);
  s.message(other, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Other', loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  s.message(other, JSON.stringify({ t: 'quick' }), false, now);
  let seq = 1;
  const frame = (fireL = false): void => s.message(conn, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(seq++), fireL })] }), false, now);
  let robot: Robot | undefined;
  const pass = async (ms: number): Promise<void> => {
    now += ms;
    s.update(now);
    reportLoaded(s, now);
    s.message(other, JSON.stringify({ t: 'ping', c: now }), false, now);
    await Promise.resolve();
  };
  // Into the match: one frame and one pass per client frame, the server on time.
  let room: Room | undefined;
  for (let k = 0; k < 60 * 15; k++) {
    frame();
    await pass(FRAME_MS);
    room = [...s.rooms.values()][0];
    robot ??= room?.world?.robots.find((x) => x.name === 'Probe');
    if (room?.world?.mode.phase === 'active') break;
  }
  expect(room?.world?.mode.phase).toBe('active');
  expect(robot!.weaponStats(0)?.barrel.id).toBe(barrel);
  expect(room!.world!.robots.filter((x) => x.isBot)).toHaveLength(0);
  const client = [...s.clients.values()].find((c) => c.conn === conn)!;
  let trimmedSoFar = 0;
  /** Frames trimmed from the pilot's backlog so far: the telemetry's `trimmed` (its windows, and the part since). */
  const trimmed = (): number => {
    trimmedSoFar += client.takeInputStats().trimmed;
    for (const r of records.splice(0)) {
      if (r.kind !== 'room') continue;
      for (const x of r.pilots as { pilot: string; trimmed: number }[]) if (x.pilot === 'Probe') trimmedSoFar += x.trimmed;
    }
    return trimmedSoFar;
  };
  return { room: room!, robot: robot!, cost, frame, pass, trimmed };
}

/** The online fire check's pattern: `pulls` pulls of the trigger held 120 ms, `gapMs` apart. */
function pullPattern(pulls: number, gapMs: number): boolean[] {
  const out: boolean[] = [];
  for (let p = 0; p < pulls; p++) {
    for (let k = 0; k < 7; k++) out.push(true);
    for (let k = 0; k < Math.round(gapMs / FRAME_MS); k++) out.push(false);
  }
  return out;
}

beforeAll(async () => {
  await initPhysics();
});

describe('a lasting input backlog on a server that falls behind (issue #153)', () => {
  for (const [barrel, rate] of [
    ['fizz', 1],
    ['needle', 1.1],
    ['dartline', 1.8],
  ] as const) {
    it(`${barrel}: every trigger pull the client made is fired, though trimmed frames are never simulated`, async () => {
      const p = await pilotIn(barrel);
      const trimmed0 = p.trimmed();
      const fired0 = p.robot.weapons[0]!.shotsFired;
      // Ticks cost 20 ms and the loop passes come 100 ms apart: 6 ticks fall due per pass, 3 fit
      // the catch-up budget and 3 are dropped. The client keeps sending a frame every 16.7 ms.
      p.cost.ms = 20;
      const frames = pullPattern(4, Math.max(500, 1000 / rate + 250));
      for (let i = 0; i < frames.length; i += 6) {
        for (const fire of frames.slice(i, i + 6)) p.frame(fire);
        await p.pass(100);
      }
      // On time again: whatever is still queued is worked off.
      p.cost.ms = 1;
      for (let k = 0; k < 120; k++) {
        p.frame();
        await p.pass(FRAME_MS);
      }
      expect(p.room.stats.ticksDropped).toBeGreaterThan(0);
      expect(p.trimmed() - trimmed0).toBeGreaterThan(20);
      expect(p.robot.weapons[0]!.shotsFired - fired0).toBe(4);
    });
  }

  it('a client sending frames faster than real time to an on-time server fires no faster for the frames trimmed', async () => {
    const p = await pilotIn('dartline');
    const trimmed0 = p.trimmed();
    const fired0 = p.robot.weapons[0]!.shotsFired;
    // 3 s of the trigger held, two frames sent per 16.7 ms: the backlog lasts and is trimmed again and again.
    for (let k = 0; k < 180; k++) {
      p.frame(true);
      p.frame(true);
      await p.pass(FRAME_MS);
    }
    expect(p.room.stats.ticksDropped).toBe(0);
    expect(p.trimmed() - trimmed0).toBeGreaterThan(60);
    // Dartline fires 1.8 rounds a second: in 3 s at most the first round and 5 more.
    expect(p.robot.weapons[0]!.shotsFired - fired0).toBeLessThanOrEqual(6);
  });

  it('ticks the room dropped while no backlog built up are not saved up for a later flood', async () => {
    const p = await pilotIn('dartline');
    const trimmed0 = p.trimmed();
    // Twenty hitches of the whole machine: the room runs 3 of the 12 ticks due in each and drops
    // the rest; the client, stalled as well, made only as many frames as the room ran, so no
    // backlog builds up and nothing is trimmed.
    p.cost.ms = 20;
    for (let h = 0; h < 20; h++) {
      for (let k = 0; k < 3; k++) p.frame();
      await p.pass(200);
    }
    p.cost.ms = 1;
    for (let k = 0; k < 60; k++) {
      p.frame();
      await p.pass(FRAME_MS);
    }
    expect(p.room.stats.ticksDropped).toBeGreaterThan(120);
    expect(p.trimmed() - trimmed0).toBe(0);
    const dropped0 = p.room.stats.ticksDropped;
    const fired0 = p.robot.weapons[0]!.shotsFired;
    // On time again, the flood of the test above: no faster than the gun's rate.
    for (let k = 0; k < 180; k++) {
      p.frame(true);
      p.frame(true);
      await p.pass(FRAME_MS);
    }
    expect(p.room.stats.ticksDropped).toBe(dropped0);
    expect(p.robot.weapons[0]!.shotsFired - fired0).toBeLessThanOrEqual(6);
  });
});
