// Issue #88: the side-swap planner. Each seed is played twice, the second time with the two
// rosters exchanged between red and blue (scripts/side-pairs.ts).
import { describe, expect, it } from 'vitest';
import { planMatches, swapSides } from '../scripts/side-pairs';
import type { PlayerSpec } from '../src/shared/types';

const spec = (name: string, team: 'red' | 'blue'): PlayerSpec =>
  ({ name, team, isBot: true, difficulty: 'normal', loadout: { name: `${name}-build` } }) as unknown as PlayerSpec;

describe('swapSides', () => {
  it('moves every robot to the other team and keeps the order, builds and skills', () => {
    const roster = [spec('a', 'red'), spec('b', 'red'), spec('c', 'blue'), spec('d', 'blue')];
    const swapped = swapSides(roster);
    expect(swapped.map((p) => [p.name, p.team])).toEqual([
      ['a', 'blue'],
      ['b', 'blue'],
      ['c', 'red'],
      ['d', 'red'],
    ]);
    expect(swapped[0]!.loadout).toEqual({ name: 'a-build' });
  });

  it('leaves the roster it was given alone', () => {
    const roster = [spec('a', 'red'), spec('c', 'blue')];
    swapSides(roster);
    expect(roster.map((p) => p.team)).toEqual(['red', 'blue']);
  });
});

describe('planMatches', () => {
  it('without swap plays each seed once per mode and map', () => {
    expect(planMatches({ modes: ['tdm'], maps: ['m1', 'm2'], seeds: [1, 2], swap: false })).toEqual([
      { mode: 'tdm', map: 'm1', seed: 1, swapped: false },
      { mode: 'tdm', map: 'm1', seed: 2, swapped: false },
      { mode: 'tdm', map: 'm2', seed: 1, swapped: false },
      { mode: 'tdm', map: 'm2', seed: 2, swapped: false },
    ]);
  });

  it('with swap plays each seed as a pair: as built, then with the sides exchanged', () => {
    expect(planMatches({ modes: ['tdm', 'hold'], maps: ['m1'], seeds: [7], swap: true })).toEqual([
      { mode: 'tdm', map: 'm1', seed: 7, swapped: false },
      { mode: 'tdm', map: 'm1', seed: 7, swapped: true },
      { mode: 'hold', map: 'm1', seed: 7, swapped: false },
      { mode: 'hold', map: 'm1', seed: 7, swapped: true },
    ]);
  });
});
