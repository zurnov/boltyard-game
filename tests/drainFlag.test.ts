// Issue #50: how a deploy asks the production server to drain. The deploy script (running
// elevated on the Windows host, where no SIGTERM reaches the server) keeps touching
// DATA_DIR/drain while it waits; the server drains while the file is fresh.

import { describe, expect, it } from 'vitest';
import { DRAIN_FLAG_FRESH_MS, drainRequested } from '../server/drainFlag';

const started = 1_000_000;

describe('the drain flag', () => {
  it('no file: no drain', () => {
    expect(drainRequested(null, started + 60_000, started)).toBe(false);
  });

  it('a file the deploy touched a moment ago: drain', () => {
    expect(drainRequested(started + 50_000, started + 60_000, started)).toBe(true);
  });

  it('a file last touched before this server started is what the deploy that started it left behind: no drain', () => {
    expect(drainRequested(started - 1_000, started + 1_000, started)).toBe(false);
  });

  it('a file nobody has touched for a while (the deploy script was stopped): the drain lapses', () => {
    expect(DRAIN_FLAG_FRESH_MS).toBe(5 * 60_000);
    expect(drainRequested(started + 1_000, started + 1_000 + DRAIN_FLAG_FRESH_MS - 1, started)).toBe(true);
    expect(drainRequested(started + 1_000, started + 1_000 + DRAIN_FLAG_FRESH_MS + 1, started)).toBe(false);
  });

  it('a time stamp a little ahead of the clock still counts', () => {
    expect(drainRequested(started + 62_000, started + 60_000, started)).toBe(true);
  });
});
