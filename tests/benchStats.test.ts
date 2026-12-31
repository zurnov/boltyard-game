import { describe, expect, it } from 'vitest';
import { parseBenchArgs, tickSummary } from '../scripts/bench-stats';

describe('server bench helpers (issue #129)', () => {
  it('summarises tick times as median, p95, p99 and worst (nearest rank), whatever order they come in', () => {
    // 1..100 ms shuffled: the nearest-rank median is 50, p95 95, p99 99, worst 100.
    const samples = Array.from({ length: 100 }, (_, i) => ((i * 37) % 100) + 1);
    expect(tickSummary(samples)).toEqual({ n: 100, avg: 50.5, median: 50, p95: 95, p99: 99, worst: 100 });
    expect(samples[0]).toBe(1);
    expect(samples[1]).toBe(38);
  });

  it('summarises no samples as zeros', () => {
    expect(tickSummary([])).toEqual({ n: 0, avg: 0, median: 0, p95: 0, p99: 0, worst: 0 });
  });

  it('reads key=value arguments, with defaults for the ones left out', () => {
    expect(parseBenchArgs([])).toEqual({ seconds: 180, rooms: [1, 4, 8, 16], ticks: 1200, maps: null, mode: 'tdm' });
    expect(parseBenchArgs(['seconds=30', 'rooms=2,6', 'ticks=600', 'maps=gulch2,drydock2', 'mode=ctf'])).toEqual({
      seconds: 30,
      rooms: [2, 6],
      ticks: 600,
      maps: ['gulch2', 'drydock2'],
      mode: 'ctf',
    });
  });

  it('still takes the old positional form: seconds, then one room count', () => {
    expect(parseBenchArgs(['60', '12'])).toMatchObject({ seconds: 60, rooms: [12] });
  });

  it('refuses an unknown key or a count that is not a positive whole number', () => {
    expect(() => parseBenchArgs(['room=4'])).toThrow(/room/);
    expect(() => parseBenchArgs(['rooms=4,x'])).toThrow(/rooms/);
    expect(() => parseBenchArgs(['ticks=0'])).toThrow(/ticks/);
  });
});
