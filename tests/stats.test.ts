// The statistics the match tools use (scripts/stats.ts), checked against table values and
// worked examples.
import { describe, expect, it } from 'vitest';
import { benjaminiHochberg, holm, signTestP, tCdf, tQuantile, wilson } from '../scripts/stats';

describe('wilson', () => {
  it('gives the 95% Wilson score interval of a proportion', () => {
    // Drydock's 1 : 7 from the roofs record: a red share of 1/8 is 2.2%–47.1%.
    const [lo, hi] = wilson(1, 8);
    expect(lo).toBeCloseTo(0.0224, 4);
    expect(hi).toBeCloseTo(0.4709, 4);
    const [l2, h2] = wilson(5, 10);
    expect(l2).toBeCloseTo(0.2366, 4);
    expect(h2).toBeCloseTo(0.7634, 4);
  });

  it('stays inside 0..1 at the edges and is the whole range with no games', () => {
    const [lo, hi] = wilson(0, 10);
    expect(lo).toBe(0);
    expect(hi).toBeCloseTo(0.2775, 4);
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});

describe('Student t', () => {
  it('gives the two-sided 95% critical values of the t table', () => {
    expect(tQuantile(0.975, 31)).toBeCloseTo(2.0395, 3);
    expect(tQuantile(0.975, 1)).toBeCloseTo(12.706, 2);
    expect(tQuantile(0.975, 10)).toBeCloseTo(2.2281, 3);
  });

  it('gives the cumulative probability, symmetric about 0', () => {
    expect(tCdf(0, 5)).toBeCloseTo(0.5, 9);
    expect(tCdf(2.0395, 31)).toBeCloseTo(0.975, 4);
    expect(tCdf(-2.2281, 10)).toBeCloseTo(0.025, 4);
  });
});

describe('multiple comparisons', () => {
  const ps = [0.01, 0.04, 0.03, 0.5];
  it('Benjamini–Hochberg gives q-values in the order given', () => {
    const q = benjaminiHochberg(ps);
    [0.04, 0.0533, 0.0533, 0.5].forEach((x, i) => expect(q[i]).toBeCloseTo(x, 4));
  });

  it('Holm gives adjusted p-values in the order given', () => {
    const h = holm(ps);
    [0.04, 0.09, 0.09, 0.5].forEach((x, i) => expect(h[i]).toBeCloseTo(x, 4));
    expect(holm([0.6, 0.7])).toEqual([1, 1]);
  });
});

describe('signTestP', () => {
  it('is the exact two-sided binomial p of the side sweeps (exact McNemar)', () => {
    // 7 pairs swept by one side, 1 by the other: 2 x (1 + 8) / 256.
    expect(signTestP(7, 1)).toBeCloseTo(0.0703, 4);
    expect(signTestP(1, 7)).toBeCloseTo(0.0703, 4);
    expect(signTestP(6, 0)).toBeCloseTo(0.03125, 6);
  });

  it('is 1 when the sweeps are even or there are none', () => {
    expect(signTestP(4, 4)).toBe(1);
    expect(signTestP(0, 0)).toBe(1);
  });
});
