// Issue #125 (parties 6/6): the browser's side of invites as pure models: the toast tray (live,
// expired, withdrawn, waiting for the battle), the hidden-tab title badge, and which teammates on
// a results screen get a "Party up" icon (friends only: non-friend Party up is later, an owner call).

import { describe, expect, it } from 'vitest';
import { InviteTray, inviteTitle, partyUpTargets } from '../src/client/net/partyInvites';

const msg = (over = {}) => ({ id: 7, kind: 'invite' as const, from: 'Ana', size: 2, max: 5, expires: 60_000, ...over });

describe('the invite toasts', () => {
  it('a live invite counts down; at its deadline it reads "Invite expired", then leaves', () => {
    const tray = new InviteTray();
    tray.add(msg(), 1000);
    expect(tray.view(1000)).toEqual([{ id: 7, kind: 'invite', state: 'live', text: 'Ana invites you to their party (2/5)', seconds: 60 }]);
    expect(tray.view(30_600)[0]).toMatchObject({ state: 'live', seconds: 31 });
    expect(tray.view(61_000)).toEqual([{ id: 7, kind: 'invite', state: 'over', text: 'Invite expired', seconds: 0 }]);
    expect(tray.view(61_000 + 4000)).toEqual([]);
  });

  it("the server's word: expired, withdrawn when the party starts a match, fills or ends, or waiting for your battle's end", () => {
    const tray = new InviteTray();
    for (const [id, why] of [[1, 'expired'], [2, 'started'], [3, 'full'], [4, 'ended']] as const) {
      tray.add(msg({ id }), 0);
      tray.gone(id, why, 10);
    }
    expect(tray.view(10).map((t) => `${t.state}:${t.text}`)).toEqual(['over:Invite expired', "over:Ana's party started a match", "over:Ana's party is full", "over:Ana's party ended"]);
    expect(tray.view(4010)).toEqual([]);
    // A waiting one stays until the party view comes (settled); the others go after 4 s.
    tray.add(msg({ id: 5 }), 0);
    tray.gone(5, 'queued', 10);
    expect(tray.view(5000).map((t) => `${t.state}:${t.text}`)).toEqual(["waiting:You join Ana's party when this battle ends"]);
    tray.settle();
    expect(tray.view(5000)).toEqual([]);
  });

  it('answered or dismissed: gone at once; an ask reads as a request to join your party', () => {
    const tray = new InviteTray();
    tray.add(msg(), 0);
    tray.add(msg({ id: 8, kind: 'ask', from: 'Bo', size: 3 }), 0);
    expect(tray.view(0)[1]!.text).toBe('Bo asks to join your party (3/5)');
    expect(tray.answered(7)).toBe(true);
    expect(tray.answered(7)).toBe(false);
    expect(tray.view(0).map((t) => t.id)).toEqual([8]);
  });

  it('at most 4 toasts: the oldest goes first', () => {
    const tray = new InviteTray();
    for (let id = 1; id <= 5; id++) tray.add(msg({ id }), id);
    expect(tray.view(10).map((t) => t.id)).toEqual([2, 3, 4, 5]);
  });
});

describe('the hidden-tab title badge', () => {
  it('"(n) Party invite · BOLTYARD" while invites wait unseen, the plain title otherwise', () => {
    expect(inviteTitle('BOLTYARD', 0)).toBe('BOLTYARD');
    expect(inviteTitle('BOLTYARD', 1)).toBe('(1) Party invite · BOLTYARD');
    expect(inviteTitle('BOLTYARD', 3)).toBe('(3) Party invites · BOLTYARD');
  });
});

describe('Party up on the results screen', () => {
  const rows = [
    { id: 1, name: 'Me', team: 'red' as const, isMe: true, bot: false, verified: true },
    { id: 2, name: 'wrench', team: 'red' as const, isMe: false, bot: false, verified: true },
    { id: 3, name: 'Ana', team: 'red' as const, isMe: false, bot: false, verified: true },
    { id: 4, name: 'Bo', team: 'red' as const, isMe: false, bot: false, verified: false },
    { id: 5, name: 'Cyra', team: 'blue' as const, isMe: false, bot: false, verified: true },
    { id: 6, name: 'Dee', team: 'red' as const, isMe: false, bot: true, verified: true },
  ];
  const friends = [
    { id: 'acct-w', name: 'Wrench' },
    { id: 'acct-a', name: 'Ana' },
    { id: 'acct-b', name: 'Bo' },
    { id: 'acct-c', name: 'Cyra' },
    { id: 'acct-d', name: 'Dee' },
  ];
  it('only signed-in teammates who are your friends (any capitals) and not in your party already', () => {
    expect(partyUpTargets(rows, 'red', friends, [])).toEqual([
      { row: 2, account: 'acct-w', name: 'Wrench' },
      { row: 3, account: 'acct-a', name: 'Ana' },
    ]);
    expect(partyUpTargets(rows, 'red', friends, ['ANA'])).toEqual([{ row: 2, account: 'acct-w', name: 'Wrench' }]);
    expect(partyUpTargets(rows, 'red', [], [])).toEqual([]);
  });
});
