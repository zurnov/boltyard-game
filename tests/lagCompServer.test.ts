// Issue #56 on the server: rooms run lag-compensated worlds, time each client's round trip from
// the snapshot tick its input messages echo, and clamp the view tick each frame claims on arrival.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import type { Room } from '../server/Room';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';
import { packInput, PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { emptyInput, type InputFrame } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';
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

beforeAll(async () => {
  await initPhysics();
});

describe('the server clamps the view tick a frame claims (issue #56)', () => {
  let now = 1000;

  async function activeRoom(): Promise<{ s: GameServer; a: FakeConn; r: Room; seq: { n: number } }> {
    now = 1000;
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const conns = ['Alpha', 'Bravo'].map((name) => {
      const c = new FakeConn();
      s.connect(c, now);
      s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
      s.message(c, JSON.stringify({ t: 'quick' }), false, now);
      return c;
    });
    for (let end = now + 1300; now < end; ) {
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      await Promise.resolve();
    }
    const r = [...s.rooms.values()][0]!;
    const seq = { n: 1 };
    for (let k = 0; k < 60 * 8 && r.world!.mode.phase !== 'active'; k++) {
      s.message(conns[0]!, JSON.stringify({ t: 'in', f: [packInput(emptyInput(seq.n++))] }), false, now);
      r.tick();
    }
    expect(r.world!.mode.phase).toBe('active');
    return { s, a: conns[0]!, r, seq };
  }

  /** Send one frame (with `viewTick` claims `back` ticks before the room's clock, and an echo `rtt` ticks old), run a tick, and return how many ticks back the sim was told to look. */
  function sendAndTick(s: GameServer, a: FakeConn, r: Room, seq: { n: number }, o: { back?: number; rtt: number }): number | undefined {
    const at = r.simTickNow();
    const f: InputFrame = { ...emptyInput(seq.n++), ...(o.back !== undefined ? { viewTick: at - o.back } : {}) };
    s.message(a, JSON.stringify({ t: 'in', f: [packInput(f)], k: Math.floor(at - o.rtt) }), false, now);
    r.tick();
    const robot = r.world!.robots.find((x) => x.name === 'Alpha')!;
    const v = robot.prevInput.viewTick;
    return v === undefined ? undefined : Math.round((at - v) * 100) / 100;
  }

  it('rooms run lag-compensated worlds', async () => {
    const { r } = await activeRoom();
    expect(r.world!.lagComp).not.toBeNull();
  });

  it('an honest claim inside round trip + interpolation + slack passes as it is; an older one is pulled forward; the future is the present', async () => {
    const { s, a, r, seq } = await activeRoom();
    // a second of echoes 3 ticks old (50 ms round trip), frames without a claim
    for (let i = 0; i < 60; i++) sendAndTick(s, a, r, seq, { rtt: 3 });
    // 40 ticks back is pulled to 6 (interpolation) + ~3 (round trip, the echo floors the tick) + 3 (slack)
    const pulled = sendAndTick(s, a, r, seq, { back: 40, rtt: 3 })!;
    expect(pulled).toBeGreaterThanOrEqual(12);
    expect(pulled).toBeLessThanOrEqual(13);
    // honest frames 9 ticks back keep their claim (and claims only move forward)
    for (let i = 0; i < 5; i++) expect(sendAndTick(s, a, r, seq, { back: 9, rtt: 3 })).toBeCloseTo(9, 1);
    expect(sendAndTick(s, a, r, seq, { back: -5, rtt: 3 })).toBe(0);
  });

  it('a slow line raises the allowance, up to the cap; a claim never jumps back past the last one', async () => {
    const { s, a, r, seq } = await activeRoom();
    for (let i = 0; i < 180; i++) sendAndTick(s, a, r, seq, { rtt: 30 });
    expect(sendAndTick(s, a, r, seq, { back: 40, rtt: 30 })).toBe(18);
    for (let i = 0; i < 3; i++) sendAndTick(s, a, r, seq, { back: 8, rtt: 30 });
    // one shot "from" 14 ticks back, right after claims of 8: held at the last claim (~9 back by now)
    const v = sendAndTick(s, a, r, seq, { back: 14, rtt: 30 })!;
    expect(v).toBeLessThan(10);
  });
});
