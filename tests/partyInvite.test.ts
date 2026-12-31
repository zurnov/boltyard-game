// Issue #125 (parties 6/6): the invite lifecycle and the social gate as pure rules, with literal
// numbers from the design (#27 comment, 3.6 and 3.9): 60 s invites, 1 per target per 30 s, 20 a
// minute per sender, Ask to join 1 per target a minute, 3 declines mute a sender for an hour.

import { describe, expect, it } from 'vitest';
import { InviteBook, inviteGate } from '../src/shared/net/partyInvite';

const P = { name: 'party-1' };
const Q = { name: 'party-2' };
const invite = (over: Partial<{ from: string; to: string; party: object; kind: 'invite' | 'ask' }> = {}) => ({ kind: 'invite' as const, from: 'a:ana', fromName: 'Ana', to: 'a:bo', party: P, ...over });

describe('the invite lifecycle', () => {
  it('an invite lives 60 s: answered within it, expired at 60 000 ms', () => {
    const book = new InviteBook<object>();
    const r = book.send(invite(), 1000);
    expect(r.kind).toBe('sent');
    if (r.kind !== 'sent') return;
    expect(r.invite).toMatchObject({ id: 1, kind: 'invite', from: 'a:ana', fromName: 'Ana', to: 'a:bo', party: P, expires: 61_000 });
    expect(book.expire(60_999)).toEqual([]);
    expect(book.expire(61_000).map((i) => i.id)).toEqual([1]);
    expect(book.answer(1, 'a:bo', true, 61_001)).toEqual({ kind: 'gone', why: 'expired' });
  });

  it('only the invited pilot answers; accept takes the invite out, past its expiry it reads as expired', () => {
    const book = new InviteBook<object>();
    book.send(invite(), 0);
    expect(book.answer(1, 'a:cy', true, 10)).toEqual({ kind: 'gone', why: 'expired' });
    expect(book.answer(1, 'a:bo', true, 10)).toMatchObject({ kind: 'accepted', invite: { id: 1, party: P } });
    expect(book.answer(1, 'a:bo', true, 11)).toEqual({ kind: 'gone', why: 'expired' });
    book.send(invite({ to: 'a:cy' }), 31_000);
    // Not swept yet, but 60 s are up: expired all the same.
    expect(book.answer(2, 'a:cy', true, 91_000)).toEqual({ kind: 'gone', why: 'expired' });
  });

  it('withdraw takes out every live invite to a party (it started a match, filled or ended)', () => {
    const book = new InviteBook<object>();
    book.send(invite(), 0);
    book.send(invite({ to: 'a:cy' }), 0);
    book.send(invite({ from: 'a:dee', to: 'a:eve', party: Q }), 0);
    book.send(invite({ kind: 'ask', from: 'a:fay', to: 'a:ana' }), 0);
    // A match start takes the invites only: the leader may still let an asking friend in (they follow through backfill).
    expect(book.withdraw(P, 'invite').map((i) => i.to)).toEqual(['a:bo', 'a:cy']);
    expect(book.withdraw(P).map((i) => i.kind)).toEqual(['ask']);
    expect(book.live(Q).map((i) => i.to)).toEqual(['a:eve']);
    expect(book.answer(1, 'a:bo', true, 5)).toEqual({ kind: 'gone', why: 'expired' });
  });

  it('a second invite to the same pilot for the same party while one is live is not sent again', () => {
    const book = new InviteBook<object>();
    book.send(invite(), 0);
    expect(book.send(invite({ from: 'a:cy' }), 40_000)).toMatchObject({ kind: 'duplicate', invite: { id: 1 } });
    expect(book.send(invite({ party: Q }), 40_000).kind).toBe('sent');
  });
});

describe('the invite limits', () => {
  it('refusal says what a send would meet without counting it; a send with no party counts and is dropped', () => {
    const book = new InviteBook<object>();
    expect(book.refusal('invite', 'a:ana', 'a:bo', 0)).toBeNull();
    expect(book.send({ ...invite(), party: null }, 0)).toEqual({ kind: 'dropped' });
    expect(book.refusal('invite', 'a:ana', 'a:bo', 1)).toBe('Wait a few seconds before inviting that pilot again');
    expect(book.refusal('invite', 'a:ana', 'a:cy', 1)).toBeNull();
  });

  it('one invite per target per 30 s from the same sender', () => {
    const book = new InviteBook<object>();
    book.send(invite(), 0);
    book.answer(1, 'a:bo', false, 1);
    expect(book.send(invite(), 29_999)).toEqual({ kind: 'limited', error: 'Wait a few seconds before inviting that pilot again' });
    expect(book.send(invite(), 30_000).kind).toBe('sent');
  });

  it('20 invites a minute per sender, then refused until the oldest is a minute old', () => {
    const book = new InviteBook<object>();
    for (let i = 0; i < 20; i++) expect(book.send(invite({ to: `a:p${i}` }), i * 100).kind).toBe('sent');
    expect(book.send(invite({ to: 'a:p20' }), 2_500)).toEqual({ kind: 'limited', error: 'You sent 20 invites in the last minute — wait a moment' });
    expect(book.send(invite({ to: 'a:p20' }), 60_000).kind).toBe('sent');
  });

  it('Ask to join: one per target a minute', () => {
    const book = new InviteBook<object>();
    const ask = invite({ kind: 'ask', to: 'a:lead' });
    expect(book.send(ask, 0).kind).toBe('sent');
    book.answer(1, 'a:lead', false, 1);
    expect(book.send(ask, 59_999)).toEqual({ kind: 'limited', error: 'You asked a moment ago — wait a minute before asking again' });
    expect(book.send(ask, 60_000).kind).toBe('sent');
  });

  it('three declines from the same sender mute them for that pilot for an hour (dropped, never refused)', () => {
    const book = new InviteBook<object>();
    let t = 0;
    for (let n = 0; n < 3; n++) {
      const r = book.send(invite(), t);
      expect(r.kind).toBe('sent');
      if (r.kind === 'sent') expect(book.answer(r.invite.id, 'a:bo', false, t + 1)).toMatchObject({ kind: 'declined', muted: n === 2 });
      t += 30_000;
    }
    expect(book.send(invite(), t)).toEqual({ kind: 'dropped' });
    expect(book.send(invite({ to: 'a:cy' }), t).kind).toBe('sent');
    expect(book.send(invite(), 60_001 + 3_600_000).kind).toBe('sent');
  });
});

describe('the social gate', () => {
  const ok = { mutual: true, blocked: false, invites: 'friends' as const, online: true };
  it('delivers only to an online friend who takes invites and blocked neither way', () => {
    expect(inviteGate(ok)).toBe('deliver');
    expect(inviteGate({ ...ok, mutual: false })).toBe('drop');
    expect(inviteGate({ ...ok, blocked: true })).toBe('drop');
    expect(inviteGate({ ...ok, invites: 'nobody' })).toBe('drop');
    expect(inviteGate({ ...ok, online: false })).toBe('drop');
  });
});
