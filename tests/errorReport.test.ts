// The page's error batches (src/client/net/errorReport.ts, issue #46): what goes out in one
// report — the same error counted once with how often it happened, at most 6, oldest first.

import { describe, expect, it } from 'vitest';
import { takeErrorBatch, type PendingError } from '../src/client/net/errorReport';

const err = (message: string, at: number, over: Partial<PendingError> = {}): PendingError => ({
  what: 'error',
  message,
  stack: `Error: ${message}\n    at f (https://h/assets/index-AbCdEf12.js:1:100)`,
  state: 'garage',
  build: 'ab12cd3 2026-11-15',
  at,
  ...over,
});

describe('takeErrorBatch (#46)', () => {
  it('nothing waiting: nothing to send', () => {
    expect(takeErrorBatch([], 10_000)).toEqual({ batch: [], rest: [] });
  });

  it('one error: sent as it is, with how long ago it happened in seconds', () => {
    const { batch, rest } = takeErrorBatch([err('boom', 1_000)], 4_500);
    expect(batch).toEqual([{ what: 'error', message: 'boom', stack: 'Error: boom\n    at f (https://h/assets/index-AbCdEf12.js:1:100)', state: 'garage', build: 'ab12cd3 2026-11-15', agoSecs: 3.5 }]);
    expect(rest).toEqual([]);
  });

  it('the same error from the same place goes once, counted, timed from its first time', () => {
    const q = [err('boom', 1_000), err('other', 2_000), err('boom', 3_000), err('boom', 4_000, { repeats: 2 })];
    const { batch } = takeErrorBatch(q, 11_000);
    expect(batch.map((e) => [e.message, e.repeats, e.agoSecs])).toEqual([
      ['boom', 4, 10],
      ['other', undefined, 9],
    ]);
  });

  it('the same message from another place, or of another kind, is another error', () => {
    const q = [err('boom', 0), err('boom', 0, { stack: 'Error: boom\n    at g (https://h/assets/other-XyZ12345.js:9:9)' }), err('boom', 0, { what: 'rejection' })];
    expect(takeErrorBatch(q, 0).batch).toHaveLength(3);
  });

  it('at most 6 distinct errors per batch; the rest wait, in order', () => {
    const q = Array.from({ length: 8 }, (_, i) => err(`e${i}`, i));
    const { batch, rest } = takeErrorBatch(q, 100);
    expect(batch.map((e) => e.message)).toEqual(['e0', 'e1', 'e2', 'e3', 'e4', 'e5']);
    expect(rest.map((e) => e.message)).toEqual(['e6', 'e7']);
  });
});
