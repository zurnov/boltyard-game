// Issue #88: the side summaries of side-swapped bot matches (red's share of games and of pairs,
// the paired tests, adjustment, first contact, objective timings) and the tables
// `npm run eval:maps` writes (scripts/side-stats.ts).
import { describe, expect, it } from 'vitest';
import { objectivesTable, type SideRecord, type SideSummary, sidesTable, summarizeSides } from '../scripts/side-stats';
import { benjaminiHochberg, holm } from '../scripts/stats';
import type { Team } from '../src/shared/types';

const rec = (mode: string, seed: number, swapped: boolean, winner: Team | 'draw', extra: Partial<SideRecord> = {}): SideRecord => ({
  mode,
  map: 'm',
  seed,
  swapped,
  winner,
  contact: null,
  objectives: [],
  ...extra,
});

describe('summarizeSides', () => {
  // Four tdm pairs: red sweeps seed 1; the same roster wins both sides of seed 2 (red as built,
  // blue swapped); blue sweeps seed 3; seed 4 has a draw. One hold match without its pair.
  const records = [
    rec('tdm', 1, false, 'red'),
    rec('tdm', 1, true, 'red'),
    rec('tdm', 2, false, 'red'),
    rec('tdm', 2, true, 'blue'),
    rec('tdm', 3, false, 'blue'),
    rec('tdm', 3, true, 'blue'),
    rec('tdm', 4, false, 'red'),
    rec('tdm', 4, true, 'draw'),
    rec('hold', 1, false, 'blue'),
  ];

  it('counts per-side wins and draws per mode with the Wilson interval of red share of decisive games', () => {
    const tdm = summarizeSides(records).find((s) => s.mode === 'tdm')!;
    expect(tdm).toMatchObject({ map: 'm', games: 8, red: 4, blue: 3, draws: 1 });
    expect(tdm.redShare).toBeCloseTo(4 / 7, 6);
    expect(tdm.ci[0]).toBeCloseTo(0.2504, 3);
    expect(tdm.ci[1]).toBeCloseTo(0.8418, 3);
  });

  it('sorts complete pairs by which side they went to (a draw scores a half) and sign-tests them', () => {
    // Red's points per pair: seed 1 2, seed 2 1, seed 3 0, seed 4 1.5 (a win and a draw).
    const tdm = summarizeSides(records).find((s) => s.mode === 'tdm')!;
    expect(tdm).toMatchObject({ pairs: 4, redPairs: 2, bluePairs: 1, evenPairs: 1, signP: 1 });
    const hold = summarizeSides(records).find((s) => s.mode === 'hold')!;
    expect(hold).toMatchObject({ games: 1, blue: 1, pairs: 0, redShare: 0, pairShare: null, pairCi: [0, 1], pairP: 1 });
  });

  it("estimates red's share from the pairs with a t interval and p on the pair scores", () => {
    // Pair scores 1, 0.5, 0, 0.75: mean 0.5625, sd 0.4270; t = 0.293 on 3 df, p = 0.789.
    const tdm = summarizeSides(records).find((s) => s.mode === 'tdm')!;
    expect(tdm.pairShare).toBeCloseTo(0.5625, 6);
    expect(tdm.pairCi).toEqual([0, 1]);
    expect(tdm.pairP).toBeCloseTo(0.789, 3);
    // Scores 1, 1, 0.5, 1: mean 0.875, sd 0.25, half-width 3.182 x 0.125 = 0.398.
    const won = summarizeSides([1, 2, 3, 4].flatMap((s) => [rec('tdm', s, false, 'red'), rec('tdm', s, true, s === 3 ? 'blue' : 'red')]))[0]!;
    expect(won.pairShare).toBeCloseTo(0.875, 6);
    expect(won.pairCi[0]).toBeCloseTo(0.4772, 3);
    expect(won.pairCi[1]).toBe(1);
  });

  it('adds a row per map pooling its modes, after the mode rows', () => {
    const rows = summarizeSides(records);
    expect(rows.map((r) => r.mode)).toEqual(['tdm', 'hold', 'all']);
    expect(rows[2]).toMatchObject({ map: 'm', games: 9, red: 4, blue: 4, draws: 1, pairs: 4, redPairs: 2, bluePairs: 1 });
  });

  it('pools by seed: the pairs a seed plays in each mode share its rosters, so they count as one cluster', () => {
    // Pair scores tdm 1, hold 1 (seed 1); tdm 0, hold 0.5 (seed 2): seed means 1 and 0.25,
    // mean 0.625, t = 0.333 on 1 df, p = 0.795 (four independent pairs would give p = 0.64).
    const pooled = summarizeSides([
      ...['tdm', 'hold'].flatMap((m) => [rec(m, 1, false, 'red'), rec(m, 1, true, 'red')]),
      rec('tdm', 2, false, 'blue'),
      rec('tdm', 2, true, 'blue'),
      rec('hold', 2, false, 'red'),
      rec('hold', 2, true, 'blue'),
    ]).find((r) => r.mode === 'all')!;
    expect(pooled.pairs).toBe(4);
    expect(pooled.pairShare).toBeCloseTo(0.625, 6);
    expect(pooled.pairP).toBeCloseTo(0.795, 3);
  });

  it('adjusts the pair p-values: Benjamini–Hochberg across every map-mode row, Holm across the pooled rows', () => {
    const two = [...records, ...records.map((r) => ({ ...r, map: 'n', winner: r.swapped ? r.winner : ('blue' as const) }))];
    const rows = summarizeSides(two);
    const modeRows = rows.filter((r) => r.mode !== 'all');
    const allRows = rows.filter((r) => r.mode === 'all');
    expect(modeRows.map((r) => r.adjP)).toEqual(benjaminiHochberg(modeRows.map((r) => r.pairP)));
    expect(allRows.map((r) => r.adjP)).toEqual(holm(allRows.map((r) => r.pairP)));
  });

  it('says where and when the first fight happens and who hits first', () => {
    const rows = summarizeSides([
      rec('tdm', 1, false, 'red', { contact: { time: 8, along: 0.4, zone: 'crane cab', team: 'red' } }),
      rec('tdm', 1, true, 'red', { contact: { time: 10, along: 0.6, zone: 'crane cab', team: 'blue' } }),
      rec('tdm', 2, false, 'red', { contact: { time: 12, along: 0.3, zone: 'hatch well', team: 'red' } }),
      rec('tdm', 2, true, 'red'),
    ]);
    expect(rows[0]!.contact).toEqual({ n: 3, time: 10, along: 0.4, redFirst: 2 / 3, zone: 'crane cab', zoneShare: 2 / 3 });
  });

  it('gives the median time of each objective action per side', () => {
    const planted = (red: number[], blue: number[]) => [...red.map((time) => ({ text: 'Bomb planted', team: 'red' as Team, time })), ...blue.map((time) => ({ text: 'Bomb planted', team: 'blue' as Team, time }))];
    const rows = summarizeSides([
      rec('bombs', 1, false, 'red', { objectives: planted([60], [90]) }),
      rec('bombs', 1, true, 'red', { objectives: planted([100], [110]) }),
      rec('bombs', 2, false, 'red', { objectives: planted([80], []) }),
    ]);
    expect(rows[0]!.objectives).toEqual([{ text: 'Bomb planted', red: 80, redN: 3, blue: 100, blueN: 2 }]);
  });
});

describe('sidesTable', () => {
  const row = (o: Partial<SideSummary>): SideSummary => ({
    map: 'drydock2',
    mode: 'tdm',
    games: 64,
    red: 20,
    blue: 40,
    draws: 4,
    redShare: 1 / 3,
    ci: [0.2299, 0.4548],
    pairs: 32,
    pairShare: 0.34,
    pairCi: [0.22, 0.46],
    pairP: 0.012,
    adjP: 0.048,
    redPairs: 4,
    bluePairs: 14,
    evenPairs: 12,
    signP: 0.0309,
    contact: { n: 64, time: 9.44, along: 0.42, redFirst: 0.4, zone: 'crane cab', zoneShare: 0.3 },
    objectives: [{ text: 'Bomb planted', red: 81.2, redN: 12, blue: null, blueN: 0 }],
    ...o,
  });
  const even: Partial<SideSummary> = { red: 30, blue: 30, redShare: 0.5, ci: [0.38, 0.62], pairShare: 0.5, pairCi: [0.4, 0.6], pairP: 1, adjP: 1 };

  it('writes a markdown row per map and mode with both intervals, the pair tests and the first fight', () => {
    const lines = sidesTable([row({}), row({ mode: 'all', ...even, contact: null })]).split('\n');
    expect(lines[0]).toMatch(/^\| Map \| Mode \| Games \|/);
    expect(lines[1]).toMatch(/^\|( ?-+:? ?\|)+$/);
    expect(lines[2]).toBe('| drydock2 | tdm | 64 | 20 | 40 | 4 | 33% (23–45%) | 34% (22–46%) | 4 / 14 / 12 | 0.012 | 0.048 | 0.031 | 9.4 s · 0.42 · crane cab 30% | 40% | **leans blue** |');
    expect(lines[3]).toBe('| drydock2 | all | 64 | 30 | 30 | 4 | 50% (38–62%) | 50% (40–60%) | 4 / 14 / 12 | 1.000 | 1.000 | 0.031 | – | – |  |');
  });

  it('calls a lean when the adjusted p passes (q < 0.10 for a mode, Holm p < 0.05 pooled), else notes an interval that leaves out 50%', () => {
    const lines = sidesTable([
      row({ pairShare: 0.7, pairCi: [0.56, 0.84], adjP: 0.01, redShare: 0.7, ci: [0.55, 0.81] }),
      row({ mode: 'all', adjP: 0.07 }),
      row({ adjP: 0.2, ci: [0.4, 0.6] }),
      row({ ...even, adjP: 0.3, ci: [0.52, 0.7] }),
    ]).split('\n');
    expect(lines[2]!.endsWith('| **leans red** |')).toBe(true);
    expect(lines[3]!.endsWith('| leans blue (unadjusted) |')).toBe(true);
    expect(lines[4]!.endsWith('| leans blue (unadjusted) |')).toBe(true);
    expect(lines[5]!.endsWith('| leans red (unadjusted) |')).toBe(true);
  });

  it('shows a dash for a share with no decisive game or no pair', () => {
    const line = sidesTable([row({ red: 0, blue: 0, redShare: null, ci: [0, 1], pairs: 0, pairShare: null, pairCi: [0, 1], pairP: 1, adjP: 1 })]).split('\n')[2]!;
    expect(line).toContain('| 4 | – | – |');
  });

  it('writes the objective timings per map, mode and action, without the pooled rows', () => {
    const lines = objectivesTable([row({}), row({ mode: 'all' })]).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('| Map | Mode | Action | Red: median s (matches) | Blue: median s (matches) |');
    expect(lines[2]).toBe('| drydock2 | tdm | Bomb planted | 81 (12) | – (0) |');
  });
});
