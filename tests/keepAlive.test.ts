// A socket kept alive by the server's own traffic (issue #62 follow-up): a muted background tab
// can have its timers slowed to about one a minute, and the server drops a socket silent for 15 s
// (SILENT_TIMEOUT_MS). So NetClient answers an arriving server message with the existing ping
// (KEEP_ALIVE_PROBE) when it has sent nothing for KEEP_ALIVE_AFTER_MS. Here a real NetClient
// talks to a real GameServer through a fake socket and a fake clock, and no client timer ever
// fires: only the server's battle traffic keeps the client in.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GameServer, SILENT_TIMEOUT_MS } from '../server/GameServer';
import type { Conn } from '../server/Client';
import { KEEP_ALIVE_AFTER_MS, keepAliveDue } from '../src/client/net/keepAlive';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { STALE_SOCKET_MS } from '../src/shared/net/seats';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

// NetClient.ts is browser code (the DOM lib, which the tests' tsconfig leaves out): loaded by a
// computed path and typed here by what the test uses, as tests/accountSync.test.ts does.
interface NetClientLike {
  listen(fn: (m: ServerMessage) => void): void;
  send(m: ClientMessage): void;
}
type NetClientCtor = new (url: string, sim: { lagMs: number; lossPct: number }, now: () => number) => NetClientLike;
const NET_DIR = '../src/client/net/';
const loadNetClient = async (): Promise<NetClientCtor> => ((await import(/* @vite-ignore */ `${NET_DIR}NetClient`)) as { NetClient: NetClientCtor }).NetClient;

describe('keepAliveDue', () => {
  it('is due once nothing has been sent for 3 s: well under the 15 s drop and the 4 s stale-socket rule', () => {
    expect(KEEP_ALIVE_AFTER_MS).toBe(3000);
    expect(KEEP_ALIVE_AFTER_MS).toBeLessThan(STALE_SOCKET_MS);
    expect(keepAliveDue(10_000, 7_000)).toBe(true);
    expect(keepAliveDue(10_000, 7_001)).toBe(false);
    expect(keepAliveDue(10_000, 9_500)).toBe(false);
  });
});

// ------------------------------------------------------------------ a socket between the two

let now = 1000;
const toServer: { conn: Conn; data: string }[] = [];

/** The server's end: what it sends is delivered to the client's socket on the next step. */
class ServerEnd implements Conn {
  bufferedAmount = 0;
  closed: { code?: number; reason?: string } | null = null;
  client: FakeSocket | null = null;
  inbox: string[] = [];
  send(s: string): void {
    this.inbox.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
}

/** Stands in for the browser's WebSocket inside NetClient. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = FakeSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly end = new ServerEnd();
  sent: string[] = [];
  /** When each message was sent (the fake clock). */
  sentAt: number[] = [];
  constructor(readonly url: string) {
    this.end.client = this;
    FakeSocket.last = this;
  }
  send(s: string): void {
    this.sent.push(s);
    this.sentAt.push(now);
    toServer.push({ conn: this.end, data: s });
  }
  close(): void {}
}

const realSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
afterEach(() => {
  (globalThis as { WebSocket?: unknown }).WebSocket = realSocket;
});

beforeAll(async () => {
  await initPhysics();
});

describe('NetClient keep-alive with no timers', () => {
  it('a battle\'s snapshots keep the client in for a minute, with a ping about every 3 s and no flood', async () => {
    now = 1000;
    toServer.length = 0;
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const NetClient = await loadNetClient();
    const client = new NetClient('ws://test/ws', { lagMs: 0, lossPct: 0 }, () => now);
    const sock = FakeSocket.last!;
    s.connect(sock.end, now);
    sock.onopen?.();
    let snaps = 0;
    client.listen((m) => {
      if (m.t === 'snap') snaps++;
    });
    client.send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alpha', loadout: cloneLoadout(STARTER_LOADOUT), level: 3 });
    client.send({ t: 'quick' });

    /** Server steps of 16 ms; what each side sent is delivered in between. No client timer runs. */
    const step = async (): Promise<void> => {
      for (const m of toServer.splice(0)) s.message(m.conn, m.data, false, now);
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      for (const d of sock.end.inbox.splice(0)) sock.onmessage?.({ data: d });
      await Promise.resolve();
    };
    while (!s.rooms.size || ![...s.rooms.values()][0]!.world) await step();
    const sentAtStart = sock.sent.length;
    const end = now + 60_000;
    while (now < end) await step();

    expect(sock.end.closed).toBeNull();
    expect(snaps).toBeGreaterThan(500);
    // the keep-alives: about one per 3 s of a minute, never a flood
    const pings = sock.sent.slice(sentAtStart).filter((x) => JSON.parse(x).t === 'ping').length;
    expect(pings).toBeGreaterThanOrEqual(15);
    expect(pings).toBeLessThanOrEqual(21);
    // the longest the server ever waits for this client: under the 4 s stale-socket rule (so under the 15 s drop)
    const times = [...sock.sentAt.slice(sentAtStart), now];
    const gap = Math.max(...times.slice(1).map((t, i) => t - times[i]!));
    expect(gap).toBeLessThan(STALE_SOCKET_MS);
    expect(gap).toBeLessThan(SILENT_TIMEOUT_MS);
  }, 60_000);

  it('the control: the same battle with a client that never sends is dropped after 15 s', async () => {
    now = 1000;
    toServer.length = 0;
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const end = new ServerEnd();
    s.connect(end, now);
    s.message(end, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Bravo', loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
    s.message(end, JSON.stringify({ t: 'quick' }), false, now);
    const stop = now + 20_000;
    while (now < stop && !end.closed) {
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      await Promise.resolve();
    }
    expect(end.closed?.reason).toBe('silent for too long');
  }, 60_000);
});
