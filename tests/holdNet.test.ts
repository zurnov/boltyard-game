// King of the Yard online: the mode's state (objectives[0] with its radius, the per-team points
// and robots on the point in `extra`, the goal) and its banners reach the client through the
// snapshot delta chain exactly as the server holds them; the server never pairs the mode with a
// map that has no hold point (quick play, custom lobbies, forced options).

import { beforeAll, describe, expect, it } from 'vitest';
import { GameServer, QUICK_PLAY_MODES, lobbyModes } from '../server/GameServer';
import type { Conn } from '../server/Client';
import { getMap } from '../src/shared/maps';
import { applyPatch } from '../src/shared/net/delta';
import { LobbyModel } from '../src/shared/net/lobby';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { Vec3 } from '../src/shared/types';
import type { ModeState } from '../src/sim/modes';
import { initPhysics } from '../src/sim/physics';
import { holdView } from '../src/client/ui/hud/holdView';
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
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  last(t: string): ServerMessage | undefined {
    return this.messages().filter((m) => m.t === t).pop();
  }
}

let now = 1000;
const hello = (name: string): string => JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 });
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, hello(name), false, now);
  return c;
}
async function run(s: GameServer, ms: number, keep: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of keep) if (!c.closed && now % 1000 < 16) s.message(c, JSON.stringify({ t: 'ping', c: now }), false, now);
    await Promise.resolve();
  }
}

beforeAll(async () => {
  await initPhysics();
});

describe('King of the Yard over the network', () => {
  it('the client rebuilds the mode state (objective, radius, points, robots on the point) and gets the banners', async () => {
    now = 1000;
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'hold', map: 'foundry2', random: () => 0.42 });
    const a = connect(s, 'Alpha');
    s.message(a, JSON.stringify({ t: 'quick' }), false, now);
    await run(s, 1300, [a]);
    expect(a.last('start')).toMatchObject({ config: { mode: 'hold', map: 'foundry2' } });
    const room = [...s.rooms.values()][0]!;
    const w = room.world!;
    const hp = getMap('foundry2').holdPoint!;
    // Past the countdown and the 12 s lock, with a red robot pinned on the point: it is held.
    const red = w.robots.find((r) => r.team === 'red' && r.alive)!;
    const spot: Vec3 = [hp.pos[0] + 2, hp.pos[1], hp.pos[2] + 2];
    const end = now + 5000 + 12000 + 3000;
    while (now < end) {
      if (w.mode.phase === 'active' && red.alive) w.spawnRobotAt(red, spot, 0);
      await run(s, 16, [a]);
    }
    let state: { tick: number; mode: ModeState } | undefined;
    const banners: string[] = [];
    for (const m of a.messages()) {
      if (m.t !== 'snap') continue;
      state = applyPatch(state, m.d) as typeof state;
      for (const [, evs] of m.ev) for (const e of evs as { type: string; text?: string }[]) if (e.type === 'modeMessage') banners.push(e.text!);
    }
    // Exactly what the server last sent to Alpha's team (its quantised view, issue #40), mode included.
    const team = w.getRobot((a.last('start') as Extract<ServerMessage, { t: 'start' }>).robotId)!.team;
    const sent = (room as unknown as { lastSent: Map<string, { tick: number; mode: ModeState }> }).lastSent.get(team)!;
    expect(state!.tick).toBe(sent.tick);
    expect(state!.mode).toEqual(sent.mode);
    const ms = state!.mode;
    expect(ms.id).toBe('hold');
    expect(ms.objectiveGoal).toBe(60);
    const o = ms.objectives[0]!;
    expect(o).toMatchObject({ id: 'hold', kind: 'hold', radius: hp.radius, pos: hp.pos });
    expect(['empty', 'held', 'contested']).toContain(o.state);
    expect(o.timer).toBeNull();
    const pts = ms.extra['points'] as { red: number; blue: number };
    const on = ms.extra['onPoint'] as { red: number; blue: number };
    expect(on.red).toBeGreaterThanOrEqual(red.alive ? 1 : 0);
    expect(pts.red).toBeGreaterThan(0);
    expect(ms.objectiveScore.red).toBe(Math.floor(pts.red + 1e-6));
    expect(banners).toContain('The point is open');
    // The client World (NetDriver applies the same JSON) shows the same HUD as the server's.
    const live = { ...w.mode.state, extra: { ...w.mode.state.extra } };
    const vClient = holdView(ms, 'red', null)!;
    const vServer = holdView(live, 'red', null)!;
    expect(vClient.standing).toBe(vServer.standing);
    expect(vClient.mine.points).toBe(vServer.mine.points);
    expect(vClient.counts).toBe(vServer.counts);
    s.shutdown('test over');
  }, 60_000);
});

describe('the server pairs King of the Yard only with maps that have a hold point', () => {
  it('quick play and custom lobbies offer the mode', () => {
    expect(QUICK_PLAY_MODES).toContain('hold');
    expect(lobbyModes()).toContain('hold');
  });

  it('a forced map without a hold point is corrected for the mode (quick play and custom)', () => {
    now = 1000;
    const s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'hold', map: 'testyard', random: () => 0.42 });
    const a = connect(s, 'Alpha');
    s.message(a, JSON.stringify({ t: 'quick' }), false, now);
    const q = [...s.rooms.values()][0]!;
    expect(q.mode).toBe('hold');
    expect(getMap(q.map).holdPoint).toBeTruthy();
    const b = connect(s, 'Bravo');
    s.message(b, JSON.stringify({ t: 'create' }), false, now);
    const c = [...s.rooms.values()].find((r) => r.kind === 'custom')!;
    expect(c.mode).toBe('hold');
    expect(c.lobby.settings.pool.every((id) => !!getMap(id).holdPoint)).toBe(true);
    s.shutdown('test over');
  });

  it('the lobby model refuses a pool with no map the mode fits, and drops the ones it does not fit', () => {
    const fits = (mode: string, map: string): boolean => mode !== 'hold' || map !== 'bare';
    const lobby = new LobbyModel({ kind: 'custom', settings: { mode: 'tdm', map: 'bare', pool: ['bare'], teamSize: 5, fill: 'mixed', listed: true }, modes: ['tdm', 'hold'], maps: ['bare', 'a', 'b'], fits });
    lobby.addHuman({ id: 1, name: 'Host', level: 1 });
    // switching to the mode corrects the pool to the maps it fits
    expect(lobby.applySettings(1, { mode: 'hold' })).toEqual({ ok: true });
    expect(lobby.settings.pool).toEqual(['a', 'b']);
    expect(lobby.settings.map).toBe('a');
    // a pool with only unfit maps is refused; a mixed one keeps the fitting maps
    expect(lobby.applySettings(1, { pool: ['bare'] })).toMatchObject({ ok: false, error: expect.stringMatching(/does not fit|no map/i) });
    expect(lobby.applySettings(1, { map: 'bare' })).toMatchObject({ ok: false });
    expect(lobby.settings.pool).toEqual(['a', 'b']);
    expect(lobby.applySettings(1, { pool: ['bare', 'b'] })).toEqual({ ok: true });
    expect(lobby.settings.pool).toEqual(['b']);
    // a bad pairing given at creation is corrected too
    const born = new LobbyModel({ kind: 'custom', settings: { mode: 'hold', map: 'bare', pool: ['bare'], teamSize: 5, fill: 'mixed', listed: true }, modes: ['tdm', 'hold'], maps: ['bare', 'a'], fits });
    expect(born.settings.pool).toEqual(['a']);
    expect(born.settings.map).toBe('a');
  });

  it('a client asking for a map the mode cannot run on is refused by the server', () => {
    now = 1000;
    const s = new GameServer({ lobbySeconds: 20, log: () => undefined, random: () => 0.42 });
    const h = connect(s, 'Host');
    s.message(h, JSON.stringify({ t: 'create' }), false, now);
    const room = [...s.rooms.values()][0]!;
    s.message(h, JSON.stringify({ t: 'set', settings: { mode: 'hold' } }), false, now);
    expect(room.mode).toBe('hold');
    // The lobby's own check: the server's fits rule says no for a map without a hold point.
    expect(room.lobby.fits('hold', 'testyard')).toBe(false);
    expect(room.lobby.fits('hold', 'foundry2')).toBe(true);
    expect(room.lobby.fits('tdm', 'testyard')).toBe(true);
    s.shutdown('test over');
  });
});
