// Issue #122 (parties 3/6, "party survives drops and tabs"): the away rules of the pure party
// model (src/shared/net/party.ts), with the clock passed in. A member whose socket goes is kept
// `away` for 5 minutes (300,000 ms); a leader away for 60 s (60,000 ms) passes the lead to the
// longest-tenured connected member; past the 5 minutes the member is removed.

import { describe, expect, it } from 'vitest';
import { graceStep, PartyBook, type PartyPilot } from '../src/shared/net/party';

const pilot = (name: string): PartyPilot => ({ key: `k-${name}`, name });

describe('graceStep (pure)', () => {
  // Members in tenure order: [id, awaySince | null].
  const m = (...xs: [number, number | null][]) => xs.map(([id, awaySince]) => ({ id, awaySince }));

  it('nobody away: nothing changes', () => {
    expect(graceStep(m([1, null], [2, null]), 1, 10_000)).toEqual({ remove: [], leader: 1 });
  });

  it('a member away under 5 minutes stays; at 5 minutes they are removed', () => {
    expect(graceStep(m([1, null], [2, 1000]), 1, 300_999)).toEqual({ remove: [], leader: 1 });
    expect(graceStep(m([1, null], [2, 1000]), 1, 301_000)).toEqual({ remove: [2], leader: 1 });
  });

  it('a leader away under 60 s keeps the lead; at 60 s it goes to the longest-tenured connected member', () => {
    // 2 is away too, so 3 (connected) leads.
    const ms = m([1, 5000], [2, 6000], [3, null], [4, null]);
    expect(graceStep(ms, 1, 64_999)).toEqual({ remove: [], leader: 1 });
    expect(graceStep(ms, 1, 65_000)).toEqual({ remove: [], leader: 3 });
  });

  it('a leader away with nobody connected keeps the lead until the grace runs out', () => {
    const ms = m([1, 0], [2, 10_000]);
    expect(graceStep(ms, 1, 120_000)).toEqual({ remove: [], leader: 1 });
    // At 300 s the leader goes; 2, still within grace, leads what is left.
    expect(graceStep(ms, 1, 300_000)).toEqual({ remove: [1], leader: 2 });
    // At 310 s both are gone: the party ends (the leader is left as it was).
    expect(graceStep(ms, 1, 310_000)).toEqual({ remove: [1, 2], leader: 1 });
  });

  it('a removed leader passes the lead to a connected member before an away one', () => {
    expect(graceStep(m([1, 0], [2, 200_000], [3, null]), 1, 300_000)).toEqual({ remove: [1], leader: 3 });
  });
});

describe('a party with away members', () => {
  it('shows away members in the view, and takes them back', () => {
    const book = new PartyBook(() => 0.5);
    const { party, member: a } = book.create(pilot('Ana'));
    const b = book.join(party.code, pilot('Bo'));
    if (!b.ok) throw new Error(b.error);
    party.setAway(b.value.member, 1000);
    expect(party.view(a).members).toEqual([
      { id: a, name: 'Ana' },
      { id: b.value.member, name: 'Bo', away: true },
    ]);
    party.setBack(b.value.member);
    expect(party.view(a).members[1]).toEqual({ id: b.value.member, name: 'Bo' });
  });

  it('book.find knows a pilot by key, in whichever party', () => {
    const book = new PartyBook(() => 0.5);
    const { party } = book.create(pilot('Ana'));
    book.join(party.code, pilot('Bo'));
    expect(book.find('k-Bo')?.party).toBe(party);
    expect(book.find('k-Bo')?.member).toBe(2);
    expect(book.find('k-Cy')).toBeUndefined();
  });

  it('sweep: the away leader hands over at 60 s, is removed at 5 minutes, and the last one out ends the party', () => {
    const book = new PartyBook(() => 0.5);
    const { party, member: a } = book.create(pilot('Ana'));
    const r = book.join(party.code, pilot('Bo'));
    if (!r.ok) throw new Error(r.error);
    const b = r.value.member;
    party.setAway(a, 0);
    expect(book.sweep(59_999)).toEqual([]);
    expect(book.sweep(60_000)).toEqual([{ party, removed: [], promoted: b, previousLeader: a, ended: false }]);
    expect(party.leader).toBe(b);
    const [ev] = book.sweep(300_000);
    expect(ev).toMatchObject({ party, promoted: null, ended: false });
    expect(ev!.removed.map((x) => x.name)).toEqual(['Ana']);
    party.setAway(b, 300_000);
    expect(book.sweep(600_000)).toMatchObject([{ party, ended: true }]);
    expect(book.size).toBe(0);
  });

  it("an explicit Leave by the leader passes the lead to the longest-tenured connected member", () => {
    const book = new PartyBook(() => 0.5);
    const { party, member: a } = book.create(pilot('Ana'));
    book.join(party.code, pilot('Bo'));
    book.join(party.code, pilot('Cy'));
    party.setAway(2, 0);
    expect(book.leave(party, a)).toEqual({ promoted: 3, ended: false });
  });

  it('the leader cannot promote a member who is away (the away rules would hand the lead straight back)', () => {
    const book = new PartyBook(() => 0.5);
    const { party, member: a } = book.create(pilot('Ana'));
    book.join(party.code, pilot('Bo'));
    party.setAway(2, 0);
    expect(party.promote(a, 2)).toMatchObject({ ok: false, code: 'away' });
    expect(party.leader).toBe(a);
    party.setBack(2);
    expect(party.promote(a, 2)).toEqual({ ok: true, value: undefined });
  });

  it('nameOf: a member name by id', () => {
    const book = new PartyBook(() => 0.5);
    const { party, member: a } = book.create(pilot('Ana'));
    expect(party.nameOf(a)).toBe('Ana');
    expect(party.nameOf(99)).toBeUndefined();
  });
});
