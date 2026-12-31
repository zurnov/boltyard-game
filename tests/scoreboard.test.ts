// Issue #24: the scoreboard model (src/client/ui/hud/scoreboard.ts) — which columns each mode
// shows, what each team's header says, the row order, who is a pilot or a bot, ping and the
// player's own row. Literal states per mode; no World, no DOM.

import { describe, expect, it } from 'vitest';
import { boardModel, pingQuality, type BoardRobotIn, type BoardState } from '../src/client/ui/hud/scoreboard';

let nextId = 1;
function robot(o: Partial<BoardRobotIn> & Pick<BoardRobotIn, 'name' | 'team'>): BoardRobotIn {
  return { id: nextId++, alive: true, isBot: true, kills: 0, assists: 0, damageDealt: 0, objectiveActions: 0, rank: 3, ...o };
}

function state(o: Partial<BoardState> & Pick<BoardState, 'robots'>): BoardState {
  return {
    mode: { id: 'tdm', score: { red: 0, blue: 0 }, objectiveScore: { red: 0, blue: 0 }, objectiveGoal: 0, objectives: [] },
    modeName: 'Team Deathmatch',
    mapName: 'Foundry',
    localId: -1,
    online: false,
    ...o,
  };
}

const names = (rows: { name: string }[]): string[] => rows.map((r) => r.name);

describe('scoreboard model: Team Deathmatch offline', () => {
  const me = robot({ name: 'Me', team: 'red', isBot: false, kills: 1, damageDealt: 300.4 });
  const s = state({
    localId: me.id,
    mode: { id: 'tdm', score: { red: 3, blue: 1 }, objectiveScore: { red: 0, blue: 0 }, objectiveGoal: 0, objectives: [] },
    robots: [
      me,
      robot({ name: 'Ace', team: 'red', kills: 2, damageDealt: 100 }),
      robot({ name: 'Bolt', team: 'red', kills: 1, damageDealt: 500, alive: false }),
      robot({ name: 'Cog', team: 'blue', kills: 1, assists: 2, damageDealt: 50 }),
      robot({ name: 'Dent', team: 'blue', kills: 1, assists: 1, damageDealt: 50 }),
    ],
  });
  const m = boardModel(s);

  it('shows rank, kills, assists and damage — no objective, no ping', () => {
    expect(m.columns.map((c) => c.label)).toEqual(['Rk', 'K', 'A', 'Dmg']);
  });

  it('heads each team with its kills (the score of this mode)', () => {
    expect(m.teams.map((t) => [t.team, t.headline, t.detail])).toEqual([
      ['red', '3 kills', null],
      ['blue', '1 kill', null],
    ]);
  });

  it('orders a team by kills, then damage, then assists; the dead keep their place', () => {
    expect(names(m.teams[0]!.rows)).toEqual(['Ace', 'Bolt', 'Me']);
    expect(names(m.teams[1]!.rows)).toEqual(['Cog', 'Dent']);
    expect(m.teams[0]!.rows[1]).toMatchObject({ alive: false });
  });

  it('marks the player\'s own row, and rounds damage', () => {
    const mine = m.teams[0]!.rows.find((r) => r.you)!;
    expect(mine).toMatchObject({ name: 'Me', values: { rank: 3, kills: 1, assists: 0, damage: 300 } });
    expect(m.teams.flatMap((t) => t.rows).filter((r) => r.you)).toHaveLength(1);
  });

  it('offline nobody is marked a bot (everyone but you is one) and nobody has a ping', () => {
    expect(m.teams.flatMap((t) => t.rows).every((r) => !r.bot && r.ping === null)).toBe(true);
  });

  it('titles the board with mode and map, and no room offline', () => {
    expect(m.title).toBe('Team Deathmatch · Foundry');
    expect(m.room).toBeNull();
  });
});

describe('scoreboard model: online', () => {
  const me = robot({ name: 'Me', team: 'blue', isBot: false });
  const pal = robot({ name: 'Pal', team: 'blue', isBot: false, kills: 2 });
  const late = robot({ name: 'Late', team: 'red', isBot: false });
  const bot = robot({ name: 'Rust', team: 'red', kills: 1 });
  // The server lists every connected pilot: Late has not reported a round trip yet (null).
  const base = { localId: me.id, online: true, robots: [me, pal, late, bot], pings: new Map<number, number | null>([[me.id, 35], [pal.id, 190], [late.id, null]]), verified: new Set([pal.id]) };

  it('adds a ping column last', () => {
    expect(boardModel(state(base)).columns.map((c) => c.key)).toEqual(['rank', 'kills', 'assists', 'damage', 'ping']);
  });

  it("gives each pilot their ping (none yet: null) and marks bots, who have none", () => {
    const rows = boardModel(state(base)).teams.flatMap((t) => t.rows);
    const by = (n: string) => rows.find((r) => r.name === n)!;
    expect([by('Me'), by('Pal'), by('Late'), by('Rust')].map((r) => [r.name, r.bot, r.ping])).toEqual([
      ['Me', false, 35],
      ['Pal', false, 190],
      ['Late', false, null],
      ['Rust', true, null],
    ]);
    expect(by('Pal').verified).toBe(true);
    expect(by('Me').verified).toBe(false);
  });

  it("a pilot missing from the server's list has left: a bot flies the robot, so it is marked BOT; before the first list nobody is", () => {
    const left = boardModel(state({ ...base, pings: new Map<number, number | null>([[me.id, 35], [pal.id, 190]]) })).teams.flatMap((t) => t.rows);
    expect(left.find((r) => r.name === 'Late')).toMatchObject({ bot: true, ping: null });
    expect(left.find((r) => r.name === 'Pal')).toMatchObject({ bot: false, ping: 190 });
    const early = boardModel(state({ ...base, pings: undefined })).teams.flatMap((t) => t.rows);
expect(early.map((r) => [r.name, r.bot, r.ping])).toEqual([      ['Rust', true, null],      ['Late', false, null],      ['Pal', false, null],      ['Me', false, null],    ]);
  });

  it('marks pilots who played with a controller (#68); never a bot, and nobody offline', () => {
    const rows = boardModel(state({ ...base, pads: new Set([pal.id, bot.id]) })).teams.flatMap((t) => t.rows);
    const by = (n: string) => rows.find((r) => r.name === n)!;
    expect([by('Pal').pad, by('Me').pad, by('Rust').pad]).toEqual([true, false, false]);
    const offline = boardModel(state({ ...base, online: false, pads: new Set([pal.id]) })).teams.flatMap((t) => t.rows);
    expect(offline.every((r) => !r.pad)).toBe(true);
  });

  it("shows a custom room's code; a quick-play code is not something to share", () => {
    expect(boardModel(state({ ...base, room: { code: 'K7QX', kind: 'custom' } })).room).toBe('K7QX');
    expect(boardModel(state({ ...base, room: { code: 'Q2AB', kind: 'quick' } })).room).toBeNull();
  });
});

describe('scoreboard model: objective modes', () => {
  const crew = (): BoardRobotIn[] => [
    robot({ name: 'Killer', team: 'red', kills: 3, damageDealt: 900 }),
    robot({ name: 'Runner', team: 'red', kills: 0, objectiveActions: 2, damageDealt: 100 }),
    robot({ name: 'Helper', team: 'red', kills: 1, objectiveActions: 1, damageDealt: 50 }),
    robot({ name: 'Foe', team: 'blue', kills: 1 }),
  ];

  it('Battery Run: deliveries out of the goal head each team, kills second; an Obj column; objective work sorts first', () => {
    const m = boardModel(
      state({
        modeName: 'Battery Run',
        robots: crew(),
        mode: { id: 'batteries', score: { red: 4, blue: 1 }, objectiveScore: { red: 1, blue: 0 }, objectiveGoal: 2, objectives: [] },
      }),
    );
    expect(m.columns.map((c) => c.label)).toEqual(['Rk', 'K', 'A', 'Dmg', 'Obj']);
    expect(m.columns.find((c) => c.key === 'objective')!.title).toMatch(/deliver/i);
    expect(m.teams.map((t) => [t.headline, t.detail])).toEqual([
      ['1/2 delivered', '4 kills'],
      ['0/2 delivered', '1 kill'],
    ]);
    expect(names(m.teams[0]!.rows)).toEqual(['Runner', 'Helper', 'Killer']);
    expect(m.teams[0]!.rows[0]!.values.objective).toBe(2);
  });

  it("King of the Yard: points out of the goal head each team; no per-pilot objective column (time on the point is not counted)", () => {
    const m = boardModel(
      state({
        modeName: 'King of the Yard',
        robots: crew(),
        mode: { id: 'hold', score: { red: 4, blue: 1 }, objectiveScore: { red: 34, blue: 12 }, objectiveGoal: 60, objectives: [] },
      }),
    );
    expect(m.columns.map((c) => c.key)).toEqual(['rank', 'kills', 'assists', 'damage']);
    expect(m.teams.map((t) => [t.headline, t.detail])).toEqual([
      ['34/60 points', '4 kills'],
      ['12/60 points', '1 kill'],
    ]);
    expect(names(m.teams[0]!.rows)).toEqual(['Killer', 'Helper', 'Runner']);
  });

  describe('Bomb Squad: the header says where the team\'s own bomb is (a detonation wins at once, so a count would always read 0)', () => {
    const bombs = (red: { state: string; timer: number | null }, blue: { state: string; timer: number | null }) =>
      boardModel(
        state({
          modeName: 'Bomb Squad',
          robots: crew(),
          mode: {
            id: 'bombs',
            score: { red: 2, blue: 0 },
            objectiveScore: { red: 0, blue: 0 },
            objectiveGoal: 1,
            objectives: [
              { kind: 'bomb', team: 'red', ...red },
              { kind: 'bombTarget', team: 'red', state: blue.state === 'planted' ? 'armed' : 'idle', timer: null },
              { kind: 'bomb', team: 'blue', ...blue },
              { kind: 'bombTarget', team: 'blue', state: 'idle', timer: null },
            ],
          },
        }),
      );

    it('home, carried and dropped, with kills second, an Obj column and objective-first order', () => {
      const m = bombs({ state: 'carried', timer: null }, { state: 'dropped', timer: 21.2 });
      expect(m.teams.map((t) => [t.headline, t.detail, t.alert])).toEqual([
        ['Bomb carried', '2 kills', false],
        ['Bomb dropped', '0 kills', false],
      ]);
      expect(m.columns.find((c) => c.key === 'objective')!.title).toMatch(/plant/i);
      expect(names(m.teams[0]!.rows)).toEqual(['Runner', 'Helper', 'Killer']);
      expect(bombs({ state: 'home', timer: null }, { state: 'home', timer: null }).teams[0]!.headline).toBe('Bomb at home');
    });

    it('a planted bomb shows its fuse (m:ss, rounded up); the team whose target it sits on is alerted', () => {
      const m = bombs({ state: 'home', timer: null }, { state: 'planted', timer: 22.3 });
      expect(m.teams.map((t) => [t.headline, t.alert])).toEqual([
        ['Bomb at home', true],
        ['Bomb planted 0:23', false],
      ]);
    });

    it('detonated', () => {
      expect(bombs({ state: 'detonated', timer: 0 }, { state: 'home', timer: null }).teams[0]!.headline).toBe('Bomb detonated');
    });
  });

  it('modes without an objective (the Test Yard) read like Team Deathmatch', () => {
    const m = boardModel(state({ robots: crew(), mode: { id: 'range', score: { red: 0, blue: 0 }, objectiveScore: { red: 0, blue: 0 }, objectiveGoal: 0, objectives: [] } }));
    expect(m.columns.map((c) => c.key)).toEqual(['rank', 'kills', 'assists', 'damage']);
    expect(m.teams[0]!.headline).toBe('0 kills');
  });
});

describe('ping quality', () => {
  it('is good under 80 ms, fair to 150 ms, poor above', () => {
    expect([0, 79, 80, 150, 151, 9999].map(pingQuality)).toEqual(['good', 'good', 'fair', 'fair', 'poor', 'poor']);
  });
});
