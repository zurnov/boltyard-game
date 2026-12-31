// Side balance from bot matches (issue #88): per map and mode, red's share of the games with a
// 95% Wilson interval and of the side-swapped pairs with a 95% t interval (seeds as clusters),
// the paired tests and their adjustment for the number of rows, first contact, objective
// timings, and the markdown tables `npm run eval:maps` writes. Pure: the matches come in as
// records; the maths is in ./stats.

import type { Team } from '../src/shared/types';
import { benjaminiHochberg, holm, signTestP, tCdf, tQuantile, wilson } from './stats';

/** What one bot match tells about the sides (scripts/bot-match.ts makes it). */
export interface SideRecord {
  mode: string;
  map: string;
  seed: number;
  /** Second match of a pair: the seed's rosters with red and blue exchanged (scripts/side-pairs.ts). */
  swapped: boolean;
  winner: Team | 'draw';
  /**
   * The first robot-on-robot damage: seconds after the start whistle; where, as a share of the
   * way from red's base (0) to blue's (1) along the line between them; the nearest contested
   * point the map declares (MapDef.fairness) or 'elsewhere'; and the side that hit first.
   */
  contact: { time: number; along: number; zone: string; team: Team } | null;
  /** The first time (seconds after the whistle) each team did each objective action ('Bomb planted', …). */
  objectives: { text: string; team: Team; time: number }[];
}

/** One map and mode ('all' = the map's modes pooled). */
export interface SideSummary {
  map: string;
  mode: string;
  games: number;
  red: number;
  blue: number;
  draws: number;
  /** Red's share of the decisive games (draws left out); null with none. */
  redShare: number | null;
  /** 95% Wilson interval of redShare. */
  ci: [number, number];
  /** Complete pairs (both matches of a seed played). */
  pairs: number;
  /**
   * Red's share from the pairs: the mean pair score (red's points over the pair's two matches,
   * a draw ½, divided by 2; in a pooled row first averaged per seed, since a seed deals the same
   * rosters in every mode), its 95% t interval over the seeds and the p of "½". Null with no pairs.
   */
  pairShare: number | null;
  pairCi: [number, number];
  pairP: number;
  /**
   * pairP adjusted for the number of rows (summarizeSides): a Benjamini–Hochberg q-value across
   * every map-mode row, Holm across the pooled 'all' rows (one per map).
   */
  adjP: number;
  /**
   * Pairs that went red's way (red won from both ends, or won one and drew one), blue's way, and
   * neither (the same roster won from both ends, or two draws): only the first two say anything
   * about the map.
   */
  redPairs: number;
  bluePairs: number;
  evenPairs: number;
  /** signTestP(redPairs, bluePairs): the exact sign test (exact McNemar), a check on pairP. */
  signP: number;
  /**
   * The first fights of the matches that had one: medians of time and of `along` (0 = red's
   * base, 1 = blue's), red's share of first hits, the most common zone and its share. Null with none.
   */
  contact: { n: number; time: number; along: number; redFirst: number; zone: string; zoneShare: number } | null;
  /** Per objective action, the median time each side first did it, over the matches where it did. */
  objectives: { text: string; red: number | null; redN: number; blue: number | null; blueN: number }[];
}

/**
 * Per map, a row per mode (in the order the records first name them) and then an 'all' row that
 * pools the map's modes. Maps come in the order the records first name them.
 */
export function summarizeSides(records: readonly SideRecord[]): SideSummary[] {
  const rows: SideSummary[] = [];
  for (const map of unique(records.map((r) => r.map))) {
    const ofMap = records.filter((r) => r.map === map);
    for (const mode of unique(ofMap.map((r) => r.mode))) rows.push(summarize(map, mode, ofMap.filter((r) => r.mode === mode)));
    rows.push(summarize(map, 'all', ofMap));
  }
  const adjust = (pick: (s: SideSummary) => boolean, f: (ps: readonly number[]) => number[]): void => {
    const family = rows.filter(pick);
    f(family.map((s) => s.pairP)).forEach((q, i) => (family[i]!.adjP = q));
  };
  adjust((s) => s.mode !== 'all', benjaminiHochberg);
  adjust((s) => s.mode === 'all', holm);
  return rows;
}

function unique<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}

function summarize(map: string, mode: string, rs: readonly SideRecord[]): SideSummary {
  const red = rs.filter((r) => r.winner === 'red').length;
  const blue = rs.filter((r) => r.winner === 'blue').length;
  const decisive = red + blue;
  // Pair score: red's points over the two matches of a seed (win 1, draw ½), halved: 0, ¼ … 1.
  const points = (w: SideRecord['winner']): number => (w === 'red' ? 1 : w === 'draw' ? 0.5 : 0);
  const key = (r: SideRecord): string => `${r.mode}|${r.seed}`;
  const swapped = new Map(rs.filter((r) => r.swapped).map((r) => [key(r), r]));
  const scores: number[] = [];
  // A seed deals the same rosters in every mode, so its pairs are one cluster: the estimate runs
  // on the mean score per seed (in a single mode that is the pair score itself).
  const bySeed = new Map<number, number[]>();
  for (const first of rs.filter((r) => !r.swapped)) {
    const second = swapped.get(key(first));
    if (!second) continue;
    const score = (points(first.winner) + points(second.winner)) / 2;
    scores.push(score);
    bySeed.set(first.seed, [...(bySeed.get(first.seed) ?? []), score]);
  }
  const redPairs = scores.filter((s) => s > 0.5).length;
  const bluePairs = scores.filter((s) => s < 0.5).length;
  const pair = pairEstimate([...bySeed.values()].map((xs) => xs.reduce((a, x) => a + x, 0) / xs.length));
  return {
    map,
    mode,
    games: rs.length,
    red,
    blue,
    draws: rs.length - decisive,
    redShare: decisive ? red / decisive : null,
    ci: wilson(red, decisive),
    pairs: scores.length,
    pairShare: pair.share,
    pairCi: pair.ci,
    pairP: pair.p,
    adjP: pair.p,
    redPairs,
    bluePairs,
    evenPairs: scores.length - redPairs - bluePairs,
    signP: signTestP(redPairs, bluePairs),
    contact: contactOf(rs),
    objectives: objectivesOf(rs),
  };
}

/**
 * Red's share estimated from the seeds' pair scores: their mean, a 95% t interval (clamped to
 * 0..1) and the two-sided p of "mean = ½". The seed is the unit, so the interval holds however
 * the matches of a seed depend on each other. Fewer than two seeds give no interval.
 */
function pairEstimate(scores: readonly number[]): { share: number | null; ci: [number, number]; p: number } {
  const n = scores.length;
  if (n === 0) return { share: null, ci: [0, 1], p: 1 };
  const mean = scores.reduce((a, s) => a + s, 0) / n;
  if (n < 2) return { share: mean, ci: [0, 1], p: 1 };
  const sd = Math.sqrt(scores.reduce((a, s) => a + (s - mean) ** 2, 0) / (n - 1));
  const se = sd / Math.sqrt(n);
  if (se === 0) return { share: mean, ci: [mean, mean], p: mean === 0.5 ? 1 : 0 };
  const half = tQuantile(0.975, n - 1) * se;
  const t = Math.abs(mean - 0.5) / se;
  return { share: mean, ci: [Math.max(0, mean - half), Math.min(1, mean + half)], p: 2 * (1 - tCdf(t, n - 1)) };
}

const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** Adjusted p below which a lean is called: q < 0.10 for a map-mode row (a screen), Holm p < 0.05 for a pooled row. */
export const LEAN_ALPHA = { mode: 0.1, pooled: 0.05 } as const;

/**
 * The side a row leans to: `adjusted` when its adjusted pair p passes LEAN_ALPHA (the side its
 * pair share is on); otherwise, when either 95% interval (pairs or games) leaves out 50%, that
 * side, not adjusted for the number of rows. Null when neither.
 */
export function leanOf(s: SideSummary): { side: Team; adjusted: boolean } | null {
  const alpha = s.mode === 'all' ? LEAN_ALPHA.pooled : LEAN_ALPHA.mode;
  if (s.pairShare !== null && s.pairShare !== 0.5 && s.adjP < alpha) return { side: s.pairShare > 0.5 ? 'red' : 'blue', adjusted: true };
  for (const [share, ci] of [[s.pairShare, s.pairCi], [s.redShare, s.ci]] as const) {
    if (share === null) continue;
    if (ci[0] > 0.5) return { side: 'red', adjusted: false };
    if (ci[1] < 0.5) return { side: 'blue', adjusted: false };
  }
  return null;
}

/** The side-balance table in markdown: a row per summary, with a verdict where a side leans (leanOf). */
export function sidesTable(rows: readonly SideSummary[]): string {
  const out = [
    '| Map | Mode | Games | Red wins | Blue wins | Draws | Red share of games (Wilson 95%) | Red share of pairs (t 95%) | Pairs to red / blue / neither | p (pairs) | p adjusted | Sign p | First contact: median · along · top zone | Red hits first | Verdict |',
    '|---|---|--:|--:|--:|--:|---|---|---|--:|--:|--:|---|--:|---|',
  ];
  const share = (x: number | null, ci: [number, number]): string => (x === null ? '–' : `${pct(x)} (${Math.round(ci[0] * 100)}–${pct(ci[1])})`);
  for (const s of rows) {
    const c = s.contact;
    const contact = c ? `${c.time.toFixed(1)} s · ${c.along.toFixed(2)} · ${c.zone} ${pct(c.zoneShare)}` : '–';
    const lean = leanOf(s);
    const verdict = !lean ? '' : lean.adjusted ? `**leans ${lean.side}**` : `leans ${lean.side} (unadjusted)`;
    const cells = [s.map, s.mode, s.games, s.red, s.blue, s.draws, share(s.redShare, s.ci), share(s.pairShare, s.pairCi), `${s.redPairs} / ${s.bluePairs} / ${s.evenPairs}`, s.pairP.toFixed(3), s.adjP.toFixed(3), s.signP.toFixed(3), contact, c ? pct(c.redFirst) : '–', verdict];
    out.push(`| ${cells.join(' | ')} |`);
  }
  return out.join('\n');
}

/** When each side first did each objective action, per map and mode (pooled 'all' rows left out). */
export function objectivesTable(rows: readonly SideSummary[]): string {
  const out = ['| Map | Mode | Action | Red: median s (matches) | Blue: median s (matches) |', '|---|---|---|--:|--:|'];
  const t = (x: number | null, n: number): string => `${x === null ? '–' : Math.round(x)} (${n})`;
  for (const s of rows) {
    if (s.mode === 'all') continue;
    for (const o of s.objectives) out.push(`| ${s.map} | ${s.mode} | ${o.text} | ${t(o.red, o.redN)} | ${t(o.blue, o.blueN)} |`);
  }
  return out.join('\n');
}

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function contactOf(rs: readonly SideRecord[]): SideSummary['contact'] {
  const cs = rs.flatMap((r) => (r.contact ? [r.contact] : []));
  if (cs.length === 0) return null;
  const zones = new Map<string, number>();
  for (const c of cs) zones.set(c.zone, (zones.get(c.zone) ?? 0) + 1);
  const [zone, count] = [...zones].reduce((best, z) => (z[1] > best[1] ? z : best));
  return {
    n: cs.length,
    time: median(cs.map((c) => c.time))!,
    along: median(cs.map((c) => c.along))!,
    redFirst: cs.filter((c) => c.team === 'red').length / cs.length,
    zone,
    zoneShare: count / cs.length,
  };
}

function objectivesOf(rs: readonly SideRecord[]): SideSummary['objectives'] {
  const all = rs.flatMap((r) => r.objectives);
  return unique(all.map((o) => o.text)).map((text) => {
    const times = (team: Team): number[] => all.filter((o) => o.text === text && o.team === team).map((o) => o.time);
    const red = times('red');
    const blue = times('blue');
    return { text, red: median(red), redN: red.length, blue: median(blue), blueN: blue.length };
  });
}
