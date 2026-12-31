// Issue #159: the scoreboard is patched in place, not rebuilt. planBoard (src/client/ui/hud/boardView.ts)
// decides, from the board as drawn and the board as it should be, what changes: a team header, a
// row's cells, a row's place, the Mute button. Only a new skeleton (title, columns, Mute / Report
// column) rebuilds the board. Literal states; no World, no DOM.

import { describe, expect, it } from 'vitest';
import { boardView, planBoard, type BoardPilots } from '../src/client/ui/hud/boardView';
import { boardModel, type BoardModeIn, type BoardRobotIn, type BoardState } from '../src/client/ui/hud/scoreboard';

const robot = (id: number, name: string, team: 'red' | 'blue', o: Partial<BoardRobotIn> = {}): BoardRobotIn => ({ id, name, team, alive: true, isBot: false, kills: 0, assists: 0, damageDealt: 0, objectiveActions: 0, rank: 3, ...o });

const ROBOTS = [robot(1, 'Alpha', 'red'), robot(2, 'Bravo', 'red'), robot(3, 'Cog', 'blue', { isBot: true }), robot(4, 'Dent', 'blue', { isBot: true })];
const PINGS = new Map<number, number | null>([
  [1, 40],
  [2, 60],
]);

const mode = (id: string, o: Partial<BoardModeIn> = {}): BoardModeIn => ({ id, score: { red: 0, blue: 0 }, objectiveScore: { red: 0, blue: 0 }, objectiveGoal: 0, objectives: [], ...o });

function state(o: Partial<BoardState> = {}): BoardState {
  return { robots: ROBOTS, mode: mode('tdm'), modeName: 'Mode', mapName: 'Foundry', localId: 1, online: true, pings: PINGS, ...o };
}

/** Alpha's Esc board: Mute / Report on Bravo, the other human pilot. */
const pilots = (muted: string[] = []): BoardPilots => ({ ids: new Set([2]), muted: (n) => muted.includes(n) });
/** null: a board without Mute / Report (Tab's). */
const view = (s: BoardState, p: BoardPilots | null = pilots()) => boardView(boardModel(s), p ?? undefined);

describe('planBoard: King of the Yard header (issue #159)', () => {
  it('a point gained patches that team header only: no rebuild, no row touched', () => {
    const a = view(state({ mode: mode('hold', { objectiveScore: { red: 9, blue: 0 }, objectiveGoal: 60 }) }));
    const b = view(state({ mode: mode('hold', { objectiveScore: { red: 10, blue: 0 }, objectiveGoal: 60 }) }));
    const p = planBoard(a, b);
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]!.head).toContain('10/60 points');
    expect(p.teams[1]!.head).toBeUndefined();
    for (const t of p.teams) expect(t).toMatchObject({ remove: [], add: [], order: null, rows: [] });
  });
});

describe('planBoard: every mode\'s header moves without a rebuild', () => {
  const bomb = (team: 'red' | 'blue', st: string, timer: number | null = null) => ({ kind: 'bomb', team, state: st, timer });
  const cases: [string, BoardModeIn, BoardModeIn, string][] = [
    ['tdm', mode('tdm', { score: { red: 2, blue: 0 } }), mode('tdm', { score: { red: 3, blue: 0 } }), '3 kills'],
    ['batteries', mode('batteries', { objectiveGoal: 2 }), mode('batteries', { objectiveScore: { red: 1, blue: 0 }, objectiveGoal: 2 }), '1/2 delivered'],
    ['bombs', mode('bombs', { objectives: [bomb('red', 'planted', 23), bomb('blue', 'home')] }), mode('bombs', { objectives: [bomb('red', 'planted', 22), bomb('blue', 'home')] }), 'Bomb planted 0:22'],
    ['hold', mode('hold', { objectiveScore: { red: 59, blue: 0 }, objectiveGoal: 60 }), mode('hold', { objectiveScore: { red: 60, blue: 0 }, objectiveGoal: 60 }), '60/60 points'],
  ];
  it.each(cases)('%s', (_id, from, to, want) => {
    const p = planBoard(view(state({ mode: from })), view(state({ mode: to })));
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]!.head).toContain(want);
    for (const t of p.teams) expect(t).toMatchObject({ remove: [], add: [], order: null, rows: [] });
  });

  it("the enemy's bomb planted on a team's target alerts that team's block (its class only)", () => {
    const p = planBoard(view(state({ mode: mode('bombs', { objectives: [bomb('red', 'home'), bomb('blue', 'carried')] }) })), view(state({ mode: mode('bombs', { objectives: [bomb('red', 'home'), bomb('blue', 'planted', 30)] }) })));
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]!.cls).toBe('red alert');
    expect(p.teams[1]!.head).toContain('Bomb planted 0:30');
  });
});

describe('planBoard: rows patched in place', () => {
  it("a ping change redraws that pilot's ping cell only", () => {
    const a = view(state());
    const b = view(state({ pings: new Map<number, number | null>([[1, 40], [2, 170]]) }));
    const p = planBoard(a, b);
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]!.rows).toEqual([{ id: 2, cells: [{ at: 5, cell: { cls: 'board-ping q-poor', title: '', html: '170' } }] }]);
    expect(p.teams[0]).toMatchObject({ remove: [], add: [], order: null });
    expect(p.teams[1]!.rows).toEqual([]);
  });

  it('a kill that lifts a row above another moves it (kept, not redrawn) and redraws its kills cell', () => {
    const a = view(state());
    const b = view(state({ robots: [ROBOTS[0]!, { ...ROBOTS[1]!, kills: 1 }, ROBOTS[2]!, ROBOTS[3]!], mode: mode('tdm', { score: { red: 1, blue: 0 } }) }));
    const p = planBoard(a, b);
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]).toMatchObject({ remove: [], add: [], order: [2, 1], rows: [{ id: 2, cells: [{ at: 2, cell: { html: '1' } }] }] });
    expect(p.teams[0]!.head).toContain('1 kill');
    expect(p.teams[1]).toMatchObject({ order: null, rows: [] });
  });

  it('a robot that leaves the board is removed; one that comes is added; the order then says where', () => {
    const a = view(state());
    const b = view(state({ robots: [ROBOTS[0]!, ROBOTS[2]!, ROBOTS[3]!, robot(5, 'Echo', 'red')] }));
    const p = planBoard(a, b);
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]).toMatchObject({ remove: [2], order: [1, 5], rows: [] });
    expect(p.teams[0]!.add.map((r) => r.id)).toEqual([5]);
  });
});

describe('planBoard: Mute / Report (#38)', () => {
  it('muting a pilot flips that row\'s Mute button in place and redraws nothing else', () => {
    const p = planBoard(view(state()), view(state(), pilots(['Bravo'])));
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]!.rows).toEqual([{ id: 2, cells: [], mute: { pilot: 'Bravo', muted: true } }]);
    expect(p.teams[1]!.rows).toEqual([]);
  });

  it('a pilot who leaves (a bot takes the robot) loses the buttons: that one cell is redrawn, the row stays', () => {
    const left = { ids: new Set<number>(), muted: () => false };
    const p = planBoard(view(state()), view(state({ pings: new Map<number, number | null>([[1, 40]]) }), left));
    if (p.rebuild) throw new Error('rebuilt');
    expect(p.teams[0]).toMatchObject({ remove: [], add: [], order: null });
    expect(p.teams[0]!.rows).toEqual([{ id: 2, cls: 'bot', cells: [{ at: 5, cell: { cls: 'board-ping bot', title: 'A bot: no connection', html: 'BOT' } }], acts: null }]);
  });
});

describe('planBoard: what rebuilds', () => {
  it('nothing drawn yet, a new title, new columns, or the Mute / Report column coming or going', () => {
    const a = view(state());
    expect(planBoard(null, a)).toEqual({ rebuild: true });
    expect(planBoard(a, view(state({ mapName: 'Highmark' })))).toEqual({ rebuild: true });
    expect(planBoard(a, view(state({ mode: mode('batteries', { objectiveGoal: 2 }) })))).toEqual({ rebuild: true }); // an Obj column
    expect(planBoard(a, view(state(), null))).toEqual({ rebuild: true });
  });

  it('the same board twice: an empty patch', () => {
    expect(planBoard(view(state()), view(state()))).toEqual({ rebuild: false, teams: [0, 1].map(() => ({ remove: [], add: [], order: null, rows: [] })) });
  });
});
