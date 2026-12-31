// Issue #136, the transport rules both servers use: when a socket counts as alive at a keep-alive
// ping, which messages are compressed, and when a socket is too slow to keep.

import { describe, expect, it } from 'vitest';
import { SNAPSHOT_HOLD_BYTES } from '../server/snapshotFeed';
import { COMPRESS_MIN_CHARS, SLOW_CLIENT_BYTES, STUCK_SOCKET_MS, compressMessage, socketAlive, stuckSince, tooSlow } from '../server/socketHealth';

describe('socketAlive (issue #136)', () => {
  it('a pong since the last ping is alive; nothing at all since is dead', () => {
    expect(socketAlive({ pong: true, bytesReadBefore: 10, bytesReadNow: 10, readPaused: false })).toBe(true);
    expect(socketAlive({ pong: false, bytesReadBefore: 10, bytesReadNow: 10, readPaused: false })).toBe(false);
  });

  it('bytes that arrived since the last ping prove the client alive, though the server has not parsed its pong yet', () => {
    expect(socketAlive({ pong: false, bytesReadBefore: 10, bytesReadNow: 11, readPaused: false })).toBe(true);
  });

  it('a socket whose reading the server paused (its parsing is behind) is not judged: the server is the slow one', () => {
    expect(socketAlive({ pong: false, bytesReadBefore: 10, bytesReadNow: 10, readPaused: true })).toBe(true);
  });
});

describe('compressMessage (issue #136)', () => {
  it('compresses messages of COMPRESS_MIN_CHARS or more, sends shorter ones as they are', () => {
    expect(compressMessage('x'.repeat(COMPRESS_MIN_CHARS))).toBe(true);
    expect(compressMessage('x'.repeat(COMPRESS_MIN_CHARS - 1))).toBe(false);
  });
});

describe('stuckSince and tooSlow (issue #136)', () => {
  it('starts when the bytes stuck in the socket pass SNAPSHOT_HOLD_BYTES, keeps its start while they stay over, and clears once they drop', () => {
    expect(stuckSince(null, 0, 1000)).toBeNull();
    expect(stuckSince(null, SNAPSHOT_HOLD_BYTES + 1, 1000)).toBe(1000);
    expect(stuckSince(1000, SNAPSHOT_HOLD_BYTES + 1, 1000 + STUCK_SOCKET_MS)).toBe(1000);
    expect(stuckSince(1000, 100, 2000)).toBeNull();
  });

  it('too slow: stuck for STUCK_SOCKET_MS, or more than SLOW_CLIENT_BYTES stuck at once', () => {
    expect(tooSlow(SNAPSHOT_HOLD_BYTES + 1, 1000, 1000 + STUCK_SOCKET_MS - 1)).toBe(false);
    expect(tooSlow(SNAPSHOT_HOLD_BYTES + 1, 1000, 1000 + STUCK_SOCKET_MS)).toBe(true);
    expect(tooSlow(SLOW_CLIENT_BYTES + 1, null, 1000)).toBe(true);
    expect(tooSlow(0, null, 1000)).toBe(false);
  });
});
