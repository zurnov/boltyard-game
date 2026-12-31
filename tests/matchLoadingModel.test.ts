// Issue #23: what the match loading screen says, as a pure model — mode, objective, map, both
// team rosters (human or bot, rank, who is still loading online), the wait line and a tip.

import { describe, expect, it } from 'vitest';
import { loadingScreen } from '../src/client/ui/battle/matchLoadingModel';
import type { PlayerSpec } from '../src/shared/types';
import { loadout, spec } from './helpers';

const human = (name: string, team: 'red' | 'blue'): PlayerSpec => spec(name, team, loadout(), { isBot: false });

describe('the match loading screen (issue #23)', () => {
  it('offline: mode, its objective, the map, and both rosters with you marked and the bots marked as bots', () => {
    const players = [human('Ada', 'red'), spec('Rivet', 'red'), spec('Bolt', 'blue'), spec('Gear', 'blue')];
    const m = loadingScreen({ mode: 'tdm', map: 'foundry2', players, humans: [1], localId: 1, progress: null, sentLoaded: false, elapsedMs: 0 });
    expect(m.mode).toBe('Team Deathmatch');
    expect(m.objective).toBe('Destroy the whole enemy team. One life, no respawn.');
    expect(m.map).toBe('Foundry');
    expect(m.teams.red.map((r) => [r.name, r.you, r.bot])).toEqual([
      ['Ada', true, false],
      ['Rivet', false, true],
    ]);
    expect(m.teams.blue.map((r) => [r.name, r.bot])).toEqual([
      ['Bolt', true],
      ['Gear', true],
    ]);
    expect(m.teams.red[0]!.rank).toBeGreaterThanOrEqual(1);
    expect(m.teams.red.every((r) => r.status === null)).toBe(true);
    expect(m.wait).toBeNull();
    expect(m.tip.length).toBeGreaterThan(10);
  });
});

describe('online, while the room waits for players to load (issue #23)', () => {
  // Four pilots (ids 1, 2, 4, 5) and two bots (3, 6); you fly robot 1.
  const players = [human('Ada', 'red'), human('Bo', 'red'), spec('Rivet', 'red'), human('Cy', 'blue'), human('Di', 'blue'), spec('Gear', 'blue')];
  const base = { mode: 'tdm', map: 'foundry2', players, humans: [1, 2, 4, 5], localId: 1, elapsedMs: 0 };
  const status = (m: ReturnType<typeof loadingScreen>) => Object.fromEntries([...m.teams.red, ...m.teams.blue].map((r) => [r.name, r.status]));

  it('before the server has said anything: no statuses and no wait line (the bar shows the loading)', () => {
    const m = loadingScreen({ ...base, progress: null, sentLoaded: false });
    expect(status(m)).toEqual({ Ada: null, Bo: null, Rivet: null, Cy: null, Di: null, Gear: null });
    expect(m.wait).toBeNull();
  });

  it('you have loaded, two are still loading: "Waiting for 2 players… (2/4 ready)" with the seconds until it starts anyway', () => {
    const m = loadingScreen({ ...base, progress: { ready: [1, 4], waiting: [2, 5], secondsLeft: 12, go: false }, sentLoaded: true });
    expect(status(m)).toEqual({ Ada: 'ready', Bo: 'loading', Rivet: null, Cy: 'ready', Di: 'loading', Gear: null });
    expect(m.wait).toBe('Waiting for 2 players… (2/4 ready) · starts in 12 s');
  });

  it('one left: "Waiting for 1 player…", and a pilot who left is shown as gone', () => {
    const m = loadingScreen({ ...base, progress: { ready: [1, 2], waiting: [4], secondsLeft: 3, go: false }, sentLoaded: true });
    expect(m.wait).toBe('Waiting for 1 player… (2/3 ready) · starts in 3 s');
    expect(status(m).Di).toBe('gone');
  });

  it('just after you said you have loaded (the room has not answered yet) you count as ready, not as one waited for', () => {
    const m = loadingScreen({ ...base, progress: { ready: [4], waiting: [1, 2, 5], secondsLeft: 9, go: false }, sentLoaded: true });
    expect(m.wait).toBe('Waiting for 2 players… (2/4 ready) · starts in 9 s');
    expect(status(m).Ada).toBe('ready');
  });

  it('while you are still loading yourself the line only counts who is ready', () => {
    const m = loadingScreen({ ...base, progress: { ready: [4], waiting: [1, 2, 5], secondsLeft: 9, go: false }, sentLoaded: false });
    expect(m.wait).toBe('1/4 ready · starts in 9 s');
  });

  it('the countdown started without you: a bot flies your robot until you arrive', () => {
    const m = loadingScreen({ ...base, progress: { ready: [2, 4, 5], waiting: [1], secondsLeft: 0, go: true }, sentLoaded: false });
    expect(status(m)).toMatchObject({ Ada: 'late', Bo: 'ready' });
    expect(m.wait).toBe('The battle has started — a bot flies your robot until you arrive');
  });

  it('everyone is in: "Starting…"', () => {
    const m = loadingScreen({ ...base, progress: { ready: [1, 2, 4, 5], waiting: [], secondsLeft: 11, go: true }, sentLoaded: true });
    expect(m.wait).toBe('Everyone is in — starting');
  });

  it('time is up with others still loading: it starts without them', () => {
    const m = loadingScreen({ ...base, progress: { ready: [1, 4], waiting: [2, 5], secondsLeft: 0, go: true }, sentLoaded: true });
    expect(m.wait).toBe('Starting — 2 players join when they have loaded');
    expect(status(m)).toMatchObject({ Bo: 'late', Di: 'late' });
  });
});

describe('loading tips (issue #23)', () => {
  it('change every few seconds and include tips for the mode being loaded', () => {
    const seen = new Set<string>();
    for (let t = 0; t < 120_000; t += 1000) seen.add(loadingScreen({ mode: 'bombs', map: 'foundry2', players: [human('Ada', 'red')], humans: [1], localId: 1, progress: null, sentLoaded: false, elapsedMs: t }).tip);
    expect(seen.size).toBeGreaterThan(3);
    expect([...seen].some((t) => /bomb/i.test(t))).toBe(true);
    expect([...seen].some((t) => /batter/i.test(t))).toBe(false);
    // steady for a while: not a new tip every frame
    const at = (ms: number) => loadingScreen({ mode: 'bombs', map: 'foundry2', players: [human('Ada', 'red')], humans: [1], localId: 1, progress: null, sentLoaded: false, elapsedMs: ms }).tip;
    expect(at(100)).toBe(at(3000));
  });
});
