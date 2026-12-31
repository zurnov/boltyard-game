// Error batches (issue #46): which waiting errors go out in one report, over the game socket or
// (no socket open) POST /api/report/error. The same error from the same place goes once with how
// many times it happened; at most ERROR_BATCH_MAX distinct errors per report, oldest first.
// Pure: Telemetry.ts keeps the queue and sends.

import { ERROR_BATCH_MAX } from '../../shared/net/reports';

/** An error waiting to be reported. */
export interface PendingError {
  what: 'error' | 'rejection' | 'contextlost';
  message: string;
  stack: string;
  /** The screen the game was on. */
  state: string;
  build: string;
  /** Wall clock (ms) when it first happened. */
  at: number;
  /** How many times it happened (unset = once). */
  repeats?: number;
}

/** One error as the server takes it (server/telemetry.ts `err`). */
export interface ReportedError {
  what: PendingError['what'];
  message: string;
  stack: string;
  state: string;
  build: string;
  /** Seconds between its first time and now. */
  agoSecs: number;
  /** How many times it happened; only when more than once. */
  repeats?: number;
}

/** "at f (https://…/index-x.js:1:100)" or "f@https://…:1:100": the first line of a stack that names a place. */
const firstFrame = (stack: string): string => stack.split('\n').find((l) => /:\d+:\d+\)?\s*$/.test(l))?.trim() ?? '';

const keyOf = (e: PendingError): string => `${e.what}\n${e.message}\n${firstFrame(e.stack)}`;

/** The next report from `queue` at wall clock `now`, and what waits for the one after. */
export function takeErrorBatch(queue: readonly PendingError[], now: number, max = ERROR_BATCH_MAX): { batch: ReportedError[]; rest: PendingError[] } {
  const groups = new Map<string, PendingError[]>();
  for (const e of queue) {
    const k = keyOf(e);
    const g = groups.get(k);
    if (g) g.push(e);
    else groups.set(k, [e]);
  }
  const batch: ReportedError[] = [];
  const rest: PendingError[] = [];
  for (const g of groups.values()) {
    if (batch.length >= max) {
      rest.push(...g);
      continue;
    }
    const first = g[0]!;
    const at = Math.min(...g.map((e) => e.at));
    const repeats = g.reduce((n, e) => n + (e.repeats ?? 1), 0);
    batch.push({
      what: first.what,
      message: first.message,
      stack: first.stack,
      state: first.state,
      build: first.build,
      agoSecs: Math.max(0, Math.round((now - at) / 100) / 10),
      ...(repeats > 1 ? { repeats } : {}),
    });
  }
  rest.sort((a, b) => queue.indexOf(a) - queue.indexOf(b));
  return { batch, rest };
}
