// Issue #122 (parties 3/6): how the garage's party connection comes back after a drop or a
// reload (src/client/net/partyResume.ts). Pure apart from a Storage and timers passed in.

import { describe, expect, it } from 'vitest';
import { forgetParty, PARTY_RETRY_MS, partyClosed, PartyRetry, readParty, rememberParty, resumeAnswer } from '../src/client/net/partyResume';
import type { PartyView } from '../src/shared/net/party';

const view: PartyView = { id: 'P1', code: 'ABC123', leader: 1, you: 2, max: 5, members: [{ id: 1, name: 'Ana' }, { id: 2, name: 'Bo' }] };

/** A Storage in memory (sessionStorage's shape). */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('what the tab remembers about its party', () => {
  it('keeps the server boot id and whether it led, per tab, and forgets it', () => {
    const s = memoryStorage();
    expect(readParty(s)).toBeNull();
    rememberParty(s, { boot: 'boot-1', lead: true });
    expect(readParty(s)).toEqual({ boot: 'boot-1', lead: true });
    forgetParty(s);
    expect(readParty(s)).toBeNull();
  });

  it('never keeps the party code, and ignores a damaged entry', () => {
    const s = memoryStorage();
    rememberParty(s, { boot: 'boot-1', lead: false });
    expect(JSON.stringify([...Array(s.length)].map((_, i) => s.getItem(s.key(i)!)))).not.toContain('ABC123');
    s.setItem('boltyard.party', '{not json');
    expect(readParty(s)).toBeNull();
    expect(readParty(null)).toBeNull();
  });
});

describe('resumeAnswer: the first answer after a reload or a reconnect', () => {
  it('a view: still in the party', () => {
    expect(resumeAnswer({ boot: 'b1', lead: false }, { view, boot: 'b1' })).toEqual({ kind: 'in' });
  });

  it('no party and a new boot id: the server restarted, so the party ended', () => {
    expect(resumeAnswer({ boot: 'b1', lead: true }, { view: null, boot: 'b2' })).toEqual({ kind: 'ended', text: 'Your party ended (server restarted)', wasLeader: true });
  });

  it('no party, same server: the grace ran out (or the party ended meanwhile)', () => {
    expect(resumeAnswer({ boot: 'b1', lead: false }, { view: null, boot: 'b1' })).toEqual({ kind: 'ended', text: 'Your party ended while you were away', wasLeader: false });
  });

  it('nothing remembered and no party: nothing to say', () => {
    expect(resumeAnswer(null, { view: null, boot: 'b1' })).toEqual({ kind: 'none' });
  });
});

describe('partyClosed: what a closed party socket means', () => {
  it('a dropped network (1006, 1001, 1005, or this page giving up a silent socket) is retried while in a party', () => {
    for (const code of [1006, 1001, 1005, null]) expect(partyClosed({ closeCode: code, refusal: null, inParty: true })).toBe('retry');
    expect(partyClosed({ closeCode: 1006, refusal: null, inParty: false })).toBe('over');
  });

  it('another tab or device took the party (4000): never retried', () => {
    expect(partyClosed({ closeCode: 4000, refusal: null, inParty: true })).toBe('moved');
  });

  it('a restart (1012, restarting) ends the party: memory only', () => {
    expect(partyClosed({ closeCode: 1012, refusal: null, inParty: true })).toBe('restarted');
    expect(partyClosed({ closeCode: 1006, refusal: 'restarting', inParty: true })).toBe('restarted');
  });

  it('a drained server (updating) is retried: the party lives on through a drain, and a called-off deploy keeps it (a restart then shows a new boot id)', () => {
    expect(partyClosed({ closeCode: 1012, refusal: 'updating', inParty: true })).toBe('retry');
    expect(partyClosed({ closeCode: 1012, refusal: 'updating', inParty: false })).toBe('over');
  });

  it('any other refusal (a ban, a full server) is not retried', () => {
    expect(partyClosed({ closeCode: 1008, refusal: 'banned', inParty: true })).toBe('over');
    expect(partyClosed({ closeCode: 1013, refusal: 'server-full', inParty: true })).toBe('over');
  });
});

describe('PartyRetry: reconnect attempts inside the 5-minute grace', () => {
  it('the plan: 14 attempts, the last one due 270.5 s after the drop before jitter (inside the 300 s grace)', () => {
    expect(PARTY_RETRY_MS.length).toBe(14);
    expect(PARTY_RETRY_MS.reduce((a, b) => a + b, 0)).toBe(270_500);
  });

  /** Fake timers: one pending timer at most, run by hand. */
  function harness(plan: readonly number[]) {
    let t = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    let next = 1;
    const attempts: number[] = [];
    let gaveUp = false;
    const retry = new PartyRetry(plan, {
      now: () => t,
      set: (fn, ms) => (timers.set(next, { at: t + ms, fn }), next++),
      clear: (id) => void timers.delete(id),
      attempt: () => attempts.push(t),
      gaveUp: () => (gaveUp = true),
      random: () => 0,
    });
    const advance = (to: number): void => {
      t = to;
      for (const [id, x] of [...timers]) if (x.at <= t) (timers.delete(id), x.fn());
    };
    return { retry, attempts, advance, gaveUp: () => gaveUp, pending: () => timers.size };
  }

  it('attempts follow the plan; a failure schedules the next; success ends the run', () => {
    const h = harness([500, 1000, 2000]);
    h.retry.start();
    h.advance(499);
    expect(h.attempts).toEqual([]);
    h.advance(500);
    expect(h.attempts).toEqual([500]);
    h.retry.failed();
    h.advance(1500);
    expect(h.attempts).toEqual([500, 1500]);
    h.retry.succeeded();
    h.advance(10_000);
    expect(h.attempts).toEqual([500, 1500]);
    expect(h.retry.active).toBe(false);
  });

  it('the network coming back hurries the waiting attempt', () => {
    const h = harness([500, 8000]);
    h.retry.start();
    h.advance(500);
    h.retry.failed();
    h.advance(1000);
    h.retry.hurry();
    expect(h.attempts).toEqual([500, 1000]);
  });

  it('out of attempts, or a final refusal, gives up', () => {
    const h = harness([500]);
    h.retry.start();
    h.advance(500);
    h.retry.failed();
    expect(h.gaveUp()).toBe(true);
    const h2 = harness([500, 1000]);
    h2.retry.start();
    h2.advance(500);
    h2.retry.failed(true);
    expect(h2.gaveUp()).toBe(true);
    expect(h2.pending()).toBe(0);
  });

  it('stop() cancels a waiting attempt without giving up', () => {
    const h = harness([500]);
    h.retry.start();
    h.retry.stop();
    h.advance(1000);
    expect(h.attempts).toEqual([]);
    expect(h.gaveUp()).toBe(false);
    expect(h.retry.active).toBe(false);
  });
});
