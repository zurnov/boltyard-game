// Online lobbies (src/shared/net/lobby.ts): seats, teams, host powers, presets and start rules.

import { describe, expect, it } from 'vitest';
import { LobbyModel, poolLabel, type LobbySettings } from '../src/shared/net/lobby';

const MODES = ['tdm', 'batteries', 'bombs'];
const MAPS = ['foundry2', 'gulch2', 'drydock2'];
const base: LobbySettings = { mode: 'tdm', map: 'foundry2', pool: ['foundry2'], teamSize: 5, fill: 'mixed', listed: true };

function custom(settings: Partial<LobbySettings> = {}): LobbyModel {
  return new LobbyModel({ kind: 'custom', settings: { ...base, ...settings }, modes: MODES, maps: MAPS });
}
const P = (id: number, name = `P${id}`) => ({ id, name, level: 3 });
const seats = (L: LobbyModel, t: 'red' | 'blue') => L.teams[t].map((s) => (s.kind === 'human' ? `h${s.id}` : `bot:${s.skill}`));

describe('quick play lobby', () => {
  it('seats players alternately from the first team, has no host and fixed settings', () => {
    const L = new LobbyModel({ kind: 'quick', settings: { ...base, teamSize: 2, fill: 'off' }, modes: MODES, maps: MAPS, firstTeam: 'blue' });
    expect(L.settings).toMatchObject({ teamSize: 5, fill: 'mixed', listed: true });
    for (let i = 1; i <= 4; i++) L.addHuman(P(i));
    expect(seats(L, 'blue')).toEqual(['h1', 'h3']);
    expect(seats(L, 'red')).toEqual(['h2', 'h4']);
    expect(L.host).toBeNull();
    expect(L.applySettings(1, { teamSize: 3 })).toMatchObject({ ok: false });
    expect(L.addBot(1, 'red', 'hard')).toMatchObject({ ok: false });
  });

  it('a player may only switch to the team with fewer players', () => {
    const L = new LobbyModel({ kind: 'quick', settings: base, modes: MODES, maps: MAPS, firstTeam: 'red' });
    L.addHuman(P(1));
    L.addHuman(P(2));
    expect(L.setTeam(1, 'blue')).toMatchObject({ ok: false, error: expect.stringMatching(/even/) });
    L.addHuman(P(3)); // red 1,3 / blue 2
    expect(L.setTeam(3, 'blue')).toEqual({ ok: true });
    expect(L.humansOn('blue')).toBe(2);
    expect(L.humansOn('red')).toBe(1);
  });

  it('is full at ten players', () => {
    const L = new LobbyModel({ kind: 'quick', settings: base, modes: MODES, maps: MAPS });
    for (let i = 1; i <= 10; i++) expect(L.addHuman(P(i))).toEqual({ ok: true });
    expect(L.full).toBe(true);
    expect(L.addHuman(P(11))).toMatchObject({ ok: false });
  });
});

describe('custom lobby: host, teams and bots', () => {
  it('the creator hosts; when the host leaves the next player in join order takes over', () => {
    const L = custom();
    L.addHuman(P(1));
    L.addHuman(P(2));
    L.addHuman(P(3));
    expect(L.host).toBe(1);
    expect(L.applySettings(2, { map: 'gulch2' })).toMatchObject({ ok: false, error: expect.stringMatching(/host/) });
    L.removeHuman(1);
    expect(L.host).toBe(2);
    expect(L.applySettings(2, { map: 'gulch2' })).toEqual({ ok: true });
    expect(L.settings.map).toBe('gulch2');
  });

  it('host adds, tunes and removes bots on either team, within the team size', () => {
    const L = custom({ teamSize: 2 });
    L.addHuman(P(1)); // red
    expect(L.addBot(1, 'blue', 'hard')).toEqual({ ok: true });
    expect(L.addBot(1, 'blue', 'easy')).toEqual({ ok: true });
    expect(L.addBot(1, 'blue', 'normal')).toMatchObject({ ok: false, error: expect.stringMatching(/no empty seat/) });
    expect(L.addBot(1, 'red', 'mixed' as never)).toMatchObject({ ok: false });
    expect(L.setBotSkill(1, 'blue', 1, 'normal')).toEqual({ ok: true });
    expect(seats(L, 'blue')).toEqual(['bot:hard', 'bot:normal']);
    expect(L.removeBot(1, 'blue', 0)).toEqual({ ok: true });
    expect(L.removeBot(1, 'red', 0)).toMatchObject({ ok: false }); // that seat is a human
    expect(seats(L, 'blue')).toEqual(['bot:normal']);
  });

  it('a joining player takes a bot\'s seat on a full team; switching teams swaps with a bot', () => {
    const L = custom({ teamSize: 2 });
    L.addHuman(P(1)); // red
    L.addBot(1, 'red', 'hard');
    L.addBot(1, 'blue', 'easy');
    L.addBot(1, 'blue', 'easy');
    L.addHuman(P(2)); // blue has fewer players: takes a bot's seat there
    expect(seats(L, 'blue')).toEqual(['bot:easy', 'h2']);
    // P2 switches to the full red team: red's bot moves over into the seat P2 left.
    expect(L.setTeam(2, 'red')).toEqual({ ok: true });
    expect(seats(L, 'red')).toEqual(['h1', 'h2']);
    expect(seats(L, 'blue')).toEqual(['bot:easy', 'bot:hard']);
    expect(L.setTeam(1, 'blue')).toEqual({ ok: true });
    L.addHuman(P(3));
    L.addHuman(P(4));
    expect(L.full).toBe(true);
    expect(L.setTeam(1, 'red')).toMatchObject({ ok: false, error: expect.stringMatching(/full/) });
  });

  it('host moves and may remove players (not themselves)', () => {
    const L = custom();
    L.addHuman(P(1));
    L.addHuman(P(2));
    const t2 = L.teamOf(2)!;
    expect(L.movePlayer(1, 2, t2 === 'red' ? 'blue' : 'red')).toEqual({ ok: true });
    expect(L.teamOf(2)).toBe(L.teamOf(1));
    expect(L.movePlayer(2, 1, 'blue')).toMatchObject({ ok: false });
    expect(L.canKick(1, 1)).toMatchObject({ ok: false });
    expect(L.canKick(2, 1)).toMatchObject({ ok: false });
    expect(L.canKick(1, 2)).toEqual({ ok: true });
  });

  it('team size cannot shrink below a team\'s players; extra bots are dropped', () => {
    const L = custom();
    for (let i = 1; i <= 4; i++) L.addHuman(P(i));
    L.movePlayer(1, 2, 'red');
    L.movePlayer(1, 4, 'red'); // red now holds all four players
    const red = L.humansOn('red');
    expect(red).toBeGreaterThanOrEqual(3);
    expect(L.applySettings(1, { teamSize: 2 })).toMatchObject({ ok: false, error: expect.stringMatching(/too many/) });
    L.addBot(1, 'blue', 'easy');
    L.addBot(1, 'blue', 'easy');
    expect(L.applySettings(1, { teamSize: red })).toEqual({ ok: true });
    expect(L.teams.blue.length).toBeLessThanOrEqual(red);
    expect(L.applySettings(1, { teamSize: 9 })).toMatchObject({ ok: false });
    expect(L.applySettings(1, { mode: 'nope' })).toMatchObject({ ok: false });
    expect(L.applySettings(1, { map: 'testyard' })).toMatchObject({ ok: false });
    expect(L.applySettings(1, { fill: 'brutal' as never })).toMatchObject({ ok: false });
  });
});

describe('custom lobby: ready and start', () => {
  it('the host starts once every other player is ready; changing the match clears Ready', () => {
    const L = custom();
    L.addHuman(P(1, 'Ann'));
    L.addHuman(P(2, 'Bob'));
    L.addHuman(P(3, 'Cy'));
    expect(L.startBlocker(1)).toMatch(/Waiting for Bob and Cy/);
    expect(L.startBlocker(2)).toMatch(/Only the host/);
    L.setReady(2, true);
    L.setReady(3, true);
    expect(L.startBlocker(1)).toBeNull();
    L.applySettings(1, { listed: false }); // not a match change
    expect(L.startBlocker(1)).toBeNull();
    L.applySettings(1, { map: 'gulch2' });
    expect(L.startBlocker(1)).toMatch(/Waiting/);
    expect(L.view(2, 'ROOM', null).teams[L.teamOf(1)!].find((s) => s.kind === 'human' && s.id === 1)).toMatchObject({ ready: true }); // host counts as ready
  });

  it('with bot fill off, a team without robots blocks the start', () => {
    const L = custom({ fill: 'off' });
    L.addHuman(P(1));
    const mine = L.teamOf(1)!;
    const theirs = mine === 'red' ? 'blue' : 'red';
    expect(L.startBlocker(1)).toMatch(/no robots/);
    L.addBot(1, theirs, 'hard');
    expect(L.startBlocker(1)).toBeNull();
    expect(L.rosterPlan()[theirs]).toEqual({ humans: [], bots: ['hard'], fill: 0, fillSkill: null });
    L.applySettings(1, { fill: 'easy', teamSize: 3 });
    expect(L.rosterPlan()[theirs]).toEqual({ humans: [], bots: ['hard'], fill: 2, fillSkill: 'easy' });
    expect(L.rosterPlan()[mine]).toEqual({ humans: [1], bots: [], fill: 2, fillSkill: 'easy' });
  });
});

describe('custom lobby presets', () => {
  it('co-op puts every player on Red against bots; players-only sizes the teams to fit', () => {
    const L = custom({ teamSize: 2, fill: 'off' });
    for (let i = 1; i <= 3; i++) L.addHuman(P(i));
    L.addBot(1, 'blue', 'hard');
    expect(L.applyPreset(1, 'coop')).toEqual({ ok: true });
    expect(seats(L, 'red')).toEqual(['h1', 'h2', 'h3']);
    expect(seats(L, 'blue')).toEqual([]);
    expect(L.settings).toMatchObject({ teamSize: 5, fill: 'normal' });
    expect(L.applyPreset(1, 'players')).toEqual({ ok: true });
    expect(L.settings).toMatchObject({ teamSize: 2, fill: 'off' });
    expect(seats(L, 'red')).toEqual(['h1', 'h3']);
    expect(seats(L, 'blue')).toEqual(['h2']);
  });

  it('a duel needs at most two players; unknown presets and non-hosts are refused', () => {
    const L = custom();
    L.addHuman(P(1));
    L.addHuman(P(2));
    expect(L.applyPreset(2, 'duel')).toMatchObject({ ok: false });
    expect(L.applyPreset(1, 'duel')).toEqual({ ok: true });
    expect(L.settings).toMatchObject({ teamSize: 1, fill: 'off' });
    expect(L.humansOn('red')).toBe(1);
    expect(L.humansOn('blue')).toBe(1);
    expect(L.applyPreset(1, 'turbo')).toMatchObject({ ok: false });
    L.applySettings(1, { teamSize: 2 });
    L.addHuman(P(3));
    expect(L.applyPreset(1, 'duel')).toMatchObject({ ok: false, error: expect.stringMatching(/two players/) });
    expect(L.applyPreset(1, 'hard')).toEqual({ ok: true });
    expect(L.settings).toMatchObject({ teamSize: 5, fill: 'hard' });
  });
});

describe('views', () => {
  it('summary counts players, seats and bots; quick play is named, custom shows the host', () => {
    const L = custom({ teamSize: 3, fill: 'off' });
    L.addHuman(P(1, 'Ann'));
    L.addBot(1, 'blue', 'easy');
    expect(L.summary('AB12', 'lobby', null)).toMatchObject({ id: 'AB12', kind: 'custom', name: "Ann's lobby", humans: 1, seats: 6, teamSize: 3, bots: 1, fill: 'off' });
    L.applySettings(1, { fill: 'hard' });
    expect(L.summary('AB12', 'lobby', null).bots).toBe(5);
    const view = L.view(1, 'AB12', null);
    expect(view).toMatchObject({ room: 'AB12', kind: 'custom', you: 1, host: 1, blocker: null });
  });
});

describe('map pool', () => {
  it('the host ticks a pool: known maps only, no repeats, lobby-map order, never empty', () => {
    const L = custom();
    L.addHuman(P(1));
    L.addHuman(P(2));
    L.setReady(2, true);
    expect(L.applySettings(1, { pool: ['drydock2', 'gulch2', 'nope', 'gulch2', 'testyard'] })).toEqual({ ok: true });
    expect(L.settings.pool).toEqual(['gulch2', 'drydock2']);
    expect(L.settings.map).toBe('gulch2');
    expect(L.member(2)!.ready).toBe(false); // a different pool is a different match
    expect(L.applySettings(1, { pool: [] })).toMatchObject({ ok: false });
    expect(L.applySettings(1, { pool: ['nope'] })).toMatchObject({ ok: false });
    expect(L.applySettings(2, { pool: ['drydock2'] })).toMatchObject({ ok: false });
    expect(L.applySettings(1, { map: 'foundry2' })).toEqual({ ok: true });
    expect(L.settings.pool).toEqual(['foundry2']);
    expect(L.summary('R', 'lobby', null).pool).toEqual(['foundry2']);
  });

  it('the match map is drawn from the pool; a one-map pool is that map', () => {
    const L = custom({ pool: MAPS });
    expect(L.settings.pool).toEqual(MAPS);
    const drawn = new Set([0, 0.34, 0.67, 0.999].map((r) => L.drawMap(r)));
    expect([...drawn].sort()).toEqual([...MAPS].sort());
    const one = custom({ map: 'gulch2', pool: ['gulch2'] });
    expect(one.drawMap(0.9)).toBe('gulch2');
    expect(poolLabel(['gulch2'], (id) => id.toUpperCase())).toBe('GULCH2');
    expect(poolLabel(MAPS, (id) => id)).toBe('Random · 3 maps');
  });

  it('quick play keeps the one map it was given', () => {
    const Q = new LobbyModel({ kind: 'quick', settings: { ...base, map: 'gulch2', pool: MAPS }, modes: MODES, maps: MAPS });
    expect(Q.settings).toMatchObject({ map: 'gulch2', pool: ['gulch2'] });
  });
});
