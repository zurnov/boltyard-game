// Issue #51: the server loop's own figures for /status — the gap from the start of one loop run to
// the next (asked for every 4 ms; longer gaps are event-loop lag or the timer's granularity), what
// each run of GameServer.update cost, and the process's CPU time and memory. The load test reads
// two of these and diffs them (scripts/load-test.ts).

import { Histogram, type HistogramData } from './histogram';

export interface LoopStatus {
  gapMs: HistogramData;
  updateMs: HistogramData;
  /** process.cpuUsage() since the process started (µs). */
  cpuUserUs: number;
  cpuSystemUs: number;
  rssBytes: number;
  heapUsedBytes: number;
  uptimeMs: number;
}

export class LoopMeter {
  private readonly gap = new Histogram();
  private readonly update = new Histogram();
  private last: number | null = null;

  /** Run one loop pass at `now` (performance.now()); `clock` times the work (default performance.now). */
  run(now: number, work: (now: number) => void, clock: () => number = () => performance.now()): void {
    if (this.last !== null) this.gap.add(now - this.last);
    this.last = now;
    const t0 = clock();
    work(now);
    this.update.add(clock() - t0);
  }

  status(): LoopStatus {
    const cpu = process.cpuUsage();
    const mem = process.memoryUsage();
    return { gapMs: this.gap.toJSON(), updateMs: this.update.toJSON(), cpuUserUs: cpu.user, cpuSystemUs: cpu.system, rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, uptimeMs: Math.round(process.uptime() * 1000) };
  }
}
