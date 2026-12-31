// Issue #120 (parties 1/6): the pure party model (src/shared/net/party.ts). A party lives in
// server memory only; it is joined by its code, holds at most 5 pilots, has one leader, and
// passes leadership to the longest-tenured member when the leader leaves.

import { describe, expect, it } from 'vitest';
import { isPartyCode, PARTY_MAX, PartyBook, type PartyPilot } from '../src/shared/net/party';

/** A fixed sequence of "random" numbers, so the codes are known in advance. */
function seq(...xs: number[]): () => number {
  let i = 0;
  return () => xs[i++ % xs.length]!;
}

const pilot = (name: string, key = `k-${name}`, verified?: boolean): PartyPilot => ({ key, name, ...(verified !== undefined ? { verified } : {}) });

describe('party model', () => {
  it('a new party has one member, its leader, and a six-character code', () => {
    const book = new PartyBook(seq(0.5));
    const { party, member } = book.create(pilot('Ana', 'acct-1', true));
    expect(party.code).toMatch(/^[0-9A-Z]{6}$/);
    expect(isPartyCode(party.code)).toBe(true);
    expect(party.view(member)).toEqual({ id: party.id, code: party.code, leader: member, you: member, max: 5, members: [{ id: member, name: 'Ana', verified: true }] });
    expect(book.byCode(party.code)).toBe(party);
    expect(book.size).toBe(1);
  });

  it('codes look like codes: six letters or digits, any case typed', () => {
    expect(isPartyCode('AB12CD')).toBe(true);
    expect(isPartyCode('AB12C')).toBe(false);
    expect(isPartyCode('AB12CDE')).toBe(false);
    expect(isPartyCode('AB-2CD')).toBe(false);
    expect(isPartyCode('')).toBe(false);
  });

  it('two parties never share a code', () => {
    // The same "random" draw twice: the second party still gets a different code.
    const book = new PartyBook(seq(0.25));
    const a = book.create(pilot('Ana')).party;
    const b = book.create(pilot('Bo')).party;
    expect(a.code).not.toBe(b.code);
    expect(book.byCode(b.code)).toBe(b);
  });

  it('joins by code, typed in any case with spaces around it', () => {
    const book = new PartyBook(seq(0.5));
    const { party } = book.create(pilot('Ana'));
    const r = book.join(` ${party.code.toLowerCase()} `, pilot('Bo'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.party).toBe(party);
    expect(party.view(r.value.member).members.map((m) => m.name)).toEqual(['Ana', 'Bo']);
    expect(party.view(r.value.member).you).toBe(r.value.member);
  });

  it('refuses a code that matches no party', () => {
    const book = new PartyBook(seq(0.5));
    book.create(pilot('Ana'));
    expect(book.join('ZZZZZZ', pilot('Bo'))).toMatchObject({ ok: false, code: 'no-party' });
    expect(book.join('nope', pilot('Bo'))).toMatchObject({ ok: false, code: 'no-party' });
  });

  it('holds at most five pilots: the sixth is refused', () => {
    expect(PARTY_MAX).toBe(5);
    const book = new PartyBook(seq(0.5));
    const { party } = book.create(pilot('P1'));
    for (const n of ['P2', 'P3', 'P4', 'P5']) expect(book.join(party.code, pilot(n)).ok).toBe(true);
    const sixth = book.join(party.code, pilot('P6'));
    expect(sixth).toMatchObject({ ok: false, code: 'full' });
    expect(party.members.length).toBe(5);
  });

  it('a pilot already in the party cannot join it a second time', () => {
    const book = new PartyBook(seq(0.5));
    const { party } = book.create(pilot('Ana', 'acct-1'));
    expect(book.join(party.code, pilot('Ana', 'acct-1'))).toMatchObject({ ok: false, code: 'already' });
    expect(party.members.length).toBe(1);
  });

  it("the leader's Leave promotes the longest-tenured member, not the newest", () => {
    const book = new PartyBook(seq(0.5));
    const { party, member: ana } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    const cy = book.join(party.code, pilot('Cy'));
    if (!bo.ok || !cy.ok) throw new Error('join failed');
    const r = book.leave(party, ana);
    expect(r).toEqual({ promoted: bo.value.member, ended: false });
    expect(party.leader).toBe(bo.value.member);
    expect(party.view(cy.value.member).members.map((m) => m.name)).toEqual(['Bo', 'Cy']);
  });

  it('a member leaving keeps the leader; the last one leaving ends the party and frees its code', () => {
    const book = new PartyBook(seq(0.5));
    const { party, member: ana } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    if (!bo.ok) throw new Error('join failed');
    expect(book.leave(party, bo.value.member)).toEqual({ promoted: null, ended: false });
    expect(party.leader).toBe(ana);
    expect(book.leave(party, ana)).toEqual({ promoted: null, ended: true });
    expect(book.byCode(party.code)).toBeUndefined();
    expect(book.size).toBe(0);
  });

  it('a pilot who left may come back by the code', () => {
    const book = new PartyBook(seq(0.5));
    const { party } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    if (!bo.ok) throw new Error('join failed');
    book.leave(party, bo.value.member);
    expect(book.join(party.code, pilot('Bo')).ok).toBe(true);
  });

  it('only the leader kicks; a kicked pilot cannot rejoin by the code until the leader makes a new one', () => {
    const book = new PartyBook(seq(0.5, 0.75));
    const { party, member: ana } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    const cy = book.join(party.code, pilot('Cy'));
    if (!bo.ok || !cy.ok) throw new Error('join failed');
    expect(party.kick(bo.value.member, cy.value.member)).toMatchObject({ ok: false, code: 'not-leader' });
    expect(party.kick(ana, ana)).toMatchObject({ ok: false, code: 'self' });
    expect(party.kick(ana, 999)).toMatchObject({ ok: false, code: 'no-member' });
    expect(party.kick(ana, bo.value.member)).toEqual({ ok: true, value: undefined });
    expect(party.members.map((m) => m.name)).toEqual(['Ana', 'Cy']);
    expect(book.join(party.code, pilot('Bo'))).toMatchObject({ ok: false, code: 'kicked' });
    const renewed = book.renewCode(party, ana);
    expect(renewed.ok).toBe(true);
    expect(book.join(party.code, pilot('Bo')).ok).toBe(true);
  });

  it('only the leader promotes, and only a member', () => {
    const book = new PartyBook(seq(0.5));
    const { party, member: ana } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    if (!bo.ok) throw new Error('join failed');
    expect(party.promote(bo.value.member, bo.value.member)).toMatchObject({ ok: false, code: 'not-leader' });
    expect(party.promote(ana, 42)).toMatchObject({ ok: false, code: 'no-member' });
    expect(party.promote(ana, bo.value.member)).toEqual({ ok: true, value: undefined });
    expect(party.leader).toBe(bo.value.member);
    expect(party.view(ana).leader).toBe(bo.value.member);
  });

  it('a new code kills the old one at once', () => {
    const book = new PartyBook(seq(0.5, 0.75));
    const { party, member: ana } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    if (!bo.ok) throw new Error('join failed');
    const old = party.code;
    expect(book.renewCode(party, bo.value.member)).toMatchObject({ ok: false, code: 'not-leader' });
    const r = book.renewCode(party, ana);
    expect(r).toEqual({ ok: true, value: party.code });
    expect(party.code).not.toBe(old);
    expect(book.byCode(old)).toBeUndefined();
    expect(book.join(old, pilot('Cy'))).toMatchObject({ ok: false, code: 'no-party' });
    expect(book.join(party.code, pilot('Cy')).ok).toBe(true);
  });

  it('member ids are never reused within a party', () => {
    const book = new PartyBook(seq(0.5));
    const { party } = book.create(pilot('Ana'));
    const bo = book.join(party.code, pilot('Bo'));
    if (!bo.ok) throw new Error('join failed');
    book.leave(party, bo.value.member);
    const cy = book.join(party.code, pilot('Cy'));
    if (!cy.ok) throw new Error('join failed');
    expect(cy.value.member).not.toBe(bo.value.member);
  });
});
