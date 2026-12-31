// Timing histograms (issue #51): tick cost and loop gaps, counted in fixed buckets so a reader of
// /status can take two readings and diff them, and get percentiles for exactly the window it
// measured (scripts/load-test.ts). Pure: no Node APIs. Adding a sample is a binary search and
// an increment, cheap enough for every tick.

/** Top of each bucket (ms): 0.05 ms steps to 2 ms, 0.25 to 10, 1 to 50, 10 to 250, then one open bucket. */
const EDGES: readonly number[] = (() => {
  const e: number[] = [];
  const steps = (from: number, to: number, step: number): void => {
    for (let k = 1; from + k * step <= to + 1e-9; k++) e.push(Math.round((from + k * step) * 1000) / 1000);
  };
  steps(0, 2, 0.05);
  steps(2, 10, 0.25);
  steps(10, 50, 1);
  steps(50, 250, 10);
  e.push(Infinity);
  return e;
})();

/** A histogram as /status sends it: samples, their sum and worst (ms), and the buckets in use as [bucket, count]. */
export interface HistogramData {
  n: number;
  sum: number;
  max: number;
  b: [number, number][];
}

function bucketOf(ms: number): number {
  let lo = 0;
  let hi = EDGES.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ms <= EDGES[mid]!) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export class Histogram {
  private readonly counts = new Float64Array(EDGES.length);
  private n = 0;
  private sum = 0;
  private max = 0;

  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.counts[bucketOf(ms)]!++;
    this.n++;
    this.sum += ms;
    if (ms > this.max) this.max = ms;
  }

  toJSON(): HistogramData {
    const b: [number, number][] = [];
    for (let i = 0; i < this.counts.length; i++) if (this.counts[i]) b.push([i, this.counts[i]!]);
    return { n: this.n, sum: this.sum, max: this.max, b };
  }
}

/** What was added between two readings of one histogram (`later` minus `earlier`); a reading that went down counts from zero. */
export function histDiff(later: HistogramData, earlier: HistogramData): HistogramData {
  const before = new Map(earlier.b);
  const after = new Map(later.b);
  if (later.n < earlier.n || earlier.b.some(([i, c]) => (after.get(i) ?? 0) < c)) return later;
  const b: [number, number][] = [];
  for (const [i, c] of later.b) {
    const d = c - (before.get(i) ?? 0);
    if (d > 0) b.push([i, d]);
  }
  const top = b.length ? b[b.length - 1]![0] : -1;
  // The worst of the window: the reading's own worst if it rose in the window, else the top of the highest bucket used.
  const max = later.max > earlier.max ? later.max : top < 0 ? 0 : Math.min(EDGES[top]!, later.max);
  return { n: later.n - earlier.n, sum: later.sum - earlier.sum, max, b };
}

/** The p-th fraction (0..1): the top of the bucket the sample of that rank falls in, never above the worst seen. 0 when empty. */
export function histPercentile(h: HistogramData, p: number): number {
  if (!h.n) return 0;
  const rank = Math.max(1, Math.ceil(p * h.n));
  let seen = 0;
  for (const [i, c] of h.b) {
    seen += c;
    if (seen >= rank) return Math.min(EDGES[i]!, h.max);
  }
  return h.max;
}
