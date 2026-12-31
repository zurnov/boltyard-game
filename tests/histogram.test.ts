// Issue #51: the timing histograms /status reports (tick cost, loop gaps). A reader takes two
// readings and diffs them, so percentiles cover exactly the window it measured.

import { describe, expect, it } from 'vitest';
import { Histogram, histDiff, histPercentile } from '../server/histogram';

const of = (...ms: number[]): Histogram => {
  const h = new Histogram();
  for (const x of ms) h.add(x);
  return h;
};

describe('timing histogram', () => {
  it('reports a percentile as the top of the bucket it falls in (0.05 ms buckets under 2 ms), never above the worst seen', () => {
    const h = of(0.31, 0.42, 0.44, 0.61, 1.97).toJSON();
    expect(h.n).toBe(5);
    expect(h.max).toBe(1.97);
    expect(histPercentile(h, 0.5)).toBeCloseTo(0.45, 9);
    expect(histPercentile(h, 0.2)).toBeCloseTo(0.35, 9);
    expect(histPercentile(h, 0.99)).toBe(1.97);
    expect(histPercentile(h, 1)).toBe(1.97);
  });

  it('keeps coarser buckets for long ticks, and one open bucket past 250 ms', () => {
    expect(histPercentile(of(3.1).toJSON(), 0.5)).toBe(3.1);
    expect(histPercentile(of(3.1, 9).toJSON(), 0.5)).toBeCloseTo(3.25, 9);
    expect(histPercentile(of(17.2, 40).toJSON(), 0.5)).toBe(18);
    expect(histPercentile(of(63, 100).toJSON(), 0.5)).toBe(70);
    expect(histPercentile(of(900, 1000).toJSON(), 0.5)).toBe(1000);
  });

  it('is empty until something is added', () => {
    const h = new Histogram().toJSON();
    expect(h).toEqual({ n: 0, sum: 0, max: 0, b: [] });
    expect(histPercentile(h, 0.99)).toBe(0);
  });

  it('sends only the buckets in use, as [bucket, count]', () => {
    const h = of(0.01, 0.02, 0.07).toJSON();
    expect(h.b).toEqual([
      [0, 2],
      [1, 1],
    ]);
    expect([h.n, h.max]).toEqual([3, 0.07]);
    expect(h.sum).toBeCloseTo(0.1, 9);
  });

  it('the difference of two readings is what was added between them', () => {
    const h = of(0.3, 0.3);
    const first = h.toJSON();
    h.add(5.1);
    h.add(0.3);
    const d = histDiff(h.toJSON(), first);
    expect(d.n).toBe(2);
    expect(d.sum).toBeCloseTo(5.4, 9);
    expect(histPercentile(d, 0.5)).toBeCloseTo(0.3, 9);
    // the worst of the window is the reading's own worst when it rose during the window...
    expect(d.max).toBe(5.1);
    // ...and otherwise the top of the highest bucket the window used
    const later = h.toJSON();
    h.add(0.17);
    expect(histDiff(h.toJSON(), later).max).toBeCloseTo(0.2, 9);
  });

  it('a reading that went down (the server restarted, a room was new) counts from zero', () => {
    const before = of(1, 1, 1).toJSON();
    const after = of(2).toJSON();
    expect(histDiff(after, before)).toEqual(after);
  });
});
