// Online play against the real server room, in one process: a GameServer with fake sockets (as
// tests/server.test.ts) and the client's NetDriver on a mirror World, with a fixed delay each way.
// Used by tests/netPrediction.test.ts and tests/lagCompOnline.test.ts.

import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import type { Room } from '../server/Room';
import { NetDriver, type NetHooks, type NetLink } from '../src/client/net/NetDriver';
import { cloneLoadout, STARTER_LOADOUT } from '../src/shared/loadout';
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '../src/shared/net/protocol';
import { emptyInput, type InputFrame, type Loadout } from '../src/shared/types';
import { World } from '../src/sim/World';
import { reportLoaded } from './helpers';

export const TICK_MS = 1000 / 60;

class FakeConn implements Conn {
  sent: string[] = [];
  bufferedAmount = 0;
  send(s: string): void {
    this.sent.push(s);
  }
  close(): void {
    /* never closed here */
  }
}

export interface Online {
  /** Run `ticks` ticks; `stalled`: the connection holds everything back for them and delivers it afterwards, in order (TCP). */
  step: (ticks: number, stalled?: boolean) => void;
  driver: NetDriver;
  server: World;
  room: Room;
  client: World;
  localId: number;
}

/**
 * One player on a server with `lagTicks` of delay each way; bots fill both teams. `loadout` is the
 * player's robot (at pilot `level`); `outgoing` may rewrite each message the client sends before it is delayed.
 */
export async function online(lagTicks: number, input: (tick: number, world: World) => Partial<InputFrame>, o: { loadout?: Loadout; level?: number; outgoing?: (m: ClientMessage) => ClientMessage } = {}): Promise<Online> {
  let now = 1000;
  const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
  const conn = new FakeConn();
  s.connect(conn, now);
  s.message(conn, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alpha', loadout: o.loadout ?? cloneLoadout(STARTER_LOADOUT), level: o.level ?? 3 }), false, now);
  s.message(conn, JSON.stringify({ t: 'quick' }), false, now);
  let start: Extract<ServerMessage, { t: 'start' }> | undefined;
  let read = 0;
  const early: ServerMessage[] = [];
  const drain = (): ServerMessage[] => conn.sent.slice(read, (read = conn.sent.length)).map((x) => JSON.parse(x) as ServerMessage);
  while (!start) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    if (now % 1000 < 16) s.message(conn, JSON.stringify({ t: 'ping', c: now }), false, now);
    await Promise.resolve();
    for (const m of drain()) {
      if (m.t === 'start') start = m;
      else if (start) early.push(m); // the first (full) snapshot can come with it
    }
    if (now > 20000) throw new Error('the room did not start');
  }
  const cfg = start.config;
  const world = await World.create({ map: cfg.map, mode: cfg.mode, players: cfg.players, seed: cfg.seed });
  const toServer: { at: number; m: ClientMessage }[] = [];
  const toClient: { at: number; m: ServerMessage }[] = early.map((m) => ({ at: 0, m }));
  let listener: (m: ServerMessage) => void = () => undefined;
  let tick = 0;
  const rewrite = o.outgoing ?? ((m: ClientMessage) => m);
  const client: NetLink = {
    onClose: null,
    listen: (fn) => (listener = fn),
    send: (m) => toServer.push({ at: tick + lagTicks, m: rewrite(m) }),
    close: () => undefined,
  };
  const hooks: NetHooks = {
    localInput: (w) => ({ ...emptyInput(), ...input(tick, w) }),
    onEvents: () => undefined,
    afterTick: () => undefined,
    onChat: () => undefined,
    onSystem: () => undefined,
    onCallout: () => undefined,
  };
  // the driver's clock is the harness's: one tick per step, not the wall clock of the test run
  const driver = new NetDriver({ world, localId: start.robotId, client, hooks, seed: cfg.seed, now: () => tick * TICK_MS });
  const room = [...s.rooms.values()][0]!;
  const step = (ticks: number, stalled = false): void => {
    for (let k = 0; k < ticks; k++) {
      tick++;
      now += TICK_MS;
      while (!stalled && toServer.length && toServer[0]!.at <= tick) s.message(conn, JSON.stringify(toServer.shift()!.m), false, now);
      s.update(now);
      reportLoaded(s, now);
      for (const m of drain()) toClient.push({ at: tick + lagTicks, m });
      while (!stalled && toClient.length && toClient[0]!.at <= tick) listener(toClient.shift()!.m);
      driver.advance(1 / 60, 5);
    }
  };
  return { step, driver, server: room.world!, room, client: world, localId: start.robotId };
}
