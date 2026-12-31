// Issue #45: a tab left open across a deploy keeps the old sim. Its `hello` carries the sim
// fingerprint it was built with (`sim`); a server built from other rules refuses it with a
// readable "the game was updated — reload" instead of letting it predict with mismatched rules.
// Through GameServer with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer, type ServerOptions } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { GAME_UPDATED_CODE, GAME_UPDATED_MESSAGE, PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  readonly ip = '203.0.113.9';
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
}

const now = 1000;

function server(extra: Partial<ServerOptions> = {}): GameServer {
  return new GameServer({ lobbySeconds: 20, log: () => {}, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}

function hello(s: GameServer, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Wrench', loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra }), false, now);
  return c;
}

const refusal = (c: FakeConn) => c.messages().find((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error');
const admitted = (c: FakeConn) => c.messages().some((m) => m.t === 'rooms');

describe('a page built from other rules than the server', () => {
  it('is refused with "the game was updated — reload", and the socket closes', () => {
    const c = hello(server({ simHash: 'aaaaaaaaaaaa' }), { sim: 'bbbbbbbbbbbb' });
    expect(refusal(c)).toEqual({ t: 'error', code: GAME_UPDATED_CODE, message: GAME_UPDATED_MESSAGE });
    expect(GAME_UPDATED_MESSAGE).toMatch(/updated/i);
    expect(GAME_UPDATED_MESSAGE).toMatch(/reload/i);
    expect(c.closed).not.toBeNull();
    expect(admitted(c)).toBe(false);
  });

  it('is told before anything else is checked (a wrong join code, a party socket)', () => {
    const s = server({ simHash: 'aaaaaaaaaaaa', joinCode: 'bolts' });
    expect(refusal(hello(s, { sim: 'bbbbbbbbbbbb', code: 'nope' }))?.code).toBe(GAME_UPDATED_CODE);
    const party = new FakeConn();
    const s2 = server({ simHash: 'aaaaaaaaaaaa' });
    s2.connect(party, now);
    s2.message(party, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Wrench', idle: true, sim: 'bbbbbbbbbbbb' }), false, now);
    expect(refusal(party)?.code).toBe(GAME_UPDATED_CODE);
  });

  it('the same rules are admitted', () => {
    const c = hello(server({ simHash: 'aaaaaaaaaaaa' }), { sim: 'aaaaaaaaaaaa' });
    expect(refusal(c)).toBeUndefined();
    expect(admitted(c)).toBe(true);
  });

  it('a hello without a fingerprint (a page from before this check, a tool) and an unbuilt server let it through', () => {
    expect(admitted(hello(server({ simHash: 'aaaaaaaaaaaa' })))).toBe(true);
    expect(admitted(hello(server(), { sim: 'bbbbbbbbbbbb' }))).toBe(true);
    expect(admitted(hello(server({ simHash: null }), { sim: 'bbbbbbbbbbbb' }))).toBe(true);
  });
});
