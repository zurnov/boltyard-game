// Issue #136, the pure rules: whether a socket is sent this snapshot (and as what), and which of
// a skipping socket's events are kept.

import { describe, expect, it } from 'vitest';
import { MAX_HELD_EVENT_TICKS, SNAPSHOT_HOLD_BYTES, holdEvents, snapshotSend } from '../server/snapshotFeed';
import type { TickEvents } from '../src/shared/net/protocol';

describe('snapshotSend (issue #136)', () => {
  it("a socket with nothing waiting gets a delta on its view's chain, a catch-up delta from an older state it holds, or the full state without one", () => {
    expect(snapshotSend({ buffered: 0, base: 'chain', force: false })).toBe('delta');
    expect(snapshotSend({ buffered: 0, base: 'older', force: false })).toBe('catchUp');
    expect(snapshotSend({ buffered: 0, base: 'none', force: false })).toBe('full');
  });

  it('a socket with more than SNAPSHOT_HOLD_BYTES still waiting is skipped, base or not', () => {
    expect(snapshotSend({ buffered: SNAPSHOT_HOLD_BYTES, base: 'chain', force: false })).toBe('delta');
    expect(snapshotSend({ buffered: SNAPSHOT_HOLD_BYTES + 1, base: 'chain', force: false })).toBe('skip');
    expect(snapshotSend({ buffered: 5_000_000, base: 'none', force: false })).toBe('skip');
  });

  it('a forced snapshot (the one with the end state) is never skipped', () => {
    expect(snapshotSend({ buffered: 5_000_000, base: 'older', force: true })).toBe('catchUp');
    expect(snapshotSend({ buffered: 5_000_000, base: 'none', force: true })).toBe('full');
  });
});

describe('holdEvents (issue #136)', () => {
  it('appends the ticks of a skipped snapshot and lets go of those MAX_HELD_EVENT_TICKS or more before the current tick', () => {
    const held: TickEvents[] = [];
    holdEvents(held, [[10, ['a']]], 12);
    holdEvents(held, [[11, ['b']], [12, ['c']]], 13);
    expect(held).toEqual([[10, ['a']], [11, ['b']], [12, ['c']]]);
    holdEvents(held, [[200, ['d']]], 10 + MAX_HELD_EVENT_TICKS);
    expect(held).toEqual([[11, ['b']], [12, ['c']], [200, ['d']]]);
  });
});
