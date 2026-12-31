// Issue #26: what the battle's connection banner says, from what the connection is doing. Pure:
// the facts (snapshot gaps, round trip, socket, autopilot, close code, retries) in, the banner out.

import { describe, expect, it } from 'vitest';
import { BATTLE_RETRY_MS, bannerCopy, canAutoRetry, connectionBanner, LOBBY_RETRY_MS, rejoinLabel, retryableRefusal, RetryRun, socketGivenUp, type ConnectionFacts } from '../src/client/net/connectionState';

/** A steady open connection: a snapshot 50 ms ago, a 40 ms round trip. */
const steady: ConnectionFacts = { socket: 'open', closeCode: null, msSinceSnapshot: 50, lastStall: null, rttMs: 40, autopilot: false, retry: null, msLeft: 60_000 };
const facts = (o: Partial<ConnectionFacts>): ConnectionFacts => ({ ...steady, ...o });

describe('connection banner while the socket is open', () => {
  it('says nothing on a steady connection, and "unstable" once no snapshot has come for over 500 ms', () => {
    expect(connectionBanner(steady)).toEqual({ kind: 'none' });
    expect(connectionBanner(facts({ msSinceSnapshot: 500 }))).toEqual({ kind: 'none' });
    expect(connectionBanner(facts({ msSinceSnapshot: 501 }))).toEqual({ kind: 'unstable', stalledMs: 501, rttMs: 40 });
  });

  it('stays up for 1 s after snapshots resume from a stall of over 500 ms, so it does not flicker', () => {
    expect(connectionBanner(facts({ lastStall: { endedMsAgo: 999, gapMs: 700 } }))).toEqual({ kind: 'unstable', stalledMs: 0, rttMs: 40 });
    expect(connectionBanner(facts({ lastStall: { endedMsAgo: 1000, gapMs: 700 } }))).toEqual({ kind: 'none' });
    // a stall too short to have shown the banner does not bring it up afterwards
    expect(connectionBanner(facts({ lastStall: { endedMsAgo: 100, gapMs: 400 } }))).toEqual({ kind: 'none' });
  });

  it('is unstable with a round trip of 400 ms or more', () => {
    expect(connectionBanner(facts({ rttMs: 399 }))).toEqual({ kind: 'none' });
    expect(connectionBanner(facts({ rttMs: 400 }))).toEqual({ kind: 'unstable', stalledMs: 0, rttMs: 400 });
  });

  it('says nothing before the first snapshot (the battle is still loading)', () => {
    expect(connectionBanner(facts({ msSinceSnapshot: null, rttMs: null }))).toEqual({ kind: 'none' });
  });

  it('says a bot is flying the robot while it does; a stalled stream is said first', () => {
    expect(connectionBanner(facts({ autopilot: true }))).toEqual({ kind: 'autopilot' });
    expect(connectionBanner(facts({ autopilot: true, msSinceSnapshot: 800 })).kind).toBe('unstable');
  });
});

describe('connection banner once the socket has closed', () => {
  const closed = (o: Partial<ConnectionFacts>): ConnectionFacts => facts({ socket: 'closed', closeCode: 1006, msSinceSnapshot: 2000, ...o });

  it('another tab took the robot (close code 4000): replaced, never reconnecting, whatever time is left', () => {
    expect(connectionBanner(closed({ closeCode: 4000, msLeft: 45_000 }))).toEqual({ kind: 'replaced' });
    expect(connectionBanner(closed({ closeCode: 4000, retry: { attempt: 1, of: 5 }, msLeft: 45_000 }))).toEqual({ kind: 'replaced' });
  });

  it('reconnecting while an attempt is under way, with the attempt and the time left to rejoin', () => {
    expect(connectionBanner(closed({ retry: { attempt: 2, of: 5 }, msLeft: 41_000 }))).toEqual({ kind: 'reconnecting', attempt: 2, of: 5, msLeft: 41_000 });
    // dropped by this client after a long stall (no close code): the same
    expect(connectionBanner(closed({ closeCode: null, retry: { attempt: 1, of: 5 }, msLeft: 52_000 }))).toEqual({ kind: 'reconnecting', attempt: 1, of: 5, msLeft: 52_000 });
  });

  it('lost, with Rejoin until the window closes, once no attempt is under way; gone after that', () => {
    expect(connectionBanner(closed({ msLeft: 30_000 }))).toEqual({ kind: 'lost', msLeft: 30_000 });
    expect(connectionBanner(closed({ msLeft: 0 }))).toEqual({ kind: 'gone' });
    expect(connectionBanner(closed({ retry: { attempt: 5, of: 5 }, msLeft: 0 }))).toEqual({ kind: 'gone' });
  });
});

describe('when to reconnect by itself', () => {
  it('retries a dropped network (1006), a socket closed without a status (1005), going away (1001), a restart (1012), a bad gateway (1014) or its own stall drop (no code)', () => {
    for (const code of [1001, 1005, 1006, 1012, 1014, null]) expect(canAutoRetry(code)).toBe(true);
  });

  it('never retries when another tab took the robot (4000), nor a deliberate close (1000), a refusal (1008), a room that failed (1011) or "try again later" (1013, which asks for the player)', () => {
    for (const code of [4000, 1000, 1008, 1011, 1013, 4001]) expect(canAutoRetry(code)).toBe(false);
  });

  it('issue #127: a refusal as "already connected" (the account\'s old socket has not gone yet) is worth another attempt; any other refusal stands', () => {
    expect(retryableRefusal('already-connected')).toBe(true);
    for (const code of ['replaced', 'signed-out', 'banned', 'server-full', 'updating', 'no-room', 'bad-name', '']) expect(retryableRefusal(code)).toBe(false);
  });

  it('gives up an open socket that has brought no snapshot for 8 s (the server drops a silent one after 15 s)', () => {
    expect(socketGivenUp(7999)).toBe(false);
    expect(socketGivenUp(8000)).toBe(true);
    expect(socketGivenUp(null)).toBe(false);
  });
});

describe('bounded reconnect attempts with backoff', () => {
  const noJitter = (): number => 0;

  it('in battle: 5 attempts, waiting 0.5, 1, 2, 4 and 8 s before each, then it stops', () => {
    expect(BATTLE_RETRY_MS).toEqual([500, 1000, 2000, 4000, 8000]);
    const run = new RetryRun(BATTLE_RETRY_MS, 10_000, noJitter);
    expect(run.due(10_499)).toBe(false);
    expect(run.due(10_500)).toBe(true);
    expect(run.progress).toEqual({ attempt: 1, of: 5 });
    // one attempt at a time: nothing more is due while it is under way
    expect(run.due(60_000)).toBe(false);
    expect(run.msUntilNext(60_000)).toBeNull();
    run.failed(11_000);
    expect(run.msUntilNext(11_000)).toBe(1000);
    expect(run.due(11_999)).toBe(false);
    expect(run.due(12_000)).toBe(true);
    run.failed(12_000);
    expect(run.due(14_000)).toBe(true);
    run.failed(14_000);
    expect(run.due(18_000)).toBe(true);
    run.failed(18_000);
    expect(run.due(26_000)).toBe(true);
    expect(run.progress).toEqual({ attempt: 5, of: 5 });
    run.failed(26_000);
    expect(run.exhausted).toBe(true);
    expect(run.tried).toBe(5);
    expect(run.due(1_000_000)).toBe(false);
    expect(run.msUntilNext(26_000)).toBeNull();
  });

  it('stops at once on an answer that will not change (a refusal), and once it succeeds', () => {
    const refused = new RetryRun(BATTLE_RETRY_MS, 0, noJitter);
    expect(refused.due(500)).toBe(true);
    refused.failed(600, true);
    expect(refused.exhausted).toBe(true);
    expect(refused.tried).toBe(1);
    const ok = new RetryRun(BATTLE_RETRY_MS, 0, noJitter);
    expect(ok.due(500)).toBe(true);
    ok.succeeded();
    expect(ok.due(100_000)).toBe(false);
    expect(ok.progress).toBeNull();
  });

  it('lengthens each wait by up to two fifths at random, never shortens it, so clients dropped together do not all come back at once', () => {
    const late = new RetryRun(BATTLE_RETRY_MS, 0, () => 1);
    expect(late.due(699)).toBe(false);
    expect(late.due(700)).toBe(true);
    const mid = new RetryRun(BATTLE_RETRY_MS, 0, () => 0.5);
    expect(mid.due(599)).toBe(false);
    expect(mid.due(600)).toBe(true);
  });

  it('progress names the attempt under way, or the next one while waiting for it, until the run is over', () => {
    const run = new RetryRun([500, 1000], 0, noJitter);
    expect(run.progress).toEqual({ attempt: 1, of: 2 });
    run.due(500);
    expect(run.progress).toEqual({ attempt: 1, of: 2 });
    run.failed(600);
    expect(run.progress).toEqual({ attempt: 2, of: 2 });
    run.due(1600);
    run.failed(1700);
    expect(run.progress).toBeNull();
  });

  it('tries at once when the browser says the network is back, instead of waiting out the backoff', () => {
    const run = new RetryRun(BATTLE_RETRY_MS, 0, noJitter);
    expect(run.due(500)).toBe(true);
    run.failed(600);
    run.hurry(700);
    expect(run.due(700)).toBe(true);
    expect(run.progress).toEqual({ attempt: 2, of: 5 });
    // nothing to hurry while an attempt is under way
    run.hurry(800);
    expect(run.due(800)).toBe(false);
  });

  it('in the lobby: 3 attempts, waiting 1, 3 and 7 s, the last at least 11 s after the drop whatever the jitter (a server back within 10 s is found)', () => {
    expect(LOBBY_RETRY_MS).toEqual([1000, 3000, 7000]);
    const run = new RetryRun(LOBBY_RETRY_MS, 0, noJitter);
    expect(run.due(1000)).toBe(true);
    run.failed(1000);
    expect(run.due(4000)).toBe(true);
    run.failed(4000);
    expect(run.due(11_000)).toBe(true);
    expect(run.progress).toEqual({ attempt: 3, of: 3 });
    run.failed(11_000);
    expect(run.exhausted).toBe(true);
    // the earliest the third attempt can come, with each wait at its shortest
    const any = new RetryRun(LOBBY_RETRY_MS, 0, () => 0.3);
    expect(any.due(999)).toBe(false);
  });
});
describe('what the banner says', () => {
  it('says nothing for none and gone (the battle screen goes then)', () => {
    expect(bannerCopy({ kind: 'none' })).toBeNull();
    expect(bannerCopy({ kind: 'gone' })).toBeNull();
  });

  it('unstable: a warning, with how long the stream has stalled once it is over a second, or the ping when that is the cause', () => {
    expect(bannerCopy({ kind: 'unstable', stalledMs: 700, rttMs: 40 })).toEqual({ text: 'Connection unstable…', detail: '', tone: 'warn', spinner: false, actions: [] });
    expect(bannerCopy({ kind: 'unstable', stalledMs: 3400, rttMs: 40 })).toEqual({ text: 'Connection unstable…', detail: 'Waiting for the server · 3 s', tone: 'warn', spinner: true, actions: [] });
    expect(bannerCopy({ kind: 'unstable', stalledMs: 0, rttMs: 452 })).toEqual({ text: 'Connection unstable…', detail: 'Ping 452 ms', tone: 'warn', spinner: false, actions: [] });
  });

  it('reconnecting: a spinner, the attempt and the seconds left to rejoin, and a way to the garage', () => {
    expect(bannerCopy({ kind: 'reconnecting', attempt: 2, of: 5, msLeft: 40_100 })).toEqual({ text: 'Reconnecting… attempt 2 of 5', detail: 'A bot flies your robot meanwhile · 41 s left to rejoin', tone: 'bad', spinner: true, actions: ['garage'] });
  });

  it('lost: Rejoin battle with the seconds left, or the garage', () => {
    expect(bannerCopy({ kind: 'lost', msLeft: 30_000 })).toEqual({ text: 'Connection lost', detail: 'A bot flies your robot until you rejoin · 30 s left', tone: 'bad', spinner: false, actions: ['rejoin', 'garage'] });
  });

  it('autopilot and replaced say what happened and what to do', () => {
    expect(bannerCopy({ kind: 'autopilot' })).toEqual({ text: 'A bot is flying your robot', detail: 'Move or shoot to take it back', tone: 'warn', spinner: false, actions: [] });
    expect(bannerCopy({ kind: 'replaced' })).toEqual({ text: 'Your robot is now flown from another tab or device', detail: '', tone: 'info', spinner: false, actions: ['garage'] });
  });

  it('the garage button counts down in whole seconds, rounded up', () => {
    expect(rejoinLabel(48_000)).toBe('Rejoin battle · 48 s');
    expect(rejoinLabel(47_001)).toBe('Rejoin battle · 48 s');
    expect(rejoinLabel(65_000)).toBe('Rejoin battle · 1:05');
  });
});
