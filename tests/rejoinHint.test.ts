// Issue #25: the browser's "you can rejoin that match" hint (issue #26 draws it as Rejoin battle).
// Pure: from the stored unresolved battles and the time.

import { describe, expect, it } from 'vitest';
import { resumableMatch } from '../src/client/net/rejoin';

const seat = (room: string, seenAt: number) => ({ server: 'wss://example.test/ws', room, resume: `tok-${room}`, seenAt });

describe('resumable match hint', () => {
  it('an online battle last seen 20 s ago can be rejoined for 40 s more', () => {
    expect(resumableMatch([{ id: 7, online: seat('K7QZ', 100_000) }], 120_000)).toEqual({ pendingId: 7, server: 'wss://example.test/ws', room: 'K7QZ', resume: 'tok-K7QZ', msLeft: 40_000 });
  });

  it('none once 60 s have passed since it was last seen, and never for offline battles', () => {
    expect(resumableMatch([{ id: 7, online: seat('K7QZ', 100_000) }], 160_000)).toBeNull();
    expect(resumableMatch([{ id: 3 }], 100_000)).toBeNull();
    expect(resumableMatch([], 100_000)).toBeNull();
  });

  it('with several, the one seen last', () => {
    const list = [{ id: 1, online: seat('AAAA', 100_000) }, { id: 2 }, { id: 3, online: seat('BBBB', 110_000) }];
    expect(resumableMatch(list, 120_000)?.room).toBe('BBBB');
  });
});
